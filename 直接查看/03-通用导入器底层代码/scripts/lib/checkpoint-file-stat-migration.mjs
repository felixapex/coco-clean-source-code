import fs from 'node:fs/promises';
import path from 'node:path';

const MTIME_TOLERANCE_MS = 2;
const MIGRATION_REASON = 'known-hardlink-overlay-metadata-only';

function reportFailure(snapshot, failures) {
  return {
    pass: false,
    reason: MIGRATION_REASON,
    snapshotFileCount: Array.isArray(snapshot?.files) ? snapshot.files.length : 0,
    verifiedFileCount: 0,
    updatedFileCount: 0,
    updatedRecordCount: 0,
    failures,
  };
}

function validStoredHash(record, relative) {
  return /^[a-f0-9]{64}$/i.test(String(record?.files?.[relative] || ''));
}

export async function migrateCheckpointFileStats({
  project,
  state,
  snapshot,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!project || !state || !snapshot) throw new TypeError('project, state and snapshot are required');
  const snapshotFiles = Array.isArray(snapshot.files) ? snapshot.files : [];
  const declaredCount = Number(snapshot.count);
  const declaredBytes = Number(snapshot.totalBytes);
  const calculatedBytes = snapshotFiles.reduce((total, entry) => total + Number(entry?.length || 0), 0);
  if (declaredCount !== snapshotFiles.length || declaredBytes !== calculatedBytes) {
    return {
      state,
      report: reportFailure(snapshot, [{ type: 'snapshot-summary-mismatch' }]),
    };
  }

  const verified = new Map();
  const failures = [];
  for (const entry of snapshotFiles) {
    const filename = path.basename(String(entry?.name || ''));
    if (!filename || filename !== entry.name || !/\.html$/i.test(filename) || verified.has(filename)) {
      failures.push({ type: 'invalid-snapshot-filename', filename: entry?.name || null });
      continue;
    }
    const expectedSize = Number(entry.length);
    const expectedMtimeMs = Date.parse(entry.lastWriteTimeUtc);
    if (!Number.isFinite(expectedSize) || !Number.isFinite(expectedMtimeMs)) {
      failures.push({ type: 'invalid-snapshot-record', filename });
      continue;
    }
    try {
      const stat = await fs.stat(path.join(project, 'src', 'replay', filename));
      if (!stat.isFile()
        || stat.size !== expectedSize
        || Math.abs(stat.mtimeMs - expectedMtimeMs) > MTIME_TOLERANCE_MS) {
        failures.push({
          type: 'current-source-does-not-match-snapshot',
          filename,
          expectedSize,
          actualSize: stat.size,
          expectedMtimeMs,
          actualMtimeMs: stat.mtimeMs,
        });
        continue;
      }
      verified.set(filename, { stat, expectedSize, expectedMtimeMs });
    } catch (error) {
      failures.push({
        type: error?.code === 'ENOENT' ? 'current-source-missing' : 'current-source-unreadable',
        filename,
        error: error?.code || error?.message || String(error),
      });
    }
  }
  if (failures.length > 0) {
    return { state, report: reportFailure(snapshot, failures) };
  }

  const updates = [];
  for (const collectionName of ['pages', 'sources']) {
    for (const [recordKey, record] of Object.entries(state[collectionName] || {})) {
      for (const [relative, storedStat] of Object.entries(record?.fileStats || {})) {
        const prefix = 'src/replay/';
        if (!relative.startsWith(prefix)) continue;
        const filename = relative.slice(prefix.length);
        const current = verified.get(filename);
        if (!current) continue;
        if (!validStoredHash(record, relative)
          || Number(storedStat?.size) !== current.expectedSize
          || Math.abs(Number(storedStat?.mtimeMs) - current.expectedMtimeMs) > MTIME_TOLERANCE_MS) {
          failures.push({ type: 'checkpoint-record-does-not-match-snapshot', collectionName, recordKey, relative });
          continue;
        }
        updates.push({ collectionName, recordKey, relative, stat: current.stat });
      }
    }
  }
  if (failures.length > 0) {
    return { state, report: reportFailure(snapshot, failures) };
  }

  const nextState = structuredClone(state);
  const updatedFiles = new Set();
  for (const update of updates) {
    nextState[update.collectionName][update.recordKey].fileStats[update.relative] = {
      size: update.stat.size,
      mtimeMs: update.stat.mtimeMs,
      ctimeMs: update.stat.ctimeMs,
    };
    updatedFiles.add(update.relative);
  }
  const report = {
    pass: true,
    reason: MIGRATION_REASON,
    generatedAt,
    snapshotFileCount: snapshotFiles.length,
    verifiedFileCount: verified.size,
    updatedFileCount: updatedFiles.size,
    updatedRecordCount: updates.length,
    failures: [],
  };
  nextState.fileStatMigrations = [...(nextState.fileStatMigrations || []), report];
  return { state: nextState, report };
}
