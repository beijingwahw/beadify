'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const {createHash}=require('node:crypto'),{byId}=require('../public/js/brands.js');
const {referenceOf,measure}=require('../tools/photo-bench-metrics.js');
const {inventory}=require('../tools/board-stock-swaps.js');
const {assemblyEffort}=require('../tools/assembly-effort.js');
const {matteRim,compareCutoutAppearance}=require('../public/js/matte-rim.js');
const e=process.env,engine=e.BEADIFY_MOTIF_ENGINE||'chromium',w=+(e.BEADIFY_MOTIF_WIDTH||320),phone=w<550;
const shape=+(e.BEADIFY_MOTIF_BUDGET||1),colorCap=+(e.BEADIFY_MOTIF_COLORS||12);
const photo=e.BEADIFY_MOTIF_PHOTO,probe=e.BEADIFY_MOTIF_PROBE==='1',shortage=e.BEADIFY_MOTIF_SHORTAGE==='1';
const matte=e.BEADIFY_MOTIF_MATTE==='1',keepLegacy=e.BEADIFY_MOTIF_LEGACY==='1';
const baseline=e.BEADIFY_MOTIF_BASELINE==='1',out=e.BEADIFY_MOTIF_PROOF,reference=e.BEADIFY_MOTIF_REFERENCE;
const url=e.BEADIFY_URL||'http://127.0.0.1:3000/',btn=(p,s)=>p.locator('#'+s);
const sha=x=>createHash('sha256').update(x).digest('hex');
async function paper(p){
 const[d]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await d.path());
 assert.match(bytes.subarray(0,12).toString(),/^%PDF-/);return bytes;
}
async function plain(p){
 return p.evaluate(()=>{
  const a=window.BeadifyApp,x=a.state;
  return {grid:[...x.result],w:x.gridW,h:x.gridH,palette:a._advPal().LIN,
    sample:[...a._srcGrid],stock:a.stockArrayForPalette(),count:a.getColorCounts().length,
    localStock:window.localStorage.getItem('beadify:stock:v1'),source:x.srcName,undo:a.undoStack.length};
 });
}
async function reveal(p){
 await btn(p,'sourceCompareBtn').click();await btn(p,'sourceCompareOverlay').waitFor();
 if(!await btn(p,'guardPanel').evaluate(n=>n.open))await btn(p,'guardSummary').click();
 await btn(p,'guardCheck').click();
 await p.waitForFunction(()=>document.querySelector('#guardCheck').disabled===false);
}
(async()=>{
 assert.ok(photo,'use a primary-source fixture from the study');
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await browser.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
    acceptDownloads:true,reducedMotion:'reduce'});
  try{
   // Isolated synthetic finite inventory. No account, user data or posting.
   const code=byId('mard').buildPalette(96,true).map(({code})=>code);
   await c.addInitScript(({code,colorCap,shortage})=>{
    if(window.localStorage.getItem('beadify:stock:v1')===null){
     const mard=Object.fromEntries(code.map((v,i)=>[v,shortage?0:225+(i%11)*29]));
     window.localStorage.setItem('beadify:stock:v1',JSON.stringify({mard}));
     window.localStorage.setItem('beadify:settings:v3',JSON.stringify({useStock:true,stockStrict:true,maxColors:colorCap}));
    }
   },{code,colorCap,shortage});
   const p=await c.newPage(),errors=[],extra=[],posts=[];
   p.on('pageerror',x=>errors.push(x.message));
   p.on('request',x=>{
    if(!x.url().startsWith(new URL(url).origin+'/')&&!x.url().startsWith('blob:'))extra.push(x.url());
    if(!['GET','HEAD'].includes(x.method()))posts.push(x.url());
   });
   await p.goto(url,{waitUntil:'domcontentloaded'});
   const [native]=await Promise.all([p.waitForEvent('filechooser'),btn(p,'esUpload').click()]);await native.setFiles(photo);
   await btn(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices [data-budget="'+shape+'"]').click();
   await btn(p,phone?'mbGenerate':'esGenerate').click();await btn(p,'resultActions').waitFor({timeout:60000});
   const input=await plain(p),inputPaper=await paper(p),hash=sha(Buffer.from(input.grid.map(v=>v+1)));
   assert.equal(input.stock.length,input.palette.length);
   const capCheck=grid=>{
    const use=new Uint32Array(input.stock.length);
    for(const i of grid)if(i>=0)use[i]++;
    return use.every((v,i)=>v<=input.stock[i]);
   };
   assert.ok(input.count<=colorCap);
   assert.equal(capCheck(input.grid),!shortage);
   const ctl={engine,w,budget:shape,colors:colorCap,shape:[input.w,input.h],gridHash:hash,paper:sha(inputPaper)};
   if(reference)assert.deepEqual(ctl,JSON.parse(await fs.readFile(reference,'utf8')).ctl,'default photo conversion stayed exact');
   if(baseline){if(out)await fs.writeFile(out+'.json',JSON.stringify({ctl},null,2));console.log('baseline',JSON.stringify(ctl));return}
   if(!shortage){
    await btn(p,'assemblyBtn').click();await btn(p,'asmNext').click();
    await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 /'));
    await p.keyboard.press('Escape');
   }
   if(e.BEADIFY_MOTIF_OFFLINE==='1'){
    await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller,null,{timeout:25000});await c.setOffline(true);
   }
   await reveal(p);
   const note=await btn(p,'guardStatus').textContent();
   const d=await p.evaluate(()=>{const v=window.BeadifyApp._guardDraft;return v?.answer?{motif:v.answer.motif,matte:v.answer.matte,stats:[v.answer.before,v.answer.after],
    grid:[...v.answer.data],locked:[...v.locked],contour:v.contour}:null});
   if(probe){
    const internal=await p.evaluate(async()=>{
     const {motifPresentation}=await import('/js/guarded-motif-presentation.js');
     const a=window.BeadifyApp,k=a._guardDraft;
     if(!k)return null;
     const raw=motifPresentation(k.before,k.sample,k.pal.LIN,k.w,k.h,k.locked,a.stockArrayForPalette());
     return {method:raw.method,reason:raw.reason};
    });
    console.log('probe',JSON.stringify({ctl,note,motif:d?.motif,matte:d?.matte,stats:d?.stats,contour:d?.contour,internal}));return;
   }
   if(shortage){
    assert.match(note,/库存缺口/);assert.equal(await btn(p,'guardApply').isVisible(),false);
    await p.keyboard.press('Escape');assert.deepEqual(await plain(p),input);assert.deepEqual(await paper(p),inputPaper);
    console.log(engine,w,'finite empty inventory refused to advertise a motif; exact original paper stayed available');
   }else if(keepLegacy){
    assert.notEqual(d?.matte,true,'do not promise preserved rim with insufficient safe interior data');
    assert.doesNotMatch(note,/边缘的色号保持原样/);
    assert.deepEqual(await plain(p),input);
    await p.keyboard.press('Escape');assert.deepEqual(await paper(p),inputPaper);
    assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);assert.deepEqual(extra,[]);
    console.log('legacy may be previewed, no changed default chart or rim claim:',JSON.stringify(ctl));
   }else{
    assert.equal(d?.motif,true,'must pass actual new Worker path, not earlier fallback: '+note);
    assert.equal(d?.matte,matte,'verify the specific returned Worker method, not only a label');
    assert.ok(d.locked.some(Boolean));assert.equal(await btn(p,'sourceCompareDownload').isVisible(),false);
    const {w:gw,h:gh,grid}=input;
    const sample=Uint8ClampedArray.from(input.sample);
    let viewing;
    if(matte){
      const rim=matteRim(grid,sample,gw,gh);
      assert.ok(rim.edges>=8&&rim.occupied>0&&rim.occupied<grid.length);
      assert.ok(grid.every((v,i)=>(v<0)===(d.grid[i]<0)&&(!rim.rim[i]||d.grid[i]===v)));
      const display=compareCutoutAppearance(sample,grid,d.grid,input.palette,gw,gh);
      assert.ok(display?.pass&&display.plates.length===2&&d.contour.after-d.contour.before>=-.02502);
      assert.match(note,/边缘的色号保持原样/);
      viewing={edge:[d.contour.before,d.contour.after],lockedRim:rim.rim.reduce((a,b)=>a+b,0),holes:grid.length-rim.occupied,
        plates:display.plates.map(({plate,near,far})=>({plate,near,far}))};
    }else{
      const artColors={LIN:input.palette,LAB:[]};
      const scorer=referenceOf(sample,gw,gh),a=measure(scorer,grid,artColors,colorCap),b=measure(scorer,d.grid,artColors,colorCap);
      assert.ok(b.nearDE-a.nearDE<=.12002&&b.farDE-a.farDE<=.15002&&b.edgeF1-a.edgeF1>=-.02502);
      viewing={near:[a.nearDE,b.nearDE],far:[a.farDE,b.farDE],edge:[a.edgeF1,b.edgeF1]};
    }
    const A=assemblyEffort(grid,gw,gh),B=assemblyEffort(d.grid,gw,gh);
    assert.ok(B.horizontalRuns<=A.horizontalRuns&&B.verticalRuns<=A.verticalRuns);
    assert.ok(d.stats[0]-d.stats[1]>=Math.max(3,Math.ceil(d.stats[0]*.1)));
    assert.deepEqual(inventory(d.grid,gw,gh),inventory(grid,gw,gh));
    assert.ok(grid.every((v,i)=>!d.locked[i]||d.grid[i]===v));
    assert.ok(capCheck(d.grid));assert.deepEqual(await plain(p),input,'a preview adopts no changes to photo, paper, stock or undo');
    if(out)await p.screenshot({path:out+'.preview.png'});
    await btn(p,'guardCancel').click();assert.deepEqual(await plain(p),input);
    await btn(p,'guardCheck').click();
    await p.waitForFunction(()=>document.querySelector('#guardApply').hidden===false);
    await btn(p,'guardApply').click();await p.keyboard.press('Escape');
    const after=await plain(p);assert.deepEqual(after.grid,d.grid);assert.equal(after.undo,input.undo+1);
    assert.equal(after.localStock,input.localStock);
    const newPaper=await paper(p);assert.notDeepEqual(newPaper,inputPaper);
    await btn(p,'assemblyBtn').click();await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 /'));
    await p.keyboard.press('Escape');await btn(p,'canvasWrap').focus();await p.keyboard.press('Control+z');
    assert.deepEqual(await plain(p),input);assert.deepEqual(await paper(p),inputPaper);
    const proof={ctl,singles:d.stats,...viewing,
       horizon:[A.horizontalRuns,B.horizontalRuns],vertical:[A.verticalRuns,B.verticalRuns],paperAfter:sha(newPaper)};
    if(out)await fs.writeFile(out+'.json',JSON.stringify(proof,null,2));
    console.log('motif preview applied/undone, exact finite stock and original/changed PDF:',JSON.stringify(proof));
   }
   assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);assert.deepEqual(extra,[]);
  }finally{await c.close()}
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
