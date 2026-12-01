import type { ProductRecord } from '../schemas/product.schema';
import { scaleNutritionFrom100g } from './normalizer';

export interface RankedPeer {
  slug: string;
  productName: string;
  brand: string;
  energyKcal: number;
  proteinG: number;
  calorieDeltaVsCurrent: number;
  proteinDeltaVsCurrent: number;
}

export interface EnrichedProductPageData extends ProductRecord {
  computed: {
    macroEnergySharePct: {
      protein: number;
      carbs: number;
      fat: number;
    };
    proteinPer100Kcal: number;
    packNutritionBreakdown: Array<{
      packSizeG: number;
      servingsPerPack: number;
      totalEnergyKcal: number;
      totalProteinG: number;
      totalSugarsG?: number;
      totalSodiumMg?: number;
    }>;
    hasIngredientDisclosure: boolean;
    hasAllergenDisclosure: boolean;
    higherProteinAlternatives: RankedPeer[];
    lowerCalorieAlternatives: RankedPeer[];
  };
}

export function enrichProduct(
  record: ProductRecord,
  allApproved: ProductRecord[]
): EnrichedProductPageData {
  const n = record.nutritionPer100g;
  const totalMacroKcal = n.proteinG * 4 + n.carbohydrateG * 4 + n.totalFatG * 9 || 1;

  const packNutritionBreakdown = record.packSizesG.map((packG) => {
    const scaled = scaleNutritionFrom100g(n, packG);
    return {
      packSizeG: packG,
      servingsPerPack: Math.round((packG / record.servingSizeG) * 10) / 10,
      totalEnergyKcal: scaled.energyKcal,
      totalProteinG: scaled.proteinG,
      totalSugarsG: scaled.sugarsG,
      totalSodiumMg: scaled.sodiumMg,
    };
  });

  const peers = allApproved.filter((p) => p.category === record.category && p.slug !== record.slug);

  const toRankedPeer = (p: ProductRecord): RankedPeer => ({
    slug: p.slug,
    productName: p.productName,
    brand: p.brand,
    energyKcal: p.nutritionPer100g.energyKcal,
    proteinG: p.nutritionPer100g.proteinG,
    calorieDeltaVsCurrent: Math.round(p.nutritionPer100g.energyKcal - n.energyKcal),
    proteinDeltaVsCurrent: Math.round((p.nutritionPer100g.proteinG - n.proteinG) * 10) / 10,
  });

  const higherProteinAlternatives = peers
    .filter((p) => p.nutritionPer100g.proteinG > n.proteinG)
    .sort(
      (a, b) =>
        b.nutritionPer100g.proteinG - a.nutritionPer100g.proteinG || a.slug.localeCompare(b.slug)
    )
    .slice(0, 3)
    .map(toRankedPeer);

  const lowerCalorieAlternatives = peers
    .filter((p) => p.nutritionPer100g.energyKcal < n.energyKcal)
    .sort(
      (a, b) =>
        a.nutritionPer100g.energyKcal - b.nutritionPer100g.energyKcal || a.slug.localeCompare(b.slug)
    )
    .slice(0, 3)
    .map(toRankedPeer);

  return {
    ...record,
    computed: {
      macroEnergySharePct: {
        protein: Math.round(((n.proteinG * 4) / totalMacroKcal) * 100),
        carbs: Math.round(((n.carbohydrateG * 4) / totalMacroKcal) * 100),
        fat: Math.round(((n.totalFatG * 9) / totalMacroKcal) * 100),
      },
      proteinPer100Kcal:
        n.energyKcal > 0 ? Math.round(((n.proteinG / n.energyKcal) * 100) * 10) / 10 : 0,
      packNutritionBreakdown,
      hasIngredientDisclosure: Boolean(record.ingredients && record.ingredients.length > 0),
      hasAllergenDisclosure: Boolean(record.allergens && record.allergens.length > 0),
      higherProteinAlternatives,
      lowerCalorieAlternatives,
    },
  };
}
