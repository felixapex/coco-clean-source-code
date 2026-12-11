import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  buildFormalComponentDelivery,
  canonicalComponentPageRoute,
} from '../src/import-foundation/formal-component-delivery.mjs';
import { materializeWebFormalComponentDelivery } from './lib/web-formal-component-materializer.mjs';

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function readOptionalJson(filePath, fallback) {
  if (!filePath) return fallback;
  try {
    return await readJson(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    throw error;
  }
}

function unwrapVerification(value = {}) {
  return value.unitEvidenceById || value.verificationById || value;
}

function unwrapComponentIds(value = {}) {
  return value.componentIdMap || value.components || value;
}

export function pageIdentityMapFromRegistry(registry = {}) {
  const result = {};
  for (const page of Object.values(registry.pages || {})) {
    if (!page?.canonicalRoute || page?.platform === 'miniapp' || page?.platform === 'ios') continue;
    const canonical = canonicalComponentPageRoute(page.canonicalRoute).route;
    const pageId = page.platformPageId || page.importPageId || null;
    if (!pageId) continue;
    if (result[canonical] && result[canonical] !== String(pageId)) {
      throw new Error(`Conflicting page IDs for ${canonical}: ${result[canonical]}, ${pageId}`);
    }
    result[canonical] = String(pageId);
  }
  return result;
}

export async function inspectFormalComponentDelivery({
  componentLibraryDir,
  verificationFile = null,
  componentIdMapFile = null,
  pageIdentityRegistryFile = componentLibraryDir
    ? path.join(componentLibraryDir, 'page-identity-registry.json')
    : null,
  assetManifestFile = componentLibraryDir ? path.join(componentLibraryDir, 'asset-manifest.json') : null,
} = {}) {
  if (!componentLibraryDir) throw new TypeError('componentLibraryDir is required');

  const [registry, compositions, verificationPayload, componentIdPayload, pageIdentityRegistry, assetManifest] = await Promise.all([
    readJson(path.join(componentLibraryDir, 'component-registry.json')),
    readJson(path.join(componentLibraryDir, 'page-compositions.json')),
    readOptionalJson(verificationFile, {}),
    readOptionalJson(componentIdMapFile, {}),
    readOptionalJson(pageIdentityRegistryFile, {}),
    readOptionalJson(assetManifestFile, []),
  ]);
  const delivery = buildFormalComponentDelivery({
    registry,
    compositions,
    componentIdMap: unwrapComponentIds(componentIdPayload),
    pageIdentityByRoute: pageIdentityMapFromRegistry(pageIdentityRegistry),
    verificationById: unwrapVerification(verificationPayload),
  });
  return { ...delivery, assetManifest };
}

export async function exportFormalComponentDelivery({
  componentLibraryDir,
  outputDir = componentLibraryDir ? path.join(componentLibraryDir, 'formal-delivery') : null,
  verificationFile,
  componentIdMapFile = null,
  pageIdentityRegistryFile = componentLibraryDir
    ? path.join(componentLibraryDir, 'page-identity-registry.json')
    : null,
  assetManifestFile = componentLibraryDir ? path.join(componentLibraryDir, 'asset-manifest.json') : null,
} = {}) {
  if (!componentLibraryDir) throw new TypeError('componentLibraryDir is required');
  if (!outputDir) throw new TypeError('outputDir is required');
  if (!verificationFile) throw new TypeError('verificationFile is required');
  const delivery = await inspectFormalComponentDelivery({
    componentLibraryDir,
    verificationFile,
    componentIdMapFile,
    pageIdentityRegistryFile,
    assetManifestFile,
  });
  if (!delivery.pass) {
    throw new Error(`Formal component verification failed: ${JSON.stringify(delivery.failures)}`);
  }
  const materialized = await materializeWebFormalComponentDelivery({
    delivery,
    componentLibraryDir,
    outputDir,
    assetManifest: delivery.assetManifest,
  });
  return {
    ...materialized,
    report: delivery.report,
    aliases: delivery.aliases,
  };
}

function namedArgument(name) {
  return process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || null;
}

async function main() {
  const componentLibraryDir = namedArgument('component-library');
  const outputDir = namedArgument('output') || (componentLibraryDir
    ? path.join(componentLibraryDir, 'formal-delivery')
    : null);
  const result = await exportFormalComponentDelivery({
    componentLibraryDir,
    outputDir,
    verificationFile: namedArgument('verification'),
    componentIdMapFile: namedArgument('component-ids'),
    pageIdentityRegistryFile: namedArgument('page-identities') || undefined,
    assetManifestFile: namedArgument('asset-manifest') || undefined,
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack || error);
    process.exitCode = 1;
  });
}
