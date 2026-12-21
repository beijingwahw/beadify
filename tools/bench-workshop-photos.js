'use strict';
/* Reproducible independent photo benchmark; inputs are external, no network
   or browser required. See docs/workshop-photo-benchmark.md. */
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const B=require('../public/js/brands.js');
const CM=require('../public/js/colormath.js');
const PH=require('../public/js/physical.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {resampleLinear}=require('../public/js/resample.js');
const {process:convert}=require('../public/js/pipeline.js');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure,percentile}=require('./photo-bench-metrics.js');
const fixtures=require('./workshop-photos.json');
const catalog=B.byId('mard').buildPalette(96,true);
const pal=CM.buildPaletteCtx(catalog),effective=PH.effectiveCtx(pal,PH.params({}));

const methods={
  'no-diffusion':{mode:'perfect',dither:'none',crown:false,adaptive:false},
  'fs-family':{mode:'perfect',dither:'fs',crown:false,adaptive:false},
  'ordered-bayer':{mode:'perfect',dither:'bayer',crown:false,adaptive:false},
  'blue-mask':{mode:'perfect',dither:'blue',crown:false,adaptive:false},
  medium:{mode:'medium',dither:'fs',crown:true,adaptive:true},
  basic:{mode:'basic',dither:'fs',crown:true,adaptive:true},
  'medium-direct':{mode:'medium',dither:'fs',crown:false,adaptive:false},
  'basic-direct':{mode:'basic',dither:'fs',crown:false,adaptive:false},
  'adaptive-only':{mode:'perfect',dither:'fs',crown:false,adaptive:true},
  workbench:{mode:'perfect',dither:'fs',crown:true,adaptive:true},
  'workbench-few-singles':{mode:'perfect',dither:'fs',crown:true,adaptive:true,clean:'contour'}
};
const Q=n=>+n.toFixed(3);
function loadFixtures(folder,only){
  return fixtures.filter(f=>!only||only.includes(f.id)).map(f=>{
    const file=f.repoFile?path.join(__dirname,'..',f.repoFile):path.join(folder,f.file);
    const hash=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if(hash!==f.sha256)throw new Error(f.id+' fixture changed (SHA-256 '+hash+')');
    return {entry:f,...loadPhoto(f.id,file)};
  });
}
function options(src,gridW,gridH,maxColors,method){
  return {src,gridW,gridH,maxColors,pal,phys:true,metric:'hellwig',clean:false,lutKey:'workshop-photo:mard-96',...method};
}

function benchmark(photos,budgets,reps,images=false){
  const results=[],sheets=[];
  const warm=new Uint8ClampedArray(24*24*4);
  for(let y=0;y<24;y++)for(let x=0;x<24;x++)warm.set([x*11,y*11,(x+y)*5,255],4*(y*24+x));
  const names=Object.keys(methods);
  for(const method of Object.values(methods))convert(options(warm,24,24,12,method));
  for(const p of photos)for(const {boards,budget} of budgets){
    const plan=largestGridWithinBoards(p.w,p.h,boards,12,128);
    if(!plan||plan.boards>boards)throw new Error('fixture cannot meet the fixed board ceiling: '+p.entry.id);
    const {gridW:w,gridH:h}=plan;
    const start=performance.now(),target=resampleLinear(p.rgba,p.w,p.h,w,h),resampleMs=Q(performance.now()-start);
    const ref=referenceOf(target,w,h),rows={};
    const variants=Object.fromEntries(names.map(name=>[name,{times:[],grid:null}]));
    for(let r=0;r<reps;r++)for(let i=0;i<names.length;i++){
      const name=names[(i+r*3)%names.length],mode=options(target,w,h,budget,methods[name]);
      const t=performance.now(),grid=convert(mode).result;
      const variant=variants[name];variant.times.push(performance.now()-t);
      if(variant.grid&&!grid.every((v,k)=>v===variant.grid[k]))throw new Error('nondeterministic chart in '+name);
      variant.grid=grid;
    }
    for(const name of names){
      const variant=variants[name],times=variant.times.sort((a,b)=>a-b);
      rows[name]={...measure(ref,variant.grid,effective,budget),encodeMsP50:Q(percentile(times,.5)),encodeMsP90:Q(percentile(times,.9))};
    }
    results.push({id:p.entry.id,class:p.entry.class,boardLimit:boards,actualBoards:plan.boards,colorLimit:budget,
      dims:[w,h],resampleMs,sourceL10_50_90:ref.light,methods:rows});
    if(images&&boards===1&&budget===12)sheets.push({entry:p.entry,w,h,source:Buffer.from(target).toString('base64'),
      grids:Object.fromEntries(names.map(name=>[name,Array.from(variants[name].grid)]))});
    process.stderr.write(p.entry.id+' '+w+'x'+h+' ≤'+boards+' boards / ≤'+budget+' colors complete\n');
  }
  return {results,sheets};
}
function table(results){
  const fields=['nearDE','nearP95','farDE','farP95','edgeF1','edgeRecall','edgePrecision','edgeBias','singleRate','encodeMsP50','encodeMsP90'];
  const med=xs=>percentile(xs.sort((a,b)=>a-b),.5);
  return Object.keys(methods).map(name=>{
    const m=results.map(c=>c.methods[name]);
    return {method:name,...Object.fromEntries(fields.map(k=>[k,med(m.map(x=>x[k]))])),
      avgColors:Q(m.reduce((n,v)=>n+v.colors,0)/m.length)};
  });
}
function main(){
  const args=process.argv.slice(2),find=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
  const folder=find('--fixtures')||'.',out=find('--out'),quick=args.includes('--quick');
  const only=find('--only')?.split(',');
  const reps=Number(find('--reps')||(quick?1:3));
  if(!Number.isInteger(reps)||reps<1||reps>12)throw new Error('--reps must be 1–12');
  const budgets=quick?[{boards:1,budget:12}]:
    [1,4].flatMap(boards=>[12,24].map(budget=>({boards,budget})));
  const photos=loadFixtures(folder,only);
  if(!photos.length)throw new Error('no eligible photos');
  const p=benchmark(photos,budgets,reps,args.includes('--visual'));
  const report={fixtureHashes:photos.map(x=>({id:x.entry.id,sha256:x.entry.sha256,width:x.w,height:x.h})),
    runtime:{cpu:os.cpus()[0]?.model,node:process.version,platform:process.platform,arch:process.arch,reps,
      pillow:execFileSync('python3',['-c','import PIL;print(PIL.__version__)'],{encoding:'utf8'}).trim()},
    budgets,median:table(p.results),results:p.results};
  console.table(report.median);
  if(out){
    fs.mkdirSync(out,{recursive:true});
    fs.writeFileSync(path.join(out,'workshop-results.json'),JSON.stringify(report,null,2)+'\n');
    const metrics=Object.keys(p.results[0].methods.workbench);
    const csv=['photo,boardCap,usedBoards,colorCap,w,h,method,'+metrics.join(',')];
    for(const row of p.results)for(const [method,m] of Object.entries(row.methods)){
      csv.push([row.id,row.boardLimit,row.actualBoards,row.colorLimit,...row.dims,method,...metrics.map(k=>m[k])].join(','));
    }
    fs.writeFileSync(path.join(out,'workshop-results.csv'),csv.join('\n')+'\n');
    if(p.sheets.length)fs.writeFileSync(path.join(out,'workshop-visual.json'),JSON.stringify({palette:catalog.map(p=>p.hex),sheets:p.sheets})+'\n');
  }
}
if(require.main===module)main();
