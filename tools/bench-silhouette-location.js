'use strict';
// Independent research benchmark only. See docs/silhouette-feature-location.md.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {alphaOf,threshold,regions,signature}=require('../public/js/silhouette-analysis.js');
const {analyzeCutout,applyCutoutAlpha,DEFAULT_TOLERANCE}=require('../public/js/cutout.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {resampleLinear}=require('../public/js/resample.js');
const {loadPhoto}=require('./bench-craft.js');
const dev=require('./matte-motif-photos.json'),hold=require('./matte-motif-holdout-photos.json');
const SUB=4,UNIT=SUB*SUB,round=x=>+x.toFixed(6);

function holeOverlap(fineMask,mask,w,h){
  assert.equal(fineMask.length,w*h*UNIT);assert.equal(mask.length,w*h);
  const fw=w*SUB,fh=h*SUB;
  const source=regions(fineMask,fw,fh,0,false),out=regions(mask,w,h,0,false);
  const fineHoles=source.out.filter(c=>!c.border&&c.area>=UNIT).map(c=>({...c,overlap:new Map(),cells:new Map()}));
  const coarseHoles=out.out.filter(c=>!c.border).map(c=>({...c,support:0}));
  const known=new Map(fineHoles.map(c=>[c.id,c])),seen=new Map(coarseHoles.map(c=>[c.id,c]));
  for(let y=0;y<fh;y++)for(let x=0;x<fw;x++){
    const a=known.get(source.labels[y*fw+x]);if(!a)continue;
    const i=Math.floor(y/SUB)*w+Math.floor(x/SUB),b=seen.get(out.labels[i]);
    if(b){a.overlap.set(b.id,(a.overlap.get(b.id)||0)+1);b.support++}
    else if(mask[i])a.cells.set(i,(a.cells.get(i)||0)+1);
  }
  function report(ratio){
    const matched=[],sourceOnly=[],certainMissing=[],used=new Set();
    for(const a of fineHoles){
      let any=0,resolved=false;
      for(const [id,overlap] of a.overlap){
        const b=seen.get(id);any+=overlap;
        const recall=overlap/a.area,precision=overlap/(UNIT*b.area);
        if(recall<=ratio||precision<=ratio)continue;
        assert.ok(!resolved&&!used.has(id),'strict two-way majority pairs are unique');
        resolved=true;used.add(id);matched.push([round(recall),round(precision)]);
      }
      if(resolved)continue;
      let best=0;for(const coverage of a.cells.values())best=Math.max(best,coverage);
      const row={areaInPegs:a.area/UNIT,insideRealHoles:round(any/a.area),bestFilledPegSamples:best};
      sourceOnly.push(row);if(best>=7&&any/a.area<=.25)certainMissing.push(row);
    }
    const outputOnly=coarseHoles.filter(b=>!used.has(b.id)).map(b=>({pegs:b.area,fromSignificantSourceHoles:round(b.support/(UNIT*b.area))}));
    return {matched,sourceOnly,outputOnly,certainMissing,certainInvented:outputOnly.filter(b=>b.fromSignificantSourceHoles<=.25)};
  }
  return {main:report(.55),sensitivity:report(.60)};
}
function examine(alpha,fine,w,h){
  const full=threshold(fine),current=threshold(alpha);
  const expected=signature(full,w*SUB,h*SUB,UNIT),actual=signature(current,w,h);
  const equalCounts=expected.every((n,i)=>n===actual[i]);
  const {main,sensitivity}=holeOverlap(full,current,w,h);
  const weak=equalCounts&&main.sourceOnly.length>0&&main.outputOnly.length>0;
  const strong=weak&&main.certainMissing.length>0&&main.certainInvented.length>0;
  assert.ok(!strong||sensitivity.certainMissing.length>0&&sensitivity.certainInvented.length>0);
  return {expected,actual,equalCounts,weak,strong,main,sensitivity};
}
function controls(){
  const w=16,h=16,at=(x,y)=>x+y*w,mask=(holes=[])=>{
    const out=new Uint8Array(w*h).fill(1);for(const hole of holes)out[at(...hole)]=0;
    return out;
  };
  const up=coarse=>Uint8Array.from({length:w*h*UNIT},(_,i)=>{
    const p=i%(w*SUB),q=Math.floor(i/(w*SUB));return coarse[at(Math.floor(p/SUB),Math.floor(q/SUB))]*255;
  });
  const alpha=coarse=>Uint8Array.from(coarse,x=>x*255),old=mask([[3,3],[10,10]]);
  const exact=examine(alpha(old),up(old),w,h);
  assert.deepEqual(exact.expected,[1,2]);assert.deepEqual(exact.main.matched,[[1,1],[1,1]]);assert.equal(exact.strong,false);
  const fake=examine(alpha(mask([[3,3],[12,10]])),up(old),w,h);
  assert.equal(fake.equalCounts,true);assert.equal(fake.strong,true);assert.equal(fake.main.matched.length,1);
  const open=examine(alpha(mask([[0,4]])),up(mask([[0,4]])),w,h);
  assert.deepEqual(open.expected,[1,0]);assert.equal(open.main.outputOnly.length,0);
  const diagonal=mask([[3,3],[4,4]]),di=examine(alpha(diagonal),up(diagonal),w,h);
  assert.deepEqual(di.expected,[1,2]);assert.equal(di.strong,false);
  // A small boundary error still overlaps both majorities. A significant
  // reference hole need not retain its exact set of fine voxels.
  const edge=mask([[6,6],[7,6],[6,7],[7,7]]),jitter=mask([[6,6],[7,6],[6,7]]);
  const same=examine(alpha(jitter),up(edge),w,h);assert.deepEqual(same.main.matched,[[.75,1]]);
  return {identity:true,matchedWrongLocationWithEqualCounts:true,borderExcluded:true,diagonalHolesSeparate:true,shapeJitterStillMatched:true};
}
function loadFixture(f,dir){
  const file=path.join(dir,f.file);
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),f.sha256,f.id);
  const p=loadPhoto(f.id,file);
  if(f.matte==='estimated'){
    const s=384/Math.max(p.w,p.h),w=Math.max(1,Math.round(p.w*s)),h=Math.max(1,Math.round(p.h*s));
    const short=resampleLinear(p.rgba,p.w,p.h,w,h),matte=analyzeCutout(short,w,h).corner(DEFAULT_TOLERANCE)?.selection;
    assert.ok(matte);applyCutoutAlpha(p.rgba,p.w,p.h,matte);
  }
  return p;
}
function cohort(entries,dir){
  const rows=[];
  for(const f of entries){
    const p=loadFixture(f,dir);
    for(const budget of [1,4,9]){
      const dims=largestGridWithinBoards(p.w,p.h,budget,12,116);
      if(!dims){rows.push({photo:f.id,matte:f.matte,budget,reason:'no-board-fit'});continue;}
      const {gridW:w,gridH:h}=dims;
      const alpha=alphaOf(resampleLinear(p.rgba,p.w,p.h,w,h)),fine=alphaOf(resampleLinear(p.rgba,p.w,p.h,w*SUB,h*SUB));
      assert.ok(alpha.some(x=>x>=128)&&alpha.some(x=>x<128));
      rows.push({photo:f.id,matte:f.matte,budget,size:[w,h],...examine(alpha,fine,w,h)});
    }
  }
  return rows;
}
function summary(rows){
  const good=rows.filter(r=>r.strong),names=[...new Set(good.map(r=>r.photo))];
  return {rows:rows.length,notFitting:rows.filter(r=>r.reason).length,countAgree:rows.filter(r=>r.equalCounts).length,weak:rows.filter(r=>r.weak).length,
    strong:good.length,strongPhotos:names,passes:good.length>=3&&names.length>=2};
}
function main(){
  const proof=controls(),[a,b,out]=process.argv.slice(2);
  if(!a&&!b&&!out){console.log(JSON.stringify(proof));return}
  assert.ok(a&&b&&out,'Usage: node tools/bench-silhouette-location.js DEV HOLDOUT REPORT');
  assert.equal(dev.length,6);assert.equal(hold.length,6);
  assert.equal(new Set([...dev,...hold].map(f=>f.sha256)).size,12);
  const development=cohort(dev,a),holdout=cohort(hold,b),result={development:summary(development),holdout:summary(holdout)};
  fs.writeFileSync(out,JSON.stringify({proof,result,development,holdout},null,2)+'\n');console.log(JSON.stringify(result));
}
if(require.main===module)main();
module.exports={examine,controls};
