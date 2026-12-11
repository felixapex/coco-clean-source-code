import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import * as migration from '../scripts/lib/published-capture-geometry-migration.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

test('published geometry migration updates formal HTML and its page checkpoint without touching source evidence', async (t) => {
  assert.equal(typeof migration.migratePublishedCaptureGeometry, 'function');
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-published-migration-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const formalRoot = path.join(workspace, 'candidate');
  const replayDir = path.join(formalRoot, 'replay');
  const checkpointDir = path.join(formalRoot, '.matbox-checkpoints', 'pages');
  const sourceDir = path.join(workspace, 'src', 'replay');
  await fs.mkdir(replayDir, { recursive: true });
  await fs.mkdir(checkpointDir, { recursive: true });
  await fs.mkdir(sourceDir, { recursive: true });
  const filename = 'route-example.html';
  const frozen = '<main data-matbox-frozen-main-region="true" style="min-height:885px!important;color:red">Page</main>';
  await fs.writeFile(path.join(replayDir, filename), frozen);
  await fs.writeFile(path.join(sourceDir, filename), frozen);
  await fs.writeFile(path.join(checkpointDir, `${filename}.json`), `${JSON.stringify({
    version: 1,
    status: 'completed',
    replayFile: filename,
    sourceSha256: sha256(frozen),
    outputSha256: sha256(frozen),
    assets: [],
  }, null, 2)}\n`);
  await fs.writeFile(path.join(formalRoot, 'UNVERIFIED-STAGING.json'), `${JSON.stringify({
    failedGates: ['capture-geometry'],
    routeLinkAudit: { pass: true },
    stylesheetRecovery: { pass: true },
  }, null, 2)}\n`);

  const report = await migration.migratePublishedCaptureGeometry({ root: formalRoot });

  assert.equal(report.pass, true);
  assert.equal(report.changedFileCount, 1);
  const formal = await fs.readFile(path.join(replayDir, filename), 'utf8');
  const source = await fs.readFile(path.join(sourceDir, filename), 'utf8');
  assert.equal(formal, '<main style="color:red">Page</main>');
  assert.equal(source, frozen);
  const checkpoint = JSON.parse(await fs.readFile(path.join(checkpointDir, `${filename}.json`), 'utf8'));
  assert.equal(checkpoint.outputSha256, sha256(formal));
  assert.equal(checkpoint.status, 'completed');
  const stageStatus = JSON.parse(await fs.readFile(path.join(formalRoot, 'UNVERIFIED-STAGING.json'), 'utf8'));
  assert.equal(stageStatus.captureGeometry.pass, true);
  assert.deepEqual(stageStatus.failedGates, []);
  const savedReport = JSON.parse(await fs.readFile(path.join(formalRoot, 'capture-geometry-migration.json'), 'utf8'));
  assert.equal(savedReport.pass, true);
  assert.equal(savedReport.changedFileCount, 1);

  const second = await migration.migratePublishedCaptureGeometry({ root: formalRoot });
  assert.equal(second.pass, true);
  assert.equal(second.changedFileCount, 0);
});

test('published geometry migration refuses an original src/replay evidence directory', async (t) => {
  assert.equal(typeof migration.migratePublishedCaptureGeometry, 'function');
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-source-evidence-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const sourceRoot = path.join(workspace, 'src', 'replay');
  await fs.mkdir(sourceRoot, { recursive: true });
  await fs.writeFile(path.join(sourceRoot, 'route-source.html'), '<main data-matbox-frozen-main-region="true"></main>');

  await assert.rejects(
    migration.migratePublishedCaptureGeometry({ root: sourceRoot }),
    /original capture evidence/i,
  );
  assert.match(await fs.readFile(path.join(sourceRoot, 'route-source.html'), 'utf8'), /data-matbox-frozen-main-region/);
});

test('published geometry migration refuses a project root containing src/replay evidence', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-project-root-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  await fs.mkdir(path.join(workspace, 'src', 'replay'), { recursive: true });
  await fs.mkdir(path.join(workspace, 'artifacts', 'scoped-run', 'candidate'), { recursive: true });
  await fs.writeFile(path.join(workspace, 'src', 'replay', 'route-source.html'), '<main data-matbox-frozen-main-region="true"></main>');

  await assert.rejects(
    migration.migratePublishedCaptureGeometry({ root: workspace }),
    /contains original capture evidence/i,
  );
  assert.match(await fs.readFile(path.join(workspace, 'src', 'replay', 'route-source.html'), 'utf8'), /data-matbox-frozen-main-region/);
});

test('migration repairs a stale checkpoint even when the HTML was already cleaned by an interrupted run', async (t) => {
  const formalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-stale-checkpoint-'));
  t.after(() => fs.rm(formalRoot, { recursive: true, force: true }));
  const replayDir = path.join(formalRoot, 'replay');
  const checkpointDir = path.join(formalRoot, '.matbox-checkpoints', 'pages');
  await fs.mkdir(replayDir, { recursive: true });
  await fs.mkdir(checkpointDir, { recursive: true });
  const filename = 'route-clean.html';
  const html = '<main style="color:red">Clean</main>';
  await fs.writeFile(path.join(replayDir, filename), html);
  await fs.writeFile(path.join(checkpointDir, `${filename}.json`), `${JSON.stringify({
    status: 'completed',
    replayFile: filename,
    outputSha256: 'stale',
  })}\n`);

  const report = await migration.migratePublishedCaptureGeometry({ root: formalRoot });

  assert.equal(report.changedFileCount, 0);
  assert.equal(report.updatedCheckpointCount, 1);
  const checkpoint = JSON.parse(await fs.readFile(path.join(checkpointDir, `${filename}.json`), 'utf8'));
  assert.equal(checkpoint.outputSha256, sha256(html));
});

test('migration preserves an incomplete page checkpoint status', async (t) => {
  const formalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-incomplete-checkpoint-'));
  t.after(() => fs.rm(formalRoot, { recursive: true, force: true }));
  const replayDir = path.join(formalRoot, 'replay');
  const checkpointDir = path.join(formalRoot, '.matbox-checkpoints', 'pages');
  await fs.mkdir(replayDir, { recursive: true });
  await fs.mkdir(checkpointDir, { recursive: true });
  const filename = 'route-incomplete.html';
  await fs.writeFile(path.join(replayDir, filename), '<main data-matbox-frozen-main-region="true" style="min-height:500px!important">Page</main>');
  await fs.writeFile(path.join(checkpointDir, `${filename}.json`), `${JSON.stringify({ status: 'failed', replayFile: filename, outputSha256: 'old' })}\n`);

  await migration.migratePublishedCaptureGeometry({ root: formalRoot });

  const checkpoint = JSON.parse(await fs.readFile(path.join(checkpointDir, `${filename}.json`), 'utf8'));
  assert.equal(checkpoint.status, 'failed');
});
