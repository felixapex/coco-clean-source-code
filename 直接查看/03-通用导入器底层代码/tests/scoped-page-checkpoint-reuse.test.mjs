import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isReusableScopedPublicationCheckpoint,
  selectReusableScopedPageRoutes,
} from '../scripts/lib/scoped-project-runner.mjs';

test('accepted page checkpoints survive unrelated component implementation changes without filesystem revalidation', () => {
  const routes = ['/accepted', '/missing', '/incomplete'];
  const pages = {
    '/accepted': {
      files: {
        'artifacts/scoped-run/pages/accepted/desktop.json': 'a'.repeat(64),
        'src/replay/route-accepted.html': 'b'.repeat(64),
      },
      fileStats: {
        'artifacts/scoped-run/pages/accepted/desktop.json': { size: 10, mtimeMs: 1, ctimeMs: 1 },
        'src/replay/route-accepted.html': { size: 20, mtimeMs: 2, ctimeMs: 2 },
      },
      styles: [],
    },
    '/incomplete': {
      files: {},
      fileStats: {},
    },
  };

  assert.deepEqual(selectReusableScopedPageRoutes(routes, pages), ['/accepted']);
});

test('completed publication acceptance does not expire when importer implementation code changes', () => {
  const state = {
    status: 'complete',
    version: 'old-implementation-version',
    publication: {
      files: { 'dist/index.html': 'c'.repeat(64) },
      fileStats: { 'dist/index.html': { size: 30, mtimeMs: 3, ctimeMs: 3 } },
    },
  };

  assert.equal(isReusableScopedPublicationCheckpoint(state), true);
  assert.equal(isReusableScopedPublicationCheckpoint({ ...state, status: 'running' }), false);
  assert.equal(isReusableScopedPublicationCheckpoint({ ...state, publication: null }), false);
});
