/* Shared linear-light source size cap, for the app and optional Worker. */
import {resampleLinear} from './resample.js';
export const SOURCE_CAP=2048;

export function capPhotoPixels(data,w,h,cap=SOURCE_CAP){
  if(!data||Math.max(w,h)<=cap)return {data,w,h};
  const scale=cap/Math.max(w,h);
  const nw=Math.max(1,Math.round(w*scale)),nh=Math.max(1,Math.round(h*scale));
  return {data:resampleLinear(data,w,h,nw,nh),w:nw,h:nh};
}
