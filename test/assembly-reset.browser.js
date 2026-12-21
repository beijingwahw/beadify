'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const out=process.env.BEADIFY_ASM_RESET_SCREENS;
const URL=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
const baseline=process.env.BEADIFY_ASM_RESET_BASELINE==='1';
const storage='beadify:assembly:v1';
async function pdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return fs.readFile(await d.path());
}
const focus=p=>p.evaluate(()=>document.activeElement.id);
const saved=p=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'{}'),storage);
async function bounded(p,id){
  const r=await p.locator(id).evaluate(e=>{
    const q=e.getBoundingClientRect(),at=document.elementFromPoint(q.x+q.width/2,q.y+q.height/2);
    return [q.x>=0,q.y>=0,q.right<=window.innerWidth,q.bottom<=window.innerHeight,at&&e.contains(at),q.height];
  });
  assert.deepEqual(r.slice(0,5),Array(5).fill(true),id+' is in the viewport and not blocked');
  assert.ok(r[5]>=38,id+' is a comfortable touch target');
}
async function run(){
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const [w,h] of baseline?[[320,568]]:[[320,568],[1366,900]]){
      const c=await b.newContext({viewport:{width:w,height:h},isMobile:w===320,hasTouch:w===320,acceptDownloads:true,reducedMotion:'reduce'});
      const p=await c.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(URL);await p.locator('#esUpload').waitFor();await p.evaluate(()=>document.fonts.ready);
      const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
      await pick.setFiles(photo);
      await p.locator('#sourceReady').waitFor();
      await p.locator(w===320?'#mbGenerate':'#esGenerate').click();
      await p.locator('#resultActions').waitFor({timeout:90000});
      const priorPDF=baseline?null:await pdf(p);
      await p.locator('#assemblyBtn').click();
      await p.locator('#assemblyOverlay').waitFor();
      const reset=p.locator('#asmReset'),map=p.locator('#asmMapToggle');
      if(!baseline)assert.equal(await reset.isVisible(),false);
      await p.locator('#asmNext').click();
      await p.locator('#asmNext').click();
      await p.locator('#asmNextBoard').click();
      await p.locator('#asmNext').click();
      assert.match(await p.locator('#asmHint').textContent(),/已确认 3 \/ /);
      const initial=await saved(p),selected=Object.keys(initial)[0];
      const other='89x73-unrelated';
      initial[other]={v:2,board:0,row:3,done:[7],ts:37};
      await p.evaluate(({key,initial})=>localStorage.setItem(key,JSON.stringify(initial)),{key:storage,initial});
      if(baseline){
        await reset.click();
        assert.match(await p.locator('#asmHint').textContent(),/已确认 0 \/ /);
        assert.deepEqual(await saved(p),{[other]:initial[other]});
        console.log('320px baseline: a single header tap silently removed all three confirmed rows.');
        await c.close();continue;
      }
      assert.equal(await reset.isVisible(),false,'confirmation entry is only in the optional map');
      if(out)await p.screenshot({path:path.join(out,w+'-assembly.png')});
      await map.click();await bounded(p,'#asmReset');
      await p.evaluate(()=>{
        // The visual tester can reproduce an export toast still timing out.
        const toast=document.querySelector('#toast');toast.textContent='分板 PDF 已导出';toast.classList.add('show');
      });
      await reset.focus();await p.keyboard.press('Enter');await p.locator('#asmResetOverlay').waitFor();
      assert.equal(await focus(p),'asmResetCancel');
      assert.equal(await p.locator('#toast.show').count(),0);
      assert.match(await p.locator('#asmResetScope').textContent(),/3 行.*不能撤销/);
      await bounded(p,'#asmResetCancel');await bounded(p,'#asmResetConfirm');
      if(out)await p.screenshot({path:path.join(out,w+'-confirmation.png')});
      if(process.env.BEADIFY_AXE_PATH){
        await p.evaluate(await fs.readFile(process.env.BEADIFY_AXE_PATH,'utf8'));
        const audit=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));
        assert.deepEqual(audit.violations.map(v=>v.id),[]);
      }
      await p.keyboard.press('Tab');assert.equal(await focus(p),'asmResetConfirm');
      await p.keyboard.press('Tab');assert.equal(await focus(p),'asmResetCancel');
      await p.keyboard.press('ArrowDown');
      assert.deepEqual(await saved(p),initial,'assembly navigation does not run behind the confirmation');
      await p.keyboard.press('Enter');assert.equal(await focus(p),'asmReset');
      assert.deepEqual(await saved(p),initial,'keyboard default is keep');
      await reset.click();await p.keyboard.press('Escape');assert.equal(await focus(p),'asmReset');
      assert.deepEqual(await saved(p),initial,'escape as well as cancel keeps both records');
      await reset.click();
      const updated=await p.evaluate(({key,selected})=>{
        const store=JSON.parse(localStorage.getItem(key));store[selected].ts++;
        store[selected].done[0]|=4;localStorage.setItem(key,JSON.stringify(store));return store;
      },{key:storage,selected});
      await p.locator('#asmResetConfirm').click();
      assert.match(await p.locator('#asmResetError').textContent(),/未清空/);
      assert.equal(await p.locator('#asmResetConfirm').isEnabled(),false);
      assert.deepEqual(await saved(p),updated,'a newer saved revision survives an old confirmation');
      await p.keyboard.press('Escape');await reset.click();
      assert.match(await p.locator('#asmResetScope').textContent(),/4 行/);
      await p.evaluate(key=>{
        const original=window.Storage.prototype.setItem;
        window.Storage.prototype.setItem=function(k,v){
          if(k===key)throw new window.DOMException('fixture','QuotaExceededError');
          return original.call(this,k,v);
        };
        window.restoreBeadifyStorage=()=>{window.Storage.prototype.setItem=original};
      },storage);
      await p.locator('#asmResetConfirm').click();
      assert.match(await p.locator('#asmResetError').textContent(),/未能写入.*未清空/);
      assert.equal(await p.locator('#toast.show').count(),0,'the in-dialog alert stays unobscured');
      assert.deepEqual(await saved(p),updated,'failed save does not clear progress');
      assert.match(await p.locator('#asmHint').textContent(),/已确认 4 \/ /);
      await p.evaluate(()=>window.restoreBeadifyStorage());
      await p.locator('#asmResetConfirm').click();
      await p.locator('#asmResetOverlay').waitFor({state:'hidden'});
      assert.deepEqual(await saved(p),{[other]:initial[other]});
      assert.match(await p.locator('#asmHint').textContent(),/已确认 0 \/ /);
      assert.match(await p.locator('#asmBoardLabel').textContent(),/^板 1\//);
      assert.match(await p.locator('#asmRowLabel').textContent(),/^行 1\//);
      assert.equal(await focus(p),'asmMapToggle');
      await p.keyboard.press('Escape');
      assert.deepEqual(await pdf(p),priorPDF,'the actual printable chart is byte-identical');
      await p.locator('#assemblyBtn').click();
      assert.match(await p.locator('#asmHint').textContent(),/已确认 0 \/ /);
      assert.deepEqual(errors,[]);
      console.log(w+'px: opt-in reset kept data on keep, Escape, newer record and storage failure; explicit confirmation removed four rows only, PDF and other chart exact.');
      await c.close();
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
