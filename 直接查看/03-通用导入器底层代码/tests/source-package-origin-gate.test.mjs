import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditSourcePackageOrigin } from '../scripts/lib/source-package-origin-gate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('COCO production source rejects foreign brand and host evidence', () => {
  const report = auditSourcePackageOrigin({
    siteFiles: [
      {
        path: 'src/pages/HomePage.tsx',
        content: "const origin = 'https://majestic-template.myshopify.com'; const title = 'Majestic';",
      },
    ],
    genericFiles: [],
    expectedSite: {
      name: 'COCO Republic',
      allowedHosts: ['cocorepublic.com.au', 'cocorepublichelp.zendesk.com'],
      forbiddenTokens: ['Majestic', 'majestic-template.myshopify.com'],
    },
  });

  assert.equal(report.pass, false);
  assert.deepEqual(report.foreignSiteFiles, ['src/pages/HomePage.tsx']);
});

test('generic production source rejects hard-coded customer origins', () => {
  const report = auditSourcePackageOrigin({
    siteFiles: [],
    genericFiles: [
      {
        path: 'scripts/lib/site-inventory.mjs',
        content: "const DEFAULT_ORIGIN = 'https://majestic-template.myshopify.com';",
      },
    ],
    expectedSite: {
      name: 'COCO Republic',
      allowedHosts: ['cocorepublic.com.au'],
      forbiddenTokens: ['Majestic', 'majestic-template.myshopify.com'],
    },
  });

  assert.equal(report.pass, false);
  assert.deepEqual(report.customerSpecificGenericFiles, ['scripts/lib/site-inventory.mjs']);
});

test('explicit test fixtures do not contaminate production source results', () => {
  const report = auditSourcePackageOrigin({
    siteFiles: [
      {
        path: 'src/interactive/runtime.js',
        content: "const help = 'https://cocorepublichelp.zendesk.com/hc/en-us';",
      },
    ],
    genericFiles: [],
    fixtureFiles: [
      {
        path: 'tests/cross-site-fixture.test.mjs',
        content: "const source = 'https://majestic-template.myshopify.com';",
      },
    ],
    expectedSite: {
      name: 'COCO Republic',
      allowedHosts: ['cocorepublic.com.au', 'cocorepublichelp.zendesk.com'],
      forbiddenTokens: ['Majestic', 'majestic-template.myshopify.com'],
    },
  });

  assert.equal(report.pass, true);
  assert.deepEqual(report.foreignSiteFiles, []);
  assert.deepEqual(report.customerSpecificGenericFiles, []);
});

test('current COCO runtime and generic delivery sources contain no foreign customer code', async () => {
  const sitePaths = [
    'src/interactive/runtime.js',
    'src/localization/coco-pack.js',
  ];
  const genericPaths = [
    'scripts/build.mjs',
    'scripts/audit-interactions.mjs',
    'scripts/capture-full-site-routes.mjs',
    'scripts/capture-public-routes.mjs',
    'scripts/discover-site-routes.mjs',
    'scripts/lib/site-inventory.mjs',
  ];
  const loadFromRoots = async (relativePath, candidateRoots) => {
    for (const candidateRoot of candidateRoots) {
      try {
        return {
          path: relativePath,
          content: await readFile(path.join(candidateRoot, relativePath), 'utf8'),
        };
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    throw new Error(`Required delivery source is missing: ${relativePath}`);
  };
  const siteRoots = [root, path.resolve(root, '..', '02-COCO网站专用代码')];
  const report = auditSourcePackageOrigin({
    siteFiles: await Promise.all(sitePaths.map((relativePath) => loadFromRoots(relativePath, siteRoots))),
    genericFiles: await Promise.all(genericPaths.map((relativePath) => loadFromRoots(relativePath, [root]))),
    expectedSite: {
      name: 'COCO Republic',
      allowedHosts: ['cocorepublic.com.au', 'cocorepublichelp.zendesk.com'],
      forbiddenTokens: ['Majestic', 'majestic-template.myshopify.com'],
    },
  });

  assert.deepEqual(report, {
    version: 1,
    expectedSite: 'COCO Republic',
    pass: true,
    foreignSiteFiles: [],
    customerSpecificGenericFiles: [],
    fixtureFileCount: 0,
  });
});
