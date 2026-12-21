/* Beadify · PDS — Pyramid Direct Search (frontier full-grid optimizer)
   Model-based iterative quantization in the spirit of DBS halftoning
   (Analoui & Allebach 1992; color/multichannel extensions), with three
   departures that target bead grids specifically:
   1. The objective IS the advisor's viewing metric, not a proxy: the
      linear-light 2×2 box pyramid (per-cell + 2×/4×/8×) with CSF weights
      [.13,.24,.30,.33], Lab L1 per scale — identical to advisor.multiScale.
      A small per-cell ΔE2000 regularizer (lambda) keeps close-view fidelity
      honest while the far-view term dominates.
   2. EXACT O(1)-per-level incremental evaluation: a bead change touches one
      block per pyramid level, so a trial costs 4 block re-evaluations — no
      kernel windows, no full-field reblur (contrast solver.js DPP, whose
      σ=6.4 Gaussian support spans 39×39 cells per trial and which only
      visits the isolated/singleton repair set, never the whole grid).
   3. Full-grid coordinate descent from ANY seeding (default: the pipeline's
      dithered grid) + adjacent pair swaps to escape single-site minima.
      Every accepted move strictly decreases the objective → the output is
      never worse than the seed on the scored metric, by construction.
   Opt-in (pipeline o.pds); returns a NEW grid, never mutates the input.
   Deterministic. ES module: page + worker + node tests. */
import * as CM from './colormath.js';
import * as AP from './appearance.js';

const CSF_W=[0.13,0.24,0.30,0.33]; // same weights as advisor.multiScale

// Linear-light box pyramid mirroring advisor.multiScale EXACTLY: level 0 is
// per-cell, each next level averages 2×2 (odd edges smaller). Source-side
// block Lab is precomputed once (the source never changes); bead-side block
// linear sums + counts are maintained incrementally under label moves.
function buildPyramid(src,labels,pal,W,H){
  const total=W*H,n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  const FLAB=pal.LAB instanceof Float64Array?pal.LAB:CM.flatLab(pal.LAB);
  const lin=pal.LIN||null;
  const levels=[];
  let w=W,h=H;
  let sSum=new Float64Array(total*3),bSum=new Float64Array(total*3),cnt=new Int32Array(total);
  for(let i=0;i<total;i++){
    const v=labels[i];
    if(src[i*4+3]<128||v<0||v>=n)continue;
    const o=i*3;
    sSum[o]=CM.srgbToLinear(src[i*4]);sSum[o+1]=CM.srgbToLinear(src[i*4+1]);sSum[o+2]=CM.srgbToLinear(src[i*4+2]);
    const bl=lin&&lin[v];
    if(bl){bSum[o]=bl[0];bSum[o+1]=bl[1];bSum[o+2]=bl[2]}
    else{const pr=pal.RGB[v];bSum[o]=CM.srgbToLinear(pr[0]);bSum[o+1]=CM.srgbToLinear(pr[1]);bSum[o+2]=CM.srgbToLinear(pr[2])}
    cnt[i]=1;
  }
  for(;;){
    const m=w*h,sLab=new Float64Array(m*3),lab=[0,0,0];
    for(let b=0;b<m;b++){
      const c=cnt[b];if(!c)continue;const o=b*3;
      CM.linearToLabInto(lab,sSum[o]/c,sSum[o+1]/c,sSum[o+2]/c);
      sLab[o]=lab[0];sLab[o+1]=lab[1];sLab[o+2]=lab[2];
    }
    levels.push({w,h,sSum,bSum,cnt,sLab});
    if(levels.length===4||(w===1&&h===1))break;
    const nw=Math.max(1,(w+1)>>1),nh=Math.max(1,(h+1)>>1);
    const ns=new Float64Array(nw*nh*3),nb=new Float64Array(nw*nh*3),nc=new Int32Array(nw*nh);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const si=y*w+x,c=cnt[si];if(!c)continue;
      const di=(y>>1)*nw+(x>>1),so=si*3,dd=di*3;
      ns[dd]+=sSum[so];ns[dd+1]+=sSum[so+1];ns[dd+2]+=sSum[so+2];
      nb[dd]+=bSum[so];nb[dd+1]+=bSum[so+1];nb[dd+2]+=bSum[so+2];
      nc[di]+=c;
    }
    w=nw;h=nh;sSum=ns;bSum=nb;cnt=nc;
  }
  // advisor repeats the coarsest scale when the grid is too small for 4 levels
  while(levels.length<4){
    const L=levels[levels.length-1];
    levels.push({w:L.w,h:L.h,sSum:L.sSum,bSum:L.bSum,cnt:L.cnt,sLab:L.sLab});
  }
  return {levels,FLAB,lin,n,W,H};
}

function blockL1(P,li,b,lab){
  const L=P.levels[li],c=L.cnt[b];if(!c)return 0;
  if(!lab)lab=[0,0,0];
  const o=b*3;
  CM.linearToLabInto(lab,L.bSum[o]/c,L.bSum[o+1]/c,L.bSum[o+2]/c);
  return (Math.abs(L.sLab[o]-lab[0])+Math.abs(L.sLab[o+1]-lab[1])+Math.abs(L.sLab[o+2]-lab[2]))/3;
}

// full objective = advisor.multiScale(...).wms (same weights, same pyramid)
function pyramidObjective(P){
  let sum=0;
  for(let li=0;li<4;li++){
    const L=P.levels[li];let acc=0;
    for(let b=0;b<L.w*L.h;b++)acc+=blockL1(P,li,b);
    sum+=CSF_W[li]*acc/(L.w*L.h);
  }
  return sum;
}

// bead linear triple (pal.LIN fast path, else sRGB decode) written into out
function beadLin(P,v,out){
  const bl=P.lin&&P.lin[v];
  if(bl){out[0]=bl[0];out[1]=bl[1];out[2]=bl[2];return}
  const pr=P.RGB?P.RGB[v]:null;
  out[0]=CM.srgbToLinear(pr[0]);out[1]=CM.srgbToLinear(pr[1]);out[2]=CM.srgbToLinear(pr[2]);
}

// recompute one block's bead sums from its pyramid children (level 0 reads
// the cell directly) — the SAME aggregation buildPyramid uses, so odd edges
// and shared coarse ancestors stay exact under pair swaps
function recomputeBlock(P,labels,valid,li,b){
  const L=P.levels[li],o=b*3;
  let sr=0,sg=0,sb=0;
  if(li===0){
    if(valid[b]){beadLin(P,labels[b],tmpLin);sr=tmpLin[0];sg=tmpLin[1];sb=tmpLin[2]}
  }else{
    const C=P.levels[li-1],bx=(b%L.w)*2,by=((b/L.w)|0)*2;
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const xx=bx+dx,yy=by+dy;
      if(xx>=C.w||yy>=C.h)continue;
      const cb=yy*C.w+xx;if(!C.cnt[cb])continue;
      const co=cb*3;sr+=C.bSum[co];sg+=C.bSum[co+1];sb+=C.bSum[co+2];
    }
  }
  L.bSum[o]=sr;L.bSum[o+1]=sg;L.bSum[o+2]=sb;
}
const tmpLin=new Float64Array(3);

// PDS: full-grid direct search. opts: {sweeps=6, k=8, lambda=0.1, pairs=true,
// onPhase}. Accepts only strict objective decreases → monotone. The pair pass
// swaps adjacent labels (the mean-preserving move single-site search cannot
// express) and recomputes the union of affected blocks from scratch — exact
// even when the two cells share a coarse ancestor block.
function pds(result,src,pal,W,H,opts){
  const o=opts||{};
  const sweeps=o.sweeps==null?6:Math.max(1,o.sweeps|0);
  const k=o.k==null?8:Math.max(1,o.k|0);
  const lambda=o.lambda==null?0.1:+o.lambda;
  const pairs=o.pairs!==false;
  const total=W*H,n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  const labels=Int32Array.from(result);
  if(total===0||n===0)return {result:labels,gain:0,moves:0,swaps:0};
  const P=buildPyramid(src,labels,pal,W,H);
  P.RGB=pal.RGB;
  const FLAB=P.FLAB;
  const valid=new Uint8Array(total);
  const Tlab=new Float64Array(total*3),okT=new Float64Array(total*3);
  const lab=[0,0,0],ok=[0,0,0];
  let nValid=0;
  for(let i=0;i<total;i++){
    if(src[i*4+3]<128||labels[i]<0||labels[i]>=n)continue;
    valid[i]=1;nValid++;
    CM.rgbToLabInto(lab,src[i*4],src[i*4+1],src[i*4+2]);
    Tlab[i*3]=lab[0];Tlab[i*3+1]=lab[1];Tlab[i*3+2]=lab[2];
    AP.rgbToOklabInto(ok,src[i*4],src[i*4+1],src[i*4+2]);
    okT[i*3]=ok[0];okT[i*3+1]=ok[1];okT[i*3+2]=ok[2];
  }
  if(!nValid)return {result:labels,gain:0,moves:0,swaps:0};
  const startObj=pyramidObjective(P)+lambda*cellTerm(labels);
  function cellTerm(ls){
    let s=0;
    for(let i=0;i<total;i++){
      if(!valid[i])continue;const v=ls[i],p3=v*3,t3=i*3;
      s+=CM.deltaE2000(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[p3],FLAB[p3+1],FLAB[p3+2]);
    }
    return s/nValid;
  }
  // candidate lists: top-k palette by Oklab distance to the cell target
  // (computed once; the source never changes)
  const kk=Math.min(k,n);
  const cand=new Int32Array(total*kk);
  const okP=new Float64Array(n*3);
  for(let c=0;c<n;c++){const pr=pal.RGB[c];AP.rgbToOklabInto(ok,pr[0],pr[1],pr[2]);okP[c*3]=ok[0];okP[c*3+1]=ok[1];okP[c*3+2]=ok[2]}
  const dist=new Float64Array(n),order=new Int32Array(n);
  for(let i=0;i<total;i++){
    if(!valid[i])continue;
    const t3=i*3;
    for(let c=0;c<n;c++){
      const c3=c*3,dl=okT[t3]-okP[c3],da=okT[t3+1]-okP[c3+1],db=okT[t3+2]-okP[c3+2];
      dist[c]=dl*dl+da*da+db*db;order[c]=c;
    }
    for(let a=1;a<n;a++){const key=order[a],kd=dist[key];let b=a-1;while(b>=0&&dist[order[b]]>kd){order[b+1]=order[b];b--}order[b+1]=key}
    for(let j=0;j<kk;j++)cand[i*kk+j]=order[j];
  }
  const curLin=new Float64Array(3),newLin=new Float64Array(3);
  // optional per-cell ΔE budget (cellCap:true caps the running total at the
  // seed's; a number caps at that mean ΔE). Moves that would overshoot are
  // rejected, so the close-view metric never degrades past the cap while the
  // spatial arrangement still optimizes the far-view objective.
  const cellD=new Float64Array(total);
  let cellSum=0;
  if(lambda>0||o.cellCap){
    for(let i=0;i<total;i++){
      if(!valid[i])continue;const v=labels[i],p3=v*3,t3=i*3;
      cellD[i]=CM.deltaE2000(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[p3],FLAB[p3+1],FLAB[p3+2]);
      cellSum+=cellD[i];
    }
  }
  const capTotal=o.cellCap===true?cellSum:(typeof o.cellCap==='number'?o.cellCap*nValid:Infinity);
  let moves=0;
  for(let sweep=0;sweep<sweeps;sweep++){
    if(o.onPhase)o.onPhase('pds');
    let changed=0;
    for(let i=0;i<total;i++){
      if(!valid[i])continue;
      const cur=labels[i],t3=i*3,p3=cur*3;
      // trial candidate set: top-k ∪ 4-neighbor labels (texture cooperation)
      const set=new Set();
      for(let j=0;j<kk;j++)set.add(cand[i*kk+j]);
      const x=i%W,y=(i/W)|0;
      if(x>0&&valid[i-1])set.add(labels[i-1]);
      if(x<W-1&&valid[i+1])set.add(labels[i+1]);
      if(y>0&&valid[i-W])set.add(labels[i-W]);
      if(y<H-1&&valid[i+W])set.add(labels[i+W]);
      set.delete(cur);
      beadLin(P,cur,curLin);
      // ancestor blocks + their current L1 (constant across candidates).
      // Small grids repeat the coarsest level (advisor convention) and the
      // repeated entries SHARE one physical level object — dedup by level
      // identity (block indices collide numerically across levels, so an
      // index-based dedup would silently skip real ancestors).
      const oldL1=new Float64Array(4),blk=new Int32Array(4),seenLevels=[];
      {
        let bx=x,by=y;
        for(let li=0;li<4;li++){
          const L=P.levels[li],b=by*L.w+bx,cnt=L.cnt[b];blk[li]=b;
          if(cnt&&!seenLevels.includes(L)){
            seenLevels.push(L);
            oldL1[li]=blockL1(P,li,b);
          }
          bx>>=1;by>>=1;
        }
      }
      // Trial evaluation: apply the candidate to the maintained sums, measure
      // the TRUE objective delta (pyramid L1 + per-cell ΔE2000 regularizer),
      // revert. Measured deltas make acceptance exact by construction — an
      // analytic ΔE2000 delta proxy mispredicted moves and let the regularized
      // search climb (honest negative result, kept as the reason for this
      // design). Cost: 4 block Lab transforms + 1 ΔE2000 per candidate.
      const dCur=lambda>0?CM.deltaE2000(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[p3],FLAB[p3+1],FLAB[p3+2]):0;
      let best=-1,bestD=-1e-12,bestCellD=0;
      for(const c of set){
        if(c<0||c>=n)continue;
        const q3=c*3;
        const dNew=lambda>0||isFinite(capTotal)?CM.deltaE2000(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[q3],FLAB[q3+1],FLAB[q3+2]):0;
        if(cellSum-cellD[i]+dNew>capTotal+1e-9)continue; // per-cell budget
        beadLin(P,c,newLin);
        const evSeen=[];
        let d=lambda>0?lambda*(dNew-dCur)/nValid:0;
        for(let li=0;li<4;li++){
          const L=P.levels[li],b=blk[li],cnt=L.cnt[b];
          if(!cnt||evSeen.includes(L))continue;
          evSeen.push(L);
          const o3=b*3;
          const r0=L.bSum[o3],g0=L.bSum[o3+1],b0=L.bSum[o3+2];
          const dr=newLin[0]-curLin[0],dg=newLin[1]-curLin[1],db=newLin[2]-curLin[2];
          L.bSum[o3]=r0+dr;L.bSum[o3+1]=g0+dg;L.bSum[o3+2]=b0+db;
          d+=CSF_W[li]*(blockL1(P,li,b)-oldL1[li])/(L.w*L.h);
          L.bSum[o3]=r0;L.bSum[o3+1]=g0;L.bSum[o3+2]=b0;
        }
        if(d<bestD){bestD=d;best=c;bestCellD=dNew}
      }
      if(best<0)continue;
      // apply: exact incremental bead-sum update on the ancestor blocks
      // (aliased repeated levels updated once)
      beadLin(P,best,newLin);
      const apSeen=[];
      for(let li=0;li<4;li++){
        const L=P.levels[li],b=blk[li];
        if(apSeen.includes(L))continue;
        apSeen.push(L);
        const o3=b*3;
        L.bSum[o3]+=newLin[0]-curLin[0];L.bSum[o3+1]+=newLin[1]-curLin[1];L.bSum[o3+2]+=newLin[2]-curLin[2];
      }
      labels[i]=best;moves++;changed++;
      if(lambda>0||isFinite(capTotal)){cellSum+=bestCellD-cellD[i];cellD[i]=bestCellD}
    }
    if(!changed)break;
  }
  // pair-swap pass: adjacent cells exchange labels. Only the pyramid blocks
  // and the two per-cell ΔE terms move. Affected-block union is recomputed
  // from the pyramid children (exact under shared coarse ancestors).
  let swapCount=0;
  if(pairs){
    const affected=[];
    for(let pass=0;pass<2;pass++){
      let changed=0;
      for(let i=0;i<total;i++){
        if(!valid[i])continue;
        const x=i%W,y=(i/W)|0;
        for(let d=0;d<2;d++){
          const j=d===0?(x<W-1?i+1:-1):(y<H-1?i+W:-1);
          if(j<0||!valid[j])continue;
          const a=labels[i],b=labels[j];
          if(a===b)continue;
          affected.length=0;
          for(const cell of [i,j]){
            let bx=cell%W,by=(cell/W)|0;
            for(let li=0;li<4;li++){
              const L=P.levels[li],bb=by*L.w+bx,key=li*total+bb;
              if(!affected.includes(key))affected.push(key);
              bx>>=1;by>>=1;
            }
          }
          let old=0;
          for(const key of affected){const li=(key/total)|0,bb=key%total;old+=CSF_W[li]*blockL1(P,li,bb)/(P.levels[li].w*P.levels[li].h)}
          // per-cell side of the swap (NOT invariant: targets differ)
          let cellDelta=0;
          if(lambda>0||isFinite(capTotal)){
            const ti=i*3,tj=j*3,pa=a*3,pb=b*3;
            const da=CM.deltaE2000(Tlab[ti],Tlab[ti+1],Tlab[ti+2],FLAB[pa],FLAB[pa+1],FLAB[pa+2]);
            const db=CM.deltaE2000(Tlab[tj],Tlab[tj+1],Tlab[tj+2],FLAB[pb],FLAB[pb+1],FLAB[pb+2]);
            const dab=CM.deltaE2000(Tlab[ti],Tlab[ti+1],Tlab[ti+2],FLAB[pb],FLAB[pb+1],FLAB[pb+2]);
            const dba=CM.deltaE2000(Tlab[tj],Tlab[tj+1],Tlab[tj+2],FLAB[pa],FLAB[pa+1],FLAB[pa+2]);
            cellDelta=dab+dba-da-db;
            if(cellSum+cellDelta>capTotal+1e-9)continue;
          }
          // recompute fine→coarse: the two cells' lists interleave, so sort
          // by level or a coarse block reads a not-yet-updated child sum
          affected.sort((a,b)=>((a/total)|0)-((b/total)|0));
          labels[i]=b;labels[j]=a;
          for(const key of affected)recomputeBlock(P,labels,valid,(key/total)|0,key%total);
          let nw=0;
          for(const key of affected){const li=(key/total)|0,bb=key%total;nw+=CSF_W[li]*blockL1(P,li,bb)/(P.levels[li].w*P.levels[li].h)}
          nw+=lambda*cellDelta/nValid;
          if(nw<old-1e-12){
            changed++;swapCount++;
            if(lambda>0||isFinite(capTotal)){
              const ti=i*3,tj=j*3,pb=b*3,pa=a*3;
              cellD[i]=CM.deltaE2000(Tlab[ti],Tlab[ti+1],Tlab[ti+2],FLAB[pb],FLAB[pb+1],FLAB[pb+2]);
              cellD[j]=CM.deltaE2000(Tlab[tj],Tlab[tj+1],Tlab[tj+2],FLAB[pa],FLAB[pa+1],FLAB[pa+2]);
              cellSum+=cellDelta;
            }
          }
          else{
            labels[i]=a;labels[j]=b;
            for(const key of affected)recomputeBlock(P,labels,valid,(key/total)|0,key%total);
          }
        }
      }
      if(!changed)break;
    }
  }
  const endObj=pyramidObjective(P)+lambda*cellTerm(labels);
  return {result:labels,gain:Math.max(0,startObj-endObj),moves,swaps:swapCount,objective:endObj};
}

export {pds,buildPyramid,pyramidObjective,blockL1,CSF_W};