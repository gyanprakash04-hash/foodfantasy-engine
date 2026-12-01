import fs from 'node:fs';
import path from 'node:path';
import { buildHubs, hubPath, isIndexablePlace, placePath, type Hub, type Outlet } from './directory';
import { displayName, getApprovedProducts, productPath } from './approved-data';

/**
 * Reads the directory export written by `scripts/pseo_food_pipeline.py --export`.
 * Only `published` records are ever exported; an empty or missing folder builds no
 * /best/ or /place/ pages at all (the site still builds).
 */
const DIR = path.resolve(process.cwd(), 'src/data/directory/approved');

let cache: Outlet[] | null = null;
let hubCache: Hub[] | null = null;

function looksLikeOutlet(x: unknown): x is Outlet {
  const o = x as Outlet;
  return (
    !!o &&
    typeof o.id === 'string' &&
    typeof o.slug === 'string' &&
    /^[a-z0-9-]+$/.test(o.slug) &&
    o.status === 'published' &&
    typeof o.name === 'string' &&
    typeof o.lat === 'number' &&
    typeof o.lng === 'number' &&
    typeof o.bayesian_score === 'number' &&
    Array.isArray(o.must_try_dishes) &&
    // Curated records always name dishes; OpenStreetMap has none, so it must not carry any.
    (o.data_source === 'openstreetmap' ? o.must_try_dishes.length === 0 : o.must_try_dishes.length > 0) &&
    Array.isArray(o.pros) &&
    Array.isArray(o.cons) &&
    Array.isArray(o.faqs) &&
    Array.isArray(o.nearby) &&
    Array.isArray(o.cuisines) &&
    !!o.amenities &&
    typeof o.amenities === 'object' &&
    typeof o.data_source === 'string' &&
    typeof o.verified_at === 'string'
  );
}

export function getOutlets(): Outlet[] {
  if (cache) return cache;
  if (!fs.existsSync(DIR)) return (cache = []);
  const out: Outlet[] = [];
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf-8'));
    if (!looksLikeOutlet(parsed)) throw new Error(`[directory] ${file} is not a valid published outlet record.`);
    out.push(parsed);
  }
  return (cache = out);
}

export const getHubs = (): Hub[] => (hubCache ??= buildHubs(getOutlets()));

/** Nutrition pages the dish callout may link to. */
export const nutritionCatalogue = () => getApprovedProducts().map((p) => ({ name: displayName(p), href: productPath(p) }));

export const lastUpdated = (outlets: Pick<Outlet, 'published_at' | 'verified_at'>[]) =>
  outlets.map((o) => o.verified_at).sort().at(-1) ?? null;

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : null);

/** Every URL for /sitemap-pseo.xml, sorted. Thin OSM place pages (noindex) are left out. */
export function pseoEntries(): Array<{ loc: string; lastmod: string | null }> {
  const hubs = getHubs();
  const entries = [
    ...(hubs.length ? [{ loc: '/best/', lastmod: day(lastUpdated(getOutlets())) }] : []),
    ...hubs.map((h) => ({ loc: hubPath(h), lastmod: day(lastUpdated(h.outlets)) })),
    ...getOutlets()
      .filter(isIndexablePlace)
      .map((o) => ({ loc: placePath(o), lastmod: day(o.verified_at) })),
  ];
  return entries.sort((a, b) => a.loc.localeCompare(b.loc));
}
