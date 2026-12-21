/* Opt-in local review of small transparent charts. Source/reference and
   resulting peg colors are kept separate. Both geometry and stock must pass
   before returning a proposal. No image data leaves the browser. */
import {alphaOf,analyzeSilhouette} from './silhouette-analysis.js';
import {repairFixedPalette} from './fixed-palette-matte.js';
import {canReviewSilhouette} from './silhouette-gate.js';
export {canReviewSilhouette};

// Alpha-only area sampling. Use identical fractional-cell accounting to
// resampleLinear, but never allocate or average RGB for the 4× prior grid.
export function sampleAlpha(src,sw,sh,w,h){
  if([sw,sh,w,h].some(x=>!Number.isInteger(x)||x<1)||src.length!==sw*sh*4)
    throw new RangeError('alpha review expects exact source dimensions');
  const alpha=new Uint8Array(w*h),sx=sw/w,sy=sh/h;
  for(let y=0;y<h;y++){
    const top=y*sy,bottom=(y+1)*sy,y0=Math.floor(top),y1=Math.min(sh,Math.ceil(bottom));
    for(let x=0;x<w;x++){
      const left=x*sx,right=(x+1)*sx,x0=Math.floor(left),x1=Math.min(sw,Math.ceil(right));
      let total=0,area=0;
      for(let iy=y0;iy<y1;iy++){
        const wy=Math.min(bottom,iy+1)-Math.max(top,iy);if(wy<=0)continue;
        for(let ix=x0;ix<x1;ix++){
          const wx=Math.min(right,ix+1)-Math.max(left,ix);if(wx<=0)continue;
          const weight=wx*wy;
          total+=(src[(iy*sw+ix)*4+3]/255)*weight;
          area+=weight;
        }
      }
      alpha[y*w+x]=Math.round(255*total/area);
    }
  }
  return alpha;
}

export function proposeSilhouetteReview({source,sw,sh,src,result,w,h,lab,stock=null}){
  if(!canReviewSilhouette(src,w,h))return {reason:'not-available'};
  const alpha=alphaOf(src);
  // A preview must not undo the crafter's pencil or eraser edits. Colors
  // can be edited, but changed occupancy beats an automated suggestion.
  if(result.length!==alpha.length||result.some((n,i)=>(n>=0)!==(alpha[i]>=128)))return {reason:'edited-occupancy'};
  const fine=sampleAlpha(source,sw,sh,w*4,h*4);
  const audit=analyzeSilhouette(alpha,fine,w,h);
  if(!audit.baseline.err)return {reason:'matches'};
  const candidate=audit.holeGuard;
  if(!candidate)return {reason:'outside-budget'};
  const repair=repairFixedPalette({result,mask:candidate.mask,src,w,h,pal:{LAB:lab},stock});
  if(!repair.applied)return {reason:repair.reason};
  return {reason:null,grid:repair.grid,added:repair.added,removed:repair.removed,
    maxDE:repair.maxDE,before:audit.baseline.sig,after:candidate.s.sig};
}
