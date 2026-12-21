/* global window,document,performance */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),{chromium}=require('playwright');
const base=process.env.BEADIFY_BASE_URL,alternative=process.env.BEADIFY_URL;
const repeats=+(process.env.BEADIFY_QUALITY_REPEATS||3),rate=+(process.env.BEADIFY_CPU_RATE||4);
const hash=b=>createHash('sha256').update(b).digest('hex');
const median=x=>[...x].sort((a,b)=>a-b)[Math.floor(x.length/2)];
const sources=[['earth',path.join(__dirname,'../public/assets/sample-earth.jpg'),'5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087'],
 ['zinnia',process.env.BEADIFY_ZINNIA_PHOTO,'68f0744df31a025c1d62887c579114fe40f5bafa6b8a519002ab21fdcbab98d1']];
const btn=(p,id)=>p.locator('#'+id);
const details=p=>p.evaluate(()=>{
 const a=window.BeadifyApp,st=a.getDevStats();
 return {w:a.state.gridW,h:a.state.gridH,indexed:[...a.state.result],heat:[...new Uint8Array(a._deviation.buffer)],st,
  score:document.querySelector('#statScore').textContent,label:document.querySelector('#qualityHint').textContent,
  singles:document.querySelector('#statSingles').textContent};
});
async function pdf(p){
 const[d]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await d.path());assert.match(bytes.subarray(0,12).toString(),/^%PDF-/);return hash(bytes);
}
async function measure(b,url,name,buffer){
 const c=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:true});
 try{
  const p=await c.newPage(),errors=[];p.on('pageerror',x=>errors.push(x.message));
  const dev=await c.newCDPSession(p);await dev.send('Emulation.setCPUThrottlingRate',{rate});
  await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp?.renderer);
  await p.evaluate(()=>{
   const a=window.BeadifyApp,m=a.getDevStats;
   window.__exactQualityTimes=[];
   a.getDevStats=function(...args){
    const fresh=!this._devStats&&!!this.state.result&&!!this._srcGrid,t=performance.now(),r=m.apply(this,args);
    if(fresh&&r&&!r.none)window.__exactQualityTimes.push(performance.now()-t);
    return r;
   };
  });
  await btn(p,'fileInput').setInputFiles({name:name+'-attributed.jpg',mimeType:'image/jpeg',buffer});
  await btn(p,'sourceReady').waitFor();await p.locator('#boardPlanChoices [data-budget="9"]').click();
  await btn(p,'mbGenerate').click();await btn(p,'resultActions').waitFor({timeout:65000});
  const first=await details(p),fullPdf=await pdf(p);
  await btn(p,'sourceCompareBtn').click();const compare=await btn(p,'sourceCompareMetrics').textContent();
  assert.match(compare,/区域平均色差/);await p.keyboard.press('Escape');
  await btn(p,'diagramToolsSummary').click();await btn(p,'cellEditBtn').click();
  await btn(p,'cellEditColor').selectOption('-1');await btn(p,'cellEditApply').click();await p.keyboard.press('Escape');
  const edit=await details(p);assert.notDeepEqual(edit.indexed,first.indexed);
  await p.keyboard.press('Control+z');const restored=await details(p);assert.deepEqual(restored,first);
  assert.equal(await pdf(p),fullPdf);assert.deepEqual(errors,[]);
  const time=await p.evaluate(()=>window.__exactQualityTimes);assert.ok(time.length>=3,time.join(','));
  return {first,edit,compare,fullPdf,time};
 }finally{await c.close()}
}
(async()=>{
 assert.ok(base&&alternative&&repeats>0);
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
 try{for(const [name,src,sha] of sources){
  if(process.env.BEADIFY_QUALITY_PHOTO&&process.env.BEADIFY_QUALITY_PHOTO!==name)continue;
  assert.ok(src);const bytes=await fs.readFile(src);assert.equal(hash(bytes),sha);
  const times=[[],[]];let expected;
  for(let i=0;i<repeats;i++)for(let j=0;j<2;j++){
   const k=(i+j)%2,{time,...result}=await measure(b,k?alternative:base,name,bytes);
   if(expected)assert.deepEqual(result,expected);else expected=result;
   times[k].push(...time);console.log(JSON.stringify({name,i,side:k?'lean':'full',time,w:result.first.w,h:result.first.h,pdf:result.fullPdf}));
  }
  const m=times.map(median);console.log(JSON.stringify({name,rate,repeats,full:m[0],lean:m[1],gate:m[1]<=.8*m[0]}));
 }}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
