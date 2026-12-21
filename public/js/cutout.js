/* Local source-photo matte. An anchored four-connected flood is
   intentionally conservative: no path can drift through a gradient merely
   because adjacent pixels happen to have similar colors. */
import * as CM from './colormath.js';
const MIN_ALPHA=16;
const DEFAULT_TOLERANCE=14;
const MAX_FRACTION=.94;

function analyzeCutout(src,w,h){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||src.length!==w*h*4)
    throw new RangeError('cutout expects an aligned visible image');
  let visible=0;
  for(let i=3;i<src.length;i+=4)if(src[i]>=MIN_ALPHA)visible++;
  const lab=new Float32Array(w*h*3),known=new Uint8Array(w*h),scratch=new Float64Array(3);
  const at=i=>{
    const p=i*3;
    if(!known[i]){
      const o=i*4;
      CM.rgbToLabInto(scratch,src[o],src[o+1],src[o+2]);
      lab.set(scratch,p);known[i]=1;
    }
    return p;
  };
  const empty=()=>({w,h,mask:new Uint8Array(w*h),removed:0,visible,fraction:0,border:false});
  function select(x,y,tolerance=DEFAULT_TOLERANCE){
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=w||y<0||y>=h)
      throw new RangeError('cutout seed is outside the image');
    if(!Number.isFinite(tolerance)||tolerance<0||tolerance>65)
      throw new RangeError('cutout tolerance is outside [0, 65]');
    const initial=y*w+x;
    if(src[4*initial+3]<MIN_ALPHA)return empty();
    const mask=new Uint8Array(w*h),seen=new Uint8Array(w*h),q=new Int32Array(w*h);
    const seed=at(initial),d2=tolerance*tolerance;
    const L=lab[seed],a=lab[seed+1],b=lab[seed+2];
    let head=0,tail=1,border=false;
    q[0]=initial;mask[initial]=1;seen[initial]=1;
    const push=next=>{
      if(seen[next])return;seen[next]=1;
      if(src[next*4+3]<MIN_ALPHA)return;
      const p=at(next),dL=L-lab[p],da=a-lab[p+1],db=b-lab[p+2];
      if(dL*dL+da*da+db*db>d2)return;
      mask[next]=1;q[tail++]=next;
    };
    while(head<tail){
      const i=q[head++],xx=i%w,yy=Math.floor(i/w);
      if(xx===0||xx===w-1||yy===0||yy===h-1)border=true;
      if(xx)push(i-1);
      if(xx+1<w)push(i+1);
      if(yy)push(i-w);
      if(yy+1<h)push(i+w);
    }
    return {w,h,mask,removed:tail,visible,fraction:tail/visible,border};
  }
  function corner(tolerance=DEFAULT_TOLERANCE){
    let best=null;
    const corners=[[0,0],[w-1,0],[0,h-1],[w-1,h-1]];
    for(const [x,y] of corners){
      if(best?.selection.mask[y*w+x])continue;
      const selection=select(x,y,tolerance);
      if(isMaskApplicable(selection)&&selection.fraction>=.10&&(!best||selection.removed>best.selection.removed))best={x,y,selection};
    }
    return best;
  }
  return {w,h,visible,select,corner};
}

function isMaskApplicable(selection){
  return !!(selection?.border&&selection.removed>0&&selection.fraction<=MAX_FRACTION);
}

// Alpha projection maps pixel CENTERS. Do not alter opaque RGB channels or
// spread color from removed background. Interpolate only the cutout mask
// when its preview resolution does not match the generation's source grid.
function applyCutoutAlpha(data,w,h,selection){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||data.length!==w*h*4)
    throw new RangeError('cutout apply expects an aligned visible image');
  if(!selection)return data;
  const {w:sw,h:sh,mask}=selection;
  if(!Number.isInteger(sw)||!Number.isInteger(sh)||sw<1||sh<1||mask.length!==sw*sh)
    throw new RangeError('cutout mask dimensions do not match its buffer');
  if(sw===w&&sh===h){
    for(let i=0;i<w*h;i++)if(mask[i])data[4*i+3]=0;
    return data;
  }
  const x0=new Int32Array(w),x1=new Int32Array(w),xFrac=new Float64Array(w);
  for(let x=0;x<w;x++){
    const fx=Math.min(sw-1,Math.max(0,(x+.5)*sw/w-.5));
    x0[x]=Math.floor(fx);x1[x]=Math.min(sw-1,x0[x]+1);xFrac[x]=fx-x0[x];
  }
  for(let y=0;y<h;y++){
    const fy=Math.min(sh-1,Math.max(0,(y+.5)*sh/h-.5)),lo=Math.floor(fy);
    const y0=lo*sw,y1=Math.min(sh-1,lo+1)*sw,dy=fy-lo;
    for(let x=0;x<w;x++){
      const a=x0[x],b=x1[x],d=xFrac[x];
      const top=mask[y0+a]*(1-d)+mask[y0+b]*d,bottom=mask[y1+a]*(1-d)+mask[y1+b]*d;
      const delta=top*(1-dy)+bottom*dy;
      if(delta>0){const i=4*(y*w+x)+3;data[i]=Math.round(data[i]*(1-delta))}
    }
  }
  return data;
}

function rotateCutout(selection,dir){
  if(!selection)return null;
  const {w,h,mask}=selection,nw=h,nh=w;
  const rotated=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const xx=dir>0?h-1-y:y,yy=dir>0?x:w-1-x;
    rotated[yy*nw+xx]=mask[y*w+x];
  }
  return {...selection,w:nw,h:nh,mask:rotated};
}

function cropCutout(selection,rect,sourceW,sourceH){
  if(!selection)return null;
  const {w:sw,h:sh,mask}=selection;
  const w=Math.max(1,Math.round(rect.w*sw/sourceW)),h=Math.max(1,Math.round(rect.h*sh/sourceH));
  const cropped=new Uint8Array(w*h);
  let removed=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const sx=Math.max(0,Math.min(sw-1,Math.floor((rect.x+(x+.5)*rect.w/w)*sw/sourceW)));
    const sy=Math.max(0,Math.min(sh-1,Math.floor((rect.y+(y+.5)*rect.h/h)*sh/sourceH)));
    const v=mask[sy*sw+sx];cropped[y*w+x]=v;removed+=v;
  }
  return removed?{w,h,mask:cropped,removed}:null;
}

export {analyzeCutout,applyCutoutAlpha,isMaskApplicable,rotateCutout,cropCutout,DEFAULT_TOLERANCE,MAX_FRACTION};
