export const PAGE_PHASE_BUDGETS_MS = Object.freeze({
  sourceCapture: 180_000,
  pageGeneration: 120_000,
  pageValidation: 180_000,
  checkpointSave: 15_000,
});

const PHASE_KIND = Object.freeze({
  'source-capture': 'sourceCapture',
  'source-protected-fallback-capture': 'sourceCapture',
  'page-build': 'pageGeneration',
  'page-comparison': 'pageValidation',
  'authored-fallback-batch-comparison': 'pageValidation',
  'page-checkpoint-save': 'checkpointSave',
});

const BUDGET_ENV = Object.freeze({
  sourceCapture: 'MATBOX_PAGE_SOURCE_CAPTURE_BUDGET_MS',
  pageGeneration: 'MATBOX_PAGE_GENERATION_BUDGET_MS',
  pageValidation: 'MATBOX_PAGE_VALIDATION_BUDGET_MS',
  checkpointSave: 'MATBOX_PAGE_CHECKPOINT_BUDGET_MS',
});

export function resolvePagePhaseKind(phase) {
  return PHASE_KIND[String(phase || '')] || null;
}

export function resolvePagePhaseBudgetMs(phase, env = process.env) {
  const kind = resolvePagePhaseKind(phase);
  if (!kind) return null;
  const configured = Number(env?.[BUDGET_ENV[kind]]);
  return Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : PAGE_PHASE_BUDGETS_MS[kind];
}

export class PagePhaseTimeoutError extends Error {
  constructor({ phase, kind, route, budgetMs }) {
    super(`Page phase timed out: ${route} ${phase} exceeded ${budgetMs}ms`);
    this.name = 'PagePhaseTimeoutError';
    this.code = 'MATBOX_PAGE_PHASE_TIMEOUT';
    this.phase = phase;
    this.kind = kind;
    this.route = route;
    this.budgetMs = budgetMs;
  }
}

export async function runPagePhaseWithBudget({
  phase,
  route,
  budgetMs = resolvePagePhaseBudgetMs(phase),
  run,
  onRecord,
  now = Date.now,
}) {
  const kind = resolvePagePhaseKind(phase);
  if (!kind) throw new Error(`No page phase budget is defined for ${phase}`);
  if (!route) throw new Error(`A route is required for page phase ${phase}`);
  if (!(Number.isFinite(budgetMs) && budgetMs > 0)) {
    throw new Error(`Invalid page phase budget for ${phase}: ${budgetMs}`);
  }

  const controller = new AbortController();
  const startedMs = now();
  const startedAt = new Date(startedMs).toISOString();
  const timeoutError = new PagePhaseTimeoutError({ phase, kind, route, budgetMs });
  const timer = setTimeout(() => controller.abort(timeoutError), budgetMs);

  let status = 'failed';
  try {
    const result = await run({ signal: controller.signal, budgetMs });
    status = 'passed';
    return result;
  } catch (error) {
    if (error === timeoutError || controller.signal.reason === timeoutError) {
      status = 'timed-out';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    const finishedMs = now();
    await onRecord?.({
      route,
      phase,
      kind,
      status,
      startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      elapsedMs: Math.max(0, finishedMs - startedMs),
      budgetMs,
    });
  }
}
