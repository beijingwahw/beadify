'use strict';
const assert=require('node:assert/strict');
const {patternColorKeys,labelInk,rowPegs,needsDarkPegBoundary}=require('../public/js/pattern-color-keys.js');
const {srgbToLinear}=require('../public/js/colormath.js');
const set=patternColorKeys(new Int32Array([12,12,-1,0,1005,4]),96);
assert.deepEqual([...set],[[0,1],[4,2],[12,3]],'same numeric index order as the existing printed legend');
const data=new Int32Array(58*4).fill(-1);
data[58+29]=12;data[58+32]=4;data[58+34]=0;
const pegs=rowPegs(data,58,{rowStart:1,colStart:29,rows:2,cols:6},0,set);
assert.deepEqual(pegs.map(p=>[p.column,p.key]),[[1,3],[2,null],[3,null],[4,2],[5,null],[6,1]],'partial board gets independent coordinates and does not shift past blank pegs');
assert.deepEqual(rowPegs(data,58,{rowStart:1,colStart:29,rows:2,cols:6},2,set),[]);
let min=Infinity;
for(let r=0;r<256;r+=7)for(let g=0;g<256;g+=7)for(let b=0;b<256;b+=7){
  const hex='#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');
  const y=.2126*srgbToLinear(r)+.7152*srgbToLinear(g)+.0722*srgbToLinear(b);
  const contrast=labelInk(hex)==='#fff'?1.05/(y+.05):(y+.05)/.05;
  min=Math.min(min,contrast);
}
assert.ok(min>=4.5,'each tested fill has numeric foreground contrast >=4.5:1');
assert.equal(needsDarkPegBoundary('#000000'),true);
assert.equal(needsDarkPegBoundary('#0a0908'),true,'the guide’s dark surface is indistinguishable from itself');
assert.equal(needsDarkPegBoundary('#887e71'),false,'the neutral frame and ordinary light materials do not need the visibility edge');
assert.equal(needsDarkPegBoundary('#ffffff'),false);
console.log('printed and screen indexing: shared keys and untouched empty slots; minimum foreground contrast '+min.toFixed(3)+':1 across 50,653 shades.');
