'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const pw=require('playwright');
const base=process.env.BEADIFY_BASE_URL,next=process.env.BEADIFY_URL;
const root=process.env.BEADIFY_FULL_PAPER_FIXTURES;
const engine=process.env.BEADIFY_ENGINE||'chromium';
const mode=process.env.BEADIFY_FULL_PAPER_TEST||'exact';
const expect=process.env.BEADIFY_FULL_PAPER_EXPECT==='1';
const choice=process.env.BEADIFY_FULL_PAPER_SCENE;
const pitch=process.env.BEADIFY_FULL_PAPER_PITCH;
const blockReference=process.env.BEADIFY_FULL_PAPER_SAME_BUILD==='1';
const sha=b=>createHash('sha256').update(b).digest('hex');
const cases={
  earth:{w:256,h:256,digest:'634fff50f77ea2ccd8db43db557948b1acc5937b983fc9e74be81085e3e02115',file:'earth-256.beadify'},
  zinnia:{w:192,h:128,paper:'letter',pitch:'5.5',digest:'616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0',file:'zinnia-192x128.beadify'},
  small:{w:48,h:48},
};
const ms=x=>Math.round(x*10)/10;
function state(p){
  return p.evaluate(()=>{
    const s=window.BeadifyApp.state;return {w:s.gridW,h:s.gridH,grid:[...s.result]};
  });
}
async function trial(browser,url,id,arm){
  const opts={...cases[id]};
  if(opts.paper&&pitch)opts.pitch=pitch;
  const nativeOffline=mode==='offline'&&arm===1;
  const ctx=await browser.newContext({viewport:{width:320,height:568},acceptDownloads:true,reducedMotion:'reduce',
    serviceWorkers:nativeOffline?'allow':'block'});
  try{
    await ctx.addInitScript(({accelerate,disableReferencePaper})=>{
      const Native=window.Worker,entered={requested:0,completed:0,deadline:0};
      window.documentPaperWorkerTrace=entered;
      if(typeof Native==='function')window.Worker=new Proxy(Native,{construct(target,args,newTarget){
        const usesPaper=String(args[0]).includes('/js/paper-export-worker.js');
        if(disableReferencePaper&&usesPaper)throw new Error('only the paper worker is disabled in the reference comparison');
        const instance=Reflect.construct(target,args,newTarget);
        if(usesPaper){
          entered.requested++;
          instance.addEventListener('message',ev=>{if(ev.data?.type==='paper'&&ev.data.bytes instanceof Uint8Array)entered.completed++});
        }
        return instance;
      }});
      if(accelerate){
        const nativeTimer=window.setTimeout;
        window.setTimeout=function(callback,delay,...args){
          if(delay===45000){entered.deadline++;return nativeTimer(callback,70,...args);}
          return nativeTimer(callback,delay,...args);
        };
      }
    },{accelerate:mode==='timeout'&&arm===1,disableReferencePaper:blockReference&&arm===0});
    let p=await ctx.newPage();
    if(nativeOffline){
      await p.goto(url);await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
      // WebKit's setOffline emulator also rejects local File reads. Import
      // the chart first in that engine before turning the page off-line.
      if(engine!=='webkit'){
        await ctx.setOffline(true);await p.close();p=await ctx.newPage();
      }
    }
    await p.goto(url);
    const api=[];
    p.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(r.url());});
    let blocked=0,release;
    if(mode==='blocked'&&arm===1)await p.route('**/js/paper-export-worker.js',r=>{blocked++;return r.abort();});
    if(mode==='timeout'&&arm===1){
      const hold=new Promise(r=>{release=r;});
      await p.route('**/js/paper-export-worker.js',async r=>{
        blocked++;await hold;
        try{await r.continue()}catch(_){/* the real Worker was terminated */}
      });
    }
    let downloads=0;p.on('download',()=>downloads++);
    if(!opts.file)await p.locator('#esSample').click();
    else{
      const file=path.join(root,opts.file);
      assert.equal(sha(await fs.readFile(file)),opts.digest);
      await p.locator('#portableOpen').click();
      await p.locator('#portableInput').setInputFiles(file);
      await p.locator('#portablePreview').waitFor({timeout:45000});
      await p.locator('#portableApply').click();
    }
    await p.locator('#resultActions').waitFor({timeout:90000});
    const grid=await state(p);assert.deepEqual([grid.w,grid.h],[opts.w,opts.h]);
    if(nativeOffline&&engine==='webkit')await ctx.setOffline(true);
    let button='#boardsPdfBtn';
    if(opts.paper){
      await p.locator('#paperOptionsBtn').click();await p.locator('#paperOverlay').waitFor();
      await p.locator('#paperFormat').selectOption(opts.paper);
      await p.locator('#paperMono').check();await p.locator('#paperScale').check();
      await p.locator('#paperPitch').fill(opts.pitch);button='#paperDownload';
    }
    if(!nativeOffline&&engine==='chromium'&&mode==='timing'){
      const s=await ctx.newCDPSession(p);await s.send('Emulation.setCPUThrottlingRate',{rate:4});
    }
    if(engine==='chromium')await p.evaluate(()=>{
      const buffer=[];
      const observer=new window.PerformanceObserver(notes=>buffer.push(...notes.getEntries().map(x=>x.duration)));
      observer.observe({entryTypes:['longtask']});
      window.fullPaperObservedTasks=()=>{
        const last=observer.takeRecords();observer.disconnect();return [...buffer,...last.map(x=>x.duration)];
      };
    });
    const t=performance.now();
    const [download]=await Promise.all([p.waitForEvent('download',{timeout:90000}),p.locator(button).click()]);
    const wall=ms(performance.now()-t),raw=await fs.readFile(await download.path());
    assert.match(raw.subarray(0,8).toString('ascii'),/^%PDF-/);
    const tasks=engine==='chromium'?await p.evaluate(()=>window.fullPaperObservedTasks()):[];
    const trace=await p.evaluate(()=>window.documentPaperWorkerTrace);
    const should=arm===1&&id!=='small'?1:0;
    if(expect)assert.equal(trace.requested,should);
    const fallback=mode==='blocked'||mode==='timeout';
    if(expect&&!fallback)assert.equal(trace.completed,should);
    if(expect&&fallback&&arm===1){assert.equal(trace.completed,0);assert.equal(blocked,1);}
    if(release){
      assert.equal(trace.deadline,1);
      release();
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.equal(downloads,1,'late worker cannot send a second file after the actual fallback');
    }
    const after=await state(p);assert.deepEqual(after,grid);
    assert.deepEqual(api,[]);
    return {engine,id,arm,mode,name:download.suggestedFilename(),pdf:sha(raw),length:raw.length,
      time:wall,mainMax:tasks.length?Math.max(...tasks):0,mainTasks:tasks,used:trace.requested,completed:trace.completed,deadline:trace.deadline,blocked,chart:sha(JSON.stringify(grid))};
  }finally{await ctx.close();}
}
async function run(){
  assert.ok(root&&[base,next].every(u=>new URL(u).hostname==='127.0.0.1'));
  const b=await pw[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    for(const id of choice?[choice]:mode==='timing'?['earth','zinnia']:['earth','zinnia','small']){
      const repeat=mode==='timing'?3:1;
      for(let i=0;i<repeat;i++){
        const rows=[];
        for(const arm of (i%2?[1,0]:[0,1])){
          const row=await trial(b,arm?next:base,id,arm);rows[arm]=row;console.log(JSON.stringify(row));
        }
        for(const k of ['name','pdf','length','chart'])assert.equal(rows[0][k],rows[1][k],engine+' '+id+' '+k);
      }
    }
  }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
