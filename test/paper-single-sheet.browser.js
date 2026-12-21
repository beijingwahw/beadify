/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const playwright=require('playwright'),{pdfPageStreams}=require('./pdf-structure.js');
const e=process.env,url=e.BEADIFY_URL,target=e.BEADIFY_PAPER_SHEET_SHOTS,engine=e.BEADIFY_ENGINE||'chromium';
const offline=e.BEADIFY_PAPER_MODE_OFFLINE==='1',fromDemo=e.BEADIFY_PAPER_FROM_DEMO==='1',localized=e.BEADIFY_PAPER_LOCALIZED_NAME==='1';
const node=(p,k)=>p.locator('#'+k),sha=b=>createHash('sha256').update(b).digest('hex');
const cells=s=>[...s.matchAll(/\bTm \((\d+)\) Tj/g)].map(x=>Number(x[1]));
async function beginDownload(p){
 const job=p.waitForEvent('download',{timeout:45000});job.catch(()=>{});
 await node(p,'paperDownload').focus();await p.keyboard.press('Enter');
 return {job};
}
async function read(job){
 const d=await job,b=await fs.readFile(await d.path());
 assert.equal(b.subarray(0,4).toString(),'%PDF');
 return {name:d.suggestedFilename(),body:b};
}
async function options(p,mono){
 await node(p,'paperOptionsBtn').click();await node(p,'paperOverlay').waitFor();
 if(!await node(p,'paperScale').isChecked())await node(p,'paperScale').check();
 if(mono)await node(p,'paperMono').check();else await node(p,'paperColor').check();
 await node(p,'paperSingle').waitFor({state:'visible'});
 assert.equal(await node(p,'paperSingle').isChecked(),false,'one sheet is never preselected on open');
}
async function pair(p,width){
 const mono=width===320,suffix=mono?'-mono':'';
 await options(p,mono);
 const defaultPdf=await read((await beginDownload(p)).job);
 assert.equal(defaultPdf.name,'beadify-boards-29x29'+suffix+'-5mm.pdf');
 assert.equal(pdfPageStreams(defaultPdf.body).length,2,'default exact download still contains its full cover');
 await options(p,mono);
 await node(p,'paperSingle').focus();await p.keyboard.press('Space');
 assert.equal(await node(p,'paperSingle').isChecked(),true);
 assert.match(await node(p,'paperFixedHint').textContent(),/横竖标尺.*50 毫米/);
 const placement=await p.evaluate(()=>{
   const r=document.getElementById('paperSingleOption'),a=r.closest('.modal-body').getBoundingClientRect(),b=r.getBoundingClientRect();
   const d=document.getElementById('paperDownload').getBoundingClientRect();
   return {optionTop:b.top,optionBottom:b.bottom,bodyTop:a.top,bodyBottom:a.bottom,downloadHeight:d.height,downloadBottom:d.bottom};
 });
 assert.ok(placement.optionTop>=placement.bodyTop-1&&placement.optionBottom<=placement.bodyBottom+1,
   'the whole chosen checkbox, label and description fit between the pinned heading and footer');
 assert.ok(placement.downloadHeight>=44&&placement.downloadBottom<=(e.BEADIFY_HEIGHT?+e.BEADIFY_HEIGHT:width===320?568:900)+.1);
 if(target)await p.screenshot({path:path.join(target,'single-paper-choice-'+width+(e.BEADIFY_HEIGHT?('-'+e.BEADIFY_HEIGHT):'')+'.png')});
 // Same actual snapshots and compression path, not mocked export bytes.
 await p.evaluate(()=>{
   const Real=window.CompressionStream;
   window.releaseCompactPaper=null;
   window.CompressionStream=class Held {
     constructor(format){
      const real=new Real(format),gate=new window.TransformStream({
        async transform(chunk,controller){
          if(!window.releaseCompactPaper)await new Promise(resolve=>{
            window.releaseCompactPaper=()=>{window.CompressionStream=Real;resolve();};
          });
          controller.enqueue(chunk);
        }
      });
      this.writable=real.writable;this.readable=real.readable.pipeThrough(gate);
     }
   };
 });
 const older=await beginDownload(p);
 await p.waitForFunction(()=>!!window.releaseCompactPaper);
 assert.equal(await p.evaluate(()=>document.activeElement.id),'paperDownload');
 await node(p,'paperSingle').uncheck();
 await p.evaluate(()=>window.releaseCompactPaper());
 const compact=await read(older.job);
 const books=pdfPageStreams(defaultPdf.body),sheets=pdfPageStreams(compact.body);
 assert.equal(compact.name,'beadify-boards-29x29'+suffix+'-5mm-single-page.pdf');
 assert.equal(sheets.length,1);
 assert.equal(cells(sheets[0]).length,841);assert.deepEqual(cells(books[1]),cells(sheets[0]));
 assert.match(sheets[0],/Compare peg centers, not bead diameter\./);
 assert.match(sheets[0],/50 mm vertical/);
 if(localized){
   const title='黄昏花园 🌼.jpg';
   const meta=Array.from({length:title.length},(_,i)=>title.charCodeAt(i).toString(16).toUpperCase().padStart(4,'0')).join('');
   assert.ok(sheets[0].includes('(Single-board sheet) Tj'));
   assert.ok(compact.body.includes('/Title <FEFF'+meta+'>'));
 }
 assert.match(await node(p,'paperReceipt').textContent(),/当前选项还未下载/);
 assert.equal(await node(p,'paperOverlay').isVisible(),true);
 const later=await read((await beginDownload(p)).job);
 assert.deepEqual(later,defaultPdf,'unchecked edition stays current after the earlier one-sheet file');
 await options(p,mono);
 await node(p,'paperSingle').check();
 await node(p,'paperFormat').selectOption('letter');
 assert.equal(await node(p,'paperSingleOption').isVisible(),false);
 const letter=await read((await beginDownload(p)).job);
 assert.equal(letter.name,'beadify-boards-29x29-letter'+suffix+'-5mm.pdf');assert.equal(pdfPageStreams(letter.body).length,2);
 await node(p,'paperOptionsBtn').click();await node(p,'paperFormat').selectOption('a4');
 await node(p,'paperSingle').waitFor({state:'visible'});assert.equal(await node(p,'paperSingle').isChecked(),false);
 await node(p,'paperSingle').check();
 await node(p,'paperPitch').fill('6');
 assert.equal(await node(p,'paperSingleOption').isVisible(),false);
 const large=await read((await beginDownload(p)).job);
 assert.equal(large.name,'beadify-boards-29x29'+suffix+'-6mm.pdf');assert.equal(pdfPageStreams(large.body).length,2);
 return {engine,offline,fromDemo,localized,width,placement,readableNames:[defaultPdf.name,compact.name,letter.name,large.name],
   samePegNumbers:841,liveLateReceipt:true,defaultUnchanged:sha(defaultPdf.body),oneSheet:sha(compact.body),
   letterAndDenseBailouts:true};
}
async function actualOfflineDemo(p,width){
 await node(p,'esSample').click();await node(p,'resultActions').waitFor({timeout:90000});
 if(width===320)await node(p,'mbControls').click();
 await p.locator('#beadPresets [data-val="29"]').click();
 await p.waitForFunction(()=>{const a=window.BeadifyApp;return a.state.gridW===29&&a.state.gridH===29&&!a._pendingJob&&!a._genQueued;});
 if(width===320&&await node(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
 await options(p,true);
 const before=await read((await beginDownload(p)).job);
 await options(p,true);
 await node(p,'paperSingle').check();
 const after=await read((await beginDownload(p)).job);
 const regular=pdfPageStreams(before.body),sheet=pdfPageStreams(after.body);
 assert.equal(regular.length,2);assert.equal(sheet.length,1);
 assert.equal(after.name,'beadify-boards-29x29-mono-5mm-single-page.pdf');
 assert.equal(cells(sheet[0]).length,841);assert.deepEqual(cells(regular[1]),cells(sheet[0]));
 assert.ok(sheet[0].includes('(Single-board sheet) Tj'));
 const title='地球 · NASA 阿波罗 17 号';
 const hex=Array.from({length:title.length},(_,i)=>title.charCodeAt(i).toString(16).toUpperCase().padStart(4,'0')).join('');
 assert.ok(after.body.includes('/Title <FEFF'+hex+'>'));
 return {engine,offline,width,realDemo:true,samePegNumbers:841,defaultUnchanged:sha(before.body),oneSheet:sha(after.body)};
}
async function main(){
 assert.equal(new URL(url).hostname,'127.0.0.1');const photo=await fs.readFile(e.BEADIFY_PAPER_EARTH||path.join(__dirname,'../public/assets/sample-earth.jpg'));assert.equal(sha(photo),'5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087');
 const b=await playwright[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  for(const width of e.BEADIFY_WIDTH?[+e.BEADIFY_WIDTH]:[320,1366]){
   const ctx=await b.newContext({viewport:{width,height:e.BEADIFY_HEIGHT?+e.BEADIFY_HEIGHT:width===320?568:900},hasTouch:width===320,isMobile:width===320&&engine!=='firefox',
     serviceWorkers:offline?'allow':'block',reducedMotion:'reduce',acceptDownloads:true});
   try{
    const p=await ctx.newPage(),errs=[],other=[];
    p.on('pageerror',x=>errs.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))other.push(r.url());});
    await p.goto(url,{waitUntil:'domcontentloaded',timeout:90000});await p.waitForFunction(()=>!!window.BeadifyApp);
    if(offline){
      await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller);
      await ctx.setOffline(true);await p.reload({waitUntil:'domcontentloaded',timeout:90000});
      await p.waitForFunction(()=>!!window.BeadifyApp);
    }
    if(fromDemo){
      console.log(JSON.stringify(await actualOfflineDemo(p,width)));
      assert.deepEqual(errs,[]);assert.deepEqual(other,[]);
      continue;
    }
    await node(p,'fileInput').setInputFiles({name:localized?'黄昏花园 🌼.jpg':'NASA Blue Marble.jpg',mimeType:'image/jpeg',buffer:photo});
    await node(p,'sourceReady').waitFor();
    await p.locator('#boardPlanChoices button[data-budget="1"]').click();
    await node(p,width===320?'mbGenerate':'esGenerate').click();
    await node(p,'resultActions').waitFor({timeout:90000});
    console.log(JSON.stringify(await pair(p,width)));
    assert.deepEqual(errs,[]);assert.deepEqual(other,[]);
   }finally{await ctx.close();}
  }
 }finally{await b.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
