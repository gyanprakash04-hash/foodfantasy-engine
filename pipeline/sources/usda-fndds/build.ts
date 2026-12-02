/**
 * Builds pipeline/raw/usda-fndds-indian-dishes.json from dishes.tsv.
 *
 * Source: USDA FoodData Central, Survey (FNDDS) data type, 2021-2023 release published 2024-10-31.
 * Public domain (CC0 1.0); every record cites FoodData Central. Values (per 100 g) were copied
 * verbatim on 2026-12-02 from the FDC portal JSON for each ID (nutrient numbers 208, 203, 204, 205,
 * 291, 269, 606, 307). The serving is one of the portions FNDDS itself lists for that food.
 *
 * FNDDS values are calculated from US recipes (ingredients listed on each FDC page), not lab
 * analysis of Indian restaurant or home food, and every page says so. Indian dishes that FDC does
 * not list by name (gulab jamun, jalebi, lassi, poha, dhokla, rajma, chole and others) are NOT
 * filled with proxies. FNDDS naan, chapati and paratha are skipped because they copy the SR Legacy
 * records we already publish, and FNDDS paneer is skipped because its recipe-derived carbs
 * (22 g/100 g) do not describe paneer; Amul's label is used instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/usda-fndds-indian-dishes.json');
const VERIFIED_AT = '2026-12-02';

const lines = fs.readFileSync(path.join(HERE, 'dishes.tsv'), 'utf-8').trim().split('\n');
const header = lines[0].split('\t');
const NUTRIENTS = ['energyKcal', 'proteinG', 'totalFatG', 'carbohydrateG', 'fiberG', 'sugarsG', 'saturatedFatG', 'sodiumMg'];

const records = lines.slice(1).map((line) => {
  const c = line.split('\t');
  const get = (k: string) => c[header.indexOf(k)] ?? '';
  const per100: Record<string, number> = {};
  for (const k of NUTRIENTS) if (get(k) !== '') per100[k] = Number(get(k));
  const fdcId = get('fdcId');
  return {
    id: `usda-fndds-${fdcId}`,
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
    customizationNotes: `USDA FNDDS values for "${get('usdaDescription')}" (FDC ID ${fdcId}), calculated from a standard US recipe. Home and restaurant versions in India vary with oil, ghee and portion; treat this as a reference point.`,
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`,
    sourceType: 'database',
    sourceCitation: `U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, Survey (FNDDS), FDC ID ${fdcId}: ${get('usdaDescription')}. Public domain (CC0). Accessed ${VERIFIED_AT}.`,
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  };
});

fs.writeFileSync(OUT, JSON.stringify(records, null, 2) + '\n');
console.log(`Wrote ${records.length} USDA FNDDS dish records to ${path.relative(process.cwd(), OUT)}`);
