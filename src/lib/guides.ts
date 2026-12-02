import { displayName, productPath, type Product } from './approved-data';
import { bySlug } from './tools';

/**
 * Editorial guides. Every number a guide shows is read from an approved product at build time
 * (see `food()` below), so a guide can never drift from the data pages it links to. If a slug
 * disappears from the approved set, the build fails instead of printing a stale figure.
 */
export interface Guide {
  slug: string;
  title: string;
  /** Meta description and card text. */
  description: string;
  published: string; // YYYY-MM-DD
  updated: string; // YYYY-MM-DD
}

export const GUIDES: Guide[] = [
  {
    slug: 'indian-vegetarian-protein-chart',
    title: 'Indian Vegetarian Protein Chart (Per 100 g, Verified Data)',
    description: 'Protein per 100 g and per 100 kcal for dals, beans, soy, dairy, nuts, seeds and grains, from USDA FoodData Central, with notes on dry vs cooked weight.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'roti-vs-rice-calories',
    title: 'Roti vs Rice: Exact Calorie and Macro Breakdown by Weight',
    description: 'Chapati, paratha, naan and cooked white, brown and parboiled rice compared per 100 g and per equal-calorie portion, using USDA FoodData Central values.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'mcdonalds-india-menu-calories',
    title: "McDonald's India Menu Calories: Lowest to Highest",
    description: "Every item on McDonald's India's published West & South nutrition chart, ranked by calories per serving, with protein, fat and sodium.",
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'protein-in-indian-breakfast-foods',
    title: 'Protein in Indian Breakfast Foods, Compared Per Serving',
    description: 'How much protein oats, eggs, besan, sooji, milk, curd, paneer-style cottage cheese, sprouts and peanuts add to breakfast, from verified per-100 g data.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'how-to-read-indian-nutrition-labels-fssai',
    title: 'How to Read Indian Nutrition Labels: FSSAI Rules Explained',
    description: 'What an Indian food label must show under FSSAI labelling rules, how to read per 100 g vs per serve, and what protein, sugar and fat claims on the front are allowed to mean.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'ghee-vs-butter-vs-mustard-oil',
    title: 'Ghee vs Butter vs Mustard Oil: Calories and Fat Compared',
    description: 'Calories and saturated fat in ghee, butter, mustard, coconut, sesame and rice bran oil per 100 g and per 5 g, plus why we do not print smoke-point numbers.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'indian-nuts-and-seeds-nutrition',
    title: 'Indian Nuts and Seeds Nutrition Comparison (Per 100 g and Per 30 g)',
    description: 'Almonds, cashews, pistachios, walnuts, peanuts, flax, chia, pumpkin, sunflower, sesame and poppy seeds compared on calories, protein, fat and fibre.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
  {
    slug: 'low-calorie-indian-snacks-under-200-kcal',
    title: 'Low-Calorie Indian Snacks Under 200 kcal: Real Portions',
    description: 'Fruit, sprouts, chana, peanuts, curd and McDonald’s India items worked out to portions under 200 kcal, from verified nutrition data.',
    published: '2026-12-02',
    updated: '2026-12-02',
  },
];

export const guidePath = (g: Guide | string) => `/guides/${typeof g === 'string' ? g : g.slug}/`;
export const guideBySlug = (slug: string) => {
  const g = GUIDES.find((x) => x.slug === slug);
  if (!g) throw new Error(`Unknown guide ${slug}`);
  return g;
};

/** Minimum words of body text for a guide to be indexable. ship.ts enforces it on the built HTML. */
export const GUIDE_MIN_WORDS = 900;

export interface Food {
  p: Product;
  name: string;
  url: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  satFat?: number;
  fibre?: number;
  sugars?: number;
  sodium?: number;
  /** Values for `grams` of the food. */
  at: (grams: number) => { kcal: number; protein: number; carbs: number; fat: number; fibre?: number; satFat?: number; sodium?: number };
  /** Grams of this food that contain `kcal` kilocalories. */
  gramsFor: (kcal: number) => number;
}

export function food(slug: string): Food {
  const p = bySlug(slug);
  const n = p.nutritionPer100g;
  const scale = (v: number | undefined, g: number) => (v === undefined ? undefined : (v * g) / 100);
  return {
    p,
    name: displayName(p).replace(/ \(USDA reference\)$/, ''),
    url: productPath(p),
    kcal: n.energyKcal,
    protein: n.proteinG,
    carbs: n.carbohydrateG,
    fat: n.totalFatG,
    satFat: n.saturatedFatG,
    fibre: n.fiberG,
    sugars: n.sugarsG,
    sodium: n.sodiumMg,
    at: (g) => ({
      kcal: (n.energyKcal * g) / 100,
      protein: (n.proteinG * g) / 100,
      carbs: (n.carbohydrateG * g) / 100,
      fat: (n.totalFatG * g) / 100,
      fibre: scale(n.fiberG, g),
      satFat: scale(n.saturatedFatG, g),
      sodium: scale(n.sodiumMg, g),
    }),
    gramsFor: (kcal) => (kcal / n.energyKcal) * 100,
  };
}

/** Display helpers: whole kcal / mg, one decimal for grams. */
export const k = (v: number) => String(Math.round(v));
export const g1 = (v: number | undefined) => (v === undefined ? '–' : String(Math.round(v * 10) / 10));
export const pct = (v: number) => `${Math.round(v)}%`;
