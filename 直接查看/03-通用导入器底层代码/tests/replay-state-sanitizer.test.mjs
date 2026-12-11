import test from 'node:test';
import assert from 'node:assert/strict';
import { deactivateInactiveRemoteMedia, hideEmptyCommerceSkeletons, releaseResponsiveFrozenHeights, restoreCapturedInteractiveLayoutHeights, restoreInteractiveScrollbars, restoreResponsiveAutoSizedCardGridItems, restoreResponsiveContainedComponentBoxes, restoreResponsiveFullWidthLayoutBoxes, restoreResponsivePageContainers, stripCaptureRevealStyles } from '../scripts/lib/replay-state-sanitizer.mjs';

test('hidden remote images lose active remote candidates while preserving source evidence', () => {
  const html = '<img data-matbox-image-visible="false" src="https://cdn.example.com/hidden.jpg" srcset="https://cdn.example.com/hidden-2x.jpg 2x" data-src="https://cdn.example.com/lazy.jpg" data-srcset="https://cdn.example.com/lazy-2x.jpg 2x" alt="Hidden">';
  const result = deactivateInactiveRemoteMedia(html);
  assert.doesNotMatch(result, /(?:^|\s)(?:src|srcset|data-src|data-srcset)=["']https?:\/\//i);
  assert.match(result, /data-matbox-source-src="https:\/\/cdn\.example\.com\/hidden\.jpg"/);
  assert.match(result, /data-matbox-source-srcset="https:\/\/cdn\.example\.com\/hidden-2x\.jpg 2x"/);
  assert.match(result, /data-matbox-source-data-src="https:\/\/cdn\.example\.com\/lazy\.jpg"/);
  assert.match(result, /data-matbox-source-data-srcset="https:\/\/cdn\.example\.com\/lazy-2x\.jpg 2x"/);
});

test('visible remote images remain active so localization and package gates can handle them', () => {
  const html = '<img data-matbox-image-visible="true" src="https://cdn.example.com/visible.jpg" alt="Visible">';
  assert.equal(deactivateInactiveRemoteMedia(html), html);
});

test('frozen videos lose remote playback sources without changing their painted frame', () => {
  const html = '<video poster="data:image/webp;base64,FRAME" style="background-image:url(data:image/webp;base64,FRAME)" src="https://cdn.example.com/movie.mp4"><source src="https://cdn.example.com/movie-hd.mp4" type="video/mp4"></video>';
  const result = deactivateInactiveRemoteMedia(html);
  assert.match(result, /background-image:url\(data:image\/webp;base64,FRAME\)/);
  assert.match(result, /poster="data:image\/webp;base64,FRAME"/);
  assert.doesNotMatch(result, /(?:^|\s)src=["']https?:\/\//i);
  assert.match(result, /data-matbox-source-src="https:\/\/cdn\.example\.com\/movie\.mp4"/);
  assert.match(result, /<source data-matbox-source-src="https:\/\/cdn\.example\.com\/movie-hd\.mp4"/);
});

test('HTML-encoded frozen video backgrounds also disable remote playback sources', () => {
  const html = '<video style="background-image:url(&quot;data:image/webp;base64,FRAME&quot;);background-size:cover"><source src="https://cdn.example.com/movie.mp4"></video>';
  const result = deactivateInactiveRemoteMedia(html);
  assert.match(result, /background-image:url\(&quot;data:image\/webp;base64,FRAME&quot;\)/);
  assert.doesNotMatch(result, /(?:^|\s)src=["']https?:\/\//i);
  assert.match(result, /data-matbox-source-src="https:\/\/cdn\.example\.com\/movie\.mp4"/);
});

test('inactive remote media deactivation is idempotent and exact attribute names do not collide', () => {
  const html = '<img data-matbox-image-visible="false" data-matbox-original-src="https://cdn.example.com/evidence.jpg" src="https://cdn.example.com/hidden.jpg"><video data-matbox-frozen-video="true"><source data-source-src="https://cdn.example.com/evidence.mp4" src="https://cdn.example.com/movie.mp4"></video>';
  const once = deactivateInactiveRemoteMedia(html);
  assert.equal(deactivateInactiveRemoteMedia(once), once);
  assert.match(once, /data-matbox-original-src="https:\/\/cdn\.example\.com\/evidence\.jpg"/);
  assert.match(once, /data-source-src="https:\/\/cdn\.example\.com\/evidence\.mp4"/);
});

test('empty async commerce skeletons are hidden in frozen replay output', () => {
  const html = '<!doctype html><html><head></head><body><div id="searchspring-category" data-matbox-initial-product-count="0" data-matbox-final-product-count="0"><div class="product-grid"><div class="product-card"><div class="product-card-image skeleton">&nbsp;</div></div></div></div><p>Category description</p></body></html>';
  const result = hideEmptyCommerceSkeletons(html);
  assert.match(result, /data-matbox-empty-commerce-skeleton/);
  assert.match(result, /#searchspring-category\[data-matbox-empty-commerce-skeleton\]/);
  assert.match(result, /Category description/);
});

test('real products are not hidden even when stale counters report zero', () => {
  const html = '<!doctype html><html><head></head><body><div id="searchspring-category" data-matbox-initial-product-count="0" data-matbox-final-product-count="0"><article class="product-card"><a href="/products/bed"><h3>Real bed</h3></a></article></div></body></html>';
  assert.equal(hideEmptyCommerceSkeletons(html), html);
});

test('an intentional empty-state message is not hidden', () => {
  const html = '<!doctype html><html><head></head><body><div id="searchspring-category" data-matbox-initial-product-count="0" data-matbox-final-product-count="0"><p class="no-results">No products found</p></div></body></html>';
  assert.equal(hideEmptyCommerceSkeletons(html), html);
});

test('capture-width layout boxes become fluid while genuinely narrower content containers stay fixed', () => {
  const html = '<div data-matbox-frozen-layout-box="true" style="box-sizing:border-box!important;width:1425px !important;height:639px!important"><div data-matbox-frozen-layout-box="true" style="width:1200px !important"></div></div><div data-matbox-frozen-card-grid-box="true" style="width:1440px !important"></div>';
  const result = restoreResponsiveFullWidthLayoutBoxes(html);
  assert.match(result, /width:100% !important[^>]+data-matbox-responsive-full-width="true"/);
  assert.match(result, /data-matbox-responsive-width="fluid"/);
  assert.match(result, /data-matbox-captured-parent-width="1440"/);
  assert.match(result, /data-matbox-width-ratio="0\.989583"/);
  assert.match(result, /width:1200px !important/);
  assert.doesNotMatch(result, /width:1425px !important/);
  assert.doesNotMatch(result, /width:1440px !important/);
});

test('padded full-width component boxes from real 1440 captures become fluid', () => {
  const html = '<div data-matbox-frozen-card-grid-box="true" style="width:1401px !important"></div><div data-matbox-frozen-layout-box="true" style="width:1377px !important"></div>';
  const result = restoreResponsiveFullWidthLayoutBoxes(html, { captureWidth: 1440 });
  assert.doesNotMatch(result, /width:(?:1401|1377)px !important/);
  assert.equal((result.match(/width:100% !important/g) || []).length, 2);
});

test('legacy card-grid widgets fill their parent even when captured below viewport threshold', () => {
  const html = '<div class="card-grid-widget slides-3" data-matbox-frozen-card-grid-box="true" style="width:1166.5px !important"></div><div data-matbox-frozen-layout-box="true" style="width:1166.5px !important"></div>';
  const result = restoreResponsiveFullWidthLayoutBoxes(html, { captureWidth: 1440 });
  assert.match(result, /class="card-grid-widget slides-3"[^>]+width:100% !important/);
  assert.match(result, /data-matbox-frozen-layout-box="true"[^>]+width:1166\.5px !important/);
});

test('auto-sized card-grid items are not constrained by screenshot fallback intrinsic pixels', () => {
  const html = '<html><head></head><body><div class="card-grid-widget slides-8" data-matbox-frozen-card-grid-box="true"><div class="cat-cards"><div class="category-block"><img data-matbox-browser-frozen-image="true"></div></div></div></body></html>';
  const result = restoreResponsiveAutoSizedCardGridItems(html);
  assert.match(result, /data-matbox-responsive-auto-sized-card-grid-items/);
  assert.match(result, /frozen-card-grid-box[^}]+category-block\{width:100%!important\}/);
  assert.match(result, /category-block img\{width:100%!important;height:auto!important\}/);
});

test('a captured component wider than its full-page parent becomes contained on narrower screens', () => {
  const html = '<html><head></head><body><main><div class="notice" data-matbox-component-x="0" data-matbox-component-width="400" data-matbox-component-parent-width="390" data-matbox-component-viewport-width="400">Reset</div></main></body></html>';
  const result = restoreResponsiveContainedComponentBoxes(html);
  assert.match(result, /data-matbox-responsive-contained="true"/);
  assert.match(result, /data-matbox-responsive-contained-style/);
  assert.match(result, /max-width:100%!important/);
  assert.match(result, /width:100%!important/);
  assert.match(result, /overflow-x:clip!important/);
  assert.equal(restoreResponsiveContainedComponentBoxes(result), result);
});

test('intentional offset or small-parent component overflow is not rewritten as a page container', () => {
  const html = '<html><head></head><body><div data-matbox-component-x="120" data-matbox-component-width="500" data-matbox-component-parent-width="390" data-matbox-component-viewport-width="400">Carousel</div><div data-matbox-component-x="0" data-matbox-component-width="300" data-matbox-component-parent-width="200" data-matbox-component-viewport-width="1440">Card art</div></body></html>';
  assert.equal(restoreResponsiveContainedComponentBoxes(html), html);
});

test('legacy frozen flow containers use minimum height so responsive children cannot overlap later sections', () => {
  const html = '<section data-matbox-frozen-main-region="true" style="box-sizing:border-box!important;height:715.422px !important"><div data-matbox-frozen-card-grid-box="true" style="width:100%!important;height:634.734px !important"></div></section><div data-matbox-frozen-layout-box="true" style="height:400px!important"></div>';
  const result = releaseResponsiveFrozenHeights(html);
  assert.match(result, /frozen-main-region[^>]+min-height:715\.422px !important/);
  assert.match(result, /frozen-card-grid-box[^>]+min-height:634\.734px !important/);
  assert.doesNotMatch(result, /frozen-main-region[^>]+(?<!min-)height:/);
  assert.doesNotMatch(result, /frozen-card-grid-box[^>]+(?<!min-)height:/);
  assert.match(result, /frozen-layout-box[^>]+height:400px!important/);
  assert.equal(releaseResponsiveFrozenHeights(result), result);
});

test('captured AEM tab layouts keep their desktop height without fixing mobile height', () => {
  const html = '<html><head></head><body><div class="tabs tabproductfeatures" data-matbox-component-height="1000" data-matbox-component-visible="true"><div class="cmp-tabs" data-matbox-component-height="936" data-matbox-component-visible="true"></div></div><div class="cmp-tabs" data-matbox-component-height="0" data-matbox-component-visible="false"></div></body></html>';
  const result = restoreCapturedInteractiveLayoutHeights(html);
  assert.match(result, /data-matbox-interactive-layout-heights/);
  assert.match(result, /@media \(min-width:768px\)/);
  assert.match(result, /tabproductfeatures[^>]+--matbox-interactive-layout-height:1000px/);
  assert.match(result, /class="cmp-tabs"[^>]+--matbox-interactive-layout-height:936px/);
  assert.equal((result.match(/data-matbox-interactive-layout-height=/g) || []).length, 2);
  assert.equal(restoreCapturedInteractiveLayoutHeights(result), result);
});

test('late AEM read-more controls cannot grow a captured desktop contents panel', () => {
  const html = '<html><head></head><body><div class="tabpositioningtop tabs" data-matbox-component-height="285"><div id="tabpositioningtop" class="cmp-tabs" data-matbox-component-height="285" data-matbox-component-visible="true"><div class="cmp-contents"><div class="aem-Grid"><div class="aem-GridColumn aem-GridColumn--default--6 aem-GridColumn--offset--default--3" data-matbox-component-height="148" data-matbox-component-visible="true"><div class="description has-scrollbar">Description</div><div class="pdp-contents-tab__more cta">Read more</div></div></div></div></div></div></body></html>';
  const result = restoreCapturedInteractiveLayoutHeights(html);
  assert.match(result, /data-matbox-captured-content-overflow-bound="148"/);
  assert.match(result, /--matbox-captured-content-overflow-height:148px/);
  assert.match(result, /height:var\(--matbox-captured-content-overflow-height\)!important/);
  assert.match(result, /overflow:hidden!important/);
  assert.equal(restoreCapturedInteractiveLayoutHeights(result), result);
});

test('a read-more control captured as visible may overflow its measured AEM column', () => {
  const html = '<html><head></head><body><div class="tabpositioningtop tabs" data-matbox-component-height="285"><div id="tabpositioningtop" class="cmp-tabs" data-matbox-component-height="285" data-matbox-component-visible="true"><div class="cmp-contents"><div class="aem-Grid"><div class="aem-GridColumn aem-GridColumn--default--6 aem-GridColumn--offset--default--3" data-matbox-component-height="148" data-matbox-component-visible="true"><div class="description has-scrollbar">Description</div><div class="pdp-contents-tab__more cta" data-matbox-component-height="49.031" data-matbox-component-visible="true">Read more</div></div></div></div></div></div></body></html>';
  const result = restoreCapturedInteractiveLayoutHeights(html);
  assert.doesNotMatch(result, /data-matbox-captured-content-overflow-bound=["']/);
  assert.match(result, /data-matbox-interactive-layout-height="285"/);
});

test('explicit responsive metadata wins over legacy viewport-width guessing', () => {
  const html = '<div data-matbox-frozen-layout-box="true" data-matbox-responsive-width="fluid" data-matbox-captured-width="900" data-matbox-captured-parent-width="900" data-matbox-width-ratio="1" style="width:900px !important"></div><div data-matbox-frozen-layout-box="true" data-matbox-responsive-width="constrained" data-matbox-captured-width="1400" data-matbox-captured-parent-width="1400" data-matbox-width-ratio="1" style="width:1400px !important"></div>';
  const result = restoreResponsiveFullWidthLayoutBoxes(html, { captureWidth: 1440 });
  assert.match(result, /data-matbox-responsive-width="fluid"[^>]+width:100% !important/);
  assert.match(result, /data-matbox-responsive-width="constrained"[^>]+width:1400px !important/);
});

test('desktop page containers are released from captured max width', () => {
  const html = '<html><head></head><body><main><div class="container container-plp-landing" data-matbox-component-width="1425" data-matbox-component-parent-width="1425" data-matbox-component-viewport-width="1440">Content</div></main></body></html>';
  const result = restoreResponsivePageContainers(html);
  assert.match(result, /data-matbox-responsive-page-containers/);
  assert.match(result, /data-matbox-responsive-page-container="true"/);
  assert.match(result, /\.container-plp-landing/);
  assert.doesNotMatch(result, /main \.container:not\(\.top_level_container\)/);
  assert.doesNotMatch(result, /main \.top_level_container/);
  assert.match(result, /\.page-layout-hero-wrap/);
  assert.match(result, /max-width:none!important/);
});

test('hidden zero-height page containers are not revived by responsive restoration', () => {
  const html = '<html><head></head><body><main><div class="coverimage-covercarousel container responsivegrid" data-matbox-component-width="1425" data-matbox-component-parent-width="1425" data-matbox-component-viewport-width="1440" data-matbox-component-height="0" data-matbox-component-visible="false"></div></main></body></html>';
  const result = restoreResponsivePageContainers(html);
  assert.doesNotMatch(result, /data-matbox-responsive-page-container/);
  assert.match(result, /data-matbox-captured-zero-height-container="true"/);
  assert.match(result, /data-matbox-captured-zero-height-containers/);
  assert.match(result, /display:none!important/);
});

test('hyphenated swiper container classes are not mistaken for the exact container class', () => {
  const html = '<html><head></head><body><main><div class="cmp-carousel swiper-container-initialized" data-matbox-component-width="1425" data-matbox-component-parent-width="1425" data-matbox-component-viewport-width="1440" data-matbox-component-height="146" data-matbox-component-visible="true"></div></main></body></html>';
  const result = restoreResponsivePageContainers(html);
  assert.equal(result, html);
  assert.doesNotMatch(result, /data-matbox-responsive-page-container/);
});

test('constrained AEM grid containers keep their captured column and offset proportions', () => {
  const html = '<html><head></head><body><main><div class="container responsivegrid aem-GridColumn aem-GridColumn--default--10 aem-GridColumn--offset--default--1" data-matbox-component-width="1187.5" data-matbox-component-parent-width="1425" data-matbox-component-viewport-width="1440">Content</div></main></body></html>';
  const result = restoreResponsivePageContainers(html);
  assert.equal(result, html);
  assert.doesNotMatch(result, /data-matbox-responsive-page-container/);
  assert.doesNotMatch(result, /max-width:none!important/);
});

test('capture-only hidden scrollbars are restored in the interactive replay', () => {
  const html = '<html style="overflow:visible auto!important;scrollbar-width:none!important"><head><style data-matbox-live-hidden-scrollbar>html{scrollbar-width:none!important}html::-webkit-scrollbar{display:none!important}</style><style data-matbox-hidden-scrollbar>html{scrollbar-width:none!important}</style></head><body>Page</body></html>';
  const result = restoreInteractiveScrollbars(html);
  assert.doesNotMatch(result, /data-matbox-(?:live-)?hidden-scrollbar/);
  assert.doesNotMatch(result, /scrollbar-width:\s*none/i);
  assert.match(result, /overflow:visible auto!important/);
  assert.match(result, />Page</);
});

test('capture-only forced visibility is removed without deleting real inline styles', () => {
  const html = '<div id="menu" style="display: flex !important; visibility: visible !important; opacity: 1 !important; color: red;"></div><p style="display:block!important;visibility:visible!important;opacity:1!important"></p>';
  const result = stripCaptureRevealStyles(html);
  assert.doesNotMatch(result, /display:\s*(?:block|flex)\s*!important/i);
  assert.doesNotMatch(result, /visibility:\s*visible\s*!important/i);
  assert.doesNotMatch(result, /opacity:\s*1\s*!important/i);
  assert.match(result, /style="color: red;"/);
  assert.doesNotMatch(result, /<p style=/);
});
