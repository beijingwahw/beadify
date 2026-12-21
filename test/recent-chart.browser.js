'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {readFile}=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function download(p,id='#boardsPdfBtn'){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator(id).click()]);
  return readFile(await d.path());
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const c=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,acceptDownloads:true});
    await c.addInitScript(()=>{
      window.replays=0;
      const orig=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(msg,...args){
        if(msg?.type==='process')window.replays++;
        return orig.call(this,msg,...args);
      };
    });
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const jobs=()=>p.evaluate(()=>window.replays);
    const data=()=>p.evaluate(()=>Array.from(window.BeadifyApp.state.result));
    await p.goto(url);
    const primary=p.locator('#mbGenerate'),buttons=p.locator('#resultActions');
    await p.locator('#fileInput').setInputFiles({name:'camera-original.jpg',mimeType:'image/jpeg',buffer:await readFile(photo)});
    await p.locator('#sourceReady').waitFor();
    await p.waitForFunction(()=>window.BeadifyApp._workerReady===true);
    const before=performance.now();
    await primary.tap();await buttons.waitFor({timeout:45000});
    const first=performance.now()-before;
    assert.equal(await jobs(),1);
    const orig=await data(),old=await download(p),png=await download(p,'#exportPngBtn');
    const repeated=[];
    for(let i=0;i<3;i++){
      const start=performance.now();
      await primary.tap();
      await p.waitForFunction(()=>document.querySelector('#toast').textContent==='图纸已生成 · 已复用相同照片和设置');
      repeated.push(performance.now()-start);
      assert.deepEqual(await data(),orig);assert.equal(await jobs(),1);
      assert.ok((await download(p)).equals(old)); // changes the toast so the next assertion cannot read the old one
      assert.ok((await download(p,'#exportPngBtn')).equals(png));
    }
    await p.locator('#sourceCompareBtn').tap();await p.locator('#sourceCompareOverlay').waitFor();
    await p.locator('#sourceCompareCraft').tap();
    await p.waitForFunction(()=>!!window.BeadifyApp._recentChart&&window.BeadifyApp._recentChart.records.length===2&&document.querySelector('#boardsPdfBtn').disabled===false);
    assert.equal(await jobs(),2,'an actual craft choice starts another solver job');
    await p.locator('#sourceCompareBtn').tap();await p.locator('#sourceCompareCraft').tap();
    await p.waitForFunction(()=>document.querySelector('#boardsPdfBtn').disabled===false&&window.BeadifyApp._pendingJob==null);
    assert.equal(await jobs(),2,'returning to first options reuses the first exact result');
    assert.ok((await download(p)).equals(old));

    await p.locator('#diagramToolsSummary').tap();
    await p.locator('#cellEditBtn').tap();
    const change=p.locator('#cellEditColor'),beforeColor=await change.inputValue();
    const values=await change.locator('option').evaluateAll(opts=>opts.map(x=>x.value));
    await change.selectOption(values.find(x=>x!=='-1'&&x!==beforeColor));
    await p.locator('#cellEditApply').tap();
    assert.notDeepEqual(await data(),orig);
    await p.keyboard.press('Escape');
    await primary.tap();await p.waitForFunction(()=>document.querySelector('#toast').textContent==='图纸已生成 · 已复用相同照片和设置');
    assert.ok((await download(p)).equals(old),'manual edits never mutate the stored generation');
    const used=await p.evaluate(()=>window.BeadifyApp._recentChart.bytes);
    assert.ok(used<=256*1024);

    await p.locator('#fileInput').setInputFiles({name:'separate-photo.jpg',mimeType:'image/jpeg',buffer:await readFile(photo)});
    await p.waitForFunction(()=>document.querySelector('#sourceReadyName').textContent==='separate-photo.jpg');
    assert.equal(await p.evaluate(()=>window.BeadifyApp._recentChart),null,'changing a photo drops the memo even if its raster looks identical');
    await primary.tap();await buttons.waitFor({timeout:45000});assert.equal(await jobs(),3);
    assert.deepEqual(errors,[]);
    console.log('320px real NASA photo: initial after JPEG decode '+Math.round(first)+' ms; exact repeat '+repeated.map(Math.round).join('/')+' ms; PNG bytes, PDF bytes and grid exact; new settings or replacement runs real matching; '+used+' bytes tracked.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
