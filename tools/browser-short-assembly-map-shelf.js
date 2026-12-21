/* global window,document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const pw=require('playwright'),{createHash}=require('node:crypto');
const engine=process.env.BEADIFY_ENGINE||'chromium';
const root=process.env.BEADIFY_DARK_PEG_PHOTOS,subject=require('./dark-peg-photo-fixtures.json')[0];
const url=process.env.BEADIFY_URL,baseline=process.env.BEADIFY_MAP_BASELINE==='1',force=process.env.BEADIFY_MAP_FORCE==='1';
const art=process.env.BEADIFY_MAP_IMAGE||'handset',out=process.env.BEADIFY_MAP_OUT;
const width=+process.env.BEADIFY_MAP_WIDTH;
const hash=b=>createHash('sha256').update(b).digest('hex');
const sizes=[[568,320],[667,375],[460,280],[320,568],[1366,900]];
const btn=(p,id)=>p.locator('#'+id);
async function exactPaper(p){
  const [file]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
  const bytes=await fs.readFile(await file.path());
  assert.match(bytes.subarray(0,12).toString(),/^%PDF-/);return hash(bytes);
}
async function guideState(p){
  return p.evaluate(()=>({board:window.BeadifyApp.asm.board,row:window.BeadifyApp.asm.row,
    confirmed:[...window.BeadifyApp.asm.done],hoverMap:document.activeElement?.id,open:document.querySelector('#asmMapPanel').open}));
}
async function layout(p){
  return p.evaluate(async()=>{
    for(let i=0;i<3;i++)await new Promise(r=>window.requestAnimationFrame(r));
    const get=id=>document.getElementById(id),stage=get('asmStage'),a=window.BeadifyApp,b=a.asmBoards[a.asm.board];
    const rect=id=>{const {x,y,width:w,height:h}=get(id).getBoundingClientRect();return {x,y,w,h}};
    const box=rect('asmStage'),canvas=get('asmCanvas'),dpr=window.devicePixelRatio;
    const peg=Math.max(1,Math.min((box.w-42)/b.cols,(box.h-33)/b.rows));
    const real={x:box.x+30+(box.w-42-peg*b.cols)/2,y:box.y+23+(box.h-33-peg*b.rows)/2,w:peg*b.cols,h:peg*b.rows};
    const test=id=>{
      const r=rect(id),t=document.elementFromPoint(r.x+r.w/2,r.y+r.h/2);
      return {...r,hit:r.x>=0&&r.y>=0&&r.x+r.w<=window.innerWidth&&r.y+r.h<=window.innerHeight&&!!t&&get(id).contains(t)};
    };
    const map=test('asmMapToggle'),confirm=test('asmNext'),supply=test('asmSupplyBtn');
    const covers=(s,r)=>r.h>0&&s.y+s.h>r.y&&s.y<r.y+r.h&&s.x+s.w>r.x&&s.x<r.x+r.w;
    const pop=document.querySelector('.asm-map-popover').getBoundingClientRect();
    const popover={x:pop.x,y:pop.y,w:pop.width,h:pop.height};
    return {box,real,dpr,peg,map,confirm,supply,rows:b.rows,cols:b.cols,canvas:[canvas.width,canvas.height],
      panelScrolled:get('assemblyPanel').scrollTop,wideOverflow:get('assemblyPanel').scrollWidth>window.innerWidth,
      rail:document.querySelector('.asm-side').getBoundingClientRect().height,mapCoversReal:covers(map,real),popover,
      popoverOverConfirmed:covers(popover,confirm),popoverOverSupply:covers(popover,supply),popoverOverPeg:covers(popover,real),
      boardVisible:stage.clientHeight>0&&canvas.height===Math.round(dpr*stage.clientHeight)};
  });
}
async function audit(p){
  const axe=process.env.BEADIFY_AXE_PATH;
  if(!axe)return;
  if(!await p.evaluate(()=>!!window.axe))await p.evaluate(await fs.readFile(axe,'utf8'));
  const r=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));
  assert.deepEqual(r.violations.map(x=>x.id),[]);
}
async function prepare(p){
  await p.goto(url,{waitUntil:'domcontentloaded'});
  if(art==='demo')await btn(p,'esSample').click();
  else{
    assert.equal(art,'handset');const file=path.join(root,subject.file);
    assert.equal(hash(await fs.readFile(file)),subject.sha256);
    await btn(p,'fileInput').setInputFiles(file);await btn(p,'sourceReady').waitFor();
    await p.locator('#boardPlanChoices [data-budget="4"]').click();
    await btn(p,(await p.viewportSize()).width<=780?'mbGenerate':'esGenerate').click();
  }
  await btn(p,'resultActions').waitFor({timeout:90000});
}
async function measure(b,w,h){
  const context=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:w<900?2:1,hasTouch:w<900,
    reducedMotion:'reduce',forcedColors:force?'active':'none',acceptDownloads:true});
  try{
    if(process.env.BEADIFY_TEST_ASM_LATE_RESIZE==='1'){
      assert.equal(w,320,'simulate only one unchanged short portrait viewport');
      // The board must fit its own current state without waiting on a
      // browser-dependent asynchronous observation of this exact element.
      await context.addInitScript(()=>{
        if(!window.ResizeObserver)return;
        const observe=window.ResizeObserver.prototype.observe;
        window.ResizeObserver.prototype.observe=function(node,...args){
          if(node?.id==='asmStage')return;
          return observe.call(this,node,...args);
        };
      });
    }
    const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await prepare(p);
    const beforePdf=await exactPaper(p),grid=await p.evaluate(()=>[...window.BeadifyApp.state.result]);
    await btn(p,'assemblyBtn').click();await btn(p,'asmNext').waitFor();
    await btn(p,'asmNext').focus();
    for(let i=0;i<4;i++)await p.keyboard.press('ArrowRight');
    const before=await guideState(p),closed=await layout(p);
    assert.ok(closed.boardVisible&&!closed.wideOverflow&&!closed.mapCoversReal,JSON.stringify(closed));
    if(w===568||w===667){
      assert.ok(closed.map.hit&&closed.confirm.hit&&closed.supply.hit,JSON.stringify(closed));
      if(!baseline)assert.ok(closed.map.h>=44);
    }
    if(w===568)await audit(p);
    if(out)await p.screenshot({path:path.join(out,[engine,art,w,force?'forced':'normal','closed'].join('-')+'.png'),animations:'disabled'});
    await btn(p,'asmGuideBtn').focus();await p.keyboard.press('Enter');
    assert.ok(await btn(p,'asmGuideStrip').locator('li').count()>0);
    const numbered=await layout(p);
    if(w===568||w===667)assert.equal(numbered.box.h,closed.box.h);
    await btn(p,'asmGuideBtn').click();
    await btn(p,'asmMapToggle').focus();await p.keyboard.press('Enter');
    await btn(p,'asmBoardMap').waitFor();
    const open=await layout(p);
    if(w===568||w===667||(!baseline&&w===320)){
      assert.equal(open.box.h,closed.box.h);
      assert.ok(open.confirm.hit&&open.supply.hit,JSON.stringify(open));
      if(!baseline)assert.ok(open.boardVisible&&!open.popoverOverConfirmed&&!open.popoverOverSupply&&!open.popoverOverPeg,JSON.stringify(open));
    }
    if(out)await p.screenshot({path:path.join(out,[engine,art,w,force?'forced':'normal','map'].join('-')+'.png'),animations:'disabled'});
    if(!baseline&&w===320){
      await p.keyboard.press('Shift+Tab');
      assert.equal((await guideState(p)).open,false,'the next keyboard control cannot sit behind the closed map');
      assert.equal((await guideState(p)).hoverMap,'asmClose');
      assert.deepEqual((await guideState(p)).confirmed,before.confirmed);
      await p.keyboard.press('Tab');assert.equal((await guideState(p)).hoverMap,'asmMapToggle');
      await p.keyboard.press('Enter');await btn(p,'asmBoardMap').waitFor();
    }
    if(w===568){
      await p.setViewportSize({width:320,height:568});
      assert.equal((await guideState(p)).hoverMap,'asmMapToggle');
      assert.equal((await guideState(p)).open,true);
      const moved=await layout(p);
      assert.equal(moved.box.w,320);
      if(!baseline)assert.ok(moved.boardVisible&&!moved.popoverOverPeg&&!moved.popoverOverConfirmed,JSON.stringify(moved));
      await p.setViewportSize({width:w,height:h});
      assert.equal((await guideState(p)).hoverMap,'asmMapToggle');
      assert.equal((await layout(p)).box.h,closed.box.h);
      if(!baseline){
        await p.keyboard.press('Escape');
        assert.equal((await guideState(p)).open,false);
        assert.equal((await guideState(p)).hoverMap,'asmMapToggle');
        await p.keyboard.press('Enter');
        await btn(p,'asmBoardMap').waitFor();
      }
    }
    const jump=btn(p,'asmBoardMap').locator('[data-board="4"]');
    await jump.focus();await p.keyboard.press('Enter');
    const jumped=await guideState(p);
    assert.equal(jumped.board,3);
    assert.equal(jumped.open,false);
    assert.equal(jumped.hoverMap,'asmMapToggle');
    assert.deepEqual(jumped.confirmed,before.confirmed);
    await btn(p,'asmFocusBtn').focus();await p.keyboard.press('Enter');
    const focused=await layout(p);
    assert.ok(!focused.mapCoversReal,JSON.stringify(focused));
    if(w===568||w===667){
      assert.ok(focused.box.w>closed.box.w&&focused.map.hit&&focused.confirm.hit);
      if(!baseline)assert.ok(focused.map.h>=44);
    }
    await btn(p,'asmFocusBtn').click();
    await btn(p,'asmNext').focus();await p.keyboard.press('Space');
    const made=await guideState(p);
    assert.notDeepEqual(made.confirmed,before.confirmed);
    await p.keyboard.press('ArrowLeft');await btn(p,'asmUnmark').click();
    assert.deepEqual((await guideState(p)).confirmed,before.confirmed);
    await p.keyboard.press('Escape');
    assert.equal(await exactPaper(p),beforePdf);
    assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp.state.result]),grid);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({engine,w,h,force,art,closed,open,numbered,focused,grid:hash(JSON.stringify(grid)),paper:beforePdf,
      boarded:jumped.board+1,confirmed:made.confirmed,undo:true}));
  }finally{await context.close();}
}
(async()=>{
  assert.equal(new URL(url).hostname,'127.0.0.1');
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await pw[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{for(const [w,h] of sizes)if(!width||width===w)await measure(b,w,h);}
  finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
