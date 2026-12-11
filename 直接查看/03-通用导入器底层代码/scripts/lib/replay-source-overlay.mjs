import fs from 'node:fs/promises';
import path from 'node:path';

const AUTHORED_ROLE = 'authored-source-protected-fallback';
const AUTHORED_ROOT = path.join('artifacts', 'scoped-run', 'authored-fallback-replay');

function resolveInsideProject(project, value, label) {
  const root = path.resolve(project);
  const resolved = path.resolve(root, value);
  const relative = path.relative(root, resolved);
  if (!relative || (!relative.startsWith('..') && !path.isAbsolute(relative))) return resolved;
  throw new Error(`${label} must stay inside the project`);
}

export function resolveProjectReplayRoot(project, override) {
  if (!override) return path.join(path.resolve(project), 'src', 'replay');
  return resolveInsideProject(project, override, 'Replay source root');
}

export function resolveCaptureReplayRoot({ project, requestedRoot, httpSeedMode = false, evidenceRole } = {}) {
  if (!requestedRoot) return path.join(path.resolve(project), 'src', 'replay');
  const resolved = resolveInsideProject(project, requestedRoot, 'Capture replay root');
  const expected = path.join(path.resolve(project), AUTHORED_ROOT);
  if (!httpSeedMode || evidenceRole !== AUTHORED_ROLE || resolved !== expected) {
    throw new Error('Alternate capture replay root requires an explicitly labelled authored HTTP seed');
  }
  return resolved;
}

export async function createReplaySourceResolver(project, {
  ledgerPath = path.join('artifacts', 'scoped-run', 'source-protected-fallbacks.json'),
} = {}) {
  const projectRoot = path.resolve(project);
  const sourceRoot = path.join(projectRoot, 'src', 'replay');
  const authoredByFilename = new Map();
  let ledger = null;
  try { ledger = JSON.parse(await fs.readFile(resolveInsideProject(projectRoot, ledgerPath, 'Fallback ledger'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (ledger) {
    if (ledger.version !== 1 || ledger.evidenceRole !== AUTHORED_ROLE) {
      throw new Error('Invalid authored fallback ledger');
    }
    for (const entry of Object.values(ledger.routes || {})) {
      if (entry?.evidenceRole !== AUTHORED_ROLE) throw new Error('Invalid authored fallback entry role');
      const filename = path.basename(String(entry.filename || ''));
      if (!filename || filename !== entry.filename || authoredByFilename.has(filename)) {
        throw new Error('Invalid or duplicate authored fallback filename');
      }
      const replayRoot = resolveInsideProject(projectRoot, entry.replayRoot, 'Authored fallback replay root');
      if (replayRoot !== path.join(projectRoot, AUTHORED_ROOT)) throw new Error('Invalid authored fallback replay root');
      const authoredFile = path.join(replayRoot, filename);
      try {
        await fs.access(path.join(sourceRoot, filename));
        throw new Error(`Authored fallback collides with original source evidence: ${filename}`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await fs.access(authoredFile);
      authoredByFilename.set(filename, authoredFile);
    }
  }
  return {
    sourceRoot,
    authoredFileCount: authoredByFilename.size,
    resolve(replayFile) {
      const filename = path.basename(String(replayFile || ''));
      if (!filename || filename !== replayFile) throw new Error('Replay filename must be a basename');
      return authoredByFilename.get(filename) || path.join(sourceRoot, filename);
    },
  };
}
