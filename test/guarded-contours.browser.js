'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const fixture=require('../tools/symmetric-assembly-photos.json').find(p=>p.id==='canyon');
const PHOTO=process.env.BEADIFY_CONTOUR_PHOTO;
const URL=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const shots=process.env.BEADIFY_CONTOUR_SCREENS;
async function pdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return fs.readFile(await d.path());
}
const state=p=>p.evaluate(()=>{
  const a=window.BeadifyApp;
  return {grid:[...a.state.result],undo:a.undoStack.length,source:a.state.srcName,stock:a.stockArrayForPalette(),
    progress:localStorage.getItem('beadify:assembly:v1')};
});
async function check(){
  assert.ok(PHOTO,'set BEADIFY_CONTOUR_PHOTO to the official USGS fixture');
  assert.equal(createHash('sha256').update(await fs.readFile(PHOTO)).digest('hex'),fixture.sha256);
  if(shots)await fs.mkdir(shots,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const [w,h] of [[320,568],[1366,900]]){
      const narrow=w===320;
      const c=await b.newContext({viewport:{width:w,height:h},isMobile:narrow,hasTouch:narrow,acceptDownloads:true,reducedMotion:'reduce'});
      const p=await c.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(URL);await p.locator('#esUpload').waitFor();await p.locator('#beginnerToggle').click();
      if(narrow)await p.locator('#mbControls').click();
      await p.locator('#maxColorsGrid [data-mc="24"]').click();
      if(narrow)await p.keyboard.press('Escape');
      const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
      await pick.setFiles(PHOTO);await p.locator('#sourceReady').waitFor();
      await p.locator('#boardPlanChoices [data-budget="1"]').click();
      await p.locator(narrow?'#mbGenerate':'#esGenerate').click();
      await p.locator('#resultActions').waitFor({timeout:90000});
      const original=await state(p),oldPDF=await pdf(p);
      assert.equal(original.grid.length,29*22);
      assert.ok(new Set(original.grid).size<=24);
      if(narrow){
        await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:25000});
        await c.setOffline(true);
      }
      await p.locator('#sourceCompareBtn').click();await p.locator('#guardSummary').click();
      const raster=p.locator('#sourceComparePattern'),last=await raster.evaluate(e=>e.toDataURL());
      const button=p.locator('#guardCheck');await button.focus();await p.keyboard.press('Enter');
      await p.getByText('这次整理会削弱照片的主要明暗轮廓；图纸未改动。',{exact:true}).waitFor();
      const {before,after,block}=await p.evaluate(()=>window.BeadifyApp._guardDraft.contour);
      assert.ok(block&&before-after>.04);
      assert.equal(+before.toFixed(5),.90143);assert.equal(+after.toFixed(5),.84266);
      assert.equal(await p.locator('#guardApply').isVisible(),false);
      assert.equal(await p.evaluate(()=>document.activeElement.id),'guardCheck');
      assert.equal(await raster.evaluate(e=>e.toDataURL()),last);
      if(shots)await p.screenshot({path:path.join(shots,w+'-canyon-no-change.png')});
      await p.keyboard.press('Escape');
      assert.deepEqual(await state(p),original);assert.deepEqual(await pdf(p),oldPDF);
      assert.deepEqual(errors,[]);
      console.log(w+'px '+(narrow?'offline':'online')+': real 29×22 / 24-color canyon, edge '+before.toFixed(5)+' → '+after.toFixed(5)+' candidate hidden; same raster, file bytes, stock, history and progress.');
      await c.close();
    }
  }finally{await b.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});
