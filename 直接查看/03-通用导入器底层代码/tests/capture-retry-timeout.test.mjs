import assert from 'node:assert/strict';
import test from 'node:test';

import { captureTimeoutForRetry } from '../scripts/lib/capture-retry-timeout.mjs';

test('capture retries extend timeout without slowing the initial attempt', () => {
  assert.equal(captureTimeoutForRetry(60_000, 0), 60_000);
  assert.equal(captureTimeoutForRetry(60_000, 1), 120_000);
  assert.equal(captureTimeoutForRetry(60_000, 2), 180_000);
  assert.equal(captureTimeoutForRetry(60_000, 3), 180_000);
});
