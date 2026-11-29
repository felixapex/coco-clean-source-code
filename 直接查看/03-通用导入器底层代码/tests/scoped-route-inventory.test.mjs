import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as inventory from '../scripts/lib/scoped-route-inventory.mjs';
import { mergeRouteClosure } from '../scripts/lib/route-closure.mjs';

const sourceUrl = 'https://example.test/ww/en.html';
const sitemapUrl = 'https://example.test/ww/en/sitemap.xml';
const scope = { sourceUrl, sitemapUrl, routePrefix: '/ww/en/' };
const documents = new Map([
  [sitemapUrl, '<sitemapindex><sitemap><loc>products.xml</loc></sitemap></sitemapindex>'],
  ['https://example.test/ww/en/products.xml', '<urlset><url><loc>sofas.html</loc></url></urlset>'],
]);

test('localized inventory saves only project routes and records language switches', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'localized-inventory-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const fetchPage = async (url) => {
    assert.ok(documents.has(url), url);
    return new Response(documents.get(url));
  };
  const links = ['en/news.html', '/ww/fr.html'];
  const report = await inventory.saveScopedInventory(project, scope, fetchPage, links);
  assert.deepEqual(report.routes, ['/ww/en.html', '/ww/en/news.html', '/ww/en/sofas.html']);
  assert.deepEqual(report.outOfScopeLinks, ['https://example.test/ww/fr.html']);
  const file = path.join(project, 'artifacts', 'full-site-audit', 'route-inventory.json');
  const before = await fs.readFile(file, 'utf8');
  assert.deepEqual(JSON.parse(before), report);
  await assert.rejects(inventory.saveScopedInventory(project, scope, async () => new Response('denied', {status: 403}), links), /403/);
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('closure preserves meaningful queries and separates links outside the locale', () => {
  const found = inventory.classifyScopedLinks(['/ww/en/p.html?color=red&utm_medium=x#main', '/ww/english/p.html', '/ww/en/f.woff2'], sourceUrl, scope);
  assert.deepEqual(found.routes, ['/ww/en/p.html?color=red']);
  assert.deepEqual(found.outOfScopeLinks, ['https://example.test/ww/english/p.html']);
  assert.deepEqual(mergeRouteClosure(['/ww/en.html'], ['/ww/fr.html', '/ww/en/p.html?color=red'], scope),
    ['/ww/en.html', '/ww/en/p.html?color=red']);
});
