'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {physicalSingles}=require('../tools/pair-contrast.js');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function run(){
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    for(const [width,height] of [[320,568],[1366,900]]){
      const phone=width===320;
      const c=await b.newContext({viewport:{width,height},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];
        p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);
        await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
        if(phone)await p.locator('#mbPalette').tap();
        const label=p.locator('#statSingles'),expert=p.locator('#statScore'),delta=p.locator('#qualityHint');
        await label.waitFor();
        if(phone)assert.equal(await p.locator('#toast.show').count(),0,'old progress feedback does not cover the color list');
        assert.equal(await p.locator('#undoBtn').isVisible(),false,'no inert undo control on the first diagram');

        const {w,h,grid}=await p.evaluate(()=>{
          const a=window.BeadifyApp.state;
          return {w:a.gridW,h:a.gridH,grid:Array.from(a.result)};
        });
        const actual=physicalSingles(grid,w,h).physicalSingles;
        assert.ok(actual>0);
        assert.equal(await label.textContent(),String(actual));
        assert.equal(await expert.isVisible(),false);
        assert.equal(await delta.isVisible(),false);
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:process.env.BEADIFY_SHOTS_DIR+'/'+width+'-physical-counts.png',animations:'disabled'});
        if(phone)await p.keyboard.press('Escape');
        await p.locator('#sourceCompareBtn').click();await p.locator('#sourceCompareOverlay').waitFor();
        assert.match(await p.locator('#sourceCompareMetrics').textContent(),new RegExp('孤珠 '+actual+' 颗'));
        await p.keyboard.press('Escape');
        const toggle=p.locator('#beginnerToggle');
        await toggle.click();
        if(phone)await p.locator('#mbPalette').tap();
        await expert.waitFor();
        assert.equal(await label.isVisible(),false);
        assert.equal(await delta.isVisible(),true);
        assert.match(await expert.textContent(),/^\d+$/);
        assert.equal(await toggle.getAttribute('aria-expanded'),'true');
        assert.deepEqual(errors,[]);
        console.log(width+'px: beginner reports '+actual+' actual board-isolated pegs; expert color metrics are still available on demand.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
