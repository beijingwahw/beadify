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
  function fidelity(result,src,pal,gridW,gridH){
    const n=result.length,palLen=pal.LAB.length/3;
    const perCell=new Float32Array(n);
    // typed percentile buffers (the boxed sorted/bSorted arrays churned one
    // Number object per cell on every quality-chip / heatmap recompute)
    const sorted=new Float64Array(n),bSorted=new Float64Array(bw0(gridW)*bh0(gridH));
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
      perCell[i]=d;sum+=d;sorted[cnt++]=d;
      const x=i%gridW,y=(i-x)/gridW;
      const b=((y>>1)*bw+(x>>1))*6;
      acc[b]+=CM.srgbToLinear(src[i*4]);acc[b+1]+=CM.srgbToLinear(src[i*4+1]);acc[b+2]+=CM.srgbToLinear(src[i*4+2]);
      const pr=pal.RGB[v];
      acc[b+3]+=CM.srgbToLinear(pr[0]);acc[b+4]+=CM.srgbToLinear(pr[1]);acc[b+5]+=CM.srgbToLinear(pr[2]);
      cnts[(y>>1)*bw+(x>>1)]++;
    }
    sorted.subarray(0,cnt).sort();
    const p95=cnt?sorted[Math.min(cnt-1,Math.ceil(cnt*0.95)-1)]:0;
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
    return {perCell,mean:cnt?sum/cnt:0,p95,blockMean:bCnt?bSum/bCnt:0,blockP95:bP95,bad};
  }
  const bw0=w=>Math.max(1,(w+1)>>1),bh0=h=>Math.max(1,(h+1)>>1);

  // same mapping as the on-screen fidelity chip: 100 - 7·mean, clamped
  function scoreOf(mean){return Math.max(0,Math.min(100,Math.round(100-mean*7)))}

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
      maxColors:j.maxColors||0,stock:null,metric:j.metric||null,pal,onProgress:null,onPhase});
    const f=fidelity(o.result,src,pal,j.gridW,j.gridH);
    const seen=new Set();let beads=0;
    const lim=pal.LAB.length/3;
    for(let i=0;i<o.result.length;i++){const v=o.result[i];if(v>=0&&v<lim){beads++;seen.add(v)}}
    const row={cols:j.gridW,gridW:j.gridW,gridH:j.gridH,mode:j.mode,
      mean:f.blockMean,p95:f.blockP95,cellMean:f.mean,bad:f.bad,
      colors:seen.size,beads,score:scoreOf(f.blockMean),dither:o.dither,sub:o.sub};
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

export {fidelity,scoreOf,refOf,scan,scanChunked,advise};
