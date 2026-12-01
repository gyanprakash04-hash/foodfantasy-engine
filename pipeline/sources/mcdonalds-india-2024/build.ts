/**
 * Builds pipeline/raw/mcdonalds-india-2024.json from extracted.tsv.
 *
 * Source: McDonald's India (West & South, Westlife Foodworld) "Nutritional Information Per
 * Serve", https://www.mcdonaldsindia.com/pdf/2024/nutrition-information.pdf, page 2.
 * extracted.tsv holds the gram-weighted rows copied verbatim from that table; every row was
 * checked against a per-row checksum computed from the PDF's own text layer (95/95 match).
 * Rows served in ml are not included: ml cannot be converted to grams without density data.
 *
 * The chart publishes per-serving values only, so records set per100gDerived and the
 * pipeline computes per-100 g from the declared serving weight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolidateVariants, derivePer100gFromServing } from '../../lib/normalizer';
import { ProductRecordSchema, type ProductRecord } from '../../schemas/product.schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/mcdonalds-india-2024.json');
const SOURCE_URL = 'https://www.mcdonaldsindia.com/pdf/2024/nutrition-information.pdf';
const VERIFIED_AT = '2026-12-01';
const BRAND = "McDonald's India";
const REGION_NOTE =
  "Values published by McDonald's India for its West & South India restaurants (Westlife Foodworld). Values at McDonald's restaurants in North & East India may differ.";

/** Rows left out on purpose, with the reason. Reported, never silently dropped. */
const EXCLUDE: Record<string, string> = {
  'Tomato Ketchup Sachets':
    'Source row lists 23.45 g total fat for an 8 g sachet, which contradicts its own 0.00% fat RDA figure and its 11.23 kcal energy. Likely a typo in the source; held until corrected.',
  'Veg Nuggets (2pc)':
    'Source row lists 13.03 g protein for 2 pieces vs 6.06 g for 4 pieces, and its energy does not match its macros. Likely a typo in the source; held until corrected.',
};

interface Row { section: string; name: string; grams: number; v: Record<string, number> }

const NUTRIENT_COLS = ['energyKcal', 'proteinG', 'totalFatG', 'saturatedFatG', 'carbohydrateG', 'sugarsG', 'sodiumMg'];

function readRows(): Row[] {
  const lines = fs.readFileSync(path.join(HERE, 'extracted.tsv'), 'utf-8').trim().split('\n');
  const header = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const get = (k: string) => cells[header.indexOf(k)];
    const v: Record<string, number> = {};
    for (const k of NUTRIENT_COLS) v[k] = Number(get(k));
    return { section: get('section'), name: get('name'), grams: Number(get('grams')), v };
  });
}

const clean = (s: string) =>
  s
    .replace(/[™®]/g, '')
    .replace(/^Mc Spicy /, 'McSpicy ')
    .replace(/diping sauce/i, 'Dipping Sauce')
    .replace(/^BBQ /, 'BBQ ')
    .replace(/^Mustard /, 'Mustard ')
    .replace(/^Soft serve cone$/, 'Soft Serve Cone')
    .replace(/^Hot Cake with maple syrup$/, 'Hot Cake with Maple Syrup')
    .replace(/\s+/g, ' ')
    .trim();

/** Maps a source row to its canonical product and size label. */
function canonical(row: Row, seen: Map<string, number>): { product: string; size: string } {
  const n = row.name;
  let m: RegExpMatchArray | null;
  if ((m = n.match(/^(Regular|Medium|Large) Fries$/))) return { product: 'French Fries', size: m[1] };
  if ((m = n.match(/^(\d) piece Chicken McNuggets$/))) return { product: 'Chicken McNuggets', size: `${m[1]} pc` };
  if ((m = n.match(/^Piri Piri Chicken Wings (\d) pc$/))) return { product: 'Piri Piri Chicken Wings', size: `${m[1]} pc` };
  if ((m = n.match(/^Veg Nuggets \((\d)pc\)$/))) return { product: 'Veg Nuggets', size: `${m[1]} pc` };
  if ((m = n.match(/^(Regular|Medium) Soft Serve: (.+)$/))) return { product: `Soft Serve with ${m[2].replace("Brownie with Hot Fudge", "Brownie and Hot Fudge")}`, size: m[1] };
  if ((m = n.match(/^(Regular|Medium) Blackforest$/))) return { product: 'Blackforest Soft Serve', size: m[1] };
  if ((m = n.match(/^KitKat McFlurry (Regular|Medium) with brownie$/))) return { product: 'KitKat McFlurry with Brownie', size: m[1] };
  if ((m = n.match(/^(KitKat Sundae|Gems Sundae|Gems McFlurry|KitKat McFlurry|Soft Serve with Oreo) (Regular|Medium)$/))) return { product: m[1], size: m[2] };
  if ((m = n.match(/^(Small|Regular) McFlurry - Oreo$/))) return { product: 'McFlurry Oreo', size: m[1] };
  if (n === 'Soft Serve Hot Fudge with Oreo') {
    // Listed twice (78 g, 123 g); the allergen sheet names them Regular and Medium.
    const k = (seen.get(n) ?? 0) + 1;
    seen.set(n, k);
    return { product: 'Soft Serve with Hot Fudge and Oreo', size: k === 1 ? 'Regular' : 'Medium' };
  }
  if ((m = n.match(/^(McSpicy Fried Chicken|Crispy Fried Chicken) (\d) pc$/))) return { product: m[1], size: `${m[2]} pc` };
  return { product: clean(n), size: '' };
}

const slugify = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const servingLabel = (size: string, grams: number) => (size ? `${size} (${grams} g)` : `serving (${grams} g)`);

function toRaw(product: string, size: string, row: Row): Record<string, unknown> {
  const slug = slugify(`${BRAND} ${product}`);
  return derivePer100gFromServing({
    id: `mcd-in-2024-${slugify(row.name)}`,
    slug,
    brand: BRAND,
    productName: product,
    category: 'qsr-menu',
    servingSizeG: row.grams,
    servingLabel: servingLabel(size, row.grams),
    additionalServings: [],
    packSizesG: [],
    per100gDerived: true,
    nutritionPer100g: {},
    nutritionPerServing: { ...row.v },
    customizationNotes: REGION_NOTE,
    sourceUrl: SOURCE_URL,
    sourceType: 'official-menu',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

const rows = readRows();
const excluded = rows.filter((r) => EXCLUDE[r.name]);
const kept = rows.filter((r) => !EXCLUDE[r.name]);

const seen = new Map<string, number>();
const groups = new Map<string, Array<{ size: string; row: Row }>>();
for (const row of kept) {
  const { product, size } = canonical(row, seen);
  groups.set(product, [...(groups.get(product) ?? []), { size, row }]);
}

const out: Record<string, unknown>[] = [];
const splitGroups: string[] = [];
for (const [product, members] of groups) {
  const raws = members.map((m) => toRaw(product, m.size, m.row));
  if (members.length > 1) {
    // Same recipe in different sizes should share one page. If the per-100 g values disagree
    // (different topping ratios etc.), give each size its own page instead of quarantining both.
    const parsed = raws.map((r) => ProductRecordSchema.parse(r) as ProductRecord);
    if (consolidateVariants(parsed).conflicts.length > 0) {
      splitGroups.push(product);
      members.forEach((m, i) => {
        const name = `${product} (${m.size})`;
        out.push({ ...toRaw(name, '', m.row), id: raws[i].id });
      });
      continue;
    }
  }
  out.push(...raws);
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${out.length} raw records from ${kept.length} source rows to ${path.relative(process.cwd(), OUT)}`);
console.log(`Excluded ${excluded.length}: ${excluded.map((r) => r.name).join('; ')}`);
console.log(`Sizes that differ per 100 g, published as separate pages: ${splitGroups.join('; ') || 'none'}`);
