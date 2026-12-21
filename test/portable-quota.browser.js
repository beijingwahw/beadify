'use strict';
const assert=require('node:assert/strict');
const {mkdtemp,readFile,rm,writeFile}=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {pdfPageStreams}=require('./pdf-structure.js');
const pw=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const engine=process.env.BEADIFY_ENGINE||'chromium';
const baseline=process.env.BEADIFY_PORTABLE_QUOTA_BASELINE==='1';
const viewport=Number(process.env.BEADIFY_WIDTH||320);
const key='beadify:assembly:v1';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
const pick=p=>p.locator('#portableOpen').click();
const status=p=>p.locator('#portableStatus').textContent();
const close=p=>p.keyboard.press('Escape');
const advance=p=>p.locator('#asmNext').click();
const doneLabel=(p,n)=>p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' / 29'),n,{timeout:5000});
const saved=p=>p.evaluate(key=>localStorage.getItem(key),key);
const mask=raw=>Object.values(JSON.parse(raw||'{}'))[0]?.done[0]??0;
const logicalPaper=pdf=>pdfPageStreams(pdf).join('\n').split('\n').slice(1).join('\n');
const storageStock=p=>p.evaluate(()=>localStorage.getItem('beadify:stock:v1'));
const errors=[];
function track(p){p.on('pageerror',e=>errors.push(e.message))}
async function getFile(p,selector){
  const [file]=await Promise.all([p.waitForEvent('download',{timeout:35000}),p.locator(selector).click()]);
  return {name:file.suggestedFilename(),data:await readFile(await file.path())};
}
async function openPhoto(p){
  track(p);await p.goto(url);
  await p.locator('#fileInput').setInputFiles({name:'local-fixture-filename.jpg',mimeType:'image/jpeg',buffer:await readFile(photo)});
  await p.locator('#sourceReady').waitFor();
  await p.locator('#boardPlanChoices [data-budget="1"]').click();
  await p.locator(viewport===320?'#mbGenerate':'#esGenerate').click();await p.locator('#resultActions').waitFor({timeout:60000});
}
const start=p=>p.locator('#assemblyBtn').click();
const paper=async p=>(await getFile(p,'#boardsPdfBtn')).data;
async function portable(p,alreadyOpen=false){
  if(!alreadyOpen)await pick(p);
  const out=await getFile(p,'#portableDownload'); const progress=JSON.parse(out.data.toString('utf8')).progress;
  assert.equal(out.name,'Beadify-29x29.beadify');
  assert.equal(out.data.includes('local-fixture-filename'),false);
  assert.equal(out.data.includes('data:image'),false);
  return {...out,progress,info:await status(p)};
}
async function quota(p){
  await p.evaluate(key=>{
    const real=window.Storage.prototype.setItem;
    let attempts=0;
    window.Storage.prototype.setItem=function(k,v){
      if(k===key){attempts++;throw new DOMException('Local storage is full','QuotaExceededError')}
      return real.call(this,k,v);
    };
    window.getAssemblyQuotaAttempts=()=>attempts;
  },key);
}
const attempts=p=>p.evaluate(()=>window.getAssemblyQuotaAttempts());
const samePaper=(a,b)=>assert.deepEqual(a,b,'same document in the original tab');
async function maker(browser){
  const ctx=await browser.newContext({viewport:{width:viewport,height:viewport===320?568:900},acceptDownloads:true,reducedMotion:'reduce'});
  try{
    const a=await ctx.newPage(),b=await ctx.newPage();await openPhoto(a);await openPhoto(b);
    await a.bringToFront();
    const initialPdf=await paper(a),stock=await storageStock(a);
    await start(a);await doneLabel(a,0);await advance(a);await doneLabel(a,1);
    assert.equal(mask(await saved(a)),1);
    await close(a);
    const clean=await portable(a);assert.deepEqual(clean.progress,{board:0,row:1,done:[1]});
    const originalBytes=await saved(a);
    assert.equal(clean.info,'图纸文件已下载。可在另一台设备离线打开。');
    await close(a);await start(a);await doneLabel(a,1);
    await quota(a);
    // Interlocked proof: auto-repeat attempts are pending too. One held
    // deliberate key and one rejected write still rescue exactly one row.
    if(baseline)await advance(a);
    else{
      await a.locator('#asmNext').focus();await a.keyboard.down('Enter');
      for(let i=0;i<4;i++)await a.keyboard.down('Enter');
      await a.keyboard.up('Enter');
    }
    await doneLabel(a,2);
    assert.equal(await saved(a),originalBytes);
    assert.equal(await attempts(a),1);
    await close(a);
    const rescued=await portable(a);
    assert.deepEqual(rescued.progress,{board:0,row:baseline?1:2,done:[baseline?1:3]});
    assert.equal(await attempts(a),1,'download never tries to write local progress');
    assert.equal(await saved(a),originalBytes,'disaster backup is not a mutation of local progress');
    assert.equal(await storageStock(a),stock);
    await close(a);samePaper(await paper(a),initialPdf);
    if(baseline){
      assert.deepEqual(rescued.data,clean.data,'old download quietly exports the prior persisted edition');
      assert.equal(rescued.info,clean.info);
      console.log(engine+' '+viewport+': guide visibly had two rows but file was same one-row edition and status did not tell maker.');
      return {backup:rescued,initialPdf,status:'baseline'};
    }
    assert.match(rescued.info,/包含本标签页尚未写入本机的拼搭进度/);
    // Keep tab A’s guide closed so B’s actual change is read at download.
    await b.bringToFront();await start(b);await doneLabel(b,1);
    await b.locator('#asmNext').focus();await b.keyboard.press('ArrowRight');
    assert.match(await b.locator('#asmRowLabel').textContent(),/^行 3\//);
    await advance(b);await doneLabel(b,2);
    const latest=await saved(b);assert.equal(mask(latest),5);
    await a.bringToFront();const conflict=await portable(a);
    assert.deepEqual(conflict.progress,{board:0,row:3,done:[5]});
    assert.match(conflict.info,/只包含本机较新的进度/);
    assert.equal(await saved(a),latest);
    assert.equal(await attempts(a),1);
    await close(a);await start(a);await doneLabel(a,2);
    // The stored row 3 can be explicitly unconfirmed without treating row 2
    // as done. The failure stays pending and may be carried in a portable file.
    await a.locator('#asmPrev').click();
    assert.match(await a.locator('#asmRowLabel').textContent(),/^行 3\//);
    await a.locator('#asmUnmark').click();await doneLabel(a,1);
    assert.equal(mask(await saved(a)),5);
    const previousAttempts=await attempts(a);
    await close(a);const undo=await portable(a);
    assert.deepEqual(undo.progress,{board:0,row:2,done:[1]});
    assert.match(undo.info,/包含本标签页尚未写入本机的拼搭进度/);
    assert.equal(await attempts(a),previousAttempts);
    await close(a);samePaper(await paper(a),initialPdf);
    return {backup:rescued,initialPdf,clean,result:{latestMask:5,undoneMask:1,originalAndPaperExact:true}};
  }finally{await ctx.close()}
}
// Linux WebKit's emulation hard-disables even the browser's local
// File API and can abort offline page navigation. Use an independently
// enforced local origin outage for that browser rather than falsifying
// the file selection, Service Worker, application or storage APIs.
async function outageOrigin(){
  const target=new URL(url);
  assert.ok(target.protocol==='http:'&&target.hostname==='127.0.0.1','origin-outage simulation accepts loopback HTTP only');
  let offline=false,denied=0;
  const proxy=http.createServer((req,res)=>{
    if(!['GET','HEAD'].includes(req.method)||!req.url.startsWith('/')||req.url.startsWith('//')){
      res.writeHead(400);res.end('local GET or HEAD only');return;
    }
    const upstreamURL=new URL(req.url,target);
    if(upstreamURL.origin!==target.origin){res.writeHead(400);res.end();return;}
    if(offline){denied++;res.writeHead(503,{'cache-control':'no-store'});res.end('local test origin unavailable');return;}
    const upstream=http.request(upstreamURL,{method:req.method,headers:req.headers},r=>{
      res.writeHead(r.statusCode,r.headers);r.pipe(res);
    });
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    req.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+proxy.address().port+'/';
  return {origin,async stopServing(){
    offline=true;
    const status=await new Promise((resolve,reject)=>http.get(origin+'local-gate',r=>{
      r.resume();r.on('end',()=>resolve(r.statusCode));
    }).on('error',reject));
    assert.equal(status,503);assert.ok(denied>0);
  },close(){proxy.closeAllConnections();return new Promise(resolve=>proxy.close(resolve));}};
}
async function recipient(browser,{backup,initialPdf}){
  const ctx=await browser.newContext({viewport:{width:320,height:568},acceptDownloads:true,reducedMotion:'reduce'});
  const dir=await mkdtemp(path.join(os.tmpdir(),'beadify-quota-import-'));
  const simulated=engine==='webkit'?await outageOrigin():null;
  try{
    const page=await ctx.newPage();track(page);await page.goto(simulated?.origin||url);
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:25000});
    if(simulated)await simulated.stopServing();else await ctx.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    const api=[]; page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(r.url())});
    const before=await storageStock(page);
    await pick(page);
    const file=path.join(dir,backup.name);await writeFile(file,backup.data);
    await page.locator('#portableInput').setInputFiles(file);
    try{await page.locator('#portablePreview').waitFor({timeout:7000})}catch(error){
      throw new Error('Local file preview did not open: '+await status(page),{cause:error});
    }
    assert.match(await page.locator('#portableMeta').textContent(),/29 × 29 格.*已确认 2 行/);
    await page.locator('#portableApply').click();
    assert.equal(await page.locator('#sourceCompareBtn').isVisible(),false);
    assert.ok(logicalPaper(await paper(page))===logicalPaper(initialPdf),'all physical vector commands match');
    await start(page);await doneLabel(page,2);
    assert.match(await page.locator('#asmRowLabel').textContent(),/^行 3\//);
    assert.equal(await storageStock(page),before);assert.deepEqual(api,[]);
  }finally{await ctx.close();await simulated?.close();await rm(dir,{recursive:true,force:true})}
}
async function main(){
  const br=await pw[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const report=await maker(br);
    if(!baseline){
      await recipient(br,report);
      console.log(JSON.stringify({engine,viewport,version:br.version(),rescuedRows:2,fileBytes:report.backup.data.length,
        cleanHash:require('node:crypto').createHash('sha256').update(report.clean.data).digest('hex'),...report.result,
        offlineRecipient:engine==='webkit'?'origin-503-reload':'native-offline-reload'}));
    }else console.log('ordinary file sha256 '+require('node:crypto').createHash('sha256').update(report.backup.data).digest('hex'));
    assert.deepEqual(errors,[]);
  }finally{await br.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
