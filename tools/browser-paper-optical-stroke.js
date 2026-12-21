'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const writer=process.env.BEADIFY_MINI_PAPER_SOURCE;
const {buildPatternPDF}=require(writer?path.join(writer,'public/js/pdfwriter.js'):'../public/js/pdfwriter.js');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const out=process.env.BEADIFY_MINI_PAPER_OUT;
const first=process.env.BEADIFY_CANID_PHOTO,second=process.env.BEADIFY_HERON_PHOTO;
const holdout=process.env.BEADIFY_OPTICAL_HOLDOUT==='1';
const fixtures=[...require('./symmetric-assembly-photos.json'),...require('./coarse-motif-confirmation-photos.json'),...require('./signed-witness-holdout-photos.json')];
async function pin(file,id){
  const original=fixtures.find(f=>f.id===id);
  const raw=await fs.readFile(file);
  assert.equal(createHash('sha256').update(raw).digest('hex'),original.sha256,id);
}
const voices=[];
async function save(p,sel,name){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator(sel).click()]);
  await d.saveAs(path.join(out,name+'.pdf'));return d.suggestedFilename();
}
async function scene(browser,width,name,file){
  const c=await browser.newContext({viewport:{width,height:width===320?568:900},
    ...(width===320?{isMobile:true,hasTouch:true}:null),acceptDownloads:true,reducedMotion:'reduce'});
  try{
    const p=await c.newPage();
    p.on('pageerror',error=>voices.push(error.message));await p.goto(url);
    const [input]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
    await input.setFiles(file);await p.locator('#sourceReady').waitFor();
    await p.locator('#boardPlanChoices [data-budget="4"]').click();
    await p.locator(width===320?'#mbGenerate':'#esGenerate').click();
    await p.locator('#resultActions').waitFor({timeout:90000});
    const size=(await p.locator('#gridPill').textContent()).match(/(\d+)\s*[×x]\s*(\d+)/);
    assert.ok(size&&+[size[1],size[2]].sort((a,b)=>b-a)[0]>29,'actual layout spans multiple 29-peg boards');
    const log=[];
    const fileName=await save(p,'#boardsPdfBtn',name+'-ordinary');
    const configs=[
      ['letter','mono',2.6],['a4','mono',2.6],['a4','mono',3.0],['a4','mono',2.0],['a4','mono',2.5],
      ['a4','mono',3.01],['letter','mono',5],['letter','mono',6],['a4','color',2.6],
      ['a4','mono',null]
    ];
    await p.locator('#paperOptionsBtn').click();await p.locator('#paperOverlay').waitFor();
    for(const [fmt,ink,mm] of configs){
      if(!(await p.locator('#paperOverlay').isVisible()))await p.locator('#paperOptionsBtn').click();
      await p.locator('#paperFormat').selectOption(fmt);
      await p.locator(ink==='mono'?'#paperMono':'#paperColor').check();
      await p.locator('#paperScale').setChecked(mm!==null);
      if(mm!==null)await p.locator('#paperPitch').fill(String(mm));
      const fn=await save(p,'#paperDownload',name+'-'+[fmt,ink,mm??'fit'].join('-'));
      log.push([fmt,ink,mm,fn]);
    }
    console.log(JSON.stringify({width,name,grid:size.slice(1),fileName,files:log}));
  }finally{await c.close()}
}
async function fixture(){
  const palette=Array.from({length:300},(_,i)=>({code:'MARD '+(i+1),hex:'#'+String(i+100000)}));
  const common={name:'mini synthetic 300',gridW:29,gridH:29,
    data:Int32Array.from({length:841},(_,i)=>i%palette.length),palette,deflate:null,paperInk:'mono'};
  for(const pitch of [2,2.5,2.6,3,3.01,6]){
    const bytes=await buildPatternPDF({...common,paperPitchMm:pitch});
    await fs.writeFile(path.join(out,'synthetic-a4-mono-'+pitch+'.pdf'),bytes);
  }
}
async function main(){
  assert.ok(out&&first&&second,'set paths for result PDFs and the two attributed originals');
  assert.equal(new URL(url).hostname,'127.0.0.1');
  await pin(first,holdout?'lighthouse':'canid');await pin(second,holdout?'zinnia-bee':'ocean-city-heron');
  await fs.mkdir(out,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    await scene(browser,320,holdout?'lighthouse':'canid',first);await scene(browser,1366,holdout?'zinnia':'heron',second);
    await fixture();assert.deepEqual(voices,[]);
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
