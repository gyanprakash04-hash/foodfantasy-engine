import { displayName, getApprovedProducts, productPath, type Product } from './approved-data';

/** Every interactive tool. Nav, footer, /tools/, llms.txt and product-page links read from here. */
export interface Tool {
  slug: string;
  name: string;
  /** One sentence for cards and llms.txt. */
  blurb: string;
}

export const TOOLS: Tool[] = [
  {
    slug: 'daily-protein-calculator',
    name: 'Daily Protein Calculator',
    blurb: 'Your daily protein target from body weight, using the ICMR-NIN and WHO reference of 0.83 g per kg, plus the higher range sports nutrition bodies give for regular strength training.',
  },
  {
    slug: 'roti-rice-calorie-converter',
    name: 'Roti vs Rice Calorie Converter',
    blurb: 'Weigh your chapati or cooked rice and see the same calories in the other, with protein, carbs, fat and fibre side by side.',
  },
  {
    slug: 'indian-meal-calorie-calculator',
    name: 'Indian Meal Calorie Calculator',
    blurb: 'Plan a full day: breakfast, lunch, evening snack and dinner from verified foods and restaurant items, with totals per meal and for the day.',
  },
  {
    slug: 'indian-thali-calculator',
    name: 'Indian Thali Calculator',
    blurb: 'Add up one plate: pick each item and serving and get the calories and macros for the whole thali.',
  },
];

export const toolPath = (t: Tool | string) => `/tools/${typeof t === 'string' ? t : t.slug}/`;

export const PROTEIN_COLLECTION = '/collections/foods-protein-10g-plus-per-100g/';

const ROTI_RICE = /chapati|roti|naan|paratha|rice/;

/** Tools worth linking from a product page, most relevant first. */
export function toolsFor(p: Product): Tool[] {
  const by = (slug: string) => TOOLS.find((t) => t.slug === slug)!;
  const out: Tool[] = [];
  if (p.category === 'staple-ingredients' && ROTI_RICE.test(p.slug)) out.push(by('roti-rice-calorie-converter'));
  if (p.nutritionPer100g.proteinG >= 10) out.push(by('daily-protein-calculator'));
  out.push(by('indian-meal-calorie-calculator'));
  return out;
}

/** Items with 10 g+ protein per 100 g (same rule as the collections), compact for the protein calculator. */
export function proteinFoods(): Array<{ n: string; u: string; p: number; k: number; v: boolean; r: boolean }> {
  return getApprovedProducts()
    .filter((p) => p.nutritionPer100g.proteinG >= 10)
    .sort((a, b) => b.nutritionPer100g.proteinG - a.nutritionPer100g.proteinG || a.slug.localeCompare(b.slug))
    .map((p) => ({
      n: displayName(p).replace(/ \(USDA reference\)$/, ''),
      u: productPath(p),
      p: p.nutritionPer100g.proteinG,
      k: p.nutritionPer100g.energyKcal,
      v: p.isVegetarian === true,
      // raw dry pulses, grains and flours are weighed before cooking: flagged so the table says so
      r: /-raw-|-raw$|uncooked|flour|dry|-grain-|powder|seed/.test(p.slug),
    }));
}

export function bySlug(slug: string): Product {
  const p = getApprovedProducts().find((x) => x.slug === slug);
  if (!p) throw new Error(`Tool/guide data: approved product "${slug}" not found. Did its source batch change?`);
  return p;
}
