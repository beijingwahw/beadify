'use strict';
const assert=require('node:assert/strict');
const {boardSupply}=require('../public/js/assembly-supply.js');
const {boardTiles}=require('../public/js/board-plan.js');
const {patternColorKeys}=require('../public/js/pattern-color-keys.js');
const {rowBit}=require('../public/js/assembly-progress.js');
const w=58,h=31,grid=new Int32Array(w*h).fill(-1);
for(const [r,c,col] of [[0,0,8],[0,1,2],[2,0,8],[28,3,2],[28,4,4],[0,29,2],[29,57,8],[30,57,8]])
  grid[r*w+c]=col;
const keys=patternColorKeys(grid);
const board=boardTiles(w,h);
const current=boardSupply(grid,w,board[0],rowBit(0)|rowBit(28),keys);
assert.deepEqual(current,{total:1,rows:1,planned:3,colors:[{idx:8,count:1,key:3}]});
assert.deepEqual(boardSupply(grid,w,board[1],0,keys),{total:1,rows:1,planned:1,colors:[{idx:2,count:1,key:1}]});
assert.deepEqual(boardSupply(grid,w,board[2],0,keys),{total:0,rows:0,planned:0,colors:[]});
assert.deepEqual(boardSupply(grid,w,board[3],rowBit(1),keys),{total:1,rows:1,planned:2,colors:[{idx:8,count:1,key:3}]});
assert.equal(board.reduce((n,b)=>n+boardSupply(grid,w,b,0,keys).total,0),grid.filter(x=>x>=0).length,'all board bins reconcile to the chart');
assert.throws(()=>boardSupply(grid,w,{...board[0],colStart:1.5},0,keys),RangeError);
console.log('board supply: retained rows, partial tiles, clear boards and shared printed color numbers reconcile to exact counts.');
