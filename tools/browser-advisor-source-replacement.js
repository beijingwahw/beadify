/* global window, Worker */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL;
assert.ok(url&&new URL(url).hostname==='127.0.0.1','only local test revision');
const k=(p,key)=>p.locator('#'+key),sha=x=>createHash('sha256').update(x).digest('hex');
async function select(p,name,bytes){
 await k(p,'fileInput').setInputFiles({name,buffer:bytes,mimeType:'image/jpeg'});
 await p.waitForFunction(name=>window.BeadifyApp.state.srcName===name&&!!window.BeadifyApp.state.src,name);
 await k(p,'sourceReady').waitFor();
}
async function print(p){
 await p.locator('#boardPlanChoices [data-budget="1"]').click();
 await k(p,'mbGenerate').click();await k(p,'resultActions').waitFor();
 const values=await p.evaluate(()=>{const a=window.BeadifyApp;
  return {name:a.state.srcName,shape:[a.state.gridW,a.state.gridH],grid:[...a.state.result]};
 });
 const [f]=await Promise.all([p.waitForEvent('download'),k(p,'boardsPdfBtn').click()]);
 return {...values,pdf:sha(await fs.readFile(await f.path()))};
}
(async()=>{
 const large=await fs.readFile(path.join(e.BEADIFY_FROZEN_PHOTOS,'himalayas-original.jpg'));
 const small=await fs.readFile(path.join(__dirname,'..','public','assets','sample-earth.jpg'));
 assert.equal(sha(large),'e8ce1035c7e6764f6bcdaafae60b92ab6ea668d7a44d0a74c11b015462aceb03');
 assert.equal(sha(small),'5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087');
 const engine=e.BEADIFY_ADVISOR_ENGINE||'chromium';
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  let control;
  for(const run of ['control','replace','corrupt']){
   const c=await b.newContext({viewport:{width:390,height:844},isMobile:engine!=='firefox',hasTouch:true,reducedMotion:'reduce',
    acceptDownloads:true,serviceWorkers:'block'});
   try{
    const p=await c.newPage(),outside=[],errors=[];
    p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))outside.push(r.url())});
    let caught,release;
    const arrived=new Promise(r=>{caught=r});
    const pause=new Promise(r=>{release=r});
    if(run!=='control'){
     await c.route('**/js/advisor-sample-worker.js',async route=>{
      caught();await pause;try{await route.continue()}catch(_error){/* page already cancelled this module */}
     });
     await c.addInitScript(()=>{
      window.__replacementAdvisor={sent:0,stopped:0};
      const jobs=new WeakSet(),post=Worker.prototype.postMessage,stop=Worker.prototype.terminate;
      Worker.prototype.postMessage=function(m,...rest){if(m?.targets&&m.data){jobs.add(this);window.__replacementAdvisor.sent++}return post.call(this,m,...rest)};
      Worker.prototype.terminate=function(){if(jobs.has(this))window.__replacementAdvisor.stopped++;return stop.call(this)};
     });
    }
    await p.goto(url,{waitUntil:'domcontentloaded'});await k(p,'esUpload').waitFor();
    if(run==='control'){
     await select(p,'Earth replacement.jpg',small);
     control=await print(p);
    }else{
     try{
      await select(p,'Himalaya starting.jpg',large);
      if(await k(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await k(p,'beginnerToggle').click();
      if(await k(p,'mbControls').getAttribute('aria-expanded')!=='true')await k(p,'mbControls').click();
      await k(p,'scanBtn').click();await k(p,'scanOverlay').waitFor();
      let alarm;
      try{await Promise.race([arrived,new Promise((_,reject)=>{alarm=setTimeout(()=>reject(Error('cold advisor worker did not request its module')),12000)})])}
      finally{clearTimeout(alarm)}
      await p.waitForFunction(()=>window.__replacementAdvisor.sent===1);
      if(run==='corrupt'){
       await k(p,'fileInput').setInputFiles({name:'invalid.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not a jpeg')});
       await p.getByText('图片加载失败，请尝试其他照片',{exact:true}).waitFor();
       const state=await p.evaluate(()=>{const a=window.BeadifyApp;return {busy:!!a._advisorRaster,source:a.state.srcName,
        stopped:window.__replacementAdvisor.stopped,open:!a.el.scanOverlay.hidden}});
       assert.deepEqual(state,{busy:true,source:'Himalaya starting.jpg',stopped:0,open:true},
        'a failed file selection does not evict a valid in-flight analysis');
       release();await k(p,'scanRec').waitFor({timeout:65000});
       await p.keyboard.press('Escape');await k(p,'scanOverlay').waitFor({state:'hidden'});
       if(await k(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
       assert.equal((await print(p)).name,'Himalaya starting.jpg');
      }else{
       await select(p,'Earth replacement.jpg',small);
       const state=await p.evaluate(()=>{const a=window.BeadifyApp;return {busy:!!a._advisorRaster,
        stopped:window.__replacementAdvisor.stopped,open:!a.el.scanOverlay.hidden,initialized:!!a._scanRec,chart:!!a.state.result}});
       if(e.BEADIFY_REPLACEMENT_KNOWN_BASELINE==='1'){
        assert.equal(state.busy,true,'baseline left the previous photo sampling after new source acceptance');
        assert.equal(state.open,true,'baseline left obsolete advisor overlay visible');
        console.log('verified below-existing guard:',JSON.stringify(state));
        await p.keyboard.press('Escape');await k(p,'scanOverlay').waitFor({state:'hidden'});
       }else{
        assert.deepEqual(state,{busy:false,stopped:1,open:false,initialized:false,chart:false});
       }
       release();
       if(await k(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
       assert.deepEqual(await print(p),control,'the new photo exports its own exact chart, not the retired advisor');
      }
     }finally{release()}
    }
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
   }finally{await c.close()}
  }
  console.log(engine,'successful replacement retires the old advisor and prints only the new chart; corrupt replacement preserves the prior photo and its advisor');
 }finally{await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
