/* Beadify · quality advisor (page + worker + node tests)
   Two layers on top of the ΔE infrastructure:
   - fidelity(): per-cell ΔE (heatmap semantics) AND block-mean ΔE. The block
     metric averages 2×2 cell areas in LINEAR light before comparing in Lab —
     human vision integrates over area, so dithering (which deliberately moves
     individual beads off nearest-color) scores correctly on the block metric
     while looking worse on the per-cell one. That is exactly why both exist.
   - scan()/advise(): run the pipeline across configs (columns × mode), score
     each, extract the Pareto front (score/colors/beads) and recommend a
     balanced knee point. ES module; depends on colormath.js + pipeline.js. */
import * as CM from './colormath.js';
import * as BP from './pipeline.js';

  // -> {perCell:Float32Array, mean, p95, blockMean, blockP95, bad}
  // pal: {LAB: Float64Array(n*3) flat, RGB: [[r,g,b],...]}
  // `bad` counts result indices that don't address the palette — the sync
  // path has no worker token gate. Invalid cells are NaN in perCell so the
  // heatmap renderer skips them (0 would paint them as PERFECT deviation,
  // exactly where the grid is invalid)
  function assessFidelity(result,src,pal,gridW,gridH,full){
    const n=result.length,palLen=pal.LAB.length/3;
    const perCell=new Float32Array(n);
    // typed percentile buffers (the boxed sorted/bSorted arrays churned one
    // Number object per cell on every quality-chip / heatmap recompute)
    const sorted=full?new Float64Array(n):null,bSorted=new Float64Array(bw0(gridW)*bh0(gridH));
    let sum=0,cnt=0,bad=0;
    // 2×2 block accumulators in linear light (odd edges just have 1 cell)
    const bw=bw0(gridW),bh=bh0(gridH);
    const acc=new Float64Array(bw*bh*6); // srcLin r,g,b + beadLin r,g,b
    const cnts=new Int32Array(bw*bh);
    const lab=[0,0,0];
    for(let i=0;i<n;i++){
      const v=result[i];
      if(v<0||v>=palLen){perCell[i]=NaN;bad++;continue} // NaN: renderer skips invalid cells (0 painted them as perfect)
      const o=v*3;
      CM.rgbToLabInto(lab,src[i*4],src[i*4+1],src[i*4+2]);
      const d=CM.deltaE2000(lab[0],lab[1],lab[2],pal.LAB[o],pal.LAB[o+1],pal.LAB[o+2]);
      perCell[i]=d;sum+=d;if(sorted)sorted[cnt]=d;cnt++;
      const x=i%gridW,y=(i-x)/gridW;
      const b=((y>>1)*bw+(x>>1))*6;
      acc[b]+=CM.srgbToLinear(src[i*4]);acc[b+1]+=CM.srgbToLinear(src[i*4+1]);acc[b+2]+=CM.srgbToLinear(src[i*4+2]);
      const pr=pal.RGB[v];
      acc[b+3]+=CM.srgbToLinear(pr[0]);acc[b+4]+=CM.srgbToLinear(pr[1]);acc[b+5]+=CM.srgbToLinear(pr[2]);
      cnts[(y>>1)*bw+(x>>1)]++;
    }
    if(sorted)sorted.subarray(0,cnt).sort();
    const p95=cnt&&sorted?sorted[Math.min(cnt-1,Math.ceil(cnt*0.95)-1)]:0;
    // block pass: ΔE between block-averaged source and block-averaged beads.
    // linearToLab feeds the Float64 linear means DIRECTLY to Lab — the old
    // linearToSrgb255 round-trip quantized each mean to 8 bits and injected
    // up to ~0.3 ΔE of systematic bias into the number the advisor optimizes
    let bSum=0,bCnt=0;
    for(let b=0;b<bw*bh;b++){
      const c=cnts[b];if(!c)continue;
      const o=b*6;
      const sLab=CM.linearToLab(acc[o]/c,acc[o+1]/c,acc[o+2]/c);
      const bLab=CM.linearToLab(acc[o+3]/c,acc[o+4]/c,acc[o+5]/c);
      const d=CM.deltaE2000(sLab[0],sLab[1],sLab[2],bLab[0],bLab[1],bLab[2]);
      bSum+=d;bSorted[bCnt++]=d;
    }
    bSorted.subarray(0,bCnt).sort();
    const bP95=bCnt?bSorted[Math.min(bCnt-1,Math.ceil(bCnt*0.95)-1)]:0;
    // L5 manufacturability: singleton component rate (lone beads, hardest to
    // place). Additive — the ΔE fields above are unchanged.
    const ss=BP.singletonStats(result,gridW,gridH);
    if(!full)return {perCell,mean:cnt?sum/cnt:0,blockMean:bCnt?bSum/bCnt:0,blockP95:bP95,bad,
      singleton:ss.singletonRate,singletons:ss.singletons};
    // B4 multi-scale far-view error (additive; the per-cell/block fields above
    // are unchanged). ms = 3-scale low-pass Lab L1; wms = CSF-weighted 4-scale.
    const ms=multiScale(result,src,pal,gridW,gridH);
    return {perCell,mean:cnt?sum/cnt:0,p95,blockMean:bCnt?bSum/bCnt:0,blockP95:bP95,bad,
      singleton:ss.singletonRate,singletons:ss.singletons,isolated:ss.isolatedRate,
      ms:ms.ms,wms:ms.wms};
  }
  const bw0=w=>Math.max(1,(w+1)>>1),bh0=h=>Math.max(1,(h+1)>>1);
  function fidelity(result,src,pal,gridW,gridH){return assessFidelity(result,src,pal,gridW,gridH,true)}
  // The ordinary view reports regional P95; individual-cell P95 and the
  // multi-scale advisor result are not read there. Keep the same hot math.
  function workbenchFidelity(result,src,pal,gridW,gridH){return assessFidelity(result,src,pal,gridW,gridH,false)}

  // same mapping as the on-screen fidelity chip: 100 - 7·mean, clamped
  function scoreOf(mean){return Math.max(0,Math.min(100,Math.round(100-mean*7)))}

  // ---- B4: multi-scale perceptual error (MS) + composite manufacturability ----
  // Per-cell ΔE and the 2×2 blockMean each measure ONE spatial scale. A bead
  // pattern viewed at arm's length is low-pass filtered by the eye's CSF/MTF,
  // so the honest far-view error integrates over several scales (FRONTIER L_perc:
  // Σ_s w_s · ΔE(G_σ*c(G), G_σ*I)). multiScale builds a LINEAR-LIGHT box pyramid
  // (successive 2×2 averages — averaging in linear light, not gamma sRGB, is the
  // same physics blockMean uses) of source vs rendered beads and reports the mean
  // Lab L1 at each scale. Dither that looks noisy per-cell scores well here because
  // the eye averages it; a flat wrong-color field does not. Additive: fidelity()'s
  // existing fields are unchanged. Empty/invalid cells contribute nothing (the
  // blockMean convention). Deterministic (pure box averages, no randomness).
  //   scales[0] = per-cell L1, scales[1..3] = 2×/4×/8× low-pass L1
  //   ms  = mean of the 3 low-pass scales (the "3-scale low-pass L1" metric)
  //   wms = CSF 4-scale weighted [.13,.24,.30,.33] (fine→coarse; coarse dominates,
  //         matching the eye's far-view integration)
  const CSF_W=[0.13,0.24,0.30,0.33];
  function multiScale(result,src,pal,gridW,gridH){
    const palLen=pal.LAB.length/3,total=gridW*gridH;
    let w=gridW,h=gridH;
    let acc=new Float64Array(total*6); // per cell: srcLin r,g,b + beadLin r,g,b
    let cnt=new Int32Array(total);
    const lin=pal.LIN;
    for(let i=0;i<total;i++){
      const v=result[i];if(v<0||v>=palLen)continue;
      const o=i*6;
      acc[o]=CM.srgbToLinear(src[i*4]);acc[o+1]=CM.srgbToLinear(src[i*4+1]);acc[o+2]=CM.srgbToLinear(src[i*4+2]);
      const bl=lin&&lin[v];
      if(bl){acc[o+3]=bl[0];acc[o+4]=bl[1];acc[o+5]=bl[2]}
      else{const pr=pal.RGB[v];acc[o+3]=CM.srgbToLinear(pr[0]);acc[o+4]=CM.srgbToLinear(pr[1]);acc[o+5]=CM.srgbToLinear(pr[2])}
      cnt[i]=1;
    }
    const labS=[0,0,0],labB=[0,0,0];
    const levelL1=()=>{
      let sum=0,n=0;const m=w*h;
      for(let i=0;i<m;i++){
        const c=cnt[i];if(!c)continue;const o=i*6;
        CM.linearToLabInto(labS,acc[o]/c,acc[o+1]/c,acc[o+2]/c);
        CM.linearToLabInto(labB,acc[o+3]/c,acc[o+4]/c,acc[o+5]/c);
        sum+=(Math.abs(labS[0]-labB[0])+Math.abs(labS[1]-labB[1])+Math.abs(labS[2]-labB[2]))/3;n++;
      }
      return n?sum/n:0;
    };
    const scales=[levelL1()];
    for(let s=0;s<3;s++){
      if(w===1&&h===1)break; // cannot downsample a single cell further
      const nw=Math.max(1,(w+1)>>1),nh=Math.max(1,(h+1)>>1);
      const na=new Float64Array(nw*nh*6),nc=new Int32Array(nw*nh);
      for(let y=0;y<h;y++){
        const by=y>>1;
        for(let x=0;x<w;x++){
          const si=y*w+x,c=cnt[si];if(!c)continue;
          const di=by*nw+(x>>1),so=si*6,dst=di*6;
          na[dst]+=acc[so];na[dst+1]+=acc[so+1];na[dst+2]+=acc[so+2];
          na[dst+3]+=acc[so+3];na[dst+4]+=acc[so+4];na[dst+5]+=acc[so+5];
          nc[di]+=c;
        }
      }
      acc=na;cnt=nc;w=nw;h=nh;
      scales.push(levelL1());
    }
    // small grids: repeat the coarsest available scale so wMS stays well-defined
    while(scales.length<4)scales.push(scales[scales.length-1]);
    const ms=(scales[1]+scales[2]+scales[3])/3;
    const wms=CSF_W[0]*scales[0]+CSF_W[1]*scales[1]+CSF_W[2]*scales[2]+CSF_W[3]*scales[3];
    return {ms,wms,scales};
  }

  // composite manufacturability score (FRONTIER §5): lower-is-better for MS,
  // singleton rate, color count K and BOM bags; higher-is-better for minUse (the
  // smallest per-color usage — avoiding "buy a 1000-bag for 3 beads"). Each part
  // is min-max normalized ACROSS THE BATCH (the honest boundary: scores are only
  // comparable within one normalization set, never across batches), mapped so
  // best→1, then 1 − weighted sum (weights .40/.32/.12/.08/.08). Returns one score
  // in [0,1] per row, higher = better. A single-row batch normalizes to a vacuous
  // 0.5 per part (no spread) — callers ranking one config should read the raw
  // parts, not the composite. `bags` may be omitted (defaults to colors, a proxy
  // when bag-size data is absent).
  const COMPOSITE_W={ms:0.40,singleton:0.32,minUse:0.12,colors:0.08,bags:0.08};
  function compositeParts(result,pal,gridW,gridH,src,bags){
    const ms=multiScale(result,src,pal,gridW,gridH).ms;
    const ss=BP.singletonStats(result,gridW,gridH);
    const palLen=pal.LAB.length/3,counts=new Int32Array(palLen);
    let beads=0;
    for(let i=0;i<result.length;i++){const v=result[i];if(v>=0&&v<palLen){counts[v]++;beads++}}
    let colors=0,minUse=Infinity;
    for(let c=0;c<palLen;c++)if(counts[c]>0){colors++;if(counts[c]<minUse)minUse=counts[c]}
    if(!beads)minUse=0;
    return {ms,singleton:ss.singletonRate,minUse,colors,bags:bags==null?colors:bags};
  }
  function compositeScore(parts){
    if(!parts||!parts.length)return [];
    const keys=['ms','singleton','minUse','colors','bags'];
    const lower={ms:true,singleton:true,minUse:false,colors:true,bags:true};
    const lo={},hi={};
    for(const k of keys){
      let mn=Infinity,mx=-Infinity;
      for(const p of parts){const v=p[k];if(v<mn)mn=v;if(v>mx)mx=v}
      lo[k]=mn;hi[k]=mx;
    }
    return parts.map(p=>{
      let weighted=0;
      for(const k of keys){
        const span=hi[k]-lo[k];
        // no spread -> vacuous 0.5 (a single-row batch carries no ranking info)
        const t=span>1e-12?(p[k]-lo[k])/span:0.5;
        const good=lower[k]?1-t:t; // map so best→1
        weighted+=COMPOSITE_W[k]*good;
      }
      return weighted; // already "higher = better" (sum of normalized goodness)
    });
  }

  // ---- reference-scale scoring (advisor cross-config ranking) ----
  // Own-scale blockMean is blind to resolution loss: every config is compared
  // against ITS OWN downsampled source — the downsample already destroyed the
  // detail, so a 29-col grid scored even with 128 cols (measured on a
  // detail-rich image: perfect 29/48/64/96/128 → 80/83/82/82/81) and the
  // knee recommendation landed on visibly blurry configs. Fix: render every
  // config's bead grid up to a COMMON reference grid — the finest scanned
  // config's src (that src IS the source resampled to the reference
  // resolution) — and score there. Detail loss then shows as real ΔE
  // (same image: 8.2/7.9/7.6/6.7/2.7 — properly separated). When all jobs
  // share one grid the reference IS that grid and scores are identical to
  // the old semantics.
  function refCtxOf(jobs){
    let best=null;
    for(const j of jobs)if(!best||j.gridW>best.gridW||(j.gridW===best.gridW&&j.gridH>best.gridH))best=j;
    return best?{src:best.src&&best.src.data?best.src.data:best.src,gridW:best.gridW,gridH:best.gridH}:null;
  }
  // informative reference: only mixed-grid batches need one — a uniform
  // batch's reference degenerates to its own grid (refMean==mean), so it is
  // skipped to keep the legacy row shape on single-grid scans
  function refOf(jobs){
    if(jobs.length<2)return null;
    const j0=jobs[0];
    for(const j of jobs)if(j.gridW!==j0.gridW||j.gridH!==j0.gridH)return refCtxOf(jobs);
    return null;
  }
  // block-constant upscale of a config's bead grid onto the reference grid:
  // each reference cell takes the color of the bead covering its center
  function renderToRef(result,gridW,gridH,refW,refH){
    const idx=new Int32Array(refW*refH);
    for(let y=0;y<refH;y++){
      const gy=Math.min(gridH-1,(y*gridH/refH)|0)*gridW;
      for(let x=0;x<refW;x++)idx[y*refW+x]=result[gy+Math.min(gridW-1,(x*gridW/refW)|0)];
    }
    return idx;
  }

  // one scan config -> one scored row (shared by scan and scanChunked)
  function scanRow(j,pal,onPhase,ref){
    const src=j.src&&j.src.data?j.src.data:j.src;
    const o=BP.process({src,gridW:j.gridW,gridH:j.gridH,mode:j.mode,
      maxColors:j.maxColors||0,stock:null,metric:j.metric||null,dither:j.dither||'fs',clean:j.clean==='contour'?'contour':!!j.clean,
      pel:j.pel,repair:j.repair,feas:j.feas,jps:!!j.jps,hull:j.hull,pal,onProgress:null,onPhase});
    const f=fidelity(o.result,src,pal,j.gridW,j.gridH);
    const seen=new Set();let beads=0;
    const lim=pal.LAB.length/3;
    for(let i=0;i<o.result.length;i++){const v=o.result[i];if(v>=0&&v<lim){beads++;seen.add(v)}}
    const row={cols:j.gridW,gridW:j.gridW,gridH:j.gridH,mode:j.mode,
      mean:f.blockMean,p95:f.blockP95,cellMean:f.mean,bad:f.bad,
      colors:seen.size,beads,score:scoreOf(f.blockMean),dither:o.dither,sub:o.sub,singleton:f.singleton,
      ms:f.ms,wms:f.wms};
    if(ref){
      const rf=fidelity(renderToRef(o.result,j.gridW,j.gridH,ref.gridW,ref.gridH),
        ref.src,pal,ref.gridW,ref.gridH);
      row.refMean=rf.blockMean;row.score=scoreOf(rf.blockMean);
    }
    return row;
  }

  // jobs: [{src: ImageData|Uint8ClampedArray, gridW, gridH, mode, maxColors, metric}]
  // -> [{cols,gridW,gridH,mode,mean(block),p95,cellMean,colors,beads,score,dither,sub}]
  // onPhase: optional liveness beats forwarded into the pipeline (a heavy
  // config is silent for its whole duration otherwise)
  function scan(jobs,pal,onProgress,onPhase,ref){
    // batch call without an explicit reference: derive it from the jobs
    // (finest grid, only when grids are mixed). Single-job calls (worker
    // scans one config per turn) MUST pass ref explicitly — auto-deriving
    // from one job would silently degenerate the reference to that config's
    // own grid.
    if(!ref)ref=refOf(jobs);
    const out=[];let done=0;
    for(const j of jobs){
      out.push(scanRow(j,pal,onPhase,ref));
      done++;if(onProgress)onProgress(done,jobs.length);
    }
    return out;
  }

  // cooperative twin for the sync fallback (worker unavailable): one config
  // per `yieldTo()` turn with a `shouldStop()` re-check before each, so the
  // scan overlay can paint per-config progress and Escape/cancel stays live.
  // A throw inside a config is caught and returned ({error}) — the sync loop
  // it replaces ran all 15 configs in ONE macrotask with no handler, freezing
  // the tab for the whole scan and stranding the modal forever on a throw.
  // Returns null when shouldStop() fired (superseded/cancelled mid-scan).
  async function scanChunked(jobs,pal,onProgress,onPhase,yieldTo,shouldStop,ref){
    if(!ref)ref=refOf(jobs);
    const out=[];let done=0;
    for(const j of jobs){
      if(shouldStop&&shouldStop())return null;
      if(yieldTo)await yieldTo();
      let row;
      try{row=scanRow(j,pal,onPhase,ref)}
      catch(err){return {error:String(err&&err.message||err)}}
      out.push(row);
      done++;if(onProgress)onProgress(done,jobs.length);
    }
    return out;
  }

  // Pareto front over (maximize score, minimize colors, minimize beads) plus a
  // balanced recommendation. The knee is the DIMINISHING-RETURNS ELBOW: over
  // the per-column best chain (one point per column count — beads are
  // determined by the size; modes at the same size cost no extra beads), the
  // point farthest (perpendicular, axes normalized) from the first→last
  // chord — where extra beads stop buying proportional score. A fixed "-3
  // points of best" margin was tuned for the old near-flat own-scale scores:
  // under reference-scale scoring the finest config opens a large gap and the
  // margin rule degenerates into "just pick the best scorer" (max size, max
  // cost). Falls back to the margin rule when the chain has <3 points, is
  // near-collinear, or the elbow would give up >40% of the best score.
  function advise(results){
    if(!results||!results.length)return null;
    // all-invalid configs (bad==all cells: empty/transparent result, or
    // indices that address no palette slot) score a VACUOUS 100 — mean over
    // zero valid cells — and used to sweep the whole Pareto front as the
    // free-est point. A config with no valid bead carries no information:
    // drop it, and answer null (empty result) when nothing measurable is left.
    const measurable=results.filter(r=>r.beads>0);
    if(!measurable.length)return null;
    const dominates=(b,a)=>b.score>=a.score&&b.colors<=a.colors&&b.beads<=a.beads&&
      (b.score>a.score||b.colors<a.colors||b.beads<a.beads);
    const front=measurable.filter(a=>!measurable.some(b=>b!==a&&dominates(b,a)));
    if(!front.length)return null;
    const byBeads=[...front].sort((a,b)=>a.beads-b.beads||b.score-a.score);
    const byScore=[...front].sort((a,b)=>b.score-a.score);
    const bestScore=byScore[0].score;
    let best=byBeads.find(r=>r.score>=bestScore-3)||byScore[0];
    // elbow over the per-column best chain
    const chainMap=new Map();
    for(const r of byBeads){const c=chainMap.get(r.cols);if(!c||r.score>c.score)chainMap.set(r.cols,r)}
    const chain=[...chainMap.values()].sort((a,b)=>a.beads-b.beads);
    if(chain.length>=3){
      const r0=chain[0],r1=chain[chain.length-1];
      const spanX=r1.beads-r0.beads,spanY=r1.score-r0.score;
      // spanY<5 (~0.7 ΔE): near-flat front — normalization would amplify pure
      // noise into a fake elbow; the margin rule's cheap pick is the honest answer
      if(spanX>0&&spanY>=5){
        // discrete max-curvature knee on the normalized chain: the interior
        // point where the marginal score-per-bead slope PEAKS then starts to
        // fall (prev-segment slope minus next-segment slope maximal). Catches
        // both sagging curves and the flat-then-jump shape (detail payoff only
        // at the finest size) that a chord-sag distance measures as straight.
        let maxC=0,knee=null;
        for(let i=1;i<chain.length-1;i++){
          const a=chain[i-1],r=chain[i],b=chain[i+1];
          const dx1=((r.beads-r0.beads)/spanX)-((a.beads-r0.beads)/spanX)||1e-9;
          const dx2=((b.beads-r0.beads)/spanX)-((r.beads-r0.beads)/spanX)||1e-9;
          const s1=(((r.score-r0.score)/spanY)-((a.score-r0.score)/spanY))/dx1;
          const s2=(((b.score-r0.score)/spanY)-((r.score-r0.score)/spanY))/dx2;
          const c=s1-s2;
          if(c>maxC){maxC=c;knee=r}
        }
        if(knee&&maxC>0.05&&knee.score>=bestScore*0.6)best=knee;
      }
    }
    // at the recommended SIZE, take the best mode — modes trade compute, not
    // beads, so the highest scorer at the knee's column count is free quality
    for(const r of front)if(r.cols===best.cols&&r.score>best.score)best=r;
    return {front,best,leaner:byBeads[0],finer:byScore[0]};
  }

export {fidelity,workbenchFidelity,scoreOf,refOf,scan,scanChunked,advise,multiScale,compositeParts,compositeScore,CSF_W,COMPOSITE_W};
