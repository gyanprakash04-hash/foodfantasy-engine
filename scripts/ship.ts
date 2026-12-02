// `npm run ship`: Python pipeline tests → Vitest → ingest → prelaunch → build → directory checks, then one summary.
// Stops at the first failing step and says which one.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EXTRA_PAIRS, getComparePairs } from '../src/lib/compare';
import { GUIDES, GUIDE_MIN_WORDS, guidePath } from '../src/lib/guides';
import { TOOLS, toolPath } from '../src/lib/tools';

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
// Retired URLs in _redirects must not still build (the redirect would never fire) and must land on
// a built page, so a removed comparison never becomes a 404 or a redirect chain.
for (const line of (read('_redirects') ?? '').split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const [from, to, code] = t.split(/\s+/);
  if (code !== '301') errors.push(`_redirects: ${from} must use 301`);
  if (pageHtml(from)) errors.push(`_redirects: ${from} still builds, so its redirect would never fire`);
  if (!pageHtml(to)) errors.push(`_redirects: target ${to} for ${from} was not built`);
}

// ---- Tools and guides: built, in the sitemap, and guides pass the anti-thin / anti-duplicate gate. ----
for (const t of TOOLS) {
  const html = pageHtml(toolPath(t));
  if (!html) errors.push(`tool ${toolPath(t)} was not built`);
  else if (!mainSitemapPaths.includes(toolPath(t))) errors.push(`tool ${toolPath(t)} is missing from the sitemap`);
}
const guideText = (html: string) => {
  const body = html.match(/data-guide-body[^>]*>([\s\S]*?)<\/article>/)?.[1] ?? '';
  // Prose only: tables, the sources list and the closing note do not count toward the minimum.
  return body
    .replace(/<table[\s\S]*?<\/table>/g, ' ')
    .replace(/<h2[^>]*>Sources<\/h2>[\s\S]*$/, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};
const shingles = (t: string) => {
  const w = t.toLowerCase().split(' ');
  const set = new Set<string>();
  for (let i = 0; i + 5 <= w.length; i++) set.add(w.slice(i, i + 5).join(' '));
  return set;
};
const guideStats: Array<{ path: string; words: number; sh: Set<string> }> = [];
const titles = new Set<string>();
for (const g of GUIDES) {
  const html = pageHtml(guidePath(g));
  if (!html) { errors.push(`guide ${guidePath(g)} was not built`); continue; }
  if (titles.has(g.title)) errors.push(`duplicate guide title: ${g.title}`);
  titles.add(g.title);
  if (!mainSitemapPaths.includes(guidePath(g))) errors.push(`guide ${guidePath(g)} is missing from the sitemap`);
  if (!html.includes('"Article"')) errors.push(`guide ${guidePath(g)} has no Article schema`);
  const text = guideText(html);
  const words = text.split(' ').length;
  const minWords = Math.max(GUIDE_MIN_WORDS, g.minWords ?? 0);
  if (words < minWords) errors.push(`guide ${guidePath(g)} has ${words} words of prose; the minimum is ${minWords} (thin content)`);
  guideStats.push({ path: guidePath(g), words, sh: shingles(text) });
}
for (let i = 0; i < guideStats.length; i++) {
  for (let j = i + 1; j < guideStats.length; j++) {
    const a = guideStats[i].sh, b = guideStats[j].sh;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    const jac = inter / (a.size + b.size - inter || 1);
    if (jac > 0.1) errors.push(`guides ${guideStats[i].path} and ${guideStats[j].path} share ${Math.round(jac * 100)}% of their 5-word phrases (near-duplicate)`);
  }
}
if (!(llms ?? '').includes('## Guides') || !(llms ?? '').includes('## Tools')) errors.push('llms.txt is missing the Tools or Guides section');

// Homepage: every internal link (nav, pills, category cards, comparisons) must resolve to a built file.
const home = read('index.html') ?? '';
for (const [, href] of home.matchAll(/href="(\/[^"#?]*)"/g)) {
  const target = href.endsWith('/') ? path.join(href, 'index.html') : href;
  if (!read(target)) errors.push(`homepage links to ${href}, which was not built`);
}
// Hero sample thali: recompute the badge totals from the approved records named on the page.
const thaliAttr = home.match(/data-thali="([^"]+)"/)?.[1];
const totalsAttr = home.match(/data-thali-totals="([^"]+)"/)?.[1];
if (!thaliAttr || !totalsAttr) errors.push('homepage sample thali is missing its data-thali breakdown');
else {
  const unq = (v: string) => JSON.parse(v.replace(/&quot;/g, '"').replace(/&#34;/g, '"'));
  const items: Array<[string, number]> = unq(thaliAttr);
  const shown: number[] = unq(totalsAttr);
  const t = [0, 0, 0, 0];
  for (const [slug, g] of items) {
    const f = path.join('src/data/approved', `${slug}.json`);
    if (!fs.existsSync(f)) { errors.push(`sample thali uses ${slug}, which is not an approved record`); continue; }
    const n = JSON.parse(fs.readFileSync(f, 'utf-8')).nutritionPer100g;
    [n.energyKcal, n.proteinG, n.carbohydrateG, n.totalFatG].forEach((v: number, i: number) => (t[i] += (v * g) / 100));
  }
  const want = t.map(Math.round);
  if (want.join() !== shown.join()) errors.push(`sample thali totals ${shown.join('/')} do not match the records (${want.join('/')})`);
  const badge = (re: RegExp) => Number(home.match(re)?.[1]?.replace(/,/g, ''));
  const onPage = [badge(/badge-kcal"[^>]*><strong[^>]*>([\d,]+)</), badge(/badge-protein"[^>]*><strong[^>]*>(\d+) g/), badge(/badge-carbs"[^>]*><strong[^>]*>(\d+) g/), badge(/badge-fat"[^>]*><strong[^>]*>(\d+) g/)];
  if (onPage.join() !== want.join()) errors.push(`sample thali badges ${onPage.join('/')} differ from computed ${want.join('/')}`);
}
if (!read('data/search-index.json')) errors.push('dist/data/search-index.json (site search) is missing');
if (mainSitemapPaths.includes('/search/')) errors.push('/search/ (noindex) leaked into the sitemap');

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
console.log(`Tools / guides           ${TOOLS.length} / ${guideStats.length}  (guide prose words: ${guideStats.map((x) => x.words).join(', ')})`);
console.log(`Quarantined records      ${quarantine.length}`);
for (const q of quarantine.slice(0, 25)) console.log(`  - ${q.raw.slug ?? q.raw.id ?? q.raw.productName ?? '?'}: ${q.errors.join(' | ')}`);
if (quarantine.length > 25) console.log(`  … ${quarantine.length - 25} more in ${path.relative(process.cwd(), REPORT)}`);
if (added.length) console.log(`New: ${added.slice(0, 40).join(', ')}${added.length > 40 ? ' …' : ''}`);
if (removed.length) console.log(`Removed: ${removed.join(', ')}`);
console.log('dist/ is ready to deploy.');
