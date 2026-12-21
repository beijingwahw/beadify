/* Exact board-budget preflight. Both the estimate and generation use the
   same aspect-ratio rounding; counting an exact multiple needs no extra board. */
export function gridDimensions(sourceWidth,sourceHeight,columns){
  return {gridW:columns,gridH:Math.max(1,Math.round(columns*sourceHeight/sourceWidth))};
}

// Common local/portable chart geometry. This is not the stricter cloud
// storage format; long charts within this envelope still work locally.
export const CHART_LIMITS=Object.freeze({w:256,h:4096,cells:262144});
export function fitsChart(w,h){
  return Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w<=CHART_LIMITS.w&&h<=CHART_LIMITS.h&&w*h<=CHART_LIMITS.cells;
}

export function boardPlan(gridW,gridH,boardSize=29){
  const across=Math.ceil(gridW/boardSize),down=Math.ceil(gridH/boardSize);
  return {gridW,gridH,across,down,boards:across*down,maxBeads:gridW*gridH};
}

/* Number of required boards is monotone in the number of columns. Search
   any rectangular layout under the budget, not just square 1×1, 2×2, 3×3
   arrangements: a panoramic image can spend four boards on a 4×1 grid. */
export function largestGridWithinBoards(sourceWidth,sourceHeight,budget,minColumns,maxColumns,boardSize=29){
  const planAt=columns=>{
    const {gridW,gridH}=gridDimensions(sourceWidth,sourceHeight,columns);
    return boardPlan(gridW,gridH,boardSize);
  };
  if(planAt(minColumns).boards>budget)return null;
  let low=minColumns,high=maxColumns;
  while(low<high){
    const mid=Math.ceil((low+high)/2);
    if(planAt(mid).boards<=budget)low=mid;
    else high=mid-1;
  }
  return planAt(low);
}

/* One row-major board vocabulary for screen, PDF and assembly. The final
   boards may be partial; their positions and global ranges still agree. */
export function boardTiles(gridW,gridH,boardSize=29){
  const {across,down,boards}=boardPlan(gridW,gridH,boardSize);
  const out=[];
  for(let br=0;br<down;br++)for(let bc=0;bc<across;bc++){
    const rowStart=br*boardSize,colStart=bc*boardSize;
    out.push({index:out.length,total:boards,br,bc,rowStart,colStart,
      rows:Math.min(boardSize,gridH-rowStart),cols:Math.min(boardSize,gridW-colStart)});
  }
  return out;
}

// Locate physical tiles with any real material for the contextual paper
// option. This never reinterprets holes or guesses a missing palette index.
export function countOccupiedBoards(data,gridW,gridH,boardSize,paletteSize){
  const {across,boards}=boardPlan(gridW,gridH,boardSize);
  const seen=new Uint8Array(boards);let occupied=0;
  for(let i=0;i<data.length;i++){
    if(!(data[i]>=0&&data[i]<paletteSize))continue;
    const b=Math.floor(Math.floor(i/gridW)/boardSize)*across+Math.floor((i%gridW)/boardSize);
    if(!seen[b]){seen[b]=1;occupied++}
  }
  return {occupied,empty:boards-occupied};
}
