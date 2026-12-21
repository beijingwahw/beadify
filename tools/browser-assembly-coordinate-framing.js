'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFile,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const snapshot=process.env.BEADIFY_ASM_COORD_OUT;
function pairs(data){
  const hits=[];
  for(const [i,a] of data.entries())for(const b of data.slice(i+1)){
    const dy=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top),dx=Math.min(a.right,b.right)-Math.max(a.left,b.left);
    if(dx>0&&dy>0)hits.push({a:a.label,b:b.label,pixels:Math.round(dx*dy*100)/100,dy:Math.round(dy*100)/100,
      active:a.active||b.active});
  }
  return hits;
}
async function captures(p){
  return p.evaluate(async ()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const world=window.asmCoordinateCapture,frames=world.frames;
    const cv=document.querySelector('#asmCanvas'),surface=document.querySelector('#asmStage').getBoundingClientRect();
    const w=cv.getBoundingClientRect().width,h=cv.getBoundingClientRect().height;
    const a=window.BeadifyApp,b=a.asmBoards[a.asm.board],dpr=window.devicePixelRatio;
    const cell=Math.min((w-42)/b.cols,(h-33)/b.rows),boardW=b.cols*cell,boardH=b.rows*cell;
    let boardHash=null;
    if(cell>=1&&w>0&&h>0){
      const x=30+(w-42-boardW)/2,y=23+(h-33-boardH)/2;
      const g=cv.getContext('2d').getImageData(Math.ceil(x*dpr),Math.ceil(y*dpr),
        Math.floor(boardW*dpr),Math.floor(boardH*dpr)).data;
      const sum=await crypto.subtle.digest('SHA-256',g);
      boardHash=[...new Uint8Array(sum)].map(n=>n.toString(16).padStart(2,'0')).join('');
    }
    return {width:w,height:h,stageWidth:surface.width,stageHeight:surface.height,cell,boardHash,
      labels:frames.at(-1)||[],pdfRow:document.querySelector('#asmRowLabel').textContent};
  });
}
async function run(){
  if(snapshot)await mkdir(snapshot,{recursive:true});
  const br=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const cfg of [
      {w:568,h:320,guide:true},{w:320,h:568,guide:true},{w:320,h:568,guide:false},{w:1366,h:900,guide:true},
      {w:568,h:320,guide:false,forcedColors:'active'}]){
      const c=await br.newContext({viewport:{width:cfg.w,height:cfg.h},acceptDownloads:true,reducedMotion:'reduce',forcedColors:cfg.forcedColors||'none'});
      try{
        await c.addInitScript(()=>{
          const frames=[];window.asmCoordinateCapture={frames};
          const proto=window.CanvasRenderingContext2D.prototype,{fillRect,fillText}=proto;
          proto.fillRect=function(x,y,w,h){
            if(this.canvas.id==='asmCanvas'&&x===0&&y===0){frames.push([]);if(frames.length>12)frames.shift();}
            return fillRect.call(this,x,y,w,h);
          };
          proto.fillText=function(label,x,y,...args){
            if(this.canvas.id==='asmCanvas'&&frames.length){
              const m=this.measureText(label);
              frames.at(-1).push({label:String(label),font:this.font,active:this.fillStyle==='#f5a623',x,y,
                where:this.textAlign==='right'?'row':'column',left:x-m.actualBoundingBoxLeft,right:x+m.actualBoundingBoxRight,
                top:y-m.actualBoundingBoxAscent,bottom:y+m.actualBoundingBoxDescent});
            }
            return fillText.call(this,label,x,y,...args);
          };
        });
        const p=await c.newPage();await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
        const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
        const pdf=createHash('sha256').update(await readFile(await d.path())).digest('hex');
        await p.waitForFunction(()=>document.querySelector('#toast.show')?.textContent==='分板 PDF 已导出');
        await p.locator('#assemblyBtn').click();await p.locator('#asmNext').waitFor();
        const exportToastBehind=await p.locator('#toast').evaluate(el=>el.classList.contains('show'));
        if(cfg.guide)await p.locator('#asmGuideBtn').click();
        await p.locator('#asmNext').focus();
        for(let i=0;i<5;i++)await p.keyboard.press('ArrowRight');
        assert.match(await p.locator('#asmRowLabel').textContent(),/^行 6\//);
        const cpts=await captures(p),overlap=pairs(cpts.labels.filter(x=>x.where==='row'));
        if(cpts.cell>=3)assert.ok(cpts.labels.some(l=>l.active&&l.label==='6'),JSON.stringify(cpts));
        if(cfg.w!==320)assert.ok(cpts.height>0,JSON.stringify(cpts));
        const keys=await p.evaluate(()=>({occupied:window.BeadifyApp.asmBoards[0].occupied,done:window.BeadifyApp.asm.done,pegs:window.BeadifyApp.state.result.length}));
        assert.ok(keys.done.every(m=>m===0));
        if(snapshot)await p.screenshot({path:path.join(snapshot,cfg.w+'x'+cfg.h+'-'+cfg.guide+'-'+(cfg.forcedColors||'default')+'.png'),animations:'disabled'});
        let invalidPhotoRetained=null;
        if(process.env.BEADIFY_ASM_COORD_ERRORS==='1'&&cfg.w===568&&!cfg.guide){
          await p.locator('#asmClose').click();
          await p.locator('#fileInput').setInputFiles({name:'damaged-control.jpg',mimeType:'image/jpeg',buffer:Buffer.from([255,216,255,0,0])});
          await p.waitForFunction(()=>/图片.*(失败|无法)|无法.*(图片|解码)|照片.*(失败|无法)/.test(document.querySelector('#toast.show')?.textContent||''));
          const error=await p.locator('#toast').textContent();
          await p.locator('#assemblyBtn').click();
          invalidPhotoRetained=(await p.locator('#toast').evaluate(t=>t.classList.contains('show')))&&(await p.locator('#toast').textContent())===error;
          assert.equal(invalidPhotoRetained,true);
        }
        console.log(JSON.stringify({...cfg,diagram:keys,pdf,exportToastBehind,invalidPhotoRetained,...cpts,overlap}));
      }finally{await c.close()}
    }
  }finally{await br.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
