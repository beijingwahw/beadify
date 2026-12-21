'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {chromium}=require('playwright');
const root=process.env.BEADIFY_FULL_PAPER_FIXTURES,url=process.env.BEADIFY_URL;
const baseline=process.env.BEADIFY_PAPER_PANEL_BASELINE==='1';
const guide=process.env.BEADIFY_PAPER_GUIDE_CASE==='1';
const pdf=body=>createHash('sha256').update(body).digest('hex');
async function main(){
  assert.ok(root&&new URL(url).hostname==='127.0.0.1');
  const br=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const c=await br.newContext({viewport:{width:320,height:568},acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
    const p=await c.newPage();
    await p.goto(url);await p.locator('#portableOpen').click();
    await p.locator('#portableInput').setInputFiles(path.join(root,'zinnia-192x128.beadify'));
    await p.locator('#portablePreview').waitFor();await p.locator('#portableApply').click();
    const eager=p.locator('#paperOptionsBtn'),sheet=p.locator('#paperOverlay');
    await eager.click();await sheet.waitFor();
    await p.locator('#paperFormat').selectOption('letter');await p.locator('#paperMono').check();
    await p.locator('#paperScale').check();await p.locator('#paperPitch').fill('5.5');
    let seen,release;
    const start=new Promise(r=>{seen=r;});const hold=new Promise(r=>{release=r;});
    await p.route('**/js/paper-export-worker.js',async route=>{seen();await hold;await route.continue();});
    const dispatch=p.waitForEvent('download',{timeout:90000});
    try{
      await p.locator('#paperDownload').click();
      await Promise.race([start,new Promise((_,j)=>setTimeout(()=>j(new Error('Worker did not start')),8000))]);
      await p.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
      if(guide){
        await p.locator('#assemblyBtn').click();await p.locator('#asmNext').waitFor();
      }else{
        await eager.click();await sheet.waitFor();
        await p.locator('#paperFormat').selectOption('a4');await p.locator('#paperPitch').fill('2.6');
      }
      release();
      const out=await dispatch;
      assert.equal(out.suggestedFilename(),'beadify-boards-192x128-letter-mono-5.5mm.pdf');
      const fingerprint=pdf(await readFile(await out.path()));
      assert.equal(fingerprint,'140a92ba2ab2f1d64315b88392f9d182489fca9b52b153839aa2111417af7b2f');
      if(guide){
        await p.waitForFunction(()=>document.querySelector('#asmHint')?.textContent.includes('分板 PDF 已导出')||
          document.querySelector('#toast.show')?.textContent==='分板 PDF 已导出');
        const obscures=await p.locator('#toast').evaluate(t=>t.classList.contains('show'));
        assert.equal(obscures,baseline);
        assert.match(await p.locator('#asmHint').textContent(),/已确认 0 \/ /);
        assert.equal(await p.locator('#assemblyOverlay').isVisible(),true);
        if(!baseline)assert.match(await p.locator('#asmHint').textContent(),/分板 PDF 已导出/);
        console.log(JSON.stringify({baseline,obscures,priorPaper:fingerprint,guideKept:true}));
      }else{
        const visible=await sheet.isVisible();
        assert.equal(visible,!baseline);
        assert.equal(await p.locator('#paperFormat').inputValue(),'a4');
        assert.equal(await p.locator('#paperPitch').inputValue(),'2.6');
        console.log(JSON.stringify({baseline,visible,priorPaper:fingerprint,nextFormat:'a4',nextPitch:2.6}));
      }
    }finally{release();}
  }finally{await br.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
