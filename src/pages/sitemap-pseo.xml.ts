import type { APIRoute } from 'astro';
import { pseoEntries } from '../lib/directory-data';
import { absoluteUrl } from '../lib/site';

// Separate sitemap for the directory (/best/ and /place/), referenced from robots.txt.
// Every URL here is indexable by construction: hubs exist only at >= 3 published outlets and
// every exported outlet is published. The nutrition sitemaps (sitemap-index.xml) are untouched.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const GET: APIRoute = () => {
  const urls = pseoEntries()
    .map((e) => `  <url><loc>${esc(absoluteUrl(e.loc))}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`)
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}${urls ? '\n' : ''}</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
