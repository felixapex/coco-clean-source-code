export function captureTimeoutForRetry(baseTimeoutMs, retryAttempt, maximumTimeoutMs = 180_000) {
  const base = Math.max(1, Number(baseTimeoutMs) || 1);
  const attempt = Math.max(0, Number.parseInt(retryAttempt, 10) || 0);
  return Math.min(maximumTimeoutMs, base * (attempt + 1));
}
