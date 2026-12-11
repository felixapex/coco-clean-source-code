import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildStoreFallbackBatch,
  probeProtectedStoreRoutes,
  prepareStoreFallbackBatchFromProject,
} from '../scripts/lib/store-fallback-batch.mjs';

const routeA = '/ww/en/store-locator/store-a-000001-1.html';
const routeB = '/ww/en/store-locator/store-b-000002-1.html';
const records = [
  {
    route: routeA,
    title: 'Store A',
    addressLines: ['1 Evidence Street', 'Evidence City', '10000'],
    email: 'one@example.test; two@example.test',
    pointOfSaleId: 'pos-a',
    evidence: { sourceReplayFile: 'src/replay/store-listing.html', recordIndex: 1 },
  },
  {
    route: routeB,
    title: 'Store B',
    addressLines: ['2 Evidence Street', 'Second City'],
    email: '',
    pointOfSaleId: '',
    evidence: { sourceReplayFile: 'src/replay/store-listing.html', recordIndex: 2 },
  },
];

test('builds only exact remaining protected routes and never applies wildcard authorization', () => {
  const result = buildStoreFallbackBatch({
    records,
    remainingRoutes: [routeA, routeB, '/ww/en/store-locator/unlisted-999999-1.html'],
    protectedRoutes: [routeA, '/ww/en/store-locator/*'],
  });

  assert.deepEqual(Object.keys(result.routes), [routeA]);
  assert.equal(result.routes[routeA].title, 'Store A');
  assert.match(result.routes[routeA].directionsUrl, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(result.routes[routeA].appointmentUrl, /store=pos-a/);
  assert.match(result.routes[routeA].appointmentUrl, /storemail=one%40example\.test/);
  assert.deepEqual(result.routes[routeA].evidence, records[0].evidence);
  assert.deepEqual(result.skipped, [
    { route: routeB, reason: 'not-source-protected' },
    { route: '/ww/en/store-locator/unlisted-999999-1.html', reason: 'missing-listing-evidence' },
  ]);
});

test('manual exact-route overrides take precedence without erasing listing provenance', () => {
  const override = {
    type: 'store-detail',
    title: 'Verified Store A',
    addressLines: ['Verified address'],
    phone: '+1 555 0100',
    directionsUrl: 'https://maps.example.test/store-a',
    appointmentUrl: 'https://appointments.example.test/store-a',
  };
  const result = buildStoreFallbackBatch({
    records,
    remainingRoutes: [routeA],
    protectedRoutes: [routeA],
    overrides: { [routeA]: override, '*': { title: 'Forbidden wildcard' } },
  });

  assert.equal(result.routes[routeA].title, override.title);
  assert.equal(result.routes[routeA].phone, override.phone);
  assert.equal(result.routes[routeA].directionsUrl, override.directionsUrl);
  assert.deepEqual(result.routes[routeA].evidence.sourceListing, records[0].evidence);
  assert.equal(result.routes[routeA].evidence.manualOverride, true);
  assert.ok(!Object.hasOwn(result.routes, '*'));
});

test('project preparation reads immutable listing evidence and reports incomplete facts', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-store-batch-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const replay = path.join(project, 'src', 'replay');
  await fs.mkdir(replay, { recursive: true });
  const listingFile = 'route-listing.html';
  const listingHtml = `
    <div data-store-id="1">
      <div class="store-name">Store B</div>
      <div class="store-address">2 Evidence Street</div>
      <div class="store-address-city">Second City</div>
      <a class="store-buttons__btn-listing" href="${routeB}"></a>
    </div>`;
  await fs.writeFile(path.join(replay, listingFile), listingHtml);
  await fs.writeFile(path.join(replay, 'routes.json'), JSON.stringify({ '/ww/en/store-locator.html': listingFile }));
  const before = await fs.readFile(path.join(replay, listingFile));

  const result = await prepareStoreFallbackBatchFromProject({
    project,
    remainingRoutes: [routeB],
    protectedRoutes: [routeB],
  });

  assert.equal(result.routes[routeB].title, 'Store B');
  assert.deepEqual(result.completeness[routeB].missingFields, ['phone', 'email', 'fax', 'pointOfSaleId']);
  assert.deepEqual(await fs.readFile(path.join(replay, listingFile)), before);
  assert.deepEqual(await fs.readdir(replay).then((names) => names.sort()), [listingFile, 'routes.json']);
});

test('lightweight protection probe returns exact evidence and does not authorize ordinary HTML', async () => {
  const requested = [];
  const result = await probeProtectedStoreRoutes({
    routes: [routeA, routeB, '/ww/en/not-a-store.html', '*'],
    sourceOrigin: 'https://www.cassina.com',
    concurrency: 2,
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.endsWith('store-a-000001-1.html')) {
        return new Response('<html><title>Just a moment...</title><body>Checking your browser</body></html>', {
          status: 403,
          headers: { 'content-type': 'text/html', server: 'cloudflare' },
        });
      }
      return new Response('<html><title>Store B</title><body>Ordinary source page</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    },
  });

  assert.equal(requested.length, 2);
  assert.deepEqual(result.protectedRoutes, [routeA]);
  assert.equal(result.evidence[routeA].signature, 'source-protected:verification-challenge');
  assert.equal(result.evidence[routeA].status, 403);
  assert.equal(result.unprotected[0].route, routeB);
});
