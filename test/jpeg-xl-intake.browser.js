'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),pw=require('playwright');
const {createHash}=require('node:crypto');
const env=process.env,engine=env.BEADIFY_JXL_BROWSER||'chromium',baseline=env.BEADIFY_JXL_BASELINE==='1';
const url=env.BEADIFY_URL||'http://127.0.0.1:3000/',id=(p,x)=>p.locator('#'+x);
const folder=path.join(__dirname,'fixtures/jpeg-xl');
const name='extensionless-camera-image';
async function sample(p,b){
 const pdf=id(p,'boardsPdfBtn');
 const[d]=await Promise.all([p.waitForEvent('download'),pdf.click()]);
 const paper=await fs.readFile(await d.path());assert.match(paper.subarray(0,12).toString(),/^%PDF-/);
 const state=await p.evaluate(()=>{
  const app=window.BeadifyApp,s=app.state,c=s.src;
  return {shape:[c.width,c.height,s.gridW,s.gridH],grid:[...s.result],sample:[...app._srcGrid],
   image:[...c.getContext('2d').getImageData(0,0,c.width,c.height).data]};
 });
 if(b)assert.deepEqual({...state,paper},b);
 return {...state,paper};
}
async function generate(p,phone){
 await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,phone?'mbGenerate':'esGenerate').click();
 await id(p,'resultActions').waitFor();
}
async function nativeDecode(p,data){
 return p.evaluate(async b64=>{
  const u=URL.createObjectURL(new Blob([Uint8Array.from(window.atob(b64),c=>c.charCodeAt(0))],{type:'image/jxl'}));
  const img=new window.Image();
  try{img.src=u;await img.decode();return img.naturalWidth===120&&img.naturalHeight===84}
  catch(e){return false}finally{URL.revokeObjectURL(u)}
 },data.toString('base64'));
}
(async()=>{
 const png=await fs.readFile(path.join(folder,'source.png'));
 const bare=await fs.readFile(path.join(folder,'bare.jxl')),box=await fs.readFile(path.join(folder,'container.jxl'));
 const sha=x=>createHash('sha256').update(x).digest('hex');
 assert.equal(sha(bare),'9da6a7734a9e984302b360659cfb3377c2f160c58512fa0f991f564b1c583e49');
 assert.equal(sha(box),'e073520695fd4046c3ec6c4b85eedd82a83d81d9c69d3a2c97bb5a6b2f15ac85');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:env.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const w=+(env.BEADIFY_JXL_WIDTH||320),phone=w===320,offline=env.BEADIFY_JXL_OFFLINE==='1';
  const c=await b.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,serviceWorkers:offline?'allow':'block',acceptDownloads:true});
  try{
   const p=await c.newPage(),errs=[],writes=[];
   p.on('pageerror',e=>errs.push(e.message));p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});
   if(offline){
    await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller);
    await c.setOffline(true);await p.reload({waitUntil:'domcontentloaded'});
    assert.ok(await p.evaluate(()=>!!window.navigator.serviceWorker.controller));
   }
   const native=[await nativeDecode(p,bare),await nativeDecode(p,box)];
   await id(p,'fileInput').setInputFiles({name,mimeType:'image/png',buffer:png});
   await id(p,'sourceReady').waitFor();await generate(p,phone);const first=await sample(p);
   for(const [i,bytes] of [bare,box].entries()){
    await p.locator('#toast.show').waitFor({state:'detached'});
    // Direct file input is the same DOM path used by drag/drop/chooser after
    // OS or clipboard transport leaves an extensionless file generic.
    await id(p,'fileInput').setInputFiles({name,mimeType:'application/octet-stream',buffer:bytes});
    const status=await p.waitForFunction(()=>{
     const a=window.BeadifyApp,node=document.querySelector('#toast');
     if(!a.state.result)return 'accepted';
     if(node.classList.contains('show')&&/没有识别|JPEG XL|图片加载失败/.test(node.textContent))return node.textContent;
     return false;
    });
    const result=await status.jsonValue();
    if(baseline){assert.match(result,/没有识别/);await sample(p,first);continue}
    if(native[i]){assert.equal(result,'accepted');await generate(p,phone);await sample(p,first)}
    else{assert.match(result,/JPEG XL.+JPEG 或 PNG/);await sample(p,first)}
   }
   if(!baseline){
    await p.locator('#toast.show').waitFor({state:'detached'});
    await id(p,'fileInput').setInputFiles({name,mimeType:'application/octet-stream',buffer:bare.subarray(0,5)});
    await p.waitForFunction(()=>document.querySelector('#toast.show')?.textContent.includes('JPEG XL'));
    await sample(p,first);
   }
   assert.deepEqual(writes,[]);assert.deepEqual(errs,[]);
   console.log(engine,b.version(),w,offline?'offline':'online','native direct/box '+native.join('/'),baseline?'baseline refuses type-less files':
    'native inputs retain exact grid, RGBA and PDF; unavailable or truncated decode leaves prior chart exact with format-specific help');
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
