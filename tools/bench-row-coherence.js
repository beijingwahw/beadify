'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {inventory,refine,qualifyPhysical,physicalGates}=require('./board-stock-swaps.js');
const {assemblyEffort}=require('./assembly-effort.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const holdout=process.argv[4]==='--holdout';
const cases=holdout?require('./symmetric-assembly-photos.json'):require('./row-coherence-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const symmetric=holdout||process.argv[4]==='--two-axes';
const methods=holdout?['guarded','both-ledger']:
  symmetric?['guarded','horizontal+groups','both-strict','both-ledger']:['guarded','horizontal','horizontal+groups'];
const metrics=['horizontalRuns','verticalRuns','rowColorGroups'];
const round=x=>+x.toFixed(6);
const median=a=>{const b=[...a].sort((x,y)=>x-y),i=b.length>>1;return b.length%2?b[i]:(b[i-1]+b[i])/2};
const gate=Object.freeze({horizontalMinAbsolute:3,horizontalMinFraction:.01,qualified:holdout?12:8,material:0,...(holdout?{minSubjects:5}:null)});
function config(src,w,h,cap){
  return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'};
}
function main(){
  const folder=process.argv[2],out=process.argv[3];
  if(!folder||!out)throw new Error('usage: node tools/bench-row-coherence.js FIXTURE_DIR OUT_DIR [--two-axes|--holdout]');
  const archived=symmetric&&!holdout?require('../docs/benchmarks/row-coherence-holdout.json').results:null;
  const photos=cases.map(row=>{
    const f=path.join(folder,row.file),sha=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    assert.equal(sha,row.sha256,row.id);
    const raw=JSON.parse(execFileSync('python3',['-c','import json,sys; from PIL import Image; print(json.dumps(Image.open(sys.argv[1]).size))',f],{encoding:'utf8'}));
    assert.deepEqual(raw,row.dimensions);
    return {row,...loadPhoto(row.id,f)};
  });
  const warm=new Uint8ClampedArray(16*16*4);
  for(let i=0;i<256;i++)warm.set([i,255-i,(i*3)%256,255],4*i);
  const warmGrid=convert(config(warm,16,16,12)).result;
  for(const method of methods)refine(warmGrid,warm,eff.LIN,16,16,29,method);
  const summary=Object.fromEntries(methods.map(n=>[n,{cases:0,physicalQualified:0,joinedQualified:0,material:0,horizontalWorse:0,verticalWorse:0,groupsWorse:0}]));
  const results=[],frames=[];
  for(const p of photos)for(const boardCap of [1,4])for(const colorCap of [12,24]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
    assert.ok(boards<=boardCap);
    const src=resampleLinear(p.rgba,p.w,p.h,w,h),ref=referenceOf(src,w,h);
    const base=convert(config(src,w,h,colorCap)).result;
    const score=g=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h),...assemblyEffort(g,w,h)});
    const before=score(base),originalStock=inventory(base,w,h),day={photo:p.row.id,w,h,boardCap,colorCap,boards,before,methods:{}};
    const old=archived?.find(r=>r.photo===p.row.id&&r.boardCap===boardCap&&r.colorCap===colorCap);
    if(archived){assert.ok(old);assert.deepEqual(before,old.before)}
    const shot=!['williams','chicago','ranger'].includes(p.row.id)&&boardCap===4&&colorCap===12?
      {photo:p.row.id,w,h,base:[...base],source:[...src],methods:{}}:null;
    for(const method of methods){
      const times=[];let first;
      for(let i=0;i<3;i++){
        const t=performance.now(),next=refine(base,src,eff.LIN,w,h,29,method);
        times.push(round(performance.now()-t));if(first)assert.deepEqual(next,first);
        first=next;
      }
      assert.deepEqual(inventory(first.grid,w,h),originalStock);
      assert.ok(base.every((v,i)=>(v<0)===(first.grid[i]<0)));
      const after=score(first.grid),quality=qualifyPhysical(before,after);
      const deltas=Object.fromEntries(metrics.map(m=>[m,after[m]-before[m]]));
      if(method!=='guarded')assert.ok(deltas.horizontalRuns<=0);
      if(method==='horizontal+groups')assert.ok(deltas.rowColorGroups<=0);
      if(method.startsWith('both-'))assert.ok(deltas.verticalRuns<=0);
      if(old?.methods[method]){
        assert.deepEqual(after,old.methods[method].after);
        assert.equal(first.swaps,old.methods[method].swaps);
      }
      const horizNeed=Math.max(gate.horizontalMinAbsolute,Math.ceil(before.horizontalRuns*gate.horizontalMinFraction));
      const verticalNeed=Math.max(gate.horizontalMinAbsolute,Math.ceil(before.verticalRuns*gate.horizontalMinFraction));
      const horizonQualified=deltas.horizontalRuns<=-horizNeed,verticalQualified=deltas.verticalRuns<=-verticalNeed;
      const joinedQualified=horizonQualified&&quality.qualified&&(!symmetric||verticalQualified);
      const s=summary[method];s.cases++;s.physicalQualified+=quality.qualified;s.joinedQualified+=joinedQualified;s.material+=quality.material;
      s.horizontalWorse+=deltas.horizontalRuns>0;s.verticalWorse+=deltas.verticalRuns>0;s.groupsWorse+=deltas.rowColorGroups>0;
      day.methods[method]={after,quality,deltas,horizNeed,horizonQualified,...symmetric?{verticalNeed,verticalQualified}:null,
        joinedQualified,refinementMs:times,stockExact:true,swaps:first.swaps};
      if(shot)shot.methods[method]=[...first.grid];
      console.log([p.row.id,w+'x'+h,colorCap,method,quality.delta.singles,deltas.horizontalRuns,deltas.verticalRuns,deltas.rowColorGroups,joinedQualified?'pass':'no'].join('\t'));
    }
    results.push(day);if(shot)frames.push(shot);
  }
  for(const method of methods){
    const s=summary[method];
    s.continueLab=s.joinedQualified>=gate.qualified&&s.material===gate.material&&s.horizontalWorse===0&&(method!=='horizontal+groups'||s.groupsWorse===0)&&(!symmetric||s.verticalWorse===0);
    if(holdout){
      s.subjectsPassing=new Set(results.filter(r=>r.methods[method].joinedQualified).map(r=>r.photo)).size;
      s.continueLab=s.continueLab&&s.subjectsPassing>=gate.minSubjects;
    }
    s.medianRefinementMs=round(median(results.map(r=>median(r.methods[method].refinementMs))));
    s.medianHorizontalRunsPct=round(median(results.map(r=>100*r.methods[method].deltas.horizontalRuns/r.before.horizontalRuns)));
    if(symmetric){
      s.medianVerticalRunsPct=round(median(results.map(r=>100*r.methods[method].deltas.verticalRuns/r.before.verticalRuns)));
      s.medianIsolatedPct=round(median(results.map(r=>100*r.methods[method].quality.delta.singles/Math.max(1,r.before.physicalSingles))));
    }
    s.medianRowColorGroupsPct=round(median(results.map(r=>100*r.methods[method].deltas.rowColorGroups/r.before.rowColorGroups)));
  }
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,holdout?'symmetric-assembly-holdout.json':symmetric?'symmetric-assembly-development.json':'row-coherence-holdout.json'),JSON.stringify({node:process.version,gates:{...physicalGates,...gate},fixtures:cases.map(p=>({id:p.id,sha256:p.sha256})),summary,results},null,2)+'\n');
  fs.writeFileSync(path.join(out,'scratch-grids.json'),JSON.stringify({palette:pal.RGB,frames})+'\n');
  console.log(JSON.stringify(summary,null,2));
}
main();
