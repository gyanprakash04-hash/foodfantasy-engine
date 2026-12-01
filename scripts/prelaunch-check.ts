// Run before pointing the domain at the site: `npm run prelaunch`.
// Exits non-zero while any owner-supplied publisher detail is still missing.
import fs from 'node:fs';
import path from 'node:path';
import { SITE } from '../src/lib/site';
import { getApprovedProducts, isIndexable } from '../src/lib/approved-data';

const problems: string[] = [];
const warnings: string[] = [];

if (!SITE.publisher.legalName) problems.push('SITE.publisher.legalName is empty (src/lib/site.ts).');
if (!SITE.publisher.locality) warnings.push('SITE.publisher.locality is empty: Contact page and Organization markup will have no address.');
if (SITE.editors.length === 0) problems.push('SITE.editors is empty: About/Editorial pages name no accountable person.');
for (const e of SITE.editors) {
  if (!e.profileUrl) warnings.push(`Editor "${e.name}" has no profileUrl; a public profile helps readers confirm who they are.`);
}
if (!SITE.contactEmailVerified) problems.push(`Contact email ${SITE.contactEmail} not confirmed: send a test email, then set contactEmailVerified: true.`);

const products = getApprovedProducts();
const indexable = products.filter(isIndexable).length;
if (products.length === 0) problems.push('No approved products: run `npm run ingest` with verified batches in pipeline/raw/.');
else if (indexable < 50) warnings.push(`Only ${indexable} indexable product pages. Launching with very few pages is fine, but expect slow initial crawling.`);

// Personal mailboxes must never ship: the only public address is the domain contact address.
const PERSONAL_MAIL = /[A-Za-z0-9._%+-]+@(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|rediffmail|proton(mail)?)\.[a-z.]+/i;
function scan(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scan(full);
    else if (path.relative(process.cwd(), full) === path.join('docs', 'DEPLOY.md')) continue; // owner setup notes; never published
    else if (/\.(html|xml|json|txt|js|css|ts|astro|md|toml)$/.test(entry.name)) {
      const hit = fs.readFileSync(full, 'utf-8').match(PERSONAL_MAIL);
      if (hit) problems.push(`Personal email address found in ${path.relative(process.cwd(), full)}. Only ${SITE.contactEmail} may be published.`);
    }
  }
}
for (const d of ['dist', 'src', 'public', 'docs', 'templates', 'pipeline/raw']) scan(path.resolve(d));
if (!fs.existsSync('dist')) warnings.push('No dist/ yet: run `npm run build` first so the built site is scanned too.');

for (const w of warnings) console.warn(`WARN  ${w}`);
for (const p of problems) console.error(`FAIL  ${p}`);
console.log(`\n${products.length} approved products, ${indexable} indexable. ${problems.length} blocking issue(s).`);
process.exit(problems.length ? 1 : 0);
