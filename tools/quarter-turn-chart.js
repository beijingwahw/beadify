'use strict';
const assert=require('node:assert/strict');
function rotate(source,n,turns,lanes=1){
  if(!Number.isInteger(n)||n<1||source.length!==n*n*lanes||!Number.isInteger(turns))
    throw new RangeError('a square with whole quarter turns is required');
  const k=((turns%4)+4)%4;
  if(!k)return source.slice();
  const out=new source.constructor(source.length);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const d=k===1?x*n+n-1-y:k===2?(n-1-y)*n+n-1-x:(n-1-x)*n+y;
    for(let c=0;c<lanes;c++)out[lanes*d+c]=source[lanes*(y*n+x)+c];
  }
  return out;
}
function order(a,b){
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];
  return 0;
}
function canonical(source,n,lanes=4){
  let best=source,turn=0,ties=1;
  for(let k=1;k<4;k++){
    const proposal=rotate(source,n,k,lanes),d=order(proposal,best);
    if(d<0){best=proposal;turn=k;ties=1}
    else if(d===0)ties++;
  }
  return {best,turn,ties};
}
function centreSquare(photo){
  const n=Math.min(photo.w,photo.h),dx=Math.floor((photo.w-n)/2),dy=Math.floor((photo.h-n)/2);
  const out=new Uint8ClampedArray(4*n*n);
  for(let y=0;y<n;y++){
    const a=4*((dy+y)*photo.w+dx);
    out.set(photo.rgba.subarray(a,a+4*n),y*n*4);
  }
  return {w:n,h:n,rgba:out};
}
function synthetic(){
  const s=Int32Array.from([0,1,2,3,4,5,6,7,8]);
  assert.deepEqual([...rotate(s,3,1)],[6,3,0,7,4,1,8,5,2]);
  const ref=canonical(s,3,1),outputs=[];
  for(let k=0;k<4;k++){
    for(let j=0;j<4;j++)assert.deepEqual(rotate(rotate(s,3,k),3,j),rotate(s,3,k+j));
    const actual=canonical(rotate(s,3,k),3,1);
    assert.equal(actual.ties,1);assert.deepEqual(actual.best,ref.best);
    assert.deepEqual(rotate(rotate(s,3,k),3,-k),s);
    const toyNew=new Int32Array(actual.best.map(q=>q%3));
    outputs.push(rotate(rotate(toyNew,3,-actual.turn),3,-k));
  }
  for(const other of outputs)assert.deepEqual(other,outputs[0],'canonical orientation can be reverted exactly');
  assert.equal(canonical(new Int32Array(9),3,1).ties,4,'uniform input declares tie; never silently assert orientation identity');
  const edge2=new Int32Array([1,0,1,0,2,0,1,0,1]);assert.equal(canonical(edge2,3,1).ties,4);
  // A 58×58 full 2×2-board chart must send each physical board wholly
  // to its quarter-turn partner, not smear its count across a seam.
  const n=58,board=Int32Array.from({length:n*n},(_,i)=>Math.floor((i%n)/29)+2*Math.floor(Math.floor(i/n)/29));
  const turned=rotate(board,n,1);
  for(let i=0;i<n*n;i++)assert.equal(turned[i],[2,0,3,1][board[i]]);
  return {inverse:true,composition:true,canonicalUnique:true,symmetricTie:true,fullBoardMap:true};
}
module.exports={rotate,canonical,centreSquare,synthetic};
