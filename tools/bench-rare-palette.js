'use strict';
/* Unshipped A/B. Changes only the chosen physical material indices. */
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {byId}=require('../public/js/brands.js');
const CM=require('../public/js/colormath.js');
const PH=require('../public/js/physical.js');
const {process:convert,pickSubset}=require('../public/js/pipeline.js');
const {resampleLinear}=require('../public/js/resample.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {loadPhoto}=require('./bench-craft.js');
const {physicalSingles}=require('./pair-contrast.js');
const {referenceOf,measure,percentile}=require('./photo-bench-metrics.js');
const photos=require('./workshop-photos.json');

const pal=CM.buildPaletteCtx(byId('mard').buildPalette(96,true)),effective=PH.effectiveCtx(pal,PH.params({})),n=pal.RGB.length;
const lab=effective.LAB,nearest=CM.createMatcher(lab,effective.C);
const methods=['production','uniform','rare','supported'];
const q=x=>+x.toFixed(5),shift=(a,b)=>a-b,med=values=>percentile(values.slice().sort(shift),.5);
const avg=values=>values.length?q(values.reduce((a,b)=>a+b,0)/values.length):null;
const bench=(fn)=>{const now=performance.now(),value=fn();return {value,ms:q(performance.now()-now)}};

function bins(src,w,h){
  const N=w*h,counts=new Uint32Array(512),ids=new Uint16Array(N),same=new Uint8Array(N),rare=new Uint8Array(N);
  for(let i=0;i<N;i++){
    const a=i*4;
    assert.equal(src[a+3],255,'these published/SVG-free cases are opaque');
    ids[i]=(src[a]>>5)*64+(src[a+1]>>5)*8+(src[a+2]>>5);
    counts[ids[i]]++;
  }
  // Four-connectivity WITHIN a physical 29-hole board. Diagonal and
  // across-seam pixels don't create the same positional witness.
  const seen=new Uint8Array(N),queue=new Int32Array(N);
  for(let i=0;i<N;i++){
    if(seen[i])continue;seen[i]=1;queue[0]=i;
    let at=0,used=1;
    const push=j=>{if(!seen[j]&&ids[j]===ids[i]){seen[j]=1;queue[used++]=j}};
    while(at<used){
      const k=queue[at++],x=k%w,y=Math.floor(k/w);
      if(x>0&&x%29)push(k-1);
      if(x+1<w&&(x+1)%29)push(k+1);
      if(y>0&&y%29)push(k-w);
      if(y+1<h&&(y+1)%29)push(k+w);
    }
    if(used>=3)for(let u=0;u<used;u++)same[queue[u]]=1;
  }
  const centre=med(Array.from(counts).filter(Boolean));
  const uniform=new Float64Array(N).fill(1),all=uniform.slice(),supported=uniform.slice();
  for(let i=0;i<N;i++){
    const freq=counts[ids[i]];
    all[i]=Math.max(.35,Math.min(4,Math.pow(centre/freq,.8)));
    if(same[i]&&freq<=N*.06)supported[i]=Math.max(1,all[i]);
    // Diagnostic uses connected real-bin support but a wider band that
    // was not selected by candidate outcomes (up to 8% of the raster).
    if(same[i]&&freq<=N*.08)rare[i]=1;
  }
  return {uniform,rare:all,supported,supportMask:rare,boosted:supported.filter(x=>x>1).length};
}
function costs(ref){
  const N=ref.near.length/3;
  return Array.from({length:n},(_,j)=>{
    const col=new Float64Array(N),a=j*3;
    for(let i=0;i<N;i++){
      const v=i*3;col[i]=CM.deltaE2000(ref.near[v],ref.near[v+1],ref.near[v+2],lab[a],lab[a+1],lab[a+2]);
    }
    return col;
  });
}
function exchange(seed,weights,columns,allow=()=>true,rounds=3){
  const chosen=seed.slice(),N=weights.length;
  const best=new Float64Array(N),second=new Float64Array(N),bestIndex=new Uint16Array(N);
  for(let round=0;round<rounds;round++){
    best.fill(Infinity);second.fill(Infinity);
    for(let k=0;k<chosen.length;k++){
      const col=columns[chosen[k]];
      for(let i=0;i<N;i++){
        const d=col[i];
        if(d<best[i]){second[i]=best[i];best[i]=d;bestIndex[i]=k}
        else if(d<second[i])second[i]=d;
      }
    }
    let gain=-1e-8,drop=-1,add=-1;
    const extra=new Float64Array(chosen.length),active=new Set(chosen);
    for(let j=0;j<columns.length;j++){
      if(active.has(j)||!allow(j))continue;
      let common=0;extra.fill(0);
      const col=columns[j];
      for(let i=0;i<N;i++){
        const hit=Math.min(col[i],best[i]),w=weights[i];
        common+=(hit-best[i])*w;
        extra[bestIndex[i]]+=(Math.min(col[i],second[i])-hit)*w;
      }
      for(let k=0;k<chosen.length;k++){
        const d=common+extra[k];
        if(d<gain){gain=d;drop=k;add=j}
      }
    }
    if(add<0)break;
    chosen[drop]=add;
  }
  return chosen.sort((a,b)=>a-b);
}
function verifyExchange(){
  const cols=[[6,1,3,9,10],[9,5,8,2,3],[1,5,8,5,9],[6,8,2,9,1]];
  const dist=(set,w)=>w.reduce((s,wi,i)=>s+wi*Math.min(...set.map(j=>cols[j][i])),0);
  for(const w of [[1,1,1,1,1],[4,3,1,1,.35],[.75,1,3,4,1]])for(const seed of [[0,1],[1,3],[2,3]]){
    const valid=j=>j!==0||seed.includes(0);
    const found=exchange(seed,w,cols,valid,1);
    const brute=[seed];
    for(let k=0;k<2;k++)for(let j=0;j<cols.length;j++)if(!seed.includes(j)&&valid(j)){
      const test=seed.slice();test[k]=j;brute.push(test);
    }
    assert.ok(Math.abs(dist(found,w)-Math.min(...brute.map(test=>dist(test,w))))<1e-8);
  }
}
function solve(src,w,h,cap,stock=null){
  const ref=referenceOf(src,w,h),mask=bins(src,w,h),columns=bench(()=>costs(ref)),out={};
  const allow=stock?j=>stock[j]!==0:undefined;
  const baseline=bench(()=>pickSubset(src,w,h,cap,lab,nearest,allow));
  assert.ok(baseline.value?.length>0&&baseline.value.length<=cap);
  const opts={src,gridW:w,gridH:h,maxColors:cap,pal,phys:true,metric:'hellwig',mode:'perfect',dither:'fs',crown:true,adaptive:true,
    ...(stock?{stock}:{})};
  for(const label of methods){
    const selected=label==='production'?baseline:bench(()=>exchange(baseline.value,mask[label],columns.value,allow));
    assert.ok(selected.value.length<=cap&&selected.value.every(j=>!allow||allow(j)));
    const {value,ms}=bench(()=>convert(opts,label==='production'?null:selected.value)),grid=value.result;
    assert.equal(grid.length,w*h);
    assert.ok(grid.every(v=>selected.value.includes(v)&&(!allow||allow(v))),'the real solver used exactly this set or a subset of in-stock chips');
    const e=measure(ref,grid,effective,cap);
    const singles=physicalSingles(grid,w,h).physicalSingles;
    const rare=Array.from(grid,(v,i)=>mask.supportMask[i]?columns.value[v][i]:null).filter(v=>v!==null);
    out[label]={selected:selected.value,used:[...new Set(grid)].sort((a,b)=>a-b),...e,physicalSingles:singles,
      physicalRate:q(singles/grid.length),rareLocalDE:avg(rare),rareCells:rare.length,candidateMs:selected.ms,
      sharedDistanceMs:columns.ms,grid,columns:columns.value,solveMs:ms};
  }
  return out;
}
function synthetic(phase){
  const w=29,h=29,N=w*h,photo=new Uint8ClampedArray(N*4),accent=[],distractor=3*w+3+phase;
  const colors=[[191,178,145],[181,156,126],[142,136,112],[205,201,179],[112,141,159],[105,105,131],[151,110,100],[94,112,89]];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const rgb=colors[Math.floor(x/4)],d=Math.round(7*Math.cos((x+phase)/6+y*.29));
    photo.set([rgb[0]+d,rgb[1]+d,rgb[2]+d,255],4*(y*w+x));
  }
  for(let x=8;x<=11;x++)accent.push((9+phase)*w+x);
  for(let i=0;i<4;i++)accent.push((17+phase+(i>>1))*w+15+i%2);
  for(const i of accent)photo.set([195,38,80,255],i*4);
  photo.set([14,220,89,255],distractor*4);
  return {w,h,photo,accent,distractor};
}
const strip=r=>Object.fromEntries(Object.entries(r).map(([name,{grid,columns,...fields}])=>[name,fields]));
function realPhoto(f,folder){
  const source=f.repoFile?path.join(__dirname,'..',f.repoFile):path.join(folder,f.file);
  assert.equal(createHash('sha256').update(fs.readFileSync(source)).digest('hex'),f.sha256,f.id+' source bytes');
  return loadPhoto(f.id,source);
}
function main(){
  if(!process.argv[2]||!process.argv[3])throw Error('usage: node tools/bench-rare-palette.js PHOTO_DIR OUTPUT.json');
  verifyExchange();const analytic=[],real=[],legal=[];
  for(const phase of [0,1,2]){
    const {photo,w,h,accent,distractor}=synthetic(phase),r=solve(photo,w,h,8);
    analytic.push({phase,results:Object.fromEntries(Object.entries(r).map(([k,v])=>[k,{
      ...strip({r:v}).r,accentMeanDE:avg(accent.map(i=>v.columns[v.grid[i]][i])),
      distractorDE:q(v.columns[v.grid[distractor]][distractor]),
    }]))});console.error('synthetic phase '+phase);
  }
  for(const f of photos){
    const {rgba,w,h}=realPhoto(f,process.argv[2]);
    for(const [boards,cap] of [[1,8],[1,12],[4,12]]){
      const {gridW,gridH,boards:made}=largestGridWithinBoards(w,h,boards,12,128);
      assert.ok(made<=boards);const src=resampleLinear(rgba,w,h,gridW,gridH);
      real.push({id:f.id,hash:f.sha256,gridW,gridH,boards,cap,results:strip(solve(src,gridW,gridH,cap))});
      console.error(f.id+' '+made+' boards / '+cap);
      if(boards===1&&cap===8&&f.id==='night'){
        const stock=Int16Array.from({length:n},(_,i)=>i%13===0?0:-1);
        legal.push({id:f.id,unavailable:Array.from(stock,(x,i)=>x===0?i:null).filter(i=>i!==null),
          results:strip(solve(src,gridW,gridH,cap,stock))});
      }
    }
  }
  const decisions={gain:.30,nearPenalty:.25,farPenalty:.10,edgeDrop:.015,singleIncrease:.01,qualified:9,
    severeFar:.30,severeEdge:.035,severeSingle:.02};
  const summary=methods.slice(1).map(method=>{
    const differences=real.map(({id,boards,cap,results:r})=>{
      const result=r[method],base=r.production;
      return {id,boards,cap,rareGain:base.rareLocalDE===null?null:q(base.rareLocalDE-result.rareLocalDE),
        near:q(result.nearDE-base.nearDE),far:q(result.farDE-base.farDE),edge:q(result.edgeF1-base.edgeF1),physical:q(result.physicalRate-base.physicalRate)};
    });
    const good=differences.filter(d=>d.rareGain!==null&&d.rareGain>=decisions.gain&&d.near<=decisions.nearPenalty&&d.far<=decisions.farPenalty&&d.edge>=-decisions.edgeDrop&&d.physical<=decisions.singleIncrease);
    const severe=differences.filter(d=>d.far>decisions.severeFar||d.edge<-decisions.severeEdge||d.physical>decisions.severeSingle);
    const values=differences.map(d=>d.rareGain).filter(x=>x!==null);
    return {method,qualified:good.length,severe:severe.length,medianRareGain:values.length?med(values):null,good,severeCases:severe};
  });
  fs.writeFileSync(process.argv[3],JSON.stringify({node:process.version,decisions,summary,analytic,real,legal},null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));
}
main();
