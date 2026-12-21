'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const pw=require('playwright');
const {byId}=require('../public/js/brands.js');
const {makePortableChart}=require('../public/js/portable-chart.js');
const engine=process.env.BEADIFY_REPLACE_BROWSER||'chromium',out=process.env.BEADIFY_REPLACE_SCREENS;
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const codeChoices=p=>p.locator('#colorPicker .cp-cell:not([hidden])');
const result=p=>p.evaluate(()=>Array.from(window.BeadifyApp.state.result));
async function fixture(b,narrow){
  const c=await b.newContext({viewport:{width:narrow?320:1366,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
    hasTouch:narrow,serviceWorkers:'block',reducedMotion:'reduce'});
  try{
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
    const before=await result(p);
    if(narrow)await p.locator('#mbPalette').click();
    const open=p.locator('.pi-replace').first(),source=+await open.getAttribute('data-idx');
    const actualCount=before.filter(x=>x===source).length;
    if(narrow)await open.tap();else await open.click();
    const search=p.getByRole('searchbox',{name:'查找替换色'});
    await search.waitFor();
    const coarse=await p.evaluate(()=>window.matchMedia('(pointer: coarse)').matches);
    if(narrow&&coarse)assert.equal(await p.evaluate(()=>document.activeElement.id),'replaceClose','touch starts without opening a software keyboard');
    if(!coarse)assert.equal(await p.evaluate(()=>document.activeElement.id),'replaceSearch');
    if(narrow){
      await search.fill('A1');await search.press('Escape');
      await p.locator('#replaceOverlay').waitFor({state:'hidden'});
      assert.equal(await p.locator('#mbPalette').getAttribute('aria-expanded'),'true','Escape dismisses the picker before the palette drawer');
      assert.deepEqual(await result(p),before);
      await open.tap();await search.waitFor();
      await p.emulateMedia({forcedColors:'active',colorScheme:'dark'});
    }
    assert.match(await p.locator('#replaceFrom').textContent(),new RegExp(actualCount+' 颗'));
    const all=codeChoices(p);
    assert.equal(await all.count(),96);
    assert.equal(await all.locator('.cp-label strong').count(),96,'all choices have a visible physical material code');
    await search.fill('没这个颜色@');
    assert.equal(await codeChoices(p).count(),0);
    assert.match(await p.locator('#replaceStatus').textContent(),/没有匹配/);
    await search.fill(' Ａ１ ');
    assert.deepEqual(await codeChoices(p).locator('strong').allTextContents(),['A1'],'full-width code is normalized and exact codes beat A10 prefixes');
    const candidate=codeChoices(p).first(),target=+await candidate.getAttribute('data-idx');
    assert.notEqual(target,source);
    if(out)await p.screenshot({path:path.join(out,engine+'-replace-search-'+(narrow?320:1366)+'.png')});
    await search.press('Enter');
    assert.equal(await candidate.evaluate(e=>e===document.activeElement),true);
    assert.deepEqual(await result(p),before,'Enter in search moves focus; does not bulk replace beads');
    await p.keyboard.press('Enter');
    await p.locator('#replaceOverlay').waitFor({state:'hidden'});
    assert.deepEqual(await result(p),before.map(v=>v===source?target:v),'replace exactly every occurrence of the selected material and only those pegs');
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.idx),String(target),'focus returns to the resulting material');
    await p.keyboard.press('Control+z');
    assert.deepEqual(await result(p),before,'ordinary undo restores the exact photo chart');
    assert.deepEqual(errors,[]);
    console.log(engine+' '+(narrow?320:1366)+'px: visible 96 physical codes, full-width lookup, an explicit keyboard batch replace of '+actualCount+' beads, and exact undo.');
  }finally{await c.close()}
}
async function mix(b){
  const c=await b.newContext({viewport:{width:1366,height:900},serviceWorkers:'block'});
  try{
    const p=await c.newPage(),id='mix:mard+manman',token={brand:id,tier:96,nospec:true},palette=byId(id).buildPalette(96,true);
    const a=palette.findIndex(v=>v.code==='A1'&&v.brand==='mard'),
      m=palette.findIndex(v=>v.code==='A1'&&v.brand==='manman'),source=15;
    assert.ok(a>=0&&m>=0&&a!==m);
    const data=new Int32Array([source,a,m,source,source,m]);
    const raw=makePortableChart({indices:data,w:3,h:2,mode:'basic',token,palette});
    await p.goto(url);await p.locator('#portableOpen').click();
    await p.locator('#portableInput').setInputFiles({name:'mixed-test.beadify',mimeType:'application/octet-stream',buffer:Buffer.from(raw)});
    await p.locator('#portableApply').click();
    const open=p.locator(`.pi-replace[data-idx="${source}"]`);await open.click();
    const search=p.locator('#replaceSearch');
    await search.fill('A1');
    assert.deepEqual(await codeChoices(p).locator('.cp-label small').allTextContents(),['MARD','漫漫']);
    await search.fill('漫漫 ａ１');
    assert.equal(await codeChoices(p).count(),1);
    assert.equal(await codeChoices(p).first().getAttribute('data-idx'),String(m));
    await search.press('Escape');await p.locator('#replaceOverlay').waitFor({state:'hidden'});
    assert.deepEqual(await result(p),Array.from(data));
    assert.equal(await open.evaluate(e=>e===document.activeElement),true);
    await open.press('Space');await search.waitFor();
    assert.equal(await p.evaluate(()=>document.activeElement.id),'replaceSearch','keyboard open can type immediately');
    assert.equal(await search.inputValue(),'','each picker starts unfiltered');
    await search.fill('漫漫 A1');await codeChoices(p).first().click();await p.locator('#replaceOverlay').waitFor({state:'hidden'});
    assert.deepEqual(await result(p),Array.from(data,x=>x===source?m:x),'same printed code in two brands maps by actual material identity');
    console.log(engine+' desktop: two real A1 materials visibly distinguished, brand-qualified search, no auto-select, Escape restores opener.');
  }finally{await c.close()}
}
(async()=>{
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{await fixture(b,true);await fixture(b,false);await mix(b)}
  finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
