'use strict';
/* Optional camera-photo smoke with actual controls and downloadable PDFs. */
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function print(p){
  const [pdf]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await pdf.path());
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const ctx=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
    const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);
    const sample=Buffer.from(await p.evaluate(async()=>{
      const img=new Image();img.src='assets/sample-earth.jpg';await img.decode();
      const cv=document.createElement('canvas');cv.width=250;cv.height=174;
      cv.getContext('2d').drawImage(img,80,106,250,174,0,0,250,174);
      return cv.toDataURL('image/jpeg',.94).split(',')[1];
    }),'base64');
    await p.locator('#fileInput').setInputFiles({name:'beadify-real-camera',mimeType:'image/jpeg',buffer:sample});
    await p.locator('#sourceReady').waitFor();
    const budget=p.locator('#boardPlanChoices [data-budget="1"]');
    await budget.click();await p.locator('#mbGenerate').click();
    const grid=()=>p.locator('#gridPill').textContent();
    await p.locator('#resultActions').waitFor({timeout:45000});
    assert.equal(await grid(),'29 × 20');
    const old=await print(p);
    const compare=p.locator('#sourceCompareBtn'),compareBox=p.locator('#sourceCompareOverlay'),crop=p.locator('#cropOverlay'),note=p.locator('#sourceResultNotice');
    const edit=async()=>{
      await compare.click();await compareBox.waitFor();
      await p.locator('#sourceCompareCrop').click();await crop.waitFor();
    };
    await edit();
    assert.match(await p.locator('#cropPlan').textContent(),/29 × 20 格 · 1 张拼板/);
    await p.locator('#cropRotR').click();
    assert.match(await p.locator('#cropPlan').textContent(),/20 × 29 格 · 1 张拼板/);
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'crop-board-estimate.png'),animations:'disabled'});
    await p.keyboard.press('Escape');
    await compareBox.waitFor();
    await p.waitForFunction(()=>document.activeElement.id==='sourceCompareCrop');
    assert.equal(await p.locator('#sourceCompareImage').getAttribute('width'),'250');
    await p.locator('#sourceCompareCrop').click();
    await p.locator('#cropApply').click();await compareBox.waitFor();
    assert.ok(!await note.isVisible());
    await p.keyboard.press('Escape');
    await edit();
    const c=await p.locator('#cropCanvas').boundingBox();
    await p.mouse.move(c.x+c.width-2,c.y+2);await p.mouse.down();
    await p.mouse.move(c.x+12,c.y+2,{steps:6});await p.mouse.up();
    await p.getByText('当前选区放不进已选的 1 板。请扩大选区。',{exact:true}).waitFor();
    await p.locator('#cropApply').click();
    assert.equal(await crop.isVisible(),true);
    assert.match(await p.locator('#toast').textContent(),/放不进已选的 1 板/);
    await p.keyboard.press('Escape');await compareBox.waitFor();await p.keyboard.press('Escape');
    assert.ok((await print(p)).equals(old));
    await edit();
    await p.locator('#cropRotR').click();await p.locator('#cropApply').click();
    await note.waitFor();assert.equal(await grid(),'29 × 20');
    assert.equal(await p.locator('#sourceReadyDims').textContent(),'174×250 px');
    assert.match(await p.locator('#boardPlanSummary').textContent(),/20 × 29 格 · 1 板/);
    assert.equal(await budget.getAttribute('aria-pressed'),'true');
    assert.equal(await p.locator('#statScore').textContent(),'—');
    assert.equal(await compare.textContent(),'调整裁剪');
    assert.ok((await print(p)).equals(old));
    await compare.click();await crop.waitFor();assert.equal(await compareBox.isVisible(),false);
    await p.keyboard.press('Escape');await crop.waitFor({state:'hidden'});
    await p.locator('#toast.show').waitFor({state:'detached'});
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'recrop-pending-mobile.png'),animations:'disabled'});
    await p.locator('#mbGenerate').click();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='20 × 29');
    assert.equal(await note.isVisible(),false);
    const revised=await print(p);
    assert.notDeepEqual(revised,old);
    await compare.click();await compareBox.waitFor();
    assert.equal(await p.locator('#sourceCompareImage').getAttribute('width'),'174');
    assert.match(await p.locator('#sourceCompareMetrics').textContent(),/ΔE/);
    await p.keyboard.press('Escape');
    const canvas=p.locator('#canvasWrap');
    await canvas.focus();await p.keyboard.press('Control+z');
    await note.waitFor();assert.equal(await grid(),'29 × 20');
    assert.ok((await print(p)).equals(old));
    await canvas.focus();await p.keyboard.press('Control+Shift+z');
    await note.waitFor({state:'hidden'});assert.equal(await grid(),'20 × 29');
    assert.ok((await print(p)).equals(revised));
    // Both sizing modes are explicit: changing the column preset takes
    // over from the earlier one-board preflight and survives a later crop.
    await p.locator('#mbControls').click();
    await p.locator('#beadPresets button[data-val="48"]').click();
    assert.equal(await p.locator('#beadSize').inputValue(),'48');
    assert.match(await p.locator('#boardPlanSummary').textContent(),/48 × 69 格/);
    try{await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='48 × 69',null,{timeout:80000})}
    catch(e){throw new Error('48-column result failed: '+await grid()+'; '+await p.locator('#loaderText').textContent()+'; '+await p.locator('#toast').textContent()+'; '+errors.join(', '),{cause:e})}
    assert.equal(await budget.getAttribute('aria-pressed'),'false');
    const manual=await print(p);
    await edit();await p.locator('#cropRotR').click();
    assert.match(await p.locator('#cropPlan').textContent(),/48 × 33 格 · 4 张拼板/);
    await p.locator('#cropApply').click();
    await note.waitFor();
    assert.match(await p.locator('#boardPlanSummary').textContent(),/48 × 33 格/);
    assert.ok((await print(p)).equals(manual));
    await p.locator('#mbGenerate').click();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='48 × 33',null,{timeout:80000});
    assert.equal(await note.isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('320 px: cancel/focus and rejection, fixed one-board layout preserved; an explicit 48-column choice after that survives a recrop and stays 48 columns. Prior and revised PDF bytes match across undo/redo.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
