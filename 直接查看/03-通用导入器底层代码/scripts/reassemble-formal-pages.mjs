import path from 'node:path';
import process from 'node:process';

import { reassembleAndVerifyFormalPages } from './lib/formal-page-reassembler.mjs';

function option(name) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || '';
}

const componentLibraryDir = path.resolve(option('component-library'));
const formalDeliveryDir = path.resolve(option('formal-delivery') || path.join(componentLibraryDir, 'formal-delivery'));
const outputDir = path.resolve(option('output') || path.join(formalDeliveryDir, 'reassembled'));
const result = await reassembleAndVerifyFormalPages({ componentLibraryDir, formalDeliveryDir, outputDir });
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
