/* global window, document, performance, requestAnimationFrame, navigator */
'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {pdfPageStreams:pages}=require('./pdf-structure.js');
const pw=require('playwright');
const {performance:nodePerf}=require('node:perf_hooks');
const e=process.env,url=e.BEADIFY_URL, engine=e.BEADIFY_ENGINE||'chromium';
const width=Number(e.BEADIFY_WIDTH||320), kind=e.BEADIFY_REPLACEMENT_SIZE||'small';
const baseline=e.BEADIFY_REPLACEMENT_REFERENCE==='1', expected=!baseline&&e.BEADIFY_REPLACEMENT_WORKER==='1'&&kind==='large';
const mode=e.BEADIFY_REPLACEMENT_MODE||'guard';
const source=e.BEADIFY_PAPER_SWITCH_A||'/tmp/beadify-off-thread-paper/zinnia-192x128.beadify';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fileHash='616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0';
const q=(p,id)=>p.locator('#'+id);
const frames=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
function deadline(p){return Promise.race([p,new Promise((_,reject)=>{
  const t=setTimeout(()=>reject(Error('actual replacement did not reach its pause')),20000);t.unref();
})]);}
async function bytes(d){
  const f=await d,b=await readFile(await f.path());return {name:f.suggestedFilename(),hash:hash(b),bytes:b.length,ops:pages(b)};
}
async function paperState(p,edits){
  return p.evaluate(n=>{
    const a=window.BeadifyApp,{result,gridW:w}=a.state,b=a.renderer.BOARD_SIZE,available=new Map(a.getColorCounts());
    const unique=new Set(),all=[];
    // The measured charts are actual photo-derived fixed fixtures. Only the
    // subsequent user interactions edit them; these reads select safe coordinates.
    for(let i=0;i<result.length&&all.length<n;i++){
      const v=result[i],x=i%w,y=Math.floor(i/w),id=Math.floor(y/b)*Math.ceil(w/b)+Math.floor(x/b)+1;
      if(v<0||unique.has(id)||available.get(v)<4)continue;
      if(y%b===b-1||x%b===b-1)continue;
      unique.add(id);available.set(v,available.get(v)-1);all.push({x:x+1,y:y+1,id});
    }
    return all;
  },edits);
}
async function choose(p,{x,y}){
  const field=async (id,value)=>{
    const a=q(p,id);await a.fill(String(value));await a.press('Tab');
  };
  await field('cellEditX',x);await field('cellEditY',y);
  await q(p,'cellEditColor').selectOption('-1');await q(p,'cellEditApply').click();
}
async function paper(p,id,max=90000){
  const start=nodePerf.now();
  const pend=p.waitForEvent('download',{timeout:max}).then(async download=>{
    const wall=+(nodePerf.now()-start).toFixed(1);
    return {...await bytes(download),wall};
  });
  pend.catch(()=>{});
  await q(p,id).click();return pend;
}
async function run(){
  assert.equal(new URL(url).hostname,'127.0.0.1');
  assert.ok(['large','small'].includes(kind)&&['guard','exact','blocked','offline','timing'].includes(mode));
  const edits=kind==='large'?17:1;
  const b=await pw[engine].launch({executablePath:engine==='chromium'?e.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width,height:width===320?568:900},acceptDownloads:true,reducedMotion:'reduce',
      hasTouch:width===320,isMobile:width===320&&engine!=='firefox',serviceWorkers:mode==='offline'?'allow':'block'});
    try{
      await c.addInitScript(()=>{
        const trace={workers:0,papers:0,layouts:[],clickToFrame:null,workerOrigin:null};
        window.replacementTrace=trace;
        const Native=window.Worker;
        window.Worker=new Proxy(Native,{construct(target,args,newTarget){
          const worker=Reflect.construct(target,args,newTarget);
          if(String(args[0]).includes('/paper-export-worker.js')){
            trace.workers++;trace.workerOrigin=new URL(args[0]).origin;
            worker.addEventListener('message',msg=>{if(msg.data?.type==='paper')trace.papers++});
          }
          return worker;
        }});
        window.holdReplacementMain=()=>{
          const original=window.Response.prototype.arrayBuffer;
          window.Response.prototype.arrayBuffer=function(...args){
            window.Response.prototype.arrayBuffer=original;
            const run=()=>original.apply(this,args);
            return new Promise((resolve,reject)=>{window.releaseReplacementMain=()=>run().then(resolve,reject)});
          };
        };
        window.observeReplacement=()=>{
          const handler=event=>{
            if(event.target.closest?.('#cellEditReplacementBtn')){
              const t=performance.now();
              requestAnimationFrame(()=>requestAnimationFrame(()=>{trace.clickToFrame=performance.now()-t}));
            }
          };
          document.addEventListener('click',handler,{once:true,capture:true});
          if(!window.PerformanceObserver?.supportedEntryTypes?.includes('longtask'))return;
          const observer=new window.PerformanceObserver(notes=>trace.layouts.push(...notes.getEntries().map(x=>x.duration)));
          observer.observe({entryTypes:['longtask']});
          window.finishReplacementMeasure=()=>{
            trace.layouts.push(...observer.takeRecords().map(x=>x.duration));observer.disconnect();
          };
        };
      });
      const p=await c.newPage(),errors=[],bad=[],downloads=[];
      p.on('pageerror',x=>errors.push(x.message));
      p.on('request',r=>{
        const u=new URL(r.url()),origin=new URL(url).origin;
        if((u.origin!==origin&&!r.url().startsWith('blob:'))||
          (u.pathname.startsWith('/api/')&&r.method()!=='GET'))bad.push({path:u.pathname,method:r.method()});
      });
      p.on('download',f=>downloads.push(f.suggestedFilename()));
      await p.goto(url);
      if(mode==='offline')await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
      if(kind==='large'){
        assert.equal(hash(await readFile(source)),fileHash);
        await q(p,'portableOpen').click();await q(p,'portableInput').setInputFiles(source);
        await q(p,'portablePreview').waitFor();await q(p,'portableApply').click();
      }else await q(p,'esSample').click();
      await q(p,'resultActions').waitFor({timeout:90000});
      const coordinates=await paperState(p,edits+1);
      assert.equal(coordinates.length,edits+1);
      await q(p,'paperOptionsBtn').click();await q(p,'paperFormat').selectOption('letter');
      await q(p,'paperMono').check();await q(p,'paperScale').check();await q(p,'paperPitch').fill('2.6');
      const full=await paper(p,'paperDownload');assert.match(full.name,/-letter-mono-2.6mm\.pdf$/);
      await q(p,'paperOverlay').waitFor({state:'hidden'});
      await q(p,'diagramToolsSummary').click();
      await q(p,'cellEditBtn').click();
      for(let i=0;i<edits;i++)await choose(p,coordinates[i]);
      const before=await p.evaluate(()=>({...window.replacementTrace}));
      const btn=q(p,'cellEditReplacementBtn');
      await btn.scrollIntoViewIfNeeded();
      assert.ok(await btn.evaluate(b=>b.getBoundingClientRect().height>=44));
      let restore=()=>{},abortCount=0;
      if(mode==='offline')await c.setOffline(true);
      if(mode==='blocked')await p.route('**/js/paper-export-worker.js',r=>{abortCount++;return r.abort()});
      try{
        if(mode==='guard'){
          let seen,pause;
          if(expected){
            const reached=new Promise(r=>{seen=r});
            const held=new Promise(r=>{restore=r});
            await p.route('**/js/paper-export-worker.js',async r=>{seen();await held;await r.continue()},{times:1});
            pause=()=>deadline(reached);
          }else{
            await p.evaluate(()=>window.holdReplacementMain());
            restore=()=>p.evaluate(()=>window.releaseReplacementMain());
            pause=()=>p.waitForFunction(()=>!!window.releaseReplacementMain);
          }
          await btn.focus();await p.keyboard.press('Enter');await pause();await frames(p);
          const focus=await p.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
          assert.equal(focus,baseline?'BODY':'cellEditReplacementBtn');
          if(e.BEADIFY_REPLACEMENT_SCREEN)await p.screenshot({path:e.BEADIFY_REPLACEMENT_SCREEN});
          if(!baseline){
            assert.equal(await btn.getAttribute('aria-disabled'),'true');
            assert.equal(await btn.getAttribute('aria-busy'),'true');
            assert.equal(await btn.evaluate(b=>b.disabled),false);
          }
          await p.keyboard.press('Enter');
          await choose(p,coordinates[edits]);
          await restore();restore=()=>{};
          await p.waitForFunction(()=>!window.BeadifyApp._paperFileBusy&&document.getElementById('toast').textContent.includes('未下载旧替换页'));
          assert.equal(downloads.length,1,'a PDF for the stale PEG snapshot never downloads');
          assert.equal(await btn.getAttribute('aria-busy'),null);
          assert.equal(await btn.evaluate(b=>b.disabled),false);
        }
        if(mode==='timing'&&engine==='chromium'&&e.BEADIFY_REPLACEMENT_CPU==='4'){
          const s=await c.newCDPSession(p);await s.send('Emulation.setCPUThrottlingRate',{rate:4});
        }
        if(mode==='timing')await p.evaluate(()=>window.observeReplacement());
        const out=await paper(p,'cellEditReplacementBtn');
        if(mode==='timing'){
          await frames(p);await p.evaluate(()=>window.finishReplacementMeasure?.());
        }
        assert.match(out.name,/-letter-mono-2.6mm-replacement\.pdf$/);
        const printed=out.ops.map(s=>/Td \(BOARD (\d+)\/\d+ - cols/.exec(s)?.[1]).filter(Boolean).map(Number);
        assert.deepEqual(printed,coordinates.slice(0,edits+(mode==='guard'?1:0)).map(row=>row.id));
        assert.equal(downloads.length,2);assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
        const after=await p.evaluate(()=>({...window.replacementTrace}));
        const workers=mode==='guard'?2:1;
        assert.equal(after.workers-before.workers,expected?workers:0,'use worker only for many selected pages');
        assert.equal(after.papers-before.papers,expected&&mode!=='blocked'?workers:0);
        assert.equal(abortCount,expected&&mode==='blocked'?1:0);
        if(expected)assert.equal(after.workerOrigin,new URL(url).origin);
        console.log(JSON.stringify({engine,width,baseline,kind,mode,full:full.hash,pdf:out.hash,length:out.bytes,
          printed,wall:out.wall,clickToFrame:after.clickToFrame,longTasks:after.layouts,workers:after.workers-before.workers,
          completed:after.papers-before.papers,abortCount}));
      }finally{await restore();}
    }finally{await c.close();}
  }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
