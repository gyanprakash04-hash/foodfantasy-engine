/**
 * Builds pipeline/raw/packaged-foods-batch2.json.
 *
 * Every value is copied from the brand's own nutrition declaration on its official site
 * (retrieved 2026-12-02 in a browser):
 *
 * - aashirvaad-extracted.json: aashirvaad.com (ITC) product pages, "Nutritional Information
 *   (Per 100g)" panel, captured as the page renders it. The site states no serving size, so
 *   values are shown per 100 g. ITC's pages carry no veg mark, so the veg flag is left empty.
 * - mtr.tsv: MTR "Minute Meals" ready-to-eat range. Values were read from the back-of-pack
 *   image (nutrition panel) on MTR's official store, shop.orklaindia.com (shop.mtrfoods.com
 *   redirects there). Per 100 g column plus the declared "Serving size - Approx." where the
 *   panel states one; the three older paneer packs state none, so they are per 100 g. The
 *   green veg dot is printed on every one of these packs.
 *
 * Rows held back are listed in HELD with the reason.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProductRecordSchema } from '../../schemas/product.schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/packaged-foods-batch2.json');
const VERIFIED_AT = '2026-12-02';

const slugify = (s: string) =>
  s.toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const num = (s: string | undefined) => (s === undefined || s === '' ? undefined : Number(s));

/** Aashirvaad pages left out on purpose, with the reason. */
export const HELD: Record<string, string> = {
  'organic/organic-atta.html': 'Same product and values as /atta/organic-atta.html (listed twice on the site).',
  'rava/samba-broken-wheat.html': 'Panel gives saturated fat in kcal and 0.0 g dietary fibre for broken wheat; held until corrected.',
  'plant-protein/soya-chunks.html': 'Panel is headed "Per 200g" but the values read as per 100 g; held until the basis is clear.',
  'instant-meals/dal-makhani.html': 'Panel does not say whether values are per 100 g or per serve.',
  'instant-meals/paneer-butter-masala.html': 'Panel does not say whether values are per 100 g or per serve.',
};

/** Aashirvaad label names mapped to our nutrient keys. */
function aashKey(label: string): string | undefined {
  const l = label.toLowerCase().replace(/\s*\*$/, '').trim();
  if (l === 'energy') return 'energyKcal';
  if (l === 'protein') return 'proteinG';
  if (l.startsWith('carbohydrate')) return 'carbohydrateG';
  if (l === 'total sugars' || l === 'total sugar' || l === 'of which sugar') return 'sugarsG';
  if (l.startsWith('dietary fib')) return 'fiberG';
  if (l === 'total fat' || l === 'total fats' || l === 'fat' || l === 'fats') return 'totalFatG';
  if (l === 'saturated fat') return 'saturatedFatG';
  if (l === 'sodium') return 'sodiumMg';
  return undefined;
}

function aashCategory(u: string): string {
  if (/frozen-naans-parathas|ready-to-cook-chapati/.test(u)) return 'cooked-meals';
  return 'flours-pulses';
}

interface AashRow { u: string; name: string; hdr: string[]; items: [string | null, string | null, string | null][] }

const out: Record<string, unknown>[] = [];
const held: string[] = [];

const aash = JSON.parse(fs.readFileSync(path.join(HERE, 'aashirvaad-extracted.json'), 'utf-8')) as AashRow[];
for (const r of aash) {
  const key = r.u.split('/').slice(-2).join('/');
  if (HELD[key]) { held.push(`Aashirvaad ${r.name}: ${HELD[key]}`); continue; }
  if (!r.items.length) { held.push(`Aashirvaad ${r.name}: no nutrition panel on the page.`); continue; }
  if (!r.hdr.some((h) => /Per 100g/i.test(h))) { held.push(`Aashirvaad ${r.name}: panel basis not stated.`); continue; }
  const n: Record<string, number> = {};
  for (const [label, value] of r.items) {
    if (!label || value === null) continue;
    const k = aashKey(label);
    if (k && n[k] === undefined) n[k] = Number(value);
  }
  const name = r.name.startsWith('Aashirvaad') ? r.name : `Aashirvaad ${r.name}`;
  out.push({
    id: `aashirvaad-${slugify(key.replace(/\.html$/, ''))}`,
    slug: slugify(name),
    brand: 'Aashirvaad',
    productName: r.name,
    category: aashCategory(r.u),
    servingSizeG: 100,
    servingLabel: '100 g',
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: n,
    customizationNotes: "Aashirvaad's page lists values per 100 g and does not state a serving size.",
    sourceUrl: r.u,
    sourceType: 'official-label',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

const lines = fs.readFileSync(path.join(HERE, 'mtr.tsv'), 'utf-8').replace(/\n+$/, '').split('\n');
const header = lines[0].split('\t');
for (const line of lines.slice(1)) {
  const c = Object.fromEntries(header.map((h, i) => [h, line.split('\t')[i]?.trim() ?? '']));
  const grams = num(c.servingG);
  const n: Record<string, number> = {};
  for (const k of ['energyKcal', 'proteinG', 'carbohydrateG', 'sugarsG', 'totalFatG', 'saturatedFatG', 'sodiumMg']) {
    const v = num(c[k]);
    if (v !== undefined) n[k] = v;
  }
  out.push({
    id: `mtr-${c.handle}`,
    slug: slugify(`MTR ${c.name}`),
    brand: 'MTR',
    productName: c.name,
    category: 'cooked-meals',
    isVegetarian: true,
    servingSizeG: grams ?? 100,
    servingLabel: grams ? `serving (${grams} g)` : '100 g',
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: n,
    customizationNotes: grams
      ? 'Serving size is the approximate serve declared on the pack.'
      : 'This pack declares values per 100 g without a serving size, so values are shown per 100 g.',
    sourceUrl: `https://shop.orklaindia.com/products/${c.handle}`,
    sourceCitation: `MTR back-of-pack nutrition panel image ${c.labelImage}, shown on the product page of MTR's official store. Accessed ${VERIFIED_AT}.`,
    sourceType: 'official-label',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

for (const rec of out) ProductRecordSchema.parse(rec);
const slugs = out.map((o) => o.slug as string);
const dupes = slugs.filter((s, i) => slugs.indexOf(s) !== i);
if (dupes.length) throw new Error(`Duplicate slugs: ${dupes.join(', ')}`);

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${out.length} raw records to ${path.relative(process.cwd(), OUT)}`);
console.log(`Held ${held.length}:\n  ${held.join('\n  ')}`);
