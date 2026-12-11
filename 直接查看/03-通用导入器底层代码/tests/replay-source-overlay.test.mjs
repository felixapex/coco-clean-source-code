import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  createReplaySourceResolver,
  resolveCaptureReplayRoot,
  resolveProjectReplayRoot,
} from '../scripts/lib/replay-source-overlay.mjs';

test('capture output may leave src replay only for an explicitly labelled authored HTTP seed', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-replay-root-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const authored = 'artifacts/scoped-run/authored-fallback-replay';

  assert.equal(resolveCaptureReplayRoot({ project }), path.join(project, 'src', 'replay'));
  assert.equal(resolveCaptureReplayRoot({
    project,
    requestedRoot: authored,
    httpSeedMode: true,
    evidenceRole: 'authored-source-protected-fallback',
  }), path.join(project, ...authored.split('/')));
  assert.throws(() => resolveCaptureReplayRoot({ project, requestedRoot: authored }), /explicitly labelled authored HTTP seed/i);
  assert.throws(() => resolveCaptureReplayRoot({
    project,
    requestedRoot: '../outside',
    httpSeedMode: true,
    evidenceRole: 'authored-source-protected-fallback',
  }), /inside the project/i);
});

test('formal replay root override fails closed when it escapes the project', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-replay-override-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  assert.throws(() => resolveProjectReplayRoot(project, path.join(project, '..', 'outside')), /inside the project/i);
});

test('source resolver reads only the authorized filename from its separate root without an overlay', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'matbox-replay-resolver-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const sourceRoot = path.join(project, 'src', 'replay');
  const authoredRoot = path.join(project, 'artifacts', 'scoped-run', 'authored-fallback-replay');
  await fs.mkdir(sourceRoot, { recursive: true });
  await fs.mkdir(authoredRoot, { recursive: true });
  await fs.writeFile(path.join(sourceRoot, 'original.html'), 'original');
  await fs.writeFile(path.join(authoredRoot, 'fallback.html'), 'fallback');
  await fs.writeFile(path.join(project, 'artifacts', 'scoped-run', 'source-protected-fallbacks.json'), JSON.stringify({
    version: 1,
    evidenceRole: 'authored-source-protected-fallback',
    routes: {
      '/protected': {
        filename: 'fallback.html',
        replayRoot: 'artifacts/scoped-run/authored-fallback-replay',
        evidenceRole: 'authored-source-protected-fallback',
      },
    },
  }));

  const resolver = await createReplaySourceResolver(project);

  assert.equal(resolver.resolve('original.html'), path.join(sourceRoot, 'original.html'));
  assert.equal(resolver.resolve('fallback.html'), path.join(authoredRoot, 'fallback.html'));
  assert.equal(resolver.authoredFileCount, 1);
  assert.equal(await fs.readFile(resolver.resolve('fallback.html'), 'utf8'), 'fallback');
});
