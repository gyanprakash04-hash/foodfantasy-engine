import type { APIRoute } from 'astro';
import { SECTION_LABEL, productsByBrand, productsInSection, type Section } from '../lib/approved-data';
import { getCollections } from '../lib/collections';
import { OSM_DATASET_PATH, hubPath } from '../lib/directory';
import { getHubs, getOutlets } from '../lib/directory-data';
import { SITE, absoluteUrl, publisherName } from '../lib/site';
import { TOOLS, toolPath } from '../lib/tools';
import { GUIDES, guidePath } from '../lib/guides';

// /llms.txt (https://llmstxt.org): a plain-Markdown map of the site for AI search engines.
export const GET: APIRoute = () => {
  const L: string[] = [];
  L.push(`# ${SITE.name}`, '');
  L.push(`> ${SITE.tagline}, plus a hyperlocal directory of where to eat popular Indian dishes. Published by ${publisherName()} (${SITE.url}).`, '');

  L.push('## Data provenance standards', '');
  L.push('- Nutrition values are reproduced from an official product label, an official restaurant nutrition disclosure, or a published food-composition database. Every page cites its source URL and verification date. Values are never estimated or invented.');
  L.push('- Directory outlets are listed only when their details come from a FoodFantasy field visit, a submission confirmed by the outlet owner, a licensed dataset, or OpenStreetMap. Listings scraped from third-party review sites are not accepted.');
  L.push(`- OpenStreetMap-sourced outlets (name, location, address, cuisine, hours as tagged on OSM; no prices, ratings or reviews added) are © OpenStreetMap contributors under the ODbL 1.0. FoodFantasy has not visited them. The derived data is published at ${absoluteUrl(OSM_DATASET_PATH)}.`);
  L.push('- Ratings are shown with their source. Only ratings collected by FoodFantasy itself are published as structured-data ratings.');
  L.push('- Directory rankings use a Bayesian average: ((3.8 × 30) + (rating × ratings)) ÷ (30 + ratings). Lists without real ratings are alphabetical, not ranked. A list is published only when at least three outlets qualify.');
  L.push(`- Editorial policy: ${absoluteUrl('/editorial-policy/')}`, `- Contact: ${SITE.contactEmail}`, '');

  L.push('## Nutrition hubs', '');
  for (const section of ['packaged-foods', 'restaurant', 'foods'] as Section[]) {
    const n = productsInSection(section).length;
    if (n) L.push(`- [${SECTION_LABEL[section]}](${absoluteUrl(`/${section}/`)}): ${n} items`);
  }
  L.push('');
  L.push('## Tools', '');
  for (const t of TOOLS) L.push(`- [${t.name}](${absoluteUrl(toolPath(t))}): ${t.blurb}`);
  L.push('');
  L.push('## Guides', '');
  for (const g of GUIDES) L.push(`- [${g.title}](${absoluteUrl(guidePath(g))}): ${g.description}`);
  L.push('');
  L.push('## Brands and collections', '');
  const brands = [...productsByBrand().entries()].sort((a, b) => b[1].products.length - a[1].products.length || a[0].localeCompare(b[0])).slice(0, 10);
  for (const [slug, b] of brands) L.push(`- [${b.name} nutrition](${absoluteUrl(`/brands/${slug}/`)}): ${b.products.length} items`);
  for (const c of getCollections().slice(0, 10)) L.push(`- [${c.title}](${absoluteUrl(`/collections/${c.slug}/`)})`);
  L.push('');

  const hubs = getHubs();
  L.push('## City and locality dish hubs', '');
  if (hubs.length === 0) {
    L.push('- The directory is being built; no ranked lists are published yet.');
  } else {
    L.push(`- [All lists by city](${absoluteUrl('/best/')}): ${hubs.length} lists, ${getOutlets().length} sourced outlets`);
    const top = [...hubs].sort((a, b) => b.outlets.length - a.outlets.length || a.slug.localeCompare(b.slug)).slice(0, 25);
    for (const h of top) L.push(`- [${h.h1}](${absoluteUrl(hubPath(h))}): ${h.outlets.length} places`);
  }
  L.push('', '## Sitemaps', '', `- ${absoluteUrl('/sitemap-index.xml')}`, `- ${absoluteUrl('/sitemap-pseo.xml')}`, '');

  return new Response(L.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
