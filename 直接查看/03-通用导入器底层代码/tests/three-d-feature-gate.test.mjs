import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  attachThreeDFeatureGateToSourceRecord,
  detectThreeDFeatureGate,
  inspectCapturedThreeDFeatureGate,
  mergeThreeDFeatureGate,
  resetThreeDFeatureGateState,
  runThreeDFeatureGate,
} from '../src/import-core/features/three-d-feature-gate.mjs';

test('ordinary images, marketing text, and a plain canvas keep the 3D gate closed', () => {
  const gate = detectThreeDFeatureGate({
    route: '/collections/chairs',
    html: '<main><h1>See our products in 3D</h1><canvas id="chart"></canvas><img src="chair.webp"></main>',
    resourceUrls: ['https://example.com/chair.webp'],
  });

  assert.equal(gate.open, false);
  assert.equal(gate.status, 'closed');
  assert.deepEqual(gate.evidence, []);
});

test('global configurator metadata plus unrelated swiper 3D CSS keeps the gate closed', () => {
  const gate = detectThreeDFeatureGate({
    route: '/ww/en.html',
    html: '<meta name="configurator-assetsBaseUrl" content="https://assets.example.com"><style>.swiper-container-3d{perspective:1200px}</style><main>Home</main>',
  });

  assert.equal(gate.open, false);
  assert.deepEqual(gate.evidence, []);
});

test('an inert HTML comment containing a model filename keeps the gate closed', () => {
  const gate = detectThreeDFeatureGate({
    html: '<!-- old example: https://assets.example.com/unused/model.glb --><main>Home</main>',
  });

  assert.equal(gate.open, false);
  assert.deepEqual(gate.evidence, []);
});

test('a public GLB model opens the 3D gate and records the source route', () => {
  const gate = detectThreeDFeatureGate({
    route: '/ww/en/products/maralunga.html',
    resourceUrls: ['https://assets.example.com/models/2443/model.glb?version=7'],
  });

  assert.equal(gate.open, true);
  assert.equal(gate.status, 'open');
  assert.equal(gate.route, '/ww/en/products/maralunga.html');
  assert.deepEqual(gate.evidence, [{
    kind: 'model-asset',
    value: 'https://assets.example.com/models/2443/model.glb?version=7',
  }]);
});

test('a percent-encoded GLB model URL opens the gate', () => {
  const gate = detectThreeDFeatureGate({
    resourceUrls: ['https://assets.example.com/models/sofa%2Eglb?version=7'],
  });

  assert.equal(gate.open, true);
  assert.equal(gate.evidence[0].kind, 'model-asset');
});

test('Cassina configurator DOM and model3D data open the gate without relying on canvas alone', () => {
  const gate = detectThreeDFeatureGate({
    route: '/ww/en/products/maralunga.html',
    html: '<section class="product-configurator-aem"><canvas id="configurator-container--container3D"></canvas></section>',
    payloads: ['{"model3D":[{"ID":"2443","url":"2443/model.glb"}]}'],
  });

  assert.equal(gate.open, true);
  assert.deepEqual(gate.evidence.map((entry) => entry.kind), [
    'model-asset',
    'model3d-data',
    'configurator-dom',
  ]);
});

test('very large captured HTML is scanned incrementally without overflowing the call stack', () => {
  const frozenMediaTag = `<img class="cassina-video" data-frozen-frame="${'x'.repeat(10_000_000)}">`;
  const gate = detectThreeDFeatureGate({
    route: '/large-product-list',
    html: `${frozenMediaTag}<section class="product-configurator-aem"><canvas id="product-container3D"></canvas></section>`,
  });

  assert.equal(gate.open, true);
  assert.ok(gate.evidence.some((entry) => entry.kind === 'configurator-dom'));
});

test('a frozen configurator image remains detectable when its embedded data URL makes the tag very large', () => {
  const gate = detectThreeDFeatureGate({
    route: '/ww/en/products/dodo.html',
    html: `<img id="configurator-container--container3D" src="data:image/png;base64,${'A'.repeat(70_000)}">`,
  });

  assert.equal(gate.open, true);
  assert.ok(gate.evidence.some((entry) => entry.kind === 'configurator-dom'));
});

test('model-viewer opens the gate while malformed input fails closed', () => {
  assert.equal(detectThreeDFeatureGate({ html: '<model-viewer src="sofa.gltf"></model-viewer>' }).open, true);
  assert.equal(detectThreeDFeatureGate(null).open, false);
  assert.equal(detectThreeDFeatureGate({ html: 42, resourceUrls: [null, {}], payloads: false }).open, false);
});

test('duplicate evidence is recorded once', () => {
  const gate = detectThreeDFeatureGate({
    html: '<model-viewer src="https://example.com/model.glb"></model-viewer>',
    resourceUrls: ['https://example.com/model.glb', 'https://example.com/model.glb'],
    payloads: ['https://example.com/model.glb'],
  });

  assert.equal(gate.evidence.filter((entry) => entry.kind === 'model-asset').length, 1);
});

test('the site gate is sticky after any page opens it', () => {
  const closed = detectThreeDFeatureGate({ route: '/', html: '<main>Home</main>' });
  const opened = detectThreeDFeatureGate({ route: '/product', resourceUrls: ['https://example.com/a.glb'] });
  const first = mergeThreeDFeatureGate(undefined, closed);
  const second = mergeThreeDFeatureGate(first, opened);
  const third = mergeThreeDFeatureGate(second, detectThreeDFeatureGate({ route: '/about', html: '<main>About</main>' }));

  assert.equal(first.open, false);
  assert.equal(second.open, true);
  assert.equal(third.open, true);
  assert.deepEqual(Object.keys(third.pages), ['/', '/product', '/about']);
  assert.deepEqual(third.openedByRoutes, ['/product']);
});

test('a malformed open page without evidence cannot open the site gate', () => {
  const site = mergeThreeDFeatureGate(undefined, { route: '/bad', open: true, evidence: [] });

  assert.equal(site.open, false);
  assert.equal(site.pages['/bad'].status, 'closed');
});

test('resetting the 3D gate preserves every other feature gate', () => {
  const reset = resetThreeDFeatureGateState({ video: { open: true }, threeD: { open: true } });

  assert.deepEqual(reset, { video: { open: true }, threeD: null });
});

test('attaching a page 3D gate preserves every other page feature gate', () => {
  const pageGate = detectThreeDFeatureGate({ route: '/product', resourceUrls: ['https://example.com/sofa.glb'] });
  const record = attachThreeDFeatureGateToSourceRecord({
    pipelineVersion: 'v1',
    featureGates: { video: { open: true } },
  }, pageGate);

  assert.equal(record.pipelineVersion, 'v1');
  assert.deepEqual(record.featureGates.video, { open: true });
  assert.equal(record.featureGates.threeD, pageGate);
});

test('captured replay and metadata are inspected without recapturing the page', async (context) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-3d-gate-'));
  context.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.mkdir(path.join(project, 'src/replay'), { recursive: true });
  await fs.mkdir(path.join(project, 'artifacts/full-site-audit/golden'), { recursive: true });
  await fs.writeFile(
    path.join(project, 'src/replay/page-maralunga.html'),
    '<section class="product-configurator-aem"><canvas id="configurator-container--container3D"></canvas></section>',
  );
  await fs.writeFile(
    path.join(project, 'artifacts/full-site-audit/golden/maralunga-desktop.json'),
    JSON.stringify({ requests: [{ url: 'https://assets.example.com/models/2443/model.glb' }] }),
  );

  const gate = await inspectCapturedThreeDFeatureGate({
    project,
    route: '/ww/en/products/maralunga.html',
    files: [
      'src/replay/page-maralunga.html',
      'artifacts/full-site-audit/golden/maralunga-desktop.json',
      'artifacts/full-site-audit/golden/maralunga-desktop.png',
    ],
  });

  assert.equal(gate.open, true);
  assert.deepEqual(gate.evidence.map((entry) => entry.kind), ['model-asset', 'configurator-dom']);
});

test('captured JSON exposes model3D evidence nested inside a response body string', async (context) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-3d-json-gate-'));
  context.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.mkdir(path.join(project, 'evidence'), { recursive: true });
  await fs.writeFile(
    path.join(project, 'evidence/network.json'),
    JSON.stringify({ responses: [{ body: JSON.stringify({ model3D: [{ ID: '2443', url: '2443/model.glb' }] }) }] }),
  );

  const gate = await inspectCapturedThreeDFeatureGate({
    project,
    route: '/product',
    files: ['evidence/network.json'],
  });

  assert.equal(gate.open, true);
  assert.ok(gate.evidence.some((entry) => entry.kind === 'model3d-data'));
});

test('the activation callback runs only while the 3D gate is open', async () => {
  let calls = 0;
  const activate = async () => { calls += 1; return 'started'; };
  const closed = detectThreeDFeatureGate({ html: '<canvas id="chart"></canvas>' });
  const open = detectThreeDFeatureGate({ resourceUrls: ['https://example.com/sofa.glb'] });

  assert.deepEqual(await runThreeDFeatureGate(closed, activate), { activated: false, result: null });
  assert.deepEqual(await runThreeDFeatureGate(open, activate), { activated: true, result: 'started' });
  assert.equal(calls, 1);
});
