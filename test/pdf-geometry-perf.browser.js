'use strict';
/* Development A/B: use identical real NASA-derived charts and fresh tabs. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const {chromium}=require('playwright');
const base=process.env.BEADIFY_PAPER_BASE_URL,current=process.env.BEADIFY_URL,fixture=process.env.BEADIFY_PAPER_PORTABLE;
const out=process.env.BEADIFY_PAPER_PERF_OUT;
assert.ok(base&&current&&fixture&&out,'set the two local URLs, portable chart file and output path');
const rate=4,q=x=>+x.toFixed(1);
const med=arr=>arr.slice().sort((x,y)=>x-y)[arr.length>>1];
async function visit(browser,url,raw){
  const c=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
  try{
    const p=await c.newPage();await p.goto(url);
    await p.locator('#portableOpen').click();
    await p.locator('#portableInput').setInputFiles({name:'NASA-Earth-256x256.beadify',mimeType:'application/octet-stream',buffer:raw});
    await p.locator('#portablePreview').waitFor();
    await p.locator('#portableApply').click();await p.locator('#resultActions').waitFor();
    assert.equal(await p.evaluate(()=>window.BeadifyApp.state.result.length),65536,'actual allowed maximum-size chart');
    const client=await c.newCDPSession(p);
    await client.send('Emulation.setCPUThrottlingRate',{rate});
    await p.evaluate(()=>{
      const list=[];
      const watch=new window.PerformanceObserver(observed=>list.push(...observed.getEntries().map(e=>e.duration)));
      watch.observe({entryTypes:['longtask']});
      window.readPaperTasks=()=>{const queue=watch.takeRecords();watch.disconnect();return [...list,...queue.map(e=>e.duration)]};
    });
    const start=performance.now();
    const [download]=await Promise.all([p.waitForEvent('download',{timeout:90000}),p.locator('#boardsPdfBtn').click()]);
    const total=performance.now()-start;
    const tasks=await p.evaluate(()=>window.readPaperTasks());
    return {total:q(total),longestMain:q(Math.max(0,...tasks)),bytes:await fs.readFile(await download.path())};
  }finally{await c.close()}
}
async function run(){
  const raw=await fs.readFile(fixture);
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const a=[],v=[];
    for(let i=0;i<3;i++){
      const early=i%2?await visit(b,current,raw):await visit(b,base,raw);
      const late=i%2?await visit(b,base,raw):await visit(b,current,raw);
      const [old,newer]=i%2?[late,early]:[early,late];
      assert.deepEqual(newer.bytes,old.bytes,'browser-download data bit-identical');
      const {bytes:_,...o}=old,{bytes:_ignored,...n}=newer;
      a.push(o);v.push(n);
      console.error(JSON.stringify({order:i%2?'candidate first':'original first',old:o,new:n,bytes:newer.bytes.length}));
    }
    const report={engine:b.version(),viewport:[320,568],cpuThrottling:rate,original:a,candidate:v,medianTotal:[med(a.map(x=>x.total)),med(v.map(x=>x.total))],
      medianWorstTask:[med(a.map(x=>x.longestMain)),med(v.map(x=>x.longestMain))],equal:true};
    await fs.writeFile(out,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
