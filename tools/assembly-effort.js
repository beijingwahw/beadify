'use strict';
/* Structural surrogates for different guided workshop assembly orders. */
function assemblyEffort(grid,w,h,size=29){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||!Number.isInteger(size)||size<1||grid.length!==w*h)
    throw new RangeError('invalid physical grid');
  let horizontalRuns=0,verticalRuns=0,rowColorGroups=0;
  for(let y=0;y<h;y++)for(let start=0;start<w;start+=size){
    let last=-1;
    const used=new Set();
    for(let x=start;x<Math.min(w,start+size);x++){
      const c=grid[y*w+x];
      if(c>=0){used.add(c);if(c!==last)horizontalRuns++}
      last=c;
    }
    rowColorGroups+=used.size;
  }
  for(let x=0;x<w;x++)for(let start=0;start<h;start+=size){
    let last=-1;
    for(let y=start;y<Math.min(h,start+size);y++){
      const c=grid[y*w+x];
      if(c>=0&&c!==last)verticalRuns++;
      last=c;
    }
  }
  return {horizontalRuns,verticalRuns,rowColorGroups};
}
module.exports={assemblyEffort};
