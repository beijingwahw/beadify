'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {pdfPageStreams}=require('../test/pdf-structure.js');
const {chromium}=require('playwright');
const base=process.env.BEADIFY_BASE_URL,next=process.env.BEADIFY_URL;
const root=process.env.BEADIFY_FULL_PAPER_FIXTURES;
async function load(p,url){
  await p.goto(url);await p.locator('#portableOpen').click();
  await p.locator('#portableInput').setInputFiles(path.join(root,'zinnia-192x128.beadify'));
  await p.locator('#portablePreview').waitFor();await p.locator('#portableApply').click();
  await p.locator('#resultActions').waitFor();
}
async function expected(p){
  const [file]=await Promise.all([p.waitForEvent('download',{timeout:90000}),p.locator('#boardsPdfBtn').click()]);
  return readFile(await file.path());
}
async function instrument(p){
  let arrival,letGo;
  const starts=new Promise(r=>{arrival=r;});
  const release=new Promise(r=>{letGo=r;});
  await p.route('**/js/paper-export-worker.js',async route=>{
    arrival();await release;await route.continue();
  });
  return {starts,letGo};
}
const pattern=p=>p.evaluate(()=>[...window.BeadifyApp.state.result]);
async function main(){
  assert.ok(root&&[base,next].every(u=>new URL(u).hostname==='127.0.0.1'));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const c=await browser.newContext({viewport:{width:320,height:568},acceptDownloads:true,
      reducedMotion:'reduce',serviceWorkers:'block'});
    const p=await c.newPage();
    await load(p,base);const exact=await expected(p);await load(p,next);
    const original=await pattern(p);
    const counts=new Map();for(const c of original)counts.set(c,1+(counts.get(c)||0));
    const at=original.findIndex((color,i)=>i>2000&&color>=0&&counts.get(color)>=3);
    assert.ok(at>2000);
    const x=at%192+1,y=Math.floor(at/192)+1,tile=Math.floor((x-1)/29)+7*Math.floor((y-1)/29)+1;
    const {starts,letGo}=await instrument(p);
    const full=p.waitForEvent('download',{timeout:90000});
    try{
      await p.locator('#boardsPdfBtn').click();
      await Promise.race([starts,new Promise((_,j)=>setTimeout(()=>j(Error('Large paper worker request did not start')),5000))]);
      // This true editor input must be usable while the paper is being made.
      await p.locator('#diagramToolsSummary').click();await p.locator('#cellEditBtn').click();
      await p.locator('#cellEditX').fill(String(x));await p.locator('#cellEditX').press('Tab');
      await p.locator('#cellEditY').fill(String(y));await p.locator('#cellEditY').press('Tab');
      await p.locator('#cellEditColor').selectOption('-1');
      await p.locator('#cellEditApply').click();
      const changed=original.slice();changed[at]=-1;
      assert.deepEqual(await pattern(p),changed);
      letGo();
      const result=await full;
      assert.deepEqual(await readFile(await result.path()),exact);
      assert.match(result.suggestedFilename(),/192x128\.pdf$/);
      assert.deepEqual(await pattern(p),changed);
      await p.keyboard.press('Escape');
      const tools=p.locator('#diagramTools');
      if(!await tools.evaluate(el=>el.open))await p.locator('#diagramToolsSummary').click();
      await p.locator('#cellEditBtn').click();
      const replacement=p.locator('#cellEditReplacementBtn');await replacement.waitFor();
      const [reprint]=await Promise.all([p.waitForEvent('download',{timeout:90000}),replacement.click()]);
      const boards=pdfPageStreams(await readFile(await reprint.path())).flatMap(stream=>[...stream.matchAll(/Td \(BOARD (\d+)\//g)].map(x=>Number(x[1])));
      assert.deepEqual(boards,[tile]);
      console.log(JSON.stringify({large:[192,128],edited:[x,y],reprintBoard:tile,heldWorker:true,materialStateEditable:true,initialPdfByteExact:true}));
    }finally{letGo();}
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
