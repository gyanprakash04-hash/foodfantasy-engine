/**
 * Builds pipeline/raw/pizzahut-india-2026.json from extracted.tsv.
 *
 * Source: Pizza Hut India "Menu card nutrition & allergen information booklet of Pizza Hut
 * products", linked from https://www.pizzahut.co.in/nutrition/ ("Open PDF") at
 * https://www.pizzahut.co.in/order/pdfs/in/nutritionals.6875af05163a32efc1bd637ee7bdfab4.pdf.
 * The PDF retrieved on 2026-12-02 (329,507 bytes, 17 pages, modified 2026-09-30) has SHA-256
 * b2b96e151f2d533fe8ddf60cd62a0fb6a17c21f50ba83317b27ca400bb1509cf. Public page, no login.
 *
 * extracted.tsv holds rows copied from the PDF's own text layer:
 *  - pages 4-6 (Pan Pizza, Personal / Medium / Large): every row;
 *  - pages 13-14 (sides): the garlic breads, baked wings with a stated piece count, fries,
 *    jalapeno poppers and pastas whose names are unique on the page.
 * Each row carries the booklet's own Net Weight (g); values are per whole item as served
 * (a whole pizza, a whole garlic bread). Every row was checked three ways before it went in:
 * energy, fat and sodium agree with the booklet's own %RDA columns (so the columns are read
 * in the right order), energy is within 15% of 4/4/9 Atwater from its macros, and saturated
 * fat is not above total fat.
 *
 * Left out on purpose:
 *  - Chicken Tikka Supreme Pizza (Large): lists 2,810 kcal against ~1,950 kcal from its
 *    macros and saturated fat above total fat; held until Pizza Hut corrects it.
 *  - Thin crust, stuffed crust, Flavour Fun, Spicy Range, 3-in-1, Melts and Flatzz pages
 *    (7-12): rows there repeat the same names for different crusts without saying which, so
 *    a page could not say what was measured.
 *  - Wings rows without a piece count, cheesy pockets and combos (veg status or portion
 *    unclear), dips, beverages (served in ml) and crust upgrades (add-ons, not items).
 *  - "Total Sugar" is "ND" (not determined) for most pizzas; sugars are left empty there,
 *    never filled as zero.
 *
 * Veg / non-veg: from the product name (chicken, keema, sausage, murg, pepperoni = non-veg),
 * cross-checked against the order of the booklet's green / brown symbols on pages 4-6.
 *
 * The booklet publishes per-item values only, so records set per100gDerived and the pipeline
 * computes per-100 g from the declared net weight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolidateVariants, derivePer100gFromServing } from '../../lib/normalizer';
import { ProductRecordSchema, type ProductRecord } from '../../schemas/product.schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/pizzahut-india-2026.json');
const SOURCE_URL = 'https://www.pizzahut.co.in/order/pdfs/in/nutritionals.6875af05163a32efc1bd637ee7bdfab4.pdf';
const VERIFIED_AT = '2026-12-02';
const BRAND = 'Pizza Hut India';
const NOTE =
  'Values published by Pizza Hut India in its menu card nutrition & allergen booklet, per item as served. Pizza Hut notes that substitutions of ingredients may alter nutritional values.';

const NUTRIENT_COLS = ['energyKcal', 'proteinG', 'carbohydrateG', 'totalFatG', 'saturatedFatG', 'sugarsG', 'fiberG', 'sodiumMg'];

interface Row { page: number; section: string; product: string; size: string; sizeLabel: string; grams: number; veg: boolean; v: Record<string, number> }

function readRows(): Row[] {
  const lines = fs.readFileSync(path.join(HERE, 'extracted.tsv'), 'utf-8').trim().split('\n');
  const header = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const get = (k: string) => cells[header.indexOf(k)];
    const v: Record<string, number> = {};
    for (const k of NUTRIENT_COLS) if (get(k) !== '') v[k] = Number(get(k));
    return {
      page: Number(get('page')),
      section: get('section'),
      product: get('product'),
      size: get('size'),
      sizeLabel: get('sizeLabel'),
      grams: Number(get('grams')),
      veg: get('isVegetarian') === 'True',
      v,
    };
  });
}

const slugify = (s: string) => s.toLowerCase().replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const displayName = (r: Row) => (r.section === 'Pan Pizza' && !/pizza/i.test(r.product) ? `${r.product} Pizza` : r.product);

function toRaw(product: string, row: Row): Record<string, unknown> {
  return derivePer100gFromServing({
    id: `pizzahut-in-${slugify(`${row.product} ${row.size}`)}`,
    slug: slugify(`${BRAND} ${product}`),
    brand: BRAND,
    productName: product,
    category: 'qsr-menu',
    isVegetarian: row.veg,
    servingSizeG: row.grams,
    servingLabel: `${row.sizeLabel} (${row.grams} g)`,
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
const groups = new Map<string, Row[]>();
for (const row of rows) {
  const name = displayName(row);
  groups.set(name, [...(groups.get(name) ?? []), row]);
}

const out: Record<string, unknown>[] = [];
const splitGroups: string[] = [];
for (const [product, members] of groups) {
  const raws = members.map((m) => toRaw(product, m));
  if (members.length > 1) {
    const parsed = raws.map((r) => ProductRecordSchema.parse(r) as ProductRecord);
    if (consolidateVariants(parsed).conflicts.length > 0) {
      splitGroups.push(product);
      members.forEach((m, i) => out.push({ ...toRaw(`${product} (${m.size})`, m), id: raws[i].id }));
      continue;
    }
  }
  out.push(...raws);
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${out.length} raw records (${groups.size} products) to ${path.relative(process.cwd(), OUT)}`);
console.log(`Sizes that differ per 100 g, published as separate pages: ${splitGroups.join('; ') || 'none'}`);
