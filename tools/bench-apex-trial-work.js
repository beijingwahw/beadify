'use strict';
/* Same-process alternating exact A/B against an unchanged local checkout. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {loadPhoto}=require('./bench-craft.js');
const CM=require('../public/js/colormath.js');
const {resampleLinear}=require('../public/js/resample.js');
const {byId}=require('../public/js/brands.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const base=process.argv[2]&&path.resolve(process.argv[2]);
if(!base)throw Error('usage: node tools/bench-apex-trial-work.js ORIGINAL_CHECKOUT [PHOTO ...]');
const before=require(path.join(base,'public/js/pipeline.js')).process,after=require('../public/js/pipeline.js').process;
const oldApex=require(path.join(base,'public/js/apex.js')).apex,newApex=require('../public/js/apex.js').apex;
const pal=CM.buildPaletteCtx(byId('mard').buildPalette(96,true));
const root=path.resolve(__dirname,'..'),extras=process.argv.slice(3);
const onlyExtras=process.env.BEADIFY_APEX_EXTRAS_ONLY==='1';
const paths=onlyExtras?extras:[path.join(root,'public/assets/sample-earth.jpg'),...extras];
assert.ok(paths.length,'provide at least one photo');
let rng=157;
const r=()=>{rng=(Math.imul(1103515245,rng)+12345)>>>0;return rng>>>18};
for(const [w,h] of [[1,1],[1,2],[2,2],[1,5],[3,3],[6,2],[7,8],[9,13],[29,5],[33,22]]){
  for(const n of [4,16])for(const offset of [0,1,2]){
    const data=new Uint8ClampedArray(w*h*4),seed=new Int32Array(w*h);
    for(let i=0;i<w*h;i++){const a=(i+offset)%7?255:0;data.set([r()%256,r()%256,r()%256,a],4*i);seed[i]=a?r()%n:-1}
    const o={colors:Array.from({length:n},(_,i)=>i),k:5,sweeps:2,passes:2,rounds:2};
    assert.deepEqual(newApex(seed,data,pal,w,h,o),oldApex(seed,data,pal,w,h,o),w+'×'+h+' exact labels, reports, tiers, geometry aliasing and alpha case '+offset);
  }
}
let exactSyntheticCases=60;
if(process.env.BEADIFY_APEX_EXTENDED==='1'){
  for(let q=0;q<180;q++){
    const w=1+r()%19,h=1+r()%19,n=2+r()%24;
    const colors=q%5?Array.from({length:n},(_,i)=>(i*7+q)%96):null;
    const data=new Uint8ClampedArray(w*h*4),seed=new Int32Array(w*h);
    for(let i=0;i<w*h;i++){
      const a=[0,63,127,128,182,255,255,255][r()%8];
      data.set([r()%256,r()%256,r()%256,a],4*i);seed[i]=a>=128?(colors?colors[r()%n]:r()%96):-1;
    }
    const o={colors,k:1+r()%9,sweeps:1+r()%3,passes:1+r()%3,radius:1+r()%3,rounds:1+r()%3,polish:r()%4};
    assert.deepEqual(newApex(seed,data,pal,w,h,o),oldApex(seed,data,pal,w,h,o),'extended exact case '+q+' ('+w+'×'+h+')');
    exactSyntheticCases++;
  }
}
if(process.env.BEADIFY_APEX_SYNTHETIC_ONLY==='1'){
  console.log(JSON.stringify({node:process.version,exactSyntheticCases}));process.exit(0);
}
const shared={mode:'perfect',pal,metric:'hellwig',phys:true,crown:true,adaptive:true,dither:'fs',maxColors:12};
function run(fn,o){const start=performance.now(),result=fn(o);return {ms:performance.now()-start,result}}
const out=[];
function compare(label,o,reps){
  const a=[],b=[],pairs=[];
  for(let i=0;i<reps;i++){
    let v,z;
    if(i%2){z=run(after,o);v=run(before,o)}else{v=run(before,o);z=run(after,o)}
    assert.deepEqual(v.result,z.result,label+' exact grid, all diagnostics and scores');a.push(v.ms);b.push(z.ms);
    pairs.push({first:i%2?'candidate':'original',oldMs:+v.ms.toFixed(3),newMs:+z.ms.toFixed(3)});
  }
  const mid=ms=>[...ms].sort((x,y)=>x-y)[Math.floor(ms.length/2)];
  const rounded=x=>+x.toFixed(3);
  const row={label,dims:o.gridW+'x'+o.gridH,maxColors:o.maxColors,beforeMs:rounded(mid(a)),afterMs:rounded(mid(b)),
    ratio:rounded(mid(b)/mid(a)),pairs};
  out.push(row);console.error(JSON.stringify(row));
}
const quick=process.env.BEADIFY_APEX_QUICK==='1';
for(const [i,file] of paths.entries()){
  const label=path.parse(file).name,{rgba,w,h}=loadPhoto(label,file);
  const {gridW,gridH}=largestGridWithinBoards(w,h,1,12,128),small=resampleLinear(rgba,w,h,gridW,gridH);
  if(i===0&&!onlyExtras){
    run(before,{...shared,src:small,gridW,gridH});run(after,{...shared,src:small,gridW,gridH});
    compare(label+' / default 48', {...shared,src:resampleLinear(rgba,w,h,48,48),gridW:48,gridH:48,maxColors:0},quick?1:3);
  }
  compare(label+' / 1 board', {...shared,src:small,gridW,gridH},quick?1:5);
}
console.log(JSON.stringify({node:process.version,exactSyntheticCases,out},null,2));
