import { z } from 'zod';

export const NutritionFactsSchema = z.object({
  energyKcal: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbohydrateG: z.number().nonnegative(),
  totalFatG: z.number().nonnegative(),
  saturatedFatG: z.number().nonnegative().optional(),
  sugarsG: z.number().nonnegative().optional(),
  fiberG: z.number().nonnegative().optional(),
  sodiumMg: z.number().nonnegative().optional(),
});

export type NutritionFacts = z.infer<typeof NutritionFactsSchema>;

export const ServingUnitSchema = z.object({
  label: z.string().min(2),
  grams: z.number().positive(),
});

export type ServingUnit = z.infer<typeof ServingUnitSchema>;

export const ProductCategorySchema = z.enum([
  'packaged-snacks',
  'dairy-beverages',
  'biscuits-bakery',
  'qsr-menu',
  'cooked-meals',
  'health-supplements',
  'staple-ingredients',
  'breakfast-cereals',
  'instant-foods',
  'sauces-spreads',
  'flours-pulses',
]);

export type ProductCategory = z.infer<typeof ProductCategorySchema>;

export const ProductRecordSchema = z.object({
  id: z.string().min(3),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  brand: z.string().min(1),
  productName: z.string().min(2),
  category: ProductCategorySchema,
  isVegetarian: z.boolean().optional(),

  servingSizeG: z.number().positive(),
  servingLabel: z.string().min(2),
  additionalServings: z.array(ServingUnitSchema).default([]),
  packSizesG: z.array(z.number().positive()).default([]),

  nutritionPer100g: NutritionFactsSchema,
  nutritionPerServing: NutritionFactsSchema.optional(),
  /** True when the source publishes per-serving values only and per-100 g was calculated from them. */
  per100gDerived: z.boolean().optional(),

  ingredients: z.array(z.string()).optional(),
  allergens: z.array(z.string()).optional(),
  preparationMethod: z.string().optional(),
  customizationNotes: z.string().optional(),

  sourceUrl: z.string().url(),
  /** Human-readable citation, e.g. for a printed database such as ICMR-NIN IFCT 2017. */
  sourceCitation: z.string().min(5).optional(),
  sourceType: z.enum(['official-label', 'official-menu', 'database']),
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['draft', 'review', 'approved']),
});

export type ProductRecord = z.infer<typeof ProductRecordSchema>;
