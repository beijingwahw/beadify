import {optimizeGuarded} from './guarded-beads.js';
import {matteMotifPresentation,motifPresentation} from './guarded-motif-presentation.js';
self.onmessage=e=>{
  try{
    const {grid,sample,lin,w,h,locked,stock}=e.data;
    let prior;
    const fallback=()=>prior??=(optimizeGuarded(grid,sample,lin,w,h,locked));
    const next=grid.some(v=>v<0)?matteMotifPresentation(grid,sample,lin,w,h,locked,stock,fallback):
      motifPresentation(grid,sample,lin,w,h,locked,stock);
    const answer=next.grid||next.reason==='stock-gap'?next:fallback();
    self.postMessage(answer,answer.grid?[answer.grid.buffer]:[]);
  }catch(e){self.postMessage({reason:'verification'})}
};
