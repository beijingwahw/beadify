'use strict';
const assert=require('node:assert/strict');
const {advisorSamplingMixin}=require('../public/js/app-advisor-sampling.js');
const {SOURCE_CAP}=require('../public/js/photo-prep.js');
const previous=globalThis.Worker;
const made=[];
class MockWorker{
 constructor(){made.push(this)}
 postMessage(body,transfer){this.body=body;this.transfer=transfer}
 terminate(){this.ended=true}
}
const make=()=>{
 const width=2050,height=2049,data=new Uint8ClampedArray(width*height*4);
 const canvas={width,height,getContext(type,hint){
  assert.equal(type,'2d');assert.equal(hint.willReadFrequently,true);
  return {getImageData:(x,y,w,h)=>{
   assert.deepEqual([x,y,w,h],[0,0,width,height]);
   return {data,width,height};
  }};
 }};
 const result=new Int32Array([0,1,2]);
 return {...advisorSamplingMixin,_sourceIsPhoto:true,_scanSeq:1,_photoRevision:2,_palTok:'mard-test',
  state:{src:canvas,resample:'area',result},data,result};
};
const targets=[[29,29],[48,48],[64,64],[96,96],[128,128]];
function response(a){
 const c=a.state.src,s=SOURCE_CAP/Math.max(c.width,c.height);
 const w=Math.round(c.width*s),h=Math.round(c.height*s);
 return {cap:{w,h,data:new Uint8ClampedArray(w*h*4)},
  grids:targets.map(([x,y])=>new Uint8ClampedArray(4*x*y))};
}
module.exports=(async()=>{
 globalThis.Worker=MockWorker;
 try{
  const c=make(),promise=c.sampleAdvisorRaster(1,c.state.src,targets),w=made.at(-1);
  assert.deepEqual(w.transfer,[c.data.buffer]);assert.ok(c._advisorRaster);
  c.stopAdvisorRaster();assert.equal(await promise,null);assert.ok(w.ended);
  w.onmessage({data:response(c)});assert.equal(c._srcCache,undefined);assert.strictEqual(c.state.result,c.result);
  const again=c.sampleAdvisorRaster(1,c.state.src,targets),next=made.at(-1),correct=response(c);
  next.onmessage({data:correct});assert.strictEqual(await again,correct.grids);
  assert.strictEqual(c._srcCache.data,correct.cap.data);assert.ok(next.ended);
  assert.equal(c.canSampleAdvisorRaster(c.state.src,targets),false,'warm cache refuses a new worker');
  const d=make(),captured=d.sampleAdvisorRaster(1,d.state.src,targets),old=made.at(-1);
  d._photoRevision++;old.onmessage({data:response(d)});
  assert.equal(await captured,null);assert.equal(d._srcCache,undefined);
  const e=make(),pending=e.sampleAdvisorRaster(1,e.state.src,targets),bad=made.at(-1),malformed=response(e);
  delete malformed.grids[2];
  bad.onmessage({data:malformed});assert.equal(await pending,null);assert.equal(e._srcCache,undefined);
  e.state.resample='dominant';assert.equal(e.canSampleAdvisorRaster(e.state.src,targets),false);
  const f=make(),errored=f.sampleAdvisorRaster(1,f.state.src,targets),fail=made.at(-1);
  let prevented=false;fail.onerror({preventDefault(){prevented=true}});
  assert.ok(prevented&&fail.ended);assert.equal(await errored,null);assert.equal(f._srcCache,undefined);
  console.log('advisor transport: transfer ownership, exact warm cache, zapped late reply, stale source, malformed layout, worker failure');
 }finally{globalThis.Worker=previous}
})().catch(error=>{console.error(error);process.exit(1)});
