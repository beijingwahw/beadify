'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_PROOF_ENGINE||'chromium',w=+(e.BEADIFY_PROOF_WIDTH||320),phone=w<550;
const url=e.BEADIFY_URL||'http://127.0.0.1:3000/',baseline=e.BEADIFY_PROOF_BASELINE==='1';
const first=e.BEADIFY_PROOF_PHOTO||path.join(__dirname,'..','public','assets/sample-earth.jpg');
const out=e.BEADIFY_PROOF_OUT,ref=e.BEADIFY_PROOF_REFERENCE;
const id=(p,x)=>p.locator('#'+x),shot=label=>out&&out+'.'+label+'.png';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function clickPdf(p,target,keys=false){
 const control=id(p,target);
 if(keys)await control.focus();
 const[d]=await Promise.all([p.waitForEvent('download'),keys?p.keyboard.press('Enter'):control.click()]);
 const bytes=await fs.readFile(await d.path());
 assert.match(bytes.subarray(0,12).toString(),/^%PDF-/);
 return {bytes,sha:sha(bytes),name:d.suggestedFilename()};
}
function descriptor(p){
 return p.evaluate(()=>{
  const a=window.BeadifyApp;
  const normal=v=>Array.from(v);
  const snapshot=tag=>{
    const c=document.querySelector(tag),r=c.getBoundingClientRect(),style=window.getComputedStyle(c),natural=c.width/c.height;
    const area=Math.min(r.width,c.width*r.height/c.height)*Math.min(r.height,c.height*r.width/c.width);
    return {ratio:r.width/r.height,natural,w:r.width,h:r.height,t:r.top,l:r.left,area,fit:style.objectFit,
      actual:normal(c.getContext('2d').getImageData(0,0,c.width,c.height).data)};
  };
  return {ratio:a.state.gridW/a.state.gridH,shape:[a.state.gridW,a.state.gridH],grid:normal(a.state.result),
    picture:snapshot('#sourceCompareImage'),pattern:snapshot('#sourceComparePattern'),
    modal:document.querySelector('#sourceCompareOverlay .modal').getBoundingClientRect().toJSON(),
    reduce:window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    scroller:document.querySelector('#sourceCompareOverlay .modal-body').scrollLeft};
 });
}
async function focus(p,key){return p.evaluate(k=>document.activeElement.id===k,key)}
async function imageShot(p,which){if(out)await p.screenshot({path:shot(which)})}
(async()=>{
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await b.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
    reducedMotion:'reduce',acceptDownloads:true});
  try{
   const p=await c.newPage(),errors=[],extra=[];
   p.on('pageerror',err=>errors.push(err.message));
   p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))extra.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});
   await id(p,'esUpload').waitFor();await imageShot(p,'start');
   await id(p,'fileInput').setInputFiles(first);
   await id(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   await imageShot(p,'ready');
   await id(p,phone?'mbGenerate':'esGenerate').click();await id(p,'resultActions').waitFor({timeout:45000});
   const oldPaper=await clickPdf(p,'boardsPdfBtn');
   await id(p,'sourceCompareBtn').focus();await p.keyboard.press('Enter');await id(p,'sourceCompareOverlay').waitFor();
   await p.waitForFunction(()=>document.activeElement.closest('#sourceCompareOverlay')!==null);
   const pic=await descriptor(p);
   assert.ok(pic.reduce&&pic.scroller===0);assert.ok(Math.abs(pic.picture.t-pic.pattern.t)<1);
   assert.ok(Math.abs(pic.picture.w-pic.pattern.w)<1&&Math.abs(pic.picture.h-pic.pattern.h)<1);
   assert.equal(pic.picture.fit,'contain');assert.equal(pic.pattern.fit,'contain');
   assert.ok(pic.picture.t>=pic.modal.top&&pic.pattern.l+pic.pattern.w<=w+1);
   await imageShot(p,'compare');
   const proofButton=id(p,'sourceCompareDownload');
   if(baseline)assert.equal(await proofButton.count(),0);
   else{
    assert.ok(Math.abs(pic.pattern.ratio-pic.ratio)<.015||pic.pattern.h>=.41*(phone?568:900),'neutral shared stage honors natural ratio or height cap');
    const pb=await proofButton.boundingBox();
    assert.ok(pb.width>=44&&pb.height>=44&&pb.y+pb.height<=(phone?568:900),'visible action does not scroll away at small size');
    const paper=await clickPdf(p,'sourceCompareDownload',true);
    await p.waitForFunction(()=>document.activeElement.id==='sourceCompareDownload');
    assert.deepEqual(paper.bytes,oldPaper.bytes);assert.equal(paper.name,oldPaper.name);
    await p.getByText('分板 PDF 已导出',{exact:true}).filter({visible:true}).waitFor();
    assert.equal(await p.locator('#toast.show').count(),0,'feedback stays below artwork without a floating toast');
    assert.deepEqual((await descriptor(p)).grid,pic.grid);
    const axePath=e.BEADIFY_AXE_MODULE;
    if(axePath){
     await p.evaluate(require(axePath).source);
     const rules=await p.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.map(x=>x.id));
     assert.deepEqual(rules,[],'comparison drawer automated flags');
    }
    await imageShot(p,'paper');
   }
   for(let i=0;i<8;i++){
    await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>!!document.activeElement.closest('#sourceCompareOverlay')),true);
   }
   await id(p,'sourceCompareCrop').focus();await p.keyboard.press('Enter');await id(p,'cropOverlay').waitFor();
   await p.keyboard.press('Escape');await id(p,'cropOverlay').waitFor({state:'hidden'});
   await id(p,'sourceCompareOverlay').waitFor();
   await p.waitForFunction(()=>document.activeElement.id==='sourceCompareCrop');
   assert.deepEqual((await descriptor(p)).grid,pic.grid,'cancel crop leaves every peg intact');
   await p.keyboard.press('Escape');await id(p,'sourceCompareOverlay').waitFor({state:'hidden'});
   await p.evaluate(()=>new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve))));
   const returnsToCompare=await focus(p,'sourceCompareBtn');
   if(!baseline)assert.ok(returnsToCompare,'Escape after returning from crop restores workbench comparison trigger');
   const again=await clickPdf(p,'boardsPdfBtn');assert.deepEqual(again.bytes,oldPaper.bytes);
   assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
   for(const k of ['picture','pattern']){
    pic[k].digest=sha(Buffer.from(pic[k].actual));delete pic[k].actual;
   }
   const report={engine,browser:b.version(),w,baseline,returnsToCompare,grid:sha(Buffer.from(pic.grid.map(v=>v+1))),paper:oldPaper.sha,
    artwork:[pic.picture.digest,pic.pattern.digest],viewport:[pic.picture,pic.pattern]};
   if(ref){
    const known=JSON.parse(await fs.readFile(ref,'utf8'));
    for(const k of ['grid','paper','artwork'])assert.deepEqual(report[k],known[k],'same actual chart evidence '+k);
   }
   if(out)await fs.writeFile(out+'.json',JSON.stringify(report,null,2)+'\n');
   console.log(engine,w,baseline?'baseline':'refined',pic.shape.join('×'),'photo/PDF bytes, keyboard crop cancel, focus and no off-site contact verified');
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
