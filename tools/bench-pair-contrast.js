'use strict';
/* Read-only photo inputs. Optional scratch report, no production route. */
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {execFileSync}=require('node:child_process');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {pairTargets,physicalSingles,gates,judge}=require('./pair-contrast.js');
const {process:convert}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const cases=require('./contrast-study-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const methods=['reference','checker','signed'];
const fmt=x=>+x.toFixed(6);
function config(src,w,h,cap){
  return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,dither:'fs',clean:false,lutKey:'contrast-study:mard-96'};
}
function main(){
  const folder=process.argv[2],out=process.argv[3];
  if(!folder||!out)throw new Error('usage: node tools/bench-pair-contrast.js FIXTURE_DIR OUT_DIR');
  const photos=cases.map(row=>{
    const f=path.join(folder,row.file),sha=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    if(sha!==row.sha256)throw new Error('fixture differs: '+row.id);
    return {row,...loadPhoto(row.id,f)};
  });
  const budgets=[1,4].flatMap(board=>[12,24].map(cap=>({board,cap}))),results=[],visuals=[];
  const warm=new Uint8ClampedArray(16*16*4);
  for(let i=0;i<256;i++)warm.set([i,255-i,(i*3)%256,255],4*i);
  convert(config(warm,16,16,12));
  for(const p of photos)for(const {board,cap} of budgets){
    const plan=largestGridWithinBoards(p.w,p.h,board,12,128);
    if(!plan||plan.boards>board)throw new Error('invalid hard board cap');
    const {gridW:w,gridH:h}=plan,target=resampleLinear(p.rgba,p.w,p.h,w,h),ref=referenceOf(target,w,h);
    const inputs={reference:{data:target,changed:0,pairs:0,maxMeanError:0,maxEncodedMeanError:0}};
    for(const name of methods.slice(1))inputs[name]=pairTargets(target,w,h,name);
    const grids={},times=Object.fromEntries(methods.map(n=>[n,[]]));
    for(let rep=0;rep<2;rep++)for(let m=0;m<methods.length;m++){
      const name=methods[(m+rep+results.length)%methods.length],t=performance.now();
      const result=convert(config(inputs[name].data,w,h,cap)).result;
      times[name].push(fmt(performance.now()-t));
      if(grids[name]&&(!grids[name].every((value,i)=>value===result[i])))throw new Error('non-deterministic solver');
      grids[name]=result;
    }
    const output={};
    for(const name of methods){
      const {pairs,changed,maxMeanError,maxEncodedMeanError}=inputs[name];
      output[name]={...measure(ref,grids[name],eff,cap),...physicalSingles(grids[name],w,h),
        targetPairs:pairs,targetCellsChanged:changed,targetMeanExactError:maxMeanError,targetMean8BitError:fmt(maxEncodedMeanError),solverMs:times[name]};
    }
    const compared=Object.fromEntries(methods.slice(1).map(name=>[name,judge(output.reference,output[name])]));
    results.push({photo:p.row.id,boardCap:board,actualBoards:plan.boards,colorCap:cap,w,h,output,compared});
    if(board===1&&cap===12)visuals.push({id:p.row.id,w,h,input:Buffer.from(target).toString('base64'),grids:Object.fromEntries(methods.map(name=>[name,Array.from(grids[name])]))});
    process.stderr.write(p.row.id+' '+w+'x'+h+' ≤'+board+' boards / '+cap+' colors: '+JSON.stringify(Object.fromEntries(methods.slice(1).map(n=>[n,compared[n].breakage])))+'\n');
  }
  const summary=Object.fromEntries(methods.slice(1).map(name=>{
    const cases=results.map(r=>r.compared[name]);
    const qualified=cases.filter(q=>q.qualified).length,material=cases.filter(q=>q.material).length;
    return [name,{cases:cases.length,qualified,material,defaultEligible:qualified>=gates.defaultMinimum&&material===0}];
  }));
  const runtime={node:process.version,pillow:execFileSync('python3',['-c','import PIL;print(PIL.__version__)'],{encoding:'utf8'}).trim(),cpu:os.cpus()[0]?.model,repeats:2};
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'pair-contrast-results.json'),JSON.stringify({gates,fixtures:photos.map(p=>({id:p.row.id,w:p.w,h:p.h,sha256:p.row.sha256})),runtime,summary,results},null,2)+'\n');
  fs.writeFileSync(path.join(out,'pair-contrast-grids.json'),JSON.stringify({palette:byId('mard').buildPalette(96,true).map(p=>p.hex),visuals})+'\n');
  console.table(summary);
}
main();
