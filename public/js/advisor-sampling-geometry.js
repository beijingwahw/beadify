/* Large, cold area-mode advisor geometry. Shared by page and worker. */
import {SOURCE_CAP} from './photo-prep.js';

export function eligibleAdvisorRaster(w,h,targets){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||Math.max(w,h)<=SOURCE_CAP||Math.max(w,h)>4096||
    !Array.isArray(targets)||targets.length<2||targets.length>5)return false;
  const scale=SOURCE_CAP/Math.max(w,h),cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
  if(cw*ch<2000000)return false; // small-image control showed overhead
  let cells=0;
  for(const shape of targets){
    if(!Array.isArray(shape)||shape.length!==2)return false;
    const [x,y]=shape;
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<1||y<1||x>cw||y>ch)return false;
    cells+=x*y;
  }
  return cells<=150000;
}
