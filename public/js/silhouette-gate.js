/* Keep the tiny visibility gate on the initial path, not the optimizer. */
const MAX_CELLS=10000;

export function canReviewSilhouette(grid,w,h){
  if(!grid||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAX_CELLS||grid.length!==w*h*4)return false;
  for(let i=3;i<grid.length;i+=4)if(grid[i]<255)return true;
  return false;
}
