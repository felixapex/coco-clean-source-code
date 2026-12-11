import path from 'node:path';

import { migratePublishedCaptureGeometry } from './lib/published-capture-geometry-migration.mjs';

const rootArgument = process.argv.find((argument) => argument.startsWith('--root='))?.slice('--root='.length);
if (!rootArgument) throw new Error('Usage: node scripts/migrate-published-capture-geometry.mjs --root=<formal-output-directory>');
const report = await migratePublishedCaptureGeometry({ root: path.resolve(rootArgument) });
console.log(JSON.stringify(report, null, 2));
