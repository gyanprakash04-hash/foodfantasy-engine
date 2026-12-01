import type { NutritionFacts } from '../../pipeline/schemas/product.schema';

export const NUTRIENTS: Array<{ key: keyof NutritionFacts; label: string; unit: string; indent?: boolean }> = [
  { key: 'energyKcal', label: 'Energy', unit: 'kcal' },
  { key: 'proteinG', label: 'Protein', unit: 'g' },
  { key: 'carbohydrateG', label: 'Carbohydrate', unit: 'g' },
  { key: 'sugarsG', label: 'of which Sugars', unit: 'g', indent: true },
  { key: 'fiberG', label: 'Dietary Fibre', unit: 'g' },
  { key: 'totalFatG', label: 'Total Fat', unit: 'g' },
  { key: 'saturatedFatG', label: 'of which Saturated Fat', unit: 'g', indent: true },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
];

export function fmt(value: number | undefined, unit: string): string {
  if (value === undefined || Number.isNaN(value)) return '—';
  const v = unit === 'kcal' || unit === 'mg' ? Math.round(value) : Math.round(value * 10) / 10;
  return `${v.toLocaleString('en-IN')} ${unit}`;
}

export const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
