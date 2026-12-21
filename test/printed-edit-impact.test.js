'use strict';
const assert=require('node:assert/strict');
const {printEditImpact,printEditIndex}=require('../public/js/cell-edit.js');
const {patternColorKeys}=require('../public/js/pattern-color-keys.js');

function actualNumberedBoards(data,w,h,span,keys){
  const out=[];
  for(let top=0;top<h;top+=span)for(let left=0;left<w;left+=span){
    const labels=[];
    for(let y=top;y<Math.min(h,top+span);y++)for(let x=left;x<Math.min(w,left+span);x++)labels.push(keys.get(data[y*w+x])||0);
    out.push(labels.join(','));
  }
  return out;
}
const countsFor=data=>data.reduce((m,c)=>{if(c>=0)m.set(c,(m.get(c)||0)+1);return m},new Map());
let compared=0,state=13;
const random=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/0x100000000};
for(const [w,h,span] of [[1,29,29],[32,3,29],[33,61,29],[30,30,29],[6,9,3],[60,8,29]]){
  for(let trial=0;trial<13;trial++){
    const before=Int32Array.from({length:w*h},()=>random()<.61?-1:Math.floor(random()*8)*7);
    before[0]=6;before[before.length-1]=99;
    const counts=countsFor(before),old=patternColorKeys(before),index=printEditIndex(before,w,h,span);
    const previous=actualNumberedBoards(before,w,h,span,old);
    const candidates=[0,before.length-1,Math.floor(random()*before.length),Math.floor(random()*before.length)];
    for(const at of candidates)for(const to of [-1,6,99]){
      const copy=before.slice();if(copy[at]===to)continue;copy[at]=to;
      const keys=patternColorKeys(copy),expected=actualNumberedBoards(copy,w,h,span,keys);
      // No new colors can be entered in the actual correction interface.
      const shifted=[...old.keys()].filter(i=>keys.has(i)&&old.get(i)!==keys.get(i)).length;
      const boards=expected.flatMap((labels,i)=>labels!==previous[i]?[i+1]:[]);
      assert.deepEqual(printEditImpact(before,w,span,at,counts,old,index),{boards,shifted,total:expected.length});
      compared++;
    }
  }
}
console.log('numbered-cell paper impact matches actual changed board labels across '+compared+' partial-board, clear-peg and color-elimination edits');
