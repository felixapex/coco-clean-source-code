import {
  isSensitiveAuthenticationUrl,
  resolveAndValidateUrl,
  validateUrlSyntax,
} from './url-policy.mjs';

function normalizeEntry(params, verdict) {
  return {
    requestId: params.requestId,
    url: params.request?.url ?? null,
    method: params.request?.method ?? null,
    resourceType: params.resourceType ?? null,
    ...verdict,
  };
}

export function isAlreadySettledInterceptionError(error) {
  return /Invalid InterceptionId/i.test(String(error?.message ?? error));
}

async function settleInterceptedRequest(client, command, params, stats) {
  try {
    await client.send(command, params);
  } catch (error) {
    if (!isAlreadySettledInterceptionError(error)) throw error;
    stats.interceptionRaces.push({
      command,
      requestId: params.requestId,
      reason: String(error?.message ?? error),
    });
  }
}

export async function installBrowserRequestGuard(client, options = {}) {
  if (!client?.send || !client?.onEvent) throw new Error('CDP client with send() and onEvent() is required');
  const stats = { allowed: [], blocked: [], cleanupErrors: [], interceptionRaces: [] };
  const { resolver, onBlocked, onAllowed } = options;
  const mode = options.mode ?? 'full';
  if (!['full', 'sensitive-auth-only'].includes(mode)) throw new Error(`Unsupported browser request guard mode: ${mode}`);
  const pending = new Set();
  let eventRevision = 0;

  await client.send('Fetch.enable', {
    patterns: [
      { urlPattern: 'http://*', requestStage: 'Request' },
      { urlPattern: 'https://*', requestStage: 'Request' },
      { urlPattern: 'file://*', requestStage: 'Request' },
    ],
  });

  const off = client.onEvent('Fetch.requestPaused', (params) => {
    eventRevision += 1;
    const work = (async () => {
      const requestId = params.requestId;
      const rawUrl = params.request?.url ?? '';
      let policyError = null;
      try {
        validateUrlSyntax(rawUrl);
        if (isSensitiveAuthenticationUrl(rawUrl)) {
          throw new Error(`Sensitive account or authentication URL is not allowed: ${new URL(rawUrl).hostname}`);
        }
        if (mode === 'full') await resolveAndValidateUrl(rawUrl, { resolver });
      } catch (error) {
        policyError = error;
      }

      if (!policyError) {
        const entry = normalizeEntry(params, { decision: 'allow' });
        stats.allowed.push(entry);
        await onAllowed?.(entry);
        await settleInterceptedRequest(client, 'Fetch.continueRequest', { requestId }, stats);
      } else {
        const entry = normalizeEntry(params, {
          decision: 'block',
          reason: String(policyError?.message ?? policyError),
        });
        stats.blocked.push(entry);
        await onBlocked?.(entry);
        await settleInterceptedRequest(client, 'Fetch.failRequest', {
          requestId,
          errorReason: 'BlockedByClient',
        }, stats);
      }
    })();
    pending.add(work);
    work.then(
      () => pending.delete(work),
      () => pending.delete(work),
    );
    return work;
  });

  return {
    stats,
    async drain() {
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline) {
        const observedRevision = eventRevision;
        await Promise.allSettled([...pending]);
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (pending.size === 0 && eventRevision === observedRevision) return;
      }
      await Promise.allSettled([...pending]);
    },
    async close() {
      off?.();
      await Promise.allSettled([...pending]);
      try {
        await client.send('Fetch.disable');
      } catch (error) {
        stats.cleanupErrors.push(String(error?.message ?? error));
      }
    },
  };
}
