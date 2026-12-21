'use strict';
const assert=require('node:assert/strict');
const {buildPatternPDF}=require('../public/js/pdfwriter.js');
const {replacementBoards}=require('../public/js/cell-edit.js');
const streams=bytes=>[...Buffer.from(bytes).toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)].map(m=>m[1]);
const assertBoxes=(bytes,n)=>assert.equal([...Buffer.from(bytes).toString('latin1').matchAll(/\/MediaBox \[0 0 612 792\]/g)].length,n);
const input={name:'replacement fixture',gridW:48,gridH:48,paperFormat:'letter',paperInk:'mono',paperPitchMm:6,deflate:null,
  palette:Array.from({length:160},(_,i)=>({code:'MARD '+(i+1),hex:i%2?'#ffffff':'#23212b'})),
  data:Int32Array.from({length:2304},(_,i)=>i%7===0?-1:i%160)};
async function main(){
  const full=await buildPatternPDF(input),every=streams(full);
  const chosen=[4,1],split=await buildPatternPDF({...input,boardSubset:chosen}),pages=streams(split);
  assert.ok(every.length>5,'at least one real physical-pitch legend wraps');
  assert.ok(pages.length<every.length);
  assertBoxes(split,pages.length);
  assert.match(pages[0],/REPLACEMENT PAGES ONLY/);
  assert.equal(pages[0],every[0].replace('Match each cell number to the color code in this legend.','REPLACEMENT PAGES ONLY - use with your most recent full PDF.'));
  let take=true;
  const need=every.slice(1).filter(page=>{
    const hit=/Td \(BOARD (\d+)\/4 - cols/.exec(page);
    if(hit)take=chosen.includes(+hit[1]);
    return take;
  });
  assert.deepEqual(pages.slice(1),need,'full legend, including any continuations, and all selected original board streams exactly');
  assert.match(pages.join('\n'),/6\.00 mm \/ 100%/);
  for(const n of [[],[0],[5],[1,1],null,1,['1']])await assert.rejects(buildPatternPDF({...input,boardSubset:n}),/invalid replacement/);
  const small=new Int32Array(64).fill(2);small[0]=0;small[1]=1;small[24]=1;
  assert.deepEqual(replacementBoards(small,small.slice(),8,8,4,3),[]);
  const ordinary=small.slice();ordinary[24]=-1;
  assert.deepEqual(replacementBoards(small,ordinary,8,8,4,3),[1]);
  ordinary[63]=-1;assert.deepEqual(replacementBoards(small,ordinary,8,8,4,3),[1,4]);
  ordinary[0]=-1;assert.deepEqual(replacementBoards(small,ordinary,8,8,4,3),[1,2,3,4],'drop a key and update even physically untouched boards with shifted digits');
  console.log('Replacement PDF: exact full legend and only original chosen page streams, real continuation pages retained, Letter 6mm and mono unchanged, empty/foreign selections rejected.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
