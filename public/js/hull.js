// Beadify · C-tier representation leap: palette convex-hull optical mixing.
// Port of bead-design-handoff beadify_v6.py + validate_v6.py (HYB-GATE).
//
// v1–v5 (and the B-tier solvers) all solve min_G L(G,I) with every bead's
// perceived color pinned to one of n DISCRETE palette points. v6 changes the
// REPRESENTATION, not the optimizer: a 4×4 block lays two real palette colors
// in 2×2 connected sub-tiles at area ratio α, so the ≥1m low-pass effective
// color is α·Lab(a)+(1−α)·Lab(c) — a point in the palette's 1-simplex convex
// hull. Every bead is still a real catalog color (hard constraint unchanged);
// the feasible perceived set strictly contains v5's (+43.41% capacity in the
// reference). Output is therefore still a plain label grid — renderer/BOM need
// no changes.
//
// HYB-GATE (the recommended, content-adaptive form): keep the FEAS20 per-bead
// layout, score each block by normalized low-freq residual minus λ·normalized
// luminance edge, mix only the top f fraction (flat-but-tone-biased blocks),
// splice, then monotone singleton cleanup. High-frequency / hard-edge blocks
// stay FEAS20 — mixing there destroys structure (corr(edge,ΔMS)=−0.731).
//
// HONEST BOUNDARIES (FORMULATION_LIMIT.md §6, must travel with this feature):
//   • far-color bead total rises ~3.16×; per-bead de00 +15%; H4/H5 structure
//     still lose to FEAS20 — an inherent block-mixing trade-off, not rescued.
//   • only valid for ≥1m far view; near view is a visible pointillist pattern
//     and has NOT been human-tested.
//   • switching the mixing dictionary REVERSES the win (Lab wins MS / linear
//     light wins PHYS). No dictionary is universally "better" before the
//     evaluation model itself is settled (E25). 'phys' (Yule-Nielsen n=1) is
//     the physically-correct default; 'lab' reproduces the reference MS table.
import * as CM from './colormath.js';
import * as SV from './solver.js';

const ALPHAS=[0.0,0.25,0.5,0.75,1.0];
const RANK=[0,2,3,1]; // fixed 2×2 blue-noise phase (row-major [[0,2],[3,1]])
const BLOCK=4;

// luminance edge strength, same source as H5_grad_l1: σ=1.6 Gaussian on the
// Lab L channel, then Sobel magnitude. Only the RELATIVE block mean feeds the
// gate (normalized by its mean), so the Sobel scale factor cancels.
function structureEdge(Tlab,W,H){
  const blur=SV.gaussBlur(Tlab,W,H,1.6);
  const L=new Float64Array(W*H);
  for(let i=0;i<W*H;i++)L[i]=blur[i*3];
  const edge=new Float64Array(W*H);
  const at=(x,y)=>L[(y<0?0:y>=H?H-1:y)*W+(x<0?0:x>=W?W-1:x)];
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const gx=-at(x-1,y-1)+at(x+1,y-1)-2*at(x-1,y)+2*at(x+1,y)-at(x-1,y+1)+at(x+1,y+1);
    const gy=-at(x-1,y-1)-2*at(x,y-1)-at(x+1,y-1)+at(x-1,y+1)+2*at(x,y+1)+at(x+1,y+1);
    edge[y*W+x]=Math.hypot(gx,gy);
  }
  return edge;
}

// mean of a flat H*W*3 field over full block×block blocks. Invalid cells are
// excluded from the average; a block with no valid cell gets count 0.
function blockMean(field,valid,W,H,block){
  const nbY=Math.floor(H/block),nbX=Math.floor(W/block),nb=nbY*nbX;
  const mb=new Float64Array(nb*3),cnt=new Int32Array(nb);
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){
    const b=by*nbX+bx;let s0=0,s1=0,s2=0,c=0;
    for(let dy=0;dy<block;dy++)for(let dx=0;dx<block;dx++){
      const i=(by*block+dy)*W+(bx*block+dx);
      if(valid&&!valid[i])continue;
      const o=i*3;s0+=field[o];s1+=field[o+1];s2+=field[o+2];c++;
    }
    cnt[b]=c;
    if(c){mb[b*3]=s0/c;mb[b*3+1]=s1/c;mb[b*3+2]=s2/c}
  }
  return {nbY,nbX,nb,mb,cnt};
}

// convex-hull mixing dictionary over subset S: M=|ALPHAS|·|S|² entries.
// 'lab': α·Lab(a)+(1−α)·Lab(c) (evaluation caliber, reference MS table).
// 'phys': Lab(α·lin(a)+(1−α)·lin(c)) (Yule-Nielsen n=1, physical caliber).
function mixDictionary(pal,S,model){
  const n=S.length,FLAB=pal.LAB,LIN=pal.LIN,M=ALPHAS.length*n*n;
  const V=new Float64Array(M*3),lab=[0,0,0];
  for(let ai=0;ai<ALPHAS.length;ai++){
    const a=ALPHAS[ai];
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const ca=S[i],cc=S[j],idx=(ai*n+i)*n+j,o=idx*3;
      if(model==='phys'){
        const la=LIN[ca],lc=LIN[cc];
        CM.linearToLabInto(lab,a*la[0]+(1-a)*lc[0],a*la[1]+(1-a)*lc[1],a*la[2]+(1-a)*lc[2]);
        V[o]=lab[0];V[o+1]=lab[1];V[o+2]=lab[2];
      }else{
        const oa=ca*3,oc=cc*3;
        V[o]=a*FLAB[oa]+(1-a)*FLAB[oc];
        V[o+1]=a*FLAB[oa+1]+(1-a)*FLAB[oc+1];
        V[o+2]=a*FLAB[oa+2]+(1-a)*FLAB[oc+2];
      }
    }
  }
  return {n,M,V};
}

// per-block (a,c,α) by L1 nearest dictionary entry, with δ≤tau feasibility on
// BOTH colors (blended_delta vs the block target) and a nearest-single-color
// fallback when no pair is feasible. Mirrors solve_mix / solve_mix_phys.
function solveMix(mb,cnt,pal,S,tau,model){
  const nb=cnt.length,{n,M,V}=mixDictionary(pal,S,model);
  const FLAB=pal.LAB,nn=S.length;
  const ca=new Int32Array(nb),cc=new Int32Array(nb),ka=new Int32Array(nb);
  const ok=new Uint8Array(nn);
  for(let b=0;b<nb;b++){
    if(!cnt[b]){ca[b]=0;cc[b]=0;ka[b]=0;continue}
    const o=b*3,m0=mb[o],m1=mb[o+1],m2=mb[o+2];
    if(tau>0){
      for(let i=0;i<nn;i++){const p=S[i]*3;ok[i]=CM.hybridDeltaE(m0,m1,m2,FLAB[p],FLAB[p+1],FLAB[p+2])<=tau?1:0}
    }
    let best=Infinity,bi=-1;
    for(let ai=0;ai<ALPHAS.length;ai++)for(let i=0;i<nn;i++){
      if(tau>0&&!ok[i])continue;
      for(let j=0;j<nn;j++){
        if(tau>0&&!ok[j])continue;
        const idx=(ai*n+i)*n+j,q=idx*3;
        const d=Math.abs(m0-V[q])+Math.abs(m1-V[q+1])+Math.abs(m2-V[q+2]);
        if(d<best){best=d;bi=idx}
      }
    }
    if(bi<0){
      // fallback: nearest single color (a==c, α=1 → ka=4), always allowed
      let bd=Infinity,bc=S[0];
      for(let i=0;i<nn;i++){const p=S[i]*3;const d=Math.abs(m0-FLAB[p])+Math.abs(m1-FLAB[p+1])+Math.abs(m2-FLAB[p+2]);if(d<bd){bd=d;bc=S[i]}}
      ca[b]=bc;cc[b]=bc;ka[b]=4;continue;
    }
    const ai=Math.floor(bi/(n*n)),rem=bi%(n*n);
    ca[b]=S[Math.floor(rem/n)];cc[b]=S[rem%n];ka[b]=Math.round(ALPHAS[ai]*4);
  }
  return {ca,cc,ka};
}

// lay (ca,cc,ka) into a full grid: each block = 2×2 sub-tiles (each repeated
// 2×2 → 4×4), the first ka sub-tiles in blue-noise RANK order get color a, the
// rest color c. Same-color connected domain ≥4 → singleton naturally 0 inside
// a block. Only full blocks are written; the remainder strip keeps the base.
function layMix(ca,cc,ka,nbY,nbX,W,H,block,seed){
  const out=new Int32Array(W*H).fill(-1),half=block>>1;
  const ord=[0,0,0,0];
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){
    const b=by*nbX+bx,phase=(by*7+bx*13+seed)&3;
    for(let i=0;i<4;i++)ord[i]=i;
    const key=i=>(RANK[i]+phase)&3;
    // insertion sort indices by key ascending (keys are a permutation of 0..3)
    for(let a=1;a<4;a++){const k=ord[a],kv=key(k);let c=a-1;while(c>=0&&key(ord[c])>kv){ord[c+1]=ord[c];c--}ord[c+1]=k}
    const sub=[cc[b],cc[b],cc[b],cc[b]];
    for(let i=0;i<ka[b];i++)sub[ord[i]]=ca[b];
    for(let sy=0;sy<2;sy++)for(let sx=0;sx<2;sx++){
      const color=sub[sy*2+sx];
      for(let dy=0;dy<half;dy++)for(let dx=0;dx<half;dx++){
        out[(by*block+sy*half+dy)*W+(bx*block+sx*half+dx)]=color;
      }
    }
  }
  return out;
}

// block-level low-freq residual R_b = mean_{p∈b} Σ_s w_s·mean_channels|E_s(p)|
function blockResidual(Tlab,labels,prep,W,H,block){
  const rec=SV.recField(labels,prep);
  const E=SV.residualScales(Tlab,rec,W,H,SV.WMS_SIGMAS);
  const total=W*H,cell=new Float64Array(total);
  for(let s=0;s<E.length;s++){const e=E[s],w=SV.WMS_WEIGHTS[s];
    for(let i=0;i<total;i++){const o=i*3;cell[i]+=w*(Math.abs(e[o])+Math.abs(e[o+1])+Math.abs(e[o+2]))/3}}
  const nbY=Math.floor(H/block),nbX=Math.floor(W/block),R=new Float64Array(nbY*nbX);
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){
    let s=0;for(let dy=0;dy<block;dy++)for(let dx=0;dx<block;dx++)s+=cell[(by*block+dy)*W+(bx*block+dx)];
    R[by*nbX+bx]=s/(block*block);
  }
  return {nbY,nbX,R};
}

// HYB-GATE: content-adaptive convex-hull mixing on the top-f scoring blocks.
// Returns a NEW label grid (raw splice; the caller applies monotone singleton
// cleanup — v6 hybrid_gate always cleans, so the pipeline forces it when hull
// is on). f<=0 → bit-identical copy of the base layout.
function hybGate(result,src,pal,W,H,opts){
  const o=opts||{};
  const f=o.f==null?0.30:o.f;
  const tau=o.tau==null?25:o.tau;
  const lambda=o.lambda==null?0.5:o.lambda;
  const block=o.block||BLOCK;
  const model=o.model==='lab'?'lab':'phys';
  const seed=o.seed|0;
  const prep=SV.prepare(src,pal,W,H,8);
  const {Tlab,valid,n}=prep;
  if(f<=0)return {result:Int32Array.from(result),mixed:0,blocks:0,model,colors:n};
  // subset S: explicit ⊆ palette, else the full palette
  let S;
  if(o.subset&&o.subset.length){S=Array.from(new Set(o.subset.filter(c=>c>=0&&c<n))).sort((a,b)=>a-b)}
  else{S=[];for(let c=0;c<n;c++)S.push(c)}
  if(!S.length)S=[0];
  // linear-light source field for the physical block target
  const Tlin=new Float64Array(W*H*3);
  for(let i=0;i<W*H;i++){const v=i*4;
    if(!valid[i])continue;
    Tlin[i*3]=CM.srgbToLinear(src[v]);Tlin[i*3+1]=CM.srgbToLinear(src[v+1]);Tlin[i*3+2]=CM.srgbToLinear(src[v+2]);
  }
  // full mixed layout (every block), then the gate selects which blocks to take
  let bm,mbLab;
  if(model==='phys'){
    bm=blockMean(Tlin,valid,W,H,block);
    mbLab=new Float64Array(bm.nb*3);const lab=[0,0,0];
    for(let b=0;b<bm.nb;b++){if(!bm.cnt[b])continue;CM.linearToLabInto(lab,bm.mb[b*3],bm.mb[b*3+1],bm.mb[b*3+2]);mbLab[b*3]=lab[0];mbLab[b*3+1]=lab[1];mbLab[b*3+2]=lab[2]}
  }else{
    bm=blockMean(Tlab,valid,W,H,block);mbLab=bm.mb;
  }
  const {ca,cc,ka}=solveMix(mbLab,bm.cnt,pal,S,tau,model);
  const gMix=layMix(ca,cc,ka,bm.nbY,bm.nbX,W,H,block,seed);
  // gate score = normalized residual − λ·normalized edge
  const {nbY,nbX,R}=blockResidual(Tlab,result,prep,W,H,block);
  const edge=structureEdge(Tlab,W,H);
  const nb=nbY*nbX,Eb=new Float64Array(nb);
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){
    let s=0;for(let dy=0;dy<block;dy++)for(let dx=0;dx<block;dx++)s+=edge[(by*block+dy)*W+(bx*block+dx)];
    Eb[by*nbX+bx]=s/(block*block);
  }
  let rMean=0,eMean=0;for(let b=0;b<nb;b++){rMean+=R[b];eMean+=Eb[b]}
  rMean=rMean/nb+1e-9;eMean=eMean/nb+1e-9;
  const score=new Float64Array(nb),order=new Int32Array(nb);
  for(let b=0;b<nb;b++){score[b]=R[b]/rMean-lambda*(Eb[b]/eMean);order[b]=b}
  // sort blocks by score descending (stable insertion sort; nb is small)
  const idx=Array.from(order).sort((a,b)=>score[b]-score[a]||a-b);
  const nSel=Math.max(1,Math.round(f*nb));
  const sel=new Uint8Array(nb);
  for(let i=0;i<nSel&&i<idx.length;i++)sel[idx[i]]=1;
  // splice selected blocks from gMix, keep the FEAS20 base elsewhere
  const out=Int32Array.from(result);
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){
    if(!sel[by*nbX+bx])continue;
    for(let dy=0;dy<block;dy++)for(let dx=0;dx<block;dx++){
      const i=(by*block+dy)*W+(bx*block+dx);out[i]=gMix[i];
    }
  }
  return {result:out,mixed:nSel,blocks:nb,model,colors:S.length};
}

export {ALPHAS,RANK,BLOCK,structureEdge,blockMean,mixDictionary,solveMix,layMix,blockResidual,hybGate};