import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildAuthoredFallbackCaptureArgs,
  evaluateAuthoredFallbackCapture,
  prepareSourceProtectedAuthoredFallback,
  renderSourceProtectedStoreFallback,
} from '../scripts/lib/source-protected-authored-fallback.mjs';

const route = '/ww/en/store-locator/de-code-showroom-kft-009415-1.html';
const sourceUrl = `https://www.cassina.com${route}`;
const fallback = {
  type: 'store-detail',
  title: 'DE-CODE SHOWROOM Kft.',
  addressLines: ['Aulich utca 1', '1054 BUDAPEST'],
  phone: '36 1 267 0312',
  email: 'office@codeshowroom.com',
  directionsUrl: 'https://www.google.com/maps/place/47.50484%2C19.0514',
  appointmentUrl: 'https://www.cassina.com/ww/en/book-an-appointment.html?store=eaa4442f-c5f9-42d9-8a01-1af8b9b0fb3f&storemail=office%40codeshowroom.com',
};

test('authored store fallback is responsive self-owned markup with explicit source reference', () => {
  const html = renderSourceProtectedStoreFallback({ route, sourceUrl, fallback });

  assert.match(html, /<base href="\/">/);
  assert.match(html, new RegExp(`<meta name="matbox-reference-url" content="${sourceUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(html, /data-matbox-evidence-role="authored-source-protected-fallback"/);
  assert.match(html, /data-section-id="store-detail"/);
  assert.match(html, /DE-CODE SHOWROOM Kft\./);
  assert.match(html, /office@codeshowroom\.com/);
  assert.doesNotMatch(html, /data-matbox-frozen-|!important|(?:width|height|min-height)\s*:\s*\d+px/i);
  assert.ok((html.match(/<a\b/g) || []).length >= 10);
});

test('store fallback omits unevidenced contact actions and records completeness', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const golden = path.join(project, 'artifacts', 'full-site-audit', 'golden');
  await fs.mkdir(golden, { recursive: true });
  const partial = {
    ...fallback,
    phone: '',
    email: '',
    fax: '0424 566 791',
    evidence: {
      sourceReplayFile: 'src/replay/route-store-locator.html',
      recordIndex: 94,
    },
  };
  await fs.writeFile(path.join(project, 'source-protected-fallbacks.json'), JSON.stringify({ version: 1, routes: { [route]: partial } }));
  await fs.writeFile(path.join(golden, 'capture-preflight.json'), JSON.stringify({
    failures: [{ route, error: 'Error: source-verification-challenge' }],
  }));

  const prepared = await prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl });
  const html = await fs.readFile(path.join(project, prepared.sourceHtmlFile), 'utf8');

  assert.doesNotMatch(html, /href="tel:/);
  assert.doesNotMatch(html, /href="mailto:/);
  assert.match(html, /Fax 0424 566 791/);
  assert.deepEqual(prepared.validation.requiredText, [partial.title, ...partial.addressLines, partial.fax]);
  assert.deepEqual(prepared.validation.requiredLinks, [partial.directionsUrl, partial.appointmentUrl]);
  assert.deepEqual(prepared.completeness, {
    missingFields: ['phone', 'email'],
    evidence: partial.evidence,
  });
});

test('store fallback preserves multiple evidenced emails and links the first valid address', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const golden = path.join(project, 'artifacts', 'full-site-audit', 'golden');
  await fs.mkdir(golden, { recursive: true });
  const multipleEmails = { ...fallback, email: 'first@example.test; second@example.test' };
  await fs.writeFile(path.join(project, 'source-protected-fallbacks.json'), JSON.stringify({ version: 1, routes: { [route]: multipleEmails } }));
  await fs.writeFile(path.join(golden, 'capture-preflight.json'), JSON.stringify({
    failures: [{ route, error: 'Error: source-verification-challenge' }],
  }));

  const prepared = await prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl });
  const html = await fs.readFile(path.join(project, prepared.sourceHtmlFile), 'utf8');

  assert.match(html, /first@example\.test; second@example\.test/);
  assert.match(html, /href="mailto:first@example\.test"/);
  assert.doesNotMatch(html, /mailto:first@example\.test; second@example\.test/);
  assert.ok(prepared.validation.requiredLinks.includes('mailto:first@example.test'));
  assert.ok(prepared.validation.requiredText.includes('first@example.test; second@example.test'));
});

test('fallback preparation fails closed unless the exact route is both authorized and source-protected', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.mkdir(path.join(project, 'artifacts', 'full-site-audit', 'golden'), { recursive: true });
  await fs.writeFile(path.join(project, 'source-protected-fallbacks.json'), JSON.stringify({ version: 1, routes: { [route]: fallback } }));

  await assert.rejects(
    prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl }),
    /current source-protection evidence/i,
  );

  await fs.writeFile(path.join(project, 'artifacts', 'full-site-audit', 'golden', 'capture-preflight.json'), JSON.stringify({
    failures: [{ route: '/ww/en/other.html', error: 'source-verification-challenge' }],
  }));
  await assert.rejects(
    prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl }),
    /current source-protection evidence/i,
  );
});

test('user-authorized exact frozen listing evidence prepares the store page before source capture', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const exactListingFallback = {
    ...fallback,
    authorization: 'user-approved-own-component-local-page',
    referenceUrl: sourceUrl,
    evidence: {
      sourceReplayFile: 'src/replay/route-store-locator.html',
      recordIndex: 342,
    },
  };

  const prepared = await prepareSourceProtectedAuthoredFallback({
    project,
    route,
    sourceUrl,
    fallback: exactListingFallback,
  });

  assert.equal(prepared.route, route);
  assert.deepEqual(prepared.protectionEvidence, {
    route,
    kind: 'user-authorized-exact-listing',
    signature: 'user-authorized-exact-listing:frozen-replay',
    sourceReplayFile: 'src/replay/route-store-locator.html',
    recordIndex: 342,
  });
});

test('batch fallback accepts matching explicit protection evidence and rejects a mismatched route', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const protectionEvidence = {
    route,
    kind: 'source-protected',
    signature: 'source-protected:verification-challenge',
    status: 403,
  };

  const prepared = await prepareSourceProtectedAuthoredFallback({
    project,
    route,
    sourceUrl,
    fallback,
    protectionEvidence,
  });
  assert.equal(prepared.route, route);
  assert.deepEqual(prepared.protectionEvidence, protectionEvidence);

  await assert.rejects(
    prepareSourceProtectedAuthoredFallback({
      project,
      route,
      sourceUrl,
      fallback,
      protectionEvidence: { ...protectionEvidence, route: '/ww/en/store-locator/other.html' },
    }),
    /exact source-protection evidence/i,
  );
});

test('exact store fallback accepts a current browser network-access denial for the same route', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const golden = path.join(project, 'artifacts', 'full-site-audit', 'golden');
  await fs.mkdir(golden, { recursive: true });
  await fs.writeFile(path.join(project, 'source-protected-fallbacks.json'), JSON.stringify({
    version: 1,
    routes: { [route]: fallback },
  }));
  await fs.writeFile(path.join(golden, 'capture-preflight.json'), JSON.stringify({
    failures: [{ route, error: 'Error: Navigation failed: net::ERR_NETWORK_ACCESS_DENIED' }],
  }));

  const prepared = await prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl });

  assert.equal(prepared.route, route);
  assert.deepEqual(prepared.protectionEvidence, {
    route,
    kind: 'network-access-denied',
    signature: 'network-access-denied:chromium',
    report: 'capture-preflight.json',
  });

  await assert.rejects(
    prepareSourceProtectedAuthoredFallback({
      project,
      route: '/ww/en/store-locator/not-the-failed-route.html',
      sourceUrl: 'https://www.cassina.com/ww/en/store-locator/not-the-failed-route.html',
      fallback,
    }),
    /current source-protection evidence/i,
  );
});

test('fallback preparation writes only authored artifacts and leaves src replay untouched', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-authored-fallback-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const golden = path.join(project, 'artifacts', 'full-site-audit', 'golden');
  const replay = path.join(project, 'src', 'replay');
  await fs.mkdir(golden, { recursive: true });
  await fs.mkdir(replay, { recursive: true });
  await fs.writeFile(path.join(replay, 'existing.html'), 'immutable-original');
  await fs.writeFile(path.join(project, 'source-protected-fallbacks.json'), JSON.stringify({ version: 1, routes: { [route]: fallback } }));
  await fs.writeFile(path.join(golden, 'capture-preflight.json'), JSON.stringify({
    failures: [{ route, error: 'Error: source-verification-challenge' }],
  }));

  const prepared = await prepareSourceProtectedAuthoredFallback({ project, route, sourceUrl });

  assert.equal(prepared.evidenceRole, 'authored-source-protected-fallback');
  assert.match(prepared.sourceHtmlFile, /^artifacts\/scoped-run\/authored-fallback-source\//);
  assert.equal(prepared.replayRoot, 'artifacts/scoped-run/authored-fallback-replay');
  assert.equal(await fs.readFile(path.join(replay, 'existing.html'), 'utf8'), 'immutable-original');
  assert.deepEqual((await fs.readdir(replay)).sort(), ['existing.html']);
  assert.match(await fs.readFile(path.join(project, prepared.sourceHtmlFile), 'utf8'), /DE-CODE SHOWROOM Kft\./);
  assert.deepEqual(buildAuthoredFallbackCaptureArgs(prepared), [
    '--project-cwd',
    `--route=${route}`,
    '--viewport=desktop',
    '--http-seed',
    `--source-url=${sourceUrl}`,
    `--source-html-file=${prepared.sourceHtmlFile}`,
    '--output-replay-root=artifacts/scoped-run/authored-fallback-replay',
    '--evidence-role=authored-source-protected-fallback',
  ]);
});

test('authored fallback acceptance checks facts, links and responsive readiness instead of source pixels', () => {
  const descriptor = {
    validation: {
      mode: 'authored-source-protected-fallback',
      requiredText: [fallback.title, ...fallback.addressLines, fallback.phone, fallback.email],
      requiredLinks: [fallback.directionsUrl, `tel:${fallback.phone.replace(/\s+/g, '')}`, `mailto:${fallback.email}`, fallback.appointmentUrl],
    },
  };
  const html = renderSourceProtectedStoreFallback({ route, sourceUrl, fallback });
  const result = evaluateAuthoredFallbackCapture(descriptor, {
    renderedDocument: { html },
    links: descriptor.validation.requiredLinks,
    interactiveElements: Array.from({ length: 10 }, (_, index) => ({ index })),
    metadata: { visualReadiness: { fontsReady: true, failedStylesheets: 0, uncapturedStylesheets: 0, horizontalOverflowPx: 0 } },
  });

  assert.equal(result.pass, true);
  assert.equal(result.mode, 'authored-source-protected-fallback');
  assert.deepEqual(result.failures, []);
  assert.equal(result.pixelSimilarityClaimed, false);
});

test('authored fallback text gate accepts HTML-escaped evidence such as ampersands', () => {
  const escapedFallback = { ...fallback, title: 'DECO & BEYOND' };
  const html = renderSourceProtectedStoreFallback({ route, sourceUrl, fallback: escapedFallback });
  const result = evaluateAuthoredFallbackCapture({
    validation: {
      mode: 'authored-source-protected-fallback',
      requiredText: [escapedFallback.title],
      requiredLinks: [escapedFallback.directionsUrl],
    },
  }, {
    renderedDocument: { html },
    links: [escapedFallback.directionsUrl],
    interactiveElements: Array.from({ length: 10 }, (_, index) => ({ index })),
    metadata: { visualReadiness: { fontsReady: true, failedStylesheets: 0, uncapturedStylesheets: 0, horizontalOverflowPx: 0 } },
  });

  assert.equal(result.pass, true, JSON.stringify(result.failures));
});

test('authored fallback geometry gate inspects published markup instead of audit-injected freeze markers', () => {
  const descriptor = {
    validation: {
      mode: 'authored-source-protected-fallback',
      requiredText: [fallback.title],
      requiredLinks: [fallback.directionsUrl],
    },
  };
  const publishedHtml = renderSourceProtectedStoreFallback({ route, sourceUrl, fallback });
  const auditRenderedHtml = publishedHtml.replace(
    '<section ',
    '<section data-matbox-frozen-main-region="true" style="min-height: 412px !important" ',
  );

  const result = evaluateAuthoredFallbackCapture(descriptor, {
    renderedDocument: { html: auditRenderedHtml },
    publishedHtml,
    links: descriptor.validation.requiredLinks,
    interactiveElements: Array.from({ length: 10 }, (_, index) => ({ index })),
    metadata: { visualReadiness: { fontsReady: true, failedStylesheets: 0, uncapturedStylesheets: 0, horizontalOverflowPx: 0 } },
  });

  assert.equal(result.pass, true, JSON.stringify(result.failures));
  assert.deepEqual(result.failures, []);
});

test('authored fallback acceptance rejects missing facts, destinations and horizontal overflow', () => {
  const result = evaluateAuthoredFallbackCapture({
    validation: {
      mode: 'authored-source-protected-fallback',
      requiredText: ['Store name'],
      requiredLinks: ['mailto:store@example.test'],
    },
  }, {
    renderedDocument: { html: '<main>Other store</main>' },
    links: [],
    interactiveElements: [],
    metadata: { visualReadiness: { fontsReady: true, failedStylesheets: 0, uncapturedStylesheets: 0, horizontalOverflowPx: 24 } },
  });

  assert.equal(result.pass, false);
  assert.ok(result.failures.includes('required-text-missing'));
  assert.ok(result.failures.includes('required-link-missing'));
  assert.ok(result.failures.includes('horizontal-overflow'));
  assert.ok(result.failures.includes('interaction-inventory-too-small'));
});
