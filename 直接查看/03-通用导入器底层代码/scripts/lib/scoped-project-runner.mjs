import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {classifyScopedLinks, saveScopedInventory, writeProjectInventory} from './scoped-route-inventory.mjs';
import {scopedRouteFilename} from './site-inventory.mjs';
import {CAPTURE_CONTRACT_VERSION} from './capture-cache.mjs';
import {fidelityViewports} from './audit-viewports.mjs';
import {assertBrowserLaunchAllowed} from '../../src/import-core/capture/chromium-capture.mjs';

const read = async file => JSON.parse(await fs.readFile(file,'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function save(file, value) {
  const tmp = file+'.'+randomUUID()+'.tmp';
  await fs.mkdir(path.dirname(file),{recursive:true});
  try {
    await fs.writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
    await fs.rename(tmp,file);
  } finally { await fs.rm(tmp,{force:true}); }
}
async function hashes(root, names) {
  const result = {};
  for (const name of names) result[name]=digest(await fs.readFile(path.join(root,name)));
  return result;
}
async function intact(root, record) {
  if (!record?.files || !Object.keys(record.files).length) return false;
  try {
    const current=await hashes(root,Object.keys(record.files));
    return Object.keys(current).every(key=>current[key]===record.files[key]);
  } catch (error) { if (error.code==='ENOENT') return false; throw error; }
}
async function publishedFiles(project) {
  const base = path.join(project, 'dist');
  const entries = await fs.readdir(base, {recursive: true, withFileTypes: true});
  return entries.filter(entry => entry.isFile())
    .map(entry => path.relative(project, path.join(entry.parentPath, entry.name))).sort();
}
async function restoreRouteManifests(project, routes) {
  for (const mobile of [false, true]) {
    const manifest = {};
    for (const route of routes) {
      const filename = scopedRouteFilename(route);
      manifest[route] = mobile ? filename.replace('.html', '-mobile.html') : filename;
    }
    await save(path.join(project, 'src/replay', mobile ? 'routes-mobile.json' : 'routes.json'), manifest);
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
function child(script,args,options) {
  return new Promise((resolve,reject)=>{
    const proc=spawn(process.execPath,[script,...args],{...options,windowsHide:true,stdio:'inherit'});
    proc.once('error',reject);
    proc.once('exit',(code,signal)=>code===0 ? resolve() : reject(Error(path.basename(script)+' exited '+(code??signal))));
  });
}
async function withPreview(scripts,project,env,action) {
  const proc=spawn(process.execPath,[path.join(scripts,'serve.mjs'),'--port','0'],{
    cwd:project,env:{...env,HOST:'127.0.0.1'},windowsHide:true,stdio:['ignore','pipe','inherit']});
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
    });
    await action(origin);
  } finally {
    if (proc.pid && proc.exitCode===null && proc.signalCode===null) {
      await new Promise(resolve=>{proc.once('exit',resolve);proc.kill();});
    }
  }
}

export async function runScopedProject({plan,scope,probe}) {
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
  const env={...process.env,HOST:'127.0.0.1',MATBOX_CHROMIUM_PATH:plan.browserPath,MATBOX_SOURCE_URL:scope.sourceUrl,
    MATBOX_IMPORT_PLATFORM:'web',MATBOX_IMPORT_MODE:plan.mode,MATBOX_DIST_DIR:candidate,MATBOX_WORKERS:'1',MATBOX_RESUME:'0',MATBOX_READ_ONLY_INTERACTIONS:'1'};
  const run=(script,args=[],extra={})=>child(path.join(scripts,script),args,{cwd:project,env:{...env,...extra}});
  let state;
  const runStarted = Date.now();
  async function phase(name,route,fn) {
    state.active={name,route,started:new Date().toISOString()};
    await save(checkpoint,state);
    const start=Date.now();
    try {return await fn();} finally {
      state.timingMs[name]=(state.timingMs[name]||0)+Date.now()-start;
    }
  }
  try {
    const version=await codeVersion(plan.laneRoot,scope,project);
    const scopeKey = digest(JSON.stringify([scope, CAPTURE_CONTRACT_VERSION]));
    try {state=await read(checkpoint);} catch(error){if(error.code!=='ENOENT')throw error;}
    if (!state || state.scopeKey !== scopeKey) {
      state={scopeKey,source:scope.sourceUrl,pages:{},timingMs:{},created:new Date().toISOString()};
    }
    const inventoryIntact = await intact(project, state.inventory);
    const alreadyPublished = inventoryIntact && state.version === version && state.status === 'complete'
      && await intact(project, state.publication);
    state.version = version;
    state.status='running';state.error=null;state.pid=process.pid;
    let inventory;
    if (inventoryIntact) {
      inventory=await read(path.join(project,audit,'route-inventory.json'));
    } else {
      const home=await phase('source-probe',null,probe);
      if(home.finalUrl!==scope.sourceUrl || (scope.titleIncludes && !home.title?.toLowerCase().includes(scope.titleIncludes.toLowerCase()))) throw Error('Homepage differs from project scope');
      inventory=await phase('route-discovery',null,()=>saveScopedInventory(project,scope,fetch,home.homepageLinks));
    }
    const home=new URL(scope.sourceUrl);
    const queue=new Set([home.pathname+home.search,...inventory.routes]);
    const persistInventory=async()=>{
      inventory.routes=[...queue];inventory.routeCount=queue.size;
      await writeProjectInventory(project,inventory);
      state.inventory={files:await hashes(project,[audit+'/route-inventory.json'])};
      await save(checkpoint,state);
    };
    await persistInventory();
    const styles=[];
    const reusable = [];
    for (const route of queue) {
      if (await intact(project, state.pages[route])) reusable.push(route);
      else delete state.pages[route];
    }
    await restoreRouteManifests(project, reusable);
    if (alreadyPublished && reusable.length === queue.size) {
      state.status = 'complete';
      console.log('Verified existing publication for '+queue.size+' routes');
      return;
    }
    const reusableSet = new Set(reusable);
    for (const route of queue) {
      const current=state.pages[route];
      if (reusableSet.has(route)) {
        styles.push(...current.styles);
        console.log('Reused verified page '+route);
        continue;
      }
      delete state.pages[route];
      const selected='--route='+route, filename=scopedRouteFilename(route);
      const slug=filename.slice(6,-5), evidence=work+'/pages/'+slug;
      await phase('source-capture',route,()=>run('capture-rendered-golden.mjs',['--project-cwd',selected,'--viewport=both']));
      const files=[], pageStyles=[];
      for (const view of ['desktop','mobile']) {
        const prefix=audit+'/golden/'+slug+'-'+view;
        const replay='src/replay/'+(view==='mobile'?filename.replace('.html','-mobile.html'):filename);
        const meta=await read(path.join(project,prefix+'.json'));
        const expectedUrl = new URL(route, home).href;
        if (meta.route !== route || meta.sourceUrl !== expectedUrl || meta.metadata.url !== expectedUrl || meta.metadata.navigationStatus !== 200) throw Error('Source capture identity/status failed for '+route);
        const readiness=meta.metadata.visualReadiness;
        if (!readiness.fontsReady || readiness.pendingStylesheets || readiness.failedStylesheets || readiness.uncapturedStylesheets) throw Error('Source resources not ready on '+route);
        pageStyles.push({route,viewport:view,status:'recovered-and-validated',capturedStylesheets:readiness.capturedStylesheets??0,replaySha256:meta.contentHashes.replaySha256});
        files.push(prefix+'.json',prefix+'.png',replay);
        for (const linked of classifyScopedLinks(meta.links,meta.sourceUrl,scope).routes) queue.add(linked);
      }
      await persistInventory();
      await phase('page-build',route,()=>run('build.mjs',['--stage-only','--staging-dir='+candidate,selected]));
      const pageReport=await read(path.join(project,candidate,'component-library/component-report.json'));
      const editable=await read(path.join(project,candidate,'component-library/editable-contract-audit.json'));
      if (!editable.pass || pageReport.reassemblyFailureCount || !pageReport.componentCount) throw Error('Page component/schema verification failed on '+route);
      await phase('page-comparison',route,()=>withPreview(scripts,project,env,async origin=>{
        for (const view of ['desktop','mobile']) {
          await run('audit-full-site-fidelity.mjs',['--project-cwd',selected,'--viewport='+view],{MATBOX_LOCAL_ORIGIN:origin});
          const result=await read(path.join(project,audit,'fidelity/summary.json'));
          if (!result.pass || result.testedCells!==1 || result.minimumSimilarity<0.95) throw Error('Visual comparison failed on '+route);
          const output=evidence+'/'+view+'.json';await save(path.join(project,output),result);files.push(output);
        }
      }));
      const structural=evidence+'/components.json';
      await save(path.join(project,structural),{pageReport,editable});files.push(structural);
      state.pages[route]={files:await hashes(project,files),styles:pageStyles};
      styles.push(...pageStyles);await save(checkpoint,state);
      console.log('Saved verified page '+route);
    }
    await restoreRouteManifests(project, queue);
    await save(path.join(project,audit,'recovery/stylesheets/recovery-ledger.json'),{pages:styles,scope:scope.sourceUrl});
    await phase('site-build',null,()=>run('build.mjs',['--stage-only','--staging-dir='+candidate]));
    const site=await read(path.join(project,candidate,'UNVERIFIED-STAGING.json'));
    if (site.failedGates.length) throw Error('Site staging gates: '+site.failedGates.join(', '));
    await phase('site-comparison',null,()=>withPreview(scripts,project,env,async origin=>{
      await run('audit-full-site-fidelity.mjs',['--project-cwd'],{MATBOX_LOCAL_ORIGIN:origin});
      const report = await read(path.join(project,audit,'fidelity/summary.json'));
      const expectedCells = queue.size * Object.keys(fidelityViewports).length;
      if (!report.pass || report.testedCells !== expectedCells || report.minimumSimilarity < 0.95) {
        throw Error('Final site failed visual comparison across all configured viewports');
      }
    }));
    const closure=audit+'/published-route-closure.json';
    await phase('route-closure',null,()=>run('audit-published-route-closure.mjs',['--site',candidate,'--output',closure]));
    await phase('responsive',null,()=>run('audit-responsive-layout.mjs',['--project-cwd']));
    await phase('controls',null,()=>run('audit-all-interactions.mjs',['--project-cwd']));
    for (const view of ['desktop','mobile']) await phase('interaction-'+view,null,()=>run('audit-source-local-interactions.mjs',['--viewport='+view],{MATBOX_INTERACTION_WORKERS:'1'}));
    const registry=await read(path.join(project,candidate,'component-library/component-registry.json'));
    await phase('component-mutations',null,()=>run('verify-representative-component-mutations.mjs',['--project-cwd'],{MATBOX_SAMPLE_COMPONENTS:String(registry.components.length)}));
    await phase('compile-evidence',null,()=>run('compile-verification-evidence.mjs',['--project-cwd','--stage='+candidate,'--route-closure='+closure]));
    await phase('verified-build',null,()=>run('build.mjs'));
    state.publication = {files: await hashes(project, await publishedFiles(project))};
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
