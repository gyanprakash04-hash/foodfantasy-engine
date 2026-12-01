/**
 * Builds pipeline/raw/usda-fdc-staples.json from foods.tsv.
 *
 * Source: USDA FoodData Central, SR Legacy data type. Public domain (CC0 1.0); USDA asks that
 * FoodData Central be cited, which every record does via sourceCitation. Values in foods.tsv
 * are copied verbatim (per 100 g) from each food's page at https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients
 * on 2026-12-01 (batch 1, 19 foods) and 2026-12-01 (batch 3, 44 foods) and 2026-12-01 (batch 4, 33 foods) and 2026-12-01 (batch 5, 31 foods), all read from the FDC portal JSON for each ID. Empty cells = not reported by USDA for that food.
 *
 * These are US-analysed reference foods, not Indian brand or IFCT data, and every page says so.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../../raw/usda-fdc-staples.json');
const VERIFIED_AT = '2026-12-01';

const lines = fs.readFileSync(path.join(HERE, 'foods.tsv'), 'utf-8').trim().split('\n');
const header = lines[0].split('\t');
const NUTRIENTS = ['energyKcal', 'proteinG', 'totalFatG', 'carbohydrateG', 'fiberG', 'sugarsG', 'saturatedFatG', 'sodiumMg'];

const records = lines.slice(1).map((line) => {
  const c = line.split('\t');
  const get = (k: string) => c[header.indexOf(k)] ?? '';
  const per100: Record<string, number> = {};
  for (const k of NUTRIENTS) if (get(k) !== '') per100[k] = Number(get(k));
  const fdcId = get('fdcId');
  return {
    id: `usda-fdc-${fdcId}`,
    slug: `${get('slug')}-usda`,
    brand: 'USDA FoodData Central',
    productName: `${get('productName')} (USDA reference)`,
    category: 'staple-ingredients',
    isVegetarian: get('veg') === 'true',
    servingSizeG: 100,
    servingLabel: '100 g',
    additionalServings: [],
    packSizesG: [],
    nutritionPer100g: per100,
    customizationNotes: `USDA reference values for "${get('usdaDescription')}" (FDC ID ${fdcId}), analysed on US samples. Indian varieties and brands can differ; check the pack where there is one.`,
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`,
    sourceType: 'database',
    sourceCitation: `U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, SR Legacy, FDC ID ${fdcId}: ${get('usdaDescription')}. Public domain (CC0). Accessed ${VERIFIED_AT}.`,
    verifiedAt: VERIFIED_AT,
    status: 'approved',
  };
});

fs.writeFileSync(OUT, JSON.stringify(records, null, 2) + '\n');
console.log(`Wrote ${records.length} USDA FDC records to ${path.relative(process.cwd(), OUT)}`);
