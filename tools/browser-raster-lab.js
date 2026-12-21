/* global document, window, requestAnimationFrame, performance, crypto, Worker, createImageBitmap */
'use strict';
/* Compare existing Canvas readback vs bitmap and typed-array transfer on the
   same browser/CPU fixture. Actual app data is never sent outside loopback. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const photo=process.env.BEADIFY_BIG_PHOTO;
if(!photo)throw new Error('Set BEADIFY_BIG_PHOTO to a large, permitted local photo.');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/',rate=+(process.env.BEADIFY_CPU_RATE||'4');
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const page=await context.newPage();
    const lab=fs.readFileSync(path.join(__dirname,'fixtures','raster-lab-worker.mjs'),'utf8');
    await page.route('**/js/raster-lab-worker.js', route=>route.fulfill({contentType:'application/javascript',body:lab}));
    const client=await context.newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate',{rate});
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    await picker.setFiles(photo);
    await page.locator('#sourceReady').waitFor();
    const rows=await page.evaluate(async ()=>{
      const R=await import('/js/resample.js');
      const digest=async buf=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');
      const alpha=document.createElement('canvas');alpha.width=2320;alpha.height=3072;
      const ac=alpha.getContext('2d',{willReadFrequently:true});
      const color=ac.createLinearGradient(0,0,2320,3072);
      color.addColorStop(0,'rgba(255,20,255,.01)');color.addColorStop(.4,'rgba(69,144,7,.48)');color.addColorStop(1,'rgba(14,23,3,.93)');
      ac.fillStyle=color;ac.fillRect(0,0,2320,3072);
      ac.globalCompositeOperation='destination-out';
      ac.beginPath();ac.ellipse(1000,900,391,273,.3,0,Math.PI*2);ac.fill();
      const worker=new Worker('/js/raster-lab-worker.js',{type:'module'});
      const through=(data,transfer)=>new Promise((resolve,reject)=>{
        worker.onmessage=e=>e.data.error?reject(new Error(e.data.error)):resolve(e.data);
        worker.onerror=reject;worker.postMessage(data,transfer);
      });
      const out=[];
      try{
        for(const [name,cv] of [['uploaded NASA photo',window.BeadifyApp.state.src],['soft synthetic alpha',alpha]]){
          const {width:w,height:h}=cv,gw=29,gh=Math.round(29*h/w);
          const cx=cv.getContext('2d',{willReadFrequently:true});
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const t=performance.now();
          const original=cx.getImageData(0,0,w,h).data,readMain=performance.now()-t;
          const scale=Math.min(1,2048/Math.max(w,h)),cw=Math.round(w*scale),ch=Math.round(h*scale);
          const downsample=R.resampleLinear(original,w,h,cw,ch),grid=R.resampleLinear(downsample,cw,ch,gw,gh);
          const cpuMain=performance.now()-t-readMain;
          const [base,baseGrid]=await Promise.all([digest(original),digest(grid)]);
          const rows=[];
          for(const kind of ['raw','bitmap','bitmap-none']){
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const origin=performance.now();
            const mk=kind==='raw'?cx.getImageData(0,0,w,h).data:
              await (kind==='bitmap'?createImageBitmap(cv):createImageBitmap(cv,{premultiplyAlpha:'none',colorSpaceConversion:'none'}));
            const pageRead=performance.now()-origin;
            const sent=performance.now();
            const result=await through({w,h,gw,gh,kind:kind==='raw'?'raw':'bitmap',
              raw:kind==='raw'?mk:null,bitmap:kind==='raw'?null:mk},[kind==='raw'?mk.buffer:mk]);
            rows.push({kind,pageRead,roundTrip:performance.now()-sent,workerRead:result.readMs,workerSample:result.resampleMs,
              sameRaw:result.digest===base,sameGrid:result.gridDigest===baseGrid});
          }
          out.push({name,w,h,readMain,cpuMain,rows});
        }
      }finally{worker.terminate()}
      return out;
    },null,{timeout:90000});
    for(const row of rows){
      assert.ok(row.rows[0].sameRaw&&row.rows[0].sameGrid,'raw transfer preserves exact pixel and sample data');
      console.log(JSON.stringify(row));
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
