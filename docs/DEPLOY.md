# Deploying to Cloudflare (Workers Static Assets)

The site is pure static HTML in `dist/`, served by Cloudflare Workers Static Assets from `wrangler.jsonc`
(no Worker script, no runtime database). Unknown paths return `dist/404.html` with a 404 status; `public/_headers`
is applied as usual.

## 1. Push to GitHub
Repo: `gyanprakash04-hash/foodfantasy-engine`, branch `main`.

## 2. Connect the Worker (Workers Builds)
Cloudflare dashboard → Workers & Pages → Create → Import a repository → pick the repo.

| Setting | Value |
| --- | --- |
| Project / Worker name | `foodfantasy-engine` (must match `name` in `wrangler.jsonc`) |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | *(empty)* |
| Build variable | `NODE_VERSION` = `22.23.5` |

`22.23.5` is the current Node 22 LTS release (checked against nodejs.org on 2026-12-01). Astro 7 needs ≥ 22.23.4, so do not go lower. `.nvmrc` pins the same version. `wrangler` is a pinned devDependency, so `npx wrangler deploy` uses that version.

Every deploy runs `npm run ingest` first, which rebuilds `src/data/approved` from `pipeline/raw/` inside the build container. Nothing generated is committed, so symlink handling on Cloudflare is not a concern.

Check a deploy locally without uploading: `npm run build && npx wrangler deploy --dry-run`.

**Domains**: `wrangler.jsonc` attaches `foodfantasy.in` and `www.foodfantasy.in` as custom domains and sets `workers_dev: false` and `preview_urls: false`, so there is no public `*.workers.dev` copy of the site. `www` → apex is a Cloudflare Redirect Rule (301), see step 3.

**Analytics**: Google Analytics 4 is read at build time from `PUBLIC_GA_MEASUREMENT_ID` (Workers Builds > Settings > Build > Variables and secrets, or a local `.env`; see `.env.example`). If the variable is unset the build uses the production ID `G-M3Q0ZSYBE5`; set it to an empty value to build without the tag. The gtag script loads `async`, so it never blocks rendering. The privacy policy describes it.

**Using Cloudflare Pages instead?** Set Build command `npm run build` and output directory `dist` in the Pages dashboard. Do not keep both a Pages project and a Worker serving the same domain.

## 3. Custom domain
Worker → Settings → Domains & Routes → Add → Custom domain: add `foodfantasy.in` and `www.foodfantasy.in`. If the domain's DNS is on Cloudflare this is one click. Then add a redirect so only one host is canonical (the site's canonical URLs use the apex `https://foodfantasy.in`):

Rules → Redirect Rules → `www.foodfantasy.in/*` → `https://foodfantasy.in/${1}`, 301.

## 4. contact@foodfantasy.in (free, via Cloudflare Email Routing)
The site only ever shows `contact@foodfantasy.in`. Mail to it is forwarded to **gyanprakash04@gmail.com**. That address appears only in this setup file, which is not part of the built site; `npm run prelaunch` scans the built site, source and other docs for personal mailbox addresses and fails if it finds one anywhere else.

1. Cloudflare dashboard → the `foodfantasy.in` zone → Email → Email Routing → Enable. It adds the MX and SPF records.
2. Destination addresses → add `gyanprakash04@gmail.com` and click the link in the verification email Cloudflare sends there.
3. Routing rules → Custom address `contact@foodfantasy.in` → Action: Send to an email → `gyanprakash04@gmail.com`.
4. Send a test email to contact@foodfantasy.in from a different account. When it arrives, set `contactEmailVerified: true` in `src/lib/site.ts`.

**Replying without exposing the personal address.** Forwarded mail lands in the personal inbox, and a normal reply would come *from* that personal address. To reply as contact@foodfantasy.in from Gmail: Settings → Accounts → "Send mail as" → add `contact@foodfantasy.in`, then always pick it in the From field (set it as default). Gmail's own SMTP option for this needs an app password on the personal account; alternatively use a mail provider that sends for the domain (e.g. Zoho Mail free tier). Until that is set up, do not reply from the personal inbox if you want it kept private.

## 5. Search Console
Add a **Domain property** for `foodfantasy.in` (DNS TXT verification in Cloudflare), then submit `https://foodfantasy.in/sitemap-index.xml`.
