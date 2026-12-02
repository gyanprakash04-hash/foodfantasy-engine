/**
 * Builds pipeline/raw/usda-everyday-foods.json from foods.tsv.
 *
 * Source: USDA FoodData Central (public domain, CC0 1.0). Three data types are used and each
 * record names its own: Survey (FNDDS) 2021-2023, SR Legacy (final 2018 release) and Foundation
 * Foods. Values per 100 g were copied verbatim on 2026-12-02 from the FDC portal JSON for each ID
 * (nutrient numbers 208, or 957 for Foundation energy, 203, 204, 205, 291, 269, 606, 307). A blank
 * cell means FDC does not report that nutrient for the food; it is left out, never estimated.
 *
 * The serving is an FDC-listed portion where one fits, otherwise a plain household measure stated
 * in grams. Indian names are added only where the plant or dish is the same thing (sapodilla is
 * chikoo, Annona squamosa is sitaphal, Syzygium cumini is jamun). No proxies: lotus seeds are not
 * labelled makhana (fox nut), jujube is not labelled ber, peanut brittle is not labelled chikki and
 * USDA's coffee with milk is not labelled filter coffee.
 *
 * Asked for but not in FDC, so skipped: poha, vada pav, pav bhaji, chole bhature, rasgulla,
 * gulab jamun, jalebi, kaju katli, masala chai, filter coffee, chaas (spiced), makhana. Lemon juice (FDC 167747) was dropped because its energy uses organic-acid factors and fails our Atwater check.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/usda-everyday-foods.json');
const VERIFIED_AT = '2026-12-02';

const DATASET_LABEL: Record<string, string> = {
  FNDDS: 'Survey (FNDDS) 2021-2023',
  'SR Legacy': 'SR Legacy',
  Foundation: 'Foundation Foods',
};
const NOTE: Record<string, string> = {
  FNDDS: 'calculated from a standard US recipe or food description',
  'SR Legacy': 'from USDA laboratory and literature data (SR Legacy)',
  Foundation: 'from USDA laboratory analysis (Foundation Foods)',
};
const EXTRA_NOTE: Record<string, string> = {
  'fried-rice-meatless': ' USDA builds this from a Chinese-restaurant fried rice record, which usually includes egg, so it is not marked vegetarian.',
  'egg-roll-meatless-fried': ' The wrapper of an egg roll contains egg.',
};

const lines = fs.readFileSync(path.join(HERE, 'foods.tsv'), 'utf-8').trim().split('\n');
const header = lines[0].split('\t');
const NUTRIENTS = ['energyKcal', 'proteinG', 'totalFatG', 'carbohydrateG', 'fiberG', 'sugarsG', 'saturatedFatG', 'sodiumMg'];

const records = lines.slice(1).map((line) => {
  const c = line.split('\t');
  const get = (k: string) => c[header.indexOf(k)] ?? '';
  const per100: Record<string, number> = {};
  for (const k of NUTRIENTS) if (get(k) !== '') per100[k] = Number(get(k));
  const fdcId = get('fdcId');
  const ds = get('dataset');
  if (!DATASET_LABEL[ds]) throw new Error(`Unknown dataset ${ds} for ${fdcId}`);
  return {
    id: `usda-everyday-${fdcId}`,
    slug: `${get('slug')}-usda`,
    brand: 'USDA FoodData Central',
    productName: `${get('productName')} (USDA reference)`,
    category: 'staple-ingredients',
    isVegetarian: get('veg') === 'true',
    servingSizeG: Number(get('servingG')),
    servingLabel: get('servingLabel'),
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: per100,
    customizationNotes: `USDA FoodData Central values for "${get('usdaDescription')}" (FDC ID ${fdcId}), ${NOTE[ds]}. Indian home, street and brand versions vary; treat this as a reference point.${EXTRA_NOTE[get('slug')] ?? ''}`,
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`,
    sourceType: 'database',
    sourceCitation: `U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, ${DATASET_LABEL[ds]}, FDC ID ${fdcId}: ${get('usdaDescription')}. Public domain (CC0). Accessed ${VERIFIED_AT}.`,
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  };
});

const slugs = new Set<string>();
for (const r of records) { if (slugs.has(r.slug)) throw new Error(`Duplicate slug ${r.slug}`); slugs.add(r.slug); }
fs.writeFileSync(OUT, JSON.stringify(records, null, 2) + '\n');
console.log(`Wrote ${records.length} USDA everyday food records to ${path.relative(process.cwd(), OUT)}`);
