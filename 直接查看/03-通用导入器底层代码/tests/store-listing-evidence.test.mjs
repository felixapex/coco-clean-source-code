import test from 'node:test';
import assert from 'node:assert/strict';

import { extractStoreDetailEvidence } from '../scripts/lib/store-listing-evidence.mjs';

const listing = `
<div data-store-id="DECO_&amp;_BEYOND-0.5">
  <div class="store" id="storeItem1">
    <span class="store-name">DECO &amp; BEYOND</span>
    <div class="store-address-city">MONACO</div>
    <span class="store-address">23 RUE DE MILLO</span> |
    <span class="store-city"></span>
    <span class="store-zip">98000</span>
    <div class="store-email" data-email="contact@example.test">contact@example.test</div>
    <a class="store-buttons__btn-listing"
       href="https://www.cassina.com/ww/en/store-locator/deco--beyond-000001-1.html"
       data-email="contact@example.test"
       data-store-detailpointofsaleid="store-uuid-1">Store Listing</a>
  </div>
</div>`;

test('extracts exact store route fields and provenance from frozen listing markup', () => {
  const result = extractStoreDetailEvidence({
    html: listing,
    sourceReplayFile: 'src/replay/route-store-listing.html',
  });

  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.records, [{
    route: '/ww/en/store-locator/deco--beyond-000001-1.html',
    title: 'DECO & BEYOND',
    city: 'MONACO',
    streetAddress: '23 RUE DE MILLO',
    postalCode: '98000',
    addressLines: ['23 RUE DE MILLO', 'MONACO', '98000'],
    email: 'contact@example.test',
    pointOfSaleId: 'store-uuid-1',
    evidence: {
      sourceReplayFile: 'src/replay/route-store-listing.html',
      recordIndex: 0,
    },
  }]);
});

test('reports duplicate exact routes instead of overwriting a record', () => {
  const result = extractStoreDetailEvidence({
    html: `${listing}${listing.replace('storeItem1', 'storeItem2')}`,
    sourceReplayFile: 'src/replay/route-store-listing.html',
  });

  assert.equal(result.records.length, 1);
  assert.deepEqual(result.issues, [{
    code: 'duplicate-route',
    route: '/ww/en/store-locator/deco--beyond-000001-1.html',
    recordIndex: 1,
  }]);
});

test('rejects query routes and reports malformed store records', () => {
  const malformed = listing
    .replace('/ww/en/store-locator/deco--beyond-000001-1.html', '/ww/en/store-locator.html?productSku=x')
    .replace('<span class="store-name">DECO &amp; BEYOND</span>', '<span class="store-name"></span>');
  const result = extractStoreDetailEvidence({
    html: malformed,
    sourceReplayFile: 'src/replay/route-store-listing.html',
  });

  assert.deepEqual(result.records, []);
  assert.deepEqual(result.issues, [{
    code: 'invalid-store-record',
    route: null,
    recordIndex: 0,
    missing: ['route', 'title'],
  }]);
});

