'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {readFile}=require('node:fs/promises');
const pw=require('playwright');
const engine=process.env.BEADIFY_PIXEL_GRID_BROWSER||'chromium';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const quiet=p=>p.evaluate(()=>({jobs:window.gridProofJobs,result:!!window.BeadifyApp.state.result}));
async function png(p,damage){
  const {data,rgba}=await p.evaluate(damage=>{
    const square=document.createElement('canvas');square.width=16;square.height=19;
    const x=square.getContext('2d');
    for(const [paint,dx,dy,w,h] of [['#FDFBFF',2,1,11,16],['#FAF4C8',3,5,8,11],['#BBCCEA',5,3,4,5],['#A1D991',5,10,7,2],
      ['#000000',5,7,1,2],['#000000',9,8,2,1],['#E6789E',7,12,3,2],['#AABEC9',11,13,2,5]]){
      x.fillStyle=paint;x.fillRect(dx,dy,w,h);
    }
    const big=document.createElement('canvas');big.width=128;big.height=152;
    const y=big.getContext('2d');y.imageSmoothingEnabled=false;y.drawImage(square,0,0,128,152);
    if(damage){y.fillStyle='#E34928';y.fillRect(1,1,1,1)}
    return {data:big.toDataURL().split(',')[1],rgba:[...x.getImageData(0,0,16,19).data]};
  },damage);
  return {buffer:Buffer.from(data,'base64'),rgba};
}
const setFile=(p,buffer,name)=>p.locator('#fileInput').setInputFiles({name,mimeType:'image/png',buffer});
async function initialize(p){
  await p.addInitScript(()=>{
    window.gridProofJobs=0;window.pixelHeld=[];window.pixelProofRuns=0;window.holdPixelProbe=false;
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(m,...args){if(m?.type==='process')window.gridProofJobs++;return send.call(this,m,...args)};
    const schedule=window.requestIdleCallback?window.requestIdleCallback.bind(window):fn=>window.setTimeout(fn,0);
    window.requestIdleCallback=function(fn,...args){
      if(fn.name==='inspect'){
        if(window.holdPixelProbe){window.pixelHeld.push(fn);return window.pixelHeld.length}
        return schedule(()=>{fn();window.pixelProofRuns++},...args);
      }
      return schedule(fn,...args);
    };
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});
}
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of process.env.BEADIFY_PIXEL_GRID_WIDTH?[+process.env.BEADIFY_PIXEL_GRID_WIDTH]:[320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
        hasTouch:narrow,acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await initialize(p);
        const source=await png(p,false),notice=p.locator('#pixelGridChoice');
        await setFile(p,source.buffer,'proof-128x152.png');await notice.waitFor();
        assert.deepEqual(await quiet(p),{jobs:0,result:false});
        assert.match(await notice.textContent(),/16×19/);
        assert.equal(await notice.getAttribute('aria-pressed'),'false');
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-pixel-grid-ready.png')});
        await notice.focus();await p.keyboard.press('Enter');
        assert.equal(await notice.getAttribute('aria-pressed'),'true');
        assert.match(await p.locator('#boardPlanSummary').textContent(),/16 × 19 格/);
        assert.deepEqual(await quiet(p),{jobs:0,result:false},'suggestion only changes proposed size');
        await p.locator(narrow?'#mbGenerate':'#esGenerate').click();
        await p.locator('#resultActions').waitFor();
        assert.equal(await p.locator('#gridPill').textContent(),'16 × 19');
        assert.deepEqual(await quiet(p),{jobs:1,result:true});
        assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp._srcGrid]),source.rgba,'actual worker source exact at detected grid');
        const [pdf]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
        assert.equal(pdf.suggestedFilename(),'beadify-boards-16x19.pdf');
        assert.match((await readFile(await pdf.path())).subarray(0,8).toString(),/^%PDF-/);
        const damaged=await png(p,true);await setFile(p,damaged.buffer,'one-off-grid-pixel.png');
        await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='one-off-grid-pixel.png');
        await p.waitForFunction(()=>window.pixelProofRuns>=2&&!document.querySelector('#loader').classList.contains('show'));
        assert.equal(await notice.isVisible(),false);
        const other=p;await other.evaluate(()=>{window.holdPixelProbe=true});
        await setFile(other,source.buffer,'defer-this-proof.png');
        await other.waitForFunction(()=>window.pixelHeld.length===1);
        await other.locator('#fileInput').setInputFiles(path.join(__dirname,'..','public','assets','sample-earth.jpg'));
        await other.waitForFunction(()=>window.BeadifyApp.state.srcName==='sample-earth.jpg');
        await other.evaluate(()=>window.pixelHeld.splice(0).forEach(cb=>cb()));
        assert.equal(await other.locator('#pixelGridChoice').isVisible(),false,'stale PNG proof must not leak into a newly loaded real photo');
        assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' actual PNG offers exact 16×19, Enter updates size without solving, 304 source positions including holes are byte-exact, real PDF valid; irregular PNG and replaced NASA photo have no false hint.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
