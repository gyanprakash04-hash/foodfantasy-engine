import {
  SECTION_LABEL, brandSlug, displayName, getApprovedProducts, hasBrand, productsByBrand, sectionFor,
  type Product, type Section,
} from './approved-data';

/**
 * Data-driven collection hubs. Each rule is a plain, checkable threshold on verified values,
 * worded as a fact about the numbers, not as a health or nutrient claim ("high protein",
 * "low sugar" are regulated claim terms under FSSAI rules, so titles state the threshold).
 */
export const MIN_COLLECTION_ITEMS = 5;
const MAX_ITEMS_PER_COLLECTION = 60;

interface Rule {
  key: string;
  title: (scope: string) => string;
  intro: (scope: string) => string;
  test: (p: Product) => boolean;
  sort: (a: Product, b: Product) => number;
  metric: (p: Product) => string;
}

const s = (p: Product) => p.nutritionPerServing!;
const n = (p: Product) => p.nutritionPer100g;
const r1 = (v: number) => Math.round(v * 10) / 10;

export const RULES: Rule[] = [
  {
    key: 'protein-10g-plus-per-100g',
    title: (sc) => `${sc} with 10 g+ Protein per 100 g`,
    intro: (sc) => `Every ${sc.toLowerCase()} item in our verified catalogue that has at least 10 g of protein per 100 g, sorted from most to least protein.`,
    test: (p) => n(p).proteinG >= 10,
    sort: (a, b) => n(b).proteinG - n(a).proteinG,
    metric: (p) => `${r1(n(p).proteinG)} g protein / 100 g · ${Math.round(s(p).energyKcal)} kcal per serving`,
  },
  {
    key: 'under-200-kcal-per-serving',
    title: (sc) => `${sc} Under 200 kcal per Serving`,
    intro: (sc) => `Verified ${sc.toLowerCase()} items whose declared serving has fewer than 200 kcal, lowest first.`,
    test: (p) => s(p).energyKcal < 200,
    sort: (a, b) => s(a).energyKcal - s(b).energyKcal,
    metric: (p) => `${Math.round(s(p).energyKcal)} kcal per ${p.servingLabel}`,
  },
  {
    key: 'under-400-kcal-per-serving',
    title: (sc) => `${sc} Under 400 kcal per Serving`,
    intro: (sc) => `Verified ${sc.toLowerCase()} items whose declared serving has fewer than 400 kcal, lowest first.`,
    test: (p) => s(p).energyKcal < 400,
    sort: (a, b) => s(a).energyKcal - s(b).energyKcal,
    metric: (p) => `${Math.round(s(p).energyKcal)} kcal per ${p.servingLabel}`,
  },
  {
    key: 'sugar-5g-or-less-per-100g',
    title: (sc) => `${sc} with 5 g Sugar or Less per 100 g`,
    intro: (sc) => `Verified ${sc.toLowerCase()} items that declare total sugars of 5 g or less per 100 g. Items whose source does not state sugars are not included.`,
    test: (p) => n(p).sugarsG !== undefined && n(p).sugarsG! <= 5,
    sort: (a, b) => n(a).sugarsG! - n(b).sugarsG!,
    metric: (p) => `${r1(n(p).sugarsG!)} g sugars / 100 g`,
  },
  {
    key: 'sodium-under-400mg-per-serving',
    title: (sc) => `${sc} Under 400 mg Sodium per Serving`,
    intro: (sc) => `Verified ${sc.toLowerCase()} items whose declared serving has less than 400 mg sodium. Items whose source does not state sodium are not included.`,
    test: (p) => s(p).sodiumMg !== undefined && s(p).sodiumMg! < 400,
    sort: (a, b) => s(a).sodiumMg! - s(b).sodiumMg!,
    metric: (p) => `${Math.round(s(p).sodiumMg!)} mg sodium per serving`,
  },
  {
    key: 'vegetarian',
    title: (sc) => `Vegetarian ${sc}`,
    intro: (sc) => `${sc} items that are vegetarian: marked with the green dot by their source, or single-ingredient plant and dairy foods. Items without that information are not included.`,
    test: (p) => p.isVegetarian === true,
    sort: (a, b) => displayName(a).localeCompare(displayName(b)),
    metric: (p) => `${Math.round(s(p).energyKcal)} kcal per serving`,
  },
];

export interface Collection {
  slug: string;
  title: string;
  intro: string;
  items: Product[];
  metric: (p: Product) => string;
  scopeHref: string;
  scopeLabel: string;
}

let cache: Collection[] | null = null;

/** All collections with at least MIN_COLLECTION_ITEMS items. Smaller ones are never built. */
export function getCollections(): Collection[] {
  if (cache) return cache;
  const scopes: Array<{ key: string; label: string; href: string; items: Product[] }> = [];
  for (const section of ['restaurant', 'packaged-foods', 'foods'] as Section[]) {
    scopes.push({ key: section, label: SECTION_LABEL[section], href: `/${section}/`, items: getApprovedProducts().filter((p) => sectionFor(p.category) === section) });
  }
  for (const [slug, b] of productsByBrand()) {
    scopes.push({ key: slug, label: `${b.name} Menu`, href: `/brands/${slug}/`, items: b.products.filter(hasBrand) });
  }
  const out: Collection[] = [];
  for (const scope of scopes) {
    for (const rule of RULES) {
      const items = scope.items.filter(rule.test).sort((a, b) => rule.sort(a, b) || a.slug.localeCompare(b.slug));
      if (items.length < MIN_COLLECTION_ITEMS) continue;
      // A brand scope identical to its section scope would be a duplicate page.
      const slug = `${scope.key}-${rule.key}`;
      const dup = out.find((c) => c.items.length === items.length && c.items.every((x, i) => x.slug === items[i].slug));
      if (dup) continue;
      out.push({
        slug,
        title: rule.title(scope.label),
        intro: rule.intro(scope.label),
        items: items.slice(0, MAX_ITEMS_PER_COLLECTION),
        metric: rule.metric,
        scopeHref: scope.href,
        scopeLabel: scope.label,
      });
    }
  }
  cache = out;
  return out;
}

export const collectionsFor = (p: Product) => getCollections().filter((c) => c.items.some((x) => x.slug === p.slug));
export const brandCollections = (brand: string) => getCollections().filter((c) => c.slug.startsWith(`${brandSlug(brand)}-`));
