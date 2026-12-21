/* Exact per-board picking list; confirmed rows are excluded. This is a
   read-only projection of chart + progress, never a stock transaction. */
import {rowBit} from './assembly-progress.js';

export function boardSupply(data,width,board,done=0,keys){
  if(!Number.isInteger(width)||width<1||!board||![board.colStart,board.rowStart,board.rows,board.cols].every(Number.isInteger)||
    board.cols<1||board.rows<1||board.rows>29||board.colStart<0||board.rowStart<0||board.colStart+board.cols>width||
    (board.rowStart+board.rows)*width>data.length)throw new RangeError('invalid board dimensions');
  const counts=new Map();let total=0,rows=0,planned=0;
  for(let row=0;row<board.rows;row++){
    const start=(board.rowStart+row)*width+board.colStart;
    let on=0;
    for(let off=0;off<board.cols;off++){
      const idx=data[start+off];
      if(!(idx>=0)||!keys.has(idx))continue;
      on++;
      if(done&rowBit(row))continue;
      total++;counts.set(idx,(counts.get(idx)||0)+1);
    }
    if(on){planned++;if(!(done&rowBit(row)))rows++}
  }
  return {total,rows,planned,colors:[...counts].map(([idx,count])=>({idx,count,key:keys.get(idx)}))
    .sort((a,b)=>b.count-a.count||a.key-b.key)};
}
