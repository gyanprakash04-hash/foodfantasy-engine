/**
 * Builds pipeline/raw/packaged-foods-batch1.json from the three TSV files in this folder.
 *
 * Every value is copied from the brand's own nutrition declaration, published on its official
 * site (retrieved 2026-12-02 in a browser):
 *
 * - kelloggs.tsv: Kellogg's India product pages on kelloggs.com/en-in. Each page's
 *   "Nutritional Information" pop-up is the pack's nutrition panel as an image
 *   (images.kglobalservices.com/www.kelloggs.in/en_in/productitemnutrition/...); the file name
 *   carries the pack's EAN. Values are the "Per 100 g" column; the serving size is the one the
 *   panel declares. The veg flag is the green dot printed on the panel image.
 * - amul.tsv: amul.com product pages (GCMMF). The gallery's "NI-" image (or the back-of-pack
 *   image, for paneer) is the pack's nutrition panel. "Amount per 100 g" column + declared
 *   serving size; green dot on the panel.
 * - maggi.tsv: maggi.in (Nestlé India) product pages, "Product Nutrition" table (HTML), per
 *   100 g column. Only MAGGI 2-Minute Noodles states its serve weight (75 g) on the page; for
 *   the rest we show values per 100 g rather than infer a serving weight. Nestlé's pages carry
 *   no veg mark, so the veg flag is left empty except for the chicken variants.
 *
 * Products whose page shows no nutrition panel, or whose values come in ml only, are not here.
 * Per-serving numbers on the site are the per-100 g values scaled to the declared serving.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProductRecordSchema } from '../../schemas/product.schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/packaged-foods-batch1.json');
const VERIFIED_AT = '2026-12-02';

type Row = Record<string, string>;

function readTsv(file: string): Row[] {
  const lines = fs.readFileSync(path.join(HERE, file), 'utf-8').replace(/\n+$/, '').split('\n');
  const header = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? '').trim()]));
  });
}

const num = (s: string | undefined) => (s === undefined || s === '' ? undefined : Number(s));
const slugify = (s: string) =>
  s.toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function per100(r: Row) {
  const n: Record<string, number> = {};
  for (const k of ['energyKcal', 'proteinG', 'carbohydrateG', 'totalFatG', 'saturatedFatG', 'sugarsG', 'fiberG', 'sodiumMg']) {
    const v = num(r[k]);
    if (v !== undefined) n[k] = v;
  }
  return n;
}

const veg = (s: string) => (s === '1' ? true : s === '0' ? false : undefined);

const out: Record<string, unknown>[] = [];

for (const r of readTsv('kelloggs.tsv')) {
  const name = r.name;
  const grams = Number(r.servingG);
  out.push({
    id: `kelloggs-in-${slugify(name)}`,
    slug: slugify(`Kelloggs ${name}`),
    brand: "Kellogg's",
    productName: name,
    category: 'breakfast-cereals',
    isVegetarian: veg(r.veg),
    servingSizeG: grams,
    servingLabel: `serving (${grams} g)`,
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: per100(r),
    customizationNotes:
      "Values for the cereal alone, as declared on Kellogg's India's nutrition panel. The pack also lists a serving with 200 ml cow's milk, which is not included here.",
    sourceUrl: r.sourceUrl,
    sourceCitation: `Kellogg's India nutrition panel image ${r.labelImage}, linked from the product page. Accessed ${VERIFIED_AT}.`,
    sourceType: 'official-label',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

for (const r of readTsv('amul.tsv')) {
  const grams = Number(r.servingG);
  out.push({
    id: `amul-${r.slug}`,
    slug: slugify(r.name),
    brand: 'Amul',
    productName: r.name,
    category: r.category,
    isVegetarian: veg(r.veg),
    servingSizeG: grams,
    servingLabel: `serving (${grams} g)`,
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: per100(r),
    sourceUrl: `https://amul.com/product/${r.slug}`,
    sourceCitation: `Amul (GCMMF) nutrition panel image ${r.niImage}, shown on the product page. Accessed ${VERIFIED_AT}.`,
    sourceType: 'official-label',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

for (const r of readTsv('maggi.tsv')) {
  const grams = num(r.servingG);
  const name = r.name;
  out.push({
    id: `maggi-in-${r.slug}`,
    slug: slugify(name.startsWith('MAGGI') ? name : `MAGGI ${name}`),
    brand: 'MAGGI',
    productName: name,
    category: r.category,
    isVegetarian: veg(r.veg),
    servingSizeG: grams ?? 100,
    servingLabel: grams ? `serving (${grams} g)` : '100 g',
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: per100(r),
    customizationNotes: grams
      ? undefined
      : "Nestlé's page lists a per-serve column but does not state the serve weight, so values are shown per 100 g.",
    sourceUrl: `https://www.maggi.in/en/product/${r.slug}/`,
    sourceType: 'official-label',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

// Fail the build script, not the site, on any record the schema would reject.
for (const rec of out) ProductRecordSchema.parse(rec);
const slugs = out.map((o) => o.slug as string);
const dupes = slugs.filter((s, i) => slugs.indexOf(s) !== i);
if (dupes.length) throw new Error(`Duplicate slugs: ${dupes.join(', ')}`);

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${out.length} raw records to ${path.relative(process.cwd(), OUT)}`);
