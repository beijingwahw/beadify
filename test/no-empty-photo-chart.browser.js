'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium,firefox,webkit}=require('playwright');
const engine=process.env.BEADIFY_EMPTY_BROWSER||'chromium',browserType={chromium,firefox,webkit}[engine];
const baseline=process.env.BEADIFY_EMPTY_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const make=async(p,type)=>Buffer.from(await p.evaluate(type=>{
  const c=document.createElement('canvas');c.width=128;c.height=128;
  const ctx=c.getContext('2d');ctx.fillStyle='#bb3527';
  if(type==='thin')ctx.fillRect(64,0,2,128);
  return c.toDataURL('image/png').split(',')[1];
},type),'base64');
const load=async(p,type)=>{
  await p.locator('#fileInput').setInputFiles({name:type+'.png',mimeType:'image/png',buffer:await make(p,type)});
  await p.waitForFunction(name=>window.BeadifyApp.state.srcName===name, type+'.png');
  await p.locator('#loader').waitFor({state:'hidden'});
};
const print=async(p)=>{
  const [f]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await f.path());
};
const count=p=>p.evaluate(()=>({pegs:[...(window.BeadifyApp.state.result||[])].filter(v=>v>=0).length,
  workers:window.emptyChartJobs,height:window.BeadifyApp.state.gridH, width:window.BeadifyApp.state.gridW}));
(async()=>{
  const b=await browserType.launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of [320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},hasTouch:narrow,isMobile:narrow&&engine!=='firefox',
        acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
      await c.addInitScript(()=>{
        window.emptyChartJobs=0;
        const old=Worker.prototype.postMessage;
        Worker.prototype.postMessage=function(msg,...args){if(msg?.type==='process')window.emptyChartJobs++;return old.call(this,msg,...args)};
      });
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url);
        const fa=p.locator(narrow?'#mbGenerate':'#esGenerate');
        await load(p,'blank');
        await fa.click();
        await p.locator('#loader').waitFor({state:'hidden'});
        if(baseline){
          await p.locator('#resultActions').waitFor();
          assert.deepEqual(await count(p),{pegs:0,workers:1,height:48,width:48});
          assert.match((await print(p)).subarray(0,8).toString(),/^%PDF-/);
          console.log(engine+' '+width+' baseline empty source adopted 0 pegs, dispatched a worker, exported a blank PDF.');
          continue;
        }
        await p.locator('#sourceBuildFeedback').waitFor({timeout:10000});
        assert.deepEqual(await count(p),{pegs:0,workers:0,height:0,width:0});
        assert.equal(await p.locator('#resultActions').isVisible(),false);
        assert.match(await p.locator('#sourceBuildFeedback').textContent(),/没有可排入图纸的格子/);
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-empty-photo.png')});
        await load(p,'thin');
        assert.equal(await p.locator('#sourceBuildFeedback').textContent(),'');
        await p.locator('#boardPlanChoices [data-budget="1"]').click();await fa.click();
        await p.waitForFunction(()=>document.querySelector('#sourceBuildFeedback').textContent.startsWith('29×29 '));
        await p.locator('#loader').waitFor({state:'hidden'});
        assert.deepEqual(await count(p),{pegs:0,workers:0,height:0,width:0});
        await p.locator('#boardPlanChoices [data-budget="4"]').click();await fa.click();
        await p.locator('#resultActions').waitFor({timeout:60000});
        const valid=await count(p),paper=await print(p);
        assert.equal(valid.width,58);assert.equal(valid.height,58);assert.ok(valid.pegs>0);assert.equal(valid.workers,1);
        assert.match(paper.subarray(0,8).toString(),/^%PDF-/);
        if(narrow)await p.locator('#mbControls').click();
        await p.locator('#beadPresets [data-val="29"]').click();
        await p.waitForFunction(()=>document.querySelector('#sourceBuildFeedback').textContent.includes('保留'),null,{timeout:10000}).catch(async e=>{
          console.error(await p.evaluate(()=>({notice:document.querySelector('#sourceBuildFeedback').textContent,cols:window.BeadifyApp.state.beadSize,worker:window.emptyChartJobs,loader:document.querySelector('#loader').hidden})));
          console.error(errors);throw e;
        });
        const last=await count(p);assert.deepEqual(last,valid);
        assert.deepEqual(await print(p),paper,'previous exact paper survives a failed smaller grid');
        assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' actual empty/under-grid alpha rejected without solver; 58×58 recovery '+valid.pegs+' pegs; subsequently smaller size keeps same PDF.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
