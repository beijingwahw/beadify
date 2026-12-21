'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {resampleLinear}=require('../public/js/resample.js'),{capPhotoPixels}=require('../public/js/photo-prep.js');
const {compileOpaque}=require('../public/js/opaque-multigrid-area.js');
const read=bytes=>createHash('sha256').update(bytes).digest('hex');
const exact=(a,b)=>assert.deepEqual(a,b,'guarded compile versus incumbent every RGBA byte');
const dims=(sw,sh)=>[29,48,64,96,128].map(w=>[w,Math.max(1,Math.round(w*sh/sw))]);
const base=(src,w,h,targets)=>targets.map(([tw,th])=>resampleLinear(src,w,h,tw,th));
function synthetic(sw,sh,fn){
 const out=new Uint8ClampedArray(sw*sh*4);
 for(let i=0;i<sw*sh;i++)out.set(fn(i,sw,sh),4*i);
 return out;
}
function controls(){
 let sumFallback=0,total=0;
 const formats=[[2,2],[41,53],[57,41],[64,64],[257,133],[128,161],[2048,5],[7,2048],[249,249],[29,48]];
 const gen=seed=>()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed>>>24};
 for(const [w,h] of formats)for(let n=0;n<12;n++){
  const next=gen(10967+n);
  const input=synthetic(w,h,n===0?(i=>[i%2,1-i%2,i%2,255]):n===1?(()=>[171,160,2,255]):(()=>[next(),next(),next(),255]));
  const choices=[[1,1],[Math.min(w,29),Math.min(h,48)],[Math.ceil(w/2),Math.ceil(h/3)]];
  if(w*h<=60000)choices.push([w,h]);
  const result=compileOpaque(input,w,h,choices);
  assert.ok(result.grids,result.reason);exact(result.grids,base(input,w,h,choices));
  assert.ok(result.scratch<4.5*1048576);sumFallback+=result.fallback;total++;
 }
 assert.ok(sumFallback>0,'a genuine output byte-boundary fallback was exercised');
 const src=synthetic(4,4,()=>[104,84,255,255]);
 assert.equal(compileOpaque(src,4,4,[[2,2]],'dominant').reason,'unsupported sampling mode');
 assert.equal(compileOpaque(src,4,4,[[5,5]]).reason,'unsupported target');
 src[3]=254;assert.equal(compileOpaque(src,4,4,[[2,2]]).reason,'alpha');
 return {total,sumFallback};
}
function photo(file,sha){
 const decoded=execFileSync('python3',['-c','from PIL import Image,ImageOps; import sys,struct; im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGBA"); im.thumbnail((4096,4096),Image.Resampling.LANCZOS); sys.stdout.buffer.write(struct.pack("<II",*im.size)+im.tobytes())',file],{maxBuffer:70*1024*1024});
 assert.equal(read(fs.readFileSync(file)),sha);
 const sw=decoded.readUInt32LE(0),sh=decoded.readUInt32LE(4);
 return capPhotoPixels(new Uint8ClampedArray(decoded.buffer,decoded.byteOffset+8,decoded.byteLength-8),sw,sh);
}
function median(xs){const p=xs.slice().sort((a,b)=>a-b),i=p.length>>1;return p.length%2?p[i]:(p[i]+p[i-1])/2}
function main(){
 const [files,dest]=process.argv.slice(2),safety=controls();console.log('controls',safety);
 if(files==='--controls')return;
 assert.ok(files&&dest,'provide fixed public photo fixtures and output report destination');
 const proof=Object.fromEntries(require('./coarse-motif-confirmation-photos.json').map(x=>[x.file,x.sha256]));
 const choices=[['wide',path.join(files,'himalayas-original.jpg'),proof['himalayas-original.jpg']],
  ['tall',path.join(files,'earthrise-nasa-original.jpg'),proof['earthrise-nasa-original.jpg']],
  ['usda',path.join(files,'zinnia.jpg'),proof['zinnia.jpg']],
  ['earth',path.join(__dirname,'..','public','assets/sample-earth.jpg'),require('./workshop-photos.json').find(r=>r.id==='earth').sha256]];
 const reports=[];
 for(const [name,file,sha] of choices){
  const {data,w,h}=photo(file,sha),targets=dims(w,h),old=base(data,w,h,targets);
  const sanity=compileOpaque(data,w,h,targets);assert.ok(sanity.grids,sanity.reason);exact(sanity.grids,old);
  const samples=[[],[]];
  for(let i=0;i<8;i++)for(let slot=0;slot<2;slot++){
   const side=(i+slot)%2,t=performance.now();
   const answer=side?compileOpaque(data,w,h,targets).grids:base(data,w,h,targets);
   samples[side].push(performance.now()-t);exact(answer,old);
  }
  const oldMs=median(samples[0]),newMs=median(samples[1]),fraction=(oldMs-newMs)/oldMs;
  const report={name,sha,source:[w,h],targets,oldMs,newMs,fraction,samples,fallback:sanity.fallback,scratch:sanity.scratch,
   gridDigests:old.map(read),green:fraction>=.25&&sanity.scratch<4.5*1048576};
  console.log(JSON.stringify(report));reports.push(report);
 }
 fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,'opaque-multigrid-area.json'),JSON.stringify({node:process.version,safety,reports},null,2)+'\n');
}
if(require.main===module)main();
