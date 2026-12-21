'use strict';
/* Optional Playwright test; starts from actual generated sample output. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const pw=require('playwright');
const {makePortableChart}=require('../public/js/portable-chart.js');
const {byId}=require('../public/js/brands.js');
const engine=process.env.BEADIFY_CONTRAST_BROWSER||'chromium';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const out=process.env.BEADIFY_CONTRAST_SCREENS;
const baseline=process.env.BEADIFY_CONTRAST_BASELINE==='1';
const paint=nodes=>nodes.evaluateAll(es=>es.map(e=>{
  const s=window.getComputedStyle(e);
  return {bg:s.backgroundColor,source:e.style.backgroundColor,ink:s.color,adjust:s.forcedColorAdjust,border:s.borderWidth,caption:e.textContent};
}));
const group=(p,s)=>p.locator(s);
const score=({bg,ink})=>{
  const l=rgb=>rgb.match(/\d+/g).slice(0,3).map(v=>Number(v)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
  const x=l(bg),y=l(ink);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
};
const sameMaterial=(before,after)=>assert.deepEqual(after.map(({bg,caption})=>[bg,caption]),before.map(({bg,caption})=>[bg,caption]));
async function transparentRow(p){
  const token={brand:'mard',tier:96,nospec:true},palette=byId(token.brand).buildPalette(token.tier,token.nospec);
  const data=Int32Array.from([-1,0,13,-1,27,0,-1]);
  const contents=makePortableChart({indices:data,w:7,h:1,mode:'basic',token,palette});
  await p.locator('#asmClose').click();
  await p.locator('#portableOpen').click();
  await p.locator('#portableInput').setInputFiles({name:'transparent.beadify',mimeType:'application/octet-stream',buffer:Buffer.from(contents)});
  await p.locator('#portableApply').click();
  await p.locator('#assemblyBtn').click();
  const toggle=p.locator('#asmGuideBtn');
  if(await toggle.getAttribute('aria-pressed')!=='true')await toggle.click();
  await p.locator('#asmGuidePanel').waitFor();
  const empty=await paint(group(p,'.asm-peg-empty .asm-peg-token'));
  assert.equal(empty.length,3);
  assert.ok(empty.every(x=>(!x.adjust||x.adjust==='auto')&&x.caption==='–'&&!x.source),'transparent pegs still use system colors and an explicit blank symbol');
}
async function main(){
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const [width,height] of [[320,568],[1366,900]]){
      const c=await b.newContext({viewport:{width,height},isMobile:width===320&&engine!=='firefox',hasTouch:width===320,
        serviceWorkers:'block',reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
        await p.locator('#assemblyBtn').click();await p.locator('#asmGuideBtn').click();
        const pegs=group(p,'.asm-peg[data-key] .asm-peg-token'),chips=group(p,'.asm-chip-sw'),panel=p.locator('#asmStage');
        const original={pegs:await paint(pegs),chips:await paint(chips)};
        assert.ok(new Set(original.pegs.map(x=>x.bg)).size>=3);
        for(const colorScheme of ['dark','light']){
          await p.emulateMedia({forcedColors:'active',colorScheme});
          const active=await p.evaluate(()=>window.matchMedia('(forced-colors: active)').matches);
          if(!active){console.log(engine+' '+width+'px does not expose forced-colors emulation; normal labels verified.');break}
          const row=await paint(pegs),materials=await paint(chips);
          if(baseline){
            assert.equal(new Set(row.map(x=>x.bg)).size,1);
            if(out)await p.screenshot({path:path.join(out,engine+'-baseline-'+width+'-'+colorScheme+'.png')});
            console.log(engine+' '+width+'px baseline: three distinct data colors collapse to one in '+colorScheme+' forced mode.');
            continue;
          }
          sameMaterial(original.pegs,row);sameMaterial(original.chips,materials);
          for(const swatch of [...row,...materials])assert.ok((!swatch.adjust||swatch.adjust==='none')&&swatch.source===swatch.bg&&parseFloat(swatch.border)>=1&&score(swatch)>=4.5,JSON.stringify(swatch));
          const system=await panel.evaluate(el=>window.getComputedStyle(el).forcedColorAdjust);
          assert.ok(!system||system==='auto','the chart UI still obeys the user palette');
          const first=p.locator('.asm-chip').first();
          if(await first.getAttribute('aria-pressed')==='true')await first.click();
          await p.keyboard.press('Tab');await first.focus();await first.press('Space');
          assert.equal(await first.getAttribute('aria-pressed'),'true');
          assert.equal(await first.evaluate(e=>e.matches(':focus-visible')&&parseFloat(window.getComputedStyle(e).outlineWidth)>=2),true);
          assert.equal(await first.locator('.asm-chip-code').evaluate(e=>window.getComputedStyle(e).textDecorationLine),'underline');
          assert.ok(await p.locator('.asm-peg-target').count()>0);
          await p.locator('#asmSupplyBtn').click();
          const supply=await paint(group(p,'.asm-supply-number'));
          assert.ok(supply.length>10&&supply.every(x=>x.source===x.bg&&score(x)>=4.5));
          await p.locator('#asmSupplyClose').click();
          if(out)await p.screenshot({path:path.join(out,engine+'-candidate-'+width+'-'+colorScheme+'.png')});
          console.log(engine+' '+width+'px '+colorScheme+': '+new Set(row.map(x=>x.bg)).size+' exact row colors; '+supply.length+ ' color-code supply keys; visible keyboard focus and underlined selection.'+(system?'':' CSS property is not exposed by this engine.'));
        }
        if(!baseline&&await p.evaluate(()=>window.matchMedia('(forced-colors: active)').matches))await transparentRow(p);
        assert.deepEqual(errors,[]);
      }finally{await c.close()}
    }
  }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
