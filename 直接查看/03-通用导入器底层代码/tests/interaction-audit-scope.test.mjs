import assert from 'node:assert/strict';
import test from 'node:test';

import path from 'node:path';

import {
  resolveInteractionAuditDistRoot,
  resolveInteractionAuditScope,
} from '../scripts/lib/interaction-audit-scope.mjs';

test('default interaction audit validates controls and internal link targets', () => {
  assert.deepEqual(resolveInteractionAuditScope([]), {
    mode: 'full',
    inventoryAnchors: true,
    validateAnchorTargets: true,
    validateInternalTargets: true,
    requireInteractiveRuntime: true,
  });
});

test('controls-only audit clicks controls but delegates link closure to separate evidence', () => {
  assert.deepEqual(resolveInteractionAuditScope(['--controls-only']), {
    mode: 'controls-only',
    inventoryAnchors: true,
    validateAnchorTargets: false,
    validateInternalTargets: false,
    requireInteractiveRuntime: false,
  });
});

test('interaction audit preserves an absolute dist directory', () => {
  const absolute = path.resolve('E:/fixtures/cassina-homepage');
  assert.equal(resolveInteractionAuditDistRoot('C:/workspace/importer', absolute), absolute);
});
