import type { ProductCategory, ProductRecord } from '../schemas/product.schema';

export interface ValidationOutcome {
  passed: boolean;
  reasons: string[];
}

const CATEGORY_ATWATER_TOLERANCE: Record<ProductCategory, number> = {
  'dairy-beverages': 0.10,
  'health-supplements': 0.12,
  'qsr-menu': 0.15,
  'cooked-meals': 0.16,
  'packaged-snacks': 0.20,
  'biscuits-bakery': 0.20,
  // IFCT reports available carbohydrate (fibre excluded) and its own energy factors.
  'staple-ingredients': 0.15,
  'breakfast-cereals': 0.15,
  'instant-foods': 0.15,
  // Sauces and spreads: low-energy sauces have small absolute kcal, so the ratio is noisier.
  'sauces-spreads': 0.20,
  'flours-pulses': 0.15,
};

export function runQualityGate(record: ProductRecord): ValidationOutcome {
  const reasons: string[] = [];
  const n = record.nutritionPer100g;

  if (record.status !== 'approved') {
    reasons.push(`Status is '${record.status}'; must be 'approved' for publishing.`);
  }

  if (n.saturatedFatG !== undefined && n.saturatedFatG > n.totalFatG + 0.5) {
    reasons.push(`Saturated fat (${n.saturatedFatG}g) exceeds total fat (${n.totalFatG}g).`);
  }
  if (n.sugarsG !== undefined && n.sugarsG > n.carbohydrateG + 0.5) {
    reasons.push(`Sugars (${n.sugarsG}g) exceed total carbohydrates (${n.carbohydrateG}g).`);
  }

  const digestibleCarbs =
    n.fiberG !== undefined ? Math.max(0, n.carbohydrateG - n.fiberG * 0.5) : n.carbohydrateG;
  const expectedKcal = n.proteinG * 4 + digestibleCarbs * 4 + n.totalFatG * 9;

  if (expectedKcal > 20) {
    const tolerance = CATEGORY_ATWATER_TOLERANCE[record.category];
    const diffRatio = Math.abs(n.energyKcal - expectedKcal) / expectedKcal;
    if (diffRatio > tolerance) {
      reasons.push(
        `Energy mismatch for ${record.category}: declared ${n.energyKcal} kcal vs expected ~${Math.round(expectedKcal)} kcal (exceeds ${Math.round(tolerance * 100)}% tolerance).`
      );
    }
  }

  if (record.nutritionPerServing) {
    const expectedServingKcal = (n.energyKcal * record.servingSizeG) / 100;
    const servingDiff = Math.abs(record.nutritionPerServing.energyKcal - expectedServingKcal);
    if (servingDiff > 5) {
      reasons.push(
        `Per-serving calories (${record.nutritionPerServing.energyKcal}) do not match per-100g scaling (${Math.round(expectedServingKcal)}).`
      );
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
  };
}
