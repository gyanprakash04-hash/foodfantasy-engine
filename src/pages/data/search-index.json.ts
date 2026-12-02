import type { APIRoute } from 'astro';
import { SECTION_LABEL, displayName, getApprovedProducts, productPath, productsByBrand, sectionFor } from '../../lib/approved-data';
import { getComparePairs, pairTitle } from '../../lib/compare';
import { GUIDES, guidePath } from '../../lib/guides';
import { TOOLS, toolPath } from '../../lib/tools';
import { getCollections } from '../../lib/collections';
import { getHubs } from '../../lib/directory-data';
import { hubPath } from '../../lib/directory';

/**
 * Site search index, prerendered at build and fetched by the search box on first focus.
 * Every entry is a page that exists in this build. Columns: t = title, u = path, k = kind,
 * c = kcal per 100 g (foods only, straight from the approved record).
 */
export const GET: APIRoute = () => {
  const items: Array<{ t: string; u: string; k: string; c?: number }> = [
    ...TOOLS.map((t) => ({ t: t.name, u: toolPath(t), k: 'Tool' })),
    ...GUIDES.map((g) => ({ t: g.title, u: guidePath(g), k: 'Guide' })),
    ...getApprovedProducts().map((p) => ({
      t: displayName(p),
      u: productPath(p),
      k: SECTION_LABEL[sectionFor(p.category)],
      c: Math.round(p.nutritionPer100g.energyKcal),
    })),
    ...[...productsByBrand().entries()].map(([slug, b]) => ({ t: `${b.name} (all items)`, u: `/brands/${slug}/`, k: 'Brand' })),
    ...getCollections().map((c) => ({ t: c.title, u: `/collections/${c.slug}/`, k: 'Collection' })),
    ...getComparePairs().map((x) => ({ t: pairTitle(x), u: `/compare/${x.slug}/`, k: 'Comparison' })),
    ...getHubs().map((h) => ({ t: h.h1, u: hubPath(h), k: 'Directory' })),
  ];
  return new Response(JSON.stringify({ v: 1, items }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
