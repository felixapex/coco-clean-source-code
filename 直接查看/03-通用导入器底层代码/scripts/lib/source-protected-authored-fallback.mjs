import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

import { isSourceProtectedFailure } from './capture-coverage.mjs';

export const AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE = 'authored-source-protected-fallback';
export const AUTHORED_FALLBACK_REPLAY_ROOT = 'artifacts/scoped-run/authored-fallback-replay';
const AUTHORED_FALLBACK_SOURCE_ROOT = 'artifacts/scoped-run/authored-fallback-source';

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

function requireHttpUrl(value, field) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`Invalid ${field}`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`Invalid ${field}`);
  return parsed.href;
}

function primaryEmailAddress(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((candidate) => candidate.trim())
    .find((candidate) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) || '';
}

function requireStoreFallback(fallback) {
  if (fallback?.type !== 'store-detail') throw new Error('Unsupported source-protected fallback type');
  for (const field of ['title', 'directionsUrl', 'appointmentUrl']) {
    if (!String(fallback[field] || '').trim()) throw new Error(`Missing fallback field: ${field}`);
  }
  if (!Array.isArray(fallback.addressLines) || fallback.addressLines.length === 0) {
    throw new Error('Missing fallback field: addressLines');
  }
  requireHttpUrl(fallback.directionsUrl, 'directionsUrl');
  requireHttpUrl(fallback.appointmentUrl, 'appointmentUrl');
  return fallback;
}

export function renderSourceProtectedStoreFallback({ route, sourceUrl, fallback }) {
  if (typeof route !== 'string' || !route.startsWith('/')) throw new Error('Invalid fallback route');
  const referenceUrl = requireHttpUrl(sourceUrl, 'sourceUrl');
  const value = requireStoreFallback(fallback);
  const primaryEmail = primaryEmailAddress(value.email);
  const address = value.addressLines.map((line) => `<span>${escapeHtml(line)}</span>`).join('');
  const contactActions = [
    value.phone ? `<a href="tel:${escapeHtml(value.phone.replace(/\s+/g, ''))}">Call ${escapeHtml(value.phone)}</a>` : '',
    primaryEmail ? `<a href="mailto:${escapeHtml(primaryEmail)}">Email</a>` : '',
  ].filter(Boolean).join('');
  const emailDetail = value.email ? `<p class="contact-detail">Email ${escapeHtml(value.email)}</p>` : '';
  const fax = value.fax ? `<p class="contact-detail">Fax ${escapeHtml(value.fax)}</p>` : '';
  const navLinks = [
    ['Home', '/ww/en.html'],
    ['Products', '/ww/en/products.html'],
    ['Collections', '/ww/en/collection.html'],
    ['Designers', '/ww/en/designers.html'],
    ['Catalogues', '/ww/en/catalogues.html'],
    ['Store locator', '/ww/en/store-locator.html'],
  ];
  const navigation = navLinks.map(([label, href]) => `<a href="${href}">${label}</a>`).join('');
  return `<!doctype html>
<html lang="en" data-matbox-evidence-role="${AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <base href="/">
  <meta name="matbox-reference-url" content="${escapeHtml(referenceUrl)}">
  <meta name="matbox-source-route" content="${escapeHtml(route)}">
  <title>${escapeHtml(value.title)} — Store information</title>
  <style>
    :root{color-scheme:light;font-family:Arial,Helvetica,sans-serif;color:#171717;background:#f7f6f2}
    *{box-sizing:border-box}body{margin:0;min-block-size:100vh;background:linear-gradient(135deg,#f7f6f2,#ece9e1)}
    header{display:flex;align-items:center;justify-content:space-between;gap:1.5rem;padding:1.25rem 4%;background:#fff;border-block-end:.0625rem solid #ddd9cf}
    .brand{font-size:clamp(1.25rem,2.5vw,2rem);font-weight:700;letter-spacing:.08em}
    nav{display:flex;flex-wrap:wrap;gap:.65rem 1.25rem}a{color:inherit;text-underline-offset:.25em}
    main{display:grid;place-items:center;padding:clamp(2rem,8vw,7rem) 4%}
    section{inline-size:min(72rem,100%);display:grid;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr));gap:clamp(1.5rem,5vw,5rem);padding:clamp(1.5rem,5vw,4rem);background:#fff;box-shadow:0 1rem 3rem rgb(0 0 0/.08)}
    .eyebrow{text-transform:uppercase;letter-spacing:.12em;color:#68645c}.details{display:grid;gap:1.25rem;align-content:start}
    h1{font-size:clamp(2rem,6vw,5rem);line-height:1;margin:0}.address{display:grid;gap:.35rem;font-size:clamp(1.05rem,2vw,1.4rem)}
    .actions{display:flex;flex-wrap:wrap;gap:.75rem}.actions a{display:inline-flex;padding:.9rem 1.2rem;border:.0625rem solid #171717;text-decoration:none}.actions a.primary{background:#171717;color:#fff}
    .note{margin:0;color:#68645c;line-height:1.6}footer{padding:2rem 4%;text-align:center;color:#68645c}
  </style>
</head>
<body>
  <header data-section-id="site-navigation" data-section-type="navigation"><div class="brand">Store information</div><nav>${navigation}</nav></header>
  <main>
    <section data-section-id="store-detail" data-section-type="store-detail" data-setting="store">
      <div><p class="eyebrow">Authorized local information page</p><h1>${escapeHtml(value.title)}</h1></div>
      <div class="details">
        <div class="address">${address}</div>
        <div class="actions">
          <a class="primary" href="${escapeHtml(value.directionsUrl)}">Directions</a>
          ${contactActions}
          <a href="${escapeHtml(value.appointmentUrl)}">Book an appointment</a>
        </div>
        ${emailDetail}${fax}
        <p class="note">This self-owned component is used because the source route is currently protected from automated capture. Its factual fields and destination links are retained as separately verified evidence.</p>
      </div>
    </section>
  </main>
  <footer><a href="${escapeHtml(referenceUrl)}">Original reference URL</a></footer>
</body>
</html>`;
}

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function networkAccessDeniedEvidence(failure, report) {
  if (!/ERR_NETWORK_ACCESS_DENIED/i.test(String(failure?.error || failure?.message || ''))) return null;
  return {
    route: failure.route,
    kind: 'network-access-denied',
    signature: 'network-access-denied:chromium',
    report,
  };
}

async function currentFallbackEvidence(project, route) {
  const golden = path.join(project, 'artifacts', 'full-site-audit', 'golden');
  for (const name of ['capture-preflight.json', 'capture-summary.json']) {
    const report = await readJson(path.join(golden, name));
    const failures = report?.failures || report?.captureCoverage?.sourceProtected || [];
    const exact = failures.find((failure) => failure?.route === route);
    if (!exact) continue;
    if (isSourceProtectedFailure(exact)) {
      return {
        route,
        kind: 'source-protected',
        signature: 'source-protected:capture-report',
        report: name,
      };
    }
    const denied = networkAccessDeniedEvidence(exact, name);
    if (denied) return denied;
  }
  return null;
}

function exactFrozenListingEvidence(fallback, route, sourceUrl) {
  if (fallback?.authorization !== 'user-approved-own-component-local-page') return null;
  const evidence = fallback?.evidence;
  const sourceReplayFile = String(evidence?.sourceReplayFile || '');
  const recordIndex = Number(evidence?.recordIndex);
  if (!/^src\/replay\/[^/]+\.html$/i.test(sourceReplayFile)
    || !Number.isInteger(recordIndex)
    || recordIndex < 0) return null;
  try {
    const expected = new URL(sourceUrl);
    const reference = new URL(fallback.referenceUrl);
    if (expected.origin !== reference.origin
      || expected.pathname !== reference.pathname
      || expected.search !== reference.search) return null;
  } catch { return null; }
  return {
    route,
    kind: 'user-authorized-exact-listing',
    signature: 'user-authorized-exact-listing:frozen-replay',
    sourceReplayFile,
    recordIndex,
  };
}

async function atomicWrite(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, content, { flag: 'wx' });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export async function prepareSourceProtectedAuthoredFallback({
  project,
  route,
  sourceUrl,
  fallback: explicitFallback = null,
  protectionEvidence = null,
}) {
  const config = explicitFallback ? null : await readJson(path.join(project, 'source-protected-fallbacks.json'));
  const fallback = explicitFallback || (config?.version === 1 ? config.routes?.[route] : null);
  if (!fallback) throw new Error(`No authorized source-protected fallback for ${route}`);
  const explicitKind = protectionEvidence?.kind;
  const hasExplicitEvidence = protectionEvidence?.route === route
    && (
      (explicitKind === 'source-protected' && /^source-protected:/.test(String(protectionEvidence?.signature || '')))
      || (explicitKind === 'network-access-denied' && /^network-access-denied:/.test(String(protectionEvidence?.signature || '')))
    );
  if (protectionEvidence && !hasExplicitEvidence) {
    throw new Error(`No exact source-protection evidence for ${route}`);
  }
  const acceptedEvidence = hasExplicitEvidence
    ? protectionEvidence
    : exactFrozenListingEvidence(fallback, route, sourceUrl)
      || await currentFallbackEvidence(project, route);
  if (!acceptedEvidence) {
    throw new Error(`No current source-protection evidence or exact network-access-denied evidence for ${route}`);
  }
  const html = renderSourceProtectedStoreFallback({ route, sourceUrl, fallback });
  const slug = createHash('sha256').update(route).digest('hex');
  const sourceHtmlFile = `${AUTHORED_FALLBACK_SOURCE_ROOT}/route-${slug}.html`;
  await atomicWrite(path.join(project, sourceHtmlFile), html);
  const requiredText = [fallback.title, ...fallback.addressLines, fallback.phone, fallback.email, fallback.fax].filter(Boolean);
  const primaryEmail = primaryEmailAddress(fallback.email);
  const requiredLinks = [
    fallback.directionsUrl,
    fallback.phone ? `tel:${fallback.phone.replace(/\s+/g, '')}` : '',
    primaryEmail ? `mailto:${primaryEmail}` : '',
    fallback.appointmentUrl,
  ].filter(Boolean);
  return {
    route,
    sourceUrl: requireHttpUrl(sourceUrl, 'sourceUrl'),
    evidenceRole: AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE,
    sourceHtmlFile,
    replayRoot: AUTHORED_FALLBACK_REPLAY_ROOT,
    filename: `route-${slug}.html`,
    validation: {
      mode: 'authored-source-protected-fallback',
      requiredText,
      requiredLinks,
      minimumInteractionCount: 6 + requiredLinks.length,
    },
    completeness: {
      missingFields: ['phone', 'email', 'fax'].filter((field) => !String(fallback[field] || '').trim()),
      evidence: fallback.evidence || null,
    },
    protectionEvidence: acceptedEvidence,
  };
}

export function buildAuthoredFallbackCaptureArgs(prepared) {
  if (prepared?.evidenceRole !== AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE) {
    throw new Error('Invalid authored fallback evidence role');
  }
  return [
    '--project-cwd',
    `--route=${prepared.route}`,
    '--viewport=desktop',
    '--http-seed',
    `--source-url=${prepared.sourceUrl}`,
    `--source-html-file=${prepared.sourceHtmlFile}`,
    `--output-replay-root=${prepared.replayRoot}`,
    `--evidence-role=${prepared.evidenceRole}`,
  ];
}

function capturedLinkValue(link) {
  if (typeof link === 'string') return link;
  return link?.href || link?.url || link?.target || '';
}

function linksMatch(expected, actual) {
  if (actual === expected) return true;
  try {
    const expectedUrl = new URL(expected);
    const actualUrl = new URL(actual, 'http://local.invalid');
    if (!['http:', 'https:'].includes(expectedUrl.protocol)) return false;
    return expectedUrl.pathname + expectedUrl.search + expectedUrl.hash
      === actualUrl.pathname + actualUrl.search + actualUrl.hash;
  } catch { return false; }
}

export function evaluateAuthoredFallbackCapture(descriptor, capture) {
  const failures = [];
  const validation = descriptor?.validation;
  if (validation?.mode !== AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE) failures.push('invalid-validation-mode');
  const html = String(capture?.renderedDocument?.html || '');
  const links = new Set((capture?.links || []).map(capturedLinkValue).filter(Boolean));
  if ((validation?.requiredText || []).some((value) => {
    const literal = String(value);
    return !html.includes(literal) && !html.includes(escapeHtml(literal));
  })) {
    failures.push('required-text-missing');
  }
  if ((validation?.requiredLinks || []).some((value) => ![...links].some((actual) => linksMatch(String(value), actual)))) {
    failures.push('required-link-missing');
  }
  if ((capture?.interactiveElements?.length || 0) < Number(validation?.minimumInteractionCount || 10)) failures.push('interaction-inventory-too-small');
  const readiness = capture?.metadata?.visualReadiness || {};
  if (readiness.fontsReady !== true) failures.push('fonts-not-ready');
  if (Number(readiness.failedStylesheets || 0) > 0 || Number(readiness.uncapturedStylesheets || 0) > 0) {
    failures.push('stylesheet-not-ready');
  }
  if (!Number.isFinite(readiness.horizontalOverflowPx) || readiness.horizontalOverflowPx > 2) {
    failures.push('horizontal-overflow');
  }
  const publishedHtml = String(capture?.publishedHtml ?? html);
  if (/data-matbox-frozen-(?:main-region|layout-box|card-grid-box|carousel-geometry)|(?:width|height|min-height)\s*:\s*\d+(?:\.\d+)?px\s*!important/i.test(publishedHtml)) {
    failures.push('capture-only-geometry');
  }
  return {
    mode: AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE,
    pass: failures.length === 0,
    failures,
    pixelSimilarityClaimed: false,
    interactionCount: capture?.interactiveElements?.length || 0,
    horizontalOverflowPx: readiness.horizontalOverflowPx ?? null,
  };
}
