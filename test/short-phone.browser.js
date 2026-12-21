'use strict';
/* Real workbench in phone landscape and a separate short portrait stress view. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const out=process.env.BEADIFY_SHOTS_DIR;
const photo=path.join(__dirname,'../public/assets/sample-earth.jpg');
async function target(p,selector,min=38){
  const hit=await p.locator(selector).evaluate((e,min)=>{
    const r=e.getBoundingClientRect(),mid=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return {w:Math.round(r.width),h:Math.round(r.height),y:Math.round(r.y),
      hit:r.width>=min&&r.height>=min&&r.top>=0&&r.bottom<=window.innerHeight&&r.left>=0&&r.right<=window.innerWidth&&!!mid&&e.contains(mid),
      blocked:mid&&!e.contains(mid)?mid.id||String(mid.className):null};
  },min);
  assert.equal(hit.hit,true,selector+' is reachable: '+JSON.stringify(hit));
  return hit;
}
const stage=p=>p.locator('#asmStage').evaluate(e=>{
  const c=e.querySelector('canvas'),r=e.getBoundingClientRect();
  return {x:r.x,w:r.width,h:r.height,pixels:c.height,pixelRatio:window.devicePixelRatio};
});
const count=p=>p.locator('#asmHint').textContent();
const shot=(p,name)=>out?p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'}):null;
const fit=p=>p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
async function audit(p){
  if(!process.env.BEADIFY_AXE_PATH)return;
  if(!await p.evaluate(()=>!!window.axe))await p.evaluate(await fs.readFile(process.env.BEADIFY_AXE_PATH,'utf8'));
  const result=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));
  assert.deepEqual(result.violations.map(v=>v.id),[]);
}
async function realPaper(p){
  await p.locator('#paperOptionsBtn').tap();await p.locator('#paperOverlay').waitFor();
  await p.locator('#paperScale').check();
  await target(p,'#paperPitch');await target(p,'#paperDownload',44);
  await p.locator('#paperPitch').fill('5.5');
  assert.match(await p.locator('#paperFootprint').textContent(),/26\.4/);
  await audit(p);await shot(p,'landscape-paper-pitch');
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#paperDownload').tap()]);
  assert.match(d.suggestedFilename(),/-5\.5mm\.pdf$/);
  const header=(await fs.readFile(await d.path())).subarray(0,500).toString('latin1');
  assert.deepEqual(header.match(/\/MediaBox \[0 0 (\d+) (\d+)\]/)?.slice(1),['595','842'],'use the existing default A4 bounds exactly');
}
async function run(){
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const context=await b.newContext({viewport:{width:568,height:320},isMobile:true,hasTouch:true,acceptDownloads:true,reducedMotion:'reduce'});
    const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);await target(p,'#esUpload');await target(p,'#esSample');
    await p.locator('#esSample').tap();await p.locator('#resultActions').waitFor({timeout:90000});
    await target(p,'#assemblyBtn',44);await p.locator('#assemblyBtn').tap();await p.locator('#assemblyOverlay').waitFor();
    await p.waitForFunction(()=>document.querySelector('#asmCanvas').height===Math.round(document.querySelector('#asmStage').clientHeight*devicePixelRatio));
    const landscape=await stage(p);
    assert.ok(landscape.h>=125,'a landscape board has actual drawing space: '+JSON.stringify(landscape));
    assert.equal(landscape.pixels,Math.round(landscape.h*landscape.pixelRatio));
    assert.equal(await fit(p),true);
    await target(p,'#asmNext',44);await audit(p);await shot(p,'landscape-board');
    await p.locator('#asmNext').tap();assert.match(await count(p),/已确认 1 \/ 96/);
    await p.locator('#asmGuideBtn').tap();
    assert.equal(await p.locator('#asmGuideStrip li').count(),29);
    assert.equal((await stage(p)).h,landscape.h,'numbered guide uses the side rail, not the board height');
    await shot(p,'landscape-numbered');
    await p.locator('#asmMapToggle').tap();await p.locator('#asmBoardMap').waitFor();
    assert.equal((await stage(p)).h,landscape.h,'the optional map does not squeeze the board away');
    await p.locator('#asmBoardMap [data-board="4"]').tap();
    assert.match(await p.locator('#asmBoardLabel').textContent(),/板 4\/4/);
    assert.match(await count(p),/已确认 1 \/ 96/,'map navigation never confirms rows');
    console.log('landscape numbered/map verified; rotating to portrait');
    await p.setViewportSize({width:320,height:568});
    await p.waitForFunction(()=>document.querySelector('#asmStage').getBoundingClientRect().width===320&&document.querySelector('#asmCanvas').width===Math.round(320*devicePixelRatio));
    const portrait=await stage(p);await shot(p,'portrait-return-numbered');
    console.log('rotated portrait numbered board',JSON.stringify(portrait));
    assert.ok(portrait.h>=100&&portrait.pixels===Math.round(portrait.h*portrait.pixelRatio),'returning to portrait refits the numbered canvas: '+JSON.stringify(portrait));
    assert.match(await count(p),/已确认 1 \/ 96/);
    await p.setViewportSize({width:568,height:320});
    await p.waitForFunction(()=>document.querySelector('#asmStage').getBoundingClientRect().height>=125);
    await p.keyboard.press('Escape');await p.locator('#assemblyOverlay').waitFor({state:'hidden'});
    await realPaper(p);
    assert.deepEqual(errors,[]);await context.close();
    console.log('568×320 actual landscape: '+landscape.h+'px pegboard, numbered rail and map keep it visible, portrait rotation preserves the same row. Physical pitch field and 5.5mm PDF reachable.');
    const stress=await b.newContext({viewport:{width:320,height:256},isMobile:true,hasTouch:true,acceptDownloads:true,reducedMotion:'reduce'});
    const s=await stress.newPage();await s.goto(url);
    await target(s,'#esUpload',44);await target(s,'#esSample',44);await shot(s,'short-entry');
    const [pick]=await Promise.all([s.waitForEvent('filechooser'),s.locator('#esUpload').tap()]);
    await pick.setFiles(photo);await s.locator('#sourceReady').waitFor();await target(s,'#mbGenerate',44);
    await s.locator('#mbGenerate').tap();await s.locator('#resultActions').waitFor({timeout:120000});
    assert.equal(await fit(s),true);await stress.close();
    console.log('320×256 stress viewport: primary photo chooser and example are both truly reachable; real uploaded photo generates through the footer.');
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
