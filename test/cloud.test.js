'use strict';
const assert = require('node:assert');
global.window = global; // browser shim: cloud.js attaches to window
require('../public/js/cloud.js');
const C = global.Cloud;
assert.ok(C, 'Cloud exported');

function mulberry32(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const rnd = mulberry32(7);

// v1 roundtrip: indices 0..253 + transparent(-1)
{
  const n=1000, idx=new Int32Array(n);
  for(let i=0;i<n;i++){const r=rnd();idx[i]=r<0.1?-1:Math.floor(rnd()*254)}
  const enc=C.encode(idx);
  assert.ok(!enc.startsWith('v2:'),'small indices use v1');
  const dec=C.decode(enc,n);
  assert.deepStrictEqual(Array.from(dec),Array.from(idx),'v1 roundtrip');
}
// v2 roundtrip: large palette indices (>253) + transparent
{
  const n=500, idx=new Int32Array(n);
  for(let i=0;i<n;i++){const r=rnd();idx[i]=r<0.1?-1:Math.floor(rnd()*65535)}
  const enc=C.encode(idx);
  assert.ok(enc.startsWith('v2:'),'large indices use v2');
  const dec=C.decode(enc,n);
  assert.deepStrictEqual(Array.from(dec),Array.from(idx),'v2 roundtrip');
}
// boundary: max v1 index 253 stays v1; 254 forces v2
{
  const a=new Int32Array([0,253,-1,253]);
  assert.ok(!C.encode(a).startsWith('v2:'),'253 fits v1');
  const b2=new Int32Array([0,254,-1]);
  assert.ok(C.encode(b2).startsWith('v2:'),'254 needs v2');
  assert.deepStrictEqual(Array.from(C.decode(C.encode(b2),3)),[0,254,-1],'254 roundtrip');
}
// v1 decoder also handles legacy plain base64 produced elsewhere
{
  const bytes=new Uint8Array([0,1,2,255,253]);
  let bin='';for(const v of bytes)bin+=String.fromCharCode(v);
  const dec=C.decode(btoa(bin),5);
  assert.deepStrictEqual(Array.from(dec),[0,1,2,-1,253],'legacy decode');
}
// palettePayload shape
{
  const PAL=[{name:'白',code:'A1',hex:'#fff'},{name:'黑',code:'A2',hex:'#000'}];
  const pl=C.palettePayload([[0,3],[1,5]],PAL);
  assert.deepStrictEqual(pl,[{idx:0,name:'白',code:'A1',hex:'#fff',count:3},{idx:1,name:'黑',code:'A2',hex:'#000',count:5}],'palettePayload');
}
// corrupt payloads must throw (never silent zero-fill)
{
  assert.throws(()=>C.decode(btoa('\x00\x01'),5),'truncated v1 throws');
  assert.throws(()=>C.decode('v2:'+btoa('\x00\x00\x01\x00'),5),'truncated v2 throws');
  assert.throws(()=>C.decode(null,4),'null throws');
  assert.throws(()=>C.decode('!!!not-base64!!!',4),'invalid base64 throws');
}
console.log('   v1/v2 encode-decode roundtrips + boundary + legacy + palettePayload + corrupt-rejection');
