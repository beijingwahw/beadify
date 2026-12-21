'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const pw=require('playwright');
const fixtures=require('./dark-peg-photo-fixtures.json');
const root=process.env.BEADIFY_DARK_PEG_PHOTOS;
const engine=process.env.BEADIFY_ENGINE||'chromium';
const zone=process.env.BEADIFY_DARK_PEG_VIEW;
const shot=process.env.BEADIFY_DARK_PEG_OUT;
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const contrast='active';
const hash=data=>createHash('sha256').update(data).digest('hex');
const viewports={portrait:{width:320,height:568},short:{width:568,height:320},desktop:{width:1366,height:900}};
async function getPng(p,subject,source){
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  const raw=await fs.readFile(source);
  assert.equal(hash(raw),subject.sha256,subject.id);
  await p.locator('#fileInput').setInputFiles(source);
  await p.locator('#sourceReady').waitFor();
  await p.locator('#boardPlanChoices [data-budget="4"]').click();
  const mobile=(await p.viewportSize()).width<=780;
  await p.locator(mobile?'#mbGenerate':'#esGenerate').click();
  await p.locator('#resultActions').waitFor({timeout:90000});
}
async function setup(p){
  return p.evaluate(()=>{
    const app=window.BeadifyApp,state=app.state,pal=app.pal(),boards=app.asmBoards;
    const rgb=hex=>hex.length===7?hex.slice(1).match(/../g).map(x=>parseInt(x,16)):hex.slice(1).split('').map(x=>parseInt(x+x,16));
    const l=a=>a.reduce((v,x,i)=>v+[.2126,.7152,.0722][i]*(x<=10?x/3294.6:Math.pow((x+14.025)/269.025,2.4)),0);
    const base=l([10,9,8]);
    const matches=boards.map(b=>{
      const items=[];
      let opaque=0;
      for(let y=0;y<b.rows;y++)for(let x=0;x<b.cols;x++){
        const at=(b.rowStart+y)*state.gridW+b.colStart+x,v=state.result[at];
        if(v<0)continue;
        opaque++;
        if((l(rgb(pal[v].hex))+.05)/(base+.05)>=1.7)continue;
        const around=[[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dy])=>x+dx>=0&&x+dx<b.cols&&y+dy>=0&&y+dy<b.rows
          &&state.result[at+dx+dy*state.gridW]<0);
        if(around.length)items.push({x,y,v,around,code:pal[v].code,hex:pal[v].hex});
      }
      return {i:b.index,items,opaque,cols:b.cols,rows:b.rows,has:items.length};
    });
    return {w:state.gridW,h:state.gridH,boards:matches,counts:[...app.getColorCounts()],result:[...state.result]};
  });
}
async function occupancy(p,coords){
  return p.evaluate(async coords=>{
    for(let i=0;i<4;i++)await new Promise(r=>requestAnimationFrame(r));
    const cv=document.querySelector('#asmCanvas'),stage=document.querySelector('#asmStage');
    const W=stage.clientWidth,H=stage.clientHeight,dpr=window.devicePixelRatio,app=window.BeadifyApp,b=app.asmBoards[app.asm.board];
    const cell=Math.max(1,Math.min((W-42)/b.cols,(H-33)/b.rows)),ox=30+(W-42-cell*b.cols)/2,oy=23+(H-33-cell*b.rows)/2;
    const c=cv.getContext('2d'),{data}=c.getImageData(0,0,cv.width,cv.height);
    const lin=x=>x<=10?x/3294.6:Math.pow((x+14.025)/269.025,2.4);
    const lu=(r,g,b)=>.2126*lin(r)+.7152*lin(g)+.0722*lin(b);
    const read=(x,y)=>Array.from(data.subarray(4*(Math.floor(y)*cv.width+Math.floor(x)),4*(Math.floor(y)*cv.width+Math.floor(x))+3));
    const stats=[];
    for(const item of coords){
      const {x,y,around}=item;
      if(y===app.asm.row)continue;
      const px=(ox+(x+.5)*cell)*dpr,py=(oy+(y+.5)*cell)*dpr,step=cell*dpr;
      const mid=read(px,py);
      const edges=around.map(([dx,dy])=>{
        const hole=read(px+dx*step,py+dy*step);
        const h=lu(...hole),samples=[];
        for(let py0=Math.floor(py-step/2);py0<=Math.ceil(py+step/2);py0++)
          for(let px0=Math.floor(px-step/2);px0<=Math.ceil(px+step/2);px0++){
            const xx=(px0+.5-px)/step,yy=(py0+.5-py)/step,r=Math.hypot(xx,yy);
            if(r>=.29&&r<=.47&&xx*dx+yy*dy>=.12){
              const l=lu(...read(px0,py0));samples.push((Math.max(l,h)+.05)/(Math.min(l,h)+.05));
            }
          }
        samples.sort((a,b)=>a-b);
        return {hole,peak:samples.at(-1)||0,nearPeak:samples[Math.floor(samples.length*.8)]||0,numPixels:samples.length};
      });
      stats.push({x,y,mid,code:item.code,hex:item.hex,edges});
    }
    const digest=async d=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',d)),n=>n.toString(16).padStart(2,'0')).join('');
    const bitmap=await digest(data);
    const top=Math.floor((oy+app.asm.row*cell)*dpr),bottom=Math.ceil((oy+(app.asm.row+1)*cell)*dpr);
    const left=Math.ceil(ox*dpr),right=Math.floor((ox+b.cols*cell)*dpr);
    const core=c.getImageData(left,top,right-left,bottom-top).data;
    return {W,H,dpr,cell,board:b.index+1,actualRow:app.asm.row+1,stats,bitmap,activeRowRgba:await digest(core)};
  },coords);
}
async function pdf(p){
  const [file]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return hash(await fs.readFile(await file.path()));
}
async function study(b,v,row){
  const c=await b.newContext({viewport:viewports[v],deviceScaleFactor:v==='desktop'?1:2,hasTouch:v!=='desktop',
    acceptDownloads:true,reducedMotion:'reduce',forcedColors:process.env.BEADIFY_DARK_FORCED==='1'?contrast:'none'});
  try{
    const page=await c.newPage();
    if(row.id==='demo'){
      await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});await page.locator('#esSample').click();await page.locator('#resultActions').waitFor({timeout:90000});
    }else await getPng(page,row,path.join(root,row.file));
    const printed=await pdf(page);await page.locator('#assemblyBtn').click();await page.locator('#asmNext').waitFor();
    const fixture=await setup(page);
    const target=fixture.boards.slice().sort((a,b)=>b.has-a.has)[0];
    if(target.i!==0){
      await page.locator('#asmMapToggle').click();
      await page.locator('#asmBoardMap [data-board="'+(1+target.i)+'"]').click();
    }
    await page.locator('#asmNext').focus();
    for(let i=0;i<4;i++)await page.keyboard.press('ArrowRight');
    const m=await occupancy(page,target.items);
    const seen=m.stats.flatMap(x=>x.edges).filter(x=>x.numPixels).map(x=>x.nearPeak).sort((a,b)=>a-b);
    const file=m.stats.map(e=>e.edges.some(x=>x.peak>=1.75));
    if(shot)await page.screenshot({path:path.join(shot,[engine,v,row.id].join('-')+'.png'),animations:'disabled'});
    await page.locator('#asmColors button').first().click();
    const focused=await occupancy(page,[]);
    await page.locator('#asmColors button').first().click();
    await page.locator('#asmNext').click();
    const done=await page.evaluate(()=>[...window.BeadifyApp.asm.done]);
    assert.equal(done.filter(Boolean).length,1);
    await page.keyboard.press('Escape');
    assert.equal(await pdf(page),printed);
    return {id:row.id,engine,view:v,
      counts:fixture.counts,pdf:printed,grid:hash(JSON.stringify(fixture.result)),dims:[fixture.w,fixture.h],
      isolatedColorRgba:focused.bitmap,done,targetCount:target.has,activeRowExcluded:target.has-m.stats.length,
      beforeVisibleCues:file.filter(Boolean).length,readings:m,contrast80Median:seen[Math.floor(seen.length*.5)]||0};
  }finally{await c.close();}
}
async function main(){
 assert.ok(root&&new URL(url).hostname==='127.0.0.1');
 if(shot)await fs.mkdir(shot,{recursive:true});
 const b=await pw[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
 try{
  for(const v of zone?[zone]:Object.keys(viewports))
    for(const row of [...fixtures,{id:'demo'}])console.log(JSON.stringify(await study(b,v,row)));
 }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
