/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto'),pw=require('playwright');
const catalog=require('./ready-photo-fixtures.json'),env=process.env;
const engine=env.BEADIFY_READY_ENGINE||'chromium',out=env.BEADIFY_READY_OUT;
const endpoints=[env.BEADIFY_BASE_URL,env.BEADIFY_URL];
assert.ok(endpoints.every(a=>a&&new URL(a).hostname==='127.0.0.1'),'use only a disposable local comparison');
const [width,height]=(env.BEADIFY_READY_VIEWPORT||'320x568').split('x').map(Number);
assert.ok(width&&height);
const mobile=width<=780,short=height<500,forced=env.BEADIFY_READY_CONTRAST==='1',photo=(p,id)=>p.locator('#'+id),sha=v=>createHash('sha256').update(v).digest('hex');
async function semantics(p){
 return p.evaluate(async ()=>{
  const a=window.BeadifyApp,s=a.state.src,img=a.el.sourceReadyImage;
  const d=async bytes=>Array.from(new Uint8Array(await window.crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  const c=document.createElement('canvas');
  c.width=img.naturalWidth;c.height=img.naturalHeight;
  const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
  return {w:s.width,h:s.height,source:await d(s.getContext('2d').getImageData(0,0,s.width,s.height).data),
   preview:await d(ctx.getImageData(0,0,c.width,c.height).data)};
 });
}
async function geometry(p){
 return p.evaluate(({mobile})=>{
  const canvas=document.getElementById('emptyState').getBoundingClientRect();
  const img=document.getElementById('sourceReadyImage'),r=img.getBoundingClientRect(),box=window.getComputedStyle(img);
  const n=(key)=>Number.parseFloat(box[key])||0;
  const iw=r.width-n('borderLeftWidth')-n('borderRightWidth')-n('paddingLeft')-n('paddingRight');
  const ih=r.height-n('borderTopWidth')-n('borderBottomWidth')-n('paddingTop')-n('paddingBottom');
  const f=Math.min(iw/img.naturalWidth,ih/img.naturalHeight);
  const point=(node,main=false)=>{
   const q=node.getBoundingClientRect(),top=main?0:Math.max(0,canvas.top),bottom=main?window.innerHeight:Math.min(window.innerHeight,canvas.bottom);
   const hit=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);
   return {x:q.x,y:q.y,w:q.width,h:q.height,entire:q.top>=top-.01&&q.bottom<=bottom+.01,hit:node.contains(hit)};
  };
  const by=id=>document.getElementById(id);
  return {photo:[r.x,r.y,r.width,r.height],paint:[f*img.naturalWidth,f*img.naturalHeight],fit:box.objectFit,
   tagged:by('sourceReady').classList.contains('photo-panoramic'),focus:document.activeElement?.id||'',
   crop:point(by('esCrop')),replace:point(by('esReplace')),
   budgets:[...by('boardPlanChoices').children].map(q=>point(q)),
   main:point(by(mobile?'mbGenerate':'esGenerate'),mobile),scroll:by('emptyState').scrollTop};
 },{mobile});
}
async function exercise(b,endpoint,fileLabel,file,side){
 const c=await b.newContext({viewport:{width,height},isMobile:mobile&&engine!=='firefox',hasTouch:mobile,
  acceptDownloads:true,reducedMotion:'reduce',forcedColors:forced?'active':'none',serviceWorkers:'block'});
 try{
  const p=await c.newPage(),bad=[],errors=[];
  p.on('request',r=>{if(!r.url().startsWith(new URL(endpoint).origin+'/')&&!/^(?:blob:|data:)/.test(r.url()))bad.push(r.url())});
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(endpoint,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.BeadifyApp?.el?.fileInput);
  await photo(p,'fileInput').focus();await photo(p,'fileInput').setInputFiles(file);
  await photo(p,'sourceReady').waitFor();
  await p.waitForFunction(()=>{const t=document.getElementById('sourceReadyImage');return t.complete&&t.naturalWidth>0});
  const g=await geometry(p);
  assert.equal(g.focus,'sourceReadyTitle','the ready state still gives useful initial keyboard focus');
  assert.equal(g.fit,'contain');assert.ok(g.paint[0]>0&&g.paint[1]>0);
  if(out)await p.screenshot({path:path.join(out,engine+'-'+width+'x'+height+'-'+fileLabel+'-'+side+(forced?'-contrast':'')+'.png')});
  const result={geometry:g};
  if(env.BEADIFY_READY_FUNCTIONAL!=='0'){
   result.source=await semantics(p);
   await photo(p,'esCrop').click();
   await photo(p,'cropOverlay').waitFor();
   await p.keyboard.press('Escape');
   await photo(p,'cropOverlay').waitFor({state:'hidden'});
   assert.equal(await p.evaluate(()=>document.activeElement.id),'esCrop','cancel crop still returns to its actual trigger');
   const afterCrop=await semantics(p);assert.deepEqual(afterCrop,result.source);
   if(env.BEADIFY_READY_COMMIT_CROP==='1'&&catalog[fileLabel].panoramic){
    await photo(p,'esCrop').click();await photo(p,'cropOverlay').waitFor();
    await photo(p,'cropSquare').check();await photo(p,'cropApply').click();
    await photo(p,'cropOverlay').waitFor({state:'hidden'});
    await p.waitForFunction(()=>{const a=window.BeadifyApp,s=a.state.src,i=a.el.sourceReadyImage;
     return s.width===s.height&&i.complete&&i.naturalWidth>0&&i.naturalWidth===i.naturalHeight});
    const rect=await geometry(p);assert.equal(rect.tagged,false,'a real square recrop restores ordinary first-ready layout');
    assert.ok(rect.main.hit&&rect.crop.hit&&rect.budgets.every(x=>x.hit),'ordinary actions remain reachable after the aspect changes');
    result.recrop=await semantics(p);
    if(out)await p.screenshot({path:path.join(out,engine+'-'+width+'x'+height+'-'+fileLabel+'-'+side+'-recrop.png')});
   }
   if(short)await p.evaluate(()=>{document.getElementById('emptyState').scrollTop=0});
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   await photo(p,mobile?'mbGenerate':'esGenerate').click();
   await photo(p,'resultActions').waitFor({timeout:65000});
   const [dl]=await Promise.all([p.waitForEvent('download'),photo(p,'boardsPdfBtn').click()]);
   result.paper=sha(await fs.readFile(await dl.path()));
   result.chart=await p.evaluate(()=>{const s=window.BeadifyApp.state;return [s.gridW,s.gridH,...s.result]});
  }
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);return result;
 }finally{await c.close()}
}
const area=x=>x.reduce((a,b)=>a*b,1);
(async()=>{
 if(out)await fs.mkdir(out,{recursive:true});
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:env.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  for(const id of (env.BEADIFY_READY_CASES||'mastcam curiosity earth upright').split(/ +/)){
   const f=catalog[id];assert.ok(f,id);
   const folder=id==='earth'?path.join(__dirname,'../public/assets'):id==='upright'?env.BEADIFY_FROZEN_PHOTOS:env.BEADIFY_PANORAMAS;
   const buffer=await fs.readFile(path.join(folder,f.file));assert.equal(sha(buffer),f.sha256);
   const file={name:f.file,mimeType:f.mime,buffer};
   const [prior,newer]=[await exercise(b,endpoints[0],id,file,'prior'),await exercise(b,endpoints[1],id,file,'candidate')];
   const {geometry:prev,...oldProof}=prior,{geometry:next,...newProof}=newer;
   assert.deepEqual(newProof,oldProof,'real working/photo/board/PDF is unchanged per browser');
   assert.equal(next.tagged,f.panoramic);
   const ratio=area(next.paint)/area(prev.paint);
   if(f.panoramic&&!short){
    assert.ok(ratio>=2,'the new composition should visibly recover image area');
    for(const target of [next.main,next.crop,next.replace,...next.budgets]){
     assert.ok(target.entire&&target.hit,'the whole principal photo action must remain in view: '+JSON.stringify(target));
    }
   }else{
    const old={...prev,tagged:next.tagged};assert.deepEqual(next,old,'non-panorama and short viewports should not reflow');
   }
   console.log(JSON.stringify({id,engine,width,height,forced,before:prev.paint,after:next.paint,ratio,layout:next,proofExact:true,paper:newProof.paper||null,
    chart:newProof.chart?sha(Buffer.from(Int32Array.from(newProof.chart).buffer)):null}));
  }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
