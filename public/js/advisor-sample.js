/* Known geometry, same working bytes, separate from the photo decoder. */
import {capPhotoPixels} from './photo-prep.js';
import {resampleLinear} from './resample.js';
import {compileOpaque} from './opaque-multigrid-area.js';

import {eligibleAdvisorRaster} from './advisor-sampling-geometry.js';
export {eligibleAdvisorRaster};

export function sampleAdvisorPhoto(data,w,h,targets){
  if(!eligibleAdvisorRaster(w,h,targets)||!(data instanceof Uint8ClampedArray)||data.length!==w*h*4)
    throw new RangeError('Invalid advisor source');
  const cap=capPhotoPixels(data,w,h),exact=compileOpaque(cap.data,cap.w,cap.h,targets);
  if(exact.grids)return {cap,grids:exact.grids,method:'prefix'};
  // Native alpha/matte and any unsupported exactness evidence continue to
  // use the same resampling function. No RGBA class conversion is introduced.
  return {cap,grids:targets.map(([x,y])=>resampleLinear(cap.data,cap.w,cap.h,x,y)),method:'usual'};
}
