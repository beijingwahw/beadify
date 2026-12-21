'use strict';
/* An actual Chromium clipboard paste + simulated platform file drags across
   engines. All clipboard bytes come from the checked-in public sample. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const playwright=require('playwright');
const engine=process.env.BEADIFY_INTAKE_BROWSER||'chromium';
const base=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const screens=process.env.BEADIFY_INTAKE_SCREENS;
const baseline=process.env.BEADIFY_COLD_PASTE_BASELINE==='1';
async function hold(page){
  let release;
  const delay=new Promise(r=>{release=r});
  await page.route(u=>u.pathname.endsWith('/js/app.js'),async r=>{await delay;try{await r.continue()}catch(e){if(!page.isClosed())throw e}});
  const shell=baseline?null:page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/js/intake-shell.js'));
  await page.goto(new URL('?gallery=1',base).href,{waitUntil:'commit'});
  await page.locator('#esUpload').waitFor();
  if(shell)await (await shell).finished();
  assert.equal(await page.evaluate(()=>Boolean(window.BeadifyApp)),false);
  return release;
}
async function staged(page){
  return page.locator('#fileInput').evaluate(el=>Array.from(el.files,f=>[f.name,f.type]));
}
async function resolved(page){
  await page.locator('#sourceReady').waitFor({timeout:45000});
  assert.equal(await page.locator('#sourceReadyDims').textContent(),'384×384 px');
  assert.equal(await page.locator('#galleryOverlay').isVisible(),false,'the explicit photo wins over the automatic Gallery route');
  assert.deepEqual(await staged(page),[],'handoff consumes the staged file exactly once');
}
async function paste(browser){
  const ctx=await browser.newContext({viewport:{width:1366,height:900},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  const release=await hold(p);
  try{
    await p.evaluate(async()=>{
      const e=document.createElement('textarea');
      e.id='fixtureEditor';e.style='position:fixed;top:0;left:0;z-index:9999';document.body.append(e);e.focus();
      await navigator.clipboard.writeText('clipboard text is not a photo');
    });
    await p.keyboard.press('Control+v');
    await p.waitForFunction(()=>document.getElementById('fixtureEditor').value==='clipboard text is not a photo');
    await p.evaluate(async()=>{
      window.observedPhotoPaste=false;
      window.addEventListener('paste',e=>{if(Array.from(e.clipboardData.files).some(f=>f.type==='image/png'))window.observedPhotoPaste=true});
      const img=await createImageBitmap(await (await fetch('./assets/sample-earth.jpg')).blob());
      const can=document.createElement('canvas');can.width=img.width;can.height=img.height;can.getContext('2d').drawImage(img,0,0);img.close();
      const blob=await new Promise(resolve=>can.toBlob(resolve,'image/png'));
      await navigator.clipboard.write([new window.ClipboardItem({'image/png':blob})]);
    });
    // A genuine image paste into an editing field must not replace the chart.
    await p.keyboard.press('Control+v');await p.waitForFunction(()=>window.observedPhotoPaste);
    assert.deepEqual(await staged(p),[]);
    await p.evaluate(()=>{document.getElementById('fixtureEditor').remove();window.observedPhotoPaste=false});
    await p.keyboard.press('Control+v');await p.waitForFunction(()=>window.observedPhotoPaste);
    assert.equal(await p.evaluate(()=>Boolean(window.BeadifyApp)),false);
    if(baseline){
      assert.deepEqual(await staged(p),[]);
      assert.equal(await p.locator('#coldIntakeStatus').isVisible(),false);
      console.log('Chromium baseline: actual PNG arrives at the document during boot but is lost.');
      return;
    }
    assert.equal((await staged(p))[0]?.[1],'image/png');
    await p.locator('#coldIntakeStatus').waitFor();
    if(screens)await p.screenshot({path:path.join(screens,'cold-clipboard.png')});
  }finally{release()}
  try{
    await resolved(p);
    await p.evaluate(async()=>{
      // The full application owns the normal paste after boot. A different
      // raster size proves it loaded rather than reusing the staged photo.
      const can=document.createElement('canvas');can.width=128;can.height=64;
      can.getContext('2d').fillRect(0,0,128,64);
      const blob=await new Promise(resolve=>can.toBlob(resolve,'image/png'));
      await navigator.clipboard.write([new window.ClipboardItem({'image/png':blob})]);
    });
    await p.keyboard.press('Control+v');
    await p.waitForFunction(()=>document.getElementById('sourceReadyDims').textContent==='128×64 px');
    assert.deepEqual(await staged(p),[]);
    assert.deepEqual(errors,[]);
    console.log('Chromium: real text paste preserved; a cold PNG survives exactly once; the ordinary workbench owns the next PNG.');
  }finally{await ctx.close()}
}
async function drop(browser){
  for(const [width,height] of [[320,568],[1366,900]]){
    const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
    try{
      const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));const release=await hold(p);
      try{
        const outcomes=await p.evaluate(async()=>{
          const jpeg=await (await fetch('./assets/sample-earth.jpg')).blob();
          const transfers=(entries,text)=>{
            const dt=new window.DataTransfer();
            for(const [name,type,bits] of entries)dt.items.add(new window.File([bits],name,{type}));
            if(text)dt.setData('text/plain',text);
            return dt;
          };
          const send=(target,kind,dt)=>!target.dispatchEvent(new window.DragEvent(kind,{bubbles:true,cancelable:true,dataTransfer:dt}));
          const area=document.getElementById('canvasArea'),editor=document.createElement('textarea');document.body.append(editor);
          const unknown=transfers([['fixture.txt','text/plain','not a photo']]);
          const photo=transfers([['aux.txt','text/plain','metadata'],['first.jpg','image/jpeg',jpeg]]);
          const latest=transfers([['latest.JPG','application/octet-stream',jpeg]]);
          const name=()=>document.getElementById('fileInput').files[0]?.name||null;
          const out=[
            send(area,'dragover',transfers([],'text')),send(editor,'drop',photo),name(),
            send(document.body,'drop',photo),name(),
            send(area,'drop',unknown),name(),
            send(area,'dragover',photo),send(area,'drop',photo),name(),
            send(area,'drop',latest),name(),
          ];
          editor.remove();return out;
        });
        assert.deepEqual(outcomes,[false,false,null,true,null,true,null,true,true,'first.jpg',true,'latest.JPG']);
        assert.deepEqual(await staged(p),[['latest.JPG','application/octet-stream']],'a second explicit photo replaces the first while everything is still local');
        await p.locator('#coldIntakeStatus').waitFor();
      }finally{release()}
      await resolved(p);
      assert.ok((await p.locator('#sourceReadyName').textContent()).includes('latest.JPG'));
      assert.deepEqual(errors,[]);
      console.log(engine+' '+width+'px: simulated file drag/drop stages only the newest eligible local image; text and editable targets are not intercepted.');
    }finally{await ctx.close()}
  }
}
(async()=>{
  if(screens)await fs.mkdir(screens,{recursive:true});
  const browser=await playwright[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    if(engine==='chromium')await paste(browser);
    if(!baseline)await drop(browser);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
