// `npm run ship`: Python pipeline tests → Vitest → ingest → prelaunch → build → directory checks, then one summary.
// Stops at the first failing step and says which one.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EXTRA_PAIRS, getComparePairs } from '../src/lib/compare';

const APPROVED = path.resolve('src/data/approved');
const REPORT = path.resolve('src/data/quarantine/quarantine-report.json');

const listApproved = (): Set<string> => {
  try {
    return new Set(fs.readdirSync(fs.realpathSync(APPROVED)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)));
  } catch {
    return new Set();
  }
};

function step(label: string, cmd: string, args: string[]) {
  console.log(`\n▶ ${label}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\n✖ ship stopped: "${label}" failed (exit ${r.status}). Nothing was deployed.`);
    process.exit(r.status ?? 1);
  }
}

const before = listApproved();
step('Directory pipeline tests (Python unittest)', 'npm', ['run', 'test:py', '--silent']);
step('Vitest suite', 'npm', ['run', 'test:pipeline', '--silent']);
step('Ingest verified batches', 'npm', ['run', 'ingest', '--silent']);
step('Pre-launch checks', 'npm', ['run', 'prelaunch', '--silent']);
// ingest already ran; build the site directly so the release is not re-ingested.
step('Static build', 'npx', ['astro', 'build', '--silent']);

// ---- Post-build checks for the directory, sitemaps and llms.txt. Any failure stops the ship. ----
console.log('\n▶ Directory, sitemap and llms.txt checks');
const errors: string[] = [];
const read = (f: string) => (fs.existsSync(path.join('dist', f)) ? fs.readFileSync(path.join('dist', f), 'utf-8') : null);
const locs = (xml: string | null) => [...(xml ?? '').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
const pageHtml = (p: string) => read(path.join(p, 'index.html'));

const pseoXml = read('sitemap-pseo.xml');
if (!pseoXml) errors.push('dist/sitemap-pseo.xml is missing');
const pseoPaths = locs(pseoXml);
for (const p of pseoPaths) {
  const html = pageHtml(p);
  if (!html) errors.push(`sitemap-pseo.xml lists ${p} but no page was built`);
  else if (html.includes('name="robots" content="noindex')) errors.push(`sitemap-pseo.xml lists noindex page ${p}`);
}
const builtDirPages = ['best', 'place'].flatMap((d) =>
  fs.existsSync(path.join('dist', d))
    ? fs.readdirSync(path.join('dist', d), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `/${d}/${e.name}/`)
    : []
);
// Thin OpenStreetMap place pages are built (hubs link to them) but carry noindex and stay out of the sitemap.
for (const p of builtDirPages) {
  if (pseoPaths.includes(p)) continue;
  if (p.startsWith('/place/') && (pageHtml(p) ?? '').includes('name="robots" content="noindex')) continue;
  errors.push(`${p} was built but is missing from sitemap-pseo.xml`);
}
// ODbL 4.3: every directory page that shows OpenStreetMap data must credit it.
for (const p of builtDirPages) {
  const html = pageHtml(p) ?? '';
  if (html.includes('openstreetmap.org/node/') || html.includes('openstreetmap.org/way/') || html.includes('OpenStreetMap, the open map')) {
    if (!html.includes('OpenStreetMap contributors') || !html.includes('opendatacommons.org/licenses/odbl')) errors.push(`${p} shows OpenStreetMap data without the ODbL credit`);
  }
}
const osmData = read('data/openstreetmap-outlets.json');
if (!osmData || !JSON.parse(osmData).license) errors.push('dist/data/openstreetmap-outlets.json (ODbL share-alike copy) is missing');
const mainSitemapPaths = fs.readdirSync('dist').filter((f) => /^sitemap-\d+\.xml$/.test(f)).flatMap((f) => locs(read(f)));
for (const p of mainSitemapPaths) if (/^\/(best|place)\//.test(p)) errors.push(`${p} leaked into the nutrition sitemap`);
for (const p of builtDirPages.filter((x) => x.startsWith('/best/'))) {
  const html = pageHtml(p) ?? '';
  if (html.includes('"FAQPage"')) errors.push(`${p} carries FAQPage schema (not allowed on directory pages)`);
  if (!html.includes('"ItemList"')) errors.push(`${p} has no ItemList schema`);
  const rows = (html.match(/<tr[\s>]/g) ?? []).length - 1; // minus header row (scoped styles add attributes)
  if (rows < 3) errors.push(`${p} lists ${rows} outlet(s); hubs need at least 3`);
}
const robots = read('robots.txt') ?? '';
if (!robots.includes('/sitemap-pseo.xml')) errors.push('robots.txt does not reference /sitemap-pseo.xml');
if (!robots.includes('/sitemap-index.xml')) errors.push('robots.txt no longer references /sitemap-index.xml');
const llms = read('llms.txt');
if (!llms || !llms.startsWith('# ') || !llms.includes('## Data provenance standards')) errors.push('dist/llms.txt is missing or malformed');
// Every hand-picked comparison must resolve to a built page (a typo'd slug is otherwise skipped silently).
const builtPairs = new Set(getComparePairs().map((x) => [x.a.slug, x.b.slug].sort().join('|')));
for (const [a, b] of EXTRA_PAIRS) {
  if (!builtPairs.has([a, b].sort().join('|'))) errors.push(`EXTRA_PAIRS entry ${a} vs ${b} did not produce a comparison page`);
}
for (const e of errors) console.error(`FAIL  ${e}`);
if (errors.length) {
  console.error(`\n✖ ship stopped: ${errors.length} directory check(s) failed. Nothing was deployed.`);
  process.exit(1);
}
console.log(`ok: ${pseoPaths.length} directory URL(s) in sitemap-pseo.xml, robots.txt and llms.txt valid`);

const after = listApproved();
const added = [...after].filter((s) => !before.has(s)).sort();
const removed = [...before].filter((s) => !after.has(s)).sort();
const quarantine: Array<{ raw: { slug?: string; productName?: string; id?: string }; errors: string[] }> = fs.existsSync(REPORT)
  ? JSON.parse(fs.readFileSync(REPORT, 'utf-8'))
  : [];

const countFiles = (dir: string, ext: string): number =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? countFiles(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? 1 : 0), 0)
    : 0;
const sitemapUrls = fs
  .readdirSync('dist')
  .filter((f) => /^sitemap-\d+\.xml$/.test(f))
  .reduce((n, f) => n + (fs.readFileSync(path.join('dist', f), 'utf-8').match(/<loc>/g) ?? []).length, 0);
const sub = (d: string) => (fs.existsSync(path.join('dist', d)) ? fs.readdirSync(path.join('dist', d)).filter((x) => x !== 'index.html' && x !== 'page').length : 0);

console.log('\n================ SHIP SUMMARY ================');
console.log(`Approved products        ${after.size}  (new: ${added.length}, removed: ${removed.length})`);
console.log(`  restaurant / packaged / foods pages: ${sub('restaurant')} / ${sub('packaged-foods')} / ${sub('foods')}`);
console.log(`Collections / comparisons ${sub('collections')} / ${sub('compare')}`);
console.log(`HTML pages built         ${countFiles('dist', '.html')}`);
console.log(`Sitemap URLs             ${sitemapUrls}`);
console.log(`Directory outlets / hubs ${sub('place')} / ${sub('best')}  (sitemap-pseo.xml URLs: ${pseoPaths.length})`);
console.log(`Quarantined records      ${quarantine.length}`);
for (const q of quarantine.slice(0, 25)) console.log(`  - ${q.raw.slug ?? q.raw.id ?? q.raw.productName ?? '?'}: ${q.errors.join(' | ')}`);
if (quarantine.length > 25) console.log(`  … ${quarantine.length - 25} more in ${path.relative(process.cwd(), REPORT)}`);
if (added.length) console.log(`New: ${added.slice(0, 40).join(', ')}${added.length > 40 ? ' …' : ''}`);
if (removed.length) console.log(`Removed: ${removed.join(', ')}`);
console.log('dist/ is ready to deploy.');
