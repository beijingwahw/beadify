'use strict';
/* Disposable rollout of two genuinely generated asset trees. */
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {appendFile,cp,mkdtemp,readFile,rm}=require('node:fs/promises');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {tmpdir}=require('node:os');
const path=require('node:path');
const playwright=require('playwright');
const {pdfPageStreams}=require('./pdf-structure.js');
const root=path.resolve(process.env.BEADIFY_OFFLINE_REPO||path.join(__dirname,'..'));
const baseline=process.env.BEADIFY_OFFLINE_BASELINE==='1'||process.env.BEADIFY_STALE_BASELINE==='1';
const kind=process.env.BEADIFY_ROLLOUT_KIND||'stale';
const fault=process.env.BEADIFY_ROLLOUT_ASSET||'brands';
const archiveNames=['advisor-sample-worker','advisor-sample','opaque-multigrid-area'];
assert.ok(['brands','intake-shell','paper-guide-sc','exact-pixel-grid','app-cloud','photo-format','app','app-silhouette','app-portable','app-assembly','app-export','paper-export-worker','guarded-appearance','contour-stencil-model','contour-stencil-search','contour-stencil-worker','matte-rim','png-default-poster','jpeg-hdr-profile','pdfwriter','renderer','style',...archiveNames].includes(fault));
const asset=fault==='style'?'/css/style.css':'/js/'+fault+'.js';
assert.ok(['stale','missing'].includes(kind));
const engine=process.env.BEADIFY_ENGINE||'chromium';
const originOutage=process.env.BEADIFY_ORIGIN_OUTAGE==='1';
const compactPaper=process.env.BEADIFY_COMPACT_PAPER_ROLLOUT==='1';
const contentType={'.html':'text/html; charset=UTF-8','.js':'text/javascript; charset=UTF-8','.css':'text/css; charset=UTF-8',
  '.jpg':'image/jpeg','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
const cacheName=text=>text.match(/const CACHE = '([^']+)'/)[1];
async function update(p){
  return p.evaluate(async()=>{
    const reg=await navigator.serviceWorker.getRegistration();
    const state=new Promise(resolve=>{
      const listen=()=>{
        const worker=reg.installing;
        if(!worker)return;
        const settle=()=>{if(['installed','activating','activated','redundant'].includes(worker.state))resolve(worker.state)};
        worker.addEventListener('statechange',settle);settle();
      };
      reg.addEventListener('updatefound',listen,{once:true});
      window.setTimeout(()=>resolve('timeout'),20000);
    });
    await reg.update();return state;
  });
}
const keys=p=>p.evaluate(()=>window.caches.keys());
async function pdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
async function activate(p,name,expected=null){
  try{
    await p.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();r.waiting?.postMessage({type:'SKIP_WAITING'})});
  }catch(e){if(!/Execution context was destroyed/.test(String(e)))throw e}
  await p.waitForFunction(async ({name,expected})=>{
    const values=await window.caches.keys();
    return !values.includes(name)&&(!expected||(values.includes(expected)&&values.includes('non-beadify-fixture')));
  },{name,expected},{timeout:30000});
}
async function main(){
  const temp=await mkdtemp(path.join(tmpdir(),'beadify-stale-fixture-'));
  const prior=path.join(root,'public'),latest=path.join(temp,'public');
  const actual=process.env.BEADIFY_ACTUAL_ROLLOUT;
  await cp(actual?path.join(path.resolve(actual),'public'):prior,latest,{recursive:true});
  if(!actual){
    // Both A and B are internally coherent. Only B calls its newly exported
    // catalogue field, which is absent from the real previous-release body.
    await appendFile(path.join(latest,'js/brands.js'),'\nexport const fixtureCatalogueGeneration = 2;\n');
    await appendFile(path.join(latest,'js/app.js'),"\nimport {fixtureCatalogueGeneration} from './brands.js';\nif (fixtureCatalogueGeneration !== 2) throw new Error('catalogue mismatch');\n");
    if(fault!=='brands')await appendFile(path.join(latest,'.'+asset),'\n/* fixtureExtraRelease: next */\n');
    execFileSync(process.execPath,[path.join(root,'tools/bump-version.js'),'--public',latest]);
  }
  if(compactPaper)assert.ok(actual&&!baseline&&fault==='pdfwriter');
  if(actual&&kind==='stale'){
    // Identical previous bytes are a valid required resource, not a stale fault.
    // Use a real known-different predecessor or the controlled synthetic pair.
    const oldBody=await readFile(path.join(prior,'.'+asset));
    const newBody=await readFile(path.join(latest,'.'+asset));
    if(oldBody.equals(newBody)){
      await rm(temp,{recursive:true,force:true});
      throw new Error('real stale fixture has identical bytes: '+asset+'; choose a different predecessor or a missing fault');
    }
  }
  const oldName=cacheName(await readFile(path.join(prior,'sw.js'),'utf8')),newName=cacheName(await readFile(path.join(latest,'sw.js'),'utf8'));
  assert.notEqual(oldName,newName);
  let release='prior',staleRequests=0,missingOptional=0,outage=false;
  const server=createServer(async(req,res)=>{
    if(outage){res.writeHead(503,{'cache-control':'no-store'});res.end('fixture: origin outage');return}
    const u=new URL(req.url,'http://127.0.0.1'),blocked=release==='partial'&&u.pathname===asset;
    const stale=blocked&&kind==='stale';
    const dir=release==='prior'||stale?prior:latest;
    const file=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));
    if(!file.startsWith(dir+path.sep)){res.writeHead(404);res.end();return}
    if(blocked&&kind==='missing'){staleRequests++;res.writeHead(503,{'cache-control':'no-store'});res.end('missing required asset');return}
    if(release==='complete'&&u.pathname==='/assets/og-default.png'){missingOptional++;res.writeHead(503);res.end('optional image');return}
    try{
      const bytes=await readFile(file);if(stale)staleRequests++;
      res.writeHead(200,{'cache-control':'no-store','content-type':contentType[path.extname(file)]||'application/octet-stream'});res.end(bytes);
    }catch(e){res.writeHead(404);res.end('no such file')}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const ctx=await browser.newContext({viewport:{width:320,height:568},acceptDownloads:true,reducedMotion:'reduce'});
    const offline=async value=>{if(originOutage)outage=value;else await ctx.setOffline(value)};
    const origin='http://127.0.0.1:'+server.address().port+'/';
    let p=await ctx.newPage();await p.goto(origin);
    await p.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:30000});
    await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
    if(compactPaper){
      assert.equal(await p.locator('#paperSingle').count(),0,'verified predecessor has its original booklet only');
      await p.locator('#mbControls').click();
      await p.locator('#beadPresets [data-val="29"]').click();
      await p.waitForFunction(()=>{const a=window.BeadifyApp;return a.state.gridW===29&&a.state.gridH===29&&!a._pendingJob&&!a._genQueued;});
      if(await p.locator('#mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
    }
    const before=await p.evaluate(()=>[...window.BeadifyApp.state.result]);const paper=await pdf(p);
    await p.evaluate(()=>window.caches.open('non-beadify-fixture'));
    await p.locator('#mbControls').click();await p.locator('#saveLocalBtn').click();
    await p.getByText('已保存到本地画廊',{exact:true}).waitFor();await p.keyboard.press('Escape');
    release='partial';const state=await update(p);assert.ok(staleRequests>0,'the partial content was requested');
    if(baseline){
      assert.ok(['installed','activating','activated'].includes(state),state);await activate(p,oldName);
      await offline(true);await p.reload({waitUntil:'domcontentloaded'});
      assert.equal(await p.evaluate(()=>!!window.BeadifyApp),false);
      console.log(engine+' 320: accepted '+kind+' '+fault+', then the actual offline workbench did not boot.');
      return;
    }
    assert.equal(state,'redundant',state);assert.ok((await keys(p)).includes(oldName));
    const priorShell=await readFile(path.join(prior,'index.html'),'utf8');
    const priorUrl=['app','intake-shell','style'].includes(fault)?[...priorShell.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map(m=>'/'+m[1]).find(url=>url.startsWith(asset+'?')):asset;
    assert.ok(priorUrl);
    const cacheDigest=(page,name,url)=>page.evaluate(async ({name,url})=>{
      const hit=await (await window.caches.open(name)).match(url);
      if(!hit)return null;
      const digest=await window.crypto.subtle.digest('SHA-256',await hit.arrayBuffer());
      return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    },{name,url});
    const sha=b=>createHash('sha256').update(b).digest('hex');
    // Linux WebKit can serve an exact installed lazy asset via its controlling
    // worker in a forced origin outage even when the Window CacheStorage view
    // reports no entry. Require real uncached fetch bytes in that particular
    // condition; keep the direct storage assertion for other engines/modes.
    const candidateDigest=(page,name,url)=>engine==='webkit'&&originOutage?
      page.evaluate(async path=>{
        const response=await fetch(path,{cache:'reload'});
        if(!response.ok)return null; // fixture origin always returns 503 while this runs
        const digest=await window.crypto.subtle.digest('SHA-256',await response.arrayBuffer());
        return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
      },url):cacheDigest(page,name,url);
    let priorBytes=null;
    try{priorBytes=await readFile(path.join(prior,'.'+asset))}
    catch(error){if(error.code!=='ENOENT')throw error}
    assert.equal(await cacheDigest(p,oldName,priorUrl),priorBytes?sha(priorBytes):null,
      'the still-active release keeps its own exact file or never had this new optional module');
    await offline(true);await p.reload({waitUntil:'domcontentloaded'});
    await p.locator('#esRestore').click();await p.locator('#resultActions').waitFor({timeout:30000});
    assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp.state.result]),before);
    assert.deepEqual(await pdf(p),paper,'same real paper PDF while the good release remains installed');
    if(compactPaper)assert.equal(await p.locator('#paperSingle').count(),0,'stale writer cannot expose a mixed edition');
    await offline(false);release='complete';const accepted=await update(p);
    assert.ok(['installed','activating','activated'].includes(accepted),accepted);assert.ok(missingOptional>0);
    await activate(p,oldName,newName);
    // Returning offline opens a clean tab. The existing tab is allowed to
    // reload itself on controllerchange and can otherwise abort a competing
    // explicit reload in Firefox before this test reaches the restore step.
    await p.close();
    await offline(true);p=await ctx.newPage();await p.goto(origin,{waitUntil:'domcontentloaded'});
    await p.locator('#esRestore').click();await p.locator('#resultActions').waitFor({timeout:30000});
    assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp.state.result]),before);assert.deepEqual(await pdf(p),paper);
    if(actual){
      if(['paper-export-worker','guarded-appearance','contour-stencil-model','contour-stencil-search','contour-stencil-worker','matte-rim','png-default-poster','jpeg-hdr-profile','pdfwriter'].includes(fault))assert.equal(await candidateDigest(p,newName,asset),
        sha(await readFile(path.join(latest,'.'+asset))),'full offline release includes the exact required module: '+fault);
      const worker=await readFile(path.join(latest,'sw.js'),'utf8');
      const lazy=JSON.parse(worker.match(/const RELEASE_ADVISOR = (\[[^\n]+\]);/)[1]);
      assert.ok(lazy.length>=archiveNames.length);
      const contour=worker.match(/const RELEASE_CONTOUR = (\[[^\n]+\]);/);
      for(const key of [...lazy,...(contour?JSON.parse(contour[1]):[])]){
        const filename=key.slice(2);
        assert.equal(await candidateDigest(p,newName,'/'+filename),sha(await readFile(path.join(latest,filename))),
          'the full real offline release has exact deferred '+filename+' bytes');
      }
    }
    if(compactPaper){
      const id=k=>p.locator('#'+k),actualDownload=async()=>{
        const waiting=p.waitForEvent('download');waiting.catch(()=>{});
        await id('paperDownload').click();const d=await waiting;
        return {name:d.suggestedFilename(),pages:pdfPageStreams(await readFile(await d.path()))};
      };
      await id('paperOptionsBtn').click();await id('paperScale').check();
      assert.equal(await id('paperSingle').isChecked(),false);
      const regular=await actualDownload();
      await id('paperOptionsBtn').click();await id('paperSingle').check();
      const sheet=await actualDownload();
      assert.equal(regular.name,'beadify-boards-29x29-5mm.pdf');
      assert.equal(sheet.name,'beadify-boards-29x29-5mm-single-page.pdf');
      assert.equal(regular.pages.length,2);assert.equal(sheet.pages.length,1);
      const pegNumbers=stream=>Array.from(stream.matchAll(/ Tm \((\d+)\) Tj/g),m=>m[1]);
      const table=pegNumbers(sheet.pages[0]);assert.equal(table.length,841);
      assert.deepEqual(table,pegNumbers(regular.pages[1]));
      assert.match(sheet.pages[0],/50 mm vertical/);
      console.log(JSON.stringify({engine,controlledOriginOutage:originOutage,unchangedBookletDuringRollout:true,actualNewSingleSheet:true,exactPegNumbers:table.length}));
    }
    console.log(engine+' 320 ('+(originOutage?'simulated origin-wide 503':'browser offline')+'): received '+kind+' '+fault+' and kept the good release; complete verified version adopted despite missing optional image; offline chart and PDF byte-identical at every gate.');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
