// `npm run ship`: test → ingest → prelaunch → build, then one summary.
// Stops at the first failing step and says which one.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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
step('Pipeline tests', 'npm', ['run', 'test:pipeline', '--silent']);
step('Ingest verified batches', 'npm', ['run', 'ingest', '--silent']);
step('Pre-launch checks', 'npm', ['run', 'prelaunch', '--silent']);
// ingest already ran; build the site directly so the release is not re-ingested.
step('Static build', 'npx', ['astro', 'build', '--silent']);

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
console.log(`Quarantined records      ${quarantine.length}`);
for (const q of quarantine.slice(0, 25)) console.log(`  - ${q.raw.slug ?? q.raw.id ?? q.raw.productName ?? '?'}: ${q.errors.join(' | ')}`);
if (quarantine.length > 25) console.log(`  … ${quarantine.length - 25} more in ${path.relative(process.cwd(), REPORT)}`);
if (added.length) console.log(`New: ${added.slice(0, 40).join(', ')}${added.length > 40 ? ' …' : ''}`);
if (removed.length) console.log(`Removed: ${removed.join(', ')}`);
console.log('dist/ is ready to deploy.');
