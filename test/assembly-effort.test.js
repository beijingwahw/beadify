'use strict';
const assert=require('node:assert/strict');
const {assemblyEffort}=require('../tools/assembly-effort.js');
const rows=Int32Array.of(0,0,0,1,0,-1,1,1,1,1,0,0);
assert.deepEqual(assemblyEffort(rows,4,3,2),{horizontalRuns:7,verticalRuns:9,rowColorGroups:7});
assert.deepEqual(assemblyEffort(Int32Array.of(0,-1,0,1,0),5,1),{horizontalRuns:4,verticalRuns:4,rowColorGroups:2});
assert.deepEqual(assemblyEffort(new Int32Array(4).fill(-1),2,2),{horizontalRuns:0,verticalRuns:0,rowColorGroups:0});
assert.throws(()=>assemblyEffort(new Int32Array(3),2,2),/invalid physical grid/);
console.log('assembly effort: physically bounded horizontal and vertical runs, holes, and row-level distinct color groups.');
