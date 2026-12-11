import fs from 'node:fs/promises';
import path from 'node:path';

import { migrateCheckpointFileStats } from './lib/checkpoint-file-stat-migration.mjs';

const projectArgument = process.argv.find((argument) => argument.startsWith('--project='))?.slice('--project='.length);
const project = path.resolve(projectArgument || process.cwd());
const apply = process.argv.includes('--apply');
const progressPath = path.join(project, 'artifacts', 'scoped-run', 'progress.json');
const snapshotPath = path.join(project, 'artifacts', 'scoped-run', 'src-replay-html-before-authored-fallback.json');

const [state, snapshot] = await Promise.all([
  fs.readFile(progressPath, 'utf8').then(JSON.parse),
  fs.readFile(snapshotPath, 'utf8').then(JSON.parse),
]);
const result = await migrateCheckpointFileStats({ project, state, snapshot });
console.log(JSON.stringify(result.report, null, 2));
if (!result.report.pass) process.exitCode = 1;
if (apply && result.report.pass) {
  const temporary = `${progressPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(result.state, null, 2)}\n`, { flag: 'wx' });
  await fs.rename(temporary, progressPath);
  console.log(`Applied metadata-only checkpoint migration to ${progressPath}`);
}
