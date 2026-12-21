'use strict';
const assert=require('node:assert/strict');
const {boardTiles}=require('../public/js/board-plan.js');
const P=require('../public/js/assembly-progress.js');

const w=58,h=32,data=new Int32Array(w*h).fill(-1);
for(const [r,c] of [[0,0],[2,0],[2,1],[28,0],[1,29],[31,57]])data[r*w+c]=0;
const b=P.assemblyBoards(data,w,h);
assert.equal(b.length,4);
assert.deepEqual(b.map(x=>[x.index,x.rows,x.cols,x.occupied,x.beads]),[
  [0,29,29,1|4|2**28,4],[1,29,29,2,1],[2,3,29,0,0],[3,3,29,4,1],
]);
assert.deepEqual(boardTiles(w,h).map(x=>[x.br,x.bc,x.rowStart,x.colStart]),[[0,0,0,0],[0,1,0,29],[1,0,29,0],[1,1,29,29]]);
assert.equal(P.firstBuildRow(b[0],1),2);
assert.equal(P.firstBuildRow(b[2],0),0,'empty tiles remain inspectable');
assert.deepEqual(P.nextBuildRow(b,[1,0,0,0],0,0),{board:0,row:2});
assert.deepEqual(P.nextBuildRow(b,[1|4|2**28,2,0,0],1,1),{board:3,row:2},'fully transparent tile skipped');
assert.deepEqual(P.nextBuildRow(b,[0,2,0,4],3,2),{board:0,row:0},'jumping ahead leaves exact unfinished work behind');
assert.deepEqual(P.previousBuildRow(b,3,2),{board:1,row:1});
assert.equal(P.nextBuildRow(b,b.map(x=>x.occupied),3,2),null,'completion has a terminal state');
assert.deepEqual(P.validDone(b,[511,-1,5,'4',99]),[5,0,0,0],'only recorded rows within a valid tile count');
assert.equal(P.countRows(b[0].occupied),3);
// The same global row is two distinct physical rows on adjacent tiles.
const confirmed=[0,2,0,4],edited=data.slice();
edited[1*w+2]=0;
assert.equal(P.reviewTouchesConfirmedRows(b,confirmed,data,edited,w),false,'do not lock an adjacent tile');
edited[1*w+30]=0;
assert.equal(P.reviewTouchesConfirmedRows(b,confirmed,data,edited,w),true,'a confirmed row also locks its deliberate hole');
edited[1*w+30]=-1;
edited[31*w+57]=-1;
assert.equal(P.reviewTouchesConfirmedRows(b,confirmed,data,edited,w),true,'a partial final tile row uses its real offsets');
assert.equal(P.reviewTouchesConfirmedRows(b,confirmed,data,data,w),false,'an unchanged candidate does not touch physical progress');
console.log('assembly progress: exact partial board coordinates, independent confirmations, transparent row/board skip, wrap and completion.');
