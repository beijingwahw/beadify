'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {localSignedAudit,thresholds}=require('./local-signed-contours.js');
const {loadPhoto}=require('./bench-craft.js');
const {inventory}=require('./board-stock-swaps.js');
const {prepare,pal,eff}=require('./bench-board-motif-reconstruction.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {motifPresentation}=require('../public/js/guarded-motif-presentation.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {verifyGuardedProposal,stockForUnchangedMaterials,physicalRuns}=require('../public/js/guarded-beads-proof.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const groups={development:require('./symmetric-assembly-photos.json'),confirmation:require('./coarse-motif-confirmation-photos.json')};
const sha=b=>createHash('sha256').update(b).digest('hex');
const fixedAt=(w,h)=>{
 const a=new Uint8Array(w*h);
 for(let y=0;y<h;y+=29)for(let bx=0;bx<Math.ceil(w/29);bx++){
   if((y/29*Math.ceil(w/29)+bx)%2!==0)continue;
   a.fill(1,y*w+29*bx,y*w+Math.min(w,29*(bx+1)));
 }
 return a;
};
function synthetic(){
 const w=64,h=64,n=w*h,p=[[0,0,0],[1,1,1]],old=new Int32Array(n).fill(1),src=new Uint8ClampedArray(n*4);
 for(let y=2;y<h-3;y++)for(let x=20;x<w-2;x++)if((x-20)%6<3)old[y*w+x]=0;
 const start=9,end=17,y0=26,y1=29;
 for(let y=y0;y<y1;y++)for(let x=start;x<end;x++)old[y*w+x]=0;
 for(let i=0;i<n;i++){src.fill(old[i]*255,4*i,4*i+3);src[4*i+3]=255;}
 const shift=old.slice(),erased=old.slice();
 for(let y=y0;y<y1;y++){shift[y*w+start]=1;shift[y*w+end]=0;erased.fill(1,y*w+start,y*w+end);}
 const same=localSignedAudit(src,old,old,p,w,h),move=localSignedAudit(src,old,shift,p,w,h),lost=localSignedAudit(src,old,erased,p,w,h);
 const initial=compareGuardedContours(src,old,erased,p,w,h);
 assert.equal(same.candidates.length,0);assert.deepEqual(same.old,same.next);
 assert.equal(move.candidates.length,0,'same feature within an allowed one-peg registration shift');
 assert.ok(initial&&!initial.block&&initial.after>=.96);
 assert.ok(lost.candidates.some(x=>x.x<end&&x.x+x.size>start&&x.y<y1&&x.y+x.size>y0));
 assert.ok(lost.candidates.every(x=>x.x<end&&x.x+x.size>start&&x.y<y1&&x.y+x.size>y0),'long stripe content must not false alarm');
 return {lostStroke:{x:start,y:y0,w:end-start,h:y1-y0},same,move,lost,existingGlobal:initial};
}
function assertMaterial(seed,chart,w,h,stock,locked,frozen){
 assert.ok(stockForUnchangedMaterials(chart,stock,pal.LAB.length/3));
 assert.deepEqual(inventory(chart,w,h),inventory(frozen,w,h));
 assert.deepEqual(seed,frozen);
 for(let i=0;i<seed.length;i++)if(locked[i])assert.equal(chart[i],seed[i]);
}
function checkGroup(key,folder){
 const out=[];
 for(const f of groups[key]){
   const filename=path.join(folder,f.file);
   assert.equal(sha(fs.readFileSync(filename)),f.sha256,f.id);
   const photo=loadPhoto(f.id,filename);
   for(const boardCap of [1,4])for(const colorCap of [12,24]){
     const {gridW:w,gridH:h,boards}=largestGridWithinBoards(photo.w,photo.h,boardCap,12,128);
     const {src,before,stock}=prepare(photo,w,h,colorCap),locked=fixedAt(w,h),frozen=before.slice();
     const old=optimizeGuarded(before,src,eff.LIN,w,h,locked),current=motifPresentation(before,src,eff.LIN,w,h,locked,stock);
     const row={photo:f.id,hash:f.sha256,dimensions:[w,h],boardCap,boards,colorCap,locked:locked.reduce((a,b)=>a+b,0)};
     for(const [k,v] of [['legacy',old],['current',current]]){
       const reason=v.reason??null,g=v.grid;
       if(!g){row[k]={eligible:false,reason};continue;}
       assertMaterial(before,g,w,h,stock,locked,frozen);
       const proof=verifyGuardedProposal(before,g,w,h,locked,pal.LAB.length/3),global=compareGuardedContours(src,before,g,eff.LIN,w,h);
       const eligible=!!proof&&global?.block!==true;
       if(k==='current'){
         assert.ok(eligible&&global);
         const initial=physicalRuns(before,w,h);
         assert.ok(physicalRuns(g,w,h).every((q,i)=>q<=initial[i]));
       }
       row[k]={eligible,reason,global,proof,local:localSignedAudit(src,before,g,eff.LIN,w,h)};
     }
     out.push(row);
     console.log(JSON.stringify({group:key,id:f.id,boardCap,colorCap,eligible:row.current.eligible,alarms:row.current.local?.candidates.length??null,legacyAlarms:row.legacy.local?.candidates.length??null}));
   }
 }
 const collect=k=>{
   const audited=out.filter(x=>x[k].eligible),alarm=audited.filter(x=>x[k].local?.candidates.length>0);
   return {eligible:audited.length,flagged:alarm.length,scenes:[...new Set(alarm.map(a=>a.photo))]};
 };
 return {rows:out,summary:{cases:out.length,legacy:collect('legacy'),current:collect('current')}};
}
function main(){
 const tests=synthetic(),[a,b,out]=process.argv.slice(2);
 if(!a&&!b&&!out){console.log(JSON.stringify({tests}));return;}
 assert.ok(a&&b&&out,'usage: node tools/bench-local-signed-contours.js DEVELOPMENT CONFIRMATION OUTPUT');
 assert.equal(new Set(Object.values(groups).flat().map(x=>x.sha256)).size,12);
 const development=checkGroup('development',a),confirmation=checkGroup('confirmation',b);
 const priority=[development,confirmation].every(g=>g.summary.current.flagged>=3&&g.summary.current.scenes.length>=2);
 const result={tests,thresholds,development,confirmation,priority};
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,'local-signed-contours.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({development:development.summary,confirmation:confirmation.summary,priority}));
}
main();
