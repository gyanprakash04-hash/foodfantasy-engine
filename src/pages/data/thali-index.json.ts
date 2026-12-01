import type { APIRoute } from 'astro';
import { displayName, getApprovedProducts, productPath } from '../../lib/approved-data';

// Compact, prerendered index for the thali calculator. Fetched on demand so product data
// never bloats the calculator's HTML. Columns: [kcal, protein, carbs, fat, sugars, fibre, sodium] per 100 g.
export const GET: APIRoute = () => {
  const items = getApprovedProducts().map((p) => {
    const n = p.nutritionPer100g;
    return {
      n: displayName(p),
      u: productPath(p),
      s: [
        [p.servingLabel, p.servingSizeG],
        ...p.additionalServings.map((x) => [x.label, x.grams]),
        ['100 g', 100],
      ],
      f: [n.energyKcal, n.proteinG, n.carbohydrateG, n.totalFatG, n.sugarsG ?? null, n.fiberG ?? null, n.sodiumMg ?? null],
    };
  });
  return new Response(JSON.stringify({ v: 1, items }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
