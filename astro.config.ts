import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { getApprovedProducts, isIndexable, productPath, productsByBrand } from './src/lib/approved-data';
import { SITE } from './src/lib/site';

// Pages that render with `noindex` must not be advertised in the sitemap.
const noindexPaths = new Set<string>([
  '/404/',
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
      filter: (page) => !noindexPaths.has(new URL(page).pathname),
      serialize(item) {
        const lastmod = lastmodByPath.get(new URL(item.url).pathname);
        return lastmod ? { ...item, lastmod: new Date(`${lastmod}T00:00:00Z`).toISOString() } : item;
      },
    }),
  ],
});
