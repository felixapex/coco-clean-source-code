import fs from 'node:fs/promises';
import path from 'node:path';

const MODEL_ASSET_PATTERN = /(?:https?:\/\/[^\s"'<>]+|[A-Za-z0-9_./-]+)(?:\.|%2e)(?:glb|gltf)(?:[?#][^\s"'<>]*)?/giu;
export const THREE_D_GATE_EVIDENCE_VERSION = 'three-d-feature-gate-v2';

function text(value) {
  return typeof value === 'string' ? value : '';
}

function stringList(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function collectJsonStrings(value, target, budget, depth = 0) {
  if (budget.remaining <= 0 || depth > 32 || value == null) return;
  if (typeof value === 'string') {
    target.push(value);
    budget.remaining -= 1;
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectJsonStrings(item, target, budget, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectJsonStrings(item, target, budget, depth + 1);
  }
}

function addEvidence(target, seen, kind, value) {
  const normalized = text(value).trim();
  if (!normalized) return;
  const key = `${kind}\u0000${normalized}`;
  if (seen.has(key)) return;
  seen.add(key);
  target.push(Object.freeze({ kind, value: normalized }));
}

function frozenGate({ route, evidence }) {
  const open = evidence.length > 0;
  return Object.freeze({
    feature: 'three-d-configurator',
    evidenceVersion: THREE_D_GATE_EVIDENCE_VERSION,
    route,
    open,
    status: open ? 'open' : 'closed',
    evidence: Object.freeze(evidence),
  });
}

function detectConfiguratorDom(html) {
  const maximumInspectableTagLength = 65_536;
  let cursor = 0;
  let hasConfiguratorElement = false;
  let hasThreeDContainerElement = false;
  while (cursor < html.length && (!hasConfiguratorElement || !hasThreeDContainerElement)) {
    const opening = html.indexOf('<', cursor);
    if (opening < 0) break;
    const closing = html.indexOf('>', opening + 1);
    if (closing < 0) break;
    const tag = html.slice(opening, Math.min(closing + 1, opening + maximumInspectableTagLength));
    if (!hasConfiguratorElement) {
      hasConfiguratorElement = /(?:id|class)\s*=\s*["'][^"']*configurator/iu.test(tag);
    }
    if (!hasThreeDContainerElement) {
      hasThreeDContainerElement = /(?:id|class)\s*=\s*["'][^"']*(?:container[-_]?3d|3d[-_]?container)/iu.test(tag);
    }
    cursor = closing + 1;
  }
  return hasConfiguratorElement && hasThreeDContainerElement;
}

export function detectThreeDFeatureGate(input) {
  const safe = input && typeof input === 'object' ? input : {};
  const route = text(safe.route).trim() || null;
  const html = text(safe.html);
  const resourceUrls = stringList(safe.resourceUrls);
  const payloads = stringList(safe.payloads);
  const evidence = [];
  const seen = new Set();

  for (const source of [...resourceUrls, ...payloads]) {
    for (const match of source.matchAll(MODEL_ASSET_PATTERN)) {
      addEvidence(evidence, seen, 'model-asset', match[0]);
    }
  }

  const structuredText = [html, ...payloads].join('\n');
  if (/(["']?model3D["']?)\s*:\s*\[\s*\{/iu.test(structuredText)) {
    addEvidence(evidence, seen, 'model3d-data', 'model3D[]');
  }
  if (/<model-viewer\b/iu.test(html)) {
    addEvidence(evidence, seen, 'model-viewer', '<model-viewer>');
  }
  if (detectConfiguratorDom(html)) {
    addEvidence(evidence, seen, 'configurator-dom', 'configurator+3d-container');
  }

  return frozenGate({ route, evidence });
}

export function mergeThreeDFeatureGate(siteGate, pageGate) {
  const previous = siteGate && typeof siteGate === 'object' ? siteGate : {};
  const page = pageGate && typeof pageGate === 'object'
    ? pageGate
    : detectThreeDFeatureGate(null);
  const route = text(page.route).trim() || '__unknown__';
  const pages = { ...(previous.pages && typeof previous.pages === 'object' ? previous.pages : {}) };
  const pageEvidence = Array.isArray(page.evidence)
    ? page.evidence.filter((item) => item && typeof item === 'object' && text(item.kind).trim() && text(item.value).trim())
    : [];
  const pageOpen = page.open === true && pageEvidence.length > 0;
  pages[route] = {
    open: pageOpen,
    status: pageOpen ? 'open' : 'closed',
    evidence: pageEvidence,
  };

  const openedByRoutes = [...new Set([
    ...stringList(previous.openedByRoutes),
    ...(pageOpen ? [route] : []),
  ])];
  const evidence = [];
  const seen = new Set();
  for (const item of [
    ...(Array.isArray(previous.evidence) ? previous.evidence : []),
    ...pageEvidence,
  ]) {
    if (!item || typeof item !== 'object') continue;
    addEvidence(evidence, seen, item.kind, item.value);
  }
  const open = previous.open === true || pageOpen;

  return Object.freeze({
    feature: 'three-d-configurator',
    open,
    status: open ? 'open' : 'closed',
    openedByRoutes: Object.freeze(openedByRoutes),
    evidence: Object.freeze(evidence),
    pages: Object.freeze(pages),
  });
}

export function resetThreeDFeatureGateState(featureGates) {
  const gates = featureGates && typeof featureGates === 'object' ? featureGates : {};
  return { ...gates, threeD: null };
}

export function attachThreeDFeatureGateToSourceRecord(sourceRecord, pageGate) {
  const record = sourceRecord && typeof sourceRecord === 'object' ? sourceRecord : {};
  const featureGates = record.featureGates && typeof record.featureGates === 'object'
    ? record.featureGates
    : {};
  return { ...record, featureGates: { ...featureGates, threeD: pageGate } };
}

export async function inspectCapturedThreeDFeatureGate({ project, route, files } = {}) {
  if (typeof project !== 'string' || !project.trim()) {
    throw new TypeError('A captured-project directory is required');
  }
  const projectRoot = path.resolve(project);
  const html = [];
  const payloads = [];
  for (const relativeFile of stringList(files)) {
    const extension = path.extname(relativeFile).toLowerCase();
    if (extension !== '.html' && extension !== '.json') continue;
    const absoluteFile = path.resolve(projectRoot, relativeFile);
    const relative = path.relative(projectRoot, absoluteFile);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Captured evidence escapes the project: ${relativeFile}`);
    }
    const content = await fs.readFile(absoluteFile, 'utf8');
    if (extension === '.html') html.push(content);
    else {
      payloads.push(content);
      try {
        collectJsonStrings(JSON.parse(content), payloads, { remaining: 50_000 });
      } catch {
        // Capture metadata may be partial during recovery. Its raw text still remains usable evidence.
      }
    }
  }
  return detectThreeDFeatureGate({
    route,
    html: html.join('\n'),
    payloads,
  });
}

export async function runThreeDFeatureGate(gate, onOpen) {
  if (!gate?.open) return { activated: false, result: null };
  if (typeof onOpen !== 'function') throw new TypeError('An open 3D gate requires an activation callback');
  return { activated: true, result: await onOpen(gate) };
}
