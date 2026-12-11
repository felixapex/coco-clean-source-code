import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { REQUIRED_COMPONENT_VERIFICATION_GATES } from '../src/import-foundation/component-package.mjs';
import { buildFormalComponentDelivery } from '../src/import-foundation/formal-component-delivery.mjs';
import {
  auditWebFormalComponentDelivery,
  materializeWebFormalComponentDelivery,
} from '../scripts/lib/web-formal-component-materializer.mjs';

const verification = Object.fromEntries(
  REQUIRED_COMPONENT_VERIFICATION_GATES.map((gate) => [gate, { pass: true }]),
);

function acceptedDelivery(markupHref = '/component-library/variants/hero.html') {
  return buildFormalComponentDelivery({
    registry: {
      components: [{
        matboxComponentId: 'candidate-hero',
        sourceSectionId: 'hero-source',
        sourceSectionType: 'hero',
        functionFingerprint: 'fn:hero',
        structureInteractionFingerprint: 'si:hero',
        responsiveFingerprint: 'rsp:hero',
        schemaFingerprint: 'schema:hero',
        schema: {
          status: 'candidate',
          name: 'Hero',
          settings: [],
          presets: [{ name: 'Hero' }],
        },
        contract: { assets: [], interactionStates: [], responsiveRules: ['fluid'] },
        variants: [{ variantId: 'variant-hero', markupHref }],
      }],
    },
    compositions: [
      {
        route: '/ww/en.html',
        instances: [{
          order: 0,
          matboxComponentId: 'candidate-hero',
          matboxInstanceId: 'instance-desktop',
          variantId: 'variant-hero',
        }],
      },
      {
        route: '/ww/en.html?matbox-viewport=mobile',
        instances: [{
          order: 0,
          matboxComponentId: 'candidate-hero',
          matboxInstanceId: 'instance-mobile',
          variantId: 'variant-hero',
        }],
      },
    ],
    componentIdMap: { 'candidate-hero': '0001-hero' },
    pageIdentityByRoute: { '/ww/en.html': '1234567890123456' },
    verificationById: { 'candidate-hero': verification },
  });
}

test('web materializer writes one accepted replay-free component folder with exact usage', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-web-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  await fs.mkdir(variantsDir, { recursive: true });
  const sourceMarkup = '<section data-section-id="hero" data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:50vh;color:red" style="box-sizing:border-box!important;min-height:885px!important;color:red"><h1>Hero</h1></section>';
  const sourceFile = path.join(variantsDir, 'hero.html');
  await fs.writeFile(sourceFile, sourceMarkup);

  const result = await materializeWebFormalComponentDelivery({
    delivery: acceptedDelivery(),
    componentLibraryDir,
    outputDir,
  });

  assert.equal(result.pass, true);
  assert.equal(result.componentCount, 1);
  const packageDir = path.join(outputDir, 'formal-components', '0001-hero');
  const names = (await fs.readdir(packageDir)).sort();
  assert.deepEqual(names, [
    'assets.json',
    'component.json',
    'implementation.html',
    'interactions.json',
    'manifest.json',
    'presets.json',
    'preview.html',
    'schema.json',
    'styles.css',
    'template.html',
    'usage.json',
    'variants',
    'verification.json',
  ]);
  const implementation = await fs.readFile(path.join(packageDir, 'implementation.html'), 'utf8');
  assert.equal(implementation, '<section data-section-id="hero" style="min-height:50vh;color:red"><h1>Hero</h1></section>');
  assert.doesNotMatch(implementation, /data-matbox-frozen-|885px|replay/i);
  assert.equal(await fs.readFile(sourceFile, 'utf8'), sourceMarkup);
  const usage = JSON.parse(await fs.readFile(path.join(packageDir, 'usage.json'), 'utf8'));
  assert.equal(usage.logicalPageCount, 1);
  assert.equal(usage.totalInstanceCount, 2);
  assert.deepEqual(usage.pages[0].viewports, ['desktop', 'mobile']);
  const manifest = JSON.parse(await fs.readFile(path.join(packageDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'accepted');
  const variantImplementation = await fs.readFile(path.join(packageDir, 'variants', 'variant-hero.html'), 'utf8');
  assert.equal(variantImplementation, implementation);
  const audit = await auditWebFormalComponentDelivery(outputDir);
  assert.equal(audit.pass, true);
  assert.deepEqual(audit.failures, []);
});

test('web materializer preserves every cleaned responsive variant in one component folder', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-responsive-variants-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  await fs.mkdir(variantsDir, { recursive: true });
  await fs.writeFile(
    path.join(variantsDir, 'desktop.html'),
    '<section data-section-id="hero" data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:50vh" style="min-height:885px!important">Desktop</section>',
  );
  await fs.writeFile(
    path.join(variantsDir, 'mobile.html'),
    '<section data-section-id="hero" data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:auto" style="min-height:700px!important">Mobile<img src="/mobile.jpg"></section>',
  );
  const base = (id, href, fingerprint) => ({
    matboxComponentId: id,
    sourceSectionId: 'generic-2__hero',
    sourceSectionType: 'hero',
    functionFingerprint: 'fn:hero',
    structureInteractionFingerprint: fingerprint,
    responsiveFingerprint: fingerprint,
    schemaFingerprint: 'schema:hero',
    schema: { status: 'candidate', name: 'Hero', settings: [], presets: [{ name: 'Hero' }] },
    contract: { assets: [], interactionStates: [], responsiveRules: ['fluid'] },
    variants: [{ variantId: `variant-${id}`, markupHref: href }],
  });
  const delivery = buildFormalComponentDelivery({
    registry: {
      components: [
        base('desktop', '/component-library/variants/desktop.html', 'desktop'),
        base('mobile', '/component-library/variants/mobile.html', 'mobile'),
      ],
    },
    compositions: [
      {
        route: '/ww/en.html',
        instances: [{ order: 1, sourceSectionId: 'generic-2__hero', matboxComponentId: 'desktop', variantId: 'variant-desktop' }],
      },
      {
        route: '/ww/en.html?matbox-viewport=mobile',
        instances: [{ order: 1, sourceSectionId: 'generic-2__hero', matboxComponentId: 'mobile', variantId: 'variant-mobile' }],
      },
    ],
    verificationById: { desktop: verification, mobile: verification },
  });

  await materializeWebFormalComponentDelivery({
    delivery,
    componentLibraryDir,
    outputDir,
    assetManifest: [{ href: '/mobile.jpg', sha256: 'mobile-hash', byteLength: 123 }],
  });

  const packageDir = path.join(outputDir, 'formal-components', 'desktop');
  const metadata = JSON.parse(await fs.readFile(path.join(packageDir, 'component.json'), 'utf8'));
  assert.deepEqual(metadata.variants, [
    {
      variantId: 'variant-desktop',
      sourceCandidateId: 'desktop',
      template: 'variants/variant-desktop.html',
      viewports: ['desktop'],
    },
    {
      variantId: 'variant-mobile',
      sourceCandidateId: 'mobile',
      template: 'variants/variant-mobile.html',
      viewports: ['mobile'],
    },
  ]);
  assert.equal(
    await fs.readFile(path.join(packageDir, 'variants', 'variant-desktop.html'), 'utf8'),
    '<section data-section-id="hero" style="min-height:50vh">Desktop</section>',
  );
  assert.equal(
    await fs.readFile(path.join(packageDir, 'variants', 'variant-mobile.html'), 'utf8'),
    '<section data-section-id="hero" style="min-height:auto">Mobile<img src="/mobile.jpg"></section>',
  );
  const assets = JSON.parse(await fs.readFile(path.join(packageDir, 'assets.json'), 'utf8'));
  assert.deepEqual(assets.assets, [{ href: '/mobile.jpg', sha256: 'mobile-hash', byteLength: 123, resolved: true }]);
});

test('web materializer resolves entity-quoted CSS asset URLs against the decoded manifest href', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-entity-asset-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  await fs.mkdir(variantsDir, { recursive: true });
  await fs.writeFile(
    path.join(variantsDir, 'hero.html'),
    '<section data-section-id="hero"><span style="background:url(&quot;/component-library/assets/eye.svg&quot;) no-repeat">Hero</span></section>',
  );

  await materializeWebFormalComponentDelivery({
    delivery: acceptedDelivery(),
    componentLibraryDir,
    outputDir,
    assetManifest: [{ href: '/component-library/assets/eye.svg', sha256: 'eye-hash', byteLength: 321 }],
  });

  const packageDir = path.join(outputDir, 'formal-components', '0001-hero');
  const assets = JSON.parse(await fs.readFile(path.join(packageDir, 'assets.json'), 'utf8'));
  assert.deepEqual(assets.assets, [{
    href: '/component-library/assets/eye.svg',
    sha256: 'eye-hash',
    byteLength: 321,
    resolved: true,
  }]);
});

test('web materializer fails before promotion when a referenced variant file is missing', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-missing-variant-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  await fs.mkdir(componentLibraryDir, { recursive: true });

  await assert.rejects(
    materializeWebFormalComponentDelivery({
      delivery: acceptedDelivery('/component-library/variants/missing.html'),
      componentLibraryDir,
      outputDir,
    }),
    /missing component variant markup/i,
  );
  await assert.rejects(fs.stat(outputDir), { code: 'ENOENT' });
});

test('web materializer replaces the formal delivery atomically without retaining stale component folders', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-replace-formal-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  await fs.mkdir(variantsDir, { recursive: true });
  await fs.writeFile(path.join(variantsDir, 'hero.html'), '<section data-section-id="hero">Hero</section>');
  await materializeWebFormalComponentDelivery({ delivery: acceptedDelivery(), componentLibraryDir, outputDir });
  await fs.mkdir(path.join(outputDir, 'formal-components', 'stale-component'));

  await materializeWebFormalComponentDelivery({ delivery: acceptedDelivery(), componentLibraryDir, outputDir });

  const componentFolders = await fs.readdir(path.join(outputDir, 'formal-components'));
  assert.deepEqual(componentFolders, ['0001-hero']);
});

test('web materializer copies supplemental assets into the atomic delivery and verifies their digest', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-assets-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  const outputDir = path.join(componentLibraryDir, 'formal-delivery');
  const sourceFile = path.join(workspace, 'video.mp4');
  const bytes = Buffer.from('verified-local-video');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await fs.mkdir(variantsDir, { recursive: true });
  await fs.writeFile(path.join(variantsDir, 'hero.html'), '<section data-section-id="hero">Hero</section>');
  await fs.writeFile(sourceFile, bytes);

  const result = await materializeWebFormalComponentDelivery({
    delivery: acceptedDelivery(),
    componentLibraryDir,
    outputDir,
    supplementalAssets: [{
      href: '/formal-media/assets/video.mp4',
      sourceFile,
      byteLength: bytes.length,
      sha256,
    }],
  });

  assert.equal(result.supplementalAssetCount, 1);
  assert.deepEqual(
    await fs.readFile(path.join(outputDir, 'formal-media', 'assets', 'video.mp4')),
    bytes,
  );
  await assert.rejects(
    materializeWebFormalComponentDelivery({
      delivery: acceptedDelivery(),
      componentLibraryDir,
      outputDir,
      supplementalAssets: [{
        href: '/formal-media/assets/video.mp4',
        sourceFile,
        byteLength: bytes.length,
        sha256: 'wrong',
      }],
    }),
    /supplemental asset sha256 mismatch/i,
  );
});
