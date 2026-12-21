/* 29 rows fit in a compact uint32. Cursor and physically confirmed rows are
   independent; selection, closing, visiting and skipping never mark work. */
import {boardTiles} from './board-plan.js';

export const rowBit=row=>(1<<row)>>>0;
export function assemblyBoards(data,w,h,boardSize=29){
  if(boardSize<1||boardSize>29||!Number.isInteger(boardSize))throw new RangeError('assembly board bitmask supports 1–29 rows');
  return boardTiles(w,h,boardSize).map(board=>{
    let occupied=0,beads=0;
    for(let row=0;row<board.rows;row++){
      const start=(board.rowStart+row)*w+board.colStart;
      const before=beads;
      for(let col=0;col<board.cols;col++)if(data[start+col]>=0)beads++;
      if(beads>before)occupied|=rowBit(row);
    }
    return {...board,occupied,beads};
  });
}

export function validDone(boards,stored){
  return boards.map((b,i)=>{
    const bits=Array.isArray(stored)?stored[i]:0;
    return Number.isInteger(bits)&&bits>=0&&bits<=0x1fffffff?bits&b.occupied:0;
  });
}

// A confirmation belongs to a physical tile row, including its intentional
// holes. A newly filled hole is just as much a change as a removed peg.
export function reviewTouchesConfirmedRows(boards,done,before,after,w){
  return boards.some((b,i)=>{
    for(let row=0;row<b.rows;row++){
      if(!((done[i]||0)&rowBit(row)))continue;
      const start=(b.rowStart+row)*w+b.colStart;
      for(let c=0;c<b.cols;c++)if(before[start+c]!==after[start+c])return true;
    }
    return false;
  });
}

export function countRows(bits){
  let count=0;
  for(let rest=bits;rest!==0;rest&=rest-1)count++;
  return count;
}

export function firstBuildRow(board,bits){
  const target=(board.occupied&~bits)||board.occupied;
  for(let row=0;row<board.rows;row++)if(target&rowBit(row))return row;
  return 0;
}

export function nextBuildRow(boards,masks,board,row){
  for(let offset=0;offset<=boards.length;offset++){
    const index=(board+offset)%boards.length;
    const b=boards[index],left=b.occupied&~(masks?.[index]||0);
    const start=offset===0?row+1:0,end=offset===boards.length?row+1:b.rows;
    for(let r=start;r<end;r++)if(left&rowBit(r))return {board:index,row:r};
  }
  return null;
}

export function previousBuildRow(boards,board,row){
  for(let index=board;index>=0;index--){
    const b=boards[index],start=index===board?row-1:b.rows-1;
    for(let r=start;r>=0;r--)if(b.occupied&rowBit(r))return {board:index,row:r};
  }
  return null;
}

/* Exactly one edit means every other physical board row still uses the
   exact material it had before. Exclude the entire edited row, not just
   the peg, because confirmation attaches to a whole row. */
export function carryEditedProgress(boards,record,board,row){
  if(record?.v!==2||!Array.isArray(record.done)||!Number.isInteger(board)||!Number.isInteger(row)||
    board<0||board>=boards.length||row<0||row>=boards[board].rows)return null;
  const done=validDone(boards,record.done),bit=rowBit(row),raw=record.done[board];
  // If the edit removed the row's final bead, validDone already masked it
  // out. Still tell the maker the previously confirmed row has changed.
  const review=Number.isInteger(raw)&&raw>=0&&raw<=0x1fffffff&&!!(raw&bit);
  done[board]&=~bit;
  const kept=done.reduce((total,mask)=>total+countRows(mask),0);
  if(!kept&&!review)return null;
  const occupied=!!(boards[board].occupied&bit);
  const cursor=review&&occupied?{board,row}:nextBuildRow(boards,done,0,-1)||{board:0,row:0};
  return {...cursor,done,kept,review,occupied};
}
