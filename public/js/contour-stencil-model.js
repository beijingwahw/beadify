/* Explicit physical-contour review; never part of ordinary quantization. */
import {SRGB_LIN_LUT,linearToLabInto,deltaE2000} from './colormath.js';
import {verifyBoardPreservingProposal} from './guarded-beads-proof.js';
import {compareGuardedContours} from './guarded-contours.js';
import {compareMotifAppearance} from './guarded-appearance.js';

export const CONTOUR_BOARD=29;
export const CONTOUR_EDGES=64;
export const CONTOUR_PATCHES=6;
export const CONTOUR_CELL_DELTA=.75;
const MAX_BOARDS=4,MAX_COLORS=24,LOCKED_TOP=2,REF_LIGHT=10,MAP_LIGHT=6,FIT=12;
const MIN_RESTORED=2,MIN_FRACTION=.03,MAX_SINGLE_LOSS=.03,MAX_SIGNED_LOSS=.015;

export function contourPhotoEligible(grid,sample,w,h){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<3||h<3||
    Math.ceil(w/CONTOUR_BOARD)*Math.ceil(h/CONTOUR_BOARD)>MAX_BOARDS||
    !(grid instanceof Int32Array)||grid.length!==w*h||
    !(sample instanceof Uint8ClampedArray)||sample.length!==4*grid.length)return false;
  const used=new Set();
  for(let i=0;i<grid.length;i++){
    if(grid[i]<0||sample[4*i+3]!==255)return false;
    used.add(grid[i]);
    if(used.size>MAX_COLORS)return false;
  }
  return true;
}

export function makeContourStencilModel(before,sample,lin,w,h,locked){
  if(!contourPhotoEligible(before,sample,w,h)||!Array.isArray(lin)||!lin.length||lin.length>256||
    lin.some(v=>!Array.isArray(v)||v.length!==3||!v.every(k=>Number.isFinite(k)&&k>=0&&k<=1))||
    !(locked instanceof Uint8Array)||locked.length!==before.length||before.some(v=>v>=lin.length))return null;
  const source=new Float64Array(before.length*3),palette=new Float64Array(lin.length*3);
  const temp=[0,0,0],L=SRGB_LIN_LUT;
  for(let i=0;i<lin.length;i++){linearToLabInto(temp,...lin[i]);palette.set(temp,3*i);}
  for(let i=0;i<before.length;i++){
    const k=4*i;linearToLabInto(temp,L[sample[k]],L[sample[k+1]],L[sample[k+2]]);source.set(temp,3*i);
  }
  const fixed=locked.map((v,i)=>v||(((i/w)|0)%CONTOUR_BOARD)<LOCKED_TOP?1:0);
  const lookup=new Map();
  const distance=(i,c)=>{
    const key=i*lin.length+c,a=3*i,b=3*c;
    if(!lookup.has(key))lookup.set(key,deltaE2000(source[a],source[a+1],source[a+2],palette[b],palette[b+1],palette[b+2]));
    return lookup.get(key);
  };
  const pairMeets=(e,a,b)=>a>=0&&a<lin.length&&b>=0&&b<lin.length&&
    e.sign*(palette[3*b]-palette[3*a])>=MAP_LIGHT&&distance(e.i,a)<=FIT&&distance(e.j,b)<=FIT;
  const boards=[];
  for(let top=0;top<h;top+=CONTOUR_BOARD)for(let left=0;left<w;left+=CONTOUR_BOARD){
    const right=Math.min(left+CONTOUR_BOARD,w),bottom=Math.min(top+CONTOUR_BOARD,h),c=new Set(),opts=[];
    for(let y=top+LOCKED_TOP;y<bottom;y++)for(let x=left;x<right;x++){
      const i=y*w+x;if(fixed[i])continue;
      c.add(before[i]);
      for(const j of [x+1<right?i+1:-1,y+1<bottom?i+w:-1]){
        if(j<0||fixed[j])continue;
        const v=source[3*j]-source[3*i];
        if(Math.abs(v)>=REF_LIGHT)opts.push({i,j,sign:Math.sign(v),strength:Math.abs(v)});
      }
    }
    opts.sort((a,b)=>b.strength-a.strength||a.i-b.i||a.j-b.j);
    const used=new Set(),edges=[];
    for(const e of opts){
      if(edges.length===CONTOUR_EDGES)break;
      if(used.has(e.i)||used.has(e.j))continue;
      used.add(e.i);used.add(e.j);edges.push(e);
    }
    boards.push({left,top,right,bottom,edges,colors:[...c].sort((a,b)=>a-b)});
  }
  return {fixed,boards,distance,pairMeets};
}

export function verifyContourStencilReview(before,after,sample,lin,w,h,locked){
  if(!(after instanceof Int32Array))return null;
  const model=makeContourStencilModel(before,sample,lin,w,h,locked);
  if(!model)return null;
  const delta=verifyBoardPreservingProposal(before,after,w,h,model.fixed,lin.length);
  if(!delta||(delta.after-delta.before)/before.length>MAX_SINGLE_LOSS)return null;
  let checked=0,prior=0,restored=0;
  for(const b of model.boards)for(const e of b.edges){
    checked++;
    const was=model.pairMeets(e,before[e.i],before[e.j]);
    const is=model.pairMeets(e,after[e.i],after[e.j]);
    if(was&&!is)return null;
    prior+=Number(was);restored+=Number(!was&&is);
  }
  if(restored<MIN_RESTORED||restored<MIN_FRACTION*(checked-prior))return null;
  const signed=compareGuardedContours(sample,before,after,lin,w,h);
  if(!signed||signed.after-signed.before< -MAX_SIGNED_LOSS)return null;
  const appearance=compareMotifAppearance(sample,before,after,lin,w,h);
  if(!appearance?.allow)return null;
  const across=Math.ceil(w/CONTOUR_BOARD),printed=new Set();
  for(let i=0;i<before.length;i++)if(before[i]!==after[i]){
    const x=i%w,y=Math.floor(i/w);
    printed.add(Math.floor(y/CONTOUR_BOARD)*across+Math.floor(x/CONTOUR_BOARD)+1);
  }
  return {...delta,checked,prior,restored,boards:[...printed].sort((a,b)=>a-b)};

}
