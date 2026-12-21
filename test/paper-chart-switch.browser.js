/* global window */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const path=require('node:path');
const pw=require('playwright');
const {byId}=require('../public/js/brands.js');
const {makePortableChart}=require('../public/js/portable-chart.js');
const {pdfPageStreams}=require('./pdf-structure.js');
const env=process.env,origin=env.BEADIFY_URL||'http://127.0.0.1:32541/';
const engine=env.BEADIFY_ENGINE||'chromium';
const width=Number(env.BEADIFY_WIDTH||320);
const pin=env.BEADIFY_PAPER_SWITCH_A;
const id=(p,key)=>p.locator('#'+key),hash=b=>createHash('sha256').update(b).digest('hex');
const read=async d=>({name:d.suggestedFilename(),bytes:await fs.readFile(await d.path())});
async function awaitPdf(p,button){
  const [f]=await Promise.all([p.waitForEvent('download',{timeout:90000}),id(p,button).click()]);
  return read(f);
}
function boardChunks(pdf){
  const pages=pdfPageStreams(pdf),boards=new Map();
  let board=null;
  for(const page of pages){
    const next=/Td \(BOARD (\d+)\/\d+ - cols/.exec(page);
    if(next){board=Number(next[1]);boards.set(board,[]);}
    if(board)boards.get(board).push(page);
  }
  return boards;
}
function secondary(){
  const w=51,h=50,brand='mix:manman+youken',b=byId(brand),tier=b.tiers(true)[0];
  const palette=b.buildPalette(tier,true);
  const keys=['manman','youken'].map(id=>palette.findIndex(p=>p.brand===id));
  assert.ok(keys.every(n=>n>=0));assert.notEqual(keys[0],keys[1]);
  const indices=Int32Array.from({length:w*h},(_,i)=>keys[(i%w+Math.floor(i/w*1.01))%2]);
  const data=makePortableChart({indices,w,h,mode:'medium',token:{brand,tier,nospec:true},palette});
  return {name:'Charts_B_51x50_mix.beadify',mimeType:'application/octet-stream',buffer:Buffer.from(data)};
}
async function open(p,file){
  await id(p,'portableOpen').click();await id(p,'portableInput').setInputFiles(file);
  await id(p,'portablePreview').waitFor();await id(p,'portableApply').click();
  await id(p,'resultActions').waitFor();
}
async function bPaper(p){
  await id(p,'paperOptionsBtn').click();
  await id(p,'paperFormat').selectOption('letter');await id(p,'paperMono').check();
  await id(p,'paperScale').check();await id(p,'paperPitch').fill('2.6');
  return awaitPdf(p,'paperDownload');
}
const paperData=p=>p.evaluate(()=>{
  const a=window.BeadifyApp,s=a._lastFullPaper,state=a.state;
  const colors=a.pal().filter((_,i)=>state.result.includes(i)).map(e=>[e.brand,e.code,e.hex]);
  return {w:state.gridW,h:state.gridH,brand:a._paletteToken().brand,grid:[...state.result],colors,
    baseline:s?{w:s.gridW,h:s.gridH,palette:s.palette,edition:s.edition,active:s.ref===state.result}:null};
});
function reportHeader(data){
  return pdfPageStreams(data.bytes)[0];
}
async function main(){
  assert.ok(pin&&new URL(origin).hostname==='127.0.0.1');
  assert.equal(path.basename(pin),'zinnia-192x128.beadify');
  assert.equal(hash(await fs.readFile(pin)),'616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0');
  const b=await pw[engine].launch({executablePath:engine==='chromium'?env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width,height:width===320?568:900},...(width===320&&engine!=='firefox'?{isMobile:true,hasTouch:true}:{}),
      acceptDownloads:true,reducedMotion:'reduce'});
    const errors=[],external=[],p=await c.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>!!window.BeadifyApp?.renderer,null,{timeout:30000});
    p.on('request',r=>{if(!r.url().startsWith(new URL(origin).origin+'/')&&!r.url().startsWith('blob:'))external.push(r.url());});
    await open(p,pin);
    const oracleA=await awaitPdf(p,'boardsPdfBtn');
    assert.equal(oracleA.name,'beadify-boards-192x128.pdf');
    assert.match(reportHeader(oracleA),/192 x 128 cells/);
    assert.doesNotMatch(reportHeader(oracleA),/MANMAN |YOUKEN /);

    const fileB=secondary();await open(p,fileB);
    const originalB=await bPaper(p);
    assert.equal(originalB.name,'beadify-boards-51x50-letter-mono-2.6mm.pdf');
    const bHead=reportHeader(originalB);
    assert.match(bHead,/51 x 50 cells/);assert.match(bHead,/MANMAN /);assert.match(bHead,/YOUKEN /);
    const stateB=await paperData(p);
    assert.equal(stateB.baseline.active,true);assert.equal(stateB.brand,'mix:manman+youken');

    await open(p,pin);
    assert.equal((await paperData(p)).brand,'mard');
    // Hold one request to a real native Worker at dispatch. Routing a script
    // fetch is not portable when an engine already installed the app's cache.
    await p.evaluate(()=>{
      const native=window.Worker,state=window.paperSwitchGate={pending:null,realPdf:0};
      window.Worker=new Proxy(native,{construct(type,args,newTarget){
        const started=Reflect.construct(type,args,newTarget);
        if(!String(args[0]).includes('/js/paper-export-worker.js'))return started;
        window.Worker=native;
        const post=started.postMessage.bind(started);
        started.addEventListener('message',e=>{if(e.data?.type==='paper'&&e.data?.bytes?.length>0)state.realPdf++;});
        started.postMessage=(...params)=>{state.pending=()=>post(...params);};
        return started;
      }});
    });
    const release=()=>p.evaluate(()=>{const gate=window.paperSwitchGate,send=gate.pending;gate.pending=null;send?.();});
    let aFile,after;
    try{
      const delayed=p.waitForEvent('download',{timeout:90000});
      await id(p,'boardsPdfBtn').click();
      await p.waitForFunction(()=>!!window.paperSwitchGate?.pending,null,{timeout:8000});
      await open(p,fileB);
      // A is still paused. Assert B's paper parameters and exact chart again.
      const inactive={...stateB.baseline,active:false},before=await paperData(p);
      assert.deepEqual(before,{...stateB,baseline:inactive});
      assert.equal(await p.evaluate(()=>window.BeadifyApp._paperFileBusy),true);
      await release();
      aFile=await read(await delayed);
      assert.equal(await p.evaluate(()=>window.paperSwitchGate.realPdf),1,'the real worker returned the PDF rather than falling back');
      assert.equal(aFile.name,oracleA.name,'the late download filename belongs to A');assert.deepEqual(aFile.bytes,oracleA.bytes);
      after=await paperData(p);
      assert.deepEqual({...after,baseline:inactive},{...stateB,baseline:inactive},'B grid and real palette are untouched');
      if(env.BEADIFY_PAPER_EXPECT_OLD==='1')assert.deepEqual([after.baseline.w,after.baseline.h,after.baseline.active],[192,128,false]);
      else assert.deepEqual(after.baseline,inactive,'A may download, but must not replace the recorded paper of another chart');
    }finally{await release();}
    const replayB=await bPaper(p);assert.deepEqual(replayB,originalB,'the next B export agrees exactly with B, not the finished A');
    if(!await id(p,'diagramTools').evaluate(e=>e.open))await id(p,'diagramToolsSummary').click();
    await id(p,'cellEditBtn').click();
    await id(p,'cellEditX').fill('1');await id(p,'cellEditX').press('Tab');
    await id(p,'cellEditY').fill('1');await id(p,'cellEditY').press('Tab');
    await id(p,'cellEditColor').selectOption('-1');await id(p,'cellEditApply').click();
    assert.equal((await paperData(p)).grid[0],-1,'B is really editable');
    const partial=await awaitPdf(p,'cellEditReplacementBtn');
    const replacement=boardChunks(partial.bytes);
    assert.deepEqual([...replacement.keys()],[1]);
    assert.equal(partial.name,'beadify-boards-51x50-letter-mono-2.6mm-replacement.pdf');
    assert.match(reportHeader(partial),/MANMAN /);assert.match(reportHeader(partial),/YOUKEN /);
    await p.keyboard.press('Escape');
    const revised=await bPaper(p),every=boardChunks(revised.bytes);
    assert.deepEqual([...every.keys()],[1,2,3,4]);
    assert.deepEqual(replacement.get(1),every.get(1));
    for(const n of [2,3,4])assert.deepEqual(every.get(n),boardChunks(originalB.bytes).get(n),'old unaffected sheets stay good');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log(JSON.stringify({engine,width,aFile:aFile.name,aSha:hash(aFile.bytes),bFile:replayB.name,bSha:hash(replayB.bytes),
      replacement:partial.name,boards:[...replacement.keys()],lateHeldForOtherChart:true,retainedBaseline:after.baseline.w===51}));
  }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
