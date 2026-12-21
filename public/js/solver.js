/* Beadify · L4 iterative solvers (B-tier, world-frontier port)
   Faithful typed-array port of the bead-design-handoff reference prototypes:
   - B1 PEL  (beadify.py:pel / beadify_v2.py:pel_v2): ICM checkerboard labeling
     with a zero-mean low-pass multi-scale feedback term, Oklab Potts smooth
     (×26) and a soft island penalty. Drives singleton components toward 0 by
     neighborhood cooperation rather than per-pixel independence.
   - B2 DPP/FEAS (beadify_v3.py:dpp / beadify_v5.py:dpp_feasible): SERIAL
     coordinate descent on the hard repair set R = isolated ∪ singleton
     (FEAS adds {δ>τ}), directly minimizing the 4-scale Gaussian multi-scale
     objective. Each accepted bead change updates the residual scales by the
     EXACT edge-folded impulse response, so the objective is strictly
     monotone non-increasing. Checkerboard-parallel would break monotonicity
     (σ=6.4 kernel radius 19 → same-batch supports overlap), hence serial.
   - B3 JPS (beadify_v4.py:jps): DPP over the full palette → one-shot
     "delete color + reproject" cost per color (λ=0, decoupled from the
     perceptual tradeoff) → keep the K colors with the LARGEST deletion cost
     (most irreplaceable) → reproject. Selection costs MUST use λ=0.

   All solvers are OPT-IN and return a NEW grid; the input is never mutated.
   The default pipeline path never calls them, so the grid stays bit-identical.
   ES module: page + worker + node tests. Depends on colormath + appearance. */
import * as CM from './colormath.js';
import * as AP from './appearance.js';

// ---- multi-scale viewing model (beadify_v2.py:viewing_weights) ----
// σ → retinal frequency f=1/(2σθ); weight w=1/(1+(f/f_c)²)=σ²/(1+σ²),
// normalized. Low-frequency (far-view) error dominates. Over (0.8,1.6,3.2,6.4)
// this is ≈[.1302,.2400,.3040,.3258] — the same CSF weights advisor.wms uses.
// This is a reproducible low-frequency-dominant approximation, NOT a calibrated
// human CSF/MTF (that needs psychophysics; see FRONTIER_RESEARCH §7).
const WMS_SIGMAS=[0.8,1.6,3.2,6.4];
function viewingWeights(sigmas){
  const w=sigmas.map(s=>s*s/(1+s*s));
  const sum=w.reduce((a,b)=>a+b,0);
  return w.map(x=>x/sum);
}
const WMS_WEIGHTS=viewingWeights(WMS_SIGMAS);

function gaussKernel(sigma){
  const r=Math.max(1,Math.floor(3*sigma));
  const k=new Float64Array(2*r+1);let sum=0;
  for(let i=-r;i<=r;i++){const t=i/sigma,v=Math.exp(-0.5*t*t);k[i+r]=v;sum+=v}
  for(let i=0;i<k.length;i++)k[i]/=sum;
  return {r,k};
}

// separable Gaussian convolution with EDGE padding on a flat (H*W*3) field.
// Matches beadify.py:gauss_blur (np.pad edge + convolve valid, vertical then
// horizontal). Edge clamp == edge padding for a symmetric kernel.
function gaussBlur(field,W,H,sigma){
  const {r,k}=gaussKernel(sigma);
  const tmp=new Float64Array(W*H*3),out=new Float64Array(W*H*3);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const di=(y*W+x)*3;
    for(let c=0;c<3;c++){
      let acc=0;
      for(let t=-r;t<=r;t++){
        let yy=y+t;if(yy<0)yy=0;else if(yy>=H)yy=H-1;
        acc+=k[t+r]*field[(yy*W+x)*3+c];
      }
      tmp[di+c]=acc;
    }
  }
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const di=(y*W+x)*3;
    for(let c=0;c<3;c++){
      let acc=0;
      for(let t=-r;t<=r;t++){
        let xx=x+t;if(xx<0)xx=0;else if(xx>=W)xx=W-1;
        acc+=k[t+r]*tmp[(y*W+xx)*3+c];
      }
      out[di+c]=acc;
    }
  }
  return out;
}

// Exact 1D unit-impulse response under edge padding (beadify_v3.py:resp1d).
// At a boundary the impulse is copied into the padding region, so the response
// is "folded" / enhanced there — NOT a translation-invariant kernel. This is
// what makes the incremental residual update exact at the grid edges.
function resp1d(n,p,sigma){
  const {r,k}=gaussKernel(sigma);
  const v=new Float64Array(n+2*r);
  v[p+r]=1;
  if(p===0)for(let i=0;i<r;i++)v[i]=1;
  if(p===n-1)for(let i=n+r;i<n+2*r;i++)v[i]=1;
  const out=new Float64Array(n);
  for(let i=0;i<n;i++){let acc=0;for(let j=0;j<k.length;j++)acc+=v[i+j]*k[j];out[i]=acc}
  return out;
}

// ---- shared preparation ----
function flatLabOf(pal){return pal.LAB instanceof Float64Array?pal.LAB:CM.flatLab(pal.LAB)}

// target Lab field (sRGB→CIELAB D65, same space as pal.LAB), valid-cell mask,
// top-k Oklab candidates per cell, and the palette Oklab distance matrix.
function prepare(src,pal,W,H,k){
  const FLAB=flatLabOf(pal),n=FLAB.length/3,total=W*H;
  const Tlab=new Float64Array(total*3);
  const valid=new Uint8Array(total);
  const okT=new Float64Array(total*3);
  const lab=[0,0,0],ok=[0,0,0];
  for(let i=0;i<total;i++){
    const v=i*4;
    // alpha < 128 → empty peg: excluded from the solve, residual forced to 0
    if(src[v+3]<128){valid[i]=0;continue}
    valid[i]=1;
    CM.rgbToLabInto(lab,src[v],src[v+1],src[v+2]);
    Tlab[i*3]=lab[0];Tlab[i*3+1]=lab[1];Tlab[i*3+2]=lab[2];
    AP.rgbToOklabInto(ok,src[v],src[v+1],src[v+2]);
    okT[i*3]=ok[0];okT[i*3+1]=ok[1];okT[i*3+2]=ok[2];
  }
  // palette Oklab coords + pairwise distance matrix (D_ok)
  const okP=new Float64Array(n*3);
  for(let c=0;c<n;c++){const pr=pal.RGB[c];AP.rgbToOklabInto(ok,pr[0],pr[1],pr[2]);okP[c*3]=ok[0];okP[c*3+1]=ok[1];okP[c*3+2]=ok[2]}
  const Dok=new Float64Array(n*n);
  for(let a=0;a<n;a++)for(let b=0;b<n;b++){
    const oa=a*3,ob=b*3,dl=okP[oa]-okP[ob],da=okP[oa+1]-okP[ob+1],db=okP[oa+2]-okP[ob+2];
    Dok[a*n+b]=Math.sqrt(dl*dl+da*da+db*db);
  }
  // top-k candidates per cell by Oklab Euclidean distance (beadify.py:candidates)
  const kk=Math.min(k,n);
  const cand=new Int32Array(total*kk);
  const dist=new Float64Array(n),order=new Int32Array(n);
  for(let i=0;i<total;i++){
    if(!valid[i]){for(let j=0;j<kk;j++)cand[i*kk+j]=0;continue}
    const ot=i*3;
    for(let c=0;c<n;c++){
      const oc=c*3,dl=okT[ot]-okP[oc],da=okT[ot+1]-okP[oc+1],db=okT[ot+2]-okP[oc+2];
      dist[c]=dl*dl+da*da+db*db;order[c]=c;
    }
    // partial selection of the kk smallest (insertion sort on the index array)
    for(let a=1;a<n;a++){const key=order[a],kd=dist[key];let b=a-1;while(b>=0&&dist[order[b]]>kd){order[b+1]=order[b];b--}order[b+1]=key}
    for(let j=0;j<kk;j++)cand[i*kk+j]=order[j];
  }
  return {FLAB,n,total,Tlab,valid,okT,okP,Dok,cand,kk};
}

// rec Lab field from labels; empty/invalid cells borrow the target (0 residual)
function recField(labels,P){
  const {FLAB,total,Tlab,valid}=P;
  const rec=new Float64Array(total*3);
  for(let i=0;i<total;i++){
    const v=labels[i],o=i*3;
    if(!valid[i]||v<0||v>=P.n){rec[o]=Tlab[o];rec[o+1]=Tlab[o+1];rec[o+2]=Tlab[o+2];continue}
    const po=v*3;rec[o]=FLAB[po];rec[o+1]=FLAB[po+1];rec[o+2]=FLAB[po+2];
  }
  return rec;
}

// residual scales E_s = G_s * (T - rec)  (beadify_v3.py:residual_scales)
function residualScales(Tlab,rec,W,H,sigmas){
  const total=W*H,diff=new Float64Array(total*3);
  for(let i=0;i<total*3;i++)diff[i]=Tlab[i]-rec[i];
  return sigmas.map(s=>gaussBlur(diff,W,H,s));
}

// objective = Σ_s w_s · mean(|E_s|)  (beadify_v3.py:objective). Lower is better.
function objectiveFromE(E,W,H,weights){
  const m=W*H*3;let sum=0;
  for(let s=0;s<E.length;s++){
    const e=E[s];let acc=0;for(let i=0;i<m;i++)acc+=Math.abs(e[i]);
    sum+=weights[s]*(acc/m);
  }
  return sum;
}
function msObjective(Tlab,labels,P,W,H,sigmas,weights){
  return objectiveFromE(residualScales(Tlab,recField(labels,P),W,H,sigmas),W,H,weights);
}

// hard repair set R = isolated (edge-padded 4-neighbors all differ) ∪ singleton
// (same-color 4-connected component of size 1). Matches beadify_v2.py:repair_mask
// + beadify.py:singleton_mask. Empty pegs (-1) are never in R.
function repairMask(labels,W,H,valid){
  const total=W*H,R=new Uint8Array(total);
  // isolated: edge-padded neighbors (boundary clones of self → never isolated)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x,v=labels[i];
    if(!valid[i]||v<0)continue;
    const up=y>0?labels[i-W]:v,dn=y<H-1?labels[i+W]:v,lf=x>0?labels[i-1]:v,rt=x<W-1?labels[i+1]:v;
    if(up!==v&&dn!==v&&lf!==v&&rt!==v)R[i]=1;
  }
  // singleton: flood-fill same-color components, mark size-1
  const seen=new Uint8Array(total),stack=new Int32Array(total);
  for(let i=0;i<total;i++){
    const v=labels[i];if(!valid[i]||v<0||seen[i])continue;
    let sp=0,size=0,only=i;stack[sp++]=i;seen[i]=1;
    while(sp>0){
      const p=stack[--sp];size++;only=p;const x=p%W;
      if(x>0){const q=p-1;if(!seen[q]&&labels[q]===v){seen[q]=1;stack[sp++]=q}}
      if(x<W-1){const q=p+1;if(!seen[q]&&labels[q]===v){seen[q]=1;stack[sp++]=q}}
      if(p>=W){const q=p-W;if(!seen[q]&&labels[q]===v){seen[q]=1;stack[sp++]=q}}
      if(p<total-W){const q=p+W;if(!seen[q]&&labels[q]===v){seen[q]=1;stack[sp++]=q}}
    }
    if(size===1)R[only]=1;
  }
  return R;
}

// deterministic RNG (mulberry32) so a solve is reproducible without numpy's rng
function rngFactory(seed){
  let a=seed>>>0;
  return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
}
function shuffled(n,rng){
  const a=new Int32Array(n);for(let i=0;i<n;i++)a[i]=i;
  for(let i=n-1;i>0;i--){const j=Math.floor(rng()*(i+1)),t=a[i];a[i]=a[j];a[j]=t}
  return a;
}

// ============================ B1 · PEL ============================
// ICM checkerboard, iters rounds. Each round: low-pass (σ=1.4) target & current
// reconstruction, feed back the ZERO-MEAN difference (the v1 brightness-bias
// fix), then on each parity pick the candidate minimizing
//   w_perc·hybridΔE(target,c) + w_smooth·26·Σ_nb Oklab(c,nb) + w_island·8·e^{-same}
// (beadify_v2.py:pel_v2 soft island; the ×26 puts Oklab on the ΔE scale).
function pel(result,src,pal,W,H,opts){
  const o=opts||{};
  const iters=o.iters==null?2:Math.max(1,o.iters|0);
  const wPerc=o.wPerc==null?1.0:o.wPerc,wSmooth=o.wSmooth==null?0.12:o.wSmooth;
  const wIsland=o.wIsland==null?0.12:o.wIsland,feedback=o.feedback==null?0.70:o.feedback;
  const P=prepare(src,pal,W,H,o.k==null?8:o.k|0);
  const {FLAB,n,total,Tlab,valid,Dok,cand,kk}=P;
  const labels=Int32Array.from(result);
  const sigma=1.4;
  const Tblur=gaussBlur(Tlab,W,H,sigma);
  const lab=[0,0,0];
  for(let it=0;it<iters;it++){
    const rec=recField(labels,P);
    const Rblur=gaussBlur(rec,W,H,sigma);
    // zero-mean feedback per channel (else DC offset brightens the whole grid)
    const mean=[0,0,0];let cnt=0;
    for(let i=0;i<total;i++){if(!valid[i])continue;cnt++;const o3=i*3;for(let c=0;c<3;c++)mean[c]+=Tblur[o3+c]-Rblur[o3+c]}
    if(cnt)for(let c=0;c<3;c++)mean[c]/=cnt;
    const target=new Float64Array(total*3);
    for(let i=0;i<total;i++){const o3=i*3;for(let c=0;c<3;c++)target[o3+c]=Tlab[o3+c]+(Tblur[o3+c]-Rblur[o3+c]-mean[c])*feedback}
    for(let parity=0;parity<2;parity++){
      for(let y=0;y<H;y++)for(let x=0;x<W;x++){
        if(((x+y)&1)!==parity)continue;
        const i=y*W+x,v=labels[i];
        if(!valid[i]||v<0)continue;
        const up=y>0?labels[i-W]:v,dn=y<H-1?labels[i+W]:v,lf=x>0?labels[i-1]:v,rt=x<W-1?labels[i+1]:v;
        const nb=[up,dn,lf,rt],t3=i*3;
        let best=v,bestCost=Infinity;
        for(let j=0;j<kk;j++){
          const c=cand[i*kk+j];if(c<0||c>=n)continue;
          const po=c*3;
          const dPerc=CM.hybridDeltaE(target[t3],target[t3+1],target[t3+2],FLAB[po],FLAB[po+1],FLAB[po+2]);
          let smooth=0,same=0;
          for(let t=0;t<4;t++){const b=nb[t];if(b>=0&&b<n){smooth+=Dok[c*n+b];if(b===c)same++}}
          const cost=wPerc*dPerc+wSmooth*26.0*smooth+wIsland*8.0*Math.exp(-same);
          if(cost<bestCost){bestCost=cost;best=c}
        }
        labels[i]=best;
      }
    }
  }
  return {result:labels};
}

// ====================== B2 · DPP / FEAS repair ======================
// SERIAL coordinate descent on R. For each position, the candidate giving the
// largest objective decrease is chosen via the analytic gain (exact incremental
// residual), then the residual scales are updated in place. gain>0 ⟺ objective
// strictly decreases → monotone. FEAS (tau>0) restricts R to R∪{δ>τ} and
// candidates to {δ≤τ}. S!=null restricts candidates to a palette subset.
function dppSolve(result,src,pal,W,H,opts){
  const o=opts||{};
  const rounds=o.rounds==null?3:Math.max(1,o.rounds|0);
  const tau=o.tau==null?0:o.tau;            // 0 = plain DPP; 20 = FEAS20
  const sigmas=o.sigmas||WMS_SIGMAS;
  const weights=o.weights||viewingWeights(sigmas);
  const localLambda=o.localLambda==null?0:o.localLambda;
  const P=prepare(src,pal,W,H,o.k==null?8:o.k|0);
  const {FLAB,n,total,Tlab,valid,Dok,cand,kk}=P;
  const labels=Int32Array.from(result);
  const S=o.S?new Set(o.S):null;
  const Sa=S?Array.from(S).sort((a,b)=>a-b):null;
  const rng=rngFactory(o.seed==null?0:o.seed|0);
  // per-scale radius + cached 1D impulse responses (fast_kernels: only H+W distinct)
  const prep0=sigmas.map(s=>{
    const {r}=gaussKernel(s);
    const ry=new Array(H),rx=new Array(W);
    for(let y=0;y<H;y++)ry[y]=resp1d(H,y,s);
    for(let x=0;x<W;x++)rx[x]=resp1d(W,x,s);
    return {r,ry,rx};
  });
  const hist=[];
  const lab=[0,0,0];
  for(let round=0;round<rounds;round++){
    const R=repairMask(labels,W,H,valid);
    if(tau>0){
      for(let i=0;i<total;i++){
        if(!valid[i]||labels[i]<0)continue;
        const v=labels[i],t3=i*3,po=v*3;
        if(CM.hybridDeltaE(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[po],FLAB[po+1],FLAB[po+2])>tau)R[i]=1;
      }
    }
    const ys=[];for(let i=0;i<total;i++)if(R[i])ys.push(i);
    if(!ys.length)break;
    const E=residualScales(Tlab,recField(labels,P),W,H,sigmas);
    if(o.track)hist.push(objectiveFromE(E,W,H,weights));
    const order=shuffled(ys.length,rng);
    for(let oi=0;oi<order.length;oi++){
      const i=ys[order[oi]],y=(i/W)|0,x=i%W,cur=labels[i];
      if(cur<0)continue;
      // candidate set: top-k (∩S), fallback nearest-8 in S; FEAS filters δ≤τ
      const set=new Set();
      for(let j=0;j<kk;j++){const c=cand[i*kk+j];if(c>=0&&c<n&&(!S||S.has(c)))set.add(c)}
      if(S&&set.size<4&&Sa){
        const near=Sa.slice().sort((a,b)=>Dok[cur*n+a]-Dok[cur*n+b]).slice(0,8);
        for(const c of near)set.add(c);
      }
      let C=Array.from(set).sort((a,b)=>a-b);
      const t3=i*3,po=cur*3;
      if(tau>0)C=C.filter(c=>{const q=c*3;return CM.hybridDeltaE(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[q],FLAB[q+1],FLAB[q+2])<=tau});
      if(!C.length)continue;
      // analytic gain per candidate (omit the common 1/(3HW) constant — argmax
      // and the gain>0 monotonicity test are unaffected)
      const gain=new Float64Array(C.length);
      const dCur=localLambda>0?CM.hybridDeltaE(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[po],FLAB[po+1],FLAB[po+2]):0;
      for(let s=0;s<sigmas.length;s++){
        const {r,ry,rx}=prep0[s],Es=E[s],w=weights[s];
        const y0=Math.max(0,y-r),y1=Math.min(H-1,y+r),x0=Math.max(0,x-r),x1=Math.min(W-1,x+r);
        const rys=ry[y],rxs=rx[x];
        // old L1 over the window (same for every candidate)
        let old=0;
        for(let qy=y0;qy<=y1;qy++){const kvY=rys[qy];for(let qx=x0;qx<=x1;qx++){
          const kv=kvY*rxs[qx];if(kv===0)continue;const o3=(qy*W+qx)*3;
          old+=Math.abs(Es[o3])+Math.abs(Es[o3+1])+Math.abs(Es[o3+2]);
        }}
        for(let ci=0;ci<C.length;ci++){
          const c=C[ci],q3=c*3;
          const d0=FLAB[q3]-FLAB[po],d1=FLAB[q3+1]-FLAB[po+1],d2=FLAB[q3+2]-FLAB[po+2];
          let nw=0;
          for(let qy=y0;qy<=y1;qy++){const kvY=rys[qy];for(let qx=x0;qx<=x1;qx++){
            const kv=kvY*rxs[qx];if(kv===0)continue;const o3=(qy*W+qx)*3;
            nw+=Math.abs(Es[o3]-d0*kv)+Math.abs(Es[o3+1]-d1*kv)+Math.abs(Es[o3+2]-d2*kv);
          }}
          gain[ci]+=w*(old-nw);
          if(localLambda>0){
            const dNew=CM.hybridDeltaE(Tlab[t3],Tlab[t3+1],Tlab[t3+2],FLAB[q3],FLAB[q3+1],FLAB[q3+2]);
            gain[ci]+=3.0*localLambda*(dCur-dNew);
          }
        }
      }
      let bj=0;for(let ci=1;ci<C.length;ci++)if(gain[ci]>gain[bj])bj=ci;
      if(gain[bj]<=1e-9)continue;
      const bc=C[bj],b3=bc*3;
      const d0=FLAB[b3]-FLAB[po],d1=FLAB[b3+1]-FLAB[po+1],d2=FLAB[b3+2]-FLAB[po+2];
      labels[i]=bc;
      // exact incremental residual update: E_s(q) -= Δ·K_{s,p}(q)
      for(let s=0;s<sigmas.length;s++){
        const {r,ry,rx}=prep0[s],Es=E[s];
        const y0=Math.max(0,y-r),y1=Math.min(H-1,y+r),x0=Math.max(0,x-r),x1=Math.min(W-1,x+r);
        const rys=ry[y],rxs=rx[x];
        for(let qy=y0;qy<=y1;qy++){const kvY=rys[qy];for(let qx=x0;qx<=x1;qx++){
          const kv=kvY*rxs[qx];if(kv===0)continue;const o3=(qy*W+qx)*3;
          Es[o3]-=d0*kv;Es[o3+1]-=d1*kv;Es[o3+2]-=d2*kv;
        }}
      }
    }
    if(o.track){
      hist.push(msObjective(Tlab,labels,P,W,H,sigmas,weights));
      if(hist.length>2&&Math.abs(hist[hist.length-1]-hist[hist.length-2])<1e-9)break;
    }
  }
  return {result:labels,objective:msObjective(Tlab,labels,P,W,H,sigmas,weights),hist};
}

// deterministic remap of out-of-subset labels to the nearest in-subset color by
// Oklab distance (beadify_v4.py:remap_to_S / trim_colors second step).
function remapToS(labels,P,S){
  const {Dok,n}=P,Sa=Array.from(S).sort((a,b)=>a-b),out=Int32Array.from(labels);
  if(!Sa.length)return out;
  const inS=new Uint8Array(n);for(const c of Sa)inS[c]=1;
  for(let i=0;i<out.length;i++){
    const v=out[i];if(v<0||v>=n||inS[v])continue;
    let best=Sa[0],bd=Infinity;
    for(const c of Sa){const d=Dok[v*n+c];if(d<bd){bd=d;best=c}}
    out[i]=best;
  }
  return out;
}

// ============================ B3 · JPS ============================
// min_{S,|S|≤K} min_{G∈S} L(G,I). (1) DPP over the full palette → G0;
// (2) one-shot deletion cost per used color with λ=0 (decoupled from the
// perceptual tradeoff — letting λ in makes the subset jump → fake Pareto);
// (3) keep the K colors with the LARGEST deletion cost; (4) reproject in S.
function jps(result,src,pal,W,H,opts){
  const o=opts||{};
  const K=Math.max(1,o.K==null?16:o.K|0);
  const sigmas=o.sigmas||WMS_SIGMAS,weights=o.weights||viewingWeights(sigmas);
  const P=prepare(src,pal,W,H,o.k==null?8:o.k|0);
  const {n,total,valid}=P;
  // G0: full-palette DPP repair of the incoming (dithered) labeling
  const g0=dppSolve(result,src,pal,W,H,{rounds:o.rounds==null?3:o.rounds|0,sigmas,weights,seed:o.seed,k:o.k}).result;
  const used=new Int32Array(n);
  for(let i=0;i<total;i++){const v=g0[i];if(valid[i]&&v>=0&&v<n)used[v]++}
  const Sall=[];for(let c=0;c<n;c++)if(used[c]>0)Sall.push(c);
  if(Sall.length<=K){
    const fin=dppSolve(g0,src,pal,W,H,{rounds:3,sigmas,weights,S:Sall,seed:o.seed,k:o.k});
    return {result:fin.result,colors:Sall.slice(),objective:fin.objective};
  }
  // one-shot deletion costs (λ=0): L after removing color a + reprojecting
  const costs=new Map();
  for(const a of Sall){
    const Sp=Sall.filter(c=>c!==a);
    const rem=remapToS(g0,P,Sp);
    const r=dppSolve(rem,src,pal,W,H,{rounds:1,sigmas,weights,S:Sp,localLambda:0,seed:o.seed,k:o.k});
    costs.set(a,r.objective);
  }
  // keep the K most irreplaceable (largest deletion cost)
  const keep=Sall.slice().sort((a,b)=>costs.get(b)-costs.get(a)).slice(0,K);
  const Sj=new Set(keep);
  const rem=remapToS(g0,P,Sj);
  const fin=dppSolve(rem,src,pal,W,H,{rounds:3,sigmas,weights,S:Sj,localLambda:o.localLambda==null?0:o.localLambda,seed:o.seed,k:o.k});
  return {result:fin.result,colors:keep.sort((a,b)=>a-b),objective:fin.objective,costs};
}

export {WMS_SIGMAS,WMS_WEIGHTS,viewingWeights,gaussKernel,gaussBlur,resp1d,
  prepare,recField,residualScales,msObjective,objectiveFromE,repairMask,
  rngFactory,pel,dppSolve,remapToS,jps};