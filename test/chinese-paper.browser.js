'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const {pdfPageStreams}=require('./pdf-structure.js');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const out=process.env.BEADIFY_PAPER_FIXTURE_OUT;
const name='黄昏花园 🌼.jpg',photo=path.join(__dirname,'../public/assets/sample-earth.jpg');
const exported=async(p,id)=>{
  const [d]=await Promise.all([p.waitForEvent('download',{timeout:30000}),p.locator(id).click()]);
  return fs.readFile(await d.path());
};
const samePrint=bytes=>pdfPageStreams(bytes).map(page=>page.split('\n').filter(line=>!line.includes('/F2')&&!line.includes('Td (Beadify')).join('\n'));
async function run(){
  assert.ok(out,'set BEADIFY_PAPER_FIXTURE_OUT to a work folder');
  await fs.mkdir(out,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const width of [320,1366]){
      const narrow=width===320;
      const c=await b.newContext({viewport:{width,height:narrow?568:900},hasTouch:narrow,isMobile:narrow,acceptDownloads:true});
      try{
        const p=await c.newPage(),errors=[],requests=[];
        p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.url().includes('/js/paper-guide-sc.js'))requests.push(r.url())});
        await p.goto(url);
        await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:30000});
        await p.locator('#fileInput').setInputFiles({name,mimeType:'image/jpeg',buffer:await fs.readFile(photo)});
        await p.locator('#sourceReady').waitFor();
        await p.locator(narrow?'#mbGenerate':'#esGenerate').click();await p.locator('#resultActions').waitFor({timeout:90000});
        assert.equal(requests.length,0,'the print font never sits on the page load path');
        if(narrow)await c.setOffline(true);
        const pdf=await exported(p,'#boardsPdfBtn');
        assert.ok(requests.length>=1,'the lazy font is fetched only by the first PDF');
        const configured=await p.evaluate(async () => {
          const [{buildPatternPDF},{pdfCodeOf}]=await Promise.all([import('./js/pdfwriter.js'),import('./js/app-export.js')]);
          const a=window.BeadifyApp,{gridW,gridH,srcName,result}=a.state;
          const base={name:srcName,gridW,gridH,data:result,boardSize:a.renderer.BOARD_SIZE,palette:a.pal().map(e=>({code:pdfCodeOf(e),hex:e.hex}))};
          return Array.from(await buildPatternPDF(base));
        });
        assert.deepEqual(samePrint(pdf),samePrint(Buffer.from(configured)));
        for(const [bytes,suffix] of [[Buffer.from(configured),'en-a4'],[pdf,'zh-a4']]){
          await fs.writeFile(path.join(out,width+'-'+suffix+'.pdf'),bytes);
        }
        await p.locator('#paperOptionsBtn').click();
        await p.locator('#paperFormat').selectOption('letter');
        await p.locator('#paperMono').check();await p.locator('#paperScale').check();await p.locator('#paperPitch').fill('6');
        const letter=await exported(p,'#paperDownload');
        const file=path.join(out,width+'-zh-letter-6mm.pdf');
        await fs.writeFile(file,letter);
        const info=execFileSync('pdfinfo',[file],{encoding:'utf8'}),text=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8'});
        const fonts=execFileSync('pdffonts',[file],{encoding:'utf8'});
        assert.ok(info.includes(name),'Chinese title and emoji survive in file metadata');
        assert.match(info,/612 x 792 pts \(letter\)/i);
        assert.match(fonts,/BeadifyPaperGuide +Type 3 +Custom +yes +no +yes/);
        for(const label of ['拼豆图纸','按格内编号查找色号','按实际尺寸打印','两条标尺均须为50毫米','先从左到右，再从上到下','在下方图例查找色号'])assert.ok(text.includes(label),label);
        assert.equal(text.match(/check this bar is 50 mm/g)?.length,4);
        assert.deepEqual(errors,[]);
        console.log(width+'px '+(narrow?'browser offline':'desktop online')+': real photo exports two bilingual editions with a local embedded font; numbered layout in the A4 PDF exactly matches the English-only version.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
