'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {inventory,refine,qualifyPhysical}=require('./board-stock-swaps.js');
const {assemblyEffort}=require('./assembly-effort.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const cases=require('./singleton-holdout-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const methods=['guarded','craft-first'];
function config(src,w,h,cap){
  return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'};
}
function main(){
  const folder=process.argv[2],out=process.argv[3];
  if(!folder||!out)throw new Error('usage: node tools/bench-assembly-effort.js FIXTURE_DIR OUT_DIR');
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
  const original=require('../docs/benchmarks/physical-singleton-holdout.json').results;
  const names=['horizontalRuns','verticalRuns','rowColorGroups'];
  const stats=Object.fromEntries(methods.map(method=>[method,Object.fromEntries(names.map(name=>[name,{lower:0,same:0,higher:0,changePct:[]}]))]));
  const results=[];
  for(const p of photos)for(const boardCap of [1,4])for(const colorCap of [12,24]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
    assert.ok(boards<=boardCap);
    const src=resampleLinear(p.rgba,p.w,p.h,w,h),ref=referenceOf(src,w,h);
    const base=convert(config(src,w,h,colorCap)).result;
    const score=(g)=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h)});
    const archived=original.find(r=>r.photo===p.row.id&&r.boardCap===boardCap&&r.colorCap===colorCap);
    assert.ok(archived);assert.deepEqual(score(base),archived.before);
    const before=assemblyEffort(base,w,h),test={photo:p.row.id,w,h,boardCap,colorCap,boards,before,methods:{}};
    for(const method of methods){
      const next=refine(base,src,eff.LIN,w,h,29,method);
      assert.deepEqual(inventory(base,w,h),inventory(next.grid,w,h));
      assert.ok(base.every((v,i)=>(v<0)===(next.grid[i]<0)));
      const quality=score(next.grid);assert.deepEqual(quality,archived.methods[method].after);
      const check=qualifyPhysical(archived.before,quality);
      assert.deepEqual(check,archived.methods[method].check);
      const effort=assemblyEffort(next.grid,w,h);
      const deltas=Object.fromEntries(names.map(name=>{
        const diff=effort[name]-before[name],s=stats[method][name];
        s[diff<0?'lower':diff>0?'higher':'same']++;
        s.changePct.push(100*diff/before[name]);
        return [name,diff];
      }));
      test.methods[method]={after:effort,deltas,singletons:check.delta.singles};
    }
    results.push(test);
    console.log(test.photo+' '+w+'x'+h+' / '+colorCap+' colors '+JSON.stringify(test.methods));
  }
  const median=a=>{const b=[...a].sort((m,n)=>m-n),i=b.length>>1;return b.length%2?b[i]:(b[i-1]+b[i])/2};
  const summary=Object.fromEntries(methods.map(m=>[m,Object.fromEntries(names.map(n=>{
    const {lower,same,higher,changePct}=stats[m][n];
    return [n,{lower,same,higher,medianChangePct:+median(changePct).toFixed(4),maxIncreasePct:+Math.max(...changePct).toFixed(4)}];
  }))]));
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'assembly-effort-holdout.json'),JSON.stringify({node:process.version,fixtureHashes:cases.map(p=>({id:p.id,sha256:p.sha256})),summary,results},null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));
}
main();
