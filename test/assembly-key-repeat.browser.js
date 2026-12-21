'use strict';
const pW=require('playwright');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const width=Number(process.env.BEADIFY_WIDTH||320);
const eng=process.env.BEADIFY_ENGINE||'chromium';
const base=process.env.BEADIFY_ASM_REPEAT_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const store='beadify:assembly:v1';
function bits(m){let n=0;while(m){n+=m&1;m>>>=1;}return n;}
async function counts(p){
  return p.evaluate(key=>{
    const r=Object.values(JSON.parse(localStorage.getItem(key)||'{}'))[0];
    return r?.done||[0];
  },store);
}
const total=async p=>(await counts(p)).reduce((n,m)=>n+bits(m),0);
async function held(p,key){
  await p.keyboard.down(key);
  for(let i=0;i<4;i++)await p.keyboard.down(key);
  await p.keyboard.up(key);
}
async function paper(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
async function prep(p){
  await p.goto(url);await p.locator('#esSample').click();
  await p.locator('#resultActions').waitFor({timeout:90000});
  const pdf=await paper(p);
  await p.locator('#assemblyBtn').click();
  await p.locator('#asmNext').waitFor();await p.locator('#asmNext').focus();
  await p.evaluate(()=>{
    const keys=[];window.spareRepeatProof=keys;
    document.addEventListener('keydown',e=>{
      if(['Enter',' ','ArrowRight'].includes(e.key))keys.push([e.key,e.repeat,e.isTrusted,e.target.id]);
    },true);
  });
  assert.equal(await total(p),0);
  return pdf;
}
async function test(browser,key,capture){
  const c=await browser.newContext({viewport:{width,height:width===320?568:900},acceptDownloads:true,reducedMotion:'reduce'});
  try{
    const p=await c.newPage();const initialPdf=await prep(p);
    if(capture==='stage'){
      await p.locator('#asmStage').click({position:{x:18,y:23}});
      assert.notEqual(await p.evaluate(()=>document.activeElement?.id),'asmNext');
    }
    await held(p,key);
    const heldCount=await total(p);
    const events=await p.evaluate(()=>window.spareRepeatProof);
    assert.ok(events.filter(x=>x[0]===key&&x[1]&&x[2]).length>=4,JSON.stringify(events));
    if(base){
      console.log(JSON.stringify({eng,width,key,capture,heldCount,events}));
      return heldCount;
    }
    assert.equal(heldCount,1,JSON.stringify(events));
    assert.equal((await counts(p))[0],1);
    await p.locator('#asmNext').focus();await p.keyboard.press('Enter');
    assert.equal(await total(p),2);
    await p.locator('#asmNext').click();
    assert.equal(await total(p),3,'normal pointer click remains an explicit confirmation');
    await held(p,'ArrowRight');
    assert.equal(await total(p),3,'browsing still does not mark a row');
    assert.notEqual(await p.locator('#asmRowLabel').textContent(),'行 4/29');
    // Native scrollable guide and other controls do not confirm.
    await p.locator('#asmGuideBtn').click();await p.locator('#asmGuideStrip').focus();
    await held(p,' ');await held(p,'ArrowRight');
    assert.equal(await total(p),3);
    await p.keyboard.press('Escape');
    assert.deepEqual(await paper(p),initialPdf,'same physical PDF after confirmation and browsing');
    console.log(JSON.stringify({eng,width,key,capture,heldCount,pdfExact:true,finalConfirmedRows:3}));
    return heldCount;
  }finally{await c.close()}
}
async function main(){
  const b=await pW[eng].launch({executablePath:eng==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const focused=await test(b,'Enter','button');
    const stage=await test(b,' ','stage');
    if(base&&eng==='chromium')assert.ok(focused>1||stage>1,'reproduce actual keyboard over-confirmation before changing behavior');
  }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
