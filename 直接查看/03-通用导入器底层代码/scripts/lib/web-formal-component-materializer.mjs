import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  auditMaterializedComponentPackage,
  createPortableComponentPackage,
  materializePortableComponentPackage,
} from '../../src/import-foundation/component-package.mjs';
import { releaseCaptureOnlyGeometry } from './replay-state-sanitizer.mjs';
import { writeAtomicVerified } from './verified-write.mjs';

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function packageFolder(componentId) {
  return encodeURIComponent(String(componentId));
}

function resolveVariantFile(componentLibraryDir, markupHref) {
  const href = String(markupHref || '').replaceAll('\\', '/');
  const prefix = '/component-library/';
  if (!href.startsWith(prefix)) throw new Error(`Unsupported component variant markup reference: ${href}`);
  const relative = href.slice(prefix.length);
  const resolved = path.resolve(componentLibraryDir, relative);
  const root = `${path.resolve(componentLibraryDir)}${path.sep}`;
  if (!resolved.startsWith(root)) throw new Error(`Component variant markup escapes library root: ${href}`);
  return resolved;
}

async function loadComponentMarkups(componentLibraryDir, component) {
  if (!component?.variants?.length) {
    throw new Error(`Missing component variant markup reference: ${component?.componentId}`);
  }
  const records = [];
  for (const variant of component.variants) {
    if (typeof variant?.inlineMarkup === 'string' && variant.inlineMarkup.trim()) {
      records.push({
        source: variant.inlineMarkup,
        implementation: releaseCaptureOnlyGeometry(variant.inlineMarkup),
        filePath: null,
        variant,
      });
      continue;
    }
    if (!variant?.markupHref) throw new Error(`Missing component variant markup reference: ${component?.componentId}`);
    const filePath = resolveVariantFile(componentLibraryDir, variant.markupHref);
    try {
      const source = await fs.readFile(filePath, 'utf8');
      records.push({
        source,
        implementation: releaseCaptureOnlyGeometry(source),
        filePath,
        variant,
      });
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new Error(`Missing component variant markup for ${component?.componentId}: ${filePath}`);
      }
      throw error;
    }
  }
  return records;
}

function variantFileName(variantId) {
  return `${encodeURIComponent(String(variantId || 'default'))}.html`;
}

async function mapWithConcurrency(items, limit, mapper) {
  const values = Array.from(items || []);
  const results = new Array(values.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(values.length || 1, Number(limit) || 1));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(values[index], index);
    }
  }));
  return results;
}

function componentVariantViewports(delivery, componentId) {
  const result = new Map();
  for (const composition of delivery.compositions || []) {
    for (const instance of composition.instances || []) {
      if (instance.matboxComponentId !== componentId || !instance.variantId) continue;
      if (!result.has(instance.variantId)) result.set(instance.variantId, new Set());
      result.get(instance.variantId).add(composition.viewport || 'desktop');
    }
  }
  return result;
}

async function replaceDirectory(stagingDir, outputDir) {
  const backupDir = `${outputDir}.previous-${process.pid}`;
  await fs.rm(backupDir, { recursive: true, force: true });
  let hadOutput = false;
  try {
    const stat = await fs.stat(outputDir);
    hadOutput = stat.isDirectory();
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (hadOutput) await fs.rename(outputDir, backupDir);
  try {
    await fs.rename(stagingDir, outputDir);
    await fs.rm(backupDir, { recursive: true, force: true });
  } catch (error) {
    await fs.rm(outputDir, { recursive: true, force: true }).catch(() => {});
    if (hadOutput) await fs.rename(backupDir, outputDir).catch(() => {});
    throw error;
  }
}

async function sha256File(filePath) {
  return createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
}

function resolveSupplementalAssetDestination(stagingDir, href) {
  const normalized = String(href || '').replaceAll('\\', '/');
  if (!normalized.startsWith('/') || normalized.includes('?') || normalized.includes('#')) {
    throw new Error(`Invalid supplemental asset href: ${normalized}`);
  }
  const root = path.resolve(stagingDir);
  const destination = path.resolve(root, normalized.slice(1));
  if (!destination.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Supplemental asset href escapes delivery root: ${normalized}`);
  }
  return destination;
}

async function materializeSupplementalAssets(stagingDir, assets = []) {
  const seen = new Set();
  for (const asset of assets || []) {
    const href = String(asset?.href || '');
    if (!href || seen.has(href)) throw new Error(`Duplicate or missing supplemental asset href: ${href}`);
    seen.add(href);
    const sourceFile = path.resolve(String(asset?.sourceFile || ''));
    const stat = await fs.stat(sourceFile);
    if (!stat.isFile()) throw new Error(`Supplemental asset source is not a file: ${sourceFile}`);
    if (Number.isFinite(Number(asset?.byteLength)) && stat.size !== Number(asset.byteLength)) {
      throw new Error(`Supplemental asset byte length mismatch: ${href}`);
    }
    const sourceSha256 = await sha256File(sourceFile);
    if (asset?.sha256 && sourceSha256 !== asset.sha256) {
      throw new Error(`Supplemental asset SHA256 mismatch: ${href}`);
    }
    const destination = resolveSupplementalAssetDestination(stagingDir, href);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(sourceFile, destination);
    const copiedSha256 = await sha256File(destination);
    if (copiedSha256 !== sourceSha256) throw new Error(`Supplemental asset copy verification failed: ${href}`);
  }
  return seen.size;
}

export async function auditWebFormalComponentDelivery(outputDir) {
  const failures = [];
  let registry;
  let compositions;
  try {
    registry = JSON.parse(await fs.readFile(path.join(outputDir, 'formal-component-registry.json'), 'utf8'));
    compositions = JSON.parse(await fs.readFile(path.join(outputDir, 'formal-page-compositions.json'), 'utf8'));
  } catch (error) {
    return { pass: false, failures: [{ type: 'missing-formal-delivery-index', message: error.message }] };
  }
  const expectedIds = (registry.components || []).map((component) => component.componentId).sort();
  let folderNames = [];
  try {
    folderNames = (await fs.readdir(path.join(outputDir, 'formal-components'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    failures.push({ type: 'missing-formal-components-directory', message: error.message });
  }
  const expectedFolders = expectedIds.map(packageFolder).sort();
  if (JSON.stringify(folderNames) !== JSON.stringify(expectedFolders)) {
    failures.push({ type: 'formal-component-folder-mismatch', expected: expectedFolders, actual: folderNames });
  }
  const componentFailureGroups = await mapWithConcurrency(registry.components || [], 16, async (component) => {
    const componentFailures = [];
    const directory = path.join(outputDir, 'formal-components', packageFolder(component.componentId));
    const audit = await auditMaterializedComponentPackage(directory, { requireAccepted: true, status: 'accepted' });
    if (!audit.pass) componentFailures.push(...audit.failures.map((failure) => ({
      type: 'invalid-formal-component-package',
      componentId: component.componentId,
      failure,
    })));
    try {
      const implementation = await fs.readFile(path.join(directory, 'implementation.html'), 'utf8');
      if (/data-matbox-(?:frozen-|pre-freeze-style)/i.test(implementation)) {
        componentFailures.push({ type: 'capture-geometry-in-formal-component', componentId: component.componentId });
      }
      const usage = JSON.parse(await fs.readFile(path.join(directory, 'usage.json'), 'utf8'));
      if (usage.componentId !== component.componentId) {
        componentFailures.push({ type: 'component-usage-id-mismatch', componentId: component.componentId });
      }
      const metadata = JSON.parse(await fs.readFile(path.join(directory, 'component.json'), 'utf8'));
      for (const variant of metadata.variants || []) {
        const variantImplementation = await fs.readFile(path.join(directory, variant.template), 'utf8');
        if (/data-matbox-(?:frozen-|pre-freeze-style)/i.test(variantImplementation)) {
          componentFailures.push({
            type: 'capture-geometry-in-formal-component-variant',
            componentId: component.componentId,
            variantId: variant.variantId,
          });
        }
      }
    } catch (error) {
      componentFailures.push({ type: 'invalid-formal-component-handoff-files', componentId: component.componentId, message: error.message });
    }
    return componentFailures;
  });
  failures.push(...componentFailureGroups.flat());
  for (const composition of compositions) {
    for (const instance of composition.instances || []) {
      if (!expectedIds.includes(instance.matboxComponentId)) failures.push({
        type: 'unknown-formal-component-reference',
        route: composition.logicalRoute || composition.route,
        componentId: instance.matboxComponentId,
      });
      if (Object.hasOwn(instance, 'sourceGeometry')) failures.push({
        type: 'capture-geometry-in-formal-composition',
        route: composition.logicalRoute || composition.route,
      });
    }
  }
  return {
    pass: failures.length === 0,
    failures,
    componentCount: expectedIds.length,
    compositionCount: compositions.length,
  };
}

export async function materializeWebFormalComponentDelivery({
  delivery,
  componentLibraryDir,
  outputDir,
  assetManifest = [],
  supplementalAssets = [],
} = {}) {
  if (!delivery?.pass) throw new Error('Formal component delivery has unresolved verification failures');
  if (!componentLibraryDir) throw new TypeError('componentLibraryDir is required');
  if (!outputDir) throw new TypeError('outputDir is required');
  const loaded = await mapWithConcurrency(delivery.components || [], 16, async (component) => {
    if (component.status !== 'accepted') throw new Error(`Component is not accepted: ${component.componentId}`);
    return { component, variants: await loadComponentMarkups(componentLibraryDir, component) };
  });

  const stagingDir = `${outputDir}.next-${process.pid}`;
  await fs.rm(stagingDir, { recursive: true, force: true });
  await fs.mkdir(path.join(stagingDir, 'formal-components'), { recursive: true });
  try {
    const registryComponents = [];
    for (const record of loaded) {
      const { component, variants } = record;
      const primary = variants[0];
      const variantViewports = componentVariantViewports(delivery, component.componentId);
      const packageRecord = createPortableComponentPackage({
        ...component,
        sourceMarkup: primary.implementation,
        variants: variants.map(({ variant, implementation }) => ({ ...variant, markup: implementation })),
      }, {
        assetManifest,
        verification: component.verification,
        status: 'accepted',
      });
      const directory = path.join(stagingDir, 'formal-components', packageFolder(component.componentId));
      const materialized = await materializePortableComponentPackage(packageRecord, directory);
      if (!materialized.pass) {
        throw new Error(`Formal component package failed: ${component.componentId}: ${JSON.stringify(materialized.failures)}`);
      }
      const componentMetadata = {
        schemaVersion: 1,
        componentId: component.componentId,
        status: 'accepted',
        sourceCandidateIds: component.sourceCandidateIds,
        componentType: component.sourceSectionType,
        package: `formal-components/${packageFolder(component.componentId)}/manifest.json`,
        usage: `formal-components/${packageFolder(component.componentId)}/usage.json`,
        variants: variants.map(({ variant }) => ({
          variantId: variant.variantId,
          sourceCandidateId: variant.sourceCandidateId,
          template: `variants/${variantFileName(variant.variantId)}`,
          viewports: [...(variantViewports.get(variant.variantId) || [])].sort(),
        })),
      };
      await writeAtomicVerified(path.join(directory, 'component.json'), json(componentMetadata));
      await writeAtomicVerified(path.join(directory, 'template.html'), primary.implementation);
      await fs.mkdir(path.join(directory, 'variants'), { recursive: true });
      for (const { variant, implementation } of variants) {
        await writeAtomicVerified(
          path.join(directory, 'variants', variantFileName(variant.variantId)),
          implementation,
        );
      }
      await writeAtomicVerified(path.join(directory, 'usage.json'), json(component.usage));
      registryComponents.push(componentMetadata);
    }
    await writeAtomicVerified(path.join(stagingDir, 'formal-component-registry.json'), json({
      schemaVersion: 1,
      status: 'accepted',
      components: registryComponents,
      aliases: delivery.aliases,
    }));
    await writeAtomicVerified(
      path.join(stagingDir, 'formal-page-compositions.json'),
      json(delivery.compositions),
    );
    await writeAtomicVerified(path.join(stagingDir, 'formal-component-delivery-report.json'), json({
      ...delivery.report,
      pass: true,
      status: 'accepted',
    }));
    const supplementalAssetCount = await materializeSupplementalAssets(stagingDir, supplementalAssets);
    const audit = await auditWebFormalComponentDelivery(stagingDir);
    if (!audit.pass) throw new Error(`Formal component delivery audit failed: ${JSON.stringify(audit.failures)}`);
    await fs.mkdir(path.dirname(outputDir), { recursive: true });
    await replaceDirectory(stagingDir, outputDir);
    return { ...audit, outputDir, supplementalAssetCount };
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
