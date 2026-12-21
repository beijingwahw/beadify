'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {spec,controls,photograph}=require('./signed-edge-capacity.js'),{loadPhoto}=require('./bench-craft.js');
const {eff,prepare}=require('./bench-board-motif-reconstruction.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const sets={development:require('./contour-retry-holdout-photos.json'),confirmation:require('./signed-witness-holdout-photos.json')};
const sha=b=>createHash('sha256').update(b).digest('hex'),sum=a=>a.reduce((s,v)=>s+v,0);
function test(list,folder,label){
 const rows=[];
 for(const {id,file,sha256} of list){
  const f=path.join(folder,file);assert.equal(sha(fs.readFileSync(f)),sha256,id);
  const p=loadPhoto(id,f);
  for(let i=3;i<p.rgba.length;i+=4)assert.equal(p.rgba[i],255,'entire reference is an opaque photograph');
  for(const boardCap of [1,4])for(const maxColors of [12,24]){
   const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
   const {before,ref,stock}=prepare(p,w,h,maxColors),count=new Uint32Array(stock.length);
   for(const c of before)assert.ok(++count[c]<=stock[c]);
   const byBoard=photograph(before,ref.near,eff.LAB,w,h);
   assert.equal(byBoard.length,boards);
   const aggregate=Object.fromEntries(spec.thresholds.map(t=>{
    const vals=byBoard.map(b=>b.results[t]);
    return [t,{local:sum(vals.map(v=>v.local.length)),contention:sum(vals.map(v=>v.contention)),lower:sum(vals.map(v=>v.lower)),actualFails:sum(vals.map(v=>v.actualFails))}];
   }));
   const checked=sum(byBoard.map(b=>b.edges.length)),passes=aggregate[12].contention>=2;
   assert.ok(aggregate[12].lower<=checked&&aggregate[12].actualFails<=checked);
   const row={id,w,h,boards,boardCap,maxColors,checked,passes,aggregate,byBoard};
   rows.push(row);
   console.log(JSON.stringify({label,id,w,h,boardCap,maxColors,checked,...aggregate[12],passes}));
  }
 }
 const good=rows.filter(x=>x.passes),distinct=new Set(good.map(x=>x.id)).size;
 return {rows,summary:{cases:rows.length,photographs:list.length,checked:sum(rows.map(r=>r.checked)),
  localAt12:sum(rows.map(v=>v.aggregate[12].local)),contentionAt12:sum(rows.map(v=>v.aggregate[12].contention)),
  actualBadAt12:sum(rows.map(v=>v.aggregate[12].actualFails)),settingsWithContention:rows.filter(v=>v.aggregate[12].contention>0).length,
  passing:good.length,distinct,worthFollowup:good.length>=4&&distinct>=2}};
}
const control=controls(),[a,b,out]=process.argv.slice(2);
if(!a&&!b&&!out)console.log(JSON.stringify(control));
else{
 assert.ok(a&&b&&out,'usage: node tools/bench-signed-edge-capacity.js DEV_DIR CONFIRM_DIR RESULTS_JSON');
 assert.equal(new Set([...sets.development,...sets.confirmation].map(v=>v.sha256)).size,12);
 const development=test(sets.development,a,'development'),confirmation=test(sets.confirmation,b,'confirmation');
 fs.writeFileSync(out,JSON.stringify({spec,control,sets,development,confirmation},null,2)+'\n');
 console.log(JSON.stringify({development:development.summary,confirmation:confirmation.summary}));
}
