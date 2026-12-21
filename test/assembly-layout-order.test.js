'use strict';
const assert=require('node:assert/strict');
const {assemblyMixin:m}=require('../public/js/app-assembly.js');
const calls=[],frames=[];
const globals=[Object.getOwnPropertyDescriptor(global,'window'),Object.getOwnPropertyDescriptor(global,'requestAnimationFrame')];
Object.defineProperty(global,'window',{configurable:true,value:{devicePixelRatio:2}});
Object.defineProperty(global,'requestAnimationFrame',{configurable:true,value:callback=>frames.push(callback)});
try{
  const scope={
    el:{assemblyOverlay:{hidden:false},asmCanvas:{width:640,height:188},asmStage:{clientWidth:320,clientHeight:94}},
    asmSyncBoardGeometry(){calls.push('geometry');return true;},
    renderAsmGuide(){calls.push('guide');},
    renderAsmColors(){calls.push('chips');},
    updateAsmLabels(){calls.push('labels');},
    renderAsmSupply(){calls.push('supply');},
    renderAssembly(){calls.push('board');},
    asmQueueCanvasFit:m.asmQueueCanvasFit
  };
  m.asmRenderAll.call(scope);
  assert.deepEqual(calls,['geometry','guide','chips','labels','supply','board']);
  scope.asmQueueCanvasFit();
  assert.equal(frames.length,1,'multiple transitions share one pending layout check');
  frames[0]();
  assert.equal(calls.length,6,'no redundant painting when the CSS and pixels still agree');
  scope.asmQueueCanvasFit();scope.el.asmStage.clientHeight=112;frames[1]();
  assert.equal(calls.at(-1),'board');
  assert.equal(calls.length,7,'late layout recalculation is repainted exactly once');
  scope.asmQueueCanvasFit();scope.el.assemblyOverlay.hidden=true;frames[2]();
  assert.equal(calls.length,7,'a closed dialog never draws on the deferred callback');
}finally{
  for(const [k,p] of ['window','requestAnimationFrame'].map((n,i)=>[n,globals[i]]))
    if(p)Object.defineProperty(global,k,p);else delete global[k];
}
console.log('assembly: final control dimensions precede board paint; late coalesced checks repaint only real changes.');
