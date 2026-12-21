'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {inventory,refine,physicalGates,qualifyPhysical}=require('./board-stock-swaps.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const cases=require('./singleton-holdout-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const round=x=>+x.toFixed(6);
const methods=['guarded','craft-first'];
function config(src,w,h,cap){
  return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'};
}
function main(){
  const folder=process.argv[2],out=process.argv[3];
  if(!folder||!out)throw new Error('usage: node tools/bench-physical-singleton-holdout.js FIXTURE_DIR OUT_DIR');
  const photos=cases.map(row=>{
    const f=path.join(folder,row.file),sha=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    assert.equal(sha,row.sha256,row.id);
    const rawDimensions=JSON.parse(execFileSync('python3',['-c','import json,sys; from PIL import Image; print(json.dumps(Image.open(sys.argv[1]).size))',f],{encoding:'utf8'}));
    assert.deepEqual(rawDimensions,row.dimensions);
    const p=loadPhoto(row.id,f);
    return {row,...p};
  });
  const warm=new Uint8ClampedArray(16*16*4);
  for(let i=0;i<256;i++)warm.set([i,255-i,(i*3)%256,255],4*i);
  const warmGrid=convert(config(warm,16,16,12)).result;
  for(const method of methods)refine(warmGrid,warm,eff.LIN,16,16,29,method);
  const summary=Object.fromEntries(methods.map(n=>[n,{cases:0,qualified:0,material:0,continueLab:false}])),results=[];
  for(const p of photos)for(const boardCap of [1,4])for(const colorCap of [12,24]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
    assert.ok(boards<=boardCap);
    const src=resampleLinear(p.rgba,p.w,p.h,w,h),ref=referenceOf(src,w,h);
    const base=convert(config(src,w,h,colorCap)).result;
    const score=(g)=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h)});
    const before=score(base),day={photo:p.row.id,w,h,boardCap,colorCap,boards,before,methods:{}};
    for(const method of methods){
      const paid=[];
      let first;
      for(let i=0;i<3;i++){
        const t=performance.now(),next=refine(base,src,eff.LIN,w,h,29,method);paid.push(round(performance.now()-t));
        if(first)assert.deepEqual(next,first,'protected repeat solved grids are exact');
        first=next;
      }
      assert.ok(base.every((v,i)=>(v<0)===(first.grid[i]<0)));
      assert.deepEqual(inventory(base,w,h),inventory(first.grid,w,h));
      const after=score(first.grid),check=qualifyPhysical(before,after);
      const s=summary[method];s.cases++;s.qualified+=check.qualified;s.material+=check.material;
      const objective={before:round(first.energyBefore),after:round(first.energyAfter),swaps:first.swaps};
      day.methods[method]={objective,solveMs:paid,inventoryExact:true,after,check};
      console.log(p.row.id+' '+w+'x'+h+' / '+colorCap+' / '+method+' '+objective.swaps+' swaps '+JSON.stringify(check));
    }
    results.push(day);
  }
  for(const s of Object.values(summary))s.continueLab=s.qualified>=physicalGates.minCases&&s.material===0;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'physical-singleton-holdout.json'),JSON.stringify({node:process.version,gates:physicalGates,fixtureHashes:cases.map(p=>({id:p.id,sha256:p.sha256})),summary,results},null,2)+'\n');
  console.table(summary);
}
main();
