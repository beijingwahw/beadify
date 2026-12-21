'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {loadPhoto}=require('./bench-craft.js');
const {pal,eff}=require('./bench-board-motif-reconstruction.js');
const {rimAndRows,appearance,limits}=require('./matte-motif-compare.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {reconstruct}=require('../public/js/board-motif-reconstruction.js');
const {matteMotifPresentation}=require('../public/js/guarded-motif-presentation.js');
const runtimeCheck=process.env.BEADIFY_MATTE_RUNTIME_CHECK==='1';
const {verifyGuardedProposal,physicalRuns,countPhysicalSingles,stockForUnchangedMaterials}=require('../public/js/guarded-beads-proof.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const {analyzeCutout,applyCutoutAlpha,DEFAULT_TOLERANCE}=require('../public/js/cutout.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {resampleLinear}=require('../public/js/resample.js');
const {process:solve}=require('../public/js/pipeline.js');
const development=require('./matte-motif-photos.json');
const digest=b=>createHash('sha256').update(b).digest('hex');
const round=n=>+n.toFixed(6);
function controls(){
  const w=9,h=8,grid=new Int32Array(w*h).fill(1),sample=new Uint8ClampedArray(4*w*h).fill(255);
  const pal=[[0,0,0],[1,1,1]];
  const i=3*w+4,j=i+1,hole=i+2;
  grid[hole]=-1;sample[4*hole+3]=0;
  sample[4*(2*w+2)+3]=170;
  const protection=rimAndRows(grid,sample,w,h,4);
  assert.equal(protection.edges,4);assert.equal(protection.part,1);
  assert.equal(protection.rim[i],0);assert.equal(protection.rim[j],1);
  assert.equal(protection.rim[2*w+2],1);
  assert.equal(protection.confirmed[0],1);assert.equal(protection.confirmed[i],0);
  const m=appearance(sample,grid,grid,pal,w,h);
  assert.ok(m.pass&&m.plates.every(p=>p.near===0&&p.far===0));
  const hidden=sample.slice();hidden.fill(0,4*hole,4*hole+3);
  assert.deepEqual(appearance(hidden,grid,grid,pal,w,h),m);
  const next=grid.slice();next[hole]=1;
  assert.equal(appearance(sample,grid,next,pal,w,h),null);
  next[hole]=-1;for(let p=0;p<next.length;p++)if(next[p]>=0)next[p]=0;
  assert.equal(appearance(sample,grid,next,pal,w,h).pass,false);
  return {hiddenRgbInvariant:true,exactAlphaInvalidation:true,partAlphaRim:true,independentConfirmedRows:true,knownPhotoDamageRejected:true};
}
function importPhoto(f,folder){
  const file=path.join(folder,f.file);
  assert.equal(digest(fs.readFileSync(file)),f.sha256,f.id);
  const p=loadPhoto(f.id,file);
  if(f.matte==='estimated'){
    const s=384/Math.max(p.w,p.h),w=Math.max(1,Math.round(p.w*s)),h=Math.max(1,Math.round(p.h*s));
    const short=resampleLinear(p.rgba,p.w,p.h,w,h),selection=analyzeCutout(short,w,h).corner(DEFAULT_TOLERANCE)?.selection;
    assert.ok(selection,'the registered fixed ISS matte resolves');applyCutoutAlpha(p.rgba,p.w,p.h,selection);
  }
  return p;
}
function assess(before,after,src,dims,pin,stock,guard){
  const {gridW:w,gridH:h}=dims,old=countPhysicalSingles(before,w,h),a=physicalRuns(before,w,h);
  if(!after)return {available:false};
  assert.ok(stockForUnchangedMaterials(after,stock,pal.LAB.length/3));
  let rim=0,locked=0,holes=0,changed=0;
  const ledger=new Map(),byGrid=Math.ceil(w/29),colors=pal.LAB.length/3;
  for(let i=0;i<before.length;i++){
    if(before[i]===after[i])continue;
    changed++;if(pin.rim[i])rim++;if(pin.confirmed[i])locked++;
    if((before[i]<0)!==(after[i]<0))holes++;
    const row=Math.floor(i/w),tile=Math.floor(row/29)*byGrid+Math.floor((i%w)/29),
      left=tile*colors+before[i],right=tile*colors+after[i];
    ledger.set(left,(ledger.get(left)||0)+1);ledger.set(right,(ledger.get(right)||0)-1);
  }
  assert.equal(holes,0);assert.equal(locked,0);
  assert.ok([...ledger.values()].every(n=>n===0),'even a rejected draft preserves each physical color count per board');
  const out=countPhysicalSingles(after,w,h),b=physicalRuns(after,w,h);
  const baseProof=verifyGuardedProposal(before,after,w,h,pin.confirmed,pal.LAB.length/3);
  const strictProof=verifyGuardedProposal(before,after,w,h,pin.locked,pal.LAB.length/3);
  const contour=compareGuardedContours(src,before,after,eff.LIN,w,h);
  const deltaF1=contour?contour.after-contour.before:null;
  const shell=appearance(src,before,after,eff.LIN,w,h);
  assert.ok(shell,'mask is unchanged, so both plates are comparable');
  const scoreSevere=shell.plates.some(x=>x.near>.30||x.far>.30)||deltaF1<-.04;
  const worstNear=Math.max(...shell.plates.map(x=>x.near)),worstFar=Math.max(...shell.plates.map(x=>x.far));
  const previousVisible=guard?undefined:!!baseProof&&!contour?.block;
  const passes=!!strictProof&&shell.pass&&deltaF1!==null&&deltaF1>=-.025&&b.every((v,i)=>v<=a[i]);
  return {available:true,previousVisible,passes,rim,locked,holes,changed,singlesBefore:old,singlesAfter:out,
    singlesGain:old-out,runs:a.map((v,i)=>b[i]-v),interiorF1:deltaF1===null?null:round(deltaF1),
    severe:scoreSevere,worstNear:round(worstNear),worstFar:round(worstFar),plates:shell.plates.map(p=>
      Object.fromEntries(Object.entries(p).map(([k,v])=>[k,typeof v==='number'?round(v):v])))};
}
function main(){
  const test=controls(),[folder,out,holdout]=process.argv.slice(2);
  if(!folder&&!out){console.log(JSON.stringify(test));return;}
  assert.ok(folder&&out,'usage: node tools/bench-matte-motif.js FIXTURES OUTPUT');
  const fixtures=holdout?JSON.parse(fs.readFileSync(holdout)):development;
  assert.equal(fixtures.length,6);
  assert.equal(new Set(fixtures.map(f=>f.sha256)).size,6);
  if(holdout)assert.ok(fixtures.every(f=>!development.some(d=>d.sha256===f.sha256)&&f.matte==='author'));
  const rows=[];
  for(const f of fixtures){
    const p=importPhoto(f,folder);
    for(const boardCap of [1,4])for(const cap of [12,24]){
      const dims=largestGridWithinBoards(p.w,p.h,boardCap,12,116);
      if(!dims){rows.push({scene:f.id,boardCap,cap,reason:'no-fit'});continue;}
      const {gridW:w,gridH:h}=dims,src=resampleLinear(p.rgba,p.w,p.h,w,h);
      const cfg={src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,
        dither:'fs',clean:false,lutKey:'matte-motif:mard-96'};
      const before=solve(cfg).result,stock=new Uint32Array(pal.LAB.length/3);
      for(let i=0;i<before.length;i++){
        assert.equal(before[i]>=0,src[4*i+3]>=128);
        if(before[i]>=0)stock[before[i]]++;
      }
      assert.ok(stock.filter(v=>v>0).length<=cap);
      const pin=rimAndRows(before,src,w,h);assert.ok(pin.occupied>0&&pin.occupied<before.length);
      const original=before.slice(),legacy=optimizeGuarded(before,src,eff.LIN,w,h,pin.confirmed);
      const next=reconstruct(before,src,eff.LIN,w,h,{stock,locked:pin.locked,coarseStructure:true});
      assert.deepEqual(before,original,'draft evaluation does not change the actual chart');
      const previous=assess(before,legacy.grid,src,dims,pin,stock,false);
      const candidate=assess(before,next.grid,src,dims,pin,stock,true);
      if(candidate.available)assert.equal(candidate.rim,0,'even rejected raw proposals retain the exact rim');
      const enoughNodes=(next.coarseProof?.protectedCount??0)>=8;
      const addedBenefit=!previous.passes||candidate.singlesGain-(previous.singlesGain??0)>=3;
      const pass=candidate.passes===true&&enoughNodes&&addedBenefit;
      if(runtimeCheck){
        const result=matteMotifPresentation(before,src,eff.LIN,w,h,pin.confirmed,stock,()=>legacy);
        assert.equal(!!result.grid,pass,'product decision matches independently registered lab gates');
        if(pass)assert.deepEqual(result.grid,next.grid,'product delivers the exact accepted optional grid');
      }
      const row={scene:f.id,matte:f.matte,boardCap,boards:dims.boards,grid:[w,h],cap,occupied:pin.occupied,
        exposed:pin.edges,partAlpha:pin.part,locked:pin.locked.reduce((a,b)=>a+b,0),stock:Array.from(stock),
        previous,candidate,proof:next.coarseProof??null,enoughNodes,addedBenefit,pass};
      rows.push(row);
      console.log(JSON.stringify({scene:f.id,grid:row.grid,cap,pass,legacy:previous.previousVisible??false,coarseNodes:next.coarseProof?.protectedCount??0,
        legacyRim:previous.rim??null,singletons:candidate.singlesGain??null,near:candidate.worstNear??null,far:candidate.worstFar??null}));
    }
  }
  const successes=rows.filter(r=>r.pass),severe=rows.filter(r=>r.candidate?.severe);
  const summary={settings:rows.length,noFit:rows.filter(r=>r.reason==='no-fit').length,
    legacyVisible:rows.filter(r=>r.previous?.previousVisible).length,
    legacyVisibleWithRimChanges:rows.filter(r=>r.previous?.previousVisible&&r.previous.rim>0).length,
    candidatePass:successes.length,passedScenes:[...new Set(successes.map(r=>r.scene))],
    rawSevere:severe.length,proposedSevere:severe.filter(r=>r.pass).length};
  summary.investigate=summary.candidatePass>=8&&summary.passedScenes.length>=4&&!summary.proposedSevere;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'matte-rim-reconstruction.json'),JSON.stringify({controls:test,limits,summary,
    fixtures:fixtures.map(({id,sha256})=>({id,sha256})),rows},null,2)+'\n');
  console.log(JSON.stringify(summary));
}
if(require.main===module)main();
