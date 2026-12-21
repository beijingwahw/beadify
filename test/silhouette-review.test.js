'use strict';
const assert=require('node:assert/strict');
const CM=require('../public/js/colormath.js');
const R=require('../public/js/resample.js');
const S=require('../public/js/silhouette-review.js');
const B=require('../tools/bench-silhouette.js');
const {alphaOf}=require('../public/js/silhouette-analysis.js');

for(const [sw,sh,w,h] of [[11,7,5,4],[5,3,20,7],[12,14,12,14],[7,8,29,29]]){
  const rgba=new Uint8ClampedArray(sw*sh*4).map((_,i)=>(i*97+11)%256);
  assert.deepEqual(S.sampleAlpha(rgba,sw,sh,w,h),alphaOf(R.resampleLinear(rgba,sw,sh,w,h)));
}
const aperture=B.shapes.find(([n])=>n==='thin-aperture')[1];
const fixture=B.synthetic('aperture',aperture,29,29,0);
const src=R.resampleLinear(fixture.rgba,fixture.w,fixture.h,29,29);
const result=Int32Array.from(alphaOf(src),a=>a<128?-1:0);
const pal=CM.buildPaletteCtx([{code:'A',hex:'#886644'}]);
const job={source:fixture.rgba,sw:fixture.w,sh:fixture.h,src,result,w:29,h:29,lab:pal.LAB};
const note=S.proposeSilhouetteReview(job);
assert.equal(note.reason,null);
assert.deepEqual(note.before,[1,0]);assert.deepEqual(note.after,[1,1]);
assert.equal(note.removed,8);assert.equal(note.added,0);
assert.equal(note.grid.filter(x=>x>=0).length,318);
assert.equal(result.filter(x=>x>=0).length,326,'the proposal does not mutate live data');
const edited=Int32Array.from(result);edited[0]=0;
assert.equal(S.proposeSilhouetteReview({...job,result:edited}).reason,'edited-occupancy');
assert.equal(S.proposeSilhouetteReview({...job,src:new Uint8ClampedArray(src.length).fill(255)}).reason,'not-available');
console.log('silhouette review: exact alpha-only prior, opt-in constraints, fully unchanged baseline and a useful undoable preview.');
