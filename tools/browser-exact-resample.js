/* global window, performance, PerformanceObserver */
'use strict';
/* Optional real-browser A/B of an identical large JPEG through file chooser,
   board plan, worker and result. Start the two revisions on loopback first. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const photo=process.env.BEADIFY_BIG_PHOTO,a=process.env.BEADIFY_BASE_URL,b=process.env.BEADIFY_URL;
if(!photo||!a||!b)throw new Error('Set BEADIFY_BIG_PHOTO, BEADIFY_BASE_URL and BEADIFY_URL.');
const repeat=Number.parseInt(process.env.BEADIFY_REPEATS||'3',10),throttle=+(process.env.BEADIFY_CPU_RATE||'4');
const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)];

async function one(browser,url){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try{
    const page=await context.newPage(),err=[];
    page.on('pageerror',e=>err.push(e.message));
    const client=await context.newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate',{rate:throttle});
    await page.addInitScript(()=>{
      window.__photoLongTasks=[];
      try{new PerformanceObserver(list=>{for(const e of list.getEntries())window.__photoLongTasks.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true})}catch(e){}
    });
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    await picker.setFiles(photo);
    await page.locator('#sourceReady').waitFor({timeout:25000});
    const meta=await page.locator('#sourceReadyMeta').textContent();
    await page.locator('#boardPlanChoices [data-budget="1"]').tap();
    await page.locator('#esGenerate').tap();
    await page.locator('#resultActions').waitFor({timeout:90000});
    const tracked=await page.evaluate(()=>{
      const sample=name=>performance.getEntriesByName(name).at(-1);
      const res=sample('beadify:downsample'),total=sample('beadify:total');
      return {decodeArea:res?.duration,total:total?.duration,
        maxLongTask:Math.max(0,...(window.__photoLongTasks||[]).filter(([at])=>at>=res.startTime&&at<=res.startTime+res.duration).map(([,d])=>d))};
    });
    await page.locator('#sourceCompareBtn').tap();
    const data=await page.locator('#sourceComparePattern').evaluate(canvas=>({w:canvas.width,h:canvas.height,
      bytes:[...canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data]}));
    assert.deepEqual(err,[]);
    assert.ok(tracked.decodeArea>0&&tracked.total>=tracked.decodeArea,'generation instrumentation is live');
    return {...tracked,meta,data};
  }finally{await context.close()}
}
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const all=[[],[]],urls=[a,b];
    let pattern=null;
    for(let i=0;i<repeat;i++)for(let j=0;j<2;j++){
      const side=(i+j)%2,r=await one(browser,urls[side]);all[side].push(r);
      if(pattern)assert.deepEqual(r.data,pattern,'the actual browser chart is unchanged');else pattern=r.data;
      console.log([side?'candidate':'baseline',r.meta,r.data.w+'x'+r.data.h,
        'downsample '+r.decodeArea.toFixed(1),'total '+r.total.toFixed(1),'longest '+r.maxLongTask.toFixed(1)].join(' | '));
    }
    console.log(JSON.stringify({throttle,cases:repeat,grid:[pattern.w,pattern.h],
      median:all.map(rows=>Object.fromEntries(['decodeArea','total','maxLongTask'].map(k=>[k,Math.round(median(rows.map(x=>x[k])))])))}));
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
