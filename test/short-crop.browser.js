'use strict';
/* Both diagonal points stay touchable on a short landscape phone; rotating
   the device mid-selection preserves the exact source-space corner. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const browsers=require('playwright');
const engine=process.env.BEADIFY_ENGINE||'chromium';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const sample=path.resolve(__dirname,'../public/assets/sample-earth.jpg');
const shots=process.env.BEADIFY_SHOTS_DIR;
async function inspect(p){
  const m=await p.evaluate(()=>{
    const e=document.querySelector('#cropCanvas'),r=e.getBoundingClientRect();
    const box=document.querySelector('#cropOverlay .modal-body').getBoundingClientRect();
    const picks=[[.18,.22],[.82,.22],[.18,.78],[.82,.78]];
    return {x:r.x,y:r.y,w:r.width,h:r.height,back:[e.width,e.height],
      visible:r.top>=box.top&&r.bottom<=box.bottom&&r.left>=box.left&&r.right<=box.right,
      touches:picks.map(([u,v])=>document.elementFromPoint(r.x+r.width*u,r.y+r.height*v)===e)};
  });
  assert.deepEqual(m.touches,[true,true,true,true],JSON.stringify(m));
  assert.equal(m.visible,true,'the whole crop preview should be in the modal body');
  assert.ok(m.w>=85&&m.h>=80,'not just a tiny in-bounds thumbnail');
  assert.ok(Math.abs(m.w/m.h-m.back[0]/m.back[1])<.02,'CSS fit preserves the source aspect');
  return m;
}
async function at(p,m,u,v){
  const x=m.x+m.w*u,y=m.y+m.h*v;
  if(engine==='firefox')await p.mouse.click(x,y);else await p.touchscreen.tap(x,y);
}
async function open(p,file){
  const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
  await pick.setFiles(file);await p.locator('#sourceReadyTitle').waitFor({timeout:60000});
  await p.locator('#esCrop').click();await p.locator('#cropOverlay').waitFor();
}
const shot=(p,name)=>shots?p.screenshot({path:path.join(shots,engine+'-'+name+'.png'),animations:'disabled'}):null;
async function run(){
  if(shots)await fs.mkdir(shots,{recursive:true});
  const b=await browsers[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const context=await b.newContext({viewport:{width:568,height:320},...(engine==='firefox'?{}:{isMobile:true,hasTouch:true}),acceptDownloads:true,reducedMotion:'reduce'});
    const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);await open(p,sample);
    const landscape=await inspect(p),apply=p.locator('#cropApply');
    assert.deepEqual(landscape.back,[384,384]);
    await shot(p,'short-preview');
    await at(p,landscape,.18,.22);
    assert.equal(await apply.isDisabled(),true);
    const anchor=await p.evaluate(()=>window.BeadifyApp._cropAnchor);
    assert.ok(Math.abs(anchor.x-69)<3&&Math.abs(anchor.y-84)<3,'first real tap maps to the correct original source coordinates');
    await p.setViewportSize({width:320,height:568});
    await p.waitForFunction(()=>window.innerWidth===320);
    const portrait=await inspect(p);
    assert.deepEqual(await p.evaluate(()=>window.BeadifyApp._cropAnchor),anchor);
    await at(p,portrait,.82,.78);
    assert.equal(await apply.isEnabled(),true);
    const rect=await p.evaluate(()=>window.BeadifyApp._cropRect);
    assert.ok(Math.abs(rect.w-246)<4&&Math.abs(rect.h-215)<4,JSON.stringify(rect));
    const expected=await p.evaluate(r=>{
      const a=window.BeadifyApp,canvas=document.createElement('canvas');canvas.width=r.w;canvas.height=r.h;
      canvas.getContext('2d').drawImage(a.state.src,r.x,r.y,r.w,r.h,0,0,r.w,r.h);return canvas.toDataURL();
    },rect);
    await p.setViewportSize({width:568,height:320});
    await p.waitForFunction(()=>window.innerWidth===568);
    await inspect(p);assert.deepEqual(await p.evaluate(()=>window.BeadifyApp._cropRect),rect);
    await shot(p,'short-selected');
    await apply.click();await p.locator('#cropOverlay').waitFor({state:'hidden'});
    assert.equal(await p.locator('#sourceReadyDims').textContent(),rect.w+'×'+rect.h+' px');
    assert.equal(await p.evaluate(()=>window.BeadifyApp.state.src.toDataURL()),expected,'the selected real photo pixels are exact after both rotations');
    await p.locator('#boardPlanChoices [data-budget="1"]').click();
    await p.locator('#mbGenerate').click();await p.locator('#resultActions').waitFor({timeout:90000});
    const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
    assert.match((await fs.readFile(await d.path())).subarray(0,30).toString('latin1'),/^%PDF/);
    assert.deepEqual(errors,[]);await context.close();
    if(process.env.BEADIFY_CROP_WIDE){
      const c=await b.newContext({viewport:{width:568,height:320},...(engine==='firefox'?{}:{isMobile:true,hasTouch:true}),reducedMotion:'reduce'});
      const page=await c.newPage();await page.goto(url);await open(page,process.env.BEADIFY_CROP_WIDE);
      const actual=await inspect(page);assert.notEqual(actual.back[0],actual.back[1]);
      await page.locator('#cropRotR').click();const turned=await inspect(page);
      assert.ok(actual.h<=actual.w&&turned.w<turned.h);
      await page.keyboard.press('Escape');await page.locator('#cropOverlay').waitFor({state:'hidden'});
      await c.close();
    }
    console.log(engine+' 568×320: whole photo fits at '+landscape.w+'×'+landscape.h+' CSS px, both source-space corners remain exact after viewport rotation, real cropped chart and PDF produced.');
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
