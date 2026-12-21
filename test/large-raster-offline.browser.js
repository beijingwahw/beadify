/* global window, navigator, caches */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const env=process.env,origin=env.BEADIFY_URL||'http://127.0.0.1:32586/';
const engine=env.BEADIFY_ENGINE||'chromium',sliced=env.BEADIFY_RASTER_EXPECT_SLICED==='1';
const fixture=env.BEADIFY_PAPER_SWITCH_A;
const id=(p,key)=>p.locator('#'+key),sha=b=>createHash('sha256').update(b).digest('hex');
async function open(p){
  await id(p,'portableOpen').click();await id(p,'portableInput').setInputFiles(fixture);
  await id(p,'portablePreview').waitFor();await id(p,'portableApply').click();
  await id(p,'resultActions').waitFor({timeout:90000});
}
async function snap(p){
  const [f]=await Promise.all([p.waitForEvent('download',{timeout:90000}),id(p,'exportPngBtn').click()]);
  assert.equal(f.suggestedFilename(),'beadify-192x128-medium.png');
  const b=await fs.readFile(await f.path()),physical=[];
  assert.deepEqual([...b.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  for(let i=8;i+12<=b.length;){
    const n=b.readUInt32BE(i),type=b.toString('ascii',i+4,i+8);
    if(type==='pHYs')physical.push(b.subarray(i+8,i+17).toString('hex'));
    i+=12+n;
  }
  assert.equal(physical.length,1);
  assert.equal(physical[0].slice(-2),'01');
  return {hash:sha(b),length:b.length,w:b.readUInt32BE(16),h:b.readUInt32BE(20),physical};
}
async function run(){
  assert.ok(fixture&&new URL(origin).hostname==='127.0.0.1');
  assert.equal(sha(await fs.readFile(fixture)),'616f5ba4a159933a00c5bd3575e40071e48d53224dd046a96882dd380a1593f0');
  const b=await pw[engine].launch({executablePath:engine==='chromium'?env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:engine!=='firefox',
      acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'allow'});
    const p=await c.newPage(),errors=[],external=[];p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!r.url().startsWith(new URL(origin).origin+'/')&&!r.url().startsWith('blob:'))external.push(r.url())});
    await p.goto(origin);
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:30000});
    const renderer=await p.evaluate(async()=>{
      const cached=await caches.match('./js/renderer.js');
      if(!cached?.ok)throw Error('offline cache has no renderer');
      const bytes=new Uint8Array(await cached.arrayBuffer());
      return Array.from(new Uint8Array(await window.crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    });
    if(env.BEADIFY_EXPECT_RENDER_HASH)assert.equal(renderer,env.BEADIFY_EXPECT_RENDER_HASH);
    await open(p);const connected=await snap(p);
    await c.setOffline(true);await p.reload();
    assert.ok(await p.evaluate(()=>!!navigator.serviceWorker.controller));
    await open(p);
    await p.evaluate(()=>{
      const Native=window.MessageChannel;window.testRasterTurns=0;
      window.MessageChannel=new Proxy(Native,{construct(Target,args){
        const ch=Reflect.construct(Target,args),post=ch.port2.postMessage;
        ch.port2.postMessage=function(...a){window.testRasterTurns++;return post.apply(ch.port2,a)};
        return ch;
      }});
    });
    const cached=await snap(p),turns=await p.evaluate(()=>window.testRasterTurns);
    if(sliced)assert.ok(turns>0,'the actual large download yielded through the cached native renderer');
    assert.deepEqual(cached,connected);
    await p.evaluate(()=>{window.MessageChannel=undefined;});
    const fallback=await snap(p);
    assert.deepEqual(fallback,connected,'absent foreground yielding capability keeps the exact legacy encoding');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log(JSON.stringify({engine,sliced,turns,renderer,offlineMatches:true,fallbackMatches:true,...connected}));
  }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
