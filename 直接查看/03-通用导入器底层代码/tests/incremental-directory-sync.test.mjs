import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { syncDirectoryIncrementally } from '../scripts/lib/incremental-directory-sync.mjs';

test('incremental directory sync copies only new or changed files', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-directory-sync-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(path.join(source, 'nested'), { recursive: true });
  await fs.writeFile(path.join(source, 'large.bin'), Buffer.alloc(1024, 7));
  await fs.writeFile(path.join(source, 'nested', 'manifest.json'), '{"version":1}\n');

  const first = await syncDirectoryIncrementally(source, destination);
  assert.deepEqual(first, { copied: 2, skipped: 0, files: 2 });

  const second = await syncDirectoryIncrementally(source, destination);
  assert.deepEqual(second, { copied: 0, skipped: 2, files: 2 });

  await new Promise((resolve) => setTimeout(resolve, 20));
  await fs.writeFile(path.join(source, 'nested', 'manifest.json'), '{"version":2}\n');
  const third = await syncDirectoryIncrementally(source, destination);
  assert.deepEqual(third, { copied: 1, skipped: 1, files: 2 });
  assert.equal(await fs.readFile(path.join(destination, 'nested', 'manifest.json'), 'utf8'), '{"version":2}\n');

  await fs.writeFile(path.join(destination, 'large.bin'), Buffer.alloc(10, 1));
  const fourth = await syncDirectoryIncrementally(source, destination);
  assert.deepEqual(fourth, { copied: 1, skipped: 1, files: 2 });
  assert.equal((await fs.stat(path.join(destination, 'large.bin'))).size, 1024);
});

test('immutable asset sync can materialize same-volume files as hard links', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-directory-link-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, 'asset.bin'), Buffer.alloc(4096, 9));

  await syncDirectoryIncrementally(source, destination, { preferHardLinks: true });

  const sourceStat = await fs.stat(path.join(source, 'asset.bin'));
  const destinationStat = await fs.stat(path.join(destination, 'asset.bin'));
  assert.equal(destinationStat.size, sourceStat.size);
  assert.equal(destinationStat.ino, sourceStat.ino, 'same-volume immutable assets should reuse the same file data');
});
