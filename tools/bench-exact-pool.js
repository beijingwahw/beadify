'use strict';
/* Verify output and diagnostics against an unchanged checkout before comparing
   runtime. node tools/bench-exact-pool.js /path/to/baseline [photo.jpg ...] */
const {performance}=require('node:perf_hooks');
const path=require('node:path');
const assert=require('node:assert/strict');
const {loadPhoto}=require('./bench-craft.js');
const {byId}=require('../public/js/brands.js');
const CM=require('../public/js/colormath.js');
const {resampleLinear}=require('../public/js/resample.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const candidate=require('../public/js/pipeline.js').process;
const baselineDir=process.argv[2];
if(!baselineDir)throw new Error('pass the unchanged baseline checkout directory');
const baseline=require(path.resolve(baselineDir,'public','js','pipeline.js')).process;
const {createHash}=require('node:crypto');
const summary=xs=>+xs.sort((a,b)=>a-b)[Math.ceil(xs.length/2)-1].toFixed(2);
function run(solve,o){
  let raw=0,sweeps=0;
  const t=performance.now();
  const {result,...meta}=solve({...o,crown:{onPhase:()=>sweeps++},onPhase:phase=>{if(phase==='start')raw++}});
  return {ms:performance.now()-t,result,meta,raw,sweeps};
}
function compare(label,o,reps){
  const times={before:[],after:[]};let a,b;
  for(let i=0;i<reps;i++){
    if(i%2){b=run(candidate,o);a=run(baseline,o)}
    else{a=run(baseline,o);b=run(candidate,o)}
    const unequal=a.result.findIndex((v,i)=>v!==b.result[i]);
    assert.equal(unequal,-1,label+' exact grid');
    assert.deepEqual(b.meta,a.meta,label+' exact metrics, strategy labels and cleanup metadata');
    times.before.push(a.ms);times.after.push(b.ms);
  }
  return {photo:label,mode:o.mode,size:o.gridW+'x'+o.gridH,
    beforeMs:summary(times.before),afterMs:summary(times.after),rawBefore:a.raw,rawAfter:b.raw,
    sweepsBefore:a.sweeps,sweepsAfter:b.sweeps,
    digest:createHash('sha256').update(Buffer.from(b.result.buffer)).digest('hex').slice(0,12)};
}
const mard=CM.buildPaletteCtx(byId('mard').buildPalette(96,true));
const opts={metric:'hellwig',phys:true,adaptive:true,pal:mard,maxColors:12,dither:'fs'};
const warm=new Uint8ClampedArray(13*13*4);
for(let i=0;i<warm.length;i+=4)warm.set([i%255,3*i%255,5*i%255,255],i);
for(const solve of [baseline,candidate])run(solve,{...opts,mode:'perfect',gridW:13,gridH:13,src:warm});
const photos=[path.join(__dirname,'..','public','assets','sample-earth.jpg'),...process.argv.slice(3)];
const rows=[];
for(const file of photos){
  const name=path.parse(file).name,p=loadPhoto(name,file),{gridW,gridH}=largestGridWithinBoards(p.w,p.h,1,12,128);
  const src=resampleLinear(p.rgba,p.w,p.h,gridW,gridH);
  for(const mode of ['basic','medium','perfect']){
    const r=compare(name,{...opts,mode,gridW,gridH,src},3);rows.push(r);
    process.stderr.write(name+' '+mode+' '+r.beforeMs+' → '+r.afterMs+' ms\n');
  }
}
const palette=CM.buildPaletteCtx(byId('mix:mard+manman+youken+coco').buildPalette(192,true));
const alpha=new Uint8ClampedArray(warm);
for(let i=0;i<alpha.length;i+=12)alpha[i+3]=0;
for(const stock of [null,palette.RGB.map((_,i)=>i%11===0?0:-1)]){
  for(const mode of ['basic','medium','perfect']){
    rows.push(compare(stock?'transparent-stock':'transparent-mix',
      {...opts,src:alpha,gridW:13,gridH:13,pal:palette,mode,stock,clean:'contour',maxColors:stock?8:0,lutCache:{},lutKey:'ab'},1));
  }
}
console.log(JSON.stringify(rows,null,2));
