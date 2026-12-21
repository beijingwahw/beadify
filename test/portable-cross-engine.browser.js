'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {pdfPageStreams}=require('./pdf-structure.js');
const {physicalSingles}=require('../tools/pair-contrast.js');
const pw=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const source=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function getFile(p,sel){
  const [d]=await Promise.all([p.waitForEvent('download',{timeout:35000}),p.locator(sel).click()]);
  return {name:d.suggestedFilename(),data:await readFile(await d.path())};
}
function commands(pdf){
  return pdfPageStreams(pdf).join('\n').split('\n').slice(1).join('\n'); // omit the original deliberately private title
}
async function progress(p,n){
  await p.locator('#assemblyBtn').click();
  await p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' / 29'),n);
}
async function maker(browser){
  const c=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
  try{
    const p=await c.newPage();await p.goto(url);
    await p.locator('#fileInput').setInputFiles({name:'private-fixture-filename.jpg',mimeType:'image/jpeg',buffer:await readFile(source)});
    await p.locator('#sourceReady').waitFor();
    await p.locator('#boardPlanChoices [data-budget="1"]').click();
    await p.locator('#mbGenerate').click();await p.locator('#resultActions').waitFor({timeout:60000});
    await progress(p,0);
    await p.locator('#asmNext').click();await p.locator('#asmNext').click();
    await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 2 / 29'));
    await p.keyboard.press('Escape');
    const paper=await getFile(p,'#boardsPdfBtn');
    await p.locator('#portableOpen').click();
    const file=await getFile(p,'#portableDownload');
    assert.equal(file.name,'Beadify-29x29.beadify');
    assert.equal(file.data.includes('private-fixture-filename'),false);
    assert.equal(file.data.includes('data:image'),false);
    const model=JSON.parse(file.data.toString('utf8'));
    assert.equal(model.progress.done[0],3);
    return {file,paper,model};
  }finally{await c.close()}
}
async function recipient(browser,example){
  const c=await browser.newContext({viewport:{width:320,height:568},acceptDownloads:true});
  try{
    const p=await c.newPage();await p.goto(url);
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:25000});
    await c.setOffline(true);await p.reload();
    const api=[];
    p.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(r.url())});
    const before=await p.evaluate(()=>localStorage.getItem('beadify:stock:v1'));
    const archive={name:example.file.name,mimeType:'application/octet-stream',buffer:example.file.data};
    await p.locator('#portableOpen').click();
    await p.locator('#portableInput').setInputFiles(archive);
    await p.locator('#portablePreview').waitFor();
    assert.match(await p.locator('#portableMeta').textContent(),/29 × 29 格.*已确认 2 行/);
    await p.locator('#portableApply').click();
    assert.equal(await p.locator('#sourceCompareBtn').isVisible(),false,'no photo was copied');
    const current=await p.evaluate(()=>{
      const a=window.BeadifyApp.state;
      return {w:a.gridW,h:a.gridH,grid:Array.from(a.result)};
    });
    assert.equal(await p.locator('#statSingles').textContent(),String(physicalSingles(current.grid,current.w,current.h).physicalSingles),
      'restored chart shows its physical count even with no camera source');

    const paper=await getFile(p,'#boardsPdfBtn');
    assert.equal(paper.name,example.paper.name);
    const actual=commands(paper.data),expected=commands(example.paper.data);
    assert.ok(actual.includes('BOARD 1/1'));
    assert.ok(actual===expected,'same physical layout, labels, and material counts');
    await progress(p,2);await p.locator('#asmNext').click();
    await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 3 / 29'));
    await p.keyboard.press('Escape');
    await p.locator('#portableOpen').click();await p.locator('#portableInput').setInputFiles(archive);
    await p.locator('#portableApply').click();await progress(p,3);
    assert.equal(await p.evaluate(()=>localStorage.getItem('beadify:stock:v1')),before);
    assert.deepEqual(api,[]);
    return {bytes:paper.data.length};
  }finally{await c.close()}
}
async function run(){
  const browsers=[];
  try{
    for(const n of ['webkit','chromium','firefox']){
      browsers.push({name:n,browser:await pw[n].launch({executablePath:n==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined})});
    }
    const example=await maker(browsers[0].browser);
    console.log('Linux WebKit '+browsers[0].browser.version()+': '+example.file.data.length+' B, '+example.model.colors.length+' real colors, two confirmed rows, no photo/filename.');
    for(const {name,browser} of browsers.slice(1)){
      const result=await recipient(browser,example);
      console.log(name+' '+browser.version()+' offline: identical printed geometry and material legend ('+result.bytes+' PDF bytes); two rows restored, three preserved locally; no stock or API call.');
    }
  }finally{for(const x of browsers)await x.browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
