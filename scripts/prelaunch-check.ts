// Run before pointing the domain at the site: `npm run prelaunch`.
// Exits non-zero while any owner-supplied publisher detail is still missing.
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

for (const w of warnings) console.warn(`WARN  ${w}`);
for (const p of problems) console.error(`FAIL  ${p}`);
console.log(`\n${products.length} approved products, ${indexable} indexable. ${problems.length} blocking issue(s).`);
process.exit(problems.length ? 1 : 0);
