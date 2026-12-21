'use strict';
/* Research only: no app import or setting. Unoptimized incumbent matcher is
   intentionally common to all five experimental resampling branches. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
const {resampleLinear,resampleDominant,resampleNearest}=require('../public/js/resample.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const C=require('../public/js/colormath.js');
const PH=require('../public/js/physical.js');
const {process:convert}=require('../public/js/pipeline.js');
const {byId}=require('../public/js/brands.js');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure,percentile}=require('./photo-bench-metrics.js');
const fixtures=require('./workshop-photos.json');
const pal= C.buildPaletteCtx(byId('mard').buildPalette(96,true));
const effective=PH.effectiveCtx(pal,PH.params({}));
const linear=C.SRGB_LIN_LUT,lum=(a,b,c)=>.2126*linear[a]+.7152*linear[b]+.0722*linear[c];
const methods=['area','dominant','nearest','ungated','coherent'];
const photosBudgets=[1,4].flatMap(boards=>[12,24].map(colors=>({boards,colors})));
const q=n=>+n.toFixed(5);
const med=xs=>percentile(xs.slice().sort((a,b)=>a-b),.5);
function featureCells(base,fine,w,h){
  const cells=w*h,pol=new Int8Array(cells),mask=new Uint8Array(cells),delta=new Float64Array(4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const at=y*w+x,p=at*4,up=(y*w*4+x*2)*4;
    if(base[p+3]<230)continue;
    const l=lum(base[p],base[p+1],base[p+2]);
    let pos=0,neg=0,ok=true;
    for(let j=0;j<4;j++){
      const k=up+(j%2+(j>>1)*w*2)*4;
      if(fine[k+3]<230){ok=false;break}
      const d=delta[j]=lum(fine[k],fine[k+1],fine[k+2])-l;
      pos=Math.max(pos,d);neg=Math.max(neg,-d);
    }
    const peak=Math.max(pos,neg),small=Math.min(pos,neg);
    if(!ok||peak<.085||small>peak*.8)continue;
    let bits=0,n=0;const sign=pos>neg?1:-1;
    for(let j=0;j<4;j++)if(delta[j]*sign>=peak*.75){bits|=1<<j;n++}
    if(n&&n<=2){mask[at]=bits;pol[at]=sign}
  }
  return {mask,pol};
}
function selective(base,fine,w,h,feature,requireEdge){
  const {mask,pol}=feature,out=base.slice();let altered=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,m=mask[i],sign=pol[i];if(!m)continue;
    if(requireEdge&&!(
      x>0&&pol[i-1]===sign&&(((m&5)<<1)&mask[i-1])||
      x+1<w&&pol[i+1]===sign&&(((m&10)>>1)&mask[i+1])||
      y>0&&pol[i-w]===sign&&(((m&3)<<2)&mask[i-w])||
      y+1<h&&pol[i+w]===sign&&(((m&12)>>2)&mask[i+w])))continue;
    const here=(y*w*4+x*2)*4,p=i*4;
    let r=0,g=0,b=0,n=0;
    for(let j=0;j<4;j++)if(m&(1<<j)){
      const k=here+(j%2+(j>>1)*w*2)*4;
      r+=linear[fine[k]];g+=linear[fine[k+1]];b+=linear[fine[k+2]];n++;
    }
    out[p]=C.linearToSrgb255(.6*linear[base[p]]+.4*r/n);
    out[p+1]=C.linearToSrgb255(.6*linear[base[p+1]]+.4*g/n);
    out[p+2]=C.linearToSrgb255(.6*linear[base[p+2]]+.4*b/n);
    if(out[p]!==base[p]||out[p+1]!==base[p+1]||out[p+2]!==base[p+2])altered++;
  }
  return {data:out,altered};
}
function cases(input,w,h){
  const {rgba,sw,sh}=input,out={};
  const time=fn=>{const t=performance.now(),value=fn();return {data:value,sampleMs:q(performance.now()-t)}};
  out.area=time(()=>resampleLinear(rgba,sw,sh,w,h));
  out.dominant=time(()=>resampleDominant(rgba,sw,sh,w,h));
  out.nearest=time(()=>resampleNearest(rgba,sw,sh,w,h));
  const start=performance.now(),base=out.area.data,fine=resampleLinear(rgba,sw,sh,w*2,h*2),field=featureCells(base,fine,w,h);
  const prep=performance.now()-start+out.area.sampleMs;
  for(const name of ['ungated','coherent']){
    const t=performance.now(),z=selective(base,fine,w,h,field,name==='coherent');
    out[name]={...z,sampleMs:q(performance.now()-t+prep)};
  }
  return out;
}
function solve(input,w,h,cap){
  const start=performance.now();
  const {result}=convert({src:input,gridW:w,gridH:h,maxColors:cap,pal,phys:true,metric:'hellwig',clean:false,lutKey:'subcell:mard-96',mode:'perfect',dither:'fs',crown:true,adaptive:true});
  assert.ok(result.length===w*h&&result.every((v,i)=>Number.isInteger(v)&&v>=-1&&v<pal.LIN.length&&(v>=0)===(input[4*i+3]>=128)));
  assert.ok(new Set(result.filter(v=>v>=0)).size<=cap);
  return {result,solveMs:q(performance.now()-start)};
}
function photograph(row,folder){
  const file=row.repoFile?path.join(__dirname,'..',row.repoFile):path.join(folder,row.file);
  const hash=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if(hash!==row.sha256)throw new Error(row.id+' bytes changed: '+hash);
  const pic=loadPhoto(row.id,file);
  return {id:row.id,rgba:pic.rgba,sw:pic.w,sh:pic.h,sha256:hash};
}
function synthetic(axis,phase,light){
  const w=29,h=29,scale=10,sw=w*scale,sh=h*scale;
  const low=[22,34,49],high=[235,226,194],bg=light?low:high,fg=light?high:low;
  const rgba=new Uint8ClampedArray(sw*sh*4),coverage=new Uint16Array(w*h);
  for(let yy=0;yy<sh;yy++)for(let xx=0;xx<sw;xx++){
    const x=(xx+.5)/scale,y=(yy+.5)/scale,t=axis==='vertical'?y:x;
    const d=axis==='vertical'?x-14-phase:y-14-phase-axis*(x-14);
    const cell=t>=3&&t<26&&Math.abs(d)/Math.hypot(1,axis==='vertical'?0:axis)<.125;
    if(cell)coverage[(Math.floor(yy/scale))*w+Math.floor(xx/scale)]++;
    rgba.set(cell?[...fg,255]:[...bg,255],(yy*sw+xx)*4);
  }
  return {rgba,sw,sh,w,h,coverage,scale,bg,fg,id:`${axis}-${phase}-${light?'light':'dark'}`};
}
const nominal=byId('mard').buildPalette(96,true).map(p=>lum(...C.hexToRgb(p.hex)));
function analytic(original,grid){
  const base=lum(...original.bg),fg=lum(...original.fg);let hits=0,misses=0,falseHits=0,negatives=0;
  for(let i=0;i<grid.length;i++){
    const support=original.coverage[i]>=original.scale**2*.16;
    const detected=grid[i]>=0&&(nominal[grid[i]]-base)/(fg-base)>=.16;
    if(support){if(detected)hits++;else misses++}else{negatives++;if(detected)falseHits++}
  }
  assert.ok(hits+misses>0);
  return {f1:q(2*hits/(2*hits+misses+falseHits)),recall:q(hits/(hits+misses)),falsePositive:q(falseHits/negatives),hits,misses,falseHits};
}
function safety(){
  for(const transparent of [false,true]){
    const sw=80,sh=80,w=10,h=10,rgba=new Uint8ClampedArray(sw*sh*4);
    for(let i=0;i<sw*sh;i++)rgba.set([195,195,195,transparent&&i%sw<30?0:255],i*4);
    const straight=cases({rgba,sw,sh},w,h);
    assert.deepEqual(straight.coherent.data,straight.area.data,'flat or alpha-edge control unchanged');
    for(let y=0;y<4;y++)for(let x=0;x<4;x++)rgba.set([0,0,0,255],((y+40)*sw+x+40)*4);
    const spot=cases({rgba,sw,sh},w,h);
    assert.deepEqual(spot.coherent.data,spot.area.data,'a single unsupported dark impulse is not strengthened');
    assert.ok(spot.ungated.altered>0,'the ungated comparator does select the impulse');
    solve(spot.coherent.data,w,h,12);
  }
}
function main(){
  const folder=process.argv[2],dest=process.argv[3];
  if(!folder||!dest)throw new Error('usage: node tools/bench-coherent-subcell.js PHOTO_DIRECTORY OUTPUT_DIRECTORY');
  safety();const experiments=[],photoResults=[],examples=[];
  for(const axis of [0,.5,-.65,'vertical'])for(const phase of [.15,.42,.71])for(const light of [true,false]){
    const pic=synthetic(axis,phase,light),result={};
    for(const [label,sample] of Object.entries(cases(pic,pic.w,pic.h))){
      const z=solve(sample.data,pic.w,pic.h,12);
      result[label]={...analytic(pic,z.result),sampleMs:sample.sampleMs,solveMs:z.solveMs,changed:sample.altered??null};
    }
    experiments.push({id:pic.id,result});
    process.stderr.write('synthetic '+pic.id+'\n');
  }
  for(const f of fixtures){
    const pic=photograph(f,folder);
    for(const cap of photosBudgets){
      const plan=largestGridWithinBoards(pic.sw,pic.sh,cap.boards,12,128);
      assert.ok(plan.boards<=cap.boards);
      const {gridW:w,gridH:h}=plan,samples=cases(pic,w,h),ref=referenceOf(samples.area.data,w,h),result={},grids={};
      for(const [label,sample] of Object.entries(samples)){
        const z=solve(sample.data,w,h,cap.colors);grids[label]=Array.from(z.result);
        result[label]={...measure(ref,z.result,effective,cap.colors),sampleMs:sample.sampleMs,solveMs:z.solveMs,changed:sample.altered??null};
      }
      photoResults.push({id:pic.id,sha256:pic.sha256,cap,w,h,result});
      if(cap.boards===1&&cap.colors===12&&f.id!=='portrait')examples.push({id:pic.id,w,h,area:Buffer.from(samples.area.data).toString('base64'),grids});
      process.stderr.write(pic.id+' '+w+'x'+h+' '+JSON.stringify(cap)+'\n');
    }
  }
  const summaries=methods.map(method=>{
    const photo=photoResults.map(r=>r.result[method]),syn=experiments.map(r=>r.result[method]);
    const diff=photoResults.map(r=>Object.fromEntries(['nearDE','farDE','edgeF1','singleRate'].map(k=>[k,r.result[method][k]-r.result.area[k]])));
    return {method,synF1:q(med(syn.map(n=>n.f1))),synFpr:q(med(syn.map(n=>n.falsePositive))),photoF1:q(med(photo.map(n=>n.edgeF1))),
      matchedF1:q(med(diff.map(n=>n.edgeF1))),matchedNear:q(med(diff.map(n=>n.nearDE))),matchedFar:q(med(diff.map(n=>n.farDE))),
      qualified:diff.filter(d=>d.nearDE<=.25&&d.farDE<=.10&&d.edgeF1>=-.015&&d.singleRate<=.02).length,
      severe:diff.filter(d=>d.farDE>.40||d.edgeF1<-.08).length,sampleP50:q(med(photo.map(n=>n.sampleMs)))};
  });
  fs.mkdirSync(dest,{recursive:true});
  fs.writeFileSync(path.join(dest,'subcell.json'),JSON.stringify({node:process.version,cpu:os.cpus()[0]?.model,summaries,experiments,photoResults},null,2)+'\n');
  fs.writeFileSync(path.join(dest,'visual.json'),JSON.stringify({examples,colors:byId('mard').buildPalette(96,true).map(p=>p.hex)})+'\n');
  console.table(summaries);
}
if(require.main===module)main();
module.exports={featureCells,selective,safety,cases,solve,photograph,synthetic,analytic};
