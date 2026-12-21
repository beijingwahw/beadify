'use strict';
const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const path=require('node:path');
const {inflateSync}=require('node:zlib');
const pw=require('playwright');
const engine=process.env.BEADIFY_PAPER_BROWSER||'chromium',baseline=process.env.BEADIFY_PAPER_BASELINE==='1';
const letter=process.env.BEADIFY_EMPTY_PAPER_LETTER==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function download(p,id){
  const [f]=await Promise.all([p.waitForEvent('download'),p.locator('#'+id).click()]);
  return {bytes:await readFile(await f.path()),filename:f.suggestedFilename()};
}
function paper(bytes){
  const latin=bytes.toString('latin1'),streams=[];
  for(const m of latin.matchAll(/<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g)){
    const start=m.index+m[0].length,body=bytes.subarray(start,start+Number(m[1]));
    streams.push((m[2]?inflateSync(body):body).toString('latin1'));
  }
  const board=label=>streams.find(s=>s.includes('(BOARD '+label+'/4 - cols'));
  return {pages:Number(latin.match(/\/Type \/Pages \/Kids \[[^\]]+\] \/Count (\d+)/)?.[1]),board,cover:streams.find(s=>s.includes('BOARD MAP'))};
}
async function upload(p,cut){
  const png=Buffer.from(await p.evaluate(cut=>{
    const c=document.createElement('canvas');c.width=116;c.height=116;
    const x=c.getContext('2d');
    x.fillStyle='#F34D57';x.fillRect(4,8,46,40);
    x.fillStyle='#287278';x.fillRect(72,74,40,38);
    if(!cut){x.fillStyle='#ACD318';x.fillRect(66,6,44,36);x.fillRect(12,70,38,44)}
    return c.toDataURL().split(',')[1];
  },cut),'base64');
  await p.locator('#fileInput').setInputFiles({name:(cut?'斜对角拼板':'全部四板')+'.png',mimeType:'image/png',buffer:png});
  await p.locator('#sourceReady').waitFor();
}
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of process.env.BEADIFY_PAPER_WIDTH?[+process.env.BEADIFY_PAPER_WIDTH]:[320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},hasTouch:narrow,isMobile:narrow&&engine!=='firefox',
        reducedMotion:'reduce',acceptDownloads:true,serviceWorkers:'block'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
        const render=async cut=>{
          await upload(p,cut);await p.locator('#boardPlanChoices [data-budget="4"]').click();
          await p.locator(narrow?'#mbGenerate':'#esGenerate').click();
          await p.locator('#resultActions').waitFor({timeout:60000});
          assert.equal(await p.locator('#gridPill').textContent(),'58 × 58');
        };
        await render(true);
        const quick=await download(p,'boardsPdfBtn');
        let full=quick;
        if(letter){
          await p.locator('#paperOptionsBtn').click();
          await p.locator('#paperFormat').selectOption('letter');
          await p.locator('#paperMono').check();await p.locator('#paperScale').check();
          await p.locator('#paperPitch').fill('5.5');
          full=await download(p,'paperDownload');
        }
        const original=paper(full.bytes);
        assert.equal(original.pages,5);assert.ok([1,2,3,4].every(j=>original.board(j)));
        await p.evaluate(()=>{window.fullPaperBeforeBlank=window.BeadifyApp._lastFullPaper});
        if(baseline){assert.equal(await p.locator('#paperSkipBlank').count(),0);console.log(engine+' '+width+' original actual PDF prints 5 pages including 2 empty boards.');continue}
        await p.locator('#paperOptionsBtn').click();
        await p.locator('#paperSkipBlank').waitFor();
        assert.equal(await p.locator('#paperSkipBlank').isChecked(),false);
        await p.locator('#paperSkipBlank').check();
        const just=await download(p,'paperDownload'),used=paper(just.bytes);
        assert.equal(just.filename,letter?'beadify-boards-58x58-letter-mono-5.5mm-no-empty.pdf':'beadify-boards-58x58-no-empty.pdf');
        assert.equal(used.pages,3);assert.ok(used.board(1)&&used.board(4));assert.ok(!used.board(2)&&!used.board(3));
        assert.match(used.cover,/2 blank board pages omitted/);
        assert.deepEqual(used.board(1),original.board(1));assert.deepEqual(used.board(4),original.board(4));
        assert.ok([1,2,3,4].every(j=>used.cover.includes('('+j+') Tj')),'unprinted positions still appear in the paper assembly map');
        assert.ok(await p.evaluate(()=>window.BeadifyApp._lastFullPaper===window.fullPaperBeforeBlank),'a reduced set never replaces the complete reference');
        await p.locator('#paperOptionsBtn').click();
        assert.equal(await p.locator('#paperSkipBlank').isChecked(),false,'no persistent omission on a new paper export');
        await p.keyboard.press('Escape');
        assert.deepEqual((await download(p,'boardsPdfBtn')).bytes,quick.bytes,'normal quick export is still the exact full PDF');
        if(process.env.BEADIFY_SHOTS_DIR){
          await writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-full.pdf'),full.bytes);
          await writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-no-empty.pdf'),just.bytes);
        }
        await render(false);await p.locator('#paperOptionsBtn').click();
        assert.equal(await p.locator('#paperSkipBlank').isVisible(),false);
        assert.deepEqual(errors,[]);
        console.log(engine+' '+width+(letter?' Letter 5.5mm mono':' A4 color')+' 5→3 paper pages, original occupied board vectors, map labels and full export exact; no irrelevant option on a fully occupied photo.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
