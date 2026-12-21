/* Independent photo/paper acceptance after the optional motif Worker search. */
import {reconstruct} from './board-motif-reconstruction.js';
import {verifyGuardedProposal,stockForUnchangedMaterials,physicalRuns} from './guarded-beads-proof.js';
import {compareGuardedContours} from './guarded-contours.js';
import {matteRim,compareCutoutAppearance} from './matte-rim.js';
import {compareMotifAppearance} from './guarded-appearance.js';
export {compareMotifAppearance} from './guarded-appearance.js';

export function motifPresentation(grid,sample,lin,w,h,locked,stock=null){
  if(!stockForUnchangedMaterials(grid,stock,lin.length))return {reason:'stock-gap'};
  // The held-out performance gate is for opaque photos. Keep the prior
  // guarded renderer's established behavior for masks or partial alpha.
  if(grid.some(v=>v<0)||sample.some((v,i)=>i%4===3&&v!==255))return {reason:'unavailable'};
  const finite=stock?.map(value=>value>=0?value:grid.length)??null;
  const solved=reconstruct(grid,sample,lin,w,h,{locked,stock:finite,coarseStructure:true});
  if(!solved.grid||!solved.coarseProof?.protectedCount||
    !verifyGuardedProposal(grid,solved.grid,w,h,locked,lin.length))return {reason:'no-gain'};
  const oldRuns=physicalRuns(grid,w,h),newRuns=physicalRuns(solved.grid,w,h);
  if(newRuns.some((v,i)=>v>oldRuns[i]))return {reason:'craft'};
  const contour=compareGuardedContours(sample,grid,solved.grid,lin,w,h);
  if(!contour||contour.block||contour.after-contour.before<-.025)return {reason:'contour'};
  const color=compareMotifAppearance(sample,grid,solved.grid,lin,w,h);
  if(!color?.allow)return {reason:'color'};
  return {grid:solved.grid,method:'coarse-motifs'};
}

// Authored or estimated transparency gets only the separate, verified
// interior treatment. The released optional legacy method remains available
// in cases with thin silhouettes or no meaningful safely movable interior.
export function matteMotifPresentation(grid,sample,lin,w,h,locked,stock,legacy){
  if(!stockForUnchangedMaterials(grid,stock,lin.length))return {reason:'stock-gap'};
  const shape=matteRim(grid,sample,w,h);
  if(!shape?.occupied||shape.occupied===grid.length||!locked||locked.length!==grid.length)return {reason:'unavailable'};
  const pinned=shape.rim.map((on,i)=>on||locked[i]);
  const finite=stock?.map(value=>value>=0?value:grid.length)??null;
  const solved=reconstruct(grid,sample,lin,w,h,{locked:pinned,stock:finite,coarseStructure:true});
  if(!solved.grid||!(solved.coarseProof?.protectedCount>=8))return {reason:'no-gain'};
  const oldRuns=physicalRuns(grid,w,h);
  const proof=next=>{
    const verified=verifyGuardedProposal(grid,next,w,h,pinned,lin.length);
    if(!verified||physicalRuns(next,w,h).some((v,i)=>v>oldRuns[i]))return null;
    const contour=compareGuardedContours(sample,grid,next,lin,w,h);
    if(!contour||contour.block||contour.after-contour.before<-.025)return null;
    return compareCutoutAppearance(sample,grid,next,lin,w,h)?.pass?verified:null;
  };
  const eligible=proof(solved.grid);
  if(!eligible)return {reason:'no-gain'};
  const prior=legacy?.()?.grid;
  const priorProof=prior&&proof(prior);
  if(priorProof&&eligible.after>priorProof.after-3)return {reason:'no-gain'};
  return {grid:solved.grid,method:'coarse-motifs-matte'};
}
