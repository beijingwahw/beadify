'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {loadPhoto}=require('./bench-craft.js');
const {prepare,eff}=require('./bench-board-motif-reconstruction.js');
const {sourceLab,materialLab,compareChromaticWitnesses}=require('./chromatic-motif-witness.js');
const {physicalSingles}=require('./pair-contrast.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {motifPresentation}=require('../public/js/guarded-motif-presentation.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const {verifyGuardedProposal,physicalRuns}=require('../public/js/guarded-beads-proof.js');
const fixtures=require('./coarse-motif-confirmation-photos.json');
const [folder,out]=process.argv.slice(2);
assert.ok(folder&&out,'usage: node tools/bench-chromatic-motif-witness.js FIXTURE_DIR OUT_DIR');
const cases=[];
for(const row of fixtures){
  const file=path.join(folder,row.file),buff=fs.readFileSync(file);
  assert.equal(createHash('sha256').update(buff).digest('hex'),row.sha256);
  const a=loadPhoto(row.id,file);
  for(const boardCap of [1,4])for(const k of [12,24]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(a.w,a.h,boardCap,12,128);
    const {src,before,stock}=prepare(a,w,h,k),locked=new Uint8Array(w*h);
    const chosen=motifPresentation(before,src,eff.LIN,w,h,locked,Array.from(stock));
    const one={photo:row.id,w,h,boardCap,boards,k,rejected:chosen.reason??null};
    if(chosen.grid){
      const next=chosen.grid;
      assert.ok(verifyGuardedProposal(before,next,w,h,locked,eff.LIN.length));
      const ra=physicalRuns(before,w,h),rb=physicalRuns(next,w,h);assert.ok(rb.every((v,i)=>v<=ra[i]));
      one.singlesSaved=physicalSingles(before,w,h).physicalSingles-physicalSingles(next,w,h).physicalSingles;
      const l=compareGuardedContours(src,before,next,eff.LIN,w,h);
      one.signedLChange=+(l.after-l.before).toFixed(6);
      one.hue=[];
      for(const stride of [1,2]){
        const rgb=sourceLab(src,w,h,stride),a=materialLab(before,eff.LIN,w,h,stride),b=materialLab(next,eff.LIN,w,h,stride);
        for(const min of (stride===1?[5,3,8]:[5]))one.hue.push({stride,min,axes:compareChromaticWitnesses(rgb,a,b,w,h,min)});
      }
    }
    const primary=one.hue?.[0].axes;
    console.log([one.photo,w+'x'+h,k,one.rejected??'eligible',one.singlesSaved??0,primary?.map(x=>`${x.earlier}/${x.lost}/${x.gained}/${x.coherentLosses}`).join(' | ')??'none'].join('\t'));
    cases.push(one);
  }
}
const ok=cases.filter(c=>c.hue);
function summary(stride,min){
  const sums={marked:0,earlier:0,retained:0,lost:0,gained:0,coherentLosses:0,setsWithCoherentLosses:0};
  const distinct=new Set();
  for(const c of ok){
    const {axes}=c.hue.find(z=>z.stride===stride&&z.min===min);
    for(const p of axes)for(const i of ['marked','earlier','retained','lost','gained','coherentLosses'])sums[i]+=p[i];
    if(axes.some(x=>x.coherentLosses)){sums.setsWithCoherentLosses++;distinct.add(c.photo)}
  }
  return {...sums,distinct:[...distinct],nextGate:sums.coherentLosses>=3&&distinct.size>=2};
}
const report={fixtures:fixtures.map(({id,sha256})=>({id,sha256})),cases,eligible:ok.length,primary:summary(1,5),weak:summary(1,3),strong:summary(1,8),wide:summary(2,5)};
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'chromatic-motif-witness.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({eligible:report.eligible,primary:report.primary,weak:report.weak,strong:report.strong,wide:report.wide},null,2));
