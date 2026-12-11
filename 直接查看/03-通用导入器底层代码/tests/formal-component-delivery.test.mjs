import assert from 'node:assert/strict';
import test from 'node:test';

import { REQUIRED_COMPONENT_VERIFICATION_GATES } from '../src/import-foundation/component-package.mjs';
import {
  buildFormalComponentDelivery,
  canonicalComponentPageRoute,
} from '../src/import-foundation/formal-component-delivery.mjs';

const acceptedVerification = Object.fromEntries(
  REQUIRED_COMPONENT_VERIFICATION_GATES.map((gate) => [gate, { pass: true }]),
);

function candidate(id, {
  functionFingerprint = 'fn:hero',
  structureInteractionFingerprint = 'si:hero',
  responsiveFingerprint = 'rsp:fluid',
  schemaFingerprint = 'schema:hero',
  variantId = `variant:${id}`,
} = {}) {
  return {
    schemaVersion: 1,
    matboxComponentId: id,
    sourceSectionId: `source:${id}`,
    sourceSectionType: 'hero',
    functionFingerprint,
    structureInteractionFingerprint,
    responsiveFingerprint,
    schemaFingerprint,
    schema: {
      status: 'candidate',
      name: 'Hero',
      settings: [],
      presets: [{ name: 'Hero' }],
    },
    contract: { assets: [], interactionStates: [], responsiveRules: ['fluid'] },
    sourceGeometry: { width: 1440, height: 885 },
    sourceMappings: [{ route: '/', sourceGeometry: { width: 1440, height: 885 } }],
    variants: [{
      variantId,
      markupHref: `/component-library/variants/${variantId}.html`,
    }],
  };
}

function instance(componentId, variantId, order) {
  return {
    order,
    sourceSectionId: `source:${componentId}`,
    matboxComponentId: componentId,
    matboxInstanceId: `instance:${componentId}:${order}`,
    variantId,
    sourceGeometry: { width: 1440, height: 885 },
  };
}

test('formal delivery collapses desktop/mobile routes and duplicate candidates into one component usage record', () => {
  const first = candidate('candidate-a', { variantId: 'variant-a' });
  const duplicate = candidate('candidate-b', { variantId: 'variant-b' });
  const distinctResponsive = candidate('candidate-c', {
    responsiveFingerprint: 'rsp:fixed-card',
    variantId: 'variant-c',
  });

  const result = buildFormalComponentDelivery({
    registry: { schemaVersion: 1, components: [first, duplicate, distinctResponsive] },
    compositions: [
      {
        schemaVersion: 1,
        route: '/ww/en.html',
        instances: [
          instance('candidate-a', 'variant-a', 0),
          instance('candidate-c', 'variant-c', 1),
        ],
      },
      {
        schemaVersion: 1,
        route: '/ww/en.html?matbox-viewport=mobile',
        instances: [instance('candidate-b', 'variant-b', 0)],
      },
    ],
    componentIdMap: { 'candidate-a': '0001-hero' },
    pageIdentityByRoute: { '/ww/en.html': '1234567890123456' },
    verificationById: {
      'candidate-a': acceptedVerification,
      'candidate-b': acceptedVerification,
      'candidate-c': acceptedVerification,
    },
  });

  assert.equal(result.pass, true);
  assert.equal(result.components.length, 2);
  const hero = result.components.find((component) => component.componentId === '0001-hero');
  assert.equal(Object.hasOwn(hero, 'sourceGeometry'), false);
  assert.equal(Object.hasOwn(hero, 'sourceMappings'), false);
  assert.deepEqual(hero.sourceCandidateIds, ['candidate-a', 'candidate-b']);
  assert.equal(hero.usage.logicalPageCount, 1);
  assert.equal(hero.usage.totalInstanceCount, 2);
  assert.deepEqual(hero.usage.pages, [{
    pageId: '1234567890123456',
    route: '/ww/en.html',
    instanceCount: 2,
    positions: [0],
    viewports: ['desktop', 'mobile'],
  }]);
  assert.deepEqual(result.compositions.map((composition) => (
    composition.instances.map((entry) => entry.matboxComponentId)
  )), [['0001-hero', 'candidate-c'], ['0001-hero']]);
  assert.equal(Object.hasOwn(result.compositions[0].instances[0], 'sourceGeometry'), false);
});

test('logical page identity removes only Matbox viewport parameters', () => {
  assert.deepEqual(
    canonicalComponentPageRoute('/products/chair?sku=7&matbox-viewport=mobile&color=red'),
    { route: '/products/chair?color=red&sku=7', viewport: 'mobile' },
  );
  assert.deepEqual(
    canonicalComponentPageRoute('/products/chair?sku=7'),
    { route: '/products/chair?sku=7', viewport: 'desktop' },
  );
});

test('desktop and mobile candidates in the same logical slot become responsive variants of one component', () => {
  const desktop = candidate('desktop-hero', {
    structureInteractionFingerprint: 'si:desktop-layout',
    responsiveFingerprint: 'rsp:desktop-layout',
  });
  const mobile = candidate('mobile-hero', {
    structureInteractionFingerprint: 'si:mobile-layout',
    responsiveFingerprint: 'rsp:mobile-layout',
  });
  desktop.sourceSectionId = 'generic-2__hero';
  mobile.sourceSectionId = 'generic-2__hero';
  const desktopInstance = instance('desktop-hero', 'variant:desktop-hero', 1);
  const mobileInstance = instance('mobile-hero', 'variant:mobile-hero', 1);
  desktopInstance.sourceSectionId = 'generic-2__hero';
  mobileInstance.sourceSectionId = 'generic-2__hero';

  const result = buildFormalComponentDelivery({
    registry: { components: [desktop, mobile] },
    compositions: [
      { route: '/ww/en.html', instances: [desktopInstance] },
      { route: '/ww/en.html?matbox-viewport=mobile', instances: [mobileInstance] },
    ],
    verificationById: {
      'desktop-hero': acceptedVerification,
      'mobile-hero': acceptedVerification,
    },
  });

  assert.equal(result.pass, true);
  assert.equal(result.report.candidateCount, 2);
  assert.equal(result.report.formalComponentCount, 1);
  assert.equal(result.report.duplicateCandidateCount, 1);
  assert.deepEqual(result.components[0].sourceCandidateIds, ['desktop-hero', 'mobile-hero']);
  assert.deepEqual(result.components[0].usage.pages[0].viewports, ['desktop', 'mobile']);
});

test('formal delivery fails closed when any duplicate source candidate lacks verification', () => {
  const result = buildFormalComponentDelivery({
    registry: { components: [candidate('candidate-a'), candidate('candidate-b')] },
    compositions: [{
      route: '/',
      instances: [instance('candidate-a', 'variant:candidate-a', 0)],
    }],
    verificationById: { 'candidate-a': acceptedVerification },
  });

  assert.equal(result.pass, false);
  assert.deepEqual(result.failures, [{
    type: 'component-not-verified',
    candidateId: 'candidate-b',
    missingGates: REQUIRED_COMPONENT_VERIFICATION_GATES,
  }]);
  assert.equal(result.components[0].status, 'candidate');
});

test('formal delivery rejects different business IDs for candidates classified as one duplicate component', () => {
  assert.throws(() => buildFormalComponentDelivery({
    registry: { components: [candidate('candidate-a'), candidate('candidate-b')] },
    compositions: [],
    componentIdMap: {
      'candidate-a': '0001-hero-a',
      'candidate-b': '0001-hero-b',
    },
    verificationById: {
      'candidate-a': acceptedVerification,
      'candidate-b': acceptedVerification,
    },
  }), /conflicting component IDs/i);
});

test('formal delivery rejects one business ID assigned to two non-duplicate components', () => {
  assert.throws(() => buildFormalComponentDelivery({
    registry: {
      components: [
        candidate('candidate-a'),
        candidate('candidate-c', { responsiveFingerprint: 'rsp:other' }),
      ],
    },
    compositions: [],
    componentIdMap: {
      'candidate-a': '0001-shared',
      'candidate-c': '0001-shared',
    },
    verificationById: {
      'candidate-a': acceptedVerification,
      'candidate-c': acceptedVerification,
    },
  }), /component ID collision/i);
});
