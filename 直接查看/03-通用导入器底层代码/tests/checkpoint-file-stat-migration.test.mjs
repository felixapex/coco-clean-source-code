import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { migrateCheckpointFileStats } from '../scripts/lib/checkpoint-file-stat-migration.mjs';

test('metadata-only migration refreshes verified replay stats without changing stored hashes', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-stat-migration-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const replayDir = path.join(project, 'src', 'replay');
  await fs.mkdir(replayDir, { recursive: true });
  const filename = 'route-protected.html';
  const replayPath = path.join(replayDir, filename);
  await fs.writeFile(replayPath, '<!doctype html><html><body>source</body></html>');
  const expectedTime = new Date('2026-12-03T12:34:56.000Z');
  await fs.utimes(replayPath, expectedTime, expectedTime);
  const current = await fs.stat(replayPath);
  const relative = `src/replay/${filename}`;
  const sourceHash = 'a'.repeat(64);
  const originalState = {
    pages: {
      '/page': {
        files: { [relative]: sourceHash },
        fileStats: { [relative]: { size: current.size, mtimeMs: current.mtimeMs, ctimeMs: 1 } },
      },
    },
    sources: {
      '/page': {
        files: { [relative]: sourceHash },
        fileStats: { [relative]: { size: current.size, mtimeMs: current.mtimeMs, ctimeMs: 1 } },
      },
    },
  };
  const snapshot = {
    count: 1,
    totalBytes: current.size,
    files: [{ name: filename, length: current.size, lastWriteTimeUtc: expectedTime.toISOString() }],
  };

  const result = await migrateCheckpointFileStats({
    project,
    state: originalState,
    snapshot,
    generatedAt: '2026-12-04T00:00:00.000Z',
  });

  assert.equal(result.report.pass, true);
  assert.equal(result.report.verifiedFileCount, 1);
  assert.equal(result.report.updatedRecordCount, 2);
  assert.equal(result.state.pages['/page'].files[relative], sourceHash);
  assert.equal(result.state.sources['/page'].files[relative], sourceHash);
  assert.equal(result.state.pages['/page'].fileStats[relative].ctimeMs, current.ctimeMs);
  assert.equal(result.state.sources['/page'].fileStats[relative].ctimeMs, current.ctimeMs);
  assert.equal(result.state.fileStatMigrations.at(-1).reason, 'known-hardlink-overlay-metadata-only');
});

test('metadata-only migration fails closed when source bytes or modification time differ from snapshot', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-stat-migration-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const replayDir = path.join(project, 'src', 'replay');
  await fs.mkdir(replayDir, { recursive: true });
  const filename = 'route-changed.html';
  const replayPath = path.join(replayDir, filename);
  await fs.writeFile(replayPath, '<!doctype html><html><body>changed</body></html>');
  const current = await fs.stat(replayPath);
  const relative = `src/replay/${filename}`;
  const state = {
    pages: {
      '/page': {
        files: { [relative]: 'b'.repeat(64) },
        fileStats: { [relative]: { size: current.size, mtimeMs: current.mtimeMs, ctimeMs: 1 } },
      },
    },
    sources: {},
  };
  const snapshot = {
    count: 1,
    totalBytes: current.size - 1,
    files: [{
      name: filename,
      length: current.size - 1,
      lastWriteTimeUtc: new Date(current.mtimeMs - 60_000).toISOString(),
    }],
  };

  const result = await migrateCheckpointFileStats({ project, state, snapshot });

  assert.equal(result.report.pass, false);
  assert.equal(result.report.verifiedFileCount, 0);
  assert.equal(result.report.updatedRecordCount, 0);
  assert.equal(result.state.pages['/page'].fileStats[relative].ctimeMs, 1);
  assert.equal(result.state.fileStatMigrations, undefined);
});
