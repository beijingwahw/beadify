'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {inventory,refine,gates,qualify}=require('./board-stock-swaps.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const cases=require('./contrast-study-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const round=x=>+x.toFixed(6);
function config(src,w,h,cap){
  return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'board-stock-study:mard-96'};
}
function main(){
  const folder=process.argv[2],out=process.argv[3];
  if(!folder||!out)throw new Error('usage: node tools/bench-board-stock-swaps.js FIXTURE_DIR OUT_DIR');
  const photos=cases.map(row=>{
    const f=path.join(folder,row.file),sha=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    assert.equal(sha,row.sha256,row.id);
    return {row,...loadPhoto(row.id,f)};
  });
  const warm=new Uint8ClampedArray(16*16*4);
  for(let i=0;i<256;i++)warm.set([i,255-i,(i*3)%256,255],4*i);
  const warmGrid=convert(config(warm,16,16,12)).result;
  refine(warmGrid,warm,eff.LIN,16,16);
  const summary={cases:0,qualified:0,material:0,holdoutEligible:false},results=[],visual=[];
  for(const p of photos)for(const boardCap of [1,4])for(const colorCap of [12,24]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
    assert.ok(boards<=boardCap);
    const src=resampleLinear(p.rgba,p.w,p.h,w,h),ref=referenceOf(src,w,h);
    const base=convert(config(src,w,h,colorCap)).result,paid=[];
    let second;
    for(let i=0;i<3;i++){
      const t=performance.now(),next=refine(base,src,eff.LIN,w,h);paid.push(round(performance.now()-t));
      if(second)assert.deepEqual(next,second,'repeat solved grids are exact');
      second=next;
    }
    assert.ok(base.every((v,i)=>(v<0)===(second.grid[i]<0)));
    assert.deepEqual(inventory(base,w,h),inventory(second.grid,w,h));
    const score=(g)=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h)});
    const before=score(base),after=score(second.grid),check=qualify(before,after);
    summary.cases++;summary.qualified+=check.qualified;summary.material+=check.material;
    const objective={before:round(second.energyBefore),after:round(second.energyAfter),swaps:second.swaps};
    results.push({photo:p.row.id,w,h,boardCap,colorCap,boards,objective,solveMs:paid,inventoryExact:true,before,after,check});
    if(boardCap===1&&colorCap===12)visual.push({id:p.row.id,w,h,base:Array.from(base),candidate:Array.from(second.grid)});
    console.log(p.row.id+' '+w+'x'+h+' / '+colorCap+' colors '+objective.swaps+' swaps '+JSON.stringify(check));
  }
  summary.holdoutEligible=summary.qualified>=gates.holdoutMinimum&&summary.material===0;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'board-stock-results.json'),JSON.stringify({node:process.version,gates,fixtureHashes:cases.map(p=>({id:p.id,sha256:p.sha256})),summary,results},null,2)+'\n');
  fs.writeFileSync(path.join(out,'board-stock-grids.json'),JSON.stringify(visual)+'\n');
  console.table(summary);
}
main();
