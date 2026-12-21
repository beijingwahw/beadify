'use strict';
const assert=require('node:assert/strict');
const {photoPrepMixin}=require('../public/js/app-photo-prep.js');
const {capPhotoPixels}=require('../public/js/photo-prep.js');
const instances=[];
const RealWorker=globalThis.Worker;
class FakeWorker{
  constructor(){instances.push(this);this.closed=false}
  postMessage(message,transfers){this.message=globalThis.structuredClone(message,{transfer:transfers})}
  terminate(){this.closed=true}
  send(payload){this.onmessage({data:payload})}
}
const canvas=n=>({width:n,height:1,getContext(){return {
  getImageData:()=>({data:new Uint8ClampedArray(n*4).fill(130),width:n,height:1}),
}}});
function harness(){
  return Object.assign({
    state:{src:canvas(2056),result:null},_sourceIsPhoto:true,_srcCache:null,_genSeq:10,
    el:{loaderText:{textContent:''},photoPrepCancel:{hidden:true}},
    _dispatchGenerate(){this.dispatches=(this.dispatches||0)+1},
    hideLoader(){this.loaderHidden=true},
    setResultEnabled(v){this.resultEnabled=v},
    toast(msg){this.lastToast=msg},
  },photoPrepMixin);
}
try{
  globalThis.Worker=FakeWorker;
  const first=harness();
  assert.equal(first.maybePrepareSource(),true);assert.equal(first.el.photoPrepCancel.hidden,false);
  assert.equal(first.maybePrepareSource(),true,'option edits reuse the matching in-flight preparation');
  assert.equal(instances.length,1);
  const worker=instances[0],d=worker.message;
  const cap=capPhotoPixels(d.data,d.w,d.h);
  first._genQueued=true;
  worker.send(cap);
  assert.equal(first._srcCache.w,2048);
  assert.equal(first.el.photoPrepCancel.hidden,true);
  assert.equal(first.dispatches,undefined,'a queued latest generation is not dispatched twice');
  first._genQueued=false;
  assert.equal(first.maybePrepareSource(),false,'cached result immediately takes the ordinary generation path');
  const cancel=harness();cancel.maybePrepareSource();
  const cw=instances.at(-1);cancel.cancelSourcePrep();
  cw.send(cap);
  assert.equal(cw.closed,true);
  assert.equal(cancel._sourcePrep,null);
  assert.equal(cancel.dispatches,undefined,'a late worker cannot adopt a cancelled photo');
  assert.equal(cancel._genSeq,11);
  assert.equal(cancel.loaderHidden,true);
  assert.equal(cancel.resultEnabled,true);
  const replace=harness();replace.maybePrepareSource();
  const old=instances.at(-1);replace.state.src=canvas(2060);
  replace.maybePrepareSource();
  assert.equal(old.closed,true);
  old.send(cap);
  assert.equal(replace._srcCache,null,'old photo bytes are never applied');
  const live=instances.at(-1);live.send({error:'test'});
  assert.equal(replace.dispatches,1,'error goes through existing compatible implementation');
  assert.equal(replace.maybePrepareSource(),false,'fallback is never recursive for the same photo');
  const small=harness();small.state.src=canvas(384);
  assert.equal(small.maybePrepareSource(),false,'normal small photos never start this worker');
  console.log('photo preparation: transferable exact book-keeping, newest option coalescing, cancellation, source replacement and fallback.');
}finally{globalThis.Worker=RealWorker}
