'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {states,fields,scores,synthetic}=require('./surround-appearance.js');
const {loadPhoto}=require('./bench-craft.js');
const {measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {assemblyEffort}=require('./assembly-effort.js');
const {inventory}=require('./board-stock-swaps.js');
const {prepare,pal,eff,result}=require('./bench-board-motif-reconstruction.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const {reconstruct}=require('../public/js/board-motif-reconstruction.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {verifyGuardedProposal,stockForUnchangedMaterials}=require('../public/js/guarded-beads-proof.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const manifest=require('./coarse-motif-confirmation-photos.json');
const threshold={near:.30,far:.30,edgeF1:.025};
const sha=b=>createHash('sha256').update(b).digest('hex'),precision=x=>+x.toFixed(6);
function holds(w,h){
  const a=new Uint8Array(w*h),B=29;
  // Simulate the first actual row having been confirmed on every second
  // board in logical reading order. A board's width is naturally clipped.
  for(let y=0;y<h;y+=B)for(let bx=0;bx<Math.ceil(w/B);bx++){
    if((Math.floor(y/B)*Math.ceil(w/B)+bx)%2!==0)continue;
    for(let x=bx*B;x<Math.min(w,(bx+1)*B);x++)a[y*w+x]=1;
  }
  return a;
}
function asLinear(g,colors){
  const a=new Float64Array(g.length*3);
  for(let i=0;i<g.length;i++)a.set(colors[g[i]],i*3);
  return a;
}
function reversals(a,b){
  const wins=[];
  for(const key of Object.keys(threshold)){
    const sign=key==='edgeF1'?-1:1;
    const d=a.surrounds.map((v,i)=>v[key]==null||b.surrounds[i][key]==null?null:
      sign*(v[key]-b.surrounds[i][key]));
    for(let i=1;i<d.length;i++){
      if(d[0]==null||d[i]==null||d[0]*d[i]>=0||Math.min(Math.abs(d[0]),Math.abs(d[i]))<threshold[key])continue;
      wins.push({key,ordinary:precision(d[0]),condition:states[i].name,other:precision(d[i])});
    }
  }
  return wins;
}
function main(){
  const check=synthetic(),[root,out]=process.argv.slice(2);
  if(!root&&!out){console.log(JSON.stringify(check));return;}
  assert.ok(root&&out,'usage: node tools/bench-surround-appearance.js FIXTURES OUTPUT');
  const rows=[];
  for(const meta of manifest){
    const filename=path.join(root,meta.file);
    assert.equal(sha(fs.readFileSync(filename)),meta.sha256);
    const p=loadPhoto(meta.id,filename);
    for(const boardCap of [1,4])for(const colorCap of [12,24]){
      const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
      const {src,ref,before,stock,materials}=prepare(p,w,h,colorCap);
      const fixed=holds(w,h),old=before.slice(),counts=inventory(before,w,h);
      const palette=eff.LIN,checks=g=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h),...assemblyEffort(g,w,h)});
      const srcLinear=new Float64Array(w*h*3);
      for(let i=0;i<w*h;i++){
        assert.equal(src[4*i+3],255);
        for(let c=0;c<3;c++)srcLinear[3*i+c]=SRGB_LIN_LUT[src[4*i+c]];
      }
      const input=fields(srcLinear,w,h),base=checks(before);
      const proposals={
        original:{grid:before},
        oldCleanup:optimizeGuarded(before,src,palette,w,h,fixed),
        coarse:reconstruct(before,src,palette,w,h,{stock,locked:fixed,coarseStructure:true})
      };
      const trials={};
      for(const [k,p] of Object.entries(proposals)){
        const g=p.grid||before;
        assert.deepEqual(before,old,'seed unchanged');
        assert.deepEqual(counts,inventory(g,w,h),'identical board inventory');
        assert.ok(stockForUnchangedMaterials(g,stock,pal.LAB.length/3));
        for(let i=0;i<g.length;i++){
          assert.ok(materials.includes(g[i]));
          if(fixed[i])assert.equal(g[i],before[i],'simulated confirmed cell held');
        }
        const proof=verifyGuardedProposal(before,g,w,h,fixed,pal.LAB.length/3);
        const guard=compareGuardedContours(src,before,g,palette,w,h);
        const metrics=k==='original'?base:checks(g),paired=result(base,metrics),surrounds=scores(input,asLinear(g,palette),w,h);
        const eligible=k==='original'||!!proof&&!(guard?.block)&&paired.qualified;
        trials[k]={eligible,reason:p.reason||null,physical:metrics,ordinaryGuard:guard,delta:paired,proof,surrounds};
      }
      const changes=[];
      for(const k of ['original','oldCleanup']){
        if(!trials[k].eligible||!trials.coarse.eligible)continue;
        for(const flip of reversals(trials[k],trials.coarse))changes.push({against:k,...flip});
      }
      const row={id:meta.id,w,h,boards,boardCap,colorCap,locked:fixed.reduce((x,y)=>x+y,0),trials,changes};
      rows.push(row);console.log([meta.id,w+'x'+h,colorCap,+trials.coarse.eligible,+trials.oldCleanup.eligible,changes.length].join('\t'));
    }
  }
  const changed=rows.filter(x=>x.changes.length);
  const summary={settings:rows.length,coarseEligible:rows.filter(x=>x.trials.coarse.eligible).length,
    oldEligible:rows.filter(x=>x.trials.oldCleanup.eligible).length,flipped:changed.length,
    scenesWithFlip:[...new Set(changed.map(x=>x.id))]};
  summary.investigate=summary.flipped>=4&&summary.scenesWithFlip.length>=3;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'surround-appearance-audit.json'),JSON.stringify({check,threshold,states:states.map(({cond:_cond,...s})=>s),
    fixtures:manifest.map(({id,sha256})=>({id,sha256})),summary,rows},null,2)+'\n');
  console.log(JSON.stringify(summary));
}
if(require.main===module)main();
