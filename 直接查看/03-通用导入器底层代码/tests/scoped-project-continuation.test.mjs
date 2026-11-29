import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

test('scoped import continues past inventory, seals pages, resumes and executes site gates', {
  skip:process.env.MATBOX_TEST_ISOLATED_CHROME!=='1'
}, async t => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(),'scoped-continuation-test-'));
  const entry = fileURLToPath(new URL('../scripts/run-20-minute-pipeline.mjs',import.meta.url));
  const pages=['/en/home.html','/en/chairs.html','/en/design.html'];
  const scopeFile = path.join(project,'import-scope.json');
  let blocked=true;
  const server=http.createServer((req,res)=>{
    if (req.url==='/en/sitemap.xml') return res.writeHead(200,{'Content-Type':'text/xml'}).end('<urlset>'+pages.slice(0,2).map(r=>'<url><loc>'+r+'</loc></url>').join('')+'</urlset>');
    const page=pages.indexOf(req.url);
    if (page<0) return res.writeHead(404).end();
    if (page===1 && blocked) return res.writeHead(403,{'Content-Type':'text/html'}).end('<title>Access denied</title>Access denied');
    const title=['Catalogue','Chairs','Design'][page];
    const links=Array.from({length:10},(_,i)=>'<a href="'+pages[(page+1)%pages.length]+'">Collection '+i+'</a>').join('');
    res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html><head><title>'+title+'</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:16px Arial}main{padding:16px}a{display:block;margin:6px}</style></head><body><main><section class="collection"><h1>'+title+'</h1><p>Furniture catalogue.</p>'+links+'</section></main></body></html>');
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  await fs.writeFile(scopeFile,JSON.stringify({sourceUrl:origin+pages[0],sitemapUrl:origin+'/en/sitemap.xml',routePrefix:'/en/',titleIncludes:'Catalogue'}));
  const launch=()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[entry,'--platform=web','--project='+project,origin+pages[0]],{
      windowsHide:true,env:process.env,stdio:'inherit'});
    child.once('error',reject);child.once('exit',resolve);
  });
  const progress=async()=>JSON.parse(await fs.readFile(path.join(project,'artifacts/scoped-run/progress.json'),'utf8'));
  console.log('Test project:',project);
  assert.notEqual(await launch(),0);
  const first=await progress();
  assert.equal(first.status,'blocked');
  assert.deepEqual(Object.keys(first.pages),[pages[0]],first.error);
  // A new runner build must revalidate the assembled site without recapturing verified pages.
  first.version = 'previous-runner-build';
  await fs.writeFile(path.join(project,'artifacts/scoped-run/progress.json'),JSON.stringify(first));
  blocked=false;
  assert.equal(await launch(),0);
  const final=await progress();
  assert.equal(final.status,'complete');
  for (const route of Object.keys(first.pages)) assert.deepEqual(final.pages[route],first.pages[route]);
  assert.deepEqual(Object.keys(final.pages),pages);
  await fs.access(path.join(project,'dist','component-library','page-identity-registry.json'));
  assert.equal(await launch(),0);
  const replayed = await progress();
  assert.deepEqual(replayed.timingMs,final.timingMs);
  assert.deepEqual(replayed.publication,final.publication);
  await fs.rm(project,{recursive:true,force:true});
});
