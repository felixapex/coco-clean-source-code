import test from 'node:test';
import assert from 'node:assert/strict';
import { requireOfficialDocument } from '../scripts/lib/official-source-evidence.mjs';

function capture(finalUrl, overrides = {}) {
  return {
    sourceUrl: finalUrl,
    metadata: {
      url: finalUrl,
      navigationStatus: 200,
      mainDocument: {
        url: finalUrl,
        status: 200,
        mime: 'text/html',
      },
    },
    ...overrides,
  };
}

test('official source evidence accepts and reports an explicitly allowed same-origin redirect', () => {
  const requested = 'https://www.cassina.com/ww/en/company/cassina-lab.html';
  const finalUrl = 'https://www.cassina.com/ww/en/products/cassina-lab.54126.html';

  const result = requireOfficialDocument(requested, 'https://www.cassina.com', capture(finalUrl), {
    allowSameOriginRedirect: true,
    allowedPathPrefix: '/ww/en/',
  });

  assert.deepEqual(result, { requestedUrl: requested, finalUrl, redirected: true });
});

test('official source evidence treats a client-side fragment as the same document', () => {
  const requested = 'https://www.cassina.com/ww/en/products/3to9-lampada-da-terra.html';
  const captureWithFragment = capture(`${requested}#377-3to9-lampada-da-terra_284093`, {
    metadata: {
      url: `${requested}#377-3to9-lampada-da-terra_284093`,
      navigationStatus: 200,
      mainDocument: {
        url: requested,
        status: 200,
        mime: 'text/html',
      },
    },
  });

  const result = requireOfficialDocument(requested, 'https://www.cassina.com', captureWithFragment, {
    allowSameOriginRedirect: true,
    allowedPathPrefix: '/ww/en/',
  });

  assert.deepEqual(result, { requestedUrl: requested, finalUrl: requested, redirected: false });
});

test('official source evidence treats client-side configurator query and fragment state as the same document', () => {
  const requested = 'https://www.cassina.com/ww/en/products/8.html';
  const clientStateUrl = `${requested}?cas_rivestimento=Y-Y244#202-8_308000`;
  const captureWithConfiguratorState = capture(clientStateUrl, {
    metadata: {
      url: clientStateUrl,
      navigationStatus: 200,
      mainDocument: {
        url: requested,
        status: 200,
        mime: 'text/html',
      },
    },
  });

  const result = requireOfficialDocument(requested, 'https://www.cassina.com', captureWithConfiguratorState, {
    allowSameOriginRedirect: true,
    allowedPathPrefix: '/ww/en/',
  });

  assert.deepEqual(result, { requestedUrl: requested, finalUrl: requested, redirected: false });
});

test('official source evidence rejects a same-origin redirect outside the selected locale scope', () => {
  const requested = 'https://www.cassina.com/ww/en/company/cassina-lab.html';
  assert.throws(
    () => requireOfficialDocument(requested, 'https://www.cassina.com', capture('https://www.cassina.com/us/en/products/cassina-lab.html'), {
      allowSameOriginRedirect: true,
      allowedPathPrefix: '/ww/en/',
    }),
    /Official document identity\/status failed/,
  );
});

test('official source evidence rejects a redirect outside the required origin', () => {
  const requested = 'https://www.cassina.com/ww/en/company/cassina-lab.html';
  assert.throws(
    () => requireOfficialDocument(requested, 'https://www.cassina.com', capture('https://example.test/redirected'), {
      allowSameOriginRedirect: true,
    }),
    /Official document identity\/status failed/,
  );
});
