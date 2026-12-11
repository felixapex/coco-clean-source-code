import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import * as gate from '../scripts/lib/capture-geometry-gate.mjs';
import { evaluateExistingStagePromotion } from '../scripts/lib/existing-stage-promotion.mjs';

test('formal HTML containing a capture geometry marker is rejected', () => {
  assert.equal(typeof gate.auditPublishedCaptureGeometryHtml, 'function');
  const report = gate.auditPublishedCaptureGeometryHtml(
    '<main data-matbox-frozen-main-region="true" style="min-height:885px!important"></main>',
    { file: 'replay/route-home.html' },
  );

  assert.equal(report.pass, false);
  assert.equal(report.failureCount, 1);
  assert.equal(report.failures[0].file, 'replay/route-home.html');
  assert.equal(report.failures[0].marker, 'data-matbox-frozen-main-region');
});

test('formal HTML containing the legacy unmarked Shopify fixed height is rejected', () => {
  const report = gate.auditPublishedCaptureGeometryHtml(
    '<section class="shopify-section hero" style="min-height:885px!important"></section>',
    { file: 'replay/legacy.html' },
  );

  assert.equal(report.pass, false);
  assert.equal(report.failures[0].marker, 'legacy-shopify-section-fixed-min-height');
});

test('legacy Shopify fixed height is rejected regardless of attribute order', () => {
  const report = gate.auditPublishedCaptureGeometryHtml(
    '<section style="min-height:885px!important" class="hero shopify-section"></section>',
    { file: 'replay/legacy-reordered.html' },
  );

  assert.equal(report.pass, false);
  assert.equal(report.failures[0].marker, 'legacy-shopify-section-fixed-min-height');
});

test('formal output directory audit checks every HTML file', async (t) => {
  assert.equal(typeof gate.auditPublishedCaptureGeometryDirectory, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-capture-geometry-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'replay'), { recursive: true });
  await fs.writeFile(path.join(root, 'index.html'), '<main>Clean</main>');
  await fs.writeFile(path.join(root, 'replay', 'route-clean.html'), '<main>Clean</main>');
  await fs.writeFile(path.join(root, 'replay', 'route-bad.html'), '<div data-matbox-frozen-layout-box="true"></div>');

  const report = await gate.auditPublishedCaptureGeometryDirectory(root);

  assert.equal(report.pass, false);
  assert.equal(report.htmlFileCount, 3);
  assert.equal(report.failureCount, 1);
  assert.match(report.failures[0].file, /route-bad\.html$/);
});

test('existing stage promotion rejects missing or failed capture geometry evidence', () => {
  const baseEvidence = {
    stageStatus: {
      failedGates: [],
      routeLinkAudit: { pass: true },
      stylesheetRecovery: { pass: true },
      captureGeometry: { pass: true, failureCount: 0, root: path.resolve('stage') },
    },
    checkpointIntegrity: { pass: true, failureCount: 0, stageDir: 'stage', replayFileCount: 1 },
    editableContractAudit: { pass: true },
    routeLinkAudit: { pass: true },
    imageRecoveryBlockers: { pass: true, blockedUniqueSourceCount: 0, blockedRouteCount: 0 },
    validationIssues: { pass: true, summary: { blocking: 0 } },
    componentRegistry: { components: [{}] },
    pageCompositions: [{}],
  };

  const missing = evaluateExistingStagePromotion({ stageDir: 'stage', evidence: baseEvidence });
  assert.equal(missing.pass, false);
  assert.ok(missing.failures.some((failure) => failure.gate === 'capture-geometry'));

  const failed = evaluateExistingStagePromotion({
    stageDir: 'stage',
    evidence: { ...baseEvidence, captureGeometry: { pass: false, failures: [{ marker: 'data-matbox-frozen-layout-box' }] } },
  });
  assert.equal(failed.pass, false);

  const passed = evaluateExistingStagePromotion({
    stageDir: 'stage',
    evidence: { ...baseEvidence, captureGeometry: { pass: true, failureCount: 0, root: path.resolve('stage'), failures: [] } },
  });
  assert.equal(passed.pass, true);

  const wrongRoot = evaluateExistingStagePromotion({
    stageDir: 'stage',
    evidence: { ...baseEvidence, captureGeometry: { pass: true, failureCount: 0, root: path.resolve('other-stage'), failures: [] } },
  });
  assert.equal(wrongRoot.pass, false);
  assert.ok(wrongRoot.failures.some((failure) => failure.gate === 'capture-geometry'));
});
