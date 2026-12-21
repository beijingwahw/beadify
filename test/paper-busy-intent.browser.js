/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL||'http://127.0.0.1:32590/',width=Number(e.BEADIFY_WIDTH||320);
const engine=e.BEADIFY_ENGINE||'chromium',fixture=e.BEADIFY_PAPER_SWITCH_A,expectFixed=e.BEADIFY_EXPECT_PAPER_FOCUS_FIX==='1';
const id=(p,k)=>p.locator('#'+k),sha=x=>createHash('sha256').update(x).digest('hex');
const docF=p=>p.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
async function arm(p){
  await p.evaluate(()=>{
    const Native=window.Worker,state=window.paperBusyTest={send:null,native:0,created:0};
    window.Worker=new Proxy(Native,{construct(Target,args,newTarget){
      const worker=Reflect.construct(Target,args,newTarget);
      if(!String(args[0]).includes('/js/paper-export-worker.js'))return worker;
      state.created++;
      if(state.created===1){
        const send=worker.postMessage.bind(worker);
        worker.postMessage=(...payload)=>{state.send=()=>send(...payload);};
        worker.addEventListener('message',e=>{if(e.data?.type==='paper'&&e.data.bytes?.length)state.native++});
      }
      return worker;
    }});
    state.release=()=>{const call=state.send;state.send=null;call?.();window.Worker=Native;};
  });
}
async function held(p){await p.waitForFunction(()=>!!window.paperBusyTest.send);}
async function release(p){await p.evaluate(()=>window.paperBusyTest.release());}
function watch(p){
  const pDownload=p.waitForEvent('download',{timeout:90000});pDownload.catch(()=>{});return pDownload;
}
async function read(wait){
  const file=await wait,b=await fs.readFile(await file.path());
  assert.match(b.subarray(0,8).toString(),/^%PDF-/);
  return {name:file.suggestedFilename(),hash:sha(b)};
}
async function idleClick(p,k){const w=watch(p);await id(p,k).click();return read(w);}
async function run(){
  assert.ok(fixture&&new URL(url).hostname==='127.0.0.1');
  assert.equal(sha(await fs.readFile(fixture)),'616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0');
  const b=await pw[engine].launch({executablePath:engine==='chromium'?e.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width,height:width===320?568:900},
      isMobile:width===320&&engine!=='firefox',hasTouch:width===320,acceptDownloads:true,reducedMotion:'reduce'});
    const p=await c.newPage(),extra=[],errors=[];
    p.on('pageerror',err=>errors.push(err.message));
    await p.goto(url);
    p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))extra.push(r.url())});
    await id(p,'portableOpen').click();await id(p,'portableInput').setInputFiles(fixture);
    await id(p,'portablePreview').waitFor();await id(p,'portableApply').click();await id(p,'resultActions').waitFor();
    const exact=await idleClick(p,'boardsPdfBtn');
    await arm(p);const waiting=watch(p);
    await id(p,'assemblyBtn').focus();await p.keyboard.press('Tab');
    assert.equal(await docF(p),'boardsPdfBtn');
    await p.keyboard.press('Enter');await held(p);
    const directFocus=await docF(p);
    if(expectFixed){
      assert.equal(directFocus,'boardsPdfBtn','keep focus during a real large-paper job');
      assert.equal(await id(p,'boardsPdfBtn').getAttribute('aria-busy'),'true');
      await p.keyboard.press('Enter');
      assert.equal(await p.evaluate(()=>window.paperBusyTest.created),1);
      await p.keyboard.press('Tab');
      assert.equal(await docF(p),'paperOptionsBtn','the neighboring settings remain keyboard-accessible');
    }
    await release(p);assert.deepEqual(await read(waiting),exact);
    assert.equal(await p.evaluate(()=>window.paperBusyTest.native),1);
    if(expectFixed)assert.equal(await docF(p),'paperOptionsBtn','completion did not steal the chosen next action');
    await id(p,'paperOptionsBtn').click();await id(p,'paperOverlay').waitFor();
    await id(p,'paperMono').check();
    const firstBooklet=await idleClick(p,'paperDownload');
    assert.equal(firstBooklet.name,'beadify-boards-192x128-mono.pdf');
    await id(p,'paperOverlay').waitFor({state:'hidden'});
    await id(p,'paperOptionsBtn').click();await id(p,'paperOverlay').waitFor();
    await arm(p);const staged=watch(p);
    await id(p,'paperDownload').focus();await p.keyboard.press('Enter');await held(p);
    const optionFocus=await docF(p);
    await id(p,'paperFormat').selectOption('letter');await release(p);
    assert.deepEqual(await read(staged),firstBooklet,'the first actual file must still describe the requested A4 settings');
    await p.waitForFunction(()=>!window.BeadifyApp._paperFileBusy);
    const keepsNewChoice=await id(p,'paperOverlay').isVisible();
    if(expectFixed){
      assert.equal(optionFocus,'paperDownload');
      assert.ok(keepsNewChoice,'the new unsent choice can be exported without reopening settings');
      assert.equal(await id(p,'paperFormat').inputValue(),'letter');
      await p.getByRole('status').filter({hasText:/先前选项/}).waitFor();
      if(e.BEADIFY_CAPTURE_PAPER_CHANGE)await p.screenshot({path:e.BEADIFY_CAPTURE_PAPER_CHANGE});
    }else if(!keepsNewChoice){
      await id(p,'paperOptionsBtn').click();
    }
    const next=await idleClick(p,'paperDownload');
    assert.equal(next.name,'beadify-boards-192x128-letter-mono.pdf');assert.notEqual(next.hash,firstBooklet.hash);
    assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
    console.log(JSON.stringify({engine,width,directFocus,optionFocus,keepsNewChoice,exact,firstBooklet,next}));
  }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
