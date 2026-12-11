import assert from 'node:assert/strict';
import test from 'node:test';

import { captureHtml } from '../src/import-core/capture/chromium-capture.mjs';

const chromiumPath = process.env.MATBOX_CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('continuous mutations inside a hidden tab do not invalidate a stable visible screenshot', async () => {
  const result = await captureHtml(`<!doctype html><html><head><style>
    html,body{margin:0}.visible{width:320px;height:180px;background:#d8c2a5}.hidden{display:none}
  </style></head><body><main class="visible">Visible product</main><section class="hidden"><div id="clock">0</div></section><script>
    let value=0;setInterval(()=>{document.querySelector('#clock').replaceChildren(String(++value))},0);
  </script></body></html>`, {
    chromiumPath,
    timeoutMs: 30000,
    viewport: { width: 320, height: 180, mobile: false },
  });

  assert.equal(result.metadata.visualReadiness.screenshotPresentationRecaptures, 0);
  assert.ok(result.screenshot.length > 0);
});
