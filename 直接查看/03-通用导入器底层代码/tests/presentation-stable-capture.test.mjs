import assert from 'node:assert/strict';
import test from 'node:test';

import {
  captureStablePresentation,
  presentationChildListsDiffer,
} from '../src/import-core/capture/presentation-stable-capture.mjs';

test('semantic-equivalent child replacement is not a visible presentation change', () => {
  const original = {
    value: '<div class="description">Same content</div>',
    isEqualNode(other) { return this.value === other?.value; },
  };
  const replacement = {
    value: '<div class="description">Same content</div>',
  };

  assert.equal(presentationChildListsDiffer([original], [replacement]), false);
  assert.equal(presentationChildListsDiffer([original], [{ value: '<div>Changed</div>' }]), true);
  assert.equal(presentationChildListsDiffer([original], []), true);
});

test('stable pages are captured once without adding normal-page cost', async () => {
  const calls = [];
  const result = await captureStablePresentation({
    snapshot: async () => calls.push('snapshot'),
    capture: async () => { calls.push('capture'); return 'shot-1'; },
    countChanges: async () => { calls.push('changes'); return 0; },
    settle: async () => calls.push('settle'),
  });

  assert.deepEqual(result, { result: 'shot-1', attempts: 1, recaptures: 0 });
  assert.deepEqual(calls, ['snapshot', 'capture', 'changes']);
});

test('a carousel mutation refreshes the saved state and recaptures only that page', async () => {
  const changes = [2, 0];
  const calls = [];
  let captures = 0;
  const result = await captureStablePresentation({
    snapshot: async () => calls.push('snapshot'),
    capture: async () => { calls.push('capture'); captures += 1; return `shot-${captures}`; },
    countChanges: async () => { calls.push('changes'); return changes.shift(); },
    settle: async () => calls.push('settle'),
  });

  assert.deepEqual(result, { result: 'shot-2', attempts: 2, recaptures: 1 });
  assert.deepEqual(calls, [
    'snapshot', 'capture', 'changes',
    'snapshot', 'settle', 'capture', 'changes',
  ]);
});

test('a page that never stabilizes fails instead of saving mismatched evidence', async () => {
  await assert.rejects(() => captureStablePresentation({
    snapshot: async () => {},
    capture: async () => 'shot',
    countChanges: async () => 1,
    settle: async () => {},
    maxAttempts: 2,
  }), /changed during 2 consecutive screenshot attempts/);
});

test('a page that never stabilizes reports the changing nodes', async () => {
  await assert.rejects(() => captureStablePresentation({
    snapshot: async () => {},
    capture: async () => 'shot',
    countChanges: async () => 1,
    describeChanges: async () => '[{"tag":"div","reason":"class"}]',
    settle: async () => {},
    maxAttempts: 1,
  }), /changing nodes: \[\{"tag":"div","reason":"class"\}\]/);
});

test('can reuse a presentation snapshot already collected by the capture pipeline', async () => {
  let snapshots = 0;
  const result = await captureStablePresentation({
    snapshot: async () => { snapshots += 1; },
    capture: async () => 'shot',
    countChanges: async () => 0,
    initialSnapshotTaken: true,
  });

  assert.equal(snapshots, 0);
  assert.equal(result.result, 'shot');
});
