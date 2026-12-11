import assert from 'node:assert/strict';
import test from 'node:test';

import * as sanitizer from '../scripts/lib/replay-state-sanitizer.mjs';

const frozenMarkers = /data-matbox-frozen-(?:main-region|layout-box|card-grid-box|carousel-geometry)/i;

test('formal output restores the exact pre-freeze inline style when capture evidence contains it', () => {
  assert.equal(typeof sanitizer.releaseCaptureOnlyGeometry, 'function');
  const html = '<section data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:50vh;color:red" style="box-sizing:border-box!important;min-height:885px!important;color:red">Hero</section>';

  const result = sanitizer.releaseCaptureOnlyGeometry(html);

  assert.equal(result, '<section style="min-height:50vh;color:red">Hero</section>');
  assert.doesNotMatch(result, frozenMarkers);
});

test('legacy formal output removes only capture geometry and keeps unrelated inline declarations', () => {
  assert.equal(typeof sanitizer.releaseCaptureOnlyGeometry, 'function');
  const html = [
    '<main data-matbox-frozen-main-region="true" style="box-sizing:border-box!important;min-height:885px!important;color:red">Main</main>',
    '<div data-matbox-frozen-layout-box="true" data-matbox-responsive-width="fluid" style="box-sizing:border-box!important;width:1440px!important;height:600px!important;padding:12px">Layout</div>',
    '<div data-matbox-frozen-card-grid-box="true" style="box-sizing:border-box!important;width:1200px!important;min-height:500px!important;gap:24px">Cards</div>',
    '<div data-matbox-frozen-carousel-geometry="true" style="width:1440px!important;flex-basis:1440px!important;transform:translate3d(0,0,0)">Carousel</div>',
  ].join('');

  const result = sanitizer.releaseCaptureOnlyGeometry(html);

  assert.doesNotMatch(result, frozenMarkers);
  assert.doesNotMatch(result, /(?:^|[;"'])\s*(?:width|height|min-height|max-height|flex-basis|box-sizing)\s*:/i);
  assert.match(result, /color:red/);
  assert.match(result, /padding:12px/);
  assert.match(result, /gap:24px/);
  assert.match(result, /transform:translate3d\(0,0,0\)/);
  assert.match(result, /data-matbox-responsive-width="fluid"/);
  assert.equal(sanitizer.releaseCaptureOnlyGeometry(result), result);
});

test('capture-only responsive helper styles are removed from formal output', () => {
  assert.equal(typeof sanitizer.releaseCaptureOnlyGeometry, 'function');
  const html = '<html><head><style data-matbox-responsive-auto-sized-card-grid-items>[data-matbox-frozen-card-grid-box="true"]{width:100%!important}</style></head><body><div data-matbox-frozen-card-grid-box="true" style="width:1200px!important"></div></body></html>';

  const result = sanitizer.releaseCaptureOnlyGeometry(html);

  assert.doesNotMatch(result, /data-matbox-responsive-auto-sized-card-grid-items/i);
  assert.doesNotMatch(result, frozenMarkers);
});

test('legacy Shopify sections lose the old unmarked screenshot min-height override', () => {
  const html = '<section class="shopify-section hero" style="min-height:885px!important;color:red">Hero</section>';

  const result = sanitizer.releaseCaptureOnlyGeometry(html);

  assert.equal(result, '<section class="shopify-section hero" style="color:red">Hero</section>');
});

test('legacy Shopify fixed height is removed regardless of attribute order', () => {
  const html = '<section style="min-height:885px!important;color:red" class="hero shopify-section">Hero</section>';

  const result = sanitizer.releaseCaptureOnlyGeometry(html);

  assert.equal(result, '<section class="hero shopify-section" style="color:red">Hero</section>');
});
