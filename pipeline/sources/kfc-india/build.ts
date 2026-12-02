/**
 * Builds pipeline/raw/kfc-india-v6.json from extracted.tsv.
 *
 * Source: KFC India "Nutrition & Allergen Information Booklet" (KFC Nutrition Information V6),
 * https://about.kfc.co.in/assets/files/nutrition-booklet.pdf, linked as "Nutrition Information"
 * in the footer of https://online.kfc.co.in/. The PDF retrieved on 2026-12-02 (933,262 bytes,
 * last-modified 2026-04-01) has SHA-256
 * 2bd96aa7c6c0f12479c767a6a0b641e54c35cec7832df1cfba6eeac6f598423f.
 *
 * extracted.tsv holds rows copied from the PDF's own text layer (pages 4-15): every single-item
 * row that the booklet lists as one serving (No of servings = 1). Combos, buckets, value meals
 * and PepsiCo drinks (served in ml) are not included. The veg / non-veg flag comes from the
 * booklet's green-dot / brown-triangle symbol, checked against the rendered pages.
 *
 * The booklet publishes per-serving values only, so records set per100gDerived and the
 * pipeline computes per-100 g from the declared portion weight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolidateVariants, derivePer100gFromServing } from '../../lib/normalizer';
import { ProductRecordSchema, type ProductRecord } from '../../schemas/product.schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/kfc-india-v6.json');
const SOURCE_URL = 'https://about.kfc.co.in/assets/files/nutrition-booklet.pdf';
const VERIFIED_AT = '2026-12-02';
const BRAND = 'KFC India';
const NOTE =
  "Values published by KFC India in its Nutrition & Allergen Information booklet (V6). KFC states the values are approximate and change with serve size, preparation and raw material.";

const atwater = 'its declared energy does not match its own carbohydrate, protein and fat (more than 15% apart), so one of the numbers is likely a typo in the source. Held until KFC corrects it.';

/** Rows left out on purpose, with the reason. Reported, never silently dropped. */
const EXCLUDE: Record<string, string> = {
  '4 Pc Piripiri Strips': `4-piece row: ${atwater}`,
  '3 Pc Bonless Wing': `Boneless wings: ${atwater}`,
  '5 Pc Bonless Wing': `Boneless wings: ${atwater}`,
  'Tandoori Zinger Burger': `Lists 902 kcal for 62 g carbs, 25 g protein and 30 g fat (~618 kcal): ${atwater}`,
  'Veg Longer': 'Lists 0 g total fat but 3 g saturated fat, and 259 kcal vs ~188 kcal from its macros. Held until corrected.',
  'Korean Chiken Roll': `Lists 228 kcal vs ~386 kcal from its macros: ${atwater}`,
  'Thai Chicken Roll': `Lists 225 kcal vs ~386 kcal from its macros: ${atwater}`,
  'Tandoori Chicken Roll': `Lists 255 kcal vs ~416 kcal from its macros: ${atwater}`,
  'Nashville Sauce Bottle -225 g': `Lists 127 kcal for 66 g carbs: ${atwater}`,
  'Dunked Burger':
    'Listed twice with different values (page 9: 462 kcal; page 12: 559 kcal, both 210 g). Held until KFC says which is current.',
  'Nashvillle Dip': 'Lists 0 g total fat but 1 g saturated fat (and 2 g MUFA, 4 g PUFA). Held until corrected.',
  'Spicy Mix Seasoning': 'A 2 g seasoning sachet, not a menu item on its own.',
};

const NUTRIENT_COLS = ['energyKcal', 'proteinG', 'carbohydrateG', 'totalFatG', 'saturatedFatG', 'sugarsG', 'sodiumMg'];

interface Row { page: number; section: string; name: string; grams: number; veg: boolean; v: Record<string, number> }

function readRows(): Row[] {
  const lines = fs.readFileSync(path.join(HERE, 'extracted.tsv'), 'utf-8').trim().split('\n');
  const header = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const get = (k: string) => cells[header.indexOf(k)];
    const v: Record<string, number> = {};
    for (const k of NUTRIENT_COLS) v[k] = Number(get(k));
    return {
      page: Number(get('page')),
      section: get('section'),
      name: get('name'),
      grams: Number(get('grams')),
      veg: get('isVegetarian') === 'True',
      v,
    };
  });
}

/** Spelling fixes only; names otherwise stay as KFC prints them. */
const RENAME: Record<string, string> = {
  'Loaded Egg Buger': 'Loaded Egg Burger',
  'Nashvillle Dip': 'Nashville Dip',
  'Zesty thousand Island Dip': 'Zesty Thousand Island Dip',
  'Mousse cake ( Coffee Flavoured)': 'Mousse Cake (Coffee Flavoured)',
  'Plain Ricebowl': 'Plain Rice Bowl',
  'Veg Ricebowl': 'Veg Rice Bowl',
  'Classic HC chicken Rice Bowl': 'Classic Hot & Crispy Chicken Rice Bowl',
  'Dynamite Spicy Mayo bottle -200 g': 'Dynamite Spicy Mayo (200 g Bottle)',
  'Chicken Roll Single': 'Chicken Roll',
  'Chicken Roll Double': 'Double Chicken Roll',
};

/** Maps a source row to its canonical product and size label. */
function canonical(n: string): { product: string; size: string } {
  let m: RegExpMatchArray | null;
  if ((m = n.match(/^(\d+) Pc HC$/))) return { product: 'Hot & Crispy Chicken', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc HC Leg$/))) return { product: 'Hot & Crispy Leg Piece', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Piripiri HC Leg$/))) return { product: 'Piri Piri Hot & Crispy Leg Piece', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Hot Wings$/))) return { product: 'Hot Wings', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Boneless strips$/))) return { product: 'Boneless Strips', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Piripiri Strips?$/))) return { product: 'Piri Piri Boneless Strips', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Zinger Fillet$/))) return { product: 'Zinger Fillet', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Smoky$/))) return { product: 'Smoky Chicken', size: `${m[1]} pc` };
  if ((m = n.match(/^(\d+) Pc Grilled leg$/))) return { product: 'Grilled Leg Piece', size: `${m[1]} pc` };
  if ((m = n.match(/^Popcorn (Regular|Medium|Large)$/))) return { product: 'Popcorn Chicken', size: m[1] };
  if ((m = n.match(/^Fries (Regular|Medium|Large)$/))) return { product: 'French Fries', size: m[1] };
  if ((m = n.match(/^(Single|Double) Veg Patty$/))) return { product: 'Veg Patty', size: m[1] };
  return { product: RENAME[n] ?? n.replace(/\s+/g, ' ').trim(), size: '' };
}

const slugify = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const servingLabel = (size: string, grams: number) => (size ? `${size} (${grams} g)` : `serving (${grams} g)`);

function toRaw(product: string, size: string, row: Row): Record<string, unknown> {
  return derivePer100gFromServing({
    id: `kfc-in-v6-${slugify(row.name)}`,
    slug: slugify(`${BRAND} ${product}`),
    brand: BRAND,
    productName: product,
    category: 'qsr-menu',
    isVegetarian: row.veg,
    servingSizeG: row.grams,
    servingLabel: servingLabel(size, row.grams),
    additionalServings: [],
    packSizesG: [],
    per100gDerived: true,
    nutritionPer100g: {},
    nutritionPerServing: { ...row.v },
    customizationNotes: NOTE,
    sourceUrl: SOURCE_URL,
    sourceType: 'official-menu',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

const rows = readRows();
const excluded = rows.filter((r) => EXCLUDE[r.name]);
const kept = rows.filter((r) => !EXCLUDE[r.name]);

const groups = new Map<string, Array<{ size: string; row: Row }>>();
for (const row of kept) {
  const { product, size } = canonical(row.name);
  groups.set(product, [...(groups.get(product) ?? []), { size, row }]);
}

const out: Record<string, unknown>[] = [];
const splitGroups: string[] = [];
for (const [product, members] of groups) {
  const raws = members.map((m) => toRaw(product, m.size, m.row));
  if (members.length > 1) {
    // Same recipe in different sizes shares one page unless the per-100 g values disagree;
    // then each size gets its own page instead of quarantining both.
    const parsed = raws.map((r) => ProductRecordSchema.parse(r) as ProductRecord);
    if (consolidateVariants(parsed).conflicts.length > 0) {
      splitGroups.push(product);
      members.forEach((m, i) => {
        out.push({ ...toRaw(`${product} (${m.size})`, '', m.row), id: raws[i].id });
      });
      continue;
    }
  }
  out.push(...raws);
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${out.length} raw records from ${kept.length} source rows to ${path.relative(process.cwd(), OUT)}`);
console.log(`Excluded ${excluded.length}: ${excluded.map((r) => `p${r.page} ${r.name}`).join('; ')}`);
console.log(`Sizes that differ per 100 g, published as separate pages: ${splitGroups.join('; ') || 'none'}`);
