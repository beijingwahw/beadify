'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const out=process.env.BEADIFY_LETTER_SCREENS;
const URL=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
const save=async(p,button)=>{
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator(button).click()]);
  return {bytes:await fs.readFile(await d.path()),name:d.suggestedFilename()};
};
async function run(){
  assert.ok(out,'set BEADIFY_LETTER_SCREENS to an output directory');await fs.mkdir(out,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const [w,h] of [[320,568],[1366,900]]){
      const ctx=await b.newContext({viewport:{width:w,height:h},isMobile:w===320,hasTouch:w===320,acceptDownloads:true,reducedMotion:'reduce'});
      const p=await ctx.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(URL);await p.locator('#esUpload').waitFor();await p.evaluate(()=>document.fonts.ready);
      const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
      await pick.setFiles(photo);await p.locator('#sourceReady').waitFor();
      await p.locator(w===320?'#mbGenerate':'#esGenerate').click();
      await p.locator('#resultActions').waitFor({timeout:90000});
      const original=await save(p,'#boardsPdfBtn');
      assert.match(original.name,/48x48\.pdf$/);
      assert.match(original.bytes.toString('latin1'),/\/MediaBox \[0 0 595 842\]/);
      await p.locator('#paperOptionsBtn').click();await p.locator('#paperOverlay').waitFor();
      assert.equal(await p.locator('#toast.show').count(),0);
      assert.equal(await p.locator('#paperFormat').inputValue(),'a4');
      assert.equal(await p.locator('#paperFootprint').isVisible(),false);
      await p.locator('#paperFormat').selectOption('letter');
      await p.locator('#paperMono').check();
      await p.locator('#paperScale').check();
      await p.locator('#paperPitch').fill('2.6');
      assert.match(await p.locator('#paperFootprint').textContent(),/12.48 × 12.48 厘米/);
      await p.locator('#paperPitch').fill('');
      assert.equal(await p.locator('#paperFootprint').isVisible(),false);
      await p.locator('#paperPitch').fill('6');
      assert.match(await p.locator('#paperFootprint').textContent(),/28.8 × 28.8 厘米/);
      await p.locator('#paperDownload').scrollIntoViewIfNeeded();
      const visible=await p.locator('#paperDownload').evaluate(el=>{
        const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        return r.height>=44&&r.y>=0&&r.bottom<=window.innerHeight&&el.contains(document.elementFromPoint(x,y));
      });
      assert.equal(visible,true);
      const footprintVisible=await p.locator('#paperFootprint').evaluate(el=>{
        const r=el.getBoundingClientRect();
        return [r.y+2,r.bottom-2].every(y=>el.contains(document.elementFromPoint(r.x+8,y)));
      });
      assert.equal(footprintVisible,true);
      await p.screenshot({path:path.join(out,w+'-letter-options.png')});
      const letter=await save(p,'#paperDownload');
      assert.equal(letter.name,'beadify-boards-48x48-letter-mono-6mm.pdf');
      const lf=path.join(out,w+'-'+letter.name);
      await fs.writeFile(lf,letter.bytes);
      const info=execFileSync('pdfinfo',[lf],{encoding:'utf8'});
      assert.match(info,/Page size:\s+612 x 792 pts \(letter\)/i);
      const pages=Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
      assert.ok(pages>=5&&pages<=9,'a cover, four physical boards, and possible legend continuation pages');
      const parsed=execFileSync('pdftotext',[lf,'-'],{encoding:'utf8'});
      assert.match(parsed,/6\.00 mm/);assert.equal(parsed.match(/check this bar is 50 mm/g)?.length,4);
      assert.equal(parsed.match(/BOARD [1-4]\/4 - cols/g)?.length,4);
      const regular=await save(p,'#boardsPdfBtn');
      assert.deepEqual(regular,original,'choosing Letter in the optional sheet never alters next standard A4 export');
      assert.deepEqual(errors,[]);
      console.log(w+'px: live 12.48 and 28.8 cm previews, real four-board Letter with '+pages+' total pages at 6 mm, 50 mm bars, default A4 restored byte-exact.');
      await ctx.close();
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
