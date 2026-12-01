# Deploying to Cloudflare Pages

## 1. Push to GitHub
Create a **private** repo (e.g. `foodfantasy-engine`), then from this folder:

```bash
git remote add origin git@github.com:<you>/foodfantasy-engine.git
git push -u origin main
```

## 2. Create the Pages project
Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git → pick the repo.

| Setting | Value |
| --- | --- |
| Framework preset | Astro |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Root directory | *(empty)* |
| Environment variable (Production **and** Preview) | `NODE_VERSION` = `22.23.5` |

`22.23.5` is the current Node 22 LTS release (checked against nodejs.org on 2026-12-01). Astro 7 needs ≥ 22.23.4, so do not go lower. `.nvmrc` pins the same version.

Every deploy runs `npm run ingest` first, which rebuilds `src/data/approved` from `pipeline/raw/` inside the build container. Nothing generated is committed, so symlink handling on Cloudflare is not a concern.

**Preview deployments**: Cloudflare serves `*.pages.dev` previews. Add a `_headers` rule if you want them hidden from search (recommended once live):

```
https://:project.pages.dev/*
  X-Robots-Tag: noindex
```

## 3. Custom domain
Pages project → Custom domains → add `foodfantasy.in` and `www.foodfantasy.in`. If the domain's DNS is on Cloudflare this is one click. Then add a redirect so only one host is canonical (the site's canonical URLs use the apex `https://foodfantasy.in`):

Rules → Redirect Rules → `www.foodfantasy.in/*` → `https://foodfantasy.in/${1}`, 301.

## 4. contact@foodfantasy.in (free, via Cloudflare Email Routing)
1. Cloudflare dashboard → the `foodfantasy.in` zone → Email → Email Routing → Enable. It adds the MX and SPF records.
2. Add destination address (your real inbox) and confirm the verification email.
3. Create a custom address `contact@foodfantasy.in` → forward to that inbox.
4. Send a test email to contact@foodfantasy.in from another account. When it arrives, set `contactEmailVerified: true` in `src/lib/site.ts`.

Email Routing only receives. To *reply as* contact@foodfantasy.in, add it as a "Send mail as" address in Gmail (or use a mail provider such as Zoho Mail / Google Workspace).

## 5. Search Console
Add a **Domain property** for `foodfantasy.in` (DNS TXT verification in Cloudflare), then submit `https://foodfantasy.in/sitemap-index.xml`.
