'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {writeFile,readFile,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const big=process.env.BEADIFY_BIG_PHOTO,dir=process.env.BEADIFY_CROP_OUTPUT;
async function run(){
  assert.ok(big&&dir,'set BEADIFY_BIG_PHOTO and BEADIFY_CROP_OUTPUT');
  await mkdir(dir,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const c=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    const p=await c.newPage();
    await p.addInitScript(()=>{
      window.cropProbe={sourceDraws:[]};
      const original=window.CanvasRenderingContext2D.prototype.drawImage;
      window.CanvasRenderingContext2D.prototype.drawImage=function(src,...args){
        const probe=src instanceof window.HTMLCanvasElement&&Math.max(src.width,src.height)>2048&&Math.max(this.canvas.width,this.canvas.height)===480;
        if(!probe)return original.call(this,src,...args);
        const start=performance.now();
        try{return original.call(this,src,...args)}finally{window.cropProbe.sourceDraws.push(performance.now()-start)}
      };
    });
    await p.goto(url);
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').tap()]);
    await pick.setFiles(big);await p.locator('#sourceReadyTitle').waitFor({timeout:60000});
    await p.locator('#esCrop').tap();
    const canvas=p.locator('#cropCanvas');await canvas.waitFor();await canvas.focus();
    for(let i=0;i<8;i++){await p.keyboard.press('Shift+ArrowRight');await p.keyboard.press('Shift+ArrowDown');await p.keyboard.press('Shift+ArrowLeft');await p.keyboard.press('Shift+ArrowUp')}
    const digest=source=>createHash('sha256').update(source).digest('hex');
    const counts=await p.evaluate(()=>({sourceDraws:window.cropProbe.sourceDraws,source:window.BeadifyApp.state.srcDims,
      cursor:document.querySelector('#cropCursorStatus').textContent,plan:document.querySelector('#cropPlan').textContent}));
    assert.ok(counts.sourceDraws.length>=1,'probe saw real large image drawing');
    await p.screenshot({path:path.join(dir,'actual.png'),animations:'disabled'});
    const beforeRotate=digest(await canvas.evaluate(e=>e.toDataURL()));
    await p.locator('#cropRotR').click();
    const afterRotate=digest(await canvas.evaluate(e=>e.toDataURL()));
    assert.notEqual(beforeRotate,afterRotate);
    const afterCount=await p.evaluate(()=>window.cropProbe.sourceDraws.length);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#cropOverlay').isVisible(),false);
    const closed=await p.evaluate(()=>!window.BeadifyApp._cropBackdrop);
    assert.equal(closed,true);
    const report={engine:browser.version(),...counts,beforeRotate,afterRotate,afterCount,released:closed};
    const expected=Number(process.env.BEADIFY_CROP_EXPECT_SOURCE_DRAWS||1);
    assert.equal(report.sourceDraws.length,expected);
    assert.equal(report.afterCount,expected+1,'rotation invalidates only the one cached source raster');
    if(process.env.BEADIFY_CROP_REFERENCE_REPORT){
      const baseline=JSON.parse(await readFile(process.env.BEADIFY_CROP_REFERENCE_REPORT,'utf8'));
      for(const x of ['engine','source','plan','cursor','beforeRotate','afterRotate'])assert.equal(report[x],baseline[x],x);
    }
    await writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(report.source+' real photo: '+report.sourceDraws.length+' full-source rasterizations across 32 keyboard moves; '+afterCount+' including rotation; SHA-256 '+beforeRotate+' and '+afterRotate+'.');
    await c.close();
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
