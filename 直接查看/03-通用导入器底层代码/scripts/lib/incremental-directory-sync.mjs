import fs from 'node:fs/promises';
import path from 'node:path';

async function collectFiles(root, directory = root, output = []) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' && directory === root) return output;
    throw error;
  }
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectFiles(root, absolute, output);
    else if (entry.isFile()) output.push(path.relative(root, absolute));
  }
  return output;
}

async function readSyncState(stateFile) {
  try {
    const parsed = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    return parsed?.version === 1 && parsed?.files && typeof parsed.files === 'object'
      ? parsed.files
      : {};
  } catch {
    return {};
  }
}

export async function syncDirectoryIncrementally(source, destination, {
  stateFile = `${destination}.sync-index.json`,
  preferHardLinks = false,
} = {}) {
  const relativeFiles = (await collectFiles(source)).sort();
  const previous = await readSyncState(stateFile);
  const next = {};
  let copied = 0;
  let skipped = 0;

  for (const relative of relativeFiles) {
    const sourceFile = path.join(source, relative);
    const destinationFile = path.join(destination, relative);
    const sourceStat = await fs.stat(sourceFile);
    const saved = previous[relative];
    const destinationStat = await fs.stat(destinationFile).catch(() => null);
    const unchanged = saved
      && saved.size === sourceStat.size
      && saved.mtimeMs === sourceStat.mtimeMs
      && destinationStat?.size === sourceStat.size;
    next[relative] = { size: sourceStat.size, mtimeMs: sourceStat.mtimeMs };
    if (unchanged) {
      skipped += 1;
      continue;
    }
    await fs.mkdir(path.dirname(destinationFile), { recursive: true });
    if (preferHardLinks) {
      await fs.rm(destinationFile, { force: true });
      try {
        await fs.link(sourceFile, destinationFile);
      } catch (error) {
        if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) throw error;
        await fs.copyFile(sourceFile, destinationFile);
      }
    } else {
      await fs.copyFile(sourceFile, destinationFile);
    }
    copied += 1;
  }

  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, `${JSON.stringify({ version: 1, files: next })}\n`, 'utf8');
  return { copied, skipped, files: relativeFiles.length };
}
