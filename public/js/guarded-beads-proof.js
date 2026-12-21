/* Cheap independent proof; the optional search stays in its Worker. */
export const MAX_GUARDED_CELLS=8192;
export function countPhysicalSingles(grid,w,h,size=29){
  let singles=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,c=grid[i];if(c<0)continue;
    const joins=(x>0&&x%size!==0&&grid[i-1]===c)||(x+1<w&&(x+1)%size!==0&&grid[i+1]===c)||
      (y>0&&y%size!==0&&grid[i-w]===c)||(y+1<h&&(y+1)%size!==0&&grid[i+w]===c);
    if(!joins)singles++;
  }
  return singles;
}

/* Independently validate a proposed Worker handoff before any user save. */
export function verifyBoardPreservingProposal(previous,next,w,h,locked,nColors,size=29){
  if(previous?.length!==w*h||next?.length!==previous.length||locked?.length!==previous.length||
    !Number.isInteger(nColors)||nColors<1||w*h>MAX_GUARDED_CELLS)return null;
  const across=Math.ceil(w/size),counts=new Map();
  let touched=0;
  for(let i=0;i<previous.length;i++){
    const a=previous[i],b=next[i];
    if(!Number.isInteger(a)||!Number.isInteger(b)||a< -1||b< -1||a>=nColors||b>=nColors||
      (a<0)!==(b<0)||locked[i]&&a!==b)return null;
    if(a===b)continue;
    touched++;
    const x=i%w,y=Math.floor(i/w),board=Math.floor(y/size)*across+Math.floor(x/size);
    const ka=board*nColors+a,kb=board*nColors+b;
    counts.set(ka,(counts.get(ka)||0)+1);
    counts.set(kb,(counts.get(kb)||0)-1);
  }
  if(!touched||[...counts.values()].some(v=>v!==0))return null;
  const before=countPhysicalSingles(previous,w,h,size),after=countPhysicalSingles(next,w,h,size);
  return {before,after,touched};
}

export function verifyGuardedProposal(previous,next,w,h,locked,nColors,size=29){
  const q=verifyBoardPreservingProposal(previous,next,w,h,locked,nColors,size);
  // No UI proposal for an imperceptible isolated-bead reduction.
  return q&&q.before-q.after>=Math.max(3,Math.ceil(.10*q.before))?q:null;
}

// Same physical board seams as assembly and paper. Compare old and new
// counts independently from the lossy image model and worker optimizer.
export function physicalRuns(grid,w,h,size=29){
  let horizontal=0,vertical=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,c=grid[i];if(c<0)continue;
    if(x%size===0||grid[i-1]!==c)horizontal++;
    if(y%size===0||grid[i-w]!==c)vertical++;
  }
  return [horizontal,vertical];
}

export function stockForUnchangedMaterials(grid,stock,colors){
  if(stock==null)return true;
  if(stock.length!==colors||stock.some(v=>!Number.isInteger(v)||v< -1))return false;
  const used=new Uint32Array(colors);
  for(const v of grid){
    if(v<0)continue;
    if(!Number.isInteger(v)||v>=colors)return false;
    if(++used[v]>stock[v]&&stock[v]>=0)return false;
  }
  return true;
}
