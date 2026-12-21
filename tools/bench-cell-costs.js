'use strict';
/* Alternating exact-memo A/B within one build and process (no deployment).
   node tools/bench-cell-costs.js [official-photo.jpg ...] */
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
const path=require('node:path');
const {loadPhoto}=require('./bench-craft.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {byId}=require('../public/js/brands.js');
const {process:convert}=require('../public/js/pipeline.js');
const {resampleLinear}=require('../public/js/resample.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true));

function run(o,on){
  const start=performance.now();
  const result=convert({...o,crown:{memoCellCosts:on}});
  return {result,ms:performance.now()-start};
}
const values=[];
function compare(o,label){
  const off=[],on=[];
  for(let i=0;i<3;i++){
    let a,b;
    if(i%2){b=run(o,true);a=run(o,false)}
    else{a=run(o,false);b=run(o,true)}
    assert.ok(a.result.result.every((r,j)=>b.result.result[j]===r),label+' exact bead values');
    const {result:r0,...aMeta}=a.result,{result:r1,...bMeta}=b.result;
    assert.deepEqual(aMeta,bMeta,label+' exact diagnostics');
    assert.equal(r0.length,r1.length);
    off.push(a.ms);on.push(b.ms);
  }
  const med=vals=>+vals.sort((a,b)=>a-b)[1].toFixed(3);
  const row={label,size:o.gridW+'x'+o.gridH,cells:o.gridW*o.gridH,offMs:med(off),onMs:med(on)};
  values.push(row);console.error(row);
}
const base={mode:'perfect',pal,metric:'hellwig',phys:true,adaptive:true,dither:'fs',maxColors:12};
const seed=new Uint8ClampedArray(13*13*4);
for(let i=0;i<13*13;i++)seed.set([i%255,(2*i)%255,(3*i)%255,255],i*4);
for(const memo of [true,false])run({...base,gridW:13,gridH:13,src:seed},memo);
const paths=[path.join(__dirname,'..','public','assets','sample-earth.jpg'),...process.argv.slice(2)];
for(const [i,file] of paths.entries()){
  const label=path.parse(file).name,p=loadPhoto(label,file);
  const {gridW,gridH}=largestGridWithinBoards(p.w,p.h,1,12,128);
  compare({...base,src:resampleLinear(p.rgba,p.w,p.h,gridW,gridH),gridW,gridH},label);
  if(i===0)compare({...base,maxColors:0,src:resampleLinear(p.rgba,p.w,p.h,48,48),gridW:48,gridH:48},label+' default 48');
}
console.log(JSON.stringify(values,null,2));
