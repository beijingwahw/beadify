'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const CM=require('../public/js/colormath.js'),PH=require('../public/js/physical.js');
const {byId}=require('../public/js/brands.js'),{process:convert,pickSubset}=require('../public/js/pipeline.js');
const {resampleLinear}=require('../public/js/resample.js'),{largestGridWithinBoards}=require('../public/js/board-plan.js');
const {loadPhoto}=require('./bench-craft.js'),{physicalSingles}=require('./pair-contrast.js');
const {referenceOf,measure,percentile,signedEdgeWitnessMask}=require('./photo-bench-metrics.js');
const cases=require('./workshop-photos.json');
const PAL=CM.buildPaletteCtx(byId('mard').buildPalette(96,true)),PHYX=PH.effectiveCtx(PAL,PH.params({}));
const q=v=>+v.toFixed(6),mid=a=>q(percentile(a.slice().sort((a,b)=>a-b),.5)),timer=fn=>{const t=performance.now(),out=fn();return {out,ms:q(performance.now()-t)}};
const lockExperiment=process.env.BEADIFY_CAP_WITNESS==='1';
const refine=lockExperiment||process.env.BEADIFY_CAP_REFINE==='1';
const methods=lockExperiment?['production','witness','witnessRows']:refine?['production','globalSing','boardSing']:['production','cell','edgeAnchor'];
const PY=path.join(__dirname,'stock-capacity-lp.py');
const srcMethods={mode:'perfect',pal:PAL,metric:'hellwig',phys:true,crown:true,adaptive:true,dither:'fs'};
const distance=(A,i,B,j)=>CM.deltaE2000(A[i],A[i+1],A[i+2],B[j],B[j+1],B[j+2]);
function lp(costs,caps){
  const {out,ms}=timer(()=>JSON.parse(execFileSync('python3',[PY],{input:JSON.stringify({costs,caps}),maxBuffer:2*1024*1024,
    env:{...process.env,OPENBLAS_NUM_THREADS:'1'},encoding:'utf8'})));
  assert.equal(out.assign.length,costs.length);
  const use=new Uint32Array(caps.length);
  let objective=0;
  out.assign.forEach((k,i)=>{assert.ok(k>=0&&k<caps.length);use[k]++;objective+=costs[i][k]});
  assert.ok(use.every((n,k)=>n<=caps[k]));
  assert.ok(Math.abs(out.cost-objective)<1e-7*Math.max(objective,1));
  return {...out,wallMs:ms,cost:q(objective)};
}
function exhaustive(costs,capacities){
  const c=capacities.slice();let best=Infinity;
  function visit(row,d){
    if(row===costs.length){best=Math.min(d,best);return}
    for(let k=0;k<c.length;k++){if(c[k]===0)continue;c[k]--;visit(row+1,d+costs[row][k]);c[k]++}
  }
  visit(0,0);return best;
}
function verifyOracle(){
  let s=16453;
  const rand=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s>>>16};
  const cases=[{c:[[1,2],[0,15]],cap:[1,1]},{c:[[1,2],[0,15]],cap:[0,2]},
    {c:[[1,1,1],[0,0,0],[0,0,0],[2,2,2]],cap:[1,1,2]}];
  for(let r=0;r<9;r++){
    const n=2+r%5,k=2+r%2,cap=new Array(k).fill(1);for(let i=0;i<n;i++)cap[rand()%k]++;
    const c=Array.from({length:n},()=>Array.from({length:k},()=>rand()%120/4));cases.push({c,cap});
  }
  for(const {c,cap} of cases)assert.ok(Math.abs(lp(c,cap).cost-exhaustive(c,cap))<1e-7,'integer oracle matches exhaustive search');
  return cases.length;
}
function supply(grid,chosen){
  const counts=new Uint32Array(PAL.RGB.length);
  for(const v of grid)counts[v]++;
  const caps=chosen.map(v=>1+Math.floor(counts[v]*.72)),sorted=chosen.map((v,k)=>({v,k})).sort((a,b)=>counts[a.v]-counts[b.v]||a.v-b.v);
  const want=Math.ceil(grid.length*1.06);let missing=want-caps.reduce((t,v)=>t+v,0),i=0;
  assert.ok(missing>=0);
  while(missing-->0)caps[sorted[i++%chosen.length].k]++;
  return caps;
}
function grade(ref,grid,chosen,caps,outTime){
  const {w,h}=ref,positions=new Map(chosen.map((p,i)=>[p,i])),use=new Array(chosen.length).fill(0);
  assert.equal(grid.length,w*h);
  for(const bead of grid){assert.ok(positions.has(bead),'only promised physical colors');use[positions.get(bead)]++}
  const missing=use.reduce((sum,v,i)=>sum+Math.max(v-caps[i],0),0);
  assert.equal(missing,0,'the matched baseline and candidates meet all physical stock capacities');
  return {...measure(ref,grid,PHYX,chosen.length),physicalSingles:physicalSingles(grid,w,h).physicalSingles,use,missing,wallMs:q(outTime)};
}
function gate(old,next){
  const near=q(next.nearDE-old.nearDE),far=q(next.farDE-old.farDE),edge=q(next.edgeF1-old.edgeF1);
  const singles=next.physicalSingles-old.physicalSingles;
  return {near,far,edge,singles,pass:near<=-.35&&far<=.2&&edge>=-.015&&singles<=Math.max(1,old.physicalSingles*.05),
    severe:far>.8||edge<-.05||singles>old.physicalSingles*.25+3};
}
function contact(out,name,src,w,h,grids){
  const scale=5,gap=6,tw=w*scale,th=h*scale,width=tw*4+gap*3,rgb=Buffer.alloc(width*th*3,26);
  for(let y=0;y<th;y++)for(let i=0;i<4;i++)for(let x=0;x<tw;x++){
    const q=Math.floor(y/scale)*w+Math.floor(x/scale),p=(y*width+(tw+gap)*i+x)*3;
    const sw=i?PAL.RGB[grids[i-1][q]]:src.subarray(q*4,q*4+3);
    rgb.set(sw,p);
  }
  fs.writeFileSync(path.join(out,name+'.ppm'),Buffer.concat([Buffer.from('P6\n'+width+' '+th+'\n255\n'),rgb]));
}
function one(photo,boards,k,out){
  const {gridW:w,gridH:h}=largestGridWithinBoards(photo.w,photo.h,boards,12,128);
  const src=resampleLinear(photo.rgba,photo.w,photo.h,w,h),ref=referenceOf(src,w,h);
  assert.equal(src.every((v,i)=>i%4!==3||v===255),true,'real opaque study only');
  const raw=pickSubset(src,w,h,k,PHYX.LAB,CM.createMatcher(PHYX.LAB,PHYX.C));
  assert.ok(raw.length>1&&raw.length<=k);
  const chosen=Array.from(raw).sort((a,b)=>a-b),opts={...srcMethods,src,gridW:w,gridH:h,maxColors:k};
  const seed=convert(opts,chosen).result;
  const caps=supply(seed,chosen),stock=new Array(PAL.RGB.length).fill(0);
  chosen.forEach((v,i)=>{stock[v]=caps[i]});
  const original=timer(()=>convert({...opts,stock},chosen).result),base=grade(ref,original.out,chosen,caps,original.ms);
  const witness=signedEdgeWitnessMask(ref,seed,PHYX);
  const costs=Array.from({length:seed.length},(_,i)=>chosen.map(v=>distance(ref.near,i*3,PHYX.LAB,v*3)));
  const anchored=costs.map((row,i)=>witness.mask[i]?row.map((e,j)=>e+.65*distance(PHYX.LAB,seed[i]*3,PHYX.LAB,chosen[j]*3)):row);
  const candidates=[original.out],scores={production:base};
  if(refine){
    const {apex}=require('../public/js/apex.js');
    for(const variant of methods.slice(1)){
      const locks=lockExperiment?signedEdgeWitnessMask(ref,original.out,PHYX).mask:null;
      if(variant==='witnessRows')for(let y=0;y<Math.min(h,29);y+=3)for(let x=0;x<Math.min(w,29);x++)locks[y*w+x]=1;
      const r=timer(()=>apex(original.out,src,PHYX,w,h,{colors:chosen,experimentalStock:stock,
        experimentalBoard:lockExperiment||variant==='boardSing'?29:0,experimentalLocked:locks,
        k:Math.min(12,chosen.length),sweeps:4,passes:1,radius:2,rounds:2,polish:2}));
      const chart=r.out.result;
      if(locks)assert.ok(chart.every((v,i)=>!locks[i]||v===original.out[i]),'witness/confirmed-row lock must be exact');
      const quality=grade(ref,chart,chosen,caps,r.ms);
      assert.ok(r.out.after.singleton<=r.out.before.singleton+1e-8,'inner singleton cap remains intact');
      const verdict=gate(base,quality);
      if(lockExperiment)verdict.pass=verdict.singles<=-Math.max(3,.15*base.physicalSingles)&&
        verdict.near<=.15&&quality.nearP95-base.nearP95<=.35&&verdict.far<=.15&&verdict.edge>=-.010&&!verdict.severe;
      scores[variant]={...quality,solverMs:r.ms,gate:verdict,changes:r.out.moves+r.out.swaps+r.out.relocations,
        locks:locks?locks.reduce((a,v)=>a+v,0):0,before:r.out.before,after:r.out.after};
      candidates.push(chart);
    }
  }else for(const [method,objective] of [['cell',costs],['edgeAnchor',anchored]]){
    const r=lp(objective,caps),chart=Int32Array.from(r.assign,j=>chosen[j]);
    const originalObjective=original.out.reduce((s,v,i)=>s+objective[i][chosen.indexOf(v)],0);
    assert.ok(r.cost<=originalObjective+1e-6*chart.length);
    scores[method]={...grade(ref,chart,chosen,caps,r.wallMs),cost:r.cost,baselineCost:q(originalObjective),solverMs:q(r.solverMs),
      fractionalResidue:r.fractionalResidue,gate:null,scipy:r.scipy,numpy:r.numpy};
    scores[method].gate=gate(base,scores[method]);candidates.push(chart);
  }
  const key=photo.name+'-'+boards+'-'+k;
  if(process.env.BEADIFY_STOCK_CONTACT==='1')contact(out,key,src,w,h,candidates);
  return {key,photo:photo.name,boards,k,w,h,chosen,caps,witnessEdges:witness.witnesses.length,witnessCells:witness.mask.reduce((a,v)=>a+v,0),scores};
}
function main(){
  const [fixtures,out]=process.argv.slice(2);
  if(!fixtures||!out)throw Error('usage: node tools/bench-stock-capacity.js FIXTURE_DIR OUTPUT_DIR');
  fs.mkdirSync(out,{recursive:true});
  const verified=refine?0:verifyOracle(),rows=[];
  if(refine){
    const {apex}=require('../public/js/apex.js'),src=new Uint8ClampedArray(8*8*4).fill(255);
    const seed=new Int32Array(8*8).fill(4),caps=new Array(PAL.RGB.length).fill(0);caps[4]=seed.length-1;
    assert.throws(()=>apex(seed,src,PAL,8,8,{experimentalStock:caps,colors:[4]}),/seed exceeds/);
    caps[4]++;
    assert.deepEqual(apex(seed,src,PAL,8,8,{experimentalStock:caps,colors:[4]}).result,seed,'no spare color means no recolor');
  }
  for(const f of cases){
    const file=f.repoFile?path.join(__dirname,'..',f.repoFile):path.join(fixtures,f.file);
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),f.sha256);
    const photo=loadPhoto(f.id,file);
    for(const b of [1,4])for(const k of [12,24]){
      const r=one(photo,b,k,out);rows.push(r);
      console.error(JSON.stringify({key:r.key,production:r.scores.production.wallMs,...Object.fromEntries(methods.slice(1).map(m=>[m,r.scores[m].gate]))}));
    }
  }
  const summary={};
  for(const key of methods.slice(1)){
    const a=rows.map(r=>r.scores[key]);
    summary[key]={pass:a.filter(x=>x.gate.pass).length,severe:a.filter(x=>x.gate.severe).length,
      represented:new Set(rows.filter(r=>r.scores[key].gate.pass).map(r=>r.photo)).size,
      p50:Object.fromEntries(['near','far','edge','singles'].map(k=>[k,mid(a.map(x=>x.gate[k]))])),
      solverP50Ms:mid(a.map(x=>x.solverMs)),oracleWallP50Ms:mid(a.map(x=>x.wallMs))};
  }
  fs.writeFileSync(path.join(out,'stock-capacity-results.json'),JSON.stringify({protocol:lockExperiment?'stock-craft-witness-v1':refine?'stock-feasible-refinement-v1':'stock-capacity-v1',node:process.version,
    scipy:rows[0].scores.cell?.scipy,numpy:rows[0].scores.cell?.numpy,exhaustiveCases:verified,summary,rows},null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));
}
main();
