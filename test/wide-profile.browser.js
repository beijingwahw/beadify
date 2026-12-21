'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {byId}=require('../public/js/brands.js');
const {params,effectiveCtx}=require('../public/js/physical.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {resampleLinear}=require('../public/js/resample.js');
const {process:convert}=require('../public/js/pipeline.js');
const {reference,lateSrgb,effectiveXyz,patternScore,direct,earlySrgbError}=require('../tools/wide-profile-metrics.js');
const {physicalSingles}=require('../tools/pair-contrast.js');
const fixtures=require('../tools/wide-profile-fixtures.json');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const dir=process.env.BEADIFY_WIDE_FIXTURES;
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),xyz=effectiveXyz(effectiveCtx(pal,params({})).LIN);
const cap=24,round=v=>+v.toFixed(6);
function convertOnTarget(src,gridW,gridH){
  return convert({src,gridW,gridH,pal,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,phys:true,dither:'fs',clean:false,lutKey:'wide-profile-study:mard-96'}).result;
}

async function capture(page,entry){
  const jpg=await fs.readFile(path.join(dir,entry.file));
  assert.equal(createHash('sha256').update(jpg).digest('hex'),entry.sha256,'fixture hash must match');
  await page.locator('#fileInput').setInputFiles({name:entry.file,mimeType:'image/jpeg',buffer:jpg});
  await page.waitForFunction(n=>document.querySelector('#sourceReadyName').textContent===n,entry.file);
  return page.evaluate(async b64=>{
    const file=new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],{type:'image/jpeg'}),url=URL.createObjectURL(file);
    const img=new Image();
    try{
      img.src=url;await img.decode();
      const source=window.BeadifyApp.state.src,w=source.width,h=source.height;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d',{colorSpace:'display-p3',willReadFrequently:true});
      if(ctx.getContextAttributes().colorSpace!=='display-p3')throw new Error('expected Display P3 context');
      ctx.drawImage(img,0,0,w,h);
      const early=source.getContext('2d').getImageData(0,0,w,h);
      const wide=ctx.getImageData(0,0,w,h,{colorSpace:'display-p3'});
      if(early.colorSpace!=='srgb'||wide.colorSpace!=='display-p3')throw new Error('readback color spaces differ');
      function encode(p){
        const str=[];
        for(let i=0;i<p.data.length;i+=8192)str.push(String.fromCharCode(...p.data.subarray(i,i+8192)));
        return btoa(str.join(''));
      }
      return {w,h,srgb:encode(early),wide:encode(wide)};
    }finally{URL.revokeObjectURL(url)}
  },jpg.toString('base64'));
}

async function run(){
  assert.ok(dir,'set BEADIFY_WIDE_FIXTURES to the pinned files');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await c.newPage();await page.goto(url);
    const rows=[];
    for(const entry of fixtures){
      const input=await capture(page,entry);
      const a=Buffer.from(input.srgb,'base64'),b=Buffer.from(input.wide,'base64');
      for(const boards of [1,4]){
        const {gridW:w,gridH:h,boards:n}=largestGridWithinBoards(input.w,input.h,boards,12,128);
        assert.ok(n<=boards);
        const sr=resampleLinear(a,input.w,input.h,w,h),wide=resampleLinear(b,input.w,input.h,w,h);
        const ref=reference(wide,w,h),late=lateSrgb(wide),base=convertOnTarget(sr,w,h);
        const samples={early:base,late:convertOnTarget(late.rgba,w,h),direct:direct(ref,base,xyz)},out={};
        for(const [name,grid] of Object.entries(samples)){
          const score=patternScore(ref,grid,xyz);
          assert.ok(score.colors<=cap,'must use the fixed material cap');
          out[name]={near:round(score.near),far:round(score.far),colors:score.colors,...physicalSingles(grid,w,h)};
        }
        const raw={file:entry.file,classification:entry.classification,boardCap:boards,boards:n,w,h,lateClippedCells:late.outside,
          preGrid:{early:round(earlySrgbError(ref,sr)),late:round(earlySrgbError(ref,late.rgba))},out};
        raw.gate=Object.fromEntries(['late','direct'].map(k=>{
          const a=out.early,b=out[k],delta={near:b.near-a.near,far:b.far-a.far,singles:b.physicalSingleShare-a.physicalSingleShare};
          return [k,{delta,qualified:delta.near<=-.1&&delta.far<=-.05&&delta.singles<=.005,material:delta.far>.3||delta.singles>.02}];
        }));
        rows.push(raw);
        console.log(entry.file+' '+w+'x'+h+'/'+n+' boards, early→late pre-grid '+raw.preGrid.early+'→'+raw.preGrid.late+', '+JSON.stringify(raw.gate));
      }
    }
    const selected=rows.filter(r=>r.classification==='wide');
    const summary=Object.fromEntries(['late','direct'].map(k=>{
      const qualified=selected.filter(r=>r.gate[k].qualified).length,material=selected.filter(r=>r.gate[k].material).length;
      return [k,{qualified,material,cases:selected.length,defaultEligible:qualified>=4&&material===0}];
    }));
    if(process.env.BEADIFY_WIDE_REPORT)await fs.writeFile(process.env.BEADIFY_WIDE_REPORT,JSON.stringify({browser:browser.version(),fixtures,summary,rows},null,2)+'\n');
    console.table(summary);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
