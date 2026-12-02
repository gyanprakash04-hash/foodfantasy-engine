import fs from 'node:fs';
import path from 'node:path';
import type { EnrichedProductPageData } from '../../pipeline/lib/enrichment';
import type { ProductCategory } from '../../pipeline/schemas/product.schema';

export type Product = EnrichedProductPageData;

/**
 * Reads the approved release produced by `npm run ingest`.
 *
 * `src/data/approved` is normally a relative symlink into `src/data/.approved-releases/`,
 * but it may also be a plain directory (e.g. a host that copies the tree and dereferences
 * links) or missing entirely (fresh checkout, no verified data yet). realpathSync handles
 * the first two; the missing case yields an empty catalogue so the site still builds.
 */
const APPROVED_PATH = path.resolve(process.cwd(), 'src/data/approved');

let cache: Product[] | null = null;

function resolveApprovedDir(): string | null {
  try {
    const real = fs.realpathSync(APPROVED_PATH);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function looksLikeProduct(x: unknown): x is Product {
  const p = x as Product;
  return (
    !!p &&
    typeof p.slug === 'string' &&
    /^[a-z0-9-]+$/.test(p.slug) &&
    typeof p.productName === 'string' &&
    typeof p.brand === 'string' &&
    !!p.nutritionPer100g &&
    !!p.computed &&
    typeof p.sourceUrl === 'string'
  );
}

export function getApprovedProducts(): Product[] {
  if (cache) return cache;
  const dir = resolveApprovedDir();
  if (!dir) {
    console.warn(`[foodfantasy] No approved data at ${APPROVED_PATH}; building with an empty catalogue.`);
    cache = [];
    return cache;
  }
  const seen = new Set<string>();
  const out: Product[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
    if (!looksLikeProduct(parsed)) {
      throw new Error(`[foodfantasy] ${file} in approved release is not a valid product record.`);
    }
    if (seen.has(parsed.slug)) continue;
    seen.add(parsed.slug);
    out.push(parsed);
  }
  cache = out;
  return cache;
}

// ---------- routing ----------

export type Section = 'packaged-foods' | 'restaurant' | 'foods';

export const SECTION_LABEL: Record<Section, string> = {
  'packaged-foods': 'Packaged Foods',
  restaurant: 'Restaurant & QSR Menus',
  foods: 'Staple Foods & Ingredients',
};

export const CATEGORY_LABEL: Record<ProductCategory, string> = {
  'packaged-snacks': 'Packaged Snacks',
  'dairy-beverages': 'Dairy & Beverages',
  'biscuits-bakery': 'Biscuits & Bakery',
  'qsr-menu': 'Restaurant & QSR Menu',
  'cooked-meals': 'Ready Meals',
  'health-supplements': 'Health Supplements',
  'staple-ingredients': 'Staple Foods & Ingredients',
  'breakfast-cereals': 'Breakfast Cereals',
  'instant-foods': 'Instant Noodles & Pasta',
  'sauces-spreads': 'Sauces & Spreads',
  'flours-pulses': 'Atta, Flours & Dals',
};

export const sectionFor = (category: ProductCategory): Section =>
  category === 'qsr-menu' ? 'restaurant' : category === 'staple-ingredients' ? 'foods' : 'packaged-foods';

/** Generic database foods (IFCT etc.) have no brand to browse by. */
export const hasBrand = (p: { category: ProductCategory }) => p.category !== 'staple-ingredients';

export const productPath = (p: { slug: string; category: ProductCategory }) =>
  `/${sectionFor(p.category)}/${p.slug}/`;

export const brandSlug = (brand: string) =>
  brand
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const brandPath = (brand: string) => `/brands/${brandSlug(brand)}/`;

export function productsInSection(section: Section): Product[] {
  return getApprovedProducts()
    .filter((p) => sectionFor(p.category) === section)
    .sort((a, b) => a.brand.localeCompare(b.brand) || a.productName.localeCompare(b.productName));
}

export function productsByBrand(): Map<string, { name: string; products: Product[] }> {
  const map = new Map<string, { name: string; products: Product[] }>();
  for (const p of getApprovedProducts()) {
    if (!hasBrand(p)) continue;
    const key = brandSlug(p.brand);
    if (!key) continue;
    const entry = map.get(key) ?? { name: p.brand, products: [] };
    entry.products.push(p);
    map.set(key, entry);
  }
  for (const v of map.values()) v.products.sort((a, b) => a.productName.localeCompare(b.productName));
  return map;
}

/** Same brand + same category, excluding self. Deterministic order for stable HTML. */
export function relatedFromBrand(p: Product, limit = 6): Product[] {
  return getApprovedProducts()
    .filter((o) => o.slug !== p.slug && hasBrand(p) && o.brand === p.brand)
    .sort((a, b) => Number(b.category === p.category) - Number(a.category === p.category) || a.slug.localeCompare(b.slug))
    .slice(0, limit);
}

// ---------- thin-content guard ----------

const OPTIONAL_NUTRIENTS = ['saturatedFatG', 'sugarsG', 'fiberG', 'sodiumMg'] as const;

/**
 * A page is offered to search engines only when it carries enough verified detail to be
 * genuinely useful. Pages that fail still build (users can reach them via links), but get
 * `noindex` and are left out of the sitemap. Tune the rule here, in one place.
 */
export function isIndexable(p: Product): boolean {
  const optionalCount = OPTIONAL_NUTRIENTS.filter((k) => p.nutritionPer100g[k] !== undefined).length;
  const disclosure = p.computed.hasIngredientDisclosure || p.computed.hasAllergenDisclosure;
  return disclosure || optionalCount >= 2;
}

export const displayName = (p: Pick<Product, 'brand' | 'productName' | 'category'>) =>
  !hasBrand(p)
    ? p.productName
    : p.productName.toLowerCase().startsWith(p.brand.toLowerCase())
    ? p.productName.replace(/\s+/g, ' ')
    : `${p.brand} ${p.productName}`.replace(/\s+/g, ' ');

// ---------- pagination (manual, so /<section>/page/N/ never collides with product slugs) ----------

export const PAGE_SIZE = 60;

export function paginateSection(section: Section, pageNumber: number) {
  const all = productsInSection(section);
  const lastPage = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const pageUrl = (n: number) => (n === 1 ? `/${section}/` : `/${section}/page/${n}/`);
  return {
    data: all.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE),
    currentPage: pageNumber,
    lastPage,
    total: all.length,
    url: {
      prev: pageNumber > 1 ? pageUrl(pageNumber - 1) : undefined,
      next: pageNumber < lastPage ? pageUrl(pageNumber + 1) : undefined,
    },
  };
}

export function extraPageNumbers(section: Section): number[] {
  const lastPage = Math.max(1, Math.ceil(productsInSection(section).length / PAGE_SIZE));
  return Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
}
