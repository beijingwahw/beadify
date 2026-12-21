'use strict';
/* Real same-origin tabs: no mocked click, worker, storage or assembly plan. */
const browsers=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const baseline=process.env.BEADIFY_ASM_TABS_BASELINE==='1';
const engine=process.env.BEADIFY_ENGINE||'chromium';
const storage='beadify:assembly:v1';
const row=p=>p.locator('#asmRowLabel').textContent();
const next=p=>p.locator('#asmNext').click();
const prev=p=>p.locator('#asmPrev').click();
const keep=async p=>{await p.locator('#asmResetCancel').click();await p.locator('#asmResetOverlay').waitFor({state:'hidden'})};
const done=async(p,key)=>(await p.evaluate(({storage,key})=>JSON.parse(localStorage.getItem(storage)||'{}')[key]?.done,{storage,key}))||[0];
async function open(p){
  await p.goto(url);await p.locator('#esSample').click();
  await p.locator('#resultActions').waitFor({timeout:90000});
  await p.locator('#assemblyBtn').click();await p.locator('#assemblyOverlay').waitFor();
  await p.locator('#asmNext').waitFor();
  assert.match(await row(p),/^行 1\//);
}
async function browse(p){await p.locator('#asmNext').focus();await p.keyboard.press('ArrowRight')}
async function count(p,n){
  await p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' / '),n,{timeout:5000});
}
async function pdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return fs.readFile(await d.path());
}
async function blockSave(p){
  await p.evaluate(k=>{
    const real=window.Storage.prototype.setItem;
    window.Storage.prototype.setItem=function(key,value){if(key===k)throw Error('quota');return real.call(this,key,value)};
    window.restoreBeadifyTabStorage=()=>{window.Storage.prototype.setItem=real};
  },storage);
}
const unblockSave=p=>p.evaluate(()=>window.restoreBeadifyTabStorage());
async function main(){
  const browser=await browsers[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const widths=baseline?[320]:process.env.BEADIFY_WIDTH?[+process.env.BEADIFY_WIDTH]:[320,1366];
    for(const width of widths){
      const ctx=await browser.newContext({viewport:{width,height:width===320?568:900},...(width===320&&engine!=='firefox'?{isMobile:true,hasTouch:true}:{}),acceptDownloads:true,reducedMotion:'reduce'});
      const a=await ctx.newPage(),b=await ctx.newPage(),errors=[];
      for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
      await open(a);await open(b);
      await next(a);
      const key=await a.evaluate(k=>Object.keys(JSON.parse(localStorage.getItem(k)))[0],storage);
      assert.ok(key);assert.equal((await done(a,key))[0],1);
      await browse(b);
      if(baseline){
        assert.equal((await done(b,key))[0],0);
        console.log(engine+' '+width+': baseline tab B merely browses row 2 but overwrites the confirmation saved by tab A (1 -> 0).');
        await ctx.close();continue;
      }
      assert.equal((await done(b,key))[0],1,'browsing saves the cursor, not the stale confirmation snapshot');
      assert.match(await row(b),/^行 2\//);
      await count(b,1);
      await next(b);
      assert.equal((await done(b,key))[0],3,'two different rows confirmed from two open tabs');
      await count(a,2);
      assert.match(await row(a),/^行 2\//,'live progress sync does not move the receiving tab');
      await prev(a);await a.locator('#asmUnmark').click();
      assert.equal((await done(a,key))[0],2);
      await count(b,1);
      assert.match(await row(b),/^行 3\//);
      await next(b);await count(a,2);
      assert.equal((await done(b,key))[0],6,'future confirmations do not resurrect a row undone in another tab');
      const exact=p=>p.evaluate(()=>({width:document.querySelector('#gridPill').textContent,pattern:document.querySelector('#beadCanvas').toDataURL()}));
      const pattern=await exact(a);
      await a.keyboard.press('Escape');const initialPdf=await pdf(a);
      await a.locator('#assemblyBtn').click();await count(a,2);
      await a.locator('#asmMapToggle').click();await a.locator('#asmReset').click();
      await browse(b); // a cursor-only update should not poison the open reset review
      await a.locator('#asmResetConfirm').click();await a.locator('#asmResetOverlay').waitFor({state:'hidden'});
      await count(b,0);assert.match(await row(b),/^行 5\//,'reset updates counts but does not yank the other tab to row 1');
      await prev(b);assert.equal((await done(b,key))[0],0,'stale navigation after reset does not restore progress');
      await next(b);await count(a,1);assert.equal((await done(a,key))[0],8,'only the newly confirmed fourth row exists after reset');

      await a.locator('#asmMapToggle').click();await a.locator('#asmReset').click();
      await next(b);await count(a,2);
      await a.locator('#asmResetConfirm').click();
      assert.match(await a.locator('#asmResetError').textContent(),/记录刚更新.*未清空/);
      assert.equal((await done(a,key))[0],24,'new confirmations still block an old destructive review');
      await keep(a);

      // Quota fixture: clicking still works locally; the next successful save
      // retries the exact pending row, not the previous snapshot.
      await blockSave(a);
      await next(a);await count(a,3);assert.equal((await done(b,key))[0],24);
      await browse(a);await count(a,3);assert.equal((await done(b,key))[0],24);
      await unblockSave(a);
      await prev(a);await count(b,3);assert.equal((await done(b,key))[0],25);
      await blockSave(a);
      await next(a);await count(a,4);
      assert.equal((await done(b,key))[0],25);
      await b.locator('#asmMapToggle').click();await b.locator('#asmReset').click();
      await b.locator('#asmResetConfirm').click();await count(a,0);
      assert.match(await a.locator('#toast').textContent(),/未保存的更改未覆盖/);
      await unblockSave(a);await browse(a);
      assert.equal((await done(b,key))[0],0,'an unsaved row must not resurrect a confirmed reset in the other tab');
      await a.keyboard.press('Escape');assert.deepEqual(await pdf(a),initialPdf,'same physical PDF after progress from two tabs');
      assert.deepEqual(await exact(a),pattern);assert.deepEqual(errors,[]);
      console.log(engine+' '+width+': marks, undo, confirmed reset, stale reset protection and quota retry reconcile across actual tabs; independent cursors and PDF stay exact.');
      await ctx.close();
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
