'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright'),path=require('node:path');
const {createHash}=require('node:crypto'),{pdfPageStreams}=require('./pdf-structure.js');
const e=process.env,engine=e.BEADIFY_ADVISOR_ENGINE||'chromium',w=+(e.BEADIFY_ADVISOR_WIDTH||320),phone=w<600;
const url=e.BEADIFY_URL||'http://127.0.0.1:3000/',prior=e.BEADIFY_ADVISOR_BASELINE==='1';
const photo=e.BEADIFY_ADVISOR_PHOTO||path.join(__dirname,'..','public','assets/sample-earth.jpg'),out=e.BEADIFY_ADVISOR_OUT;
const key=(p,id)=>p.locator('#'+id),sha=x=>createHash('sha256').update(x).digest('hex');
const contains=(node,txt)=>node.textContent.includes(txt);
async function pdf(p){
 const[d]=await Promise.all([p.waitForEvent('download'),key(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await d.path());assert.match(bytes.subarray(0,8).toString(),/^%PDF-/);return bytes;
}
async function controls(p){
 if(phone&&await key(p,'mbControls').getAttribute('aria-expanded')!=='true')await key(p,'mbControls').click();
}
async function report(p){
 return p.evaluate(()=>{
  const a=window.BeadifyApp,r=a._scanRec;
  return {chosen:r,rows:a._scanResults,boardSize:a.renderer.BOARD_SIZE};
 });
}
(async()=>{
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await b.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
   serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce'});
  try{
   const p=await c.newPage(),errors=[],extra=[];
   p.on('pageerror',x=>errors.push(x.message));
   p.on('request',x=>{if(!x.url().startsWith(new URL(url).origin+'/')&&!x.url().startsWith('blob:'))extra.push(x.url())});
   await p.goto(url);
   await key(p,'fileInput').setInputFiles(photo);await key(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   await key(p,phone?'mbGenerate':'esGenerate').click();
   await key(p,'resultActions').waitFor({timeout:50000});
   const old=await pdf(p);
   if(await key(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await key(p,'beginnerToggle').click();
   await controls(p);
   const trigger=key(p,'scanBtn');
   await trigger.waitFor();await trigger.focus();
   assert.equal(await p.evaluate(()=>document.activeElement.id),'scanBtn','visible advisor accepts keyboard focus');
   await p.keyboard.press('Enter');await key(p,'scanOverlay').waitFor();
   await p.keyboard.press('Escape');
   await key(p,'scanOverlay').waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.activeElement.id==='scanBtn');
   if(!prior)assert.ok(await p.evaluate(()=>window.BeadifyApp._scanPhoto===null));
   if(phone)await p.keyboard.press('Escape');
   assert.deepEqual(await pdf(p),old,'abandoning an unfinished scan is non-destructive');
   await controls(p);
   await trigger.focus();await p.keyboard.press('Enter');
   await key(p,'scanRec').waitFor({timeout:100000});
   const data=await report(p),{gridW:x,gridH:y}=data.chosen;
   assert.ok(data.rows.length>=3);
   const boards=Math.ceil(x/data.boardSize)*Math.ceil(y/data.boardSize);
   if(out)await p.screenshot({path:out+'.recommendation.png'});
   if(!prior){
    assert.ok(await key(p,'scanRec').evaluate(contains,x+' × '+y+' 格 · '+boards+' 板'));
    assert.equal(await key(p,'scanApply').textContent(),'生成 '+boards+' 板图纸');
    if(boards!==1)assert.equal(await p.locator('.scan-size-change').textContent(),'当前 1 板；建议多 '+(boards-1)+' 板。');
    const screen=await key(p,'scanRec').boundingBox();assert.ok(screen.y>=0&&screen.y+screen.height<=(phone?568:900));
    assert.match(await key(p,'scanAnnounce').textContent(),new RegExp(boards+' 张拼板'));
    assert.equal(await key(p,'scanDetails').evaluate(e=>e.open),false);
    const primary=await key(p,'scanApply').boundingBox();assert.ok(primary.height>=44&&primary.width>=44);
    await key(p,'scanClose').focus();await p.keyboard.press('Shift+Tab');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'scanApply');
    await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'scanClose');
    const more=p.locator('#scanDetails summary');await more.focus();await p.keyboard.press('Enter');
    assert.equal(await key(p,'scanDetails').evaluate(e=>e.open),true);
    assert.equal(await key(p,'scanRows').locator('tr').count(),data.rows.filter(x=>x.beads>0).length);
    const canvas=await key(p,'scanChart').boundingBox();
    assert.ok(canvas.width>200&&canvas.width<w);
    if(e.BEADIFY_AXE_MODULE){
     await p.evaluate(require(e.BEADIFY_AXE_MODULE).source);
     const bad=await p.evaluate(async()=>{
      const r=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});
      return r.violations.map(x=>({id:x.id,nodes:x.nodes.map(n=>n.target)}));
     });
     assert.deepEqual(bad,[]);
    }
    if(out)await p.screenshot({path:out+'.details.png'});
    await more.focus();await p.keyboard.press('Space');
    assert.equal(await key(p,'scanDetails').evaluate(e=>e.open),false);
   }
   await key(p,'scanApply').focus();await p.keyboard.press('Enter');
   await key(p,'scanOverlay').waitFor({state:'hidden'});
   if(!prior)assert.ok(await p.evaluate(()=>window.BeadifyApp._scanPhoto===null));
   try{
    await p.waitForFunction(([x,y])=>{const a=window.BeadifyApp;return !a._pendingJob&&!a._genQueued&&!a._sourcePrep&&a.state.gridW===x&&a.state.gridH===y},[x,y],{timeout:90000});
   }catch(e){
    const progress=await p.evaluate(()=>{const a=window.BeadifyApp;return {w:a.state.gridW,h:a.state.gridH,cols:a.state.beadSize,requested:a._pendingJob?.gridW,queued:a._genQueued,worker:!!a.worker,workerFails:a._workerFails,result:a.state.result?.length,toast:document.getElementById('toast')?.textContent}});
    throw new Error('Physical advisor result not applied: '+JSON.stringify({expected:[x,y],progress,errors}),{cause:e});
   }
   const actual=await p.evaluate(()=>[...window.BeadifyApp.state.result]),bytes=await pdf(p);
   const tiles=pdfPageStreams(bytes).map(stream=>stream.match(/\(BOARD (\d+)\/(\d+) - cols /)).filter(Boolean);
   assert.deepEqual(tiles.map(m=>[+m[1],+m[2]]),Array.from({length:boards},(_,i)=>[i+1,boards]),
     'every physical board page is present, independently of legend continuation pages');
   if(!prior){
    await p.keyboard.press('Control+z');
    assert.deepEqual(await pdf(p),old,'undoing an accepted recommendation restores exact original paper');
    await p.keyboard.press('Control+Shift+z');
    assert.deepEqual(await pdf(p),bytes,'redo restores the accepted recommendation exactly');
   }
   const result={initial:sha(old),after:sha(bytes),actual:sha(Buffer.from(actual.map(v=>v+1))),data,boards};
   if(e.BEADIFY_ADVISOR_REFERENCE)assert.deepEqual(result,JSON.parse(await fs.readFile(e.BEADIFY_ADVISOR_REFERENCE,'utf8')));
   if(out)await fs.writeFile(out+'.json',JSON.stringify(result,null,2));
   assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
   console.log(engine,w,prior?'baseline':'physical first',x+'x'+y,boards+' actual board pages; exact numerical rows/print and reversible Escape/undo');
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
