/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_VIEW_ENGINE||'chromium',width=+(e.BEADIFY_VIEW_WIDTH||320);
const height=width<700?568:900,narrow=width<700,reference=e.BEADIFY_VIEW_IS_REFERENCE==='1';
const eligible=!reference&&width<=520&&e.BEADIFY_VIEW_PORTRAIT!=='1';
const url=e.BEADIFY_URL||'http://127.0.0.1:3000/',out=e.BEADIFY_VIEW_OUTPUT;
const id=(p,k)=>p.locator('#'+k),sha=v=>createHash('sha256').update(v).digest('hex');
const shot=async(p,key)=>{if(out)await p.screenshot({path:out+'.'+key+'.png'})};
const active=async(p,k)=>p.waitForFunction(k=>document.activeElement.id===k,k);
function snapshot(p){
 return p.evaluate(async()=>{
  const a=window.BeadifyApp,get=k=>document.getElementById(k);
  const figure=async k=>{
   const c=get(k),b=c.getBoundingClientRect(),ratio=c.width/c.height;
   const fitWidth=Math.min(b.width,b.height*ratio),fitHeight=Math.min(b.height,b.width/ratio);
   return {shape:[c.width,c.height],area:fitWidth*fitHeight,fit:[fitWidth,fitHeight],
    box:[b.x,b.y,b.width,b.height],contentFit:window.getComputedStyle(c).objectFit,
    hash:[...new Uint8Array(await window.crypto.subtle.digest('SHA-256',c.getContext('2d').getImageData(0,0,c.width,c.height).data))]
     .map(x=>x.toString(16).padStart(2,'0')).join('')};
  };
  const pair=get('sourceComparePair'),footer=get('sourceCompareDownload').getBoundingClientRect();
  return {mode:pair.dataset.view??'pair',scroll:pair.parentElement.scrollLeft,
   photo:await figure('sourceCompareImage'),chart:await figure('sourceComparePattern'),
   footer:[footer.x,footer.y,footer.width,footer.height],
   grid:[...a.state.result],undo:a.undoStack.length,reduced:window.matchMedia('(prefers-reduced-motion: reduce)').matches};
 });
}
async function pdf(p,button,keys=false){
 if(keys)await id(p,button).focus();
 const [download]=await Promise.all([p.waitForEvent('download'),keys?p.keyboard.press('Enter'):id(p,button).click()]);
 const bytes=await fs.readFile(await download.path());
 assert.match(bytes.subarray(0,9).toString(),/^%PDF-/);return sha(bytes);
}
function sameView(a,b){assert.deepEqual(a,b,'single photo and chart occupy precisely the same visual slot')}
async function shapeReport(p){const s=await snapshot(p);
 s.grid=sha(Buffer.from(s.grid.map(x=>x+1)));return s;
}
(async()=>{
 const photo=e.BEADIFY_VIEW_PHOTO;
 assert.ok(photo,'pass known local public fixture via BEADIFY_VIEW_PHOTO');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const forced=e.BEADIFY_VIEW_FORCED==='1';
  const c=await b.newContext({viewport:{width,height},isMobile:narrow&&engine!=='firefox',hasTouch:narrow,
   acceptDownloads:true,reducedMotion:'reduce',forcedColors:forced?'active':'none'});
  try{
   const p=await c.newPage(),err=[],outside=[];
   p.on('pageerror',x=>err.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))outside.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});await id(p,'esUpload').waitFor();
   await id(p,'fileInput').setInputFiles(photo);await id(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   await id(p,narrow?'mbGenerate':'esGenerate').click();await id(p,'resultActions').waitFor({timeout:45000});
   const oldPDF=await pdf(p,'boardsPdfBtn');
   await id(p,'sourceCompareBtn').focus();await p.keyboard.press('Enter');await id(p,'sourceCompareOverlay').waitFor();
   const pair=await shapeReport(p);
   assert.equal(pair.mode,'pair');assert.equal(pair.scroll,0);assert.ok(pair.reduced);
   const justify=s=>{
    assert.ok(s.footer[2]>=44&&s.footer[3]>=44&&s.footer[1]+s.footer[3]<=height,'paper stays reachable inside viewport');
    for(const k of ['photo','chart']){
     const {shape,fit,box,contentFit}=s[k];
     assert.equal(contentFit,'contain');
     if(fit[0])assert.ok(Math.abs(fit[0]/fit[1]-shape[0]/shape[1])<.001&&box[0]+box[2]<=width+1);
    }
   };
   justify(pair);
   assert.equal(await id(p,'sourceViewOpen').isVisible(),eligible);
   await shot(p,'pair');
   const record={engine,width,reference,forced,pair,pdf:oldPDF};
   if(eligible){
    await id(p,'sourceViewOpen').focus();await p.keyboard.press('Enter');await active(p,'sourceViewChart');
    assert.equal(await id(p,'sourceViewChart').getAttribute('aria-pressed'),'true');
    const largeChart=await shapeReport(p);justify(largeChart);
    assert.equal(largeChart.mode,'chart');assert.equal(largeChart.photo.area,0);
    assert.equal(await p.getByRole('img',{name:'用于生成图纸的照片',exact:true}).count(),0);
    assert.ok(largeChart.chart.area>=pair.chart.area*2.5,'mobile chart gained enough actual painted area');
    await shot(p,'chart');
    await p.keyboard.press('Shift+Tab');await active(p,'sourceViewPhoto');await p.keyboard.press('Enter');
    assert.equal(await id(p,'sourceViewPhoto').getAttribute('aria-pressed'),'true');
    const largePhoto=await shapeReport(p);justify(largePhoto);
    assert.equal(largePhoto.mode,'photo');assert.equal(largePhoto.chart.area,0);
    assert.ok(largePhoto.photo.area>=pair.photo.area*2.5,'mobile photo gained enough actual painted area');
    sameView(largePhoto.photo.box,largeChart.chart.box);
    for(const s of [largePhoto,largeChart]){
     assert.equal(s.photo.hash,pair.photo.hash);assert.equal(s.chart.hash,pair.chart.hash);
     assert.equal(s.grid,pair.grid);assert.equal(s.undo,pair.undo);
    }
    await shot(p,'photo');
    if(e.BEADIFY_AXE_MODULE&&!forced){
     await p.evaluate(require(e.BEADIFY_AXE_MODULE).source);
     const errors=await p.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.map(v=>v.id));
     assert.deepEqual(errors,[],'no automated axe findings in full-width compare');
    }
    assert.equal(await pdf(p,'sourceCompareDownload',true),oldPDF);
    await active(p,'sourceCompareDownload');
    await id(p,'sourceViewPair').focus();await p.keyboard.press('Enter');await active(p,'sourceViewOpen');
    const again=await shapeReport(p);assert.equal(again.mode,'pair');assert.equal(again.grid,pair.grid);
    await id(p,'sourceViewOpen').focus();await p.keyboard.press('Enter');await active(p,'sourceViewChart');
    await p.setViewportSize({width:780,height});
    await active(p,'sourceCompareClose');assert.equal((await shapeReport(p)).mode,'pair');
    assert.equal(await id(p,'sourceViewControls').isVisible(),false);
    await p.setViewportSize({width,height});
    await id(p,'sourceViewOpen').waitFor();
    record.largePhoto=largePhoto;record.largeChart=largeChart;
   }
   await id(p,'sourceCompareCrop').focus();await p.keyboard.press('Enter');await id(p,'cropOverlay').waitFor();
   await p.keyboard.press('Escape');await id(p,'cropOverlay').waitFor({state:'hidden'});await active(p,'sourceCompareCrop');
   assert.equal((await shapeReport(p)).mode,'pair');
   await p.keyboard.press('Escape');await id(p,'sourceCompareOverlay').waitFor({state:'hidden'});await active(p,'sourceCompareBtn');
   assert.equal(await pdf(p,'boardsPdfBtn'),oldPDF);
   assert.deepEqual(err,[]);assert.deepEqual(outside,[]);
   if(e.BEADIFY_VIEW_REFERENCE){
    const expected=JSON.parse(await fs.readFile(e.BEADIFY_VIEW_REFERENCE,'utf8'));
    assert.equal(record.pdf,expected.pdf);assert.equal(pair.grid,expected.pair.grid);
    assert.equal(pair.photo.hash,expected.pair.photo.hash);assert.equal(pair.chart.hash,expected.pair.chart.hash);
    if(!eligible){
     // Picking the same image sizes doesn't require a clipped dialog to
     // keep exactly the same top coordinate: both art panes move together.
     for(const k of ['photo','chart']){
      assert.deepEqual(pair[k].fit,expected.pair[k].fit);
      assert.deepEqual([0,2,3].map(i=>pair[k].box[i]),[0,2,3].map(i=>expected.pair[k].box[i]));
     }
     assert.ok(Math.abs((pair.photo.box[1]-expected.pair.photo.box[1])-
       (pair.chart.box[1]-expected.pair.chart.box[1]))<.02);
    }
   }
   if(out)await fs.writeFile(out+'.json',JSON.stringify(record,null,2)+'\n');
   console.log(engine,width,reference?'baseline':eligible?'full width':'paired control',
    'PDF and chart identical, keyboard/crop/focus verified',
    eligible?'area multipliers: photo '+(record.largePhoto.photo.area/pair.photo.area).toFixed(2)+', chart '+(record.largeChart.chart.area/pair.chart.area).toFixed(2):'');
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
