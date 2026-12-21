/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',asset=e.BEADIFY_VIEW_PHOTO;
const sha=x=>createHash('sha256').update(x).digest('hex');
const id=(p,k)=>p.locator('#'+k);
const flush=p=>p.evaluate(()=>new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve))));
async function paper(p,k){
 const read=p.waitForEvent('download',{timeout:45000});read.catch(()=>{});
 await id(p,k).focus();await p.keyboard.press('Enter');
 const d=await read,b=await fs.readFile(await d.path());assert.equal(b.subarray(0,4).toString(),'%PDF');
 return [d.suggestedFilename(),sha(b)];
}
function paint(p){
 return p.evaluate(()=>{
  const node=k=>document.getElementById(k),pair=node('sourceComparePair'),body=pair.parentElement.getBoundingClientRect(),
   mode=pair.dataset.view||'pair',active=document.activeElement,focus=active.getBoundingClientRect(),
   hit=document.elementFromPoint(focus.x+focus.width/2,focus.y+focus.height/2);
  function art(k){
   const c=node(k),r=c.getBoundingClientRect(),sh=Math.min(r.height,r.width*c.height/c.width),top=r.y+(r.height-sh)/2;
   return {height:sh,width:sh*c.width/c.height,visible:Math.max(0,Math.min(body.bottom,top+sh)-Math.max(body.top,top))};
  }
  const a=window.BeadifyApp;
  return {mode,focus:active.id,seen:active.contains(hit),inBody:focus.y>=body.y-.6&&focus.bottom<=body.bottom+.6,
   layout:{size:[window.innerWidth,window.innerHeight],focus:[focus.y,focus.bottom],body:[body.y,body.bottom],hit:hit?.id},
   download:node('sourceCompareDownload').getBoundingClientRect().height,
   pairBtn:!node('sourceViewControls').hidden,photo:art('sourceCompareImage'),chart:art('sourceComparePattern'),
   source:[a.state.gridW,a.state.gridH],indices:[...a.state.result],undo:a.undoStack.length};
 });
}
async function main(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(asset,'set BEADIFY_VIEW_PHOTO to the known USDA Zinnia JPEG');
 assert.equal(sha(await fs.readFile(asset)),'68f0744df31a025c1d62887c579114fe40f5bafa6b8a519002ab21fdcbab98d1');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},serviceWorkers:'block',hasTouch:true,isMobile:engine!=='firefox',
   reducedMotion:'reduce',forcedColors:e.BEADIFY_VIEW_FORCED==='1'?'active':'none',acceptDownloads:true});
  try{
   const p=await c.newPage();await p.goto(url,{waitUntil:'domcontentloaded'});
   await id(p,'fileInput').setInputFiles(asset);await id(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices button[data-budget="1"]').click();
   await id(p,'mbGenerate').click();await id(p,'resultActions').waitFor();
   const expected=await paper(p,'boardsPdfBtn');
   await id(p,'sourceCompareBtn').focus();await p.keyboard.press('Enter');await id(p,'sourceCompareOverlay').waitFor();
   const original=await paint(p);
   const expectSame=s=>{assert.deepEqual(s.source,original.source);assert.deepEqual(s.indices,original.indices);assert.equal(s.undo,original.undo);assert.ok(s.download>=44);};
   const expectDetail=async mode=>{
    const d=await paint(p);
    assert.equal(d.mode,mode);assert.equal(d.focus,mode==='chart'?'sourceViewChart':'sourceViewPhoto');
    assert.ok(d.seen&&d.inBody,'keyboard focus is painted, with the entire control in the scroller '+JSON.stringify(d.layout));
    assert.ok(d[mode].height>100&&d[mode].visible>=d[mode].height-.6,'entire enlarged artwork is visible: '+JSON.stringify(d[mode]));
    expectSame(d);return {focus:d.focus,visible:d[mode].visible,w:d[mode].width};
   };
   await id(p,'sourceViewOpen').focus();await p.keyboard.press('Enter');await flush(p);await expectDetail('chart');
   await p.setViewportSize({width:320,height:225});
   await p.waitForFunction(()=>document.activeElement.id==='sourceCompareClose');await flush(p);
   const tiny=await paint(p);expectSame(tiny);
   assert.equal(tiny.mode,'pair');assert.equal(tiny.pairBtn,false);assert.ok(tiny.seen);
   for(const a of [tiny.photo,tiny.chart])assert.ok(a.height>=72&&a.visible>=a.height-.6);
   const receipts=[];
   for(const [width,height] of [[320,400],[320,440],[519,475]]){
    await p.setViewportSize({width,height});await id(p,'sourceViewOpen').waitFor();await flush(p);
    const pair=await paint(p);
    await id(p,'sourceViewOpen').focus();await p.keyboard.press('Enter');await flush(p);
    const chart=await expectDetail('chart');
    assert.ok(chart.visible>pair.chart.visible&&chart.w*chart.visible>=1.15*pair.chart.width*pair.chart.visible);
    await p.keyboard.press('Shift+Tab');await p.keyboard.press('Enter');await flush(p);
    const photo=await expectDetail('photo');
    await id(p,'sourceViewPair').focus();await p.keyboard.press('Enter');await flush(p);
    receipts.push({width,height,paired:pair.chart.visible,chart,photo});
   }
   assert.deepEqual(await paper(p,'sourceCompareDownload'),expected);
   await p.keyboard.press('Escape');await id(p,'sourceCompareOverlay').waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.activeElement.id==='sourceCompareBtn');
   console.log(JSON.stringify({engine,tinyPair:[tiny.photo.height,tiny.chart.height],receipts,originalPDF:expected,
    focusRestored:true,wholeArtAndControls:true,unchangedChart:true}));
  }finally{await c.close();}
 }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
