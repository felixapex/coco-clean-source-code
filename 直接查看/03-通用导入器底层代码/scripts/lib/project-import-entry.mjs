import fs from 'node:fs/promises';
import path from 'node:path';
import { capturePage } from '../../src/import-core/capture/chromium-capture.mjs';
import { runScopedProject } from './scoped-project-runner.mjs';

async function isolatedChromePath() {
  const installed = process.platform === 'win32'
    ? ['C:/Program Files/Google/Chrome/Application/chrome.exe',
       'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
       ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')] : [])]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : ['/opt/google/chrome/chrome'];
  const requested = process.env.MATBOX_CHROMIUM_PATH || installed[0];
  const resolved = await fs.realpath(requested);
  if (!installed.some(candidate => path.relative(candidate, resolved) === '')) {
    throw new Error('Unrecognized Google Chrome executable: '+resolved);
  }
  return resolved;
}

function containsDirectory(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative);
}

export async function runProjectImport(context, laneRoot, directory) {
  if (context.platform !== 'web') throw new Error('--project requires the web importer');
  const project = await fs.realpath(path.resolve(directory));
  if (containsDirectory(laneRoot, project) || containsDirectory(project, laneRoot)) {
    throw new Error('Use a project directory separate from the importer source tree');
  }
  const scope = JSON.parse(await fs.readFile(path.join(project, 'import-scope.json'), 'utf8'));
  if (scope.sourceUrl !== context.sourceUrl) throw new Error('Project source URL mismatch');
  const browserPath = await isolatedChromePath();
  const plan = {laneRoot, inventoryProject:project, browserPath, mode:context.mode};
  await runScopedProject({plan, scope, probe: async () => {
    const result = await capturePage(scope.sourceUrl, {
      chromiumPath:browserPath, profileRoot:path.join(project,'artifacts/browser-profiles'),
      viewport:{width:1440,height:900,mobile:false}, artifactProfile:'replay',
      timeoutMs:30000, allowNetwork:true, requestGuard:false,
    });
    const {navigationStatus, title, url} = result.metadata;
    const html = result.renderedDocument?.html;
    if (!navigationStatus || navigationStatus < 200 || navigationStatus >= 400 ||
        !html?.trim() || /^Attention Required!\s*\|\s*Cloudflare$/i.test(title) ||
        (/^Just a moment\.{3}$/i.test(title) && html.includes('/cdn-cgi/challenge-platform/'))) {
      throw new Error(`Source page unavailable: HTTP ${navigationStatus} (${title}) at ${url}`);
    }
    return {finalUrl:url, title, homepageLinks:result.links};
  }});
}
