export function presentationChildListsDiffer(expectedChildren = [], currentChildren = []) {
  if (expectedChildren.length !== currentChildren.length) return true;
  return currentChildren.some((child, index) => {
    const expected = expectedChildren[index];
    if (child === expected) return false;
    return typeof expected?.isEqualNode !== 'function' || !expected.isEqualNode(child);
  });
}

export async function captureStablePresentation({
  capture,
  snapshot,
  countChanges,
  describeChanges,
  settle = async () => {},
  maxAttempts = 3,
  initialSnapshotTaken = false,
} = {}) {
  if (typeof capture !== 'function' || typeof snapshot !== 'function' || typeof countChanges !== 'function') {
    throw new TypeError('capture, snapshot, and countChanges are required');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new TypeError('maxAttempts must be a positive integer');
  }

  if (!initialSnapshotTaken) await snapshot();
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await capture();
    const changedCount = Number(await countChanges()) || 0;
    if (changedCount === 0) {
      return { result, attempts: attempt, recaptures: attempt - 1 };
    }
    if (attempt === maxAttempts) {
      const details = typeof describeChanges === 'function' ? await describeChanges() : '';
      throw new Error(`Page presentation changed during ${maxAttempts} consecutive screenshot attempts${details ? `; changing nodes: ${details}` : ''}`);
    }
    await snapshot();
    await settle();
  }
  throw new Error('Unreachable presentation capture state');
}
