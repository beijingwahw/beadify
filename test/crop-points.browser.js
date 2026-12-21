'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const c=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true});
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);
    const upload=async name=>{
      const buffer=await require('node:fs/promises').readFile(photo);
      await p.locator('#fileInput').setInputFiles({name,mimeType:'image/jpeg',buffer});
      await p.waitForFunction(n=>document.querySelector('#sourceReadyName').textContent===n,name);
      await p.locator('#esCrop').click();
    };
    await upload('camera-tap');
    const cv=p.locator('#cropCanvas'),status=p.locator('#cropPointHint'),apply=p.locator('#cropApply');
    const box=await cv.boundingBox();
    function tap(x,y){return p.touchscreen.tap(box.x+box.width*x/384,box.y+box.height*y/384)}
    await tap(48,75);
    assert.equal(await apply.isDisabled(),true);
    assert.match(await status.textContent(),/第一角已定/);
    await tap(49,76);
    assert.equal(await apply.isDisabled(),true);
    assert.match(await status.textContent(),/两个点太近/);
    await tap(286,278);
    assert.equal(await apply.isEnabled(),true);
    const size=String(await p.locator('#cropInfo').textContent()).match(/(\d+)×(\d+)/);
    assert.ok(size&&Math.abs(+size[1]-238)<=2&&Math.abs(+size[2]-203)<=2,'touch coordinates map to source pixels within two pixels');
    const hud=await status.boundingBox(),foot=await apply.boundingBox();
    assert.ok(hud.y>=0&&foot.y+foot.height<=568&&hud.y+hud.height<=foot.y);
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'crop-two-points-mobile.png'),animations:'disabled'});
    const expected=await p.evaluate(()=>{
      const a=window.BeadifyApp,r=a._cropRect,patch=document.createElement('canvas'),turned=document.createElement('canvas');
      patch.width=r.w;patch.height=r.h;
      patch.getContext('2d').drawImage(a._cropSrc,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
      turned.width=r.h;turned.height=r.w;
      const c=turned.getContext('2d');
      c.translate(r.h,0);c.rotate(Math.PI/2);c.drawImage(patch,0,0);
      return turned.toDataURL();
    });
    await p.locator('#cropRotR').click();
    assert.equal(await p.locator('#cropInfo').textContent(),size[2]+'×'+size[1]+' px','rotation keeps the selection and swaps its dimensions');
    await apply.click();
    assert.equal(await p.locator('#sourceReadyDims').textContent(),size[2]+'×'+size[1]+' px');
    assert.equal(await p.evaluate(()=>window.BeadifyApp.state.src.toDataURL()),expected,'every rotated crop pixel equals independently rotating only the selected area');

    await upload('camera-keyboard');
    await cv.focus();await p.keyboard.press('Enter');
    assert.equal(await apply.isDisabled(),true);
    await p.keyboard.press('Escape');
    assert.equal(await apply.isEnabled(),true);
    assert.ok(await p.locator('#cropOverlay').isVisible(),'Escape cancels a lone corner without exiting');
    await cv.focus();await p.keyboard.press('Enter');
    for(let i=0;i<6;i++){await p.keyboard.press('Shift+ArrowLeft');await p.keyboard.press('Shift+ArrowUp')}
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('#cropInfo').textContent(),'72×72 px');
    await apply.focus();await p.keyboard.press('Enter');
    assert.equal(await p.locator('#sourceReadyDims').textContent(),'72×72 px');
    await p.locator('#boardPlanChoices [data-budget="1"]').click();
    await p.locator('#mbGenerate').click();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='29 × 29');
    assert.deepEqual(errors,[]);
    console.log('320px: real two-tap selection (±2 source pixels), retained selection rotates with exact pixels, narrow second point rejected, keyboard corner cancel then exact 72×72 crop, real 29×29 conversion.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
