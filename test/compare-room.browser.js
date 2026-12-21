/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',shots=e.BEADIFY_ART_ROOM_SHOTS;
const sha=v=>createHash('sha256').update(v).digest('hex');
const id=(p,k)=>p.locator('#'+k);
async function paper(p,k){
 const waits=p.waitForEvent('download',{timeout:45000});waits.catch(()=>{});
 await id(p,k).focus();await p.keyboard.press('Enter');
 const z=await waits,b=await fs.readFile(await z.path());
 assert.equal(b.subarray(0,4).toString(),'%PDF');
 return {pdf:sha(b),name:z.suggestedFilename()};
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 const photo=await fs.readFile(path.join(__dirname,'../public/assets/sample-earth.jpg'));
 assert.equal(sha(photo),'5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const geometries=e.BEADIFY_ART_ROOM_SHORT==='1'?[[320,225]]:e.BEADIFY_ART_ROOM_NARROW==='1'?[[320,568]]:[[320,568],[1366,900],[320,225]];
  for(const [width,height] of geometries){
   const short=height===225,forced=e.BEADIFY_ART_ROOM_FORCED==='1';
   const c=await b.newContext({viewport:{width,height},isMobile:width===320&&engine!=='firefox',hasTouch:width===320,reducedMotion:'reduce',
    forcedColors:forced?'active':'none',serviceWorkers:'block',acceptDownloads:true});
   try{
    const p=await c.newPage(),errors=[],outside=[];
    p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))outside.push(r.url());});
    await p.goto(url);
    await id(p,'fileInput').setInputFiles({name:'NASA Blue Marble.jpg',mimeType:'image/jpeg',buffer:photo});
    await id(p,'sourceReady').waitFor();
    await p.locator('#boardPlanChoices button[data-budget="1"]').click();
    await id(p,width===320?'mbGenerate':'esGenerate').focus();await p.keyboard.press('Enter');
    await id(p,'resultActions').waitFor();
    const control=await paper(p,'boardsPdfBtn');
    await id(p,'sourceCompareBtn').focus();await p.keyboard.press('Enter');
    await id(p,'sourceCompareOverlay').waitFor();
    const r=await p.evaluate(()=>{
     const node=k=>document.getElementById(k),rect=k=>node(k).getBoundingClientRect();
     const body=document.querySelector('.source-compare-modal>.modal-body').getBoundingClientRect(),action=rect('sourceCompareCraft');
     const measure=k=>{
      const d=rect(k),s=window.getComputedStyle(node(k)),n=node(k);
      const box=Math.min(d.width,d.height*n.width/n.height),size=box*n.height/n.width,
       top=d.y+(d.height-size)/2,bottom=top+size;
      const label=n.closest('figure').querySelector('figcaption').getBoundingClientRect();
      return {width:box,height:size,contained:s.objectFit==='contain',
       labelVisible:label.top>=body.top-.5&&label.bottom<=body.bottom+.5,
       visible:Math.max(0,Math.min(body.bottom,bottom)-Math.max(body.top,top))};
     };
     const controls=['sourceCompareClose','sourceCompareCrop','sourceCompareDownload'].map(k=>{
      const n=node(k),r=rect(k);
      return {w:r.width,h:r.height,end:r.bottom,clear:n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
     });
     return {gap:body.bottom-action.bottom,controls,
      focus:document.activeElement.id,photo:measure('sourceCompareImage'),chart:measure('sourceComparePattern'),
      board:[window.BeadifyApp.state.gridW,window.BeadifyApp.state.gridH],layoutOverflow:document.documentElement.scrollWidth-window.innerWidth};
    });
    assert.equal(r.focus,'sourceCompareClose');assert.deepEqual(r.board,[29,29]);assert.equal(r.layoutOverflow,0);
    assert.ok(r.controls.every(t=>t.w>=44&&t.h>=44&&t.end<=height&&t.clear));
    assert.deepEqual(r.photo,r.chart);assert.ok(r.photo.contained&&r.photo.labelVisible);
    if(short)assert.ok(r.photo.height>=72&&r.photo.visible>=r.photo.height-.6,
     'both complete paintings, not cropped upper fragments, fit above the short footer');
    else{
     assert.ok(r.gap>=0,'whole optional control sits in the comparison pane');
     assert.equal(r.photo.visible,r.photo.height,'from first paint the photo here is not clipped');
    }
    if(shots)await p.screenshot({path:path.join(shots,engine+'-'+width+'x'+height+(forced?'-forced':'')+'.png'),animations:'disabled'});
    assert.deepEqual(await paper(p,'sourceCompareDownload'),control);
    await p.keyboard.press('Escape');await id(p,'sourceCompareOverlay').waitFor({state:'hidden'});
    assert.equal(await p.evaluate(()=>document.activeElement.id),'sourceCompareBtn');
    await id(p,'paperOptionsBtn').focus();await p.keyboard.press('Enter');await id(p,'paperScale').check();
    await id(p,'paperMono').check();await id(p,'paperSingle').check();
    const final=await paper(p,'paperDownload');
    assert.match(final.name,/-mono-5mm-single-page\.pdf$/);
    if(engine==='chromium')assert.equal(final.pdf,'e27c953a1b232b2028368151744475279231ce82c19803ecde787ece27027127');
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    console.log(JSON.stringify({engine,width,height,forced,exactUnchangedOrdinaryPDF:control.pdf,compactPDF:final.pdf,...r}));
   }finally{await c.close();}
  }
 }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
