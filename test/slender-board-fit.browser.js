/* global window,document,localStorage */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const {createHash}=require('node:crypto');
const {pdfPageStreams}=require('./pdf-structure.js');
const e=process.env,url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',file=e.BEADIFY_SLENDER_LEAF;
const width=+(e.BEADIFY_WIDTH||320),before=e.BEADIFY_SLENDER_REFERENCE==='1';
const hash=b=>createHash('sha256').update(b).digest('hex');
const id=(p,name)=>p.locator('#'+name);const choose=(p,n)=>p.locator('#boardPlanChoices button[data-budget="'+n+'"]');
async function save(p,name){
 const ev=p.waitForEvent('download',{timeout:25000});ev.catch(()=>{});
 await id(p,name).click();const d=await ev;return {name:d.suggestedFilename(),data:await fs.readFile(await d.path())};
}
async function pick(p,via,input){
 const ev=p.waitForEvent('filechooser',{timeout:15000});ev.catch(()=>{});
 await id(p,via).click();await (await ev).setFiles(input);
 await id(p,'sourceReady').waitFor();
 await p.waitForFunction(name=>window.BeadifyApp.state.srcName===name,input.name);
}
function read(p){return p.evaluate(()=>{
 const a=window.BeadifyApp,{beadSize:columns,src,srcName,gridW,gridH,result}=a.state;
 const general=a.el.beadSize;
 return {source:[src?.width||0,src?.height||0],name:srcName,columns,min:+general.min,value:+general.value,
   budget:a._boardBudget??null,temporary:!!a._compactBoardWidth,
   shape:result?[gridW,gridH]:null,grid:result?[...result]:null};
});}
async function fit(p){
 await choose(p,1).click();assert.equal(await choose(p,1).getAttribute('aria-pressed'),'true');return read(p);
}
async function rgbStripe(p,height){
 const b=await p.evaluate(h=>{
  const c=document.createElement('canvas');c.width=12;c.height=h;const ctx=c.getContext('2d');
  ctx.fillStyle='#8f3230';ctx.fillRect(0,0,12,h);ctx.fillStyle='#ae8c2e';ctx.fillRect(0,h/3,12,h/3);
  return c.toDataURL('image/png').split(',')[1];
 },height);
 return {name:'boundary-'+height+'.png',mimeType:'image/png',buffer:Buffer.from(b,'base64')};
}
async function cropWider(p){
 await id(p,'sourceCompareBtn').click();await id(p,'sourceCompareCrop').click();
 const crop=id(p,'cropCanvas');await crop.waitFor();const box=await crop.boundingBox();
 assert.ok(box&&box.width>40&&box.height>70);
 for(const [x,y] of [[.08,.16],[.92,.84]])await crop.click({position:{x:box.width*x,y:box.height*y}});
 await id(p,'cropApply').click();
 await id(p,'cropOverlay').waitFor({state:'hidden'});
 const after=await read(p),[w,h]=after.source;
 const expected=Array.from({length:29},(_,i)=>i+1).filter(n=>Math.round(n*h/w)<=29).at(-1);
 assert.ok(expected>=12&&expected<=29);
 assert.deepEqual([after.columns,after.value,after.min,after.budget,after.temporary],[expected,expected,12,1,false]);
 await id(p,width===320?'mbGenerate':'generateBtn').click();await p.waitForFunction(()=>window.BeadifyApp.state.gridW!==11);
 const paper=await save(p,'boardsPdfBtn');assert.equal(boards(paper).length,1);
 return after.source;
}
const boards=paper=>pdfPageStreams(paper.data).map(x=>x.match(/Td \(BOARD (\d+)\/(\d+) - cols/)?.slice(1)).filter(Boolean);
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(file);
 const registered=require('../tools/matte-motif-photos.json').find(r=>r.id==='leaf');
 assert.ok(registered);const bytes=await fs.readFile(file);
 // Source uses the existing independently registered author fixture.
 assert.equal(hash(bytes),registered.sha256);
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width,height:width===320?568:900},acceptDownloads:true,serviceWorkers:'block',
    reducedMotion:'reduce',hasTouch:width===320,isMobile:width===320&&engine!=='firefox'});
  try{
   const p=await c.newPage(),error=[],network=[];
   p.on('pageerror',x=>error.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))network.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp);
   const leaf={name:'skeleton-leaf.png',mimeType:'image/png',buffer:bytes};
   await pick(p,'esUpload',leaf);
   const ready=await read(p);assert.deepEqual([ready.source,ready.columns,ready.min],[[573,1466],48,12]);
   if(before){assert.equal(await choose(p,1).isDisabled(),true);console.log(JSON.stringify({engine,width,before,reason:'general slider floor'}));return;}
   const low=await fit(p);
   assert.deepEqual([low.columns,low.min,low.value,low.budget,low.temporary],[11,11,11,1,true]);
   assert.match(await id(p,'boardPlanSummary').textContent(),/11 × 28 格.*1 板.*整张照片.*细节较少/);
   await id(p,width===320?'mbGenerate':'esGenerate').click();await id(p,'resultActions').waitFor();
   const first=await read(p);assert.deepEqual(first.shape,[11,28]);
   assert.ok(first.grid.some(v=>v<0)&&first.grid.some(v=>v>=0));
   const prevPaper=await save(p,'boardsPdfBtn');assert.deepEqual(boards(prevPaper),[['1','1']]);
   await id(p,'assemblyBtn').click();await id(p,'assemblyOverlay').waitFor();
   assert.match(await id(p,'asmBoardLabel').textContent(),/板 1\/1/);
   await p.keyboard.press('Escape');await id(p,'assemblyOverlay').waitFor({state:'hidden'});
   await id(p,'portableOpen').click();
   const portable=await save(p,'portableDownload');assert.match(portable.name,/\.beadify$/);
   await id(p,'portableClose').click();
   const exported=hash(prevPaper.data);
   // Re-cropping preserves the board cap and returns to the ordinary slider
   // range once that geometry is viable again.
   const crop=await cropWider(p);
   await id(p,'portableOpen').click();await id(p,'portableInput').setInputFiles({name:'slender.beadify',mimeType:'application/octet-stream',buffer:portable.data});
   await id(p,'portablePreview').waitFor();await id(p,'portableApply').click();await id(p,'portableOverlay').waitFor({state:'hidden'});
   const restored=await read(p);assert.deepEqual(restored.grid,first.grid);assert.deepEqual(restored.shape,first.shape);
   assert.deepEqual(boards(await save(p,'boardsPdfBtn')),[['1','1']]);
   // Fresh session validates the ordinary remembered width, board eligibility,
   // and exact tie rounding without relying on an old open chart's controls.
   await p.reload({waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp);
   await pick(p,'esUpload',await rgbStripe(p,360));
   assert.equal(await choose(p,1).isDisabled(),true);
   await pick(p,'esReplace',await rgbStripe(p,353));
   const edge=await fit(p);assert.equal(edge.columns,1);
   const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('beadify:settings:v3')));
   assert.ok(saved.beadSize>=12);
   await pick(p,'esReplace',{name:'ordinary.png',mimeType:'image/png',buffer:(await rgbStripe(p,12)).buffer});
   const ordinary=await read(p);assert.deepEqual([ordinary.columns,ordinary.min,ordinary.value,ordinary.temporary],[saved.beadSize,12,saved.beadSize,false]);
   assert.deepEqual(error,[]);assert.deepEqual(network,[]);
   console.log(JSON.stringify({engine,width,source:first.source,shape:first.shape,beads:first.grid.filter(v=>v>=0).length,
     originalPdf:exported,restoredGridExact:true,reCrop:crop,edge:[edge.columns,29],remembered:saved.beadSize,normal:ordinary.columns}));
  }finally{await c.close()}
 }finally{await b.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
