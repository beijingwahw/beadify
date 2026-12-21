import {patternColorKeys} from './pattern-color-keys.js';

/* Exact physical position and stock gate; never mutates the caller's chart. */
export function checkCell({data,w,h,x,y,to,counts,stock}){
  if(!data||!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=w||y>=h||data.length!==w*h)return {reason:'bounds'};
  const at=y*w+x,from=data[at];
  if(to===from)return {reason:'same'};
  if(to===-1)return counts.size===1&&counts.get(from)===1?{reason:'empty'}:{at,to};
  const count=counts.get(to),cap=stock?.[to];
  if(!Number.isInteger(to)||to<0||!count)return {reason:'color'};
  if(Number.isFinite(cap)&&cap>=0&&count>=cap)return {reason:'stock'};
  return {at,to};
}
export function physicalCell(w,x,y,size){
  return {board:Math.floor(y/size)*Math.ceil(w/size)+Math.floor(x/size)+1,row:y%size+1,col:x%size+1};
}
export function fit(w,h,W,H){
  const k=Math.min(W/w,H/h),dw=Math.max(1,Math.floor(w*k)),dh=Math.max(1,Math.floor(h*k));
  return {left:(W-dw)>>1,top:(H-dh)>>1,dw,dh};
}
export function locate(px,py,{left,top,dw,dh},w,h){
  if(px<left||px>=left+dw||py<top||py>=top+dh)return null;
  return {x:Math.floor((px-left)*w/dw),y:Math.floor((py-top)*h/dh)};
}

/* Printed keys compact the used palette in ascending index order. If removing
   its last peg drops a color from the legend, only boards containing a higher
   key (or the edited peg itself) need new printing. Build this overview once
   per chart revision, not whenever a person moves the correction cursor. */
export function printEditIndex(data,w,h,size){
  const across=Math.ceil(w/size),total=across*Math.ceil(h/size);
  const highest=new Int32Array(total).fill(-1);
  for(let y=0;y<h;y++){
    const row=y*w,boardRow=Math.floor(y/size)*across;
    for(let x=0;x<w;x++){
      const i=boardRow+Math.floor(x/size),color=data[row+x];
      if(color>highest[i])highest[i]=color;
    }
  }
  return {highest,total};
}

export function printEditImpact(data,w,size,at,counts,keys,index){
  const from=data[at],board=physicalCell(w,at%w,Math.floor(at/w),size).board;
  const key=counts.get(from)===1?keys.get(from):null;
  const shifted=key?keys.size-key:0,boards=[board];
  if(shifted){
    for(let i=0;i<index.total;i++)if(i+1!==board&&index.highest[i]>from)boards.push(i+1);
    boards.sort((a,b)=>a-b);
  }
  return {boards,total:index.total,shifted};
}

/* Compare against the most recent COMPLETE paper edition, not just the last
   edit. Changed bead colors OR changed legend numbers need replacement. */
export function replacementBoards(before,after,w,h,size,paletteSize){
  if(before.length!==w*h||after.length!==before.length)return [];
  const old=patternColorKeys(before,paletteSize),next=patternColorKeys(after,paletteSize);
  const across=Math.ceil(w/size),total=across*Math.ceil(h/size),marked=new Uint8Array(total);
  for(let y=0;y<h;y++){
    const row=y*w,boardRow=Math.floor(y/size)*across;
    for(let x=0;x<w;x++){
      const tile=boardRow+Math.floor(x/size);
      if(!marked[tile]){
        const i=row+x,a=before[i],b=after[i];
        if(a!==b||old.get(a)!==next.get(b))marked[tile]=1;
      }
    }
  }
  return Array.from(marked,(yes,i)=>yes?i+1:0).filter(Boolean);
}
