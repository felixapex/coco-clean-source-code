import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAuthoredFallbackBatchArgs,
  chunkAuthoredFallbackAuditItems,
  validateAuthoredFallbackBatchReport,
} from '../scripts/lib/authored-fallback-batch-audit.mjs';

const routes = [
  '/ww/en/store-locator/store-a-000001-1.html',
  '/ww/en/store-locator/store-b-000002-1.html',
];
const viewports = ['desktop-1280x600', 'desktop', 'mobile'];

function passingReport() {
  return {
    pass: true,
    routeCount: 2,
    expectedCells: 6,
    testedCells: 6,
    authoredFallbackCells: 6,
    results: routes.flatMap((route) => viewports.map((viewport) => ({
      route,
      viewport,
      validationMode: 'authored-source-protected-fallback',
      pass: true,
      failures: [],
    }))),
    errors: [],
  };
}

test('builds one persistent-browser audit command for all exact routes and viewports', () => {
  assert.deepEqual(buildAuthoredFallbackBatchArgs([...routes, routes[0]]), [
    '--project-cwd',
    `--route=${routes[0]}`,
    `--route=${routes[1]}`,
  ]);
});

test('splits large audits into bounded resumable route batches', () => {
  const items = Array.from({ length: 53 }, (_, index) => ({ route: `/route-${index}` }));
  const batches = chunkAuthoredFallbackAuditItems(items, 20);
  assert.deepEqual(batches.map((batch) => batch.length), [20, 20, 13]);
  assert.deepEqual(batches.flat(), items);
});

test('accepts a complete all-route all-viewport authored fallback matrix', () => {
  const result = validateAuthoredFallbackBatchReport({ report: passingReport(), routes, viewports });
  assert.equal(result.pass, true);
  assert.equal(result.byRoute[routes[0]].length, 3);
  assert.equal(result.byRoute[routes[1]].length, 3);
});

test('fails closed for a missing, duplicate, failed or non-authored cell', () => {
  const missing = passingReport();
  missing.results.pop();
  missing.testedCells -= 1;
  assert.throws(
    () => validateAuthoredFallbackBatchReport({ report: missing, routes, viewports }),
    /missing authored fallback audit cell/i,
  );

  const duplicate = passingReport();
  duplicate.results.push({ ...duplicate.results[0] });
  assert.throws(
    () => validateAuthoredFallbackBatchReport({ report: duplicate, routes, viewports }),
    /duplicate authored fallback audit cell/i,
  );

  const wrongMode = passingReport();
  wrongMode.results[0].validationMode = 'pixel-parity';
  assert.throws(
    () => validateAuthoredFallbackBatchReport({ report: wrongMode, routes, viewports }),
    /invalid authored fallback audit cell/i,
  );
});
