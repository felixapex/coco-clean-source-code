import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { auditPublishedCaptureGeometryDirectory } from './capture-geometry-gate.mjs';
import { releaseCaptureOnlyGeometry } from './replay-state-sanitizer.mjs';
import { writeAtomicVerified } from './verified-write.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function assertFormalOutputRoot(root) {
  const resolved = path.resolve(root);
  const normalized = resolved.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
  if (normalized.endsWith('/src/replay') || normalized.includes('/src/replay/')) {
    throw new Error(`Refusing to modify original capture evidence: ${resolved}`);
  }
  return resolved;
}

async function listHtmlFiles(root, current = root) {
  const files = [];
  for (const entry of await fs.readdir(current, { withFileTypes: true })) {
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...await listHtmlFiles(root, fullPath));
    else if (entry.isFile() && /\.html?$/i.test(entry.name)) files.push(fullPath);
  }
  return files.sort();
}

async function updatePageCheckpoint(root, relativeHtml, outputSha256) {
  const normalized = relativeHtml.replaceAll('\\', '/');
  if (!normalized.startsWith('replay/')) return false;
  const replayFile = normalized.slice('replay/'.length);
  const checkpointPath = path.join(root, '.matbox-checkpoints', 'pages', `${replayFile}.json`);
  let checkpoint;
  try {
    checkpoint = JSON.parse(await fs.readFile(checkpointPath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  if (checkpoint.outputSha256 === outputSha256) return false;
  checkpoint.outputSha256 = outputSha256;
  await writeAtomicVerified(checkpointPath, `${JSON.stringify(checkpoint, null, 2)}\n`);
  return true;
}

export async function migratePublishedCaptureGeometry({ root } = {}) {
  if (!root) throw new TypeError('root is required');
  const formalRoot = assertFormalOutputRoot(root);
  try {
    const sourceEvidence = await fs.stat(path.join(formalRoot, 'src', 'replay'));
    if (sourceEvidence.isDirectory()) throw new Error(`Formal output root contains original capture evidence: ${formalRoot}`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const htmlFiles = await listHtmlFiles(formalRoot);
  const changedFiles = [];
  let updatedCheckpointCount = 0;
  for (const filePath of htmlFiles) {
    const before = await fs.readFile(filePath, 'utf8');
    const after = releaseCaptureOnlyGeometry(before);
    if (after !== before) await writeAtomicVerified(filePath, after);
    const relative = path.relative(formalRoot, filePath);
    const afterSha256 = sha256(after);
    if (await updatePageCheckpoint(formalRoot, relative, afterSha256)) updatedCheckpointCount += 1;
    if (after !== before) {
      changedFiles.push({
        file: relative.replaceAll('\\', '/'),
        beforeSha256: sha256(before),
        afterSha256,
      });
    }
  }

  const integrityCache = path.join(formalRoot, '.matbox-checkpoints', 'integrity-cache.json');
  try {
    await writeAtomicVerified(integrityCache, `${JSON.stringify({ version: 1, files: {} })}\n`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const audit = await auditPublishedCaptureGeometryDirectory(formalRoot);
  const report = {
    pass: audit.pass,
    root: formalRoot,
    htmlFileCount: audit.htmlFileCount,
    changedFileCount: changedFiles.length,
    updatedCheckpointCount,
    failureCount: audit.failureCount,
    failures: audit.failures,
    changedFiles,
  };
  if (!report.pass) throw new Error(`Published capture geometry migration failed: ${JSON.stringify(report.failures.slice(0, 20))}`);
  const stageStatusPath = path.join(formalRoot, 'UNVERIFIED-STAGING.json');
  try {
    const stageStatus = JSON.parse(await fs.readFile(stageStatusPath, 'utf8'));
    stageStatus.captureGeometry = audit;
    stageStatus.failedGates = (stageStatus.failedGates || []).filter((gate) => gate !== 'capture-geometry');
    await writeAtomicVerified(stageStatusPath, `${JSON.stringify(stageStatus, null, 2)}\n`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await writeAtomicVerified(
    path.join(formalRoot, 'capture-geometry-migration.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  return report;
}
