import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { REQUIRED_COMPONENT_VERIFICATION_GATES } from '../src/import-foundation/component-package.mjs';
import {
  exportFormalComponentDelivery,
  inspectFormalComponentDelivery,
} from '../scripts/export-formal-component-delivery.mjs';

const passedVerification = Object.fromEntries(
  REQUIRED_COMPONENT_VERIFICATION_GATES.map((gate) => [gate, { pass: true }]),
);

async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function createFixture(workspace, { verification = passedVerification } = {}) {
  const componentLibraryDir = path.join(workspace, 'component-library');
  await fs.mkdir(path.join(componentLibraryDir, 'variants'), { recursive: true });
  await fs.writeFile(
    path.join(componentLibraryDir, 'variants', 'hero.html'),
    '<section data-section-id="hero-source" data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:50vh" style="min-height:885px!important">Hero</section>',
    'utf8',
  );
  await writeJson(path.join(componentLibraryDir, 'component-registry.json'), {
    components: [{
      matboxComponentId: 'candidate-hero',
      sourceSectionId: 'hero-source',
      sourceSectionType: 'hero',
      functionFingerprint: 'fn:hero',
      structureInteractionFingerprint: 'si:hero',
      responsiveFingerprint: 'rsp:hero',
      schemaFingerprint: 'schema:hero',
      schema: { status: 'candidate', name: 'Hero', settings: [], presets: [{ name: 'Hero' }] },
      contract: { assets: [], interactionStates: [], responsiveRules: ['fluid'] },
      variants: [{ variantId: 'hero-default', markupHref: '/component-library/variants/hero.html' }],
    }],
  });
  await writeJson(path.join(componentLibraryDir, 'page-compositions.json'), [
    {
      route: '/ww/en.html',
      instances: [{ order: 0, matboxComponentId: 'candidate-hero', matboxInstanceId: 'hero-desktop' }],
    },
    {
      route: '/ww/en.html?matbox-viewport=mobile',
      instances: [{ order: 0, matboxComponentId: 'candidate-hero', matboxInstanceId: 'hero-mobile' }],
    },
  ]);
  await writeJson(path.join(componentLibraryDir, 'page-identity-registry.json'), {
    version: 1,
    pages: {
      'web:url:https://example.test/ww/en.html': {
        platform: 'web',
        canonicalRoute: '/ww/en.html',
        platformPageId: '8339027131196478',
      },
    },
  });
  await writeJson(path.join(componentLibraryDir, 'asset-manifest.json'), []);
  await writeJson(path.join(workspace, 'verification.json'), {
    unitEvidenceById: { 'candidate-hero': verification },
  });
  await writeJson(path.join(workspace, 'component-ids.json'), {
    componentIdMap: { 'candidate-hero': '0001-hero' },
  });
  return componentLibraryDir;
}

test('export command promotes verified candidates into a formal component delivery', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-export-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = await createFixture(workspace);
  const outputDir = path.join(workspace, 'formal-delivery');

  const result = await exportFormalComponentDelivery({
    componentLibraryDir,
    outputDir,
    verificationFile: path.join(workspace, 'verification.json'),
    componentIdMapFile: path.join(workspace, 'component-ids.json'),
  });

  assert.equal(result.pass, true);
  assert.equal(result.report.formalComponentCount, 1);
  const usage = JSON.parse(await fs.readFile(
    path.join(outputDir, 'formal-components', '0001-hero', 'usage.json'),
    'utf8',
  ));
  assert.equal(usage.logicalPageCount, 1);
  assert.equal(usage.pages[0].pageId, '8339027131196478');
  assert.deepEqual(usage.pages[0].viewports, ['desktop', 'mobile']);
  const implementation = await fs.readFile(
    path.join(outputDir, 'formal-components', '0001-hero', 'implementation.html'),
    'utf8',
  );
  assert.equal(implementation, '<section data-section-id="hero-source" style="min-height:50vh">Hero</section>');
});

test('export command fails closed and writes no formal delivery when a gate is missing', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-export-fail-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const incomplete = { ...passedVerification };
  delete incomplete.mutations;
  const componentLibraryDir = await createFixture(workspace, { verification: incomplete });
  const outputDir = path.join(workspace, 'formal-delivery');

  await assert.rejects(
    exportFormalComponentDelivery({
      componentLibraryDir,
      outputDir,
      verificationFile: path.join(workspace, 'verification.json'),
      componentIdMapFile: path.join(workspace, 'component-ids.json'),
    }),
    /formal component verification failed.*mutations/i,
  );
  await assert.rejects(fs.stat(outputDir), { code: 'ENOENT' });
});

test('readiness inspection reports missing gates without promoting or writing output', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-inspect-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const incomplete = { ...passedVerification };
  delete incomplete.mutations;
  const componentLibraryDir = await createFixture(workspace, { verification: incomplete });
  const outputDir = path.join(workspace, 'formal-delivery');

  const result = await inspectFormalComponentDelivery({
    componentLibraryDir,
    verificationFile: path.join(workspace, 'verification.json'),
    componentIdMapFile: path.join(workspace, 'component-ids.json'),
  });

  assert.equal(result.pass, false);
  assert.equal(result.report.formalComponentCount, 1);
  assert.equal(result.report.acceptedComponentCount, 0);
  assert.deepEqual(result.failures[0].missingGates, ['mutations']);
  assert.equal(result.components[0].usage.pages[0].pageId, '8339027131196478');
  await assert.rejects(fs.stat(outputDir), { code: 'ENOENT' });
});
