/* Separate from existing guarded cleanup; this graph is only for contour review. */
import {findContourStencils} from './contour-stencil-search.js';

self.onmessage=e=>{
  try{
    const {grid,sample,lin,w,h,locked,stock}=e.data;
    const answer=findContourStencils(grid,sample,lin,w,h,locked,stock);
    self.postMessage(answer,answer.grid?[answer.grid.buffer]:[]);
  }catch(e){self.postMessage({reason:'verification'})}
};
