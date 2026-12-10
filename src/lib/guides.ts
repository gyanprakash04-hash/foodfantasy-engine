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
  /** Prose-word floor for this guide, when it is stricter than GUIDE_MIN_WORDS. */
  minWords?: number;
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
    description: 'Chapati, paratha, naan, puri and cooked white, brown and parboiled rice compared per 100 g and per equal-calorie portion, using USDA FoodData Central values.',
    published: '2026-12-02',
    updated: '2026-12-10',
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
  {
    slug: 'vegetarian-indian-diet-plan-100g-protein',
    title: 'Vegetarian Indian Diet Plan for 100 g Protein a Day (Dal, Paneer & Soya)',
    description: 'Two full vegetarian days that reach 100 g of protein using dals, besan, paneer, curd, tofu and soy flour, with every gram traced to label or USDA data.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'low-calorie-fast-food-orders-india',
    title: "Lowest-Calorie Fast Food Orders in India: McDonald's & KFC Compared",
    description: "Complete McDonald's India and KFC India orders worked out per serving, the add-ons that double a meal, and why Domino's and Burger King are not included yet.",
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'indian-dals-pulses-nutrition-chart',
    title: 'Indian Dals & Pulses Nutrition Chart: Protein, Fibre & Calories Compared',
    description: 'Masoor, moong, tur, urad, chana dal, rajma, kabuli chana and besan compared from pack labels, cross-checked against USDA, plus what a cooked katori holds.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'whole-wheat-atta-vs-multigrain-atta-vs-maida',
    title: 'Whole Wheat Atta vs Multigrain Atta vs Maida: Roti Flour Nutrition Guide',
    description: 'Chakki, sharbati, MP, multigrain, millet, ragi and gluten-free atta compared with maida on calories, protein and fibre, per 100 g and per roti.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'indian-office-lunch-under-500-calories',
    title: 'Indian Office Lunch Ideas Under 500 Calories',
    description: 'Seven tiffin, ready-to-eat and takeaway lunches under 500 kcal, worked out from verified data, with the cooking fat and sodium most people miss.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'sodium-and-sugar-in-indian-packaged-foods',
    title: 'Sodium & Sugar in Indian Packaged Foods: How to Read the Label',
    description: 'Sodium and total sugars in MAGGI noodles, sauces, Kellogg’s cereals, Amul cheese, butter and chocolate, and MTR ready meals, read straight from each brand’s panel.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'south-indian-breakfast-calories-protein',
    title: 'South Indian Breakfast Calories & Protein: Idli, Dosa, Vada & Upma Compared',
    description: 'Idli, plain and masala dosa, medu vada, upma, sambar and pongal compared per piece and per plate, with what chutney and the tea on the side add.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'indian-sweets-mithai-calories',
    title: 'Indian Sweets Calorie Guide: Barfi, Besan Ladoo & Firni Compared',
    description: 'Calories and sugar in a piece of barfi, a besan ladoo and a bowl of firni, set against chocolate, dried fruit and chai, and which popular mithai still lack verified data.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'fibre-in-indian-foods-per-serving',
    title: 'Fibre in Indian Foods: Dals, Grains, Fruit & Vegetables Ranked per Serving',
    description: 'Dietary fibre in a katori of rajma, chana and dal, in rotis, rice, guava, vegetables and seeds, ranked by realistic portion from USDA data, plus a sample day.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'vegetarian-post-workout-meals-india',
    title: 'Vegetarian Post-Workout Meals in India: Macro Breakdown of 9 Plates',
    description: 'Curd bowls, paneer bhurji, dal-chawal, chana chaat, besan chilla, tofu rice and more, with protein, carbs, fat and calories worked out from verified data.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'biryani-vs-pulao-calories',
    title: 'Biryani vs Pulao: Calories, Fat & Portion Size Compared',
    description: 'Vegetable, chicken and meat biryani against vegetable pulao and plain rice, per 100 g and at real portion weights, with what ghee, raita and salan add.',
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'pizza-hut-india-menu-calories',
    title: 'Pizza Hut India Menu Calories: Every Pan Pizza and Side by Size',
    description: "Every pan pizza on Pizza Hut India's nutrition booklet in personal, medium and large, per pizza and per slice, plus garlic breads, fries, pastas and wings.",
    published: '2026-12-02',
    updated: '2026-12-02',
    minWords: 1200,
  },
  {
    slug: 'subway-india-menu-calories',
    title: 'Subway India Menu Calories: Lowest-Calorie Subs, Salads & Wraps Ranked',
    description: "Every 6-inch sub, salad, wrap, rice bowl and bread on Subway India's August 2026 nutrition chart, ranked by calories, with protein, fat and sodium per serving.",
    published: '2026-12-10',
    updated: '2026-12-10',
    minWords: 1200,
  },
  {
    slug: 'indian-tea-and-coffee-calories',
    title: 'Indian Tea & Coffee Calories: Chai with Milk & Sugar vs Black Coffee',
    description: 'How many calories milk and sugar add to a cup of chai or coffee, built from verified milk and sugar data, plus café cold coffee, cappuccino and plant-milk swaps.',
    published: '2026-12-10',
    updated: '2026-12-10',
    minWords: 1200,
  },
  {
    slug: 'fast-food-burger-vs-sub-calories-india',
    title: "Burger or Sub? McDonald's, KFC & Subway India Calories Compared",
    description: "Veg and chicken burgers from McDonald's India and KFC India against Subway India's 6-inch subs: calories, protein per calorie, sodium and weight, from each chain's own chart.",
    published: '2026-12-10',
    updated: '2026-12-10',
    minWords: 1200,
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
  at: (grams: number) => { kcal: number; protein: number; carbs: number; fat: number; fibre?: number; satFat?: number; sugars?: number; sodium?: number };
  /** Serving size the source declares, in grams. */
  servingG: number;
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
      sugars: scale(n.sugarsG, g),
      sodium: scale(n.sodiumMg, g),
    }),
    servingG: p.servingSizeG,
    gramsFor: (kcal) => (kcal / n.energyKcal) * 100,
  };
}

/** Display helpers: whole kcal / mg, one decimal for grams. */
export const k = (v: number) => String(Math.round(v));
export const g1 = (v: number | undefined) => (v === undefined ? '–' : String(Math.round(v * 10) / 10));
export const pct = (v: number) => `${Math.round(v)}%`;
