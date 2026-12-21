/* global window, HTMLCanvasElement, crypto */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {byId}=require('../public/js/brands.js');
const {makePortableChart}=require('../public/js/portable-chart.js');
const pw=require('playwright');
const env=process.env,origin=env.BEADIFY_URL||'http://127.0.0.1:32551/';
const engine=env.BEADIFY_ENGINE||'chromium',width=+(env.BEADIFY_WIDTH||320);
const fixture=env.BEADIFY_PAPER_SWITCH_A,old=env.BEADIFY_RASTER_EXPECT_OLD==='1';
const id=(p,key)=>p.locator('#'+key),hash=b=>createHash('sha256').update(b).digest('hex');
function makeB(){
  const w=51,h=50,brand='mix:manman+youken',b=byId(brand),tier=b.tiers(true)[0],palette=b.buildPalette(tier,true);
  const colors=['manman','youken'].map(v=>palette.findIndex(e=>e.brand===v));
  assert.ok(colors.every(i=>i>=0));
  const indices=Int32Array.from({length:w*h},(_,i)=>colors[(i+Math.floor(i/w))%2]);
  const data=makePortableChart({indices,w,h,mode:'basic',token:{brand,tier,nospec:true},palette});
  return {name:'local-synthetic-raster-B.beadify',mimeType:'application/octet-stream',buffer:Buffer.from(data)};
}
async function mobileTools(p,open){
  if(width===320&&((await id(p,'mbControls').getAttribute('aria-expanded'))==='true')!==open)
    await id(p,'mbControls').click();
}
async function open(p,file){
  await mobileTools(p,false);
  await id(p,'portableOpen').click();await id(p,'portableInput').setInputFiles(file);
  await id(p,'portablePreview').waitFor();await id(p,'portableApply').click();await id(p,'resultActions').waitFor();
}
async function holdEncoder(p){
  await p.evaluate(()=>{
    const orig=HTMLCanvasElement.prototype.toBlob;
    window.paperRasterPause={armed:true,pending:null};
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      const state=window.paperRasterPause;
      if(!state.armed||this.width<200||this.height<200)return orig.call(this,callback,...args);
      state.armed=false;
      HTMLCanvasElement.prototype.toBlob=orig;
      return orig.call(this,b=>{state.pending=()=>callback(b)},...args);
    };
  });
}
async function release(p){await p.evaluate(()=>window.paperRasterPause.pending());}
const file=async d=>({name:d.suggestedFilename(),bytes:await fs.readFile(await d.path())});
async function png(p){
  const [d]=await Promise.all([p.waitForEvent('download',{timeout:90000}),id(p,'exportPngBtn').click()]);return file(d);
}
async function configurePrint(p){
  await p.evaluate(()=>{
    window.testPrintReceipts=[];window.testPrintFailure=null;
    const printBlobs=new Map(),create=URL.createObjectURL,revoke=URL.revokeObjectURL;
    URL.createObjectURL=function(blob){const key=create.call(URL,blob);printBlobs.set(key,blob);return key;};
    URL.revokeObjectURL=function(key){printBlobs.delete(key);return revoke.call(URL,key);};
    // Force the application's own inline browser path. Keep its normal image
    // readiness promise, then prevent the system print dialog at the boundary.
    window.open=()=>null;
    const app=window.BeadifyApp,original=app._printWhenReady;
    app._printWhenReady=function(win,...args){
      win.print=()=>{};
      return original.call(this,win,...args).then(async()=>{
        try{
          const doc=win.document,img=doc.querySelector('img');
          const meta=doc.querySelector('.meta').textContent,legend=doc.querySelector('table').innerText;
          const imageDimensions=[img.naturalWidth,img.naturalHeight];
          // The application allows blob images but restricts fetch. Inspect the
          // original native Blob before its ordinary lifetime ends.
          const png=await printBlobs.get(img.src).arrayBuffer();
          const digest=await crypto.subtle.digest('SHA-256',png);
          const bytes=[png.byteLength,Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')];
          window.testPrintReceipts.push({meta,legend,imageDimensions,bytes});
        }catch(e){window.testPrintFailure=String(e);}
        finally{win.print=()=>{};}
      });
    };
  });
}
async function printReceipt(p,n){
  await p.waitForFunction(n=>window.testPrintReceipts.length>n||window.testPrintFailure,n,{timeout:30000});
  assert.equal(await p.evaluate(()=>window.testPrintFailure),null);
  const result=await p.evaluate(n=>window.testPrintReceipts[n],n);
  assert.ok(result.imageDimensions.every(n=>n>0),'the real print image finished decoding');
  return result;
}
async function print(p){
  const n=await p.evaluate(()=>window.testPrintReceipts.length);
  await mobileTools(p,true);
  await id(p,'printBtn').click();
  const result=await printReceipt(p,n);
  await mobileTools(p,false);
  return result;
}
async function main(){
  assert.ok(fixture&&new URL(origin).hostname==='127.0.0.1');
  assert.equal(hash(await fs.readFile(fixture)),'616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0');
  const b=await pw[engine].launch({executablePath:engine==='chromium'?env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width,height:width===320?568:900},...(width===320&&engine!=='firefox'?{hasTouch:true,isMobile:true}:{}),
      acceptDownloads:true,reducedMotion:'reduce'});
    const p=await c.newPage(),errors=[],external=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>!!window.BeadifyApp?.renderer,null,{timeout:30000});
    p.on('request',r=>{if(!r.url().startsWith(new URL(origin).origin+'/')&&!r.url().startsWith('blob:')&&r.url()!=='about:blank')external.push(r.url())});
    await open(p,fixture);await configurePrint(p);
    const normal=await png(p),plainPrint=await print(p);
    assert.equal(normal.name,'beadify-192x128-medium.png');
    assert.match(plainPrint.meta,/192×128.*35 块.*模式 medium/);
    const bInput=makeB();
    await holdEncoder(p);
    const waiting=p.waitForEvent('download',{timeout:90000});
    await id(p,'exportPngBtn').click();await p.waitForFunction(()=>!!window.paperRasterPause.pending);
    await open(p,bInput);await release(p);
    const late=await file(await waiting);
    assert.deepEqual(late.bytes,normal.bytes,'the original PNG body retains the actual original pixels');
    assert.equal(late.name,old?'beadify-51x50-basic.png':normal.name);
    const expectedB=await png(p),printB=await print(p);
    assert.notDeepEqual(expectedB.bytes,normal.bytes);
    assert.equal(expectedB.name,'beadify-51x50-basic.png');assert.match(printB.meta,/51×50.*4 块.*模式 basic/);
    await open(p,fixture);await holdEncoder(p);
    const n=await p.evaluate(()=>window.testPrintReceipts.length);
    await mobileTools(p,true);
    await id(p,'printBtn').click();await p.waitForFunction(()=>!!window.paperRasterPause.pending);
    await open(p,bInput);await release(p);
    const latePrint=await printReceipt(p,n);
    assert.deepEqual({...latePrint,meta:plainPrint.meta},plainPrint,'picture and palette rows stay A even if metadata drifts');
    if(old)assert.match(latePrint.meta,/51×50.*4 块.*模式 basic.*MARD/);
    else assert.equal(latePrint.meta,plainPrint.meta);
    assert.deepEqual(await png(p),expectedB,'the next PNG stays B and behaves exactly as before');
    assert.deepEqual(await print(p),printB);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log(JSON.stringify({engine,width,lateName:late.name,aPng:hash(normal.bytes),bPng:hash(expectedB.bytes),
      actualPrintMeta:latePrint.meta,normalPrintMeta:plainPrint.meta,bodyMatches:true}));
  }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
