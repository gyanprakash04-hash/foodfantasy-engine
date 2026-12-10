/**
 * Builds pipeline/raw/subway-india-2026.json from extracted.txt.
 *
 * Source: Subway India "Subway Product Nutritional & Allergen Information", updated August 2026,
 * published by Culinary Brands India Private Limited (Subway's master franchisee for India).
 * It is the "Nutrition Information" link in the footer of https://subway.in/ (subway.com/en-IN
 * redirects there), served at the SOURCE_URL below. Public file, no login. The PDF retrieved on
 * 2026-12-10 is 3 pages; see SOURCE_SHA256.
 *
 * extracted.txt is the PDF's own text layer, one table row per line ("page<TAB>row text"),
 * read with pdf.js and grouped by baseline. Its SHA-256 was checked against the same text
 * computed in the browser from the PDF, so no row was retyped. "% RDA" rows are dropped.
 *
 * Columns per row (all per serving as built): Serving Qty (g), Calories (kcal), Total Fat,
 * Saturated Fat, Trans Fat, Carbohydrates, Sugars, Added Sugar, Protein (g), Cholesterol (mg),
 * Sodium (mg). Subway India does not publish fibre, so fibre is left empty, never zero.
 *
 * Included: Subs (6 inch), Salads, Wraps, Rice Bowls, Sub Cravers (4-inch builds), Hot & Cheesy,
 * the 6-inch Breakfast Subs, Sides, Carriers (breads, wraps, Mexican rice) and the three
 * beverages with a gram weight and energy (Cappuccino, Classic Cold Coffee, Mango Smoothie).
 *
 * Left out on purpose:
 *  - "Cheese Pull" subs: the same builds plus a mozzarella portion; near-duplicate pages.
 *  - "New Salads": reuse the Salads names for different builds without saying how they differ.
 *  - 4-inch breakfast variants, single sauces, cheese slices, proteins, vegetables and
 *    sprinkles: components of a build, not something ordered on its own.
 *  - Americano: zero on every nutrient.
 *  - Any row whose calories disagree with 4/4/9 Atwater from its own macros by more than the
 *    pipeline's 15% QSR tolerance (listed in the build log), so nothing reaches quarantine.
 *
 * Veg / non-veg: from the product name (chicken, tuna, lamb, egg, omelette, meatball, keema,
 * BMT, pepperoni, seekh = non-veg; "eggless" is veg), cross-checked row by row against the
 * colour of the chart's green / brown symbols (sampled from the rendered PDF). The one row the
 * name does not explain, Cheesy American BBQ, carries a brown symbol and is non-veg.
 *
 * The chart publishes per-serving values only, so records set per100gDerived and the pipeline
 * computes per-100 g from the stated serving weight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivePer100gFromServing } from '../../lib/normalizer';
import { ProductRecordSchema } from '../../schemas/product.schema';
import { runQualityGate } from '../../lib/validator';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/subway-india-2026.json');
export const SOURCE_URL =
  'https://qnet.blob.core.windows.net/central/Nutritional%20Allergen%20Chart%20-%20August%202026%20-%201786080088269.pdf';
export const SOURCE_SHA256_TEXT = 'c10ccb22ec15363b3fba40a27f0390c6ef2097a0de50828be86b506c9ef4dcff';
const VERIFIED_AT = '2026-12-10';
const BRAND = 'Subway India';
const NOTE =
  'Values published by Subway India in its Nutritional & Allergen Information chart (August 2026), per serving as built with the standard vegetables and recommended sauce. Subway notes that values may vary with season, supplier, region and assembly; double the 6-inch values for an approximate Footlong.';

type Section =
  | 'hot-cheesy' | 'breakfast' | 'sub-cravers' | 'subs' | 'cheese-pull' | 'wraps' | 'salads'
  | 'new-salads' | 'rice-bowls' | 'sides' | 'carriers' | 'sauces' | 'cheese' | 'proteins'
  | 'vegetables' | 'sprinkles' | 'beverages';

const SECTION_HEADERS: Array<[RegExp, Section]> = [
  [/^Hot & Cheesy-/, 'hot-cheesy'],
  [/^\d? ?Breakfast Subs-/, 'breakfast'],
  [/^\d? ?Sub Cravers-/, 'sub-cravers'],
  [/^Subs \(6 inch\) Cheese Pull-/, 'cheese-pull'],
  [/^Subs \(6 inch\)-/, 'subs'],
  [/^\*Wraps-/, 'wraps'],
  [/^Salads-/, 'salads'],
  [/^\d? ?New Salads-/, 'new-salads'],
  [/^\d? ?Rice Bowls-/, 'rice-bowls'],
  [/^Sides$/, 'sides'],
  [/^Carriers$/, 'carriers'],
  [/^Sauces$/, 'sauces'],
  [/^Cheese$/, 'cheese'],
  [/^Proteins$/, 'proteins'],
  [/^Vegetables$/, 'vegetables'],
  [/^Sprinkles$/, 'sprinkles'],
  [/^Beverages$/, 'beverages'],
];

export interface Row {
  page: number;
  section: Section;
  name: string;
  grams: number;
  kcal: number;
  fat: number;
  satFat: number;
  transFat: number;
  carbs: number;
  sugars: number;
  addedSugar: number;
  protein: number;
  cholesterolMg: number;
  sodiumMg: number;
}

const ROW_RE = /^(.+?) (\d+(?: \d+){10})(?: [●#].*)?$/;

export function readRows(file = path.join(HERE, 'extracted.txt')): Row[] {
  const rows: Row[] = [];
  let section: Section | null = null;
  for (const line of fs.readFileSync(file, 'utf-8').trim().split('\n')) {
    const [pageStr, text] = line.split('\t');
    const header = SECTION_HEADERS.find(([re]) => re.test(text));
    if (header) {
      section = header[1];
      continue;
    }
    const m = text.match(ROW_RE);
    if (!m || !section) continue;
    const n = m[2].split(' ').map(Number);
    // Leading footnote markers ("4 Chicken N' Cheese…", "5 7 Grain Multigrain").
    const name = m[1].replace(/^\d (?=[A-Z0-9])/, '').replace(/\s*\(Contains polyols\. Polyols may have laxative effect\)/, '').trim();
    rows.push({
      page: Number(pageStr), section, name,
      grams: n[0], kcal: n[1], fat: n[2], satFat: n[3], transFat: n[4], carbs: n[5],
      sugars: n[6], addedSugar: n[7], protein: n[8], cholesterolMg: n[9], sodiumMg: n[10],
    });
  }
  return rows;
}

const NON_VEG = /chicken|tuna|lamb|\begg(?!less)|omelette|meatball|keema|bmt|pepperoni|seekh/i;
/** Rows whose name does not say it, but whose chart symbol is brown (non-veg). */
const NON_VEG_BY_SYMBOL = new Set(['Cheesy American BBQ']);
export const isVeg = (name: string) => !NON_VEG.test(name) && !NON_VEG_BY_SYMBOL.has(name);

/** Menu name as a person would search it, or null for rows that are left out. */
export function productName(r: Row): string | null {
  switch (r.section) {
    case 'subs':
      return `${r.name} Sub (6-inch)`;
    case 'hot-cheesy':
      return `${r.name} Sub (6-inch)`;
    case 'breakfast': {
      const m = r.name.match(/^(.*) \(6-inch\)$/);
      return m ? `${m[1]} Breakfast Sub (6-inch)` : null;
    }
    case 'sub-cravers':
      return `Sub Cravers ${r.name} (4-inch)`;
    case 'wraps':
      return `${r.name} Wrap`;
    case 'salads':
      return `${r.name} Salad`;
    case 'rice-bowls':
      return `${r.name} Rice Bowl`;
    case 'sides':
      return r.name;
    case 'carriers':
      if (/wrap/i.test(r.name)) return `${r.name} (Plain)`;
      return /bread|rice/i.test(r.name) ? r.name : `${r.name} Bread`;
    case 'beverages':
      return r.kcal > 0 ? r.name : null;
    default:
      return null;
  }
}

const slugify = (s: string) =>
  s.toLowerCase().replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export function toRaw(r: Row, name: string): Record<string, unknown> {
  return derivePer100gFromServing({
    id: `subway-in-${slugify(`${r.section} ${name}`)}`,
    slug: slugify(`${BRAND} ${name}`),
    brand: BRAND,
    productName: name,
    category: 'qsr-menu',
    isVegetarian: isVeg(r.name),
    servingSizeG: r.grams,
    servingLabel: `1 serving as built (${r.grams} g)`,
    additionalServings: [],
    packSizesG: [],
    per100gDerived: true,
    nutritionPer100g: {},
    nutritionPerServing: {
      energyKcal: r.kcal,
      proteinG: r.protein,
      carbohydrateG: r.carbs,
      totalFatG: r.fat,
      saturatedFatG: r.satFat,
      sugarsG: r.sugars,
      sodiumMg: r.sodiumMg,
    },
    customizationNotes: NOTE,
    sourceUrl: SOURCE_URL,
    sourceCitation: 'Subway India, Subway Product Nutritional & Allergen Information, updated August 2026 (Culinary Brands India Pvt Ltd)',
    sourceType: 'official-menu',
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  });
}

export function build() {
  const out: Record<string, unknown>[] = [];
  const held: string[] = [];
  const seen = new Set<string>();
  for (const r of readRows()) {
    const name = productName(r);
    if (!name) continue;
    const raw = toRaw(r, name);
    if (seen.has(String(raw.slug))) throw new Error(`Duplicate slug ${raw.slug}`);
    seen.add(String(raw.slug));
    const gate = runQualityGate(ProductRecordSchema.parse(raw));
    if (!gate.passed) {
      held.push(`${name}: ${gate.reasons.join(' ')}`);
      continue;
    }
    out.push(raw);
  }
  return { out, held };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { out, held } = build();
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
  console.log(`Wrote ${out.length} raw records to ${path.relative(process.cwd(), OUT)}`);
  console.log(`Held back (fail the 4/4/9 or fat/sugar checks): ${held.length ? '\n  ' + held.join('\n  ') : 'none'}`);
}
