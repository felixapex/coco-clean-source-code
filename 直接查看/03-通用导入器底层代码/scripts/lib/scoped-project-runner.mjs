import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {classifyScopedLinks, saveScopedInventory, writeProjectInventory} from './scoped-route-inventory.mjs';
import {scopedRouteFilename} from './site-inventory.mjs';
import {CAPTURE_CONTRACT_VERSION, isReusableCaptureMetadata} from './capture-cache.mjs';
import {assertBrowserLaunchAllowed} from '../../src/import-core/capture/chromium-capture.mjs';
import {
  THREE_D_GATE_EVIDENCE_VERSION,
  attachThreeDFeatureGateToSourceRecord,
  inspectCapturedThreeDFeatureGate,
  mergeThreeDFeatureGate,
  resetThreeDFeatureGateState,
} from '../../src/import-core/features/three-d-feature-gate.mjs';
import {requireOfficialDocument} from './official-source-evidence.mjs';
import {fidelityViewports} from './audit-viewports.mjs';
import {
  AUTHORED_FALLBACK_REPLAY_ROOT,
  AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE,
  buildAuthoredFallbackCaptureArgs,
  prepareSourceProtectedAuthoredFallback,
} from './source-protected-authored-fallback.mjs';
import {
  prepareStoreFallbackBatchFromProject,
} from './store-fallback-batch.mjs';
import {
  buildAuthoredFallbackBatchArgs,
  validateAuthoredFallbackBatchReport,
} from './authored-fallback-batch-audit.mjs';
import {resolveProjectReplayRoot} from './replay-source-overlay.mjs';
import {
  resolvePagePhaseKind,
  runPagePhaseWithBudget,
} from './scoped-page-phase-budget.mjs';

const read = async file => JSON.parse(await fs.readFile(file,'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const SCOPED_SOURCE_CAPTURE_EVIDENCE_VERSION = 'scoped-source-evidence-v10';
async function save(file, value, {signal} = {}) {
  signal?.throwIfAborted();
  const tmp = file+'.'+randomUUID()+'.tmp';
  await fs.mkdir(path.dirname(file),{recursive:true});
  try {
    signal?.throwIfAborted();
    await fs.writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',signal});
    signal?.throwIfAborted();
    await fs.rename(tmp,file);
  } finally { await fs.rm(tmp,{force:true}); }
}
async function hashes(root, names, {signal} = {}) {
  const result = {};
  for (const name of names) {
    signal?.throwIfAborted();
    result[name]=digest(await fs.readFile(path.join(root,name),{signal}));
  }
  return result;
}
async function fileStats(root, names, {signal} = {}) {
  const result = {};
  for (const name of names) {
    signal?.throwIfAborted();
    const stat = await fs.stat(path.join(root, name));
    result[name] = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
    };
  }
  return result;
}
function sameFileStats(left, right, names) {
  return names.every((name) => left?.[name]?.size === right?.[name]?.size
    && left?.[name]?.mtimeMs === right?.[name]?.mtimeMs
    && left?.[name]?.ctimeMs === right?.[name]?.ctimeMs);
}
export async function sealScopedFiles(root, names, {signal} = {}) {
  const before = await fileStats(root, names,{signal});
  const files = await hashes(root, names,{signal});
  const after = await fileStats(root, names,{signal});
  if (!sameFileStats(before, after, names)) throw new Error('Scoped output changed while it was being sealed');
  return { files, fileStats: after };
}
export async function verifyScopedFileRecord(root, record) {
  if (!record?.files || !Object.keys(record.files).length) return false;
  try {
    const names = Object.keys(record.files);
    const before = await fileStats(root, names);
    if (record.fileStats && sameFileStats(record.fileStats, before, names)) return true;
    const current = await hashes(root, names);
    const after = await fileStats(root, names);
    if (!sameFileStats(before, after, names)) return false;
    const pass = names.every((key) => current[key] === record.files[key]);
    if (pass) record.fileStats = after;
    return pass;
  } catch (error) { if (error.code==='ENOENT') return false; throw error; }
}
const intact = verifyScopedFileRecord;

function hasSealedScopedFileRecord(record) {
  const names = Object.keys(record?.files || {});
  if (!names.length || !record?.fileStats) return false;
  return names.every((name) => (
    /^[a-f0-9]{64}$/i.test(String(record.files[name] || ''))
    && Number.isFinite(Number(record.fileStats[name]?.size))
    && Number.isFinite(Number(record.fileStats[name]?.mtimeMs))
    && Number.isFinite(Number(record.fileStats[name]?.ctimeMs))
  ));
}

export function selectReusableScopedPageRoutes(routes, pages = {}) {
  return [...new Set(routes || [])].filter((route) => hasSealedScopedFileRecord(pages[route]));
}

export function isReusableScopedPublicationCheckpoint(state) {
  return state?.status === 'complete' && hasSealedScopedFileRecord(state.publication);
}

export function isReusableScopedSourceCaptureRecord(record, pipelineVersion) {
  return Boolean(
    record?.pipelineVersion
    && record.pipelineVersion === pipelineVersion
    && record.captureEvidenceVersion === SCOPED_SOURCE_CAPTURE_EVIDENCE_VERSION
  );
}

export function canAdoptScopedSourceCapture(record, currentPipelineVersion) {
  // Adoption still passes through loadVerifiedScopedSourceCapture, which checks
  // the current capture contract, sealed content hashes, route and source URL.
  // Build-only code changes must not force a fresh browser capture.
  return Boolean(
    typeof currentPipelineVersion === 'string'
    && currentPipelineVersion.length > 0
    && record?.captureEvidenceVersion === SCOPED_SOURCE_CAPTURE_EVIDENCE_VERSION
  );
}

export function reusableRecordedThreeDGate(sourceRecord, route) {
  const gate = sourceRecord?.featureGates?.threeD;
  if (!gate || gate.feature !== 'three-d-configurator' || gate.route !== route) return null;
  if (gate.evidenceVersion !== THREE_D_GATE_EVIDENCE_VERSION) return null;
  if (!Array.isArray(gate.evidence)) return null;
  if (gate.open === true) {
    return gate.status === 'open' && gate.evidence.length > 0 ? gate : null;
  }
  return gate.open === false && gate.status === 'closed' && gate.evidence.length === 0 ? gate : null;
}

export function scopedScopeIdentity(scope) {
  const semanticScope = { ...scope };
  delete semanticScope.browserMode;
  const scopeKey = digest(JSON.stringify([semanticScope, CAPTURE_CONTRACT_VERSION]));
  const acceptedScopeKeys = new Set([scopeKey]);
  for (const browserMode of ['headed-persistent', 'headless-persistent', 'private-desktop-persistent']) {
    acceptedScopeKeys.add(digest(JSON.stringify([{ ...semanticScope, browserMode }, CAPTURE_CONTRACT_VERSION])));
  }
  return { scopeKey, acceptedScopeKeys: [...acceptedScopeKeys] };
}
async function publishedFiles(project) {
  const base = path.join(project, 'dist');
  const entries = await fs.readdir(base, {recursive: true, withFileTypes: true});
  return entries.filter(entry => entry.isFile())
    .map(entry => path.relative(project, path.join(entry.parentPath, entry.name))).sort();
}

export function buildScopedViewportPlan(route) {
  return {
    sourceCaptureArgs: ['--project-cwd', `--route=${route}`, '--viewport=desktop'],
    pageComparisonViewports: Object.keys(fidelityViewports),
    siteComparisonArgs: ['--project-cwd'],
    sourceInteractionViewports: ['desktop', 'mobile'],
  };
}

export function expectedScopedFidelityCells(routeCount) {
  return Math.max(0, Number(routeCount) || 0) * Object.keys(fidelityViewports).length;
}

export function selectScopedResponsiveRoutes(routes, limit = 8) {
  const candidates = [...new Set(routes || [])];
  const selected = [];
  const selectedSet = new Set();
  const take = (predicate) => {
    const route = candidates.find((candidate) => !selectedSet.has(candidate) && predicate(candidate));
    if (!route) return;
    selected.push(route);
    selectedSet.add(route);
  };
  take((route) => route === '/' || /\/[a-z]{2}\/[a-z]{2}\.html(?:\?|$)/i.test(route));
  take((route) => /^\/[a-z-]+\/?$/i.test(route) && !/^\/(?:blog|news|search|account|login)(?:\/|$)/i.test(route));
  take((route) => /^\/\d+.*\.html(?:\?|$)/i.test(route) || /\/products\/[^/]+\.html(?:\?|$)/i.test(route));
  take((route) => /^\/(?:blog|news)(?:\/|$)/i.test(route) || /\/(?:blog|news)\//i.test(route));
  take((route) => /(?:about|company|showroom|contact)/i.test(route));
  take((route) => /(?:^|\/)(?:search)(?:\.|\/|\?|$)/i.test(route));
  take((route) => /(?:^|\/)(?:account|login|sign-in)(?:\.|\/|\?|$)/i.test(route));
  take((route) => /(?:design|menu|navigation)/i.test(route));
  for (const route of candidates) {
    if (selected.length >= limit) break;
    if (!selectedSet.has(route)) {
      selected.push(route);
      selectedSet.add(route);
    }
  }
  return selected.slice(0, Math.max(0, limit));
}

export async function restoreRouteManifests(project, routes, {replayRoot}={}) {
  const targetRoot = resolveProjectReplayRoot(project, replayRoot);
  await fs.mkdir(targetRoot,{recursive:true});
  for (const mobile of [false, true]) {
    const manifest = {};
    for (const route of routes) {
      const filename = scopedRouteFilename(route);
      manifest[route] = filename;
    }
    await save(path.join(targetRoot, mobile ? 'routes-mobile.json' : 'routes.json'), manifest);
  }
}
async function codeVersion(lane,scope,project) {
  const hash=createHash('sha256').update(JSON.stringify(scope));
  for (const folder of ['scripts','src/import-core','src/import-foundation']) {
    const base=path.join(lane,folder);
    for (const file of (await fs.readdir(base,{recursive:true})).filter(f=>f.endsWith('.mjs')).sort()) {
      hash.update(folder+'/'+file).update(await fs.readFile(path.join(base,file)));
    }
  }
  if (scope.localInteractionRuntime) hash.update(await fs.readFile(path.join(project,'src/interactive/runtime.js')));
  return hash.digest('hex');
}

export async function prepareExactStoreFallbackCandidate({project, route}={}) {
  if (!project || !/^\/ww\/en\/store-locator\/[^/?#]+\.html$/.test(String(route || ''))) return null;
  const batch = await prepareStoreFallbackBatchFromProject({
    project,
    remainingRoutes: [route],
    protectedRoutes: [route],
  });
  return batch.routes[route] || null;
}

export function sourceCaptureRetryExitCodes() {
  // capture-rendered-golden owns its bounded capture attempts. Restarting the
  // whole child here multiplies the same deterministic failure.
  return [];
}

function child(script,args,options) {
  return new Promise((resolve,reject)=>{
    const proc=spawn(process.execPath,[script,...args],{...options,windowsHide:true,stdio:'inherit'});
    proc.once('error',reject);
    proc.once('exit',(code,signal)=>{
      if (code===0) return resolve();
      const error=Error(path.basename(script)+' exited '+(code??signal));
      error.childExitCode=code;
      error.childSignal=signal;
      error.childScript=script;
      reject(error);
    });
  });
}

function abnormalChildTermination(error) {
  if (error?.childSignal) return true;
  const code=error?.childExitCode;
  return code===-1 || code===4294967295 || (process.platform!=='win32' && code===255);
}

export async function runChildWithRecovery(script,args,options,{
  retryAbnormalExitOnce=false,
  retryExitCodesOnce=[],
  retryDelayMs=1000,
  onRetry,
}={}) {
  const retryableExitCodes = new Set(retryExitCodesOnce);
  const attempts=retryAbnormalExitOnce || retryableExitCodes.size ? 2 : 1;
  for (let attempt=1;attempt<=attempts;attempt+=1) {
    try {
      return await child(script,args,options);
    } catch(error) {
      if (options?.signal?.aborted) throw options.signal.reason || error;
      const abnormal = abnormalChildTermination(error);
      const retryableExit = retryableExitCodes.has(error?.childExitCode);
      if (attempt===attempts || (!abnormal && !retryableExit)) throw error;
      const evidence={
        attempt,
        nextAttempt:attempt+1,
        script:path.basename(script),
        exitCode:error.childExitCode,
        signal:error.childSignal,
        reason:abnormal ? 'abnormal child termination' : 'retryable child exit',
      };
      await onRetry?.(evidence);
      if (retryDelayMs>0) await new Promise((resolve,reject)=>{
        const timer=setTimeout(resolve,retryDelayMs);
        options?.signal?.addEventListener('abort',()=>{
          clearTimeout(timer);
          reject(options.signal.reason || Error('Child retry aborted'));
        },{once:true});
      });
    }
  }
}
async function withPreview(scripts,project,env,action,{signal}={}) {
  signal?.throwIfAborted();
  const proc=spawn(process.execPath,[path.join(scripts,'serve.mjs'),'--port','0'],{
    cwd:project,env:{...env,HOST:'127.0.0.1'},windowsHide:true,stdio:['ignore','pipe','inherit'],signal});
  try {
    const origin=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('Preview failed to start')),15000);
      let output='';
      proc.stdout.on('data',chunk=>{
        output+=chunk;
        const url=output.match(/MATBOX_POC_SERVER (http:\/\/127\.0\.0\.1:\d+)\s/);
        if (url) {clearTimeout(timeout);resolve(url[1]);}
      });
      proc.once('error',error=>{clearTimeout(timeout);reject(error);});
      proc.once('exit',()=>{clearTimeout(timeout);reject(Error('Preview exited'));});
      signal?.addEventListener('abort',()=>{
        clearTimeout(timeout);
        reject(signal.reason || Error('Preview aborted'));
      },{once:true});
    });
    await action(origin,signal);
  } finally {
    if (proc.pid && proc.exitCode===null && proc.signalCode===null) {
      await new Promise(resolve=>{proc.once('exit',resolve);proc.kill();});
    }
  }
}

export function buildScopedCaptureEnvironment({ baseEnv = process.env, project, browserPath, scope, candidate, privateDesktopLauncher }) {
  const env = {
    ...baseEnv,
    HOST: '127.0.0.1',
    MATBOX_CHROMIUM_PATH: browserPath,
    MATBOX_SOURCE_URL: scope.sourceUrl,
    MATBOX_IMPORT_PLATFORM: 'web',
    MATBOX_DIST_DIR: candidate,
    MATBOX_WORKERS: '1',
    MATBOX_RESUME: '0',
    MATBOX_READ_ONLY_INTERACTIONS: '1',
  };
  if (scope.browserMode === 'headed-persistent') {
    throw new Error('Visible browser automation is forbidden; use private desktop isolation');
  }
  if (scope.browserMode === 'private-desktop-persistent') {
    env.MATBOX_CAPTURE_HEADLESS = '0';
    env.MATBOX_CAPTURE_PRIVATE_DESKTOP = '1';
    env.MATBOX_PRIVATE_DESKTOP_LAUNCHER = privateDesktopLauncher;
    env.MATBOX_CAPTURE_PROFILE_ROOT = path.join(project, 'artifacts');
    env.MATBOX_CAPTURE_PROFILE_DIR = path.join(env.MATBOX_CAPTURE_PROFILE_ROOT, 'isolated-chrome-source');
  }
  return env;
}

export function classifySourceResponse(response) {
  const contentType = String(response?.headers?.get?.('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    return { kind: 'html', contentType, extension: '.html' };
  }
  if (contentType === 'application/pdf') {
    return { kind: 'document', contentType, extension: '.pdf' };
  }
  const extension = ({
    'application/json': '.json',
    'application/xml': '.xml',
    'text/xml': '.xml',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
  })[contentType] || '.bin';
  return { kind: 'resource', contentType: contentType || 'application/octet-stream', extension };
}

async function persistNonHtmlSource(project, route, sourceUrl, response, classification) {
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error(`Empty ${classification.kind} response for ${sourceUrl}`);
  if (classification.contentType === 'application/pdf' && buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error(`Invalid PDF response for ${sourceUrl}`);
  }
  const sha256 = digest(buffer);
  const relativeFile = `artifacts/scoped-run/documents/${sha256}${classification.extension}`;
  const target = path.join(project, relativeFile);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.access(target);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, buffer, { flag: 'wx' });
      await fs.rename(temp, target);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  return {
    route,
    sourceUrl,
    kind: classification.kind,
    contentType: classification.contentType,
    byteLength: buffer.length,
    sha256,
    file: relativeFile,
  };
}

export async function loadVerifiedScopedSourceCapture({project, route, scope, authoredFallback=null}) {
  const audit = 'artifacts/full-site-audit';
  const filename = scopedRouteFilename(route);
  const slug = filename.slice(6, -5);
  const expectedUrl = new URL(route, scope.sourceUrl).href;
  const files = [];
  const pageStyles = [];
  const discoveredRoutes = new Set();
  let redirect = null;
  let externalRedirect = null;
  let finalUrl = null;
  try {
    const authored = authoredFallback?.evidenceRole === AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE;
    if (authored && authoredFallback.replayRoot !== AUTHORED_FALLBACK_REPLAY_ROOT) {
      throw new Error('Authored fallback replay root is invalid');
    }
    const replayRelativeRoot = authored ? authoredFallback.replayRoot : 'src/replay';
    for (const view of ['desktop']) {
      const prefix = `${audit}/golden/${slug}-${view}`;
      const replay = `${replayRelativeRoot}/${view === 'mobile' ? filename.replace('.html', '-mobile.html') : filename}`;
      const metadataFile = `${prefix}.json`;
      const screenshotFile = `${prefix}.png`;
      const meta = await read(path.join(project, metadataFile));
      if (authored && meta.evidenceRole !== AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE) {
        throw new Error(`Authored fallback evidence role missing in ${view}`);
      }
      const replaySha256 = digest(await fs.readFile(path.join(project, replay)));
      const screenshotSha256 = digest(await fs.readFile(path.join(project, screenshotFile)));
      const capturedFinalUrl = new URL(meta.sourceUrl);
      const isExternalRedirect = Boolean(
        scope.requiredSourceOrigin && capturedFinalUrl.origin !== scope.requiredSourceOrigin
      );
      if (meta.contentHashes?.replaySha256 !== replaySha256
        || meta.contentHashes?.screenshotSha256 !== screenshotSha256
        || !isReusableCaptureMetadata(meta, {
        route,
        sourceUrl: isExternalRedirect ? capturedFinalUrl.href : expectedUrl,
        replaySha256,
        screenshotSha256,
      })) throw Error(`Unsealed or stale ${view} source evidence`);
      const readiness = meta.metadata.visualReadiness;
      if (meta.route !== route
        || (!authored && meta.metadata.navigationStatus !== 200)
        || !readiness.fontsReady
        || readiness.pendingStylesheets
        || readiness.failedStylesheets
        || readiness.uncapturedStylesheets) {
        throw Error(`Source resources not ready in ${view}`);
      }
      if (isExternalRedirect) {
        const metadataUrl = new URL(meta.metadata?.url);
        const mainDocumentUrl = new URL(meta.metadata?.mainDocument?.url);
        if (capturedFinalUrl.protocol !== 'https:'
          || capturedFinalUrl.username
          || capturedFinalUrl.password
          || metadataUrl.href !== capturedFinalUrl.href
          || mainDocumentUrl.origin !== capturedFinalUrl.origin
          || meta.metadata?.mainDocument?.status !== 200
          || meta.metadata?.mainDocument?.mime !== 'text/html') {
          throw Error(`Invalid external redirect evidence in ${view}`);
        }
        const observedExternalRedirect = {
          requestedRoute: route,
          requestedUrl: expectedUrl,
          finalUrl: capturedFinalUrl.href,
          finalOrigin: capturedFinalUrl.origin,
        };
        if (externalRedirect && JSON.stringify(externalRedirect) !== JSON.stringify(observedExternalRedirect)) {
          throw Error(`External redirect changed between viewports for ${route}`);
        }
        externalRedirect = observedExternalRedirect;
        files.push(metadataFile, screenshotFile, replay);
        continue;
      }
      if (authored) {
        finalUrl = expectedUrl;
        pageStyles.push({
          route,
          viewport: view,
          status: AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE,
          capturedStylesheets: readiness.capturedStylesheets ?? 0,
          replaySha256: meta.contentHashes.replaySha256,
        });
        files.push(metadataFile, screenshotFile, replay);
        continue;
      }
      const identity = scope.requiredSourceOrigin
        ? requireOfficialDocument(expectedUrl, scope.requiredSourceOrigin, meta, {
          allowSameOriginRedirect: true,
          allowedPathPrefix: scope.routePrefix,
        })
        : {requestedUrl: expectedUrl, finalUrl: meta.sourceUrl, redirected: meta.sourceUrl !== expectedUrl};
      finalUrl = identity.finalUrl;
      if (identity.redirected) {
        const final = new URL(identity.finalUrl);
        redirect = {
          requestedRoute: route,
          requestedUrl: identity.requestedUrl,
          finalRoute: final.pathname + final.search,
          finalUrl: identity.finalUrl,
        };
      }
      pageStyles.push({
        route,
        viewport: view,
        status: 'recovered-and-validated',
        capturedStylesheets: readiness.capturedStylesheets ?? 0,
        replaySha256: meta.contentHashes.replaySha256,
      });
      files.push(metadataFile, screenshotFile, replay);
      for (const linked of classifyScopedLinks(meta.links, meta.sourceUrl, scope).routes) discoveredRoutes.add(linked);
    }
    return {
      files,
      pageStyles,
      discoveredRoutes: [...discoveredRoutes].sort(),
      redirect,
      externalRedirect,
      authoredFallback: authored ? authoredFallback : null,
    };
  } catch (cause) {
    throw new Error(`Source capture cache verification failed for ${route}`, {cause});
  }
}

export async function runScopedProject({plan,scope,probe,sourceFetch=fetch}) {
  const project=plan.inventoryProject, scripts=path.join(plan.laneRoot,'scripts');
  const work='artifacts/scoped-run', candidate=work+'/candidate';
  const audit='artifacts/full-site-audit';
  const checkpoint=path.join(project,work,'progress.json');
  assertBrowserLaunchAllowed(plan.browserPath);
  for (const dir of [work,audit,'src/replay']) {
    const resolved=path.join(project,dir);
    await fs.mkdir(resolved,{recursive:true});
    if(path.relative(project,await fs.realpath(resolved))!==path.normalize(dir)) throw Error('Redirected project output '+dir);
  }
  const lock=new DatabaseSync(path.join(project,work,'run-lock.sqlite'));
  try { lock.exec('BEGIN IMMEDIATE'); } catch(error) {lock.close();throw Error('Project is already running',{cause:error});}
  const env=buildScopedCaptureEnvironment({
    baseEnv:process.env,
    project,
    browserPath:plan.browserPath,
    scope,
    candidate,
    privateDesktopLauncher:path.join(scripts,'lib','private-desktop-chrome-launcher.ps1'),
  });
  const routeManifestRoot=path.join(project,work,'route-manifest-staging');
  await fs.mkdir(routeManifestRoot,{recursive:true});
  env.MATBOX_ROUTE_MANIFEST_ROOT=routeManifestRoot;
  const run=(script,args=[],extra={},control={})=>child(path.join(scripts,script),args,{
    cwd:project,
    env:{...env,...extra},
    signal:control.signal,
  });
  let state;
  const runStarted = Date.now();
  async function phase(name,route,fn) {
    state.active={name,route,started:new Date().toISOString()};
    await save(checkpoint,state);
    const start=Date.now();
    try {
      if (route && resolvePagePhaseKind(name)) {
        state.pagePhaseTimings ||= {};
        state.pagePhaseTimings[route] ||= [];
        return await runPagePhaseWithBudget({
          phase:name,
          route,
          run:fn,
          onRecord:(record)=>{
            state.pagePhaseTimings[route].push(record);
            if (record.status==='timed-out') {
              console.error('PAGE_PHASE_TIMEOUT '+JSON.stringify(record));
            }
          },
        });
      }
      return await fn({signal:undefined,budgetMs:null});
    } finally {
      state.timingMs[name]=(state.timingMs[name]||0)+Date.now()-start;
    }
  }
  try {
    const version=await codeVersion(plan.laneRoot,scope,project);
    const { scopeKey, acceptedScopeKeys } = scopedScopeIdentity(scope);
    try {state=await read(checkpoint);} catch(error){if(error.code!=='ENOENT')throw error;}
    if (!state || !acceptedScopeKeys.includes(state.scopeKey)) {
      state={scopeKey,source:scope.sourceUrl,pages:{},timingMs:{},created:new Date().toISOString()};
    } else {
      state.scopeKey = scopeKey;
    }
    const inventoryIntact = await intact(project, state.inventory);
    const alreadyPublished = inventoryIntact && isReusableScopedPublicationCheckpoint(state);
    state.version = version;
    state.status='running';state.error=null;state.pid=process.pid;
    let inventory;
    if (inventoryIntact) {
      inventory=await read(path.join(project,audit,'route-inventory.json'));
    } else {
      const home=await phase('source-probe',null,probe);
      if (scope.requiredSourceOrigin) requireOfficialDocument(scope.sourceUrl,scope.requiredSourceOrigin,home);
      if(home.finalUrl!==scope.sourceUrl || (scope.titleIncludes && !home.title?.toLowerCase().includes(scope.titleIncludes.toLowerCase()))) throw Error('Homepage differs from project scope');
      inventory=await phase('route-discovery',null,()=>saveScopedInventory(project,scope,sourceFetch,home.homepageLinks));
    }
    const home=new URL(scope.sourceUrl);
    state.documents ||= {};
    state.sources ||= {};
    state.redirects ||= {};
    state.authoredFallbacks ||= {};
    const authoredFallbackLedger = path.join(project,work,'source-protected-fallbacks.json');
    const persistAuthoredFallbackLedger=async(nextFallback=null)=>{
      if (nextFallback) state.authoredFallbacks[nextFallback.route]=nextFallback;
      if (!Object.keys(state.authoredFallbacks).length) return null;
      await save(authoredFallbackLedger,{
        version:1,
        generatedAt:new Date().toISOString(),
        evidenceRole:AUTHORED_SOURCE_PROTECTED_FALLBACK_ROLE,
        routes:state.authoredFallbacks,
      });
      return authoredFallbackLedger;
    };
    await persistAuthoredFallbackLedger();
    const activeManifestRoot=()=>routeManifestRoot;
    state.featureGates = resetThreeDFeatureGateState(state.featureGates);
    const recordThreeDGate=async(route,files)=>{
      const pageGate=await inspectCapturedThreeDFeatureGate({project,route,files});
      state.featureGates.threeD=mergeThreeDFeatureGate(state.featureGates.threeD,pageGate);
      await save(path.join(project,work,'feature-gates','three-d.json'),state.featureGates.threeD);
      console.log(`3D feature gate ${pageGate.status} for ${route}`);
      return pageGate;
    };
    const queue=new Set([home.pathname+home.search,...inventory.routes].filter((route)=>!state.documents[route]));
    const persistInventory=async()=>{
      inventory.routes=[...queue];inventory.routeCount=queue.size;
      inventory.documents=Object.values(state.documents).sort((left,right)=>left.route.localeCompare(right.route));
      inventory.redirects=Object.values(state.redirects).sort((left,right)=>left.requestedRoute.localeCompare(right.requestedRoute));
      await writeProjectInventory(project,inventory);
      state.inventory = await sealScopedFiles(project, [audit+'/route-inventory.json']);
      await save(checkpoint,state);
    };
    await persistInventory();
    const styles=[];
    const reusable = selectReusableScopedPageRoutes([...queue], state.pages);
    const reusableCheckpoints = new Set(reusable);
    for (const route of queue) {
      if (!reusableCheckpoints.has(route)) delete state.pages[route];
    }
    await restoreRouteManifests(project, reusable,{replayRoot:activeManifestRoot()});
    for (const route of reusable) {
      const sourceRecord=state.sources[route];
      const sourceFiles=Object.keys(sourceRecord?.files || {});
      if (!sourceFiles.length) continue;
      const recordedGate=reusableRecordedThreeDGate(sourceRecord,route);
      const pageGate=recordedGate || await recordThreeDGate(route,sourceFiles);
      if (recordedGate) state.featureGates.threeD=mergeThreeDFeatureGate(state.featureGates.threeD,recordedGate);
      state.sources[route]=attachThreeDFeatureGateToSourceRecord(sourceRecord,pageGate);
    }
    await save(path.join(project,work,'feature-gates','three-d.json'),state.featureGates.threeD);
    await save(checkpoint,state);
    if (alreadyPublished && reusable.length === queue.size) {
      state.status = 'complete';
      console.log('Verified existing publication for '+queue.size+' routes');
      return;
    }
    const reusableSet = new Set(reusable);
    const availablePages = new Set(reusable);
    const checkpointVerifiedPage=async({route,files,pageStyles})=>{
      const previous=state.pages[route];
      await phase('page-checkpoint-save',route,async({signal})=>{
        const record={
          ...(await sealScopedFiles(project,files,{signal})),
          styles:pageStyles,
        };
        state.pages[route]=record;
        try {
          await save(checkpoint,state,{signal});
        } catch(error) {
          if (previous) state.pages[route]=previous;
          else delete state.pages[route];
          throw error;
        }
      });
    };
    const pendingStoreRoutes = [...queue].filter((route) => (
      !reusableSet.has(route)
      && /^\/ww\/en\/store-locator\/[^/?#]+\.html$/.test(route)
    ));
    let storeFallbackBatch = { routes: {}, completeness: {}, skipped: [] };
    if (pendingStoreRoutes.length) {
      storeFallbackBatch = await phase('store-fallback-batch-prepare', null, () => prepareStoreFallbackBatchFromProject({
        project,
        remainingRoutes: pendingStoreRoutes,
        authorizedRoutes: pendingStoreRoutes,
      }));
      await save(path.join(project,work,'store-fallback-batch.json'), storeFallbackBatch);
      await save(checkpoint,state);
      console.log(`Prepared ${Object.keys(storeFallbackBatch.routes).length} exact store fallbacks from frozen listing evidence`);
    }
    const verifyAndCheckpointAuthoredFallbacks=async(batch)=>{
      await phase('authored-fallback-batch-comparison',batch[0]?.route || null,({signal})=>withPreview(scripts,project,env,async origin=>{
        const routes=batch.map((item)=>item.route);
        await run('audit-full-site-fidelity.mjs',buildAuthoredFallbackBatchArgs(routes),{MATBOX_LOCAL_ORIGIN:origin},{signal});
        const report=await read(path.join(project,audit,'fidelity/summary.json'));
        const matrix=validateAuthoredFallbackBatchReport({
          report,
          routes,
          viewports:Object.keys(fidelityViewports),
        });
        for (const pending of batch) {
          for (const cell of matrix.byRoute[pending.route]) {
            const output=pending.evidence+'/'+cell.viewport+'.json';
            await save(path.join(project,output),{
              generatedAt:report.generatedAt,
              routeCount:1,
              expectedCells:1,
              testedCells:1,
              passedCells:1,
              failedCells:0,
              errorCells:0,
              authoredFallbackCells:1,
              pass:true,
              results:[cell],
              errors:[],
            });
            pending.files.push(output);
          }
        }
      },{signal}));
      for (const pending of batch) {
        await checkpointVerifiedPage({
          route:pending.route,
          files:pending.files,
          pageStyles:pending.styles,
        });
        console.log('Saved verified authored fallback '+pending.route);
      }
    };
    for (const route of queue) {
      const current=state.pages[route];
      if (reusableSet.has(route)) {
        styles.push(...current.styles);
        console.log('Reused verified page '+route);
        continue;
      }
      delete state.pages[route];
      const selected='--route='+route, filename=scopedRouteFilename(route);
      const viewportPlan=buildScopedViewportPlan(route);
      const slug=filename.slice(6,-5), evidence=work+'/pages/'+slug;
      let sourceCapture = null;
      if (isReusableScopedSourceCaptureRecord(state.sources[route], version)
        && await intact(project, state.sources[route])) {
        try {
          sourceCapture = await loadVerifiedScopedSourceCapture({
            project,
            route,
            scope,
            authoredFallback:state.sources[route]?.authoredFallback || null,
          });
          console.log('Reused verified source capture '+route);
        } catch {
          delete state.sources[route];
        }
      }
      if (!sourceCapture && canAdoptScopedSourceCapture(state.sources[route], version)) {
        try {
          sourceCapture = await loadVerifiedScopedSourceCapture({
            project,
            route,
            scope,
            authoredFallback:state.sources[route]?.authoredFallback || null,
          });
          console.log('Adopted verified source capture '+route);
        } catch {}
      }
      if (!sourceCapture && state.authoredFallbacks[route]) {
        try {
          sourceCapture=await loadVerifiedScopedSourceCapture({
            project,
            route,
            scope,
            authoredFallback:state.authoredFallbacks[route],
          });
          console.log('Resumed authorized authored fallback '+route);
        } catch {}
      }
      if (!sourceCapture && storeFallbackBatch.routes[route]) {
        const authoredFallback=await phase('source-protected-fallback-prepare',route,()=>prepareSourceProtectedAuthoredFallback({
          project,
          route,
          sourceUrl:new URL(route, home).href,
          fallback:storeFallbackBatch.routes[route],
        }));
        await phase('source-protected-fallback-capture',route,({signal})=>runChildWithRecovery(
          path.join(scripts,'capture-rendered-golden.mjs'),
          buildAuthoredFallbackCaptureArgs(authoredFallback),
          {cwd:project,env,signal},
          {retryAbnormalExitOnce:true},
        ));
        await persistAuthoredFallbackLedger(authoredFallback);
        sourceCapture=await loadVerifiedScopedSourceCapture({
          project,
          route,
          scope,
          authoredFallback,
        });
        console.log(`Saved preclassified authored fallback ${route}`);
      }
      if (!sourceCapture) try {
        await phase('source-capture',route,({signal})=>runChildWithRecovery(
          path.join(scripts,'capture-rendered-golden.mjs'),
          viewportPlan.sourceCaptureArgs,
          {cwd:project,env,signal},
          {
            retryExitCodesOnce:sourceCaptureRetryExitCodes({ exactStoreFallback: storeFallbackBatch.routes[route] || null }),
            onRetry:async evidence=>{
              const recovery={...evidence,phase:'source-capture',route,recordedAt:new Date().toISOString()};
              state.recoveries ||= [];
              state.recoveries.push(recovery);
              await save(checkpoint,state);
              console.warn('CHILD_RECOVERY '+JSON.stringify(recovery));
            },
          },
        ));
        sourceCapture = await loadVerifiedScopedSourceCapture({project, route, scope});
      } catch (captureError) {
        const sourceUrl = new URL(route, home).href;
        let response = null;
        let classification = null;
        try {
          response = await phase('source-classification', route, () => sourceFetch(sourceUrl, {
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
          }));
          classification = classifySourceResponse(response);
        } catch {
          // The browser capture report remains the authority for an exact
          // network-access denial. An authorized store fallback may still be
          // prepared from frozen listing evidence for this one route.
        }
        if (!classification || classification.kind === 'html') {
          let authoredFallback;
          try {
            const exactStoreFallback = await prepareExactStoreFallbackCandidate({ project, route });
            authoredFallback=await phase('source-protected-fallback-prepare',route,()=>prepareSourceProtectedAuthoredFallback({
              project,
              route,
              sourceUrl,
              fallback: exactStoreFallback,
            }));
          } catch {
            throw captureError;
          }
          await phase('source-protected-fallback-capture',route,({signal})=>runChildWithRecovery(
            path.join(scripts,'capture-rendered-golden.mjs'),
            buildAuthoredFallbackCaptureArgs(authoredFallback),
            {cwd:project,env,signal},
            {retryAbnormalExitOnce:true},
          ));
          await persistAuthoredFallbackLedger(authoredFallback);
          sourceCapture=await loadVerifiedScopedSourceCapture({
            project,
            route,
            scope,
            authoredFallback,
          });
          console.log(`Saved authorized authored fallback ${route}`);
        } else {
        const document = await phase('document-capture', route, () => persistNonHtmlSource(
          project,
          route,
          sourceUrl,
          response,
          classification,
        ));
        state.documents[route] = document;
        queue.delete(route);
        await persistInventory();
        await save(checkpoint,state);
        console.log(`Saved source ${classification.kind} ${route} (${classification.contentType}, ${document.byteLength} bytes)`);
        continue;
        }
      }
      const pageThreeDGate=await recordThreeDGate(route,sourceCapture.files);
      state.sources[route] = attachThreeDFeatureGateToSourceRecord({
        pipelineVersion: version,
        captureEvidenceVersion: SCOPED_SOURCE_CAPTURE_EVIDENCE_VERSION,
        ...(await sealScopedFiles(project, sourceCapture.files)),
        styles: sourceCapture.pageStyles,
        discoveredRoutes: sourceCapture.discoveredRoutes,
        redirect: sourceCapture.redirect,
        externalRedirect: sourceCapture.externalRedirect,
        authoredFallback: sourceCapture.authoredFallback,
      }, pageThreeDGate);
      if (sourceCapture.externalRedirect) {
        state.redirects[route] = sourceCapture.externalRedirect;
        state.documents[route] = {
          route,
          sourceUrl: sourceCapture.externalRedirect.requestedUrl,
          kind: 'external-redirect',
          contentType: 'text/html',
          finalUrl: sourceCapture.externalRedirect.finalUrl,
          finalOrigin: sourceCapture.externalRedirect.finalOrigin,
        };
        queue.delete(route);
        await persistInventory();
        await save(checkpoint,state);
        console.log(`Saved external redirect ${route} -> ${sourceCapture.externalRedirect.finalUrl}`);
        continue;
      }
      if (sourceCapture.redirect) {
        state.redirects[route] = sourceCapture.redirect;
        if (!state.documents[sourceCapture.redirect.finalRoute]) queue.add(sourceCapture.redirect.finalRoute);
      } else delete state.redirects[route];
      for (const linked of sourceCapture.discoveredRoutes) if (!state.documents[linked]) queue.add(linked);
      const files = [...sourceCapture.files];
      const pageStyles = sourceCapture.pageStyles;
      await persistInventory();
      await save(checkpoint,state);
      availablePages.add(route);
      await restoreRouteManifests(project, availablePages,{replayRoot:activeManifestRoot()});
      await phase('page-build',route,({signal})=>runChildWithRecovery(
        path.join(scripts,'build.mjs'),
        ['--stage-only','--staging-dir='+candidate,selected],
        {cwd:project,env,signal},
        {
          retryAbnormalExitOnce:true,
          onRetry:async evidence=>{
            const recovery={...evidence,phase:'page-build',route,recordedAt:new Date().toISOString()};
            state.recoveries ||= [];
            state.recoveries.push(recovery);
            await save(checkpoint,state);
            console.warn('CHILD_RECOVERY '+JSON.stringify(recovery));
          },
        },
      ));
      const pageReport=await read(path.join(project,candidate,'component-library/component-report.json'));
      const editable=await read(path.join(project,candidate,'component-library/editable-contract-audit.json'));
      if (!editable.pass || pageReport.reassemblyFailureCount || !pageReport.componentCount) throw Error('Page component/schema verification failed on '+route);
      const structural=evidence+'/components.json';
      await save(path.join(project,structural),{pageReport,editable});files.push(structural);
      if (sourceCapture.authoredFallback) {
        const pending={
          route,
          files,
          styles:pageStyles,
          evidence,
          viewports:viewportPlan.pageComparisonViewports,
        };
        styles.push(...pageStyles);
        await verifyAndCheckpointAuthoredFallbacks([pending]);
        console.log('Completed authored fallback audit and checkpoint '+route);
        continue;
      }
      await phase('page-comparison',route,({signal})=>withPreview(scripts,project,env,async origin=>{
        for (const view of viewportPlan.pageComparisonViewports) {
          await run('audit-full-site-fidelity.mjs',['--project-cwd',selected,'--viewport='+view],{MATBOX_LOCAL_ORIGIN:origin},{signal});
          const result=await read(path.join(project,audit,'fidelity/summary.json'));
          const isAuthoredFallback=Boolean(sourceCapture.authoredFallback);
          if (!result.pass
            || result.testedCells!==1
            || (!isAuthoredFallback && result.minimumSimilarity<0.95)
            || (isAuthoredFallback && result.authoredFallbackCells!==1)) {
            throw Error(`${isAuthoredFallback ? 'Authored fallback acceptance' : 'Visual comparison'} failed on ${route}`);
          }
          const output=evidence+'/'+view+'.json';await save(path.join(project,output),result);files.push(output);
        }
      },{signal}));
      await checkpointVerifiedPage({route,files,pageStyles});
      styles.push(...pageStyles);
      console.log('Saved verified page '+route);
    }
    await restoreRouteManifests(project, availablePages,{replayRoot:activeManifestRoot()});
    await save(path.join(project,audit,'recovery/stylesheets/recovery-ledger.json'),{pages:styles,scope:scope.sourceUrl});
    await phase('site-build',null,()=>run('build.mjs',['--stage-only','--staging-dir='+candidate]));
    const site=await read(path.join(project,candidate,'UNVERIFIED-STAGING.json'));
    if (site.failedGates.length) throw Error('Site staging gates: '+site.failedGates.join(', '));
    await phase('site-comparison',null,()=>withPreview(scripts,project,env,async origin=>{
      const viewportPlan=buildScopedViewportPlan(home.pathname+home.search);
      await run('audit-full-site-fidelity.mjs',viewportPlan.siteComparisonArgs,{MATBOX_LOCAL_ORIGIN:origin});
      const report = await read(path.join(project,audit,'fidelity/summary.json'));
      const expectedCells = expectedScopedFidelityCells(queue.size);
      if (!report.pass || report.testedCells !== expectedCells || report.minimumSimilarity < 0.95) {
        throw Error('Final site failed visual comparison across all configured viewports');
      }
    }));
    const closure=audit+'/published-route-closure.json';
    await phase('route-closure',null,()=>run('audit-published-route-closure.mjs',['--site',candidate,'--output',closure]));
    const representativeResponsiveRoutes = selectScopedResponsiveRoutes([...queue].sort(), 8);
    const responsiveRouteFile = work+'/responsive-representative-routes.json';
    await save(path.join(project,responsiveRouteFile),representativeResponsiveRoutes);
    await phase('responsive',null,()=>run('audit-responsive-layout.mjs',[
      '--project-cwd',
      '--route-file='+path.join(project,responsiveRouteFile),
    ]));
    const responsiveReportPath = path.join(project,audit,'responsive-layout.json');
    const responsiveReport = await read(responsiveReportPath);
    if (!responsiveReport.pass || representativeResponsiveRoutes.length === 0) {
      throw Error('Shared responsive runtime validation failed');
    }
    responsiveReport.sharedRuntimeValidation = {
      pass: true,
      representativeRoutes: representativeResponsiveRoutes,
      requiredViewports: ['desktop','mobile'],
    };
    await save(responsiveReportPath,responsiveReport);
    await phase('controls',null,()=>run('audit-all-interactions.mjs',['--project-cwd']));
    const viewportPlan=buildScopedViewportPlan(home.pathname+home.search);
    for (const view of viewportPlan.sourceInteractionViewports) await phase('interaction-'+view,null,()=>run('audit-source-local-interactions.mjs',['--viewport='+view],{MATBOX_INTERACTION_WORKERS:'1'}));
    const registry=await read(path.join(project,candidate,'component-library/component-registry.json'));
    await phase('component-mutations',null,()=>run('verify-representative-component-mutations.mjs',['--project-cwd'],{MATBOX_SAMPLE_COMPONENTS:String(registry.components.length)}));
    await phase('compile-evidence',null,()=>run('compile-verification-evidence.mjs',['--project-cwd','--stage='+candidate,'--route-closure='+closure]));
    await phase('verified-build',null,()=>run('build.mjs'));
    state.publication = await sealScopedFiles(project, await publishedFiles(project));
    state.status='complete';state.active=null;
  } catch(error) {
    if (state) {state.status='blocked';state.error=String(error.message);}
    throw error;
  } finally {
    try {
      if (state) {
        state.totalRunMs = (state.totalRunMs || 0) + Date.now() - runStarted;
        state.pid=null;state.updated=new Date().toISOString();await save(checkpoint,state);
      }
    } finally {lock.close();}
  }
}
