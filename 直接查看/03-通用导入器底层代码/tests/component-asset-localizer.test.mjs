import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { localizeComponentAsset } from '../scripts/lib/component-asset-localizer.mjs';

test('component asset localizer adds one hashed asset and rewrites only component variants', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-localize-asset-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const componentLibraryDir = path.join(workspace, 'component-library');
  const variantsDir = path.join(componentLibraryDir, 'variants');
  await fs.mkdir(variantsDir, { recursive: true });
  await fs.writeFile(path.join(componentLibraryDir, 'asset-manifest.json'), '[]\n');
  await fs.writeFile(path.join(variantsDir, 'one.html'), '<i style="background:url(&quot;/remote/eye.svg&quot;)"></i>');
  await fs.writeFile(path.join(variantsDir, 'two.html'), '<i style="background:url(/remote/eye.svg)"></i>');
  const evidencePath = path.join(workspace, 'replay.html');
  await fs.writeFile(evidencePath, '/remote/eye.svg');
  const sourceAssetPath = path.join(workspace, 'eye.svg');
  await fs.writeFile(sourceAssetPath, '<svg></svg>');

  const first = await localizeComponentAsset({
    componentLibraryDir,
    sourceAssetPath,
    sourceHref: '/remote/eye.svg',
    extension: '.svg',
    mimeType: 'image/svg+xml',
  });
  const second = await localizeComponentAsset({
    componentLibraryDir,
    sourceAssetPath,
    sourceHref: '/remote/eye.svg',
    extension: '.svg',
    mimeType: 'image/svg+xml',
  });

  assert.deepEqual(first.changedVariants, ['one.html', 'two.html']);
  assert.deepEqual(second.changedVariants, []);
  const manifest = JSON.parse(await fs.readFile(path.join(componentLibraryDir, 'asset-manifest.json'), 'utf8'));
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].href, first.href);
  assert.equal(await fs.readFile(evidencePath, 'utf8'), '/remote/eye.svg');
  assert.match(await fs.readFile(path.join(variantsDir, 'one.html'), 'utf8'), new RegExp(first.href));
  assert.equal((await fs.readdir(path.join(componentLibraryDir, 'assets'))).length, 1);
});
