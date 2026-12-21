'use strict';
/* Local optional accessibility audit. Does not load CDN scripts or upload results. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {writeFile}=require('node:fs/promises');
const path=require('node:path');
const axe=require(process.env.BEADIFY_AXE_MODULE||'axe-core');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'];
async function audit(p,label){
  return p.evaluate(async({label,tags})=>{
    const v=await window.axe.run(document,{runOnly:{type:'tag',values:tags}});
    return {label,passes:v.passes.length,needsReview:v.incomplete.map(r=>({rule:r.id,targets:r.nodes.map(n=>n.target)})),
      failures:v.violations.map(r=>({rule:r.id,impact:r.impact,nodes:r.nodes.map(n=>({target:n.target,why:n.failureSummary}))}))};
  },{label,tags});
}
async function tabbable(p,host,n){
  const steps=[];
  for(let i=0;i<n;i++){
    await p.keyboard.press('Tab');
    steps.push(await p.evaluate(host=>{
      const e=document.activeElement,r=e.getBoundingClientRect(),b=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return {key:e.id||e.tagName,inside:!!e.closest(host),visible:e===b||e.contains(b)};
    },host));
  }
  await p.keyboard.press('Escape');
  return steps;
}
async function measure(browser,w,h){
  const mobile=w<500,c=await browser.newContext({viewport:{width:w,height:h},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  try{
    const p=await c.newPage(),r={size:w+'×'+h,states:[],focus:[]};
    await p.goto(url);await p.evaluate(axe.source);
    r.states.push(await audit(p,'start'));
    await p.locator('#fileInput').setInputFiles(photo);await p.locator('#sourceReady').waitFor();
    r.states.push(await audit(p,'ready'));
    await p.locator(mobile?'#mbGenerate':'#esGenerate').click();await p.locator('#resultActions').waitFor({timeout:45000});
    await p.locator('#toast.show').waitFor({state:'detached'});r.states.push(await audit(p,'generated'));
    const menu=p.locator('#diagramToolsSummary');
    await menu.focus();await p.keyboard.press('Enter');
    r.states.push(await audit(p,'diagram-tools'));
    if(process.env.BEADIFY_A11Y_ASSERT){
      for(const id of ['heatBtn','cellEditBtn','rotateBtn']){
        await p.keyboard.press('Tab');
        const key=await p.evaluate(()=>{
          const el=document.activeElement,rect=el.getBoundingClientRect(),front=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
          return {id:el.id,reachable:el===front||el.contains(front),height:rect.height};
        });
        assert.equal(key.id,id);
        assert.ok(key.reachable&&key.height>=44,id+' is a fully reachable 44px target');
      }
      await p.keyboard.press('Escape');
      assert.equal(await menu.evaluate(e=>e===document.activeElement),true);
      assert.equal(await p.locator('#diagramTools').evaluate(e=>e.open),false);
    }else await p.keyboard.press('Escape');

    if(!mobile){
      r.sliderHeight=(await p.locator('#beadSize').boundingBox()).height;
      if(process.env.BEADIFY_A11Y_ASSERT){
        assert.ok(r.sliderHeight>=24);
        const active=p.locator('.palette-item').first(),pin=active.locator('.pi-pin'),replace=active.locator('.pi-replace');
        await pin.focus();await p.keyboard.press('Space');assert.equal(await pin.getAttribute('aria-pressed'),'true');
        await p.keyboard.press('Tab');
        assert.equal(await replace.evaluate(e=>document.activeElement===e),true);
        await p.keyboard.press('Enter');await p.locator('#replaceOverlay').waitFor();
        assert.equal(await pin.getAttribute('aria-pressed'),'true','opening replace must not toggle the highlight');
        await p.keyboard.press('Escape');
        await replace.evaluate(e=>e.focus());
        await p.keyboard.press('Shift+Tab');
        assert.equal(await pin.evaluate(e=>document.activeElement===e),true);
        await p.keyboard.press('Space');assert.equal(await pin.getAttribute('aria-pressed'),'false');
      }
    }
    for(const [label,trigger,host,n] of [
      ['compare','#sourceCompareBtn','#sourceCompareOverlay',7],['cell-edit','#cellEditBtn','#cellEditOverlay',7],
      ['crop','#sourceCompareCrop','#cropOverlay',8],['assembly','#assemblyBtn','#assemblyOverlay',15]
    ]){
      if(label==='crop')await p.locator('#sourceCompareBtn').click();
      if(label==='cell-edit')await p.locator('#diagramToolsSummary').click();
      await p.locator(trigger).click();await p.locator(host).waitFor();
      r.states.push(await audit(p,label));r.focus.push({label,tab:await tabbable(p,host,n)});
      if(label==='crop')await p.keyboard.press('Escape'); // cancel crop returns to compare first
    }
    return r;
  }finally{await c.close()}
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const out={axe:axe.version,engine:browser.version(),cases:[await measure(browser,320,568),await measure(browser,1366,900)]};
    if(process.env.BEADIFY_A11Y_REPORT)await writeFile(process.env.BEADIFY_A11Y_REPORT,JSON.stringify(out,null,2)+'\n');
    for(const p of out.cases){
      for(const r of p.states)console.log(p.size,r.label,r.failures.map(f=>f.rule+':'+f.nodes.length).join(', ')||'0 automated flags');
      for(const f of p.focus)console.log(p.size,f.label,'tab escape:',f.tab.filter(n=>!n.inside).length,'obscured:',f.tab.filter(n=>!n.visible).map(n=>n.key).join(', ')||'none');
    }
    if(process.env.BEADIFY_A11Y_ASSERT)for(const c of out.cases){
      for(const s of c.states)assert.ok(!s.failures.some(r=>r.rule==='nested-interactive'||r.rule==='target-size'));
      for(const f of c.focus)assert.ok(f.tab.every(n=>n.inside&&n.visible));
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
