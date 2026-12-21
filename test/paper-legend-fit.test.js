'use strict';
const assert=require('node:assert/strict');
const {buildPatternPDF}=require('../public/js/pdfwriter.js');
const {pdfPageStreams}=require('./pdf-structure.js');
const cells=b=>[...b.matchAll(/\bTm \((\d+)\) Tj/g)].map(m=>m[0]);
const legend=b=>[...b.matchAll(/BT \/F1 8\.5 Tf ([\d.]+) ([\d.]+) Td \((\d+)  ([A-Z0-9 ]+) x (\d+)\) Tj/g)]
 .map(m=>({x:+m[1],y:+m[2],key:+m[3],code:m[4],count:+m[5]}));
const board=ops=>ops[1];
function options(n,paperFormat='letter',code=i=>'C'+i){
  return {name:'Paper legend fit',gridW:29,gridH:29,data:Int32Array.from({length:841},(_,i)=>i%n),
   palette:Array.from({length:n},(_,i)=>({hex:'#923851',code:code(i+1)})),paperInk:'mono',paperPitchMm:6,paperFormat,deflate:null};
}
async function get(params){return pdfPageStreams(await buildPatternPDF(params));}
function verifyPhysical(mono,color,params){
 const p=board(mono),q=board(color);
 assert.deepEqual(cells(p),cells(q),'every exact cell index and vector location stays the same');
 assert.equal(cells(p).length,841);
 const f=b=>b.match(/0\.20 G 0\.80 w [\d.]+ 36 m [\d.]+ 36 l S/)[0];
 assert.equal(f(p),f(q),'unchanged exact printed ruler');
 assert.equal(mono[0].includes('Actual size / 100%'),true);
 assert.equal(mono.filter(p=>p.includes(' - cols ')).length,1);
 const measured=legend(p),keys=new Map(legend(mono[0]).map(g=>[g.key,g.code]));
 assert.equal(keys.size,params.palette.length);
 assert.equal(measured.length,params.palette.length);
 assert.equal(new Set(measured.map(g=>g.x)).size,5);
 assert.equal(measured.reduce((n,g)=>n+g.count,0),841);
 assert.ok(measured.every(g=>g.code===keys.get(g.key)&&g.x>=40&&g.y>=40));
 assert.ok(measured.every(g=>{
  const w=params.paperFormat==='a4'?595:612;
  // Independent advances for C, digits, the literal multiplication x and
  // spaces in these controls; no call to the production width bound.
  const width=[...`${g.key}  ${g.code} x ${g.count}`].reduce((n,c)=>n+(c==='C'?.722:c==='x'?.500:c===' '?.278:.556),0)*8.5;
  const neighbor=measured.find(h=>h.y===g.y&&h.x>g.x);
  return g.x+width+8<=(neighbor?.x??w-40);
 }),'independent bound gives visible gutter before the next column');
}
async function main(){
 for(const [n,paper] of [[42,'letter'],[62,'a4']]){
  const params=options(n,paper),mono=await get(params),color=await get({...params,paperInk:'color'});
  assert.equal(color.length,3);assert.match(color[2],/LEGEND \\\(continued\\\)/);
  assert.equal(mono.length,2);verifyPhysical(mono,color,params);
 }
 for(const a of [options(42,'letter',i=>'WWWWWWWWW A'+i),options(96),{...options(42),paperPitchMm:null},options(38)]){
  const p=await get(a);
  assert.equal(new Set(legend(board(p)).map(g=>g.x)).size,4,'leave generous columns when no safe page saving');
  assert.equal(p.slice(1).flatMap(legend).length,a.palette.length,'keep every material across normal or overflow sheets');
 }
 console.log('Legend fit: both paper sizes save a spare low-ink sheet at the same pitch/ruler and codes; wide or crowded labels and normal sheets keep the old structure.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
