'use strict';
const assert=require('node:assert/strict');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {byId}=require('../public/js/brands.js');
const {process:convert}=require('../public/js/pipeline.js');
const {champion}=require('../public/js/perceptual.js');
const {adaptive}=require('../public/js/adaptive.js');

const w=13,h=11,pal=buildPaletteCtx(byId('mard').buildPalette(96,true));
const src=new Uint8ClampedArray(w*h*4);
for(let i=0;i<w*h;i++)src.set([(i*29)%200+30,(i*71)%200+30,(i*97)%200+30,i%19===0?0:255],4*i);
const common={src,gridW:w,gridH:h,pal,maxColors:8,metric:'hellwig'};
const seed=convert({...common,mode:'medium',dither:'none'}).result;
const second=convert({...common,mode:'perfect',dither:'fs'}).result;
const aliases={configured:seed,none:seed,bayer:seed,fs:second};
const clones=Object.fromEntries(Object.entries(aliases).map(([name,grid])=>[name,grid.slice()]));
let stepsA=0,stepsB=0;
const opts={rounds:1,sweeps:1,k:4,radius:1,passes:1};
const a=champion(aliases,src,pal,w,h,{...opts,onPhase:()=>stepsA++});
const b=champion(clones,src,pal,w,h,{...opts,onPhase:()=>stepsB++});
assert.deepEqual(a,b,'aliases must preserve the total field, winner, score, key and grid exactly');
assert.ok(stepsA<stepsB);
assert.deepEqual(adaptive(aliases,src,pal,w,h,{}),adaptive(clones,src,pal,w,h,{}),
  'region selection and every alias diagnostic are identical');

function run(mode,phys,stock){
  let starts=0,outer=0,inner=0;
  const r=convert({...common,mode,phys,stock,dither:'fs',adaptive:true,
    crown:{...opts,onPhase:()=>inner++},onPhase:phase=>{if(phase==='start')starts++;if(phase==='apex')outer++}});
  assert.ok(r.crown&&r.adaptive);
  assert.equal(outer,inner,'existing inner liveness arrives at the worker hook, too');
  assert.ok(outer>=1);
  for(let i=0;i<w*h;i++)assert.equal(r.result[i]===-1,src[4*i+3]===0);
  assert.ok(new Set(r.result.filter(v=>v>=0)).size<=8);
  return starts;
}
assert.equal(run('medium',false,null),2,'one parent + one equivalent flat-family solve');
assert.equal(run('basic',true,null),3,'one parent + one solve for each of two distinct spaces');
assert.equal(run('medium',true,pal.RGB.map((_,i)=>i%7===0?0:-1)),3);
assert.equal(run('perfect',true,null),9,'the four real dither variants remain distinct inputs in each space');
console.log('exact candidate aliases: preserved directed name/tie/score/output, limits and transparent holes; fewer work phases and forwarded liveness');
