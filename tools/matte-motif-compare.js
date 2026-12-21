'use strict';
/* Use the exact appearance implementation exercised by the product, but
   freeze a simulated, independently selected confirmed row in each board. */
const {matteRim,compareCutoutAppearance:appearance,limits}=require('../public/js/matte-rim.js');
function rimAndRows(grid,sample,w,h,size=29){
  const {occupied,edges,part,rim}=matteRim(grid,sample,w,h),n=w*h;
  const locked=rim.slice(),confirmed=new Uint8Array(n);
  for(let y=0;y<h;y+=size)for(let x=0;x<w;x+=size){
    let done=false;
    for(let r=y;r<Math.min(h,y+size)&&!done;r++){
      const last=Math.min(w,x+size);
      for(let c=x;c<last;c++)if(grid[r*w+c]>=0){done=true;break;}
      if(done)for(let c=x;c<last;c++)confirmed[r*w+c]=locked[r*w+c]=1;
    }
  }
  return {occupied,edges,part,rim,confirmed,locked};
}
module.exports={rimAndRows,appearance,limits};
