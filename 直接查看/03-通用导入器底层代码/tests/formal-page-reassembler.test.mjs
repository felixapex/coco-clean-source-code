import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { reassembleAndVerifyFormalPages } from '../scripts/lib/formal-page-reassembler.mjs';

test('formal page reassembler proves byte equivalence to cleaned candidate structure', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-formal-reassembly-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const formalDeliveryDir = path.join(componentLibraryDir, 'formal-delivery');
  const outputDir = path.join(formalDeliveryDir, 'reassembled');
  await fs.mkdir(path.join(componentLibraryDir, 'compositions'), { recursive: true });
  await fs.mkdir(path.join(componentLibraryDir, 'variants'), { recursive: true });
  await fs.mkdir(path.join(formalDeliveryDir, 'formal-components', 'formal-hero', 'variants'), { recursive: true });
  await fs.writeFile(path.join(componentLibraryDir, 'compositions', 'prefix.html'), '<html><body>');
  await fs.writeFile(path.join(componentLibraryDir, 'compositions', 'suffix.html'), '</body></html>');
  await fs.writeFile(
    path.join(componentLibraryDir, 'variants', 'hero.html'),
    '<section data-matbox-frozen-main-region="true" data-matbox-pre-freeze-style="min-height:50vh" style="min-height:885px!important">Hero</section>',
  );
  await fs.writeFile(path.join(componentLibraryDir, 'component-registry.json'), JSON.stringify({ components: [{
    matboxComponentId: 'candidate-hero',
    variants: [{ variantId: 'hero-desktop', markupHref: '/component-library/variants/hero.html' }],
  }] }));
  const composition = {
    route: '/ww/en.html',
    logicalRoute: '/ww/en.html',
    viewport: 'desktop',
    prefixHref: '/component-library/compositions/prefix.html',
    suffixHrefs: ['/component-library/compositions/suffix.html'],
    instances: [{ matboxComponentId: 'candidate-hero', variantId: 'hero-desktop' }],
  };
  await fs.writeFile(path.join(componentLibraryDir, 'page-compositions.json'), JSON.stringify([composition]));
  await fs.writeFile(path.join(formalDeliveryDir, 'formal-component-registry.json'), JSON.stringify({ components: [{
    componentId: 'formal-hero',
    variants: [{ variantId: 'hero-desktop', template: 'variants/hero-desktop.html' }],
  }] }));
  await fs.writeFile(path.join(formalDeliveryDir, 'formal-page-compositions.json'), JSON.stringify([{ ...composition,
    instances: [{ matboxComponentId: 'formal-hero', variantId: 'hero-desktop' }],
  }]));
  await fs.writeFile(
    path.join(formalDeliveryDir, 'formal-components', 'formal-hero', 'variants', 'hero-desktop.html'),
    '<section style="min-height:50vh">Hero</section>',
  );

  const result = await reassembleAndVerifyFormalPages({ componentLibraryDir, formalDeliveryDir, outputDir });

  assert.equal(result.pass, true);
  assert.equal(result.pages[0].byteEquivalent, true);
  assert.equal(
    await fs.readFile(path.join(outputDir, 'desktop.html'), 'utf8'),
    '<html><body><section style="min-height:50vh">Hero</section></body></html>',
  );
});
