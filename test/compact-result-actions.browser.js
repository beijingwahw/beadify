/* global window, document, requestAnimationFrame, HTMLCanvasElement */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL||'http://127.0.0.1:32589/';
const engine=e.BEADIFY_ENGINE||'chromium',width=Number(e.BEADIFY_WIDTH||320);
const forced=e.BEADIFY_LAYOUT_FORCED==='1',photo=e.BEADIFY_LAYOUT_PHOTO||'';
const id=(p,k)=>p.locator('#'+k),digest=b=>createHash('sha256').update(b).digest('hex');
const actions=['assemblyBtn','sourceCompareBtn','boardsPdfBtn','paperOptionsBtn','exportPngBtn'];
const allowed=new Set([256,320,360,1366]);
// Two native Chromium renderings of the same CJK title glyph per named fixture
// have both been captured from the exact unchanged chart. The byte lengths,
// names and hashes below do not admit any unverified raster differences.
// See docs/native-png-heading-variant.md for the decoded-pixel boundary.
const demoHeadings=new Map([
  ['134fbef412ea4e26e8254d256bb9aad486723c2766b8da0272b796c8bc6713bf',896720],
  ['7fccf5dd5e768e3cf61686748135320d6cc5d3f31dc9f1a7bfa8b325af2bfc8a',896601],
]);
const lighthouseHeadings=new Map([
  ['a1e4d4b19cae98f013d1ba56acf689c8354d6cb70fe57e035b711628f9cda44c',752635],
  ['b8a4152e5ef9280f6d4b23474391db208eb39a8585576dd7b7b0e611f5429495',752498],
]);
function isKnownNativeHeading(png){
  if(photo){
    return width===320&&!forced&&png.name==='beadify-48x32-perfect.png'&&lighthouseHeadings.has(png.hash)&&lighthouseHeadings.get(png.hash)===png.length;
  }
  return png.name==='beadify-48x48-perfect.png'&&demoHeadings.has(png.hash)&&demoHeadings.get(png.hash)===png.length;
}
async function open(p){
  if(!photo){await id(p,'esSample').click();return;}
  const b=await fs.readFile(photo);
  assert.equal(digest(b),'35a6337acabef2fa027283c2343bd0b8a797760de606474f764fad92e5efe8ef');
  await id(p,'fileInput').setInputFiles(photo);await id(p,'sourceReady').waitFor();
  await id(p,width<=360?'mbGenerate':'generateBtn').click();
}
async function measure(p){
  return p.evaluate(names=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const rect=n=>{
      const p=document.getElementById(n).getBoundingClientRect(),q=v=>Math.round(v*100)/100;
      return [p.left,p.top,p.width,p.height].map(q);
    };
    const chart=rect('canvasWrap'),toolbar=rect('resultActions'),buttons=Object.fromEntries(names.map(n=>[n,rect(n)]));
    const rows=[...new Set(Object.values(buttons).map(b=>Math.round(b[1]+b[3]/2)))];
    const png=document.getElementById('exportPngBtn');
    resolve({chart,toolbar,buttons,rows:rows.length,label:png.innerText.trim(),accessible:png.getAttribute('aria-label'),
      visible:Math.round(Math.max(0,Math.min(window.innerHeight,chart[1]+chart[3])-Math.max(0,chart[1]))*100)/100,
      overflow:document.documentElement.scrollWidth-window.innerWidth});
  }))),actions);
}
async function captured(d){
  const f=await d,b=await fs.readFile(await f.path());
  if(engine!=='firefox'||!f.suggestedFilename().endsWith('.png'))return {name:f.suggestedFilename(),length:b.length,hash:digest(b)};
  assert.deepEqual([...b.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  const list=[b.subarray(0,8)];
  for(let i=8;i+12<=b.length;){
    const n=b.readUInt32BE(i),type=b.toString('ascii',i+4,i+8),end=i+12+n;
    if(type!=='deBG'||n!==16)list.push(b.subarray(i,end));i=end;
  }
  return {name:f.suggestedFilename(),length:b.length,hash:digest(Buffer.concat(list))};
}
async function run(){
  assert.ok(allowed.has(width)&&new URL(url).hostname==='127.0.0.1');
  const b=await pw[engine].launch({executablePath:engine==='chromium'?e.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await b.newContext({viewport:{width,height:width===1366?900:568},hasTouch:width<=360,isMobile:width<=360&&engine!=='firefox',
      acceptDownloads:true,reducedMotion:'reduce',forcedColors:forced?'active':'none',serviceWorkers:'block'});
    const p=await c.newPage(),errors=[],external=[];
    p.on('pageerror',err=>errors.push(err.message));
    p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))external.push(r.url())});
    await p.goto(url);await open(p);await id(p,'resultActions').waitFor({timeout:90000});
    await p.getByRole('button',{name:'导出 PNG',exact:true}).waitFor();
    // Capture the true steady layout without the app's transient generation
    // toast. The actual status is still announced and nothing is masked.
    await p.waitForFunction(()=>!document.getElementById('toast').classList.contains('show'));
    const init=await measure(p);
    if(e.BEADIFY_LAYOUT_SCREEN)await p.screenshot({path:e.BEADIFY_LAYOUT_SCREEN});
    await p.evaluate(()=>{
      const real=HTMLCanvasElement.prototype.toBlob;
      window.testCompactDownload=null;
      HTMLCanvasElement.prototype.toBlob=function(cb,...args){
        if(this.width<200||this.height<200)return real.call(this,cb,...args);
        return real.call(this,b=>{
          window.testCompactDownload=()=>{HTMLCanvasElement.prototype.toBlob=real;cb(b)};
        },...args);
      };
    });
    const download=p.waitForEvent('download',{timeout:90000});download.catch(()=>{});
    await id(p,'paperOptionsBtn').focus();await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'exportPngBtn');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>!!window.testCompactDownload);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'exportPngBtn');
    const busy=await measure(p);
    if(e.BEADIFY_LAYOUT_RESIZE==='1'){
      assert.equal(width,320);
      await p.setViewportSize({width:360,height:568});
      const wider=await measure(p);
      assert.equal(wider.rows,1);
      assert.ok(wider.overflow<=0&&wider.buttons.exportPngBtn[3]>=44,'busy action reflows normally after resizing');
      await p.setViewportSize({width,height:568});
      const reset=await measure(p);
      assert.deepEqual(reset.buttons,busy.buttons,'original busy geometry returns exactly after resizing');
      assert.deepEqual(reset.chart,busy.chart);
    }
    if(e.BEADIFY_LAYOUT_BUSY_SCREEN)await p.screenshot({path:e.BEADIFY_LAYOUT_BUSY_SCREEN});
    await p.evaluate(()=>window.testCompactDownload());const png=await captured(download);
    const pdfWait=p.waitForEvent('download',{timeout:90000});pdfWait.catch(()=>{});
    await id(p,'boardsPdfBtn').click();const pdf=await captured(pdfWait);
    const data={engine,width,forced,photo:photo?'lighthouse':'demo',init,busy,pdf,png};
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    if(e.BEADIFY_LAYOUT_REFERENCE){
      const ref=JSON.parse(await fs.readFile(e.BEADIFY_LAYOUT_REFERENCE,'utf8'));
      assert.deepEqual([ref.engine,ref.width,ref.forced,ref.photo],[engine,width,forced,data.photo]);
      assert.deepEqual(pdf,ref.pdf);
      const knownHeading=engine==='chromium'&&png.hash!==ref.png.hash&&isKnownNativeHeading(png)&&isKnownNativeHeading(ref.png);
      if(!knownHeading)assert.deepEqual(png,ref.png);
      assert.equal(init.accessible,'导出 PNG');
      assert.equal(busy.accessible,'正在导出 PNG');
      assert.ok(init.overflow<=Math.max(0,ref.init.overflow),'do not add horizontal scroll');
      if(width===256)assert.ok(init.overflow<=0&&busy.overflow<=0,'the compact controls may wrap rather than overflow');
      assert.equal(init.label,'导出 PNG');
      assert.deepEqual(init.buttons,ref.init.buttons,'the idle action labels, geometry and order stay the same');
      assert.deepEqual(init.chart,ref.init.chart);
      assert.deepEqual(busy.buttons,init.buttons,'native button rectangles are stable while the output is pending');
      assert.deepEqual(busy.chart,init.chart,'preparation does not reflow the canvas in either direction');
      if(width===320){
        assert.equal(busy.rows,init.rows);
        if(engine==='chromium'&&!forced&&!photo||ref.busy.rows>ref.init.rows)
          assert.ok(busy.visible-ref.busy.visible>=38,'recover a line in any 320px case that previously wrapped');
        assert.ok(busy.visible>=init.visible&&busy.visible>=ref.busy.visible,
          'in any engine or photo the compact loading label cannot push chart off the viewport');
        assert.ok(Object.values(init.buttons).every(v=>v[3]>=44)&&init.buttons.exportPngBtn[2]>=44&&
          busy.buttons.exportPngBtn[2]>=44,'preserve touch targets during idle and export');
      }
      console.log(JSON.stringify({...data,knownHeading,idleGain:init.visible-ref.init.visible,busyGain:busy.visible-ref.busy.visible}));
    }else console.log(JSON.stringify(data));
  }finally{await b.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1});
