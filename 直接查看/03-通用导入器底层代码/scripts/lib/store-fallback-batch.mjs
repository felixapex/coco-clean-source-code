import fs from 'node:fs/promises';
import path from 'node:path';

import { extractStoreDetailEvidence } from './store-listing-evidence.mjs';

const STORE_ROUTE = /^\/ww\/en\/store-locator\/[^/?#]+\.html$/;
const LISTING_ROUTE = '/ww/en/store-locator.html';
const PROTECTION_PATTERN = /attention required!\s*\|\s*cloudflare|just a moment|checking your browser|verify (?:that )?you are human|请稍候|正在验证/i;

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return fallback; throw error; }
}

function primaryEmail(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((candidate) => candidate.trim())
    .find((candidate) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) || '';
}

function directionsUrl(addressLines) {
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', addressLines.join(', '));
  return url.href;
}

function appointmentUrl(record) {
  const url = new URL('/ww/en/book-an-appointment.html', 'https://www.cassina.com');
  if (record.pointOfSaleId) url.searchParams.set('store', record.pointOfSaleId);
  const email = primaryEmail(record.email);
  if (record.pointOfSaleId && email) url.searchParams.set('storemail', email);
  return url.href;
}

function fallbackFromRecord(record) {
  return {
    type: 'store-detail',
    title: record.title,
    addressLines: [...record.addressLines],
    email: record.email || '',
    phone: '',
    fax: '',
    directionsUrl: directionsUrl(record.addressLines),
    appointmentUrl: appointmentUrl(record),
    authorization: 'user-approved-own-component-local-page',
    referenceUrl: new URL(record.route, 'https://www.cassina.com').href,
    evidence: record.evidence,
  };
}

function mergeExactOverride(base, override) {
  if (!override || typeof override !== 'object') return base;
  return {
    ...base,
    ...override,
    evidence: {
      sourceListing: base.evidence,
      ...(override.evidence ? { manualEvidence: override.evidence } : {}),
      manualOverride: true,
    },
  };
}

export async function probeProtectedStoreRoutes({
  routes,
  sourceOrigin,
  fetchImpl = fetch,
  concurrency = 8,
  timeoutMs = 30000,
} = {}) {
  const exactRoutes = [...new Set((routes || []).filter((route) => STORE_ROUTE.test(String(route || ''))))];
  const evidence = {};
  const unprotectedByRoute = new Map();
  let cursor = 0;
  const worker = async () => {
    while (cursor < exactRoutes.length) {
      const route = exactRoutes[cursor++];
      const sourceUrl = new URL(route, sourceOrigin).href;
      try {
        const response = await fetchImpl(sourceUrl, {
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();
        const body = /(?:text\/html|application\/xhtml\+xml)/i.test(contentType)
          ? await response.text()
          : '';
        const server = String(response?.headers?.get?.('server') || '');
        const protectedByChallenge = PROTECTION_PATTERN.test(body.slice(0, 50000));
        const protectedByCloudflare = response.status === 403 && /cloudflare/i.test(server);
        if (protectedByChallenge || protectedByCloudflare) {
          evidence[route] = {
            route,
            sourceUrl,
            kind: 'source-protected',
            signature: protectedByChallenge
              ? 'source-protected:verification-challenge'
              : 'source-protected:cloudflare-forbidden',
            status: response.status,
            detectedAt: new Date().toISOString(),
          };
        } else {
          unprotectedByRoute.set(route, { route, status: response.status, contentType });
        }
      } catch (error) {
        unprotectedByRoute.set(route, { route, error: String(error?.message || error) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Number(concurrency) || 1, exactRoutes.length || 1)) }, worker));
  return {
    protectedRoutes: exactRoutes.filter((route) => evidence[route]),
    evidence,
    unprotected: exactRoutes.filter((route) => !evidence[route]).map((route) => unprotectedByRoute.get(route)),
  };
}

export function buildStoreFallbackBatch({
  records,
  remainingRoutes,
  protectedRoutes,
  authorizedRoutes,
  overrides = {},
} = {}) {
  const recordMap = new Map();
  for (const record of records || []) {
    if (!STORE_ROUTE.test(String(record?.route || ''))) continue;
    if (recordMap.has(record.route)) throw new Error(`Duplicate store evidence route: ${record.route}`);
    recordMap.set(record.route, record);
  }
  const eligibleRoutes = authorizedRoutes ?? protectedRoutes ?? [];
  const protectedSet = new Set(eligibleRoutes.filter((route) => STORE_ROUTE.test(String(route || ''))));
  const routes = {};
  const completeness = {};
  const skipped = [];
  for (const route of remainingRoutes || []) {
    if (!STORE_ROUTE.test(String(route || ''))) continue;
    const record = recordMap.get(route);
    if (!record) {
      skipped.push({ route, reason: 'missing-listing-evidence' });
      continue;
    }
    if (!protectedSet.has(route)) {
      skipped.push({ route, reason: authorizedRoutes ? 'not-user-authorized' : 'not-source-protected' });
      continue;
    }
    const fallback = mergeExactOverride(fallbackFromRecord(record), overrides?.[route]);
    routes[route] = fallback;
    completeness[route] = {
      missingFields: [
        ['phone', fallback.phone],
        ['email', fallback.email],
        ['fax', fallback.fax],
        ['pointOfSaleId', record.pointOfSaleId],
      ].filter(([, value]) => !String(value || '').trim()).map(([field]) => field),
      evidence: fallback.evidence,
    };
  }
  return {
    version: 1,
    evidenceRole: 'authored-source-protected-fallback',
    routes,
    completeness,
    skipped,
  };
}

export async function prepareStoreFallbackBatchFromProject({
  project,
  remainingRoutes,
  protectedRoutes,
  authorizedRoutes,
  overrides,
} = {}) {
  const replayRoot = path.join(project, 'src', 'replay');
  const routeManifest = await readJson(path.join(replayRoot, 'routes.json'), {});
  const listingFilename = routeManifest?.[LISTING_ROUTE];
  if (!listingFilename || path.basename(listingFilename) !== listingFilename) {
    throw new Error(`Frozen store listing replay is missing for ${LISTING_ROUTE}`);
  }
  const listingRelative = path.posix.join('src/replay', listingFilename);
  const html = await fs.readFile(path.join(replayRoot, listingFilename), 'utf8');
  const extracted = extractStoreDetailEvidence({ html, sourceReplayFile: listingRelative });
  if (extracted.issues.length) {
    throw new Error(`Frozen store listing evidence is invalid: ${JSON.stringify(extracted.issues.slice(0, 10))}`);
  }
  let exactOverrides = overrides;
  if (!exactOverrides) {
    const config = await readJson(path.join(project, 'source-protected-fallbacks.json'), { version: 1, routes: {} });
    exactOverrides = config?.version === 1 ? config.routes || {} : {};
  }
  return buildStoreFallbackBatch({
    records: extracted.records,
    remainingRoutes,
    protectedRoutes,
    authorizedRoutes,
    overrides: exactOverrides,
  });
}
