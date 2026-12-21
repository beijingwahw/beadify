'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const pW=require('playwright');
const width=Number(process.env.BEADIFY_WIDTH||320);
const eng=process.env.BEADIFY_ENGINE||'chromium';
const base=process.env.BEADIFY_ASM_HISTORY_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const grid=p=>p.evaluate(()=>[...window.BeadifyApp.state.result]);
const progress=p=>p.evaluate(()=>[...window.BeadifyApp.asm.done]);
async function paper(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
async function main(){
 const browser=await pW[eng].launch({executablePath:eng==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
 try{
  const ctx=await browser.newContext({viewport:{width,height:width===320?568:900},acceptDownloads:true,reducedMotion:'reduce'});
  const p=await ctx.newPage();
  await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
  const source=await grid(p),initial=await paper(p);
  await p.locator('#diagramToolsSummary').click();await p.locator('#cellEditBtn').click();
  await p.locator('#cellEditX').fill('30');await p.locator('#cellEditX').press('Tab');
  await p.locator('#cellEditY').fill('30');await p.locator('#cellEditY').press('Tab');
  await p.locator('#cellEditColor').selectOption('-1');await p.locator('#cellEditApply').click();await p.keyboard.press('Escape');
  const target=await grid(p),expected=source.slice();
  expected[29*48+29]=-1;assert.notDeepEqual(source,target);assert.deepEqual(target,expected);
  const revised=await paper(p);
  await p.locator('#assemblyBtn').click();await p.locator('#asmNext').click();await p.locator('#asmNext').focus();
  const made=await progress(p);assert.deepEqual(made,[1,0,0,0]);
  await p.keyboard.press('Control+z');
  if(base){
    assert.deepEqual(await grid(p),source);assert.notDeepEqual(await progress(p),made);
    await p.keyboard.press('Escape');assert.deepEqual(await paper(p),initial);
    console.log(eng+' '+width+': Ctrl+Z consumed the diagram’s last edit while the guide was still open, switched the physical chart and lost the newly confirmed visible row.');
    return;
  }
  assert.deepEqual(await grid(p),target);assert.deepEqual(await progress(p),made);
  await p.keyboard.press('Meta+z');assert.deepEqual(await grid(p),target);
  await p.keyboard.press('Escape');assert.deepEqual(await paper(p),revised);
  await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z');
  assert.deepEqual(await grid(p),source);
  await p.locator('#assemblyBtn').click();
  await p.locator('#asmNext').focus();await p.keyboard.press('Control+Shift+z');await p.keyboard.press('Control+y');
  assert.deepEqual(await grid(p),source);assert.deepEqual(await progress(p),[0,0,0,0]);
  await p.keyboard.press('Escape');assert.deepEqual(await paper(p),initial);
  await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+Shift+z');
  assert.deepEqual(await grid(p),target);assert.deepEqual(await paper(p),revised);
  await p.locator('#assemblyBtn').click();assert.deepEqual(await progress(p),made);
  console.log(eng+' '+width+': assembly Undo/Redo key combinations neither change the chart nor its real progress; normal diagram undo and redo return exact paper and the chart’s separately keyed assembly remains.');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
