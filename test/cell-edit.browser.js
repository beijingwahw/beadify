'use strict';
/* Optional Playwright browser test; use a local Beadify server. */
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {pdfPageStreams}=require('./pdf-structure.js');
const {chromium}=require('playwright');
const path=require('node:path');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function getPdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
function boards(bytes){
  return pdfPageStreams(bytes).filter(x=>/Td \(BOARD [1-4]\/4/.test(x));
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    for(const mobile of [true,false]){
      const c=await browser.newContext(mobile?{viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true}:{viewport:{width:1366,height:900},acceptDownloads:true});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);
        const tool=p.locator('#cellEditBtn'),sheet=p.locator('#cellEditOverlay');
        assert.equal(await tool.isDisabled(),true);
        const tools=p.locator('#diagramTools'),summary=p.locator('#diagramToolsSummary');
        const reveal=async()=>{if(!await tools.evaluate(e=>e.open))await summary.click()};

        await p.locator('#esSample').click();
        await p.locator('#resultActions').waitFor({timeout:45000});
        const data=()=>p.evaluate(()=>Array.from(window.BeadifyApp.state.result));
        const old=await data();assert.equal(old.length,2304);
        const pdf=await getPdf(p);
        const assembly=async n=>{
          await p.locator('#assemblyBtn').click();
          await p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' / 96'),n);
        };
        await assembly(0);
        await p.locator('#asmNext').click();
        assert.match(await p.locator('#asmHint').textContent(),/已确认 1 \/ 96/);
        await p.keyboard.press('Escape');
        assert.equal(await tool.isVisible(),false);
        await summary.focus();await p.keyboard.press('Enter');
        assert.equal(await tool.isVisible(),true);
        await p.keyboard.press('Escape');
        assert.equal(await tool.isVisible(),false);
        assert.equal(await summary.evaluate(e=>e===document.activeElement),true);
        await reveal();
        await p.locator('#rotateBtn').click();
        await tool.focus();await p.keyboard.press('Enter');
        await sheet.waitFor();
        const x=p.locator('#cellEditX'),y=p.locator('#cellEditY'),near=p.locator('#cellEditWindow');
        const use=p.locator('#cellEditApply'),color=p.locator('#cellEditColor');
        assert.equal(await near.locator('button').count(),mobile?9:25);
        const fits=await p.evaluate(()=>{
          const color=document.querySelector('#cellEditColor').getBoundingClientRect(),body=document.querySelector('#cellEditOverlay .modal-body').getBoundingClientRect();
          const b=document.querySelector('#cellEditApply').getBoundingClientRect();
          return b.height>=44&&b.bottom<=window.innerHeight&&color.bottom<=body.bottom;
        });
        assert.ok(fits);
        await x.fill('29');await x.press('Tab');await y.fill('30');await y.press('Tab');
        await near.focus();await p.keyboard.press('ArrowRight');assert.equal(await x.inputValue(),'30');
        assert.match(await p.locator('#cellEditActive').textContent(),/第 4 板 · 第 1 行 \/ 1 列/);
        const at=29*48+29;
        const choice=await p.evaluate(old=>{
          const a=window.BeadifyApp,[i,n]=a.getColorCounts().find(([i,n])=>i!==old&&n>3);
          const bead=a.pal()[i],brand=bead.brand||a.state.brand;
          a.state.useStock=true;a.stockData={[brand]:{[bead.code]:n}};
          return {i,brand,code:bead.code,stored:localStorage.getItem('beadify:stock:v1')};
        },old[at]);
        await color.selectOption(String(choice.i));
        assert.equal(await use.isDisabled(),true);
        await p.evaluate(v=>{window.BeadifyApp.stockData[v.brand][v.code]++},choice);
        await color.selectOption(String(old[at]));await color.selectOption(String(choice.i));
        assert.equal(await use.isEnabled(),true);
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,mobile?'one-peg-mobile.png':'one-peg-desktop.png'),animations:'disabled'});
        await use.click();
        const revised=old.slice();revised[at]=choice.i;assert.deepEqual(await data(),revised);
        assert.equal(await p.evaluate(()=>localStorage.getItem('beadify:stock:v1')),choice.stored);
        await p.keyboard.press('Escape');
        const newPdf=boards(await getPdf(p)),oldPdf=boards(pdf);
        assert.equal(oldPdf.length,4);assert.equal(newPdf.length,4);
        assert.deepEqual(newPdf.slice(0,3),oldPdf.slice(0,3));
        assert.notEqual(newPdf[3],oldPdf[3]);
        await assembly(1);
        assert.equal(await p.evaluate(()=>window.BeadifyApp.asm.done[0]),1,'the unchanged board-one row stays confirmed');
        await p.keyboard.press('Escape');
        await reveal();await tool.click();await x.fill('30');await x.press('Tab');await y.fill('30');await y.press('Tab');
        await color.selectOption('-1');await use.click();
        const removed=revised.slice();removed[at]=-1;assert.deepEqual(await data(),removed);
        await p.keyboard.press('Escape');await p.locator('#canvasWrap').focus();
        await p.keyboard.press('Control+z');assert.deepEqual(await data(),revised);
        await p.keyboard.press('Control+z');assert.deepEqual(await data(),old);
        assert.ok((await getPdf(p)).equals(pdf));
        await assembly(1);
        await p.locator('#asmNext').click(); // confirm board 1 row 2 on the old chart
        assert.match(await p.locator('#asmHint').textContent(),/已确认 2 \/ 96/);
        await p.keyboard.press('Escape');

        // Another exact version already has its own record with one row.
        // Do not merge current two-row progress into that independent record.
        await reveal();await tool.click();await x.fill('30');await x.press('Tab');await y.fill('30');await y.press('Tab');
        await color.selectOption(String(choice.i));await use.click();
        assert.match(await p.locator('#cellEditNotice').textContent(),/已有|有自己的拼搭进度/);
        await p.keyboard.press('Escape');
        await assembly(1);await p.keyboard.press('Escape');
        await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z');
        assert.deepEqual(await data(),old);

        // This time remove one peg from the first already-confirmed row.
        // It must be reviewed, but the second confirmed physical row remains.
        await reveal();await tool.click();await x.fill('1');await x.press('Tab');await y.fill('1');await y.press('Tab');
        await color.selectOption('-1');await use.click();
        assert.match(await p.locator('#cellEditNotice').textContent(),/保留其他 1 行.*这行请重新确认/);
        await p.keyboard.press('Escape');
        await assembly(1);
        const changed=await p.evaluate(()=>({board:window.BeadifyApp.asm.board,row:window.BeadifyApp.asm.row,done:window.BeadifyApp.asm.done[0]}));
        assert.deepEqual(changed,{board:0,row:0,done:2},'changed row has no mark; review starts there; row 2 carries over');
        await p.locator('#asmNext').click();
        assert.match(await p.locator('#asmHint').textContent(),/已确认 2 \/ 96/);
        await p.keyboard.press('Escape');
        await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z');
        await assembly(2);await p.keyboard.press('Escape');
        assert.deepEqual(errors,[]);
        console.log((mobile?'320':'1366')+' px: one exact change and removal, physical stock guarded, only board 4 changed, exact PDF and progress after undo; unchanged row retained, changed row rechecked, existing chart kept separate.');
      }finally{await c.close()}
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
