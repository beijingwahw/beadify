'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure,signedEdgeWitnessMask}=require('./photo-bench-metrics.js');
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
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
function main(){
  const [dev,holdout,out]=process.argv.slice(2);
  assert.ok(dev&&holdout&&out,'usage: node tools/bench-signed-edge-witness.js EARLY_FIXTURES NEW_FIXTURES OUT');
  const rows=[
    [dev,require('./symmetric-assembly-photos.json').find(i=>i.id==='canyon'),
      require('../docs/benchmarks/contour-preserving-retry-development.json')],
    [holdout,require('./contour-retry-holdout-photos.json').find(i=>i.id==='edison'),
      require('../docs/benchmarks/contour-preserving-retry-holdout.json')]
  ];
  const reports=[];
  for(const [dir,spec,archived] of rows){
    const file=path.join(dir,spec.file);
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),spec.sha256);
    const photo=loadPhoto(spec.id,file),{gridW:w,gridH:h}=largestGridWithinBoards(photo.w,photo.h,1,12,128);
    const src=resampleLinear(photo.rgba,photo.w,photo.h,w,h);
    const old=archived.results.find(r=>r.id===spec.id&&r.boardCap===1&&r.colorCap===24);
    const base=convert({src,gridW:w,gridH:h,pal,phys:true,maxColors:24,mode:'perfect',metric:'hellwig',crown:true,
      adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'}).result;
    const ref=referenceOf(src,w,h),score=g=>({...measure(ref,g,eff,24),...physicalSingles(g,w,h)});
    const original=score(base);assert.deepEqual(original,old.before);
    const witness=signedEdgeWitnessMask(ref,base,eff);
    const redo=optimizeGuarded(base,src,eff.LIN,w,h,witness.mask);
    const r={id:spec.id,w,h,cap:24,original,prior:old.initial,localRadiusTwo:old.analysis.find(a=>a.radius===2),
      witness:{protected:witness.mask.reduce((sum,v)=>sum+v,0),matches:witness.witnesses.length,referenceEdges:witness.referenceEdges}};
    if(redo.grid){
      assert.deepEqual(inventory(redo.grid,w,h),inventory(base,w,h));
      assert.ok(redo.grid.every((v,i)=>(v<0)===(base[i]<0)&&(!witness.mask[i]||v===base[i])));
      r.witness.result=score(redo.grid);assert.ok(r.witness.result.edgeRecall>=original.edgeRecall);
      r.witness.gate=qualifyPhysical(original,r.witness.result);
      r.witness.contour=compareGuardedContours(src,base,redo.grid,eff.LIN,w,h);
      r.witness.proposed=Boolean(verifyGuardedProposal(base,redo.grid,w,h,witness.mask,eff.LIN.length)&&r.witness.contour&&!r.witness.contour.block);
    }else r.witness.reason=redo.reason;
    reports.push(r);
    console.log(spec.id,'locked',r.witness.protected,'of',w*h,'matched',r.witness.matches,'of',witness.referenceEdges,
      'near',r.witness.gate?.delta.near,'far',r.witness.gate?.delta.far,'F1',original.edgeF1,'→',r.witness.result?.edgeF1,
      'isolated',original.physicalSingles,'→',r.witness.result?.physicalSingles,'proposal',r.witness.proposed);
  }
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'signed-edge-witnesses-pilot.json'),JSON.stringify({node:process.version,reports},null,2)+'\n');
}
main();
