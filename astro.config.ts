import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { getApprovedProducts, isIndexable, productPath, productsByBrand } from './src/lib/approved-data';
import { SITE } from './src/lib/site';

// Pages that render with `noindex` must not be advertised in the sitemap.
const noindexPaths = new Set<string>([
  '/404/',
  '/search/',
  ...getApprovedProducts().filter((p) => !isIndexable(p)).map((p) => productPath(p)),
  ...[...productsByBrand().entries()]
    .filter(([, b]) => b.products.filter(isIndexable).length < 2)
    .map(([slug]) => `/brands/${slug}/`),
]);

const lastmodByPath = new Map(getApprovedProducts().map((p) => [productPath(p), p.verifiedAt]));

export default defineConfig({
  site: SITE.url,
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'auto' },
  compressHTML: true,
  integrations: [
    sitemap({
      // /best/ and /place/ live in their own /sitemap-pseo.xml (src/pages/sitemap-pseo.xml.ts).
      filter: (page) => {
        const p = new URL(page).pathname;
        return !noindexPaths.has(p) && !p.startsWith('/best/') && !p.startsWith('/place/');
      },
      serialize(item) {
        const lastmod = lastmodByPath.get(new URL(item.url).pathname);
        return lastmod ? { ...item, lastmod: new Date(`${lastmod}T00:00:00Z`).toISOString() } : item;
      },
    }),
  ],
});
