'use strict';
const assert=require('node:assert/strict');
const {gridDimensions,boardPlan,largestGridWithinBoards}=require('../public/js/board-plan.js');
assert.deepEqual(gridDimensions(384,384,48),{gridW:48,gridH:48});
assert.deepEqual(boardPlan(29,29),{gridW:29,gridH:29,across:1,down:1,boards:1,maxBeads:841});
assert.equal(boardPlan(29,30).boards,2);
assert.equal(boardPlan(30,30).boards,4);
assert.deepEqual(largestGridWithinBoards(384,384,1,8,128),boardPlan(29,29));
assert.deepEqual(largestGridWithinBoards(400,100,4,8,128),boardPlan(116,29));
assert.deepEqual(largestGridWithinBoards(100,400,4,8,128),boardPlan(29,116));
assert.equal(largestGridWithinBoards(100,400,1,8,128),null);
assert.equal(largestGridWithinBoards(384,384,9,8,40).gridW,40);
// Exhaustive cross-check of the search boundary across aspect ratios and budgets.
for(const w of [1,23,100,271]){
  for(const h of [1,20,100,250]){
    for(const budget of [1,4,9,20]){
      let last=null;
      for(let columns=8;columns<=128;columns++){
        const {gridW,gridH}=gridDimensions(w,h,columns);
        const candidate=boardPlan(gridW,gridH);
        if(candidate.boards<=budget)last=candidate;
      }
      assert.deepEqual(largestGridWithinBoards(w,h,budget,8,128),last);
    }
  }
}
