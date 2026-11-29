import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { extractSitemapLocations, normalizePublicRoute } from './site-inventory.mjs';

export function classifyScopedLinks(values, base, scope) {
  const home = new URL(scope.sourceUrl);
  const routes = new Set();
  const outOfScopeLinks = new Set();
  for (const value of values) {
    let url;
    try { url = new URL(value, base); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    url.hash = '';
    if (url.origin !== home.origin || (url.pathname !== home.pathname && !url.pathname.startsWith(scope.routePrefix))) {
      outOfScopeLinks.add(url.href);
      continue;
    }
    if (!normalizePublicRoute(url.pathname, home.origin)) continue;
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    }
    routes.add(url.pathname + url.search);
  }
  return { routes: [...routes].sort(), outOfScopeLinks: [...outOfScopeLinks].sort() };
}

export async function saveScopedInventory(project, scope, fetchPage, homepageLinks) {
  const { sourceUrl, sitemapUrl, routePrefix } = scope;
  const home = new URL(sourceUrl);
  if (!routePrefix?.startsWith('/') || !routePrefix.endsWith('/') || !Array.isArray(homepageLinks)) {
    throw new Error('Expected a locale path prefix and verified homepage links');
  }
  const documents = new Set();
  const outside = new Set();
  const collect = (values, base) => {
    const classified = classifyScopedLinks(values, base, scope);
    for (const route of classified.routes) documents.add(route);
    for (const href of classified.outOfScopeLinks) outside.add(href);
  };
  collect([sourceUrl, ...homepageLinks], sourceUrl);
  const queue = new Set([sitemapUrl]);
  for (const value of queue) {
    const url = new URL(value);
    if (url.origin !== home.origin || !url.pathname.startsWith(routePrefix)) {
      throw new Error(`Out-of-scope sitemap: ${url.href}`);
    }
    const response = await fetchPage(url.href, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Sitemap HTTP ${response.status} at ${url.href}`);
    const xml = await response.text();
    const body = xml.trim().replace(/^(?:(?:<\?xml[^?]*\?>|<!--[\s\S]*?-->)\s*)*/i, '');
    const locations = extractSitemapLocations(body);
    if (/^<sitemapindex\b/i.test(body) && /<\/sitemapindex>\s*$/i.test(body) && locations.length) {
      for (const child of locations) queue.add(new URL(child.trim(), url).href);
    } else if (/^<urlset\b/i.test(body) && /<\/urlset>\s*$/i.test(body) && locations.length) {
      collect(locations, url);
    } else {
      throw new Error(`Invalid or empty sitemap: ${url.href}`);
    }
  }
  const report = {
    source: sitemapUrl, scope: { sourceUrl, sitemapUrl, routePrefix }, sitemapCount: queue.size,
    homepageLinkCount: homepageLinks.length, routeCount: documents.size,
    routes: [...documents].sort(), outOfScopeLinks: [...outside].sort(),
  };
  await writeProjectInventory(project, report);
  return report;
}

export async function writeProjectInventory(project, report) {
  const directory = path.join(project, 'artifacts', 'full-site-audit');
  await fs.mkdir(directory, { recursive: true });
  if (path.relative(await fs.realpath(project), await fs.realpath(directory)) !== path.join('artifacts', 'full-site-audit')) {
    throw new Error('Inventory output directory is redirected');
  }
  const target = path.join(directory, 'route-inventory.json');
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
