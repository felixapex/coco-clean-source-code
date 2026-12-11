import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PAGE_PHASE_BUDGETS_MS,
  resolvePagePhaseKind,
  runPagePhaseWithBudget,
} from '../scripts/lib/scoped-page-phase-budget.mjs';

test('page phases have explicit budgets and stable phase classification', () => {
  assert.deepEqual(PAGE_PHASE_BUDGETS_MS, {
    sourceCapture: 180_000,
    pageGeneration: 120_000,
    pageValidation: 180_000,
    checkpointSave: 15_000,
  });
  assert.equal(resolvePagePhaseKind('source-capture'), 'sourceCapture');
  assert.equal(resolvePagePhaseKind('source-protected-fallback-capture'), 'sourceCapture');
  assert.equal(resolvePagePhaseKind('page-build'), 'pageGeneration');
  assert.equal(resolvePagePhaseKind('page-comparison'), 'pageValidation');
  assert.equal(resolvePagePhaseKind('authored-fallback-batch-comparison'), 'pageValidation');
  assert.equal(resolvePagePhaseKind('page-checkpoint-save'), 'checkpointSave');
  assert.equal(resolvePagePhaseKind('site-build'), null);
});

test('successful page phase records route, phase, elapsed time and budget', async () => {
  const records = [];
  const value = await runPagePhaseWithBudget({
    phase: 'page-build',
    route: '/ww/en/products/example.html',
    budgetMs: 100,
    run: async ({ signal }) => {
      assert.equal(signal.aborted, false);
      return 'ok';
    },
    onRecord: (record) => records.push(record),
  });

  assert.equal(value, 'ok');
  assert.equal(records.length, 1);
  assert.equal(records[0].route, '/ww/en/products/example.html');
  assert.equal(records[0].phase, 'page-build');
  assert.equal(records[0].kind, 'pageGeneration');
  assert.equal(records[0].status, 'passed');
  assert.equal(records[0].budgetMs, 100);
  assert.ok(records[0].elapsedMs >= 0);
});

test('timed out page phase aborts the active work and reports exact evidence', async () => {
  const records = [];
  let observedAbort = false;

  await assert.rejects(
    runPagePhaseWithBudget({
      phase: 'source-capture',
      route: '/ww/en/products/slow.html',
      budgetMs: 20,
      run: ({ signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          observedAbort = true;
          reject(signal.reason);
        }, { once: true });
      }),
      onRecord: (record) => records.push(record),
    }),
    (error) => {
      assert.equal(error.code, 'MATBOX_PAGE_PHASE_TIMEOUT');
      assert.equal(error.route, '/ww/en/products/slow.html');
      assert.equal(error.phase, 'source-capture');
      assert.equal(error.kind, 'sourceCapture');
      assert.equal(error.budgetMs, 20);
      return true;
    },
  );

  assert.equal(observedAbort, true);
  assert.equal(records.length, 1);
  assert.equal(records[0].status, 'timed-out');
  assert.equal(records[0].route, '/ww/en/products/slow.html');
  assert.equal(records[0].phase, 'source-capture');
  assert.equal(records[0].budgetMs, 20);
  assert.ok(records[0].elapsedMs >= 15);
});
