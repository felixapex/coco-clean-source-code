import { createHash } from 'node:crypto';

import { REQUIRED_COMPONENT_VERIFICATION_GATES } from './component-package.mjs';
import { createEditableSchemaFingerprint } from './component-fingerprints.mjs';

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

function gatePassed(value) {
  return value === true || value?.pass === true;
}

function missingVerificationGates(verification) {
  return REQUIRED_COMPONENT_VERIFICATION_GATES.filter((gate) => !gatePassed(verification?.[gate]));
}

function normalizedCandidateFingerprints(candidate) {
  const schema = candidate?.schema || {};
  const responsiveContract = {
    responsiveRules: candidate?.contract?.responsiveRules || [],
    responsiveLayout: candidate?.contract?.responsiveLayout || [],
  };
  const interactionContract = {
    structure: candidate?.structuralFingerprint || null,
    interactionStates: candidate?.contract?.interactionStates || [],
  };
  return {
    functionFingerprint: candidate?.functionFingerprint
      || `fn:${digest(String(candidate?.sourceSectionType || '').trim().toLowerCase())}`,
    structureInteractionFingerprint: candidate?.structureInteractionFingerprint
      || `si:${candidate?.structuralFingerprint || digest(interactionContract)}`,
    responsiveFingerprint: candidate?.responsiveFingerprint || `rsp:${digest(responsiveContract)}`,
    schemaFingerprint: candidate?.schemaFingerprint || createEditableSchemaFingerprint(schema),
  };
}

function duplicateKey(candidate) {
  const fingerprints = normalizedCandidateFingerprints(candidate);
  return [
    fingerprints.functionFingerprint,
    fingerprints.structureInteractionFingerprint,
    fingerprints.responsiveFingerprint,
    fingerprints.schemaFingerprint,
  ].join('\u0000');
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((left, right) => String(left).localeCompare(String(right)));
}

function withoutSourceGeometry(instance = {}) {
  const { sourceGeometry: _sourceGeometry, ...portableInstance } = instance;
  return portableInstance;
}

function normalizeRouteInput(route) {
  const input = String(route || '/');
  const parsed = new URL(input, 'https://matbox.invalid/');
  return { input, parsed };
}

export function canonicalComponentPageRoute(route) {
  const { parsed } = normalizeRouteInput(route);
  const viewport = parsed.searchParams.get('matbox-viewport') === 'mobile' ? 'mobile' : 'desktop';
  parsed.searchParams.delete('matbox-viewport');
  parsed.searchParams.sort();
  const search = parsed.searchParams.toString();
  return {
    route: `${parsed.pathname}${search ? `?${search}` : ''}`,
    viewport,
  };
}

function responsiveSiblingCompatible(left, right) {
  const leftFingerprints = normalizedCandidateFingerprints(left);
  const rightFingerprints = normalizedCandidateFingerprints(right);
  return String(left?.sourceSectionType || '') === String(right?.sourceSectionType || '')
    && leftFingerprints.functionFingerprint === rightFingerprints.functionFingerprint
    && leftFingerprints.schemaFingerprint === rightFingerprints.schemaFingerprint;
}

function groupCandidates(candidates, compositions) {
  const candidatesById = new Map();
  const parent = new Map();
  const find = (id) => {
    const current = parent.get(id);
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  };
  const union = (left, right) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  const byDuplicateKey = new Map();
  for (const candidate of candidates) {
    const candidateId = String(candidate?.matboxComponentId || '');
    if (!candidateId) throw new TypeError('candidate matboxComponentId is required');
    candidatesById.set(candidateId, candidate);
    parent.set(candidateId, candidateId);
    const key = duplicateKey(candidate);
    if (byDuplicateKey.has(key)) union(byDuplicateKey.get(key), candidateId);
    else byDuplicateKey.set(key, candidateId);
  }

  const responsiveSlots = new Map();
  for (const composition of compositions || []) {
    const page = canonicalComponentPageRoute(composition?.route);
    for (const instance of composition?.instances || []) {
      const candidateId = String(instance?.matboxComponentId || '');
      const sourceSectionId = String(instance?.sourceSectionId || '');
      if (!candidatesById.has(candidateId) || !sourceSectionId) continue;
      const key = `${page.route}\u0000${sourceSectionId}\u0000${Number(instance.order ?? 0)}`;
      if (!responsiveSlots.has(key)) responsiveSlots.set(key, []);
      responsiveSlots.get(key).push({ candidateId, viewport: page.viewport });
    }
  }
  for (const slot of responsiveSlots.values()) {
    for (let leftIndex = 0; leftIndex < slot.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < slot.length; rightIndex += 1) {
        const left = slot[leftIndex];
        const right = slot[rightIndex];
        if (left.viewport === right.viewport || left.candidateId === right.candidateId) continue;
        if (responsiveSiblingCompatible(
          candidatesById.get(left.candidateId),
          candidatesById.get(right.candidateId),
        )) union(left.candidateId, right.candidateId);
      }
    }
  }

  const groups = new Map();
  for (const candidate of candidates) {
    const root = find(candidate.matboxComponentId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(candidate);
  }
  return [...groups.values()];
}

function mappedComponentId(group, componentIdMap) {
  const mapped = uniqueSorted(group
    .map((candidate) => componentIdMap?.[candidate.matboxComponentId])
    .filter(Boolean)
    .map(String));
  if (mapped.length > 1) {
    throw new Error(`Conflicting component IDs for duplicate candidates: ${mapped.join(', ')}`);
  }
  return mapped[0] || String(group[0].matboxComponentId);
}

function aggregateVerification(group, verificationById, failures) {
  let pass = true;
  const verification = Object.fromEntries(REQUIRED_COMPONENT_VERIFICATION_GATES.map((gate) => [gate, { pass: true }]));
  for (const candidate of group) {
    const candidateId = candidate.matboxComponentId;
    const current = verificationById?.[candidateId];
    const missingGates = missingVerificationGates(current);
    if (missingGates.length > 0) {
      pass = false;
      failures.push({ type: 'component-not-verified', candidateId, missingGates });
    }
  }
  if (!pass) {
    for (const gate of REQUIRED_COMPONENT_VERIFICATION_GATES) {
      verification[gate] = {
        pass: group.every((candidate) => gatePassed(verificationById?.[candidate.matboxComponentId]?.[gate])),
      };
    }
  }
  return { pass, verification };
}

function buildUsage(formalId, compositions, aliases, pageIdentityByRoute) {
  const pages = new Map();
  let totalInstanceCount = 0;
  for (const composition of compositions) {
    const page = canonicalComponentPageRoute(composition?.route);
    for (const instance of composition?.instances || []) {
      if (aliases.get(instance.matboxComponentId) !== formalId) continue;
      totalInstanceCount += 1;
      if (!pages.has(page.route)) {
        pages.set(page.route, {
          pageId: pageIdentityByRoute?.[page.route] ?? null,
          route: page.route,
          instanceCount: 0,
          positions: new Set(),
          viewports: new Set(),
        });
      }
      const record = pages.get(page.route);
      record.instanceCount += 1;
      record.positions.add(Number(instance.order ?? 0));
      record.viewports.add(page.viewport);
    }
  }
  const pageRecords = [...pages.values()]
    .map((page) => ({
      pageId: page.pageId,
      route: page.route,
      instanceCount: page.instanceCount,
      positions: [...page.positions].sort((left, right) => left - right),
      viewports: [...page.viewports].sort((left, right) => left.localeCompare(right)),
    }))
    .sort((left, right) => left.route.localeCompare(right.route));
  return {
    componentId: formalId,
    logicalPageCount: pageRecords.length,
    totalInstanceCount,
    pages: pageRecords,
  };
}

export function buildFormalComponentDelivery({
  registry = {},
  compositions = [],
  componentIdMap = {},
  pageIdentityByRoute = {},
  verificationById = {},
} = {}) {
  const candidates = Array.isArray(registry?.components) ? registry.components : [];
  const groups = groupCandidates(candidates, compositions);
  const aliases = new Map();
  const assignedIds = new Map();
  const groupRecords = [];

  for (const group of groups) {
    const componentId = mappedComponentId(group, componentIdMap);
    const existingKey = assignedIds.get(componentId);
    const currentKey = duplicateKey(group[0]);
    if (existingKey && existingKey !== currentKey) {
      throw new Error(`Component ID collision: ${componentId}`);
    }
    assignedIds.set(componentId, currentKey);
    for (const candidate of group) aliases.set(candidate.matboxComponentId, componentId);
    groupRecords.push({ group, componentId });
  }

  const failures = [];
  const components = groupRecords.map(({ group, componentId }) => {
    const primary = group[0];
    const {
      sourceGeometry: _sourceGeometry,
      sourceMappings: _sourceMappings,
      ...portablePrimary
    } = primary;
    const sourceCandidateIds = group.map((candidate) => candidate.matboxComponentId);
    const verificationResult = aggregateVerification(group, verificationById, failures);
    const variants = [];
    const seenVariants = new Set();
    for (const candidate of group) {
      for (const variant of candidate.variants || []) {
        const key = `${variant.variantId || ''}\u0000${variant.markupHref || ''}`;
        if (seenVariants.has(key)) continue;
        seenVariants.add(key);
        variants.push({ ...variant, sourceCandidateId: candidate.matboxComponentId });
      }
    }
    return {
      ...portablePrimary,
      matboxComponentId: componentId,
      componentId,
      sourceCandidateIds,
      status: verificationResult.pass ? 'accepted' : 'candidate',
      schema: { ...(primary.schema || {}), status: verificationResult.pass ? 'accepted' : 'candidate' },
      variants,
      verification: verificationResult.verification,
      usage: null,
    };
  });

  for (const component of components) {
    component.usage = buildUsage(component.componentId, compositions, aliases, pageIdentityByRoute);
  }

  const promotedCompositions = compositions.map((composition) => {
    const page = canonicalComponentPageRoute(composition.route);
    return {
      ...composition,
      logicalRoute: page.route,
      viewport: page.viewport,
      instances: (composition.instances || []).map((instance) => ({
        ...withoutSourceGeometry(instance),
        sourceCandidateId: instance.matboxComponentId,
        matboxComponentId: aliases.get(instance.matboxComponentId) || instance.matboxComponentId,
      })),
    };
  });

  return {
    schemaVersion: 1,
    pass: failures.length === 0,
    failures,
    components,
    compositions: promotedCompositions,
    aliases: Object.fromEntries([...aliases.entries()].sort(([left], [right]) => left.localeCompare(right))),
    report: {
      candidateCount: candidates.length,
      formalComponentCount: components.length,
      duplicateCandidateCount: candidates.length - components.length,
      acceptedComponentCount: components.filter((component) => component.status === 'accepted').length,
      logicalPageCount: new Set(promotedCompositions.map((composition) => composition.logicalRoute)).size,
    },
  };
}
