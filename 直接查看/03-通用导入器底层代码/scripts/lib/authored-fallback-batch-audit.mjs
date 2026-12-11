function exactRoutes(routes) {
  const unique = [...new Set((routes || []).map(String))];
  if (!unique.length || unique.some((route) => !route.startsWith('/') || /[*?#]/.test(route))) {
    throw new Error('Authored fallback batch requires exact routes');
  }
  return unique;
}

export function buildAuthoredFallbackBatchArgs(routes) {
  return ['--project-cwd', ...exactRoutes(routes).map((route) => `--route=${route}`)];
}

export function chunkAuthoredFallbackAuditItems(items, batchSize = 24) {
  const size = Number(batchSize);
  if (!Number.isInteger(size) || size < 1) throw new Error('Invalid authored fallback audit batch size');
  const batches = [];
  for (let index = 0; index < (items || []).length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

export function validateAuthoredFallbackBatchReport({ report, routes, viewports } = {}) {
  const expectedRoutes = exactRoutes(routes);
  const expectedViewports = [...new Set((viewports || []).map(String))];
  if (!expectedViewports.length) throw new Error('Authored fallback batch requires viewports');
  const expected = new Set(expectedRoutes.flatMap((route) => expectedViewports.map((viewport) => `${route}\n${viewport}`)));
  const observed = new Map();
  for (const cell of report?.results || []) {
    const key = `${cell?.route}\n${cell?.viewport}`;
    if (!expected.has(key)) throw new Error(`Unexpected authored fallback audit cell: ${key}`);
    if (observed.has(key)) throw new Error(`Duplicate authored fallback audit cell: ${key}`);
    if (cell.validationMode !== 'authored-source-protected-fallback' || cell.pass !== true) {
      throw new Error(`Invalid authored fallback audit cell: ${key}`);
    }
    observed.set(key, cell);
  }
  for (const key of expected) {
    if (!observed.has(key)) throw new Error(`Missing authored fallback audit cell: ${key}`);
  }
  if (report?.errors?.length || report?.pass !== true) throw new Error('Authored fallback batch report failed');
  const byRoute = Object.fromEntries(expectedRoutes.map((route) => [
    route,
    expectedViewports.map((viewport) => observed.get(`${route}\n${viewport}`)),
  ]));
  return { pass: true, expectedCells: expected.size, byRoute };
}
