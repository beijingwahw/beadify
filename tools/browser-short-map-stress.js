/* global window,document */
'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const url=process.env.BEADIFY_URL;
const ids=(page,id)=>page.locator('#'+id);
const marks=page=>page.evaluate(()=>[...window.BeadifyApp.asm.done]);
(async()=>{
  assert.equal(new URL(url).hostname,'127.0.0.1');
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const p=await b.newPage({viewport:{width:320,height:256},hasTouch:true,reducedMotion:'reduce'});
    await p.goto(url);
    await ids(p,'esSample').tap();await ids(p,'resultActions').waitFor({timeout:90000});
    await ids(p,'assemblyBtn').tap();
    await ids(p,'assemblyOverlay').waitFor();const origin=await marks(p);
    const canvasHeight=()=>ids(p,'asmStage').evaluate(node=>node.clientHeight);
    const height=await canvasHeight();assert.ok(height>=112);
    await ids(p,'asmMapToggle').focus();await p.keyboard.press('Enter');
    await ids(p,'asmBoardMap').waitFor();assert.equal(await canvasHeight(),height);
    const tile=ids(p,'asmBoardMap').locator('[data-board="4"]');
    await tile.focus();await p.keyboard.press('Enter');
    assert.match(await ids(p,'asmBoardLabel').textContent(),/板 4\/4/);
    assert.deepEqual(await marks(p),origin);
    await ids(p,'asmNext').focus();await p.keyboard.press('Space');
    const progressed=await marks(p);assert.notDeepEqual(progressed,origin);
    await p.keyboard.press('ArrowLeft');await ids(p,'asmUnmark').focus();await p.keyboard.press('Enter');
    assert.deepEqual(await marks(p),origin);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await p.keyboard.press('Escape');await ids(p,'assemblyOverlay').waitFor({state:'hidden'});
    console.log('320×256 narrow-stress accessibility: '+height+' CSS px actual chart, scrollable keyboard map, same marked rows after real confirm and Undo, no horizontal page overflow.');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
