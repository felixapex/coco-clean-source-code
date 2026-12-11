import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { releaseCaptureOnlyGeometry } from './replay-state-sanitizer.mjs';

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function resolveLibraryHref(componentLibraryDir, href) {
  const normalized = String(href || '').replaceAll('\\', '/');
  const prefix = '/component-library/';
  if (!normalized.startsWith(prefix)) throw new Error(`Unsupported component-library href: ${href}`);
  const resolved = path.resolve(componentLibraryDir, normalized.slice(prefix.length));
  const root = `${path.resolve(componentLibraryDir)}${path.sep}`;
  if (!resolved.startsWith(root)) throw new Error(`Component-library href escapes root: ${href}`);
  return resolved;
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function readFragment(componentLibraryDir, href) {
  return fs.readFile(resolveLibraryHref(componentLibraryDir, href), 'utf8');
}

async function assembleOriginalComposition(componentLibraryDir, composition, candidatesById) {
  let html = await readFragment(componentLibraryDir, composition.prefixHref);
  for (let index = 0; index < composition.instances.length; index += 1) {
    const instance = composition.instances[index];
    const candidate = candidatesById.get(instance.matboxComponentId);
    if (!candidate) throw new Error(`Missing original candidate: ${instance.matboxComponentId}`);
    const variant = (candidate.variants || []).find((entry) => entry.variantId === instance.variantId);
    if (!variant) throw new Error(`Missing original variant: ${instance.variantId}`);
    html += releaseCaptureOnlyGeometry(await readFragment(componentLibraryDir, variant.markupHref));
    html += await readFragment(componentLibraryDir, composition.suffixHrefs[index]);
  }
  return html;
}

async function assembleFormalComposition(formalDeliveryDir, composition, formalById) {
  const componentLibraryDir = path.dirname(formalDeliveryDir);
  let html = await readFragment(componentLibraryDir, composition.prefixHref);
  for (let index = 0; index < composition.instances.length; index += 1) {
    const instance = composition.instances[index];
    const component = formalById.get(instance.matboxComponentId);
    if (!component) throw new Error(`Missing formal component: ${instance.matboxComponentId}`);
    const variant = (component.variants || []).find((entry) => entry.variantId === instance.variantId);
    if (!variant) throw new Error(`Missing formal variant: ${instance.variantId}`);
    const componentDir = path.join(formalDeliveryDir, 'formal-components', encodeURIComponent(component.componentId));
    html += await fs.readFile(path.join(componentDir, variant.template), 'utf8');
    html += await readFragment(componentLibraryDir, composition.suffixHrefs[index]);
  }
  return html;
}

export async function reassembleAndVerifyFormalPages({ componentLibraryDir, formalDeliveryDir, outputDir }) {
  const [originalRegistry, originalCompositions, formalRegistry, formalCompositions] = await Promise.all([
    readJson(path.join(componentLibraryDir, 'component-registry.json')),
    readJson(path.join(componentLibraryDir, 'page-compositions.json')),
    readJson(path.join(formalDeliveryDir, 'formal-component-registry.json')),
    readJson(path.join(formalDeliveryDir, 'formal-page-compositions.json')),
  ]);
  const candidatesById = new Map((originalRegistry.components || []).map((entry) => [entry.matboxComponentId, entry]));
  const formalById = new Map((formalRegistry.components || []).map((entry) => [entry.componentId, entry]));
  const originalByRoute = new Map(originalCompositions.map((entry) => [entry.route, entry]));
  const stagingDir = `${outputDir}.next-${process.pid}`;
  await fs.rm(stagingDir, { recursive: true, force: true });
  await fs.mkdir(stagingDir, { recursive: true });
  const pages = [];
  try {
    for (const formalComposition of formalCompositions) {
      const originalComposition = originalByRoute.get(formalComposition.route);
      if (!originalComposition) throw new Error(`Missing original composition: ${formalComposition.route}`);
      const [expected, actual] = await Promise.all([
        assembleOriginalComposition(componentLibraryDir, originalComposition, candidatesById),
        assembleFormalComposition(formalDeliveryDir, formalComposition, formalById),
      ]);
      if (actual !== expected) throw new Error(`Formal reassembly differs from cleaned candidate structure: ${formalComposition.route}`);
      const viewport = formalComposition.viewport || (formalComposition.route.includes('matbox-viewport=mobile') ? 'mobile' : 'desktop');
      const file = `${viewport}.html`;
      await fs.writeFile(path.join(stagingDir, file), actual);
      pages.push({
        route: formalComposition.logicalRoute || formalComposition.route,
        sourceRoute: formalComposition.route,
        viewport,
        file,
        instanceCount: formalComposition.instances.length,
        byteLength: Buffer.byteLength(actual),
        sha256: digest(actual),
        byteEquivalent: true,
      });
    }
    await fs.writeFile(path.join(stagingDir, 'reassembly-report.json'), `${JSON.stringify({ pass: true, pages }, null, 2)}\n`);
    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.rename(stagingDir, outputDir);
    return { pass: true, pages, outputDir };
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true });
    throw error;
  }
}
