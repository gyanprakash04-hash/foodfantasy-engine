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
The site only ever shows `contact@foodfantasy.in`. Mail to it is forwarded to **gyanprakash04@gmail.com**. That address appears only in this setup file, which is not part of the built site; `npm run prelaunch` scans the built site, source and other docs for personal mailbox addresses and fails if it finds one anywhere else.

1. Cloudflare dashboard → the `foodfantasy.in` zone → Email → Email Routing → Enable. It adds the MX and SPF records.
2. Destination addresses → add `gyanprakash04@gmail.com` and click the link in the verification email Cloudflare sends there.
3. Routing rules → Custom address `contact@foodfantasy.in` → Action: Send to an email → `gyanprakash04@gmail.com`.
4. Send a test email to contact@foodfantasy.in from a different account. When it arrives, set `contactEmailVerified: true` in `src/lib/site.ts`.

**Replying without exposing the personal address.** Forwarded mail lands in the personal inbox, and a normal reply would come *from* that personal address. To reply as contact@foodfantasy.in from Gmail: Settings → Accounts → "Send mail as" → add `contact@foodfantasy.in`, then always pick it in the From field (set it as default). Gmail's own SMTP option for this needs an app password on the personal account; alternatively use a mail provider that sends for the domain (e.g. Zoho Mail free tier). Until that is set up, do not reply from the personal inbox if you want it kept private.

## 5. Search Console
Add a **Domain property** for `foodfantasy.in` (DNS TXT verification in Cloudflare), then submit `https://foodfantasy.in/sitemap-index.xml`.
