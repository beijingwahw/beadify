/* One printed/on-screen number per used palette index, independent of
   scan order, board positions, brand names, and color-chip sort order. */
import {hexToRgb,srgbToLinear} from './colormath.js';

export function patternColorKeys(indices,paletteSize=Infinity){
  const used=new Set();
  for(const index of indices)if(Number.isInteger(index)&&index>=0&&index<paletteSize)used.add(index);
  return new Map([...used].sort((a,b)=>a-b).map((idx,i)=>[idx,i+1]));
}

function visibleLuminance(hex){
  const [r,g,b]=hexToRgb(hex)||[0,0,0];
  return .2126*srgbToLinear(r)+.7152*srgbToLinear(g)+.0722*srgbToLinear(b);
}
export function labelInk(hex){
  return visibleLuminance(hex)>=Math.sqrt(.0525)-.05?'#000':'#fff';
}
const BOARD_SHADE=visibleLuminance('#0a0908');
export function needsDarkPegBoundary(hex){
  const y=visibleLuminance(hex);
  return (Math.max(y,BOARD_SHADE)+.05)/(Math.min(y,BOARD_SHADE)+.05)<1.7;
}

export function rowPegs(data,w,board,row,keys){
  if(row<0||row>=board.rows)return [];
  const start=(board.rowStart+row)*w+board.colStart;
  return Array.from({length:board.cols},(_,i)=>{
    const idx=data[start+i];
    return {column:i+1,idx,key:keys?.get(idx)??null};
  });
}
