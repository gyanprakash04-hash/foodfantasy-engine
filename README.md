# FoodFantasy Engine (foodfantasy.in)

Static Astro + TypeScript site of **source-verified** nutrition facts for Indian packaged foods and restaurant menus, deployed to Cloudflare Workers Static Assets (`wrangler.jsonc`). No server and no runtime database.

## Commands

| Command | What it does |
| --- | --- |
| `npm run ingest` | Validate `pipeline/raw/*.json|csv`, consolidate pack variants, run the quality gate, write enriched JSON to a new release and atomically swap `src/data/approved` to it. |
| `npm run test:pipeline` | Vitest suite for the pipeline (10 tests). |
| `npm run build` | `ingest` then `astro build` → `dist/`. |
| `npm run dev` / `npm run check` | Dev server / type check. |

## Adding data

Drop verified batches into `pipeline/raw/` (JSON array or `;`/`,` CSV, header names as in `pipeline/__tests__/pipeline.test.ts`). Each record needs `sourceUrl`, `sourceType` (`official-label` | `official-menu` | `database`), `verifiedAt` (YYYY-MM-DD) and `status: "approved"`. Anything that fails goes to `src/data/quarantine/quarantine-report.json` with reasons. **Never add estimated values.** The repo ships with `pipeline/raw/` empty on purpose.

## Deploying and launching

- Cloudflare Workers (Static Assets), custom domain, contact@ email routing, Search Console: **docs/DEPLOY.md**.
- Owner details that must be filled before launch (`npm run prelaunch` checks them): **docs/LAUNCH-CHECKLIST.md**.
- Data-entry templates for restaurant charts and IFCT 2017: **templates/README.md**.

## Data sources in this repo

| Batch | Source | Rows | Notes |
| --- | --- | --- | --- |
| `pipeline/raw/mcdonalds-india-2024.json` | [McDonald's India nutrition PDF](https://www.mcdonaldsindia.com/pdf/2024/nutrition-information.pdf) (West & South India) | 95 gram-weighted rows → 87 pages | Built by `npm run source:mcdonalds-india` from `pipeline/sources/mcdonalds-india-2024/extracted.tsv`. Every row checksum-matched against the PDF text. 2 rows held for apparent typos in the source (see `build.ts`). Drinks listed in ml are not included. |

## Changes vs. the original master prompt

1. **Test fixtures**: the `sourceUrl` values and the CSV row had become markdown links (`[https://…](https://…)`) during copy-paste. They are plain URLs again. A new test proves a markdown-link URL is quarantined rather than published.
2. **Post-swap test was failing by design.** The `catch` block deleted the staging quarantine report unconditionally, so "staging file remains after a post-swap error" could never hold. Fix: `ingest.ts` tracks `swapped`. Before the pointer swap, a failure rolls everything back (release dir and staging report). After the swap the new release *is* live, so nothing belonging to it is deleted; the staging report (which describes the live release) is kept and the next successful run finalises it and clears stale staging files. That is the safer behaviour, so the code changed, not the test.
3. **Relative symlinks.** The original used absolute targets (`/Users/you/…/release-x`), which break if the tree is moved, cached, or committed. Targets are now relative (`.approved-releases/release-x`).
4. **Dangling-link safety**: `existsSync` follows symlinks; rollback now uses `lstat` so a dangling temp link is still cleaned up.
5. **Input mutation**: `consolidateVariants` copied the record but shared its `additionalServings` array, so merging mutated the caller's input. It now copies.
6. **Entry-point check** uses `pathToFileURL` (the string compare failed on paths with spaces or on Windows).
7. **Astro data reading** (`src/lib/approved-data.ts`): `realpathSync` handles symlink *or* plain directory; a missing directory builds an empty site instead of crashing; invalid JSON fails the build loudly.

## SEO structure

- One canonical URL per product: `/packaged-foods/<slug>/` (all non-QSR categories) and `/restaurant/<slug>/` (`qsr-menu`). Pack sizes and servings live in the on-page selector, not in separate URLs.
- Hubs for internal linking: section listings (paginated at `/…/page/N/`), `/brands/` and `/brands/<brand>/`, related-from-brand and higher-protein / lower-calorie comparison links on every product page, breadcrumbs everywhere.
- JSON-LD: `WebPage` (+`dateModified`, `isBasedOn` source), `Product` (packaged) or `MenuItem` with `NutritionInformation` (restaurant), `BreadcrumbList`, `WebSite` + `Organization` on home, `WebApplication` on the calculator.
- `@astrojs/sitemap` with `lastmod` from `verifiedAt`; `noindex` pages are excluded from the sitemap.
- **Thin-content guard** (`isIndexable` in `src/lib/approved-data.ts`): a product page is indexable only if it discloses ingredients/allergens or at least 2 of sugars/fibre/sat-fat/sodium. Brand hubs need ≥ 2 indexable items. Others render with `noindex, follow`.
- Zero client JS except the serving selector (~1 KB) and the calculator, which lazy-loads `/data/thali-index.json`.

## Before launch (owner TODOs)

- `src/lib/site.ts`: real contact mailbox, operator legal name, jurisdiction.
- `src/pages/about.astro`: add the real people behind the site.
- Update the privacy policy before adding analytics or ads.

## Hyperlocal dish & outlet directory (`/best/`, `/place/`)

Static, no runtime database. `scripts/pseo_food_pipeline.py` (Python 3 standard library) stages outlets in `pipeline/directory.db` (git-ignored SQLite), dedupes them (same city + same normalised phone, or < 50 m apart with a fuzzy name match), scores them with a Bayesian average `((3.8 × 30) + (rating × ratings)) ÷ (30 + ratings)`, drip-publishes the best drafts and exports `published` records to `src/data/directory/approved/*.json` (committed; it is the record of what is live), with the 3 nearest published outlets within 3 km precomputed.

| Command | What it does |
| --- | --- |
| `npm run directory:ingest` | Validate and upsert every batch in `pipeline/raw/directory/` as draft. Rejections and reasons go to `pipeline/directory-ingest-report.json`. |
| `npm run directory:publish` | `--publish-limit 30 --export`: promote up to 30 top drafts, then export. |
| `npm run test:py` | Python `unittest` suite (dedupe, Bayesian math, drip limit, export, CLI). |

- **Routes**: `/best/{dish}-in-{locality}/`, `/best/pure-veg-family-restaurants-in-{city}/`, `/best/rooftop-cafes-in-{locality}/`, `/best/late-night-food-in-{locality}/` (one route file, `src/pages/best/[slug].astro`), and `/place/{outlet}-{locality}/`. A hub is generated **only** when at least 3 published outlets qualify (`MIN_HUB_OUTLETS` in `src/lib/directory.ts`); otherwise the route does not exist.
- **Sitemaps**: `/best/` and `/place/` URLs are only in `/sitemap-pseo.xml` (listed in `robots.txt`); the nutrition `sitemap-index.xml` is unchanged. `/llms.txt` summarises the site for AI search engines.
- **Schema**: hubs use `CollectionPage` + `ItemList` (no `FAQPage`); outlets use `Restaurant` / `CafeOrCoffeeShop` / `FoodEstablishment`. `AggregateRating` is emitted only for ratings FoodFantasy.in collected itself (`rating_source` = `foodfantasy_*`), never for licensed third-party ratings.
- **Daily drip**: `.github/workflows/daily-drip-publish.yml` (cron 06:00 IST + manual) rebuilds state from the committed exports and raw batches, publishes up to 50 a day (scheduled default; a manual run can set `publish_limit`), checks the build and commits only if new outlets went live.
- **Data rule**: the directory ships empty. Accepted sources are FoodFantasy field visits, owner submissions through the Claim form, and licensed datasets. See `pipeline/raw/directory/README.md`.
