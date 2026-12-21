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
const cases=require('./signed-witness-holdout-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
function run(){
  const [folder,out]=process.argv.slice(2);
  assert.ok(folder&&out,'usage: node tools/bench-witness-holdout.js FIXTURES OUT');
  const rows=[];
  for(const scene of cases){
    const filename=path.join(folder,scene.file);
    assert.equal(createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),scene.sha256);
    const {w:pw,h:ph,rgba}=loadPhoto(scene.id,filename);
    for(const limit of [18,23,29]){
      // This "limit"-sized square is just a sizing envelope. Production
      // pegboard seams stay at 29 and every chart occupies one board.
      const dims=largestGridWithinBoards(pw,ph,1,12,limit,limit);
      if(!dims){for(const cap of [8,16,24])rows.push({id:scene.id,limit,cap,status:'unsupported-geometry'});continue}
      const {gridW:w,gridH:h}=dims,src=resampleLinear(rgba,pw,ph,w,h),ref=referenceOf(src,w,h);
      for(const cap of [8,16,24]){
        const base=convert({src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,
          adaptive:true,dither:'fs',clean:false,lutKey:'physical-holdout:mard-96'}).result;
        const score=g=>({...measure(ref,g,eff,cap),...physicalSingles(g,w,h)});
        const locked=new Uint8Array(w*h),r={id:scene.id,limit,cap,w,h,before:score(base),status:'no-valid-initial-proposal'};
        const first=optimizeGuarded(base,src,eff.LIN,w,h,locked);
        if(first.grid&&verifyGuardedProposal(base,first.grid,w,h,locked,eff.LIN.length)){
          const contour=compareGuardedContours(src,base,first.grid,eff.LIN,w,h);
          r.old={after:score(first.grid),contour};
          r.status=contour?.block?'eligible':'prior-proposal-unchanged';
        }
        if(r.status==='eligible'){
          const witness=signedEdgeWitnessMask(ref,base,eff),retry=optimizeGuarded(base,src,eff.LIN,w,h,witness.mask);
          r.witness={locked:witness.mask.reduce((a,b)=>a+b,0),matched:witness.witnesses.length,reference:witness.referenceEdges};
          if(retry.grid){
            const next=score(retry.grid),shape=compareGuardedContours(src,base,retry.grid,eff.LIN,w,h);
            const proof=verifyGuardedProposal(base,retry.grid,w,h,witness.mask,eff.LIN.length);
            assert.deepEqual(inventory(retry.grid,w,h),inventory(base,w,h));
            assert.ok(retry.grid.every((v,i)=>(v<0)===(base[i]<0)&&(!witness.mask[i]||v===base[i])));
            assert.ok(next.edgeRecall>=r.before.edgeRecall,'signed reference recall must not decline');
            const fixed=qualifyPhysical(r.before,next);
            Object.assign(r.witness,{after:next,fixed,shape,proof:!!proof,useful:Boolean(proof&&shape&&!shape.block&&fixed.qualified)});
          }else r.witness.reason=retry.reason;
        }
        rows.push(r);console.log(r.id,r.w+'x'+r.h,r.cap,r.status,r.witness?.useful??'');
      }
    }
  }
  const eligible=rows.filter(r=>r.status==='eligible'),rescued=eligible.filter(r=>r.witness.useful);
  const summary={total:rows.length,eligible:eligible.length,rescued:rescued.length,
    eligibleSubjects:new Set(eligible.map(r=>r.id)).size,rescuedSubjects:new Set(rescued.map(r=>r.id)).size};
  summary.advance=summary.eligibleSubjects>=3&&summary.rescuedSubjects>=2&&2*summary.rescued>=summary.eligible;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'signed-witness-holdout.json'),JSON.stringify({node:process.version,summary,rows},null,2)+'\n');
  console.log(JSON.stringify(summary));
}
run();
