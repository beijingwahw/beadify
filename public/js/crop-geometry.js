/* Two opposing corner positions in the working photo's pixel coordinates. */
export function cropBetween(a,b,w,h,square=false){
  const x=v=>Math.max(0,Math.min(w,Math.round(v)));
  const y=v=>Math.max(0,Math.min(h,Math.round(v)));
  const ax=x(a.x),ay=y(a.y),bx=x(b.x),by=y(b.y);
  if(![ax,ay,bx,by].every(Number.isFinite))return null;
  let rw=Math.abs(ax-bx),rh=Math.abs(ay-by);
  if(square)rw=rh=Math.min(rw,rh);
  if(rw<8||rh<8)return null;
  return {x:bx<ax?ax-rw:ax,y:by<ay?ay-rh:ay,w:rw,h:rh};
}

/* The working image uses pixel-edge coordinates, not pixel indices. A
   clockwise turn maps an edge (x,y) to (sourceHeight-y,x). */
export function rotateCropRect(r,width,height,dir){
  if(!r||![r.x,r.y,r.w,r.h,width,height].every(Number.isFinite)||r.w<=0||r.h<=0||
    width<=0||height<=0||(dir!==1&&dir!==-1))return null;
  const x=Math.max(0,Math.min(width,r.x)),y=Math.max(0,Math.min(height,r.y));
  const rw=Math.max(0,Math.min(width,r.x+r.w)-x),rh=Math.max(0,Math.min(height,r.y+r.h)-y);
  if(!rw||!rh)return null;
  return dir===1?{x:height-y-rh,y:x,w:rh,h:rw}:{x:y,y:width-x-rw,w:rh,h:rw};
}

/* A small landscape preview shrinks canvas pixels, not fingers. Measure the
   touch target in CSS px, choose the nearest corner, and retain a movable
   center when a very small selection's targets overlap. */
export function touchCropCorner(rect,px,py,sx,sy){
  const {x,y,w,h}=rect;
  if(!(w>0&&h>0&&sx>0&&sy>0))return null;
  const rx=(px-x)/w,ry=(py-y)/h;
  if(rx>=.3&&rx<=.7&&ry>=.3&&ry<=.7)return null;
  let nearest=null,best=16*16;
  for(const [name,cx,cy] of [['nw',x,y],['ne',x+w,y],['sw',x,y+h],['se',x+w,y+h]]){
    const dx=(px-cx)*sx,dy=(py-cy)*sy,d=dx*dx+dy*dy;
    if(d<best||(nearest===null&&d===best)){best=d;nearest=name}
  }
  return nearest;
}
