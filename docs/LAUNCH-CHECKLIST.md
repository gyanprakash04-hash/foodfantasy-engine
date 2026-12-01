# Launch checklist

`npm run prelaunch` checks the items marked ✅auto.

## Publisher identity: owner must supply (nothing here may be invented)
Edit `src/lib/site.ts`:

- [ ] ✅auto `publisher.legalName`: registered business name, or your full name if you publish as an individual (then set `publisher.type: 'Person'`).
- [ ] `publisher.locality`: city and state, e.g. "Jaipur, Rajasthan".
- [ ] `publisher.foundingYear`.
- [ ] ✅auto `editors`: at least one real person: full name, role, 1 to 2 factual sentences of background, any formal qualification (only if real), and a public profile URL.
- [ ] ✅auto `contactEmailVerified: true` after Email Routing works (docs/DEPLOY.md §4).

These names appear on About, Editorial Policy, Contact and in the Organization JSON-LD. Food and nutrition is a sensitive topic for Google, so a named, verifiable person or company behind the site matters for both search and AdSense review.

## Before announcing
- [ ] ✅auto At least one verified batch ingested.
- [ ] Read 5 random product pages against their source PDFs.
- [ ] Search Console domain property and sitemap submitted.
- [ ] Privacy policy updated **before** adding analytics or ads (AdSense requires a cookie/consent notice).
