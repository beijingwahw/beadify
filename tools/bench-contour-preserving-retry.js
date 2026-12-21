'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readFileSync}=fs;
const fresh=process.argv[4]==='--holdout';
const cases=fresh?require('./contour-retry-holdout-photos.json'):require('./symmetric-assembly-photos.json');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {inventory,qualifyPhysical}=require('./board-stock-swaps.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {verifyGuardedProposal}=require('../public/js/guarded-beads-proof.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const {resampleLinear}=require('../public/js/resample.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const archived=fresh?null:require('../docs/benchmarks/symmetric-assembly-holdout.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
function protect(reference,w,h,radius,limit=29){
  const mask=new Uint8Array(w*h),edge=reference.edge.g;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(edge[y*w+x]>=reference.threshold){
    const bx=Math.floor(x/limit)*limit,by=Math.floor(y/limit)*limit;
    for(let i=Math.max(x-radius,bx);i<=Math.min(x+radius,bx+limit-1,w-1);i++)
      for(let j=Math.max(y-radius,by);j<=Math.min(y+radius,by+limit-1,h-1);j++)mask[j*w+i]=1;
  }
  return mask;
}
function main(){
  const d=process.argv[2],out=process.argv[3];assert.ok(d&&out,'usage: node tools/bench-contour-preserving-retry.js FIXTURES OUT');
  const results=[];
  for(const row of cases){
    const f=path.join(d,row.file),photo=loadPhoto(row.id,f);
    assert.equal(createHash('sha256').update(readFileSync(f)).digest('hex'),row.sha256);
    for(const boardCap of [1,4])for(const colorCap of (fresh?[8,12,24]:[12,24])){
      const {gridW:w,gridH:h}=largestGridWithinBoards(photo.w,photo.h,boardCap,12,128);
      const src=resampleLinear(photo.rgba,photo.w,photo.h,w,h);
      const base=convert({src,gridW:w,gridH:h,pal,phys:true,maxColors:colorCap,mode:'perfect',metric:'hellwig',
        crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'}).result;
      const ref=referenceOf(src,w,h),locked=new Uint8Array(w*h);
      const score=g=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h)});
      const baseline=score(base),old=archived?.results.find(r=>r.photo===row.id&&r.boardCap===boardCap&&r.colorCap===colorCap);
      if(archived)for(const k of ['edgeF1','nearDE','farDE','physicalSingles'])assert.equal(baseline[k],old.before[k],row.id+' source unchanged: '+k);
      const prev=optimizeGuarded(base,src,eff.LIN,w,h,locked),r={id:row.id,w,h,boardCap,colorCap,before:baseline,analysis:[]};
      if(prev.grid&&verifyGuardedProposal(base,prev.grid,w,h,locked,eff.LIN.length)){
        const first=score(prev.grid),check=compareGuardedContours(src,base,prev.grid,eff.LIN,w,h);
        if(archived)assert.equal(first.edgeF1,old.methods.guarded.after.edgeF1,row.id+' original optional chart unchanged');
        r.initial={first,check};
        if(check?.block)for(const radius of (fresh?[2]:[1,2])){
          const lock=protect(ref,w,h,radius),next=optimizeGuarded(base,src,eff.LIN,w,h,lock);
          const entry={radius,locked:lock.reduce((sum,x)=>sum+x,0)};
          if(next.grid){
            assert.deepEqual(inventory(next.grid,w,h),inventory(base,w,h));
            assert.ok(next.grid.every((v,i)=>(v<0)===(base[i]<0)&&(!lock[i]||v===base[i])));
            entry.after=score(next.grid);entry.gate=qualifyPhysical(baseline,entry.after);
            entry.contour=compareGuardedContours(src,base,next.grid,eff.LIN,w,h);
            entry.physicalProof=Boolean(verifyGuardedProposal(base,next.grid,w,h,lock,eff.LIN.length));
            entry.clears=!!(entry.physicalProof&&entry.gate.qualified&&entry.contour&&!entry.contour.block);
          }else entry.reason=next.reason;
          r.analysis.push(entry);
        }
      }
      results.push(r);
      console.log(r.id,boardCap,colorCap,r.initial?.check?.block??'not proposed',JSON.stringify(r.analysis));
    }
  }
  fs.mkdirSync(out,{recursive:true});
  const eligible=results.filter(r=>r.analysis.length),rescued=eligible.filter(r=>r.analysis.some(a=>a.clears));
  const summary={settings:results.length,eligible:eligible.length,rescued:rescued.length,
    eligibleSubjects:new Set(eligible.map(r=>r.id)).size,rescuedSubjects:new Set(rescued.map(r=>r.id)).size};
  summary.advance=summary.eligibleSubjects>=2&&summary.rescuedSubjects>=2&&2*summary.rescued>=summary.eligible;
  fs.writeFileSync(path.join(out,'contour-preserving-retry-'+(fresh?'holdout':'development')+'.json'),
    JSON.stringify({node:process.version,summary,results},null,2)+'\n');
  console.log(JSON.stringify(summary));
}
main();
