/* Beadify · shared beadification pipeline (page sync-fallback + worker + node tests)
   Image RGBA -> bead-index grid. Three quality tiers, color-count limiting
   (k-means++/Lloyd in OKLab + greedy residual refill) and stock-aware matching.
   ES module (page sync-fallback + module worker + node tests).
   Depends on colormath.js + appearance.js. */
import * as CM from './colormath.js';
import * as AP from './appearance.js';
import * as SV from './solver.js';
import * as HL from './hull.js';
import * as FR from './frontier.js';
import * as AX from './apex.js';
import * as PC from './perceptual.js';
import * as RA from './adaptive.js';
import * as PH from './physical.js';
import * as VD from './vds.js';
import {cleanCraft,CRAFT_BLOCK_SLACK} from './craft-clean.js';

  // ---- module-level hot-path helpers (no per-pixel closure allocation) ----
  const FLAT_T2=100; // flood-fill threshold (RGB² distance) for region consolidation
  // push q onto the flood-fill stack when it's within FLAT_T2 of the seed color
  function tryPush(stack,sp,visited,alphaMask,src,q,sr,sg,sb){
    if(visited[q]||!alphaMask[q])return sp;
    const o=q*4,dr=src[o]-sr,dg=src[o+1]-sg,db=src[o+2]-sb;
    if(dr*dr+dg*dg+db*db<=FLAT_T2){visited[q]=1;stack[sp++]=q}
    return sp;
  }
  // diffuse an error share into a neighbor cell (Floyd-Steinberg)
  function diffuse(buf,alphaMask,gridW,gridH,x,y,dx,dy,er,eg,eb,fr){
    const nx=x+dx,ny=y+dy;if(nx<0||nx>=gridW||ny<0||ny>=gridH)return;
    const nidx=ny*gridW+nx;if(alphaMask[nidx]===0)return;
    const o=nidx*3;buf[o]+=er*fr;buf[o+1]+=eg*fr;buf[o+2]+=eb*fr;
  }
  // per-channel std-dev over a 3x3 window (sum s / sum-of-squares q, count n)
  function chanStd(s,q,n){let v=q/n-(s/n)*(s/n);return v>0?Math.sqrt(v):0}

  // accepted quality tiers (see the mode fallback in process)
  const MODES=new Set(['basic','medium','perfect']);

  // ---- subset selection: pick the <=K beads that best cover THIS image ----
  // two implementations share the greedy residual-refill tail:
  //  - pickSubset (v3): k-means++ seeding (Arthur & Vassilvitskii 2007) +
  //    Lloyd iterations clustered in OKLab (Ottosson 2020 — Euclidean there
  //    tracks ΔE2000 far better than CIELAB's ΔE76 geometry, so k-means
  //    distortion stops over-investing centers in Lab's stretched regions),
  //    then centers snap to beads and everything downstream (voting,
  //    interchange, benchmark) is judged in CIEDE2000 — the objective the
  //    advisor scores. clusterOf lets tests select the old Lab geometry.
  //  - pickSubsetLegacy: median-cut boxes + centroid snap (the original).
  // Both are deterministic; benchmarks live in test/corebench.test.js.

  function mulberry32(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}

  // sampled-point budget: ~6000. floor() let the (6000,12000) band stride at
  // 1 — a 128×93 grid (11904 opaque cells) sampled EVERY cell, 2× the budget
  // exactly where grid sizes are common; round() keeps <9000 at stride 1 and
  // caps the 9000-12000 band at ~6000. Deterministic (pure function of count).
  const strideFor=count=>Math.max(1,Math.round(count/6000));

  // flat sampler: coords go straight into a stride-3 Float64Array sized to
  // EXACTLY the sampled-point count (ceil(count/stride)) — the boxed
  // []-of-triples intermediate (~12k short-lived arrays per pass, 3 passes
  // per selection) was pure GC churn inside exactly the stage the liveness
  // beats exist to cover. `ofInto(out,r,g,b)` is the allocation-free twin of
  // a coords function (rgbToLabInto / rgbToOklabInto — bit-identical math).
  function sampleFlat(src,gridW,gridH,ofInto){
    const of=ofInto||CM.rgbToLabInto;
    const total=gridW*gridH;
    let count=0;for(let i=0;i<total;i++)if(src[i*4+3]>=128)count++;
    if(count===0)return null;
    const stride=strideFor(count);
    const pts=new Float64Array(Math.ceil(count/stride)*3);
    const c=[0,0,0];let n=0,seen=0;
    for(let i=0;i<total;i++){
      if(src[i*4+3]<128)continue;
      if((seen++%stride)!==0)continue;
      of(c,src[i*4],src[i*4+1],src[i*4+2]);
      pts[n*3]=c[0];pts[n*3+1]=c[1];pts[n*3+2]=c[2];n++;
    }
    return n?pts:null;
  }
  // boxed variant for pickSubsetLegacy's median-cut (it sorts point lists)
  function samplePts(src,gridW,gridH,coordsOf){
    const of=coordsOf||CM.rgbToLab;
    const total=gridW*gridH;
    let count=0;for(let i=0;i<total;i++)if(src[i*4+3]>=128)count++;
    if(count===0)return null;
    const stride=strideFor(count);
    const pts=[];let seen=0;
    for(let i=0;i<total;i++){if(src[i*4+3]<128)continue;if((seen++%stride)!==0)continue;pts.push(of(src[i*4],src[i*4+1],src[i*4+2]))}
    return pts.length?pts:null;
  }

  // greedy refill by residual-error voting: each sampled point votes for its
  // full-palette nearest bead, weighted by the improvement over the current
  // chosen set, until K (or no positive gain). The nearest bead / distance
  // don't depend on `chosen`, so they're computed once (every 13th point).
  // Votes live in three parallel typed arrays (point offset, bead, distance)
  // — the {p,bi,db}-object-per-vote list was steady allocation churn; the
  // values and their ORDER are unchanged, so results stay bit-identical.
  function greedyRefill(chosen,inSet,K,P,FL,fullNearest,allow){
    const nP=P.length/3;
    const vp=new Int32Array(nP),vbi=new Int32Array(nP),vdb=new Float64Array(nP);
    let V=0;
    for(let pi=0;pi<nP;pi+=13){ // every 13th sampled point
      const s=pi*3;
      const bi=fullNearest(P[s],P[s+1],P[s+2]);
      if(bi<0)continue;
      if(allow&&!allow(bi))continue; // out-of-stock beads can't take a slot
      const bo=bi*3;
      vp[V]=s;vbi[V]=bi;
      vdb[V]=CM.deltaE2000(P[s],P[s+1],P[s+2],FL[bo],FL[bo+1],FL[bo+2]);
      V++;
    }
    // incremental nearest-chosen distance per vote: the nearest distance only
    // decreases as the set grows, so each round folds in just the newest bead
    // — O(votes·K) ΔE total instead of recomputing every member every round
    // (O(votes·K²), ~1.2M ΔE at K=72). Bit-identical results.
    const dn=new Float64Array(V).fill(Infinity);
    const fold=bi=>{
      const bo=bi*3,fl0=FL[bo],fl1=FL[bo+1],fl2=FL[bo+2];
      for(let v=0;v<V;v++){
        const p=vp[v];
        const dd=CM.deltaE2000(P[p],P[p+1],P[p+2],fl0,fl1,fl2);
        if(dd<dn[v])dn[v]=dd;
      }
    };
    for(let ci=0;ci<chosen.length;ci++)fold(chosen[ci]); // seed with k-means picks
    const votes=new Map(); // reused across rounds: clear() === fresh insertion order
    while(chosen.length<K){
      votes.clear();
      for(let v=0;v<V;v++){
        const bi=vbi[v];
        if(inSet.has(bi))continue;
        if(allow&&!allow(bi))continue;
        const gain=dn[v]-vdb[v];
        if(gain<=0)continue;
        votes.set(bi,(votes.get(bi)||0)+gain);
      }
      let bestI=-1,bestGain=0;
      votes.forEach((g,i)=>{if(g>bestGain){bestGain=g;bestI=i}});
      if(bestI<0)break;
      inSet.add(bestI);chosen.push(bestI);
      fold(bestI);
    }
  }

  const sqd=(P,pi,C,ci)=>{const dr=P[pi]-C[ci],dg=P[pi+1]-C[ci+1],db=P[pi+2]-C[ci+2];return dr*dr+dg*dg+db*db};

  // v3: k-means++ / Lloyd, snap to beads in Lab, refill + interchange to K,
  // ALL judged by the ΔE2000 objective. Two ideas beyond v2:
  //  - cluster in OKLab by default (Euclidean there tracks ΔE2000 far better
  //    than CIELAB's ΔE76 geometry), with Lab available via `clusterOf`;
  //  - deterministic multi-restart: 4 (seed × space) runs, each refined, and
  //    the run with the lowest true ΔE2000 set error wins. k-means is a local
  //    heuristic; a single seed/space choice could leave several ΔE on the
  //    table (measured: up to 7% on hue-clustered art at low K).
  // `allow(i)` (optional) gates which beads may occupy a slot — used for
  // stock-aware selection so the K budget is never wasted on beads with
  // zero stock (they'd be per-pixel-substituted later anyway).
  function pickSubset(src,gridW,gridH,K,PAL_LAB,fullNearest,allow,clusterOf,onPhase){
    const okToLab=c=>{const rgb=AP.oklabToSrgb255(c[0],c[1],c[2]);return CM.rgbToLab(rgb[0],rgb[1],rgb[2])};
    const spaces=clusterOf
      ?[{ofInto:(out,r,g,b)=>{const c=clusterOf(r,g,b);out[0]=c[0];out[1]=c[1];out[2]=c[2]},toLab:c=>c}] // explicit space (tests / rollback): exact single run
      :[{ofInto:AP.rgbToOklabInto,toLab:okToLab},{ofInto:CM.rgbToLabInto,toLab:c=>c}];
    // explicit clusterOf = the pre-v4 single-run contract (one seed); default
    // diversifies over seeds AND spaces
    const seeds=clusterOf?[0x9E3779B9]:[0x9E3779B9,0x85EBCA6B];
    const FL=PAL_LAB instanceof Float64Array?PAL_LAB:CM.flatLab(PAL_LAB);
    const palLen=FL.length/3;
    let snapNearest=fullNearest;
    if(allow){
      // gated matcher for center->bead snapping (built once, O(n log n))
      const CHR=new Float64Array(palLen);
      for(let i=0;i<palLen;i++){const o=i*3;CHR[i]=Math.sqrt(FL[o+1]*FL[o+1]+FL[o+2]*FL[o+2])}
      snapNearest=CM.createMatcher(FL,CHR,allow);
    }
    K=Math.max(1,Math.min(K,palLen));
    if(K>=palLen){const all=[];for(let i=0;i<palLen;i++)all.push(i);return all}
    // objective space is CIEDE2000 over Lab (what the advisor scores):
    // re-sample the SAME pixels in Lab (the stride is count-derived, so
    // cluster-space and objective passes hit identical samples). sampleFlat
    // hands back the exact-count stride-3 Float64Array directly
    const Pobj=sampleFlat(src,gridW,gridH);
    if(!Pobj)return null;
    const nObj=Pobj.length/3;
    // ΔE2000 distance columns shared across ALL restarts (the standing
    // members dominate every trial and never change between restarts).
    // LRU-capped: interchange probes up to 48 random candidates per restart,
    // and an unbounded cache transiently held ~(K+48) × 48KB Float64Arrays
    // (~6MB at 6k samples) — an evicted column recomputes identically, so
    // results stay bit-identical while peak memory stops scaling with trials
    const COL_CACHE_MAX=64;
    const colCache=new Map();
    const col=bi=>{
      let c=colCache.get(bi);
      if(c===undefined){
        c=new Float64Array(nObj);
        const o=bi*3,l0=FL[o],l1=FL[o+1],l2=FL[o+2];
        for(let s=0;s<nObj;s++){const p=s*3;c[s]=CM.deltaE2000(Pobj[p],Pobj[p+1],Pobj[p+2],l0,l1,l2)}
        if(colCache.size>=COL_CACHE_MAX)colCache.delete(colCache.keys().next().value);
        colCache.set(bi,c);
      }else{
        colCache.delete(bi);colCache.set(bi,c); // refresh LRU position (Map insertion order)
      }
      return c;
    };
    const runOnce=(seed,space,P)=>{
      const n=P.length/3;
      const centers=new Float64Array(K*3);
      const rnd=mulberry32(seed);
      // k-means++ seeding: D²-weighted picks concentrate centers where the
      // image actually lives, without median-cut's axis-split blind spots
      let i0=Math.floor(rnd()*n);
      centers[0]=P[i0*3];centers[1]=P[i0*3+1];centers[2]=P[i0*3+2];
      const D=new Float64Array(n).fill(Infinity);
      for(let c=1;c<K;c++){
        const o=(c-1)*3;let tot=0;
        for(let i=0;i<n;i++){const d=sqd(P,i*3,centers,o);if(d<D[i])D[i]=d;tot+=D[i]}
        let r=rnd()*tot,j=0,acc=0;
        for(;j<n;j++){acc+=D[j];if(acc>=r)break}
        if(j>=n)j=n-1;
        centers[c*3]=P[j*3];centers[c*3+1]=P[j*3+1];centers[c*3+2]=P[j*3+2];
      }
      // Lloyd iterations (10 is past convergence for bead-count K)
      const sum=new Float64Array(K*3);const cnt=new Int32Array(K);
      for(let it=0;it<10;it++){
        sum.fill(0);cnt.fill(0);
        let far=-1,fd=-1;
        for(let i=0;i<n;i++){
          let best=0,bd=Infinity;
          for(let c=0;c<K;c++){const d=sqd(P,i*3,centers,c*3);if(d<bd){bd=d;best=c}}
          sum[best*3]+=P[i*3];sum[best*3+1]+=P[i*3+1];sum[best*3+2]+=P[i*3+2];cnt[best]++;
          if(bd>fd){fd=bd;far=i}
        }
        for(let c=0;c<K;c++){
          if(!cnt[c]){ // empty cluster: reseed at the worst-served point
            centers[c*3]=P[far*3];centers[c*3+1]=P[far*3+1];centers[c*3+2]=P[far*3+2];
            continue;
          }
          centers[c*3]=sum[c*3]/cnt[c];centers[c*3+1]=sum[c*3+1]/cnt[c];centers[c*3+2]=sum[c*3+2]/cnt[c];
        }
      }
      // cluster centers (clustering space) -> Lab -> nearest AVAILABLE beads
      // (dedup; refill compensates)
      const chosen=[];const inSet=new Set();
      for(let c=0;c<K;c++){
        const lab=space.toLab([centers[c*3],centers[c*3+1],centers[c*3+2]]);
        const bi=snapNearest(lab[0],lab[1],lab[2]);
        if(bi>=0&&!inSet.has(bi)){inSet.add(bi);chosen.push(bi)}
      }
      greedyRefill(chosen,inSet,K,Pobj,FL,fullNearest,allow);
      const err=interchangeRefine(chosen,K,Pobj,FL,allow,col);
      return {chosen,err};
    };
    let best=null,bestErr=Infinity;
    for(const space of spaces){
      // samples in THIS clustering space, computed once per space (flat,
      // exact-count — no boxed intermediate)
      const P=sampleFlat(src,gridW,gridH,space.ofInto);
      if(!P)continue;
      for(const seed of seeds){
        // one liveness beat per restart: k-means + interchange each run for
        // hundreds of ms on big palettes, and this whole selection stage
        // otherwise emits nothing until the pixel loop starts
        if(onPhase)onPhase('subset');
        const r=runOnce(seed,space,P);
        // `<=` picks the FIRST run on ties; err=Infinity (K=1) still yields a set
        if(r.chosen.length&&(!best||r.err<=bestErr)){bestErr=r.err;best=r.chosen}
      }
    }
    if(!best)return null;
    best.sort((x,y)=>x-y);
    return best;
  }

  // Teitz–Bart interchange local search: escape k-means local minima by
  // trying bead swaps (add a random unchosen bead, drop the member whose
  // removal hurts least). Best/second-best distances per sample make each
  // drop evaluation O(P). Deterministic (seeded); measured: an extra ~30%
  // quantization-error cut on cluster-poor images where k-means under-covers.
  // `col(bi)` supplies per-bead ΔE2000 distance columns (cached by the
  // caller — shared across restarts); returns the final mean nearest-ΔE2000
  // so pickSubset can rank restarts under the true objective.
  function interchangeRefine(chosen,K,P,FL,allow,col){
    if(chosen.length<2||K<2)return Infinity;
    const palLen=FL.length/3;
    if(chosen.length>=palLen)return Infinity;
    const Pn=P.length/3;
    const bestD=new Float64Array(Pn),secD=new Float64Array(Pn),bestM=new Int32Array(Pn);
    const evalSet=(members)=>{
      // per-sample best & second-best member distances
      let err=0;
      secD.fill(Infinity);
      // 每成员的 ΔE 列先取齐再进样本循环：col() 命中时是 get+delete+set
      // 三连 Map 变动，旧实现把它放在「每样本×每成员」的内层（Pn×K 次/
      // 场评估，~43 万次 churn）——列值是纯函数，LRU 命中与否不改变取值，
      // 提到外层后 Map 操作降为每场 K 次，输出逐位不变（p3-core B14 钉）
      const cols=new Array(members.length);
      for(let m=0;m<members.length;m++)cols[m]=col(members[m]);
      for(let s=0;s<Pn;s++){
        let b=Infinity,sd=Infinity,bm=-1;
        for(let m=0;m<members.length;m++){
          const d=cols[m][s];
          if(d<b){sd=b;b=d;bm=m}else if(d<sd)sd=d;
        }
        bestD[s]=b;secD[s]=sd;bestM[s]=bm;err+=b;
      }
      // best drop: samples routed through the dropped member fall to second
      let drop=0,dropErr=Infinity;
      for(let m=0;m<members.length;m++){
        let e=0;
        for(let s=0;s<Pn;s++)e+=bestM[s]===m?secD[s]:bestD[s];
        if(e<dropErr){dropErr=e;drop=m}
      }
      return {err,drop,dropErr,bestM};
    };
    let cur=evalSet(chosen);
    const rnd=mulberry32(0xC0FFEE);
    const tries=Math.min(48,16+4*chosen.length); // K-scaled; each trial is O(P·K)
    for(let t=0;t<tries;t++){
      const cand=Math.floor(rnd()*palLen);
      if(chosen.includes(cand))continue;
      if(allow&&!allow(cand))continue;
      // under budget: evaluate a pure ADD (no drop) FIRST. greedyRefill's
      // every-13th-point voting can stop short of K while the full-sample
      // ΔE2000 objective still gains from one more bead — a move the
      // equal-size exchange below never explores
      if(chosen.length<K){
        const evAdd=evalSet(chosen.concat([cand]));
        if(evAdd.err<cur.err-1e-9){chosen.push(cand);cur=evAdd;continue}
      }
      const trial=chosen.concat([cand]);
      const ev=evalSet(trial);
      if(ev.dropErr<cur.err-1e-9){
        // accept: remove the weakest member, keep the newcomer unless IT is weakest
        chosen.length=0;
        for(let m=0;m<trial.length;m++)if(m!==ev.drop)chosen.push(trial[m]);
        cur=evalSet(chosen);
      }
    }
    return cur.err;
  }

  // legacy: median-cut boxes + centroid snap (kept for benchmarking/rollback)
  // TEST-ONLY REFERENCE IMPLEMENTATION (kept for corebench comparison against
  // pickSubset): production code paths never call this — do NOT wire it into
  // process() or the worker; it exists so benchmarks can measure the v3
  // selection's improvement against the original algorithm
  function pickSubsetLegacy(src,gridW,gridH,K,PAL_LAB,fullNearest,allow){
    const pts=samplePts(src,gridW,gridH);
    if(!pts)return null;
    const FL=PAL_LAB instanceof Float64Array?PAL_LAB:CM.flatLab(PAL_LAB);
    K=Math.max(1,Math.min(K,FL.length/3));
    let snapNearest=fullNearest;
    if(allow){
      const n0=FL.length/3,CHR=new Float64Array(n0);
      for(let i=0;i<n0;i++){const o=i*3;CHR[i]=Math.sqrt(FL[o+1]*FL[o+1]+FL[o+2]*FL[o+2])}
      snapNearest=CM.createMatcher(FL,CHR,allow);
    }
    let boxes=[pts];
    while(boxes.length<K){
      let bi=-1,bAxis=0,bScore=-1;
      for(let b=0;b<boxes.length;b++){const list=boxes[b];if(list.length<2)continue;
        for(let ax=0;ax<3;ax++){let mn=Infinity,mx=-Infinity;
          for(let i=0;i<list.length;i++){const v=list[i][ax];if(v<mn)mn=v;if(v>mx)mx=v}
          const score=(mx-mn)*list.length;
          if(score>bScore){bScore=score;bi=b;bAxis=ax}}}
      if(bi<0)break;
      const list=boxes[bi];
      list.sort((p,q)=>p[bAxis]-q[bAxis]);
      const mid=list.length>>1;
      boxes.splice(bi,1,list.slice(0,mid),list.slice(mid));
    }
    const chosen=[];const inSet=new Set();
    for(const list of boxes){
      if(!list.length)continue;
      let L=0,a=0,b=0;for(const p of list){L+=p[0];a+=p[1];b+=p[2]}
      L/=list.length;a/=list.length;b/=list.length;
      const i=snapNearest(L,a,b);
      if(i>=0&&!inSet.has(i)){inSet.add(i);chosen.push(i)}
    }
    const P=new Float64Array(pts.length*3);
    for(let i=0;i<pts.length;i++){const o=i*3;P[o]=pts[i][0];P[o+1]=pts[i][1];P[o+2]=pts[i][2]}
    greedyRefill(chosen,inSet,K,P,FL,fullNearest,allow);
    chosen.sort((x,y)=>x-y);
    return chosen;
  }

  function nearestRgb(r,g,b,RGB){
    if(!RGB.length)return -1; // empty palette: no index exists to answer with
    let best=0,minD=Infinity;
    for(let i=0;i<RGB.length;i++){
      const pr=RGB[i];
      const d=(pr[0]-r)*(pr[0]-r)+(pr[1]-g)*(pr[1]-g)+(pr[2]-b)*(pr[2]-b);
      if(d<minD){minD=d;best=i}
    }
    return best;
  }

  // ---- L5 manufacturing post-process: singleton cleanup + metrics ----
  // A "singleton" is a same-color 4-connected component of size 1: one bead
  // with no same-color orthogonal neighbor. These are the hardest to place by
  // hand and the easiest to lose during assembly, so the manufacturability
  // metric counts them and cleanSingletons repaints them away.
  //
  // BOUNDARY FIX (handoff finish_v2): the naive neighbor vote padded
  // out-of-bounds cells with the bead's OWN color, so a corner/edge singleton
  // always saw >=2 self-votes and was never cleaned. We tally ONLY real
  // in-bounds neighbors that hold a bead (>=0); a boundary singleton is
  // cleaned exactly like an interior one. Acceptance is MONOTONE: a pass is
  // kept only if it strictly reduces the singleton count, else we stop and
  // keep the better prefix (a repaint can spawn a new singleton elsewhere;
  // without the guard the loop can oscillate).
  function beadComponents(result,gridW,gridH){
    const total=gridW*gridH;
    const visited=new Uint8Array(total),stack=new Int32Array(total);
    const cells=[];let components=0,beads=0;
    for(let i=0;i<total;i++){
      const v=result[i];if(v<0)continue;
      beads++;
      if(visited[i])continue;
      let sp=0,size=0,only=i;
      stack[sp++]=i;visited[i]=1;
      while(sp>0){
        const p=stack[--sp];size++;only=p;
        const x=p%gridW;
        if(x>0){const q=p-1;if(!visited[q]&&result[q]===v){visited[q]=1;stack[sp++]=q}}
        if(x<gridW-1){const q=p+1;if(!visited[q]&&result[q]===v){visited[q]=1;stack[sp++]=q}}
        if(p>=gridW){const q=p-gridW;if(!visited[q]&&result[q]===v){visited[q]=1;stack[sp++]=q}}
        if(p<total-gridW){const q=p+gridW;if(!visited[q]&&result[q]===v){visited[q]=1;stack[sp++]=q}}
      }
      components++;
      if(size===1)cells.push(only);
    }
    return {beads,components,cells};
  }

  // -> {beads, components, singletons, isolated, singletonRate, isolatedRate}
  // singletonRate = size-1 same-color components / beads (truly hard to place).
  // isolatedRate = beads whose REAL in-bounds neighbors are ALL a different
  // color / beads (a stricter "surrounded" measure; a lone bead with no
  // neighbor at all is a singleton but not isolated).
  function singletonStats(result,gridW,gridH){
    const total=gridW*gridH;
    const {beads,components,cells}=beadComponents(result,gridW,gridH);
    let isolated=0;
    for(let i=0;i<total;i++){
      const v=result[i];if(v<0)continue;
      const x=i%gridW;let nb=0,diff=0;
      if(x>0){const q=result[i-1];if(q>=0){nb++;if(q!==v)diff++}}
      if(x<gridW-1){const q=result[i+1];if(q>=0){nb++;if(q!==v)diff++}}
      if(i>=gridW){const q=result[i-gridW];if(q>=0){nb++;if(q!==v)diff++}}
      if(i<total-gridW){const q=result[i+gridW];if(q>=0){nb++;if(q!==v)diff++}}
      if(nb>0&&diff===nb)isolated++;
    }
    const singletons=cells.length;
    return {beads,components,singletons,isolated,
      singletonRate:beads?singletons/beads:0,isolatedRate:beads?isolated/beads:0};
  }

  // most common color among the REAL in-bounds neighbors of cell i (>=0 only).
  // Ties break to the lower palette index (deterministic). -1 when no neighbor
  // holds a bead (a lone bead on an empty board has nothing to borrow from).
  function neighborMode(result,i,gridW,gridH,total){
    const x=i%gridW,cs=[],ns=[];
    const add=q=>{const c=result[q];if(c<0)return;const k=cs.indexOf(c);if(k<0){cs.push(c);ns.push(1)}else ns[k]++};
    if(x>0)add(i-1);
    if(x<gridW-1)add(i+1);
    if(i>=gridW)add(i-gridW);
    if(i<total-gridW)add(i+gridW);
    let best=-1,bn=0;
    for(let k=0;k<cs.length;k++)if(ns[k]>bn||(ns[k]===bn&&cs[k]<best)){bn=ns[k];best=cs[k]}
    return best;
  }

  // Repaint singletons with their neighbor mode, monotonically. Returns a NEW
  // grid (input untouched) plus {removed, before, after}. maxPasses caps the
  // iteration (default 8); each pass reads the pre-pass snapshot so repaints
  // never cascade within a pass.
  function cleanSingletons(result,gridW,gridH,maxPasses){
    const total=gridW*gridH;
    let cur=Int32Array.from(result);
    const before=beadComponents(cur,gridW,gridH).cells.length;
    let prev=before;
    const passes=Math.max(1,maxPasses==null?8:maxPasses);
    for(let pass=0;pass<passes;pass++){
      const cells=beadComponents(cur,gridW,gridH).cells;
      if(!cells.length)break;
      const trial=Int32Array.from(cur);
      for(const i of cells){const b=neighborMode(cur,i,gridW,gridH,total);if(b>=0)trial[i]=b}
      const now=beadComponents(trial,gridW,gridH).cells.length;
      if(now>=prev)break; // no strict improvement: keep the better prefix, stop
      cur=trial;prev=now;
    }
    return {result:cur,removed:before-prev,before,after:prev};
  }

  // ---- L3 ordered / blue-noise dither thresholds ----
  // Bayer 8x8 ordered matrix, built by the standard recursion
  // B_{2n} = [[4B_n, 4B_n+2],[4B_n+3, 4B_n+1]] (values 0..63).
  function bayerMatrix(size){
    let m=[[0]];
    while(m.length<size){
      const n=m.length,s=n*2,out=Array.from({length:s},()=>new Array(s));
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const v=m[y][x]*4;
        out[y][x]=v;out[y][x+n]=v+2;out[y+n][x]=v+3;out[y+n][x+n]=v+1;
      }
      m=out;
    }
    return m;
  }
  const BAYER8=bayerMatrix(8);
  // Linear-light amplitude of the per-cell threshold offset (±DITHER_AMP/2 at
  // full gate). ~±0.03 linear ≈ ±8-15 sRGB counts in midtones — enough to break
  // gradient banding without inventing colors far from the source.
  const DITHER_AMP=0.06;
  // Deterministic blue-noise-APPROXIMATION rank mask (NOT void-and-cluster):
  // seeded white noise, high-passed by subtracting a 5x5 box lowpass (×5 gain),
  // then rank-normalized to [0,1). Pushes dither energy to high frequencies so
  // it reads as fine grain rather than FS's directional worms. O(n log n).
  function blueNoiseMask(w,h){
    const n=w*h,rnd=mulberry32(0x5EED);
    const white=new Float32Array(n);
    for(let i=0;i<n;i++)white[i]=rnd();
    const lp=new Float32Array(n),R=2;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let s=0,c=0;
      for(let dy=-R;dy<=R;dy++){const ny=y+dy;if(ny<0||ny>=h)continue;
        for(let dx=-R;dx<=R;dx++){const nx=x+dx;if(nx<0||nx>=w)continue;s+=white[ny*w+nx];c++}}
      lp[y*w+x]=s/c;
    }
    const hp=new Float32Array(n);
    for(let i=0;i<n;i++)hp[i]=(white[i]-lp[i])*5;
    const order=Array.from({length:n},(_,i)=>i);
    order.sort((a,b)=>hp[a]-hp[b]||a-b);
    const mask=new Float32Array(n);
    for(let r=0;r<n;r++)mask[order[r]]=n>1?r/(n-1):0.5;
    return mask;
  }

  // o: {src:Uint8ClampedArray(RGBA), gridW, gridH, mode:'perfect'|'medium'|'basic',
  //     maxColors:int, stock:ArrayLike|null, pal:{LAB,RGB,LIN,C}, onProgress:fn|null,
  //     onPhase:fn|null (liveness beats at stage boundaries — subset restarts,
  //     gamut detection, dither pre-passes — so callers can renew watchdogs
  //     during phases that produce no pixel progress),
  //     metric:'de2000'|'hybrid'|'hyab'|'oklab'|'itp'|'hellwig' (matching metric,
  //     medium/perfect), dither:'fs'|'blue'|'bayer'|'none' (perfect-tier kernel,
  //     default 'fs'), clean:bool|'contour' (L5 singleton treatments, default false),
  //     phys:true|preset|{preset,bead,hole,holeK,plate} (physical forward model:
  //      run the whole pipeline in artwork space — see physical.js; emitted
  //      labels still address the real catalog, default off = bit-identical)}
  // -> {result:Int32Array, dither:number, sub:number, out:number, swaps:number,
  //     cleaned:number}
  function process(o,sharedColors=null){
    const src=o.src,gridW=o.gridW,gridH=o.gridH;
    let mode=o.mode;
    const onProgress=o.onProgress||null;
    // physical forward model (opt-in `phys`): swap the WORKING palette to the
    // artwork-space transform before anything reads it — matching, subset
    // selection, dither error, gamut envelope, every solver, the crown and
    // the champion pool all run on effective colors (dot-gain pre-compensation,
    // index-aligned), so emitted labels still address the REAL catalog and
    // renderer/BOM/legend need zero changes. Default off → bit-identical.
    const PHYS=o.phys?PH.params(typeof o.phys==='object'?o.phys:{}):null;
    const pal=PHYS?PH.effectiveCtx(o.pal,PHYS):o.pal;
    // the LUT cache key must not be shared across spaces: artwork-space and
    // flat runs of the same palette+metric match DIFFERENTLY. The suffix is
    // internalized here (callers stay unaware) and the crown/adaptive family
    // recursion inherits it via RAWKEY below, so no family can pollute a
    // flat-space cache entry (or read one).
    const RAWKEY=String(o.lutKey==null?'':o.lutKey)+(PHYS?'|p='+PH.digest(PHYS):'');
    // loud input validation (same philosophy as strict hex parsing): a src
    // buffer shorter than w*h*4 reads undefined past its end — alpha reads as
    // opaque, LIN[undefined] NaNs, and the garbage silently becomes black
    // beads / bad matches instead of failing where the actual bug is
    if(!Number.isInteger(gridW)||!Number.isInteger(gridH)||gridW<0||gridH<0)
      throw new RangeError('process: gridW/gridH must be non-negative integers, got '+gridW+'x'+gridH);
    const total=gridW*gridH;
    if(!src||src.length<total*4)
      throw new RangeError('process: src needs >= '+(total*4)+' bytes for '+gridW+'x'+gridH+' cells, got '+(src?src.length:String(src)));
    // normalize maxColors into a LOCAL (worker sends `|0`; direct callers may
    // not): 10.5 used to slip through the `<palN` check and Float64Array
    // (10.5*3) silently truncated to 31 — center 10 read undefined -> NaN
    // into the centroid. Writing the normalized value back into the caller's
    // options object mutated shared state (the worker keeps its message)
    const maxColors=Math.max(0,Math.floor(+o.maxColors||0));
    // unknown mode strings used to fall silently into the heaviest perfect
    // branch (a typo like 'prefect' paid full dither cost with no error).
    // Fall back to medium rather than throwing: the user flow stays alive and
    // the calling UIs only send whitelisted modes — this guards typos and
    // future senders
    if(!MODES.has(mode))mode='medium';
    const onPhase=typeof o.onPhase==='function'?o.onPhase:null;
    if(onPhase)onPhase('start');
    const result=new Int32Array(total);
    if(total===0){
      // empty grid: the perfect tier's richness ratio would be 0/0=NaN and
      // every Math.min/max below would propagate it into dither:NaN —
      // short-circuit with sane scalars instead
      if(onProgress)onProgress(1);
      return {result,dither:1,sub:0,out:0,swaps:0,cleaned:0};
    }
    const PROGRESS_INTERVAL=Math.max(1024,Math.floor(total/20)); // ~5% steps
    let strength=1;

    // stock-aware setup: REM parallels the FULL palette (-1 = unlimited).
    // pal.LAB may be FLAT (n*3 floats, worker/colorscience) or [[L,a,b],...]
    // (tests) — normalize the color count before comparing (a plain length
    // check silently disabled stock in every flat-palette production path)
    const palN=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
    // normalized flat Lab (callers may hand array-of-triples — tests do; the
    // worker/colorscience always pass flat). Slicing by flat offsets below
    // silently produced NaN coords for array palettes (pre-existing trap).
    const FLAB=pal.LAB instanceof Float64Array?pal.LAB:CM.flatLab(pal.LAB);
    const REM=(o.stock&&o.stock.length===palN)?Float64Array.from(o.stock):null;
    if(o.stock&&REM===null)console.warn('stock length mismatch: '+o.stock.length+' entries vs palette '+palN+' colors');

    // matching metric (medium/perfect tiers): 'de2000' (default) = two-stage
    // CIEDE2000 over Lab; 'hybrid' | 'hyab' = exact full-scan nearest over Lab
    // under the hybrid blend / HyAB distance (colormath; no prefilter bound, so
    // O(n) per query — opt-in research metrics); 'oklab' | 'itp' | 'hellwig' =
    // Euclidean nearest in the research spaces from appearance.js (palette
    // coords precomputed once). The basic tier always matches in plain RGB (its
    // speed contract) and 限色 selection always optimizes the ΔE2000 objective
    // (the metric the advisor scores), regardless of the per-pixel metric.
    const metric=o.metric==='oklab'||o.metric==='itp'||o.metric==='hellwig'||o.metric==='hybrid'||o.metric==='hyab'?o.metric:'de2000';
    // Into twins of the research-metric converters: the per-pixel path used
    // to box one (gamut: two) triple per cell — the de2000 path had already
    // eliminated its allocations; oklab had an Into, ictcp/hellwig now do too.
    // hybrid/hyab are LAB-space distances: they keep coordsInto=null and reuse
    // the GB Lab scratch + labOf/matchAtLin path, swapping only the matcher.
    let coordsInto=null,palCoords=null;
    if(metric==='oklab'||metric==='itp'||metric==='hellwig'){
      coordsInto=metric==='oklab'?AP.rgbToOklabInto
        :metric==='itp'?AP.rgbToIctcpInto
        :AP.rgbToHellwigJabInto;
      palCoords=new Float64Array(palN*3);
      const pc=[0,0,0]; // scratch the Into twins write through
      for(let i=0;i<palN;i++){
        const pr=pal.RGB[i];
        coordsInto(pc,pr[0],pr[1],pr[2]);
        palCoords[i*3]=pc[0];palCoords[i*3+1]=pc[1];palCoords[i*3+2]=pc[2];
      }
    }
    // Lab matcher (subset-selection votes/snapping always work in Lab-ΔE2000)
    const labNearest=CM.createMatcher(FLAB,pal.C);
    // per-pixel full-palette nearest in the ACTIVE metric space
    const fullNearest=metric==='de2000'?labNearest
      :metric==='hybrid'?CM.createHybridMatcher(FLAB)
      :metric==='hyab'?CM.createHyabMatcher(FLAB)
      :AP.createEuclidMatcher(palCoords);

    // color-count limiting: candidate catalog = active tier; pick the K beads
    // that best cover THIS image's colors
    let SUB=null,subNearest=null,subRgbArr=null,LAST_SUB=0;
    // JPS (B3) selects the K colors itself from the FULL palette after labeling,
    // so it bypasses pickSubset's pre-loop restriction (opt-in; default off keeps
    // the greedy k-means subset path bit-identical).
    if(sharedColors||(maxColors&&maxColors<palN&&!o.jps)){
      // One global set follows the whole physical/flat candidate pool. With
      // no stocked colors we can still produce an honest shopping pattern:
      // keep the requested cap and explicitly report the missing beads.
      const subAllow=REM?(i=>REM[i]<0||REM[i]>0):undefined;
      let idxs=sharedColors||pickSubset(src,gridW,gridH,maxColors,FLAB,labNearest,subAllow,null,onPhase);
      if(!sharedColors&&subAllow&&(!idxs||!idxs.length))
        idxs=pickSubset(src,gridW,gridH,maxColors,FLAB,labNearest,null,null,onPhase);
      if(idxs&&idxs.length){
        // flat coord slice for the subset matcher (Lab for ΔE2000, metric
        // coords otherwise); LIN is not carried over — beads are always read
        // from the FULL palette by index
        const subLab=new Float64Array(idxs.length*3);
        const subRgb=[];const subC=new Float64Array(idxs.length);
        idxs.forEach((idx,j)=>{
          // no shadowing: `off`/`coords` (the outer `o`/`src` are process()'s
          // options and source buffer — the shadowed names were a trap)
          const off=idx*3;const coords=palCoords||FLAB;
          subLab[j*3]=coords[off];subLab[j*3+1]=coords[off+1];subLab[j*3+2]=coords[off+2];
          subRgb.push(pal.RGB[idx]);subC[j]=pal.C[idx];
        });
        SUB={idx:idxs,LAB:subLab,RGB:subRgb,LIN:null,C:subC};
        subNearest=metric==='de2000'?CM.createMatcher(SUB.LAB,SUB.C)
          :metric==='hybrid'?CM.createHybridMatcher(SUB.LAB)
          :metric==='hyab'?CM.createHyabMatcher(SUB.LAB)
          :AP.createEuclidMatcher(subLab);
        subRgbArr=SUB.RGB;
        LAST_SUB=idxs.length;
      }
    }

    let OVERFLOW=0,SUBST=0;
    const ALLOWED=SUB?new Set(SUB.idx):null;
    const inStock=i=>{
      if(ALLOWED&&!ALLOWED.has(i))return false;
      // 自防御：REM 为 null（无库存约束）时一切可用。旧不变式依赖每个
      // 调用点的三元守卫（REM?take…:…），漏一处即 REM[i] 对 null 解引用
      const v=REM?REM[i]:-1;return v<0||v>0; // -1 unlimited, 0 exhausted
    };
    // best AVAILABLE bead (two-stage, scoped by live stock predicate)
    const availLab=REM?(metric==='de2000'?CM.createMatcher(FLAB,pal.C,inStock)
      :metric==='hybrid'?CM.createHybridMatcher(FLAB,inStock)
      :metric==='hyab'?CM.createHyabMatcher(FLAB,inStock)
      :AP.createEuclidMatcher(palCoords,inStock)):null;
    // memo for the basic tier's stock path: once a popular color's nearest
    // bead exhausts, every pixel of that color used to re-scan the FULL
    // palette O(n) (the exact 25M-distance resurrection the basicMemo
    // comment above says was eliminated — it wasn't, for this branch).
    // Entries live exactly ONE stockRev epoch: the in-stock SET only changes
    // when a bead crosses 1→0 (stockRev bumps there), so the epoch check at
    // the door invalidates the whole memo at each exhaustion. The old key
    // baked the rev in arithmetically (color*4096+rev) — a hidden palette
    // cap: with >4096 colors stockRev crosses the multiplier and distinct
    // (color,rev) pairs collide onto one key, silently answering a STALE
    // bead. Key = the 24-bit color alone, epoch-gated: collision-free by
    // construction (same values per epoch, bit-identical below the old cap)
    let stockRev=0;
    const availMemo=new Map();
    let availMemoRev=-1;
    const availRgb=(r,g,b)=>{
      if(availMemoRev!==stockRev){availMemo.clear();availMemoRev=stockRev}
      const k=(r<<16)|(g<<8)|b;
      let v=availMemo.get(k);
      if(v===undefined){
        let best=-1,minD=Infinity;
        for(let i=0;i<pal.RGB.length;i++){
          if(!inStock(i))continue;
          const pr=pal.RGB[i];
          const d=(pr[0]-r)*(pr[0]-r)+(pr[1]-g)*(pr[1]-g)+(pr[2]-b)*(pr[2]-b);
          if(d<minD){minD=d;best=i}
        }
        v=best;availMemo.set(k,v);
      }
      return v;
    };
    const subRgb=(r,g,b)=>SUB.idx[nearestRgb(r,g,b,subRgbArr)];
    // EXACT per-color memo for the basic tier (its speed contract): the
    // unconstrained nearest is a pure function of (r,g,b), and distinct
    // source colors per image are thousands — not 16.7M — so a Map keyed by
    // the 24-bit color reuses every repeated lookup. The old per-pixel
    // full-palette scan re-derived identical answers (1194-color mixed
    // palette × 21k cells ≈ 25M distance evaluations) for the tier users
    // pick FOR speed. Exactness preserved: bit-identical results.
    const basicMemo=new Map();
    const unconOf=(r,g,b)=>{
      const k=(r<<16)|(g<<8)|b;
      let v=basicMemo.get(k);
      if(v===undefined){v=SUB?subRgb(r,g,b):nearestRgb(r,g,b,pal.RGB);basicMemo.set(k,v)}
      return v;
    };
    const takeRgb=(r,g,b)=>{
      const uncon=unconOf(r,g,b);
      let pi=inStock(uncon)?uncon:availRgb(r,g,b);
      if(pi<0){pi=uncon;OVERFLOW++;return pi}
      if(pi!==uncon)SUBST++;
      if(REM[pi]>=0){REM[pi]--;if(REM[pi]===0)stockRev++} // exhaust = the only in-stock-set change
      return pi;
    };

    // hue-preserving gamut mapping: pre-warp source Lab toward the palette's
    // chroma envelope before matching (see colormath.compressLab).
    // CONTENT-ADAPTIVE by default: benchmarks show CIEDE2000 nearest is
    // already hue-preserving for in-gamut photos (compression there only
    // costs ΔE), while saturated/out-of-gamut art gains ~15% hue accuracy.
    // So we sample the image and engage only when >20% of pixels sit clearly
    // outside the envelope (C > 1.3× the sector max). Force with
    // { gamutMap:true } / disable with { gamutMap:false }.
    let gm=o.gamutMap;
    let gmEnv=null; // envelope built by the auto-detection pass (reusable)
    if(gm===undefined){
      if(onPhase)onPhase('gamut');
      const G0=CM.buildGamutEnvelope(pal.LAB);
      gmEnv=G0; // remember it: an engaged detection reuses this exact envelope
      const sector=Math.PI*2/G0.length;
      let og=0,nn=0;
      const stp=Math.max(1,Math.floor(total/512));
      const gl=[0,0,0]; // scratch: no boxed triple per sampled pixel
      for(let i=0;i<total;i+=stp){
        if(src[i*4+3]<128)continue;
        CM.rgbToLabInto(gl,src[i*4],src[i*4+1],src[i*4+2]);
        const Cq=Math.sqrt(gl[1]*gl[1]+gl[2]*gl[2]);
        if(Cq>=1e-6){
          let h=Math.atan2(gl[2],gl[1]);if(h<0)h+=Math.PI*2;
          const s=Math.min(G0.length-1,(h/sector)|0);
          if(Cq>G0[s]*1.3)og++;
        }
        nn++;
      }
      gm=nn>0&&og/nn>0.2;
    }
    // auto-detected engagement reuses the detection envelope (built over this
    // same pal.LAB moments ago); only an EXPLICIT gamutMap:true arrives here
    // without one and builds it fresh. gm===false -> null either way
    const GAMUT=gm?(gmEnv||CM.buildGamutEnvelope(pal.LAB)):null;
    const GB=new Float64Array(3);
    const labOf=(r,g,b)=>{ // src RGB -> (optionally compressed) Lab in GB
      // rgbToLabInto: this runs per pixel in medium/perfect — the boxed
      // rgbToLab triple was the one remaining per-pixel allocation
      if(!GAMUT){CM.rgbToLabInto(GB,r,g,b);return GB}
      CM.rgbToLabInto(GB,r,g,b);
      return CM.compressLab(GB,GB[0],GB[1],GB[2],GAMUT);
    };

    // metric-space routing: gamut compression still happens in Lab (the
    // envelope is defined on Lab chroma); the compressed color returns to
    // RGB (colormath.labToSrgb255) before converting to the metric space.
    // QB holds the last match coords — same contract as GB for takeLab.
    const QB=new Float64Array(3);
    const coordsOfSrc=(r,g,b)=>{
      if(!GAMUT){coordsInto(QB,r,g,b);return}
      labOf(r,g,b);
      const rgb=CM.labToSrgb255(GB[0],GB[1],GB[2]);
      coordsInto(QB,rgb[0],rgb[1],rgb[2]);
    };
    // unconstrained nearest bead (subset-aware), in the ACTIVE metric space
    const matchAt=(r,g,b)=>{
      if(coordsInto){
        coordsOfSrc(r,g,b);
        return SUB?SUB.idx[subNearest(QB[0],QB[1],QB[2])]:fullNearest(QB[0],QB[1],QB[2]);
      }
      labOf(r,g,b);
      return SUB?SUB.idx[subNearest(GB[0],GB[1],GB[2])]:fullNearest(GB[0],GB[1],GB[2]);
    };
    // metric-aware takeLab: match -> stock check -> decrement
    const takeAt=(r,g,b)=>{
      const uncon=matchAt(r,g,b);
      const c=coordsInto?QB:GB;
      let pi=inStock(uncon)?uncon:availLab(c[0],c[1],c[2]);
      if(pi<0){pi=uncon;OVERFLOW++;return pi}
      if(pi!==uncon)SUBST++;
      if(REM[pi]>=0){REM[pi]--;if(REM[pi]===0)stockRev++} // keep availRgb's memo honest
      return pi;
    };

    // linear-light direct Lab match for the perfect tier's dither loop: the
    // loop's buffer already holds linear light, and the old path spent 3×
    // linearToSrgb255 (a pow() each) per pixel quantizing it into bytes that
    // rgbToLabInto immediately re-linearized — a linear→8-bit→Lab round
    // trip with ≤0.5/255 quantization noise. linearToLabInto goes straight
    // to Lab (the advisor's long-standing route). Research metrics keep the
    // byte interface (their converters are RGB-native); the stock path needs
    // takeAt's bytes regardless.
    const matchAtLin=(lr,lg,lb)=>{
      if(coordsInto){
        return matchAt(CM.linearToSrgb255(lr),CM.linearToSrgb255(lg),CM.linearToSrgb255(lb));
      }
      if(!GAMUT){CM.linearToLabInto(GB,lr,lg,lb)}
      else{
        CM.linearToLabInto(GB,lr,lg,lb);
        CM.compressLab(GB,GB[0],GB[1],GB[2],GAMUT);
      }
      return SUB?SUB.idx[subNearest(GB[0],GB[1],GB[2])]:fullNearest(GB[0],GB[1],GB[2]);
    };

    // lazy memoized 3D LUT: step-4 RGB cube (64^3 entries), -1 = not yet
    // computed. Each cell is matched on first use, so we never pay for cells
    // an image doesn't touch (eager full-cube builds took ~9s on 408 colors).
    // Cross-call reuse: the 1MB array used to be rebuilt per process(). The
    // LUT is a pure function of (palette, metric, gamut), so the CALLER owns
    // the cache — pass o.lutCache={key,lut} plus o.lutKey naming the palette
    // (worker sends PAL_TOK|metric, the sync path _palTok|metric); the
    // content-derived gamut engagement is appended to the key here. A stale
    // or missing key simply rebuilds — correctness never depends on it.
    let LUT=null;
    const lutCache=(mode==='medium'&&!REM&&!SUB)?o.lutCache:null;
    const lutKey=lutCache?RAWKEY+'|'+(gm?'g':'-'):null;
    if(lutCache&&lutCache.key===lutKey&&lutCache.lut)LUT=lutCache.lut;
    const nearestLUT=(r,g,b)=>{
      if(!LUT)LUT=new Int32Array(64*64*64).fill(-1);
      const cell=((r>>2)<<12)|((g>>2)<<6)|(b>>2);
      let idx=LUT[cell];
      if(idx<0){
        idx=matchAt((r>>2<<2)|2,(g>>2<<2)|2,(b>>2<<2)|2); // cell center (gamut/metric-aware)
        LUT[cell]=idx;
      }
      return idx;
    };

    if(mode==='basic'){
      // Tier 1 · fastest: direct RGB euclidean nearest — no Lab, no LUT.
      // (no gamut mapping here by design — there is no Lab stage to warp)
      for(let i=0;i<total;i++){
        if(src[i*4+3]<128){result[i]=-1;continue}
        result[i]=REM?takeRgb(src[i*4],src[i*4+1],src[i*4+2]):unconOf(src[i*4],src[i*4+1],src[i*4+2]);
        if(onProgress&&(i%PROGRESS_INTERVAL===0))onProgress(i/total);
      }
    } else if(mode==='medium'){
      // Tier 2 · perceptual: CIEDE2000 nearest via lazy LUT, no dithering.
      // The LUT approximates cell centers (≤2px quantization); REM/SUB paths
      // stay exact per-pixel below — stock accounting needs true matches.
      for(let i=0;i<total;i++){
        if(src[i*4+3]<128){result[i]=-1;continue}
        if(REM)result[i]=takeAt(src[i*4],src[i*4+1],src[i*4+2]);
        else if(SUB)result[i]=matchAt(src[i*4],src[i*4+1],src[i*4+2]);
        else result[i]=nearestLUT(src[i*4],src[i*4+1],src[i*4+2]);
        if(onProgress&&(i%PROGRESS_INTERVAL===0))onProgress(i/total);
      }
    } else {
      // Tier 3 · best: serpentine Floyd-Steinberg dithering + CIEDE2000.
      // (a) consolidate near-flat regions (robust to JPEG noise) ->
      // (b) activity gate on max per-channel std-dev (luma AND chroma) ->
      // (c) linear-light error diffusion with serpentine scan.
      const alphaMask=new Uint8Array(total);
      for(let i=0;i<total;i++)alphaMask[i]=src[i*4+3]>=128?1:0;

      // (a) flood-fill pixels within FLAT_T (RGB distance from the region
      //     seed) and replace them with the region mean, so large flat areas
      //     use ONE bead instead of compression-noise speckles.
      if(onPhase)onPhase('dither');
      const MIN_REGION=6;
      const s2=new Uint8ClampedArray(src);
      {
        const visited=new Uint8Array(total);
        const stack=new Int32Array(total),members=new Int32Array(total);
        for(let i=0;i<total;i++){
          if(visited[i]||alphaMask[i]===0)continue;
          const sr=src[i*4],sg=src[i*4+1],sb=src[i*4+2];
          let sp=0,mc=0,sumR=0,sumG=0,sumB=0; // LINEAR-light accumulators
          stack[sp++]=i;visited[i]=1;
          while(sp>0){
            const p=stack[--sp];members[mc++]=p;
            sumR+=CM.srgbToLinear(src[p*4]);sumG+=CM.srgbToLinear(src[p*4+1]);sumB+=CM.srgbToLinear(src[p*4+2]);
            const x=p%gridW;
            if(x>0)sp=tryPush(stack,sp,visited,alphaMask,src,p-1,sr,sg,sb);
            if(x<gridW-1)sp=tryPush(stack,sp,visited,alphaMask,src,p+1,sr,sg,sb);
            if(p>=gridW)sp=tryPush(stack,sp,visited,alphaMask,src,p-gridW,sr,sg,sb);
            if(p<total-gridW)sp=tryPush(stack,sp,visited,alphaMask,src,p+gridW,sr,sg,sb);
          }
          if(mc>=MIN_REGION){
            // region mean in LINEAR light (the project's color-science
            // contract — resample.js's header documents exactly why): the
            // old encoded-byte mean darkened consolidated regions slightly.
            // Regions sit under FLAT_T2=10 RGB² so the two means differ by
            // ≤1-2 counts, but the linear one is the principled value
            const mr=CM.linearToSrgb255(sumR/mc),mg=CM.linearToSrgb255(sumG/mc),mb=CM.linearToSrgb255(sumB/mc);
            for(let k=0;k<mc;k++){const p=members[k];s2[p*4]=mr;s2[p*4+1]=mg;s2[p*4+2]=mb}
          }
        }
      }

      // (b) activity gate: 3x3 MAX per-channel std-dev (luma-only missed
      //     iso-luminant chroma edges) -> f (0 = flat/solid, 1 = full dither)
      const gate=new Float32Array(total);
      const LO=2,HI=12; // std-dev thresholds (0-255 channel values)
      let nAct=0,nFlat=0;
      for(let y=0;y<gridH;y++){
        for(let x=0;x<gridW;x++){
          let n=0,sR=0,sG=0,sB=0,qR=0,qG=0,qB=0;
          for(let dy=-1;dy<=1;dy++){const ny=y+dy;if(ny<0||ny>=gridH)continue;
            for(let dx=-1;dx<=1;dx++){const nx=x+dx;if(nx<0||nx>=gridW)continue;
              const ni=ny*gridW+nx;if(alphaMask[ni]===0)continue;
              const o2=ni*4,r=s2[o2],g=s2[o2+1],b=s2[o2+2];
              n++;sR+=r;sG+=g;sB+=b;qR+=r*r;qG+=g*g;qB+=b*b}}
          let f=1;
          if(n>=2){
            const act=Math.max(chanStd(sR,qR,n),chanStd(sG,qG,n),chanStd(sB,qB,n));
            nAct++;if(act<=LO)nFlat++;
            f=(act-LO)/(HI-LO);f=f<0?0:(f>1?1:f);
          }
          gate[y*gridW+x]=f;
        }
      }

      // (b2) AUTO dither amount from image content: photos & smooth gradients
      //      keep full strength (1.0); only largely-FLAT *and* color-poor art
      //      (cartoon/poster) is pulled down to 0.35 for crisper edges.
      // rich 的分母与分子同口径（不透明格数）：colSet 只收不透明格，旧分母
      // 用 total 把透明格计了进去——含大量透明的图 rich 被系统性稀释、
      // strength 被多压一截，而 flatFrac 只在有效（不透明邻域）格上计分。
      // 行为修正：含透明的图抖动强度口径改变；全透明时 rich 取 0（无 NaN）
      const colSet=new Set();
      let nOpaque=0;
      for(let i=0;i<total;i++){if(alphaMask[i]){nOpaque++;colSet.add(((s2[i*4]>>4)<<8)|((s2[i*4+1]>>4)<<4)|(s2[i*4+2]>>4))}}
      const flatFrac=nAct?nFlat/nAct:0;
      const rich=nOpaque?Math.max(0,Math.min(1,colSet.size/(nOpaque*0.15))):0;
      const flatPull=Math.max(0,Math.min(1,(flatFrac-0.25)/0.6));
      strength=Math.max(0.35,Math.min(1,1-0.65*flatPull*(1-rich)));

      // (c) linear-light dither buffer from the consolidated source
      const buf=new Float32Array(total*3);
      for(let i=0;i<total;i++){buf[i*3]=CM.srgbToLinear(s2[i*4]);buf[i*3+1]=CM.srgbToLinear(s2[i*4+1]);buf[i*3+2]=CM.srgbToLinear(s2[i*4+2])}

      // dither kernel: 'fs' (default, serpentine Floyd-Steinberg — UNCHANGED,
      // bit-identical), 'bayer' (8x8 ordered), 'blue' (blue-noise rank mask),
      // 'none' (nearest color, no dither). Ordered/blue add a per-cell
      // threshold offset in linear light gated by the SAME activity gate (flat
      // areas get none, edges get full) and diffuse NO error — they trade FS's
      // directional worms for isotropic grain. Unknown strings fall back to fs.
      const ditherMode=o.dither==='blue'||o.dither==='bayer'||o.dither==='none'?o.dither:'fs';
      if(ditherMode==='fs'){
        for(let y=0;y<gridH;y++){
          const ltr=(y&1)===0; // even rows left→right, odd rows right→left
          const xStart=ltr?0:gridW-1,xEnd=ltr?gridW:-1,xStep=ltr?1:-1;
          for(let x=xStart;x!==xEnd;x+=xStep){
            const idx=y*gridW+x;
            if(alphaMask[idx]===0){result[idx]=-1;continue}
            // the BEST tier matches the exact per-pixel color — no LUT cell
            // quantization. The ≤2/255 cell-center noise of nearestLUT is the
            // medium tier's speed/quality trade; here it only remained because
            // the medium branch was copy-pasted. REM/SUB paths were already
            // exact per-pixel (stock accounting needs true matches).
            // !REM goes straight from the linear buffer via matchAtLin (see
            // there); REM still materializes bytes for takeAt.
            // 【取舍记录】REM 档保留 linearToSrgb255×3 的字节往返而不改走
            // linearToLabInto 直入：实测（youken 408 色、2 万个扩散态线性
            // 三元组）字节路径与 Lab 直入路径会在 2.55% 的查询上选中不同珠
            // ——不满足「逐位一致才允许替换」的约束。该损耗只在主动扩散区
            // 出现（buf 值非字节导出）；整流后的平坦区 buf 本身来自字节，
            // 两条路径位一致（256 级灰阶实测 0 差异），所以 stock 档在平坦
            // 图上并不付这笔代价。pow×3 是位一致性约束下的知情保留项。
            let pi=REM?takeAt(CM.linearToSrgb255(buf[idx*3]),CM.linearToSrgb255(buf[idx*3+1]),CM.linearToSrgb255(buf[idx*3+2]))
              :matchAtLin(buf[idx*3],buf[idx*3+1],buf[idx*3+2]);
            result[idx]=pi;
            const bead=pal.LIN[pi];
            const f=gate[idx]*strength; // per-pixel gate x auto global strength
            const er=(buf[idx*3]-bead[0])*f,eg=(buf[idx*3+1]-bead[1])*f,eb=(buf[idx*3+2]-bead[2])*f;
            if(ltr){
              diffuse(buf,alphaMask,gridW,gridH,x,y,1,0,er,eg,eb,7/16);diffuse(buf,alphaMask,gridW,gridH,x,y,-1,1,er,eg,eb,3/16);
              diffuse(buf,alphaMask,gridW,gridH,x,y,0,1,er,eg,eb,5/16);diffuse(buf,alphaMask,gridW,gridH,x,y,1,1,er,eg,eb,1/16);
            }else{
              diffuse(buf,alphaMask,gridW,gridH,x,y,-1,0,er,eg,eb,7/16);diffuse(buf,alphaMask,gridW,gridH,x,y,1,1,er,eg,eb,3/16);
              diffuse(buf,alphaMask,gridW,gridH,x,y,0,1,er,eg,eb,5/16);diffuse(buf,alphaMask,gridW,gridH,x,y,-1,1,er,eg,eb,1/16);
            }
          }
          if(onProgress&&(y%5===0))onProgress(y/gridH);
        }
      }else{
        const mask=ditherMode==='blue'?blueNoiseMask(gridW,gridH):null;
        for(let y=0;y<gridH;y++){
          for(let x=0;x<gridW;x++){
            const idx=y*gridW+x;
            if(alphaMask[idx]===0){result[idx]=-1;continue}
            let lr=buf[idx*3],lg=buf[idx*3+1],lb=buf[idx*3+2];
            const f=gate[idx]*strength;
            if(ditherMode!=='none'&&f>0){
              const t=ditherMode==='blue'?mask[idx]-0.5:BAYER8[y&7][x&7]/64-0.5;
              const amp=t*f*DITHER_AMP; // equal per-channel offset = luminance grain
              lr+=amp;lg+=amp;lb+=amp;
            }
            result[idx]=REM?takeAt(CM.linearToSrgb255(lr),CM.linearToSrgb255(lg),CM.linearToSrgb255(lb))
              :matchAtLin(lr,lg,lb);
          }
          if(onProgress&&(y%5===0))onProgress(y/gridH);
        }
      }
    }
    if(onProgress)onProgress(1);
    // L4 iterative solvers (B-tier, opt-in; default off → grid bit-identical).
    // Order mirrors BEAD-Σ: PEL neighborhood labeling → DPP/FEAS MS-minimizing
    // repair → JPS joint K-color selection. Each returns a NEW grid copied back
    // in place; labels stay full-palette indices (hard palette constraint).
    let REPAIRED=0,JPS_COLORS=null;
    let allowedColors=SUB&&SUB.idx;
    let allowedMask=ALLOWED;
    const stockCaps=(o.stock&&REM)?Float64Array.from(o.stock):null;
    const counts=stockCaps?new Int32Array(palN):null;
    if(stockCaps){
      // If stock was already exhausted, maintain the original shortfall at
      // most, per color. A later solver may improve it but must not make up
      // another shortage or silently spend more of a different bead.
      for(const v of result)if(v>=0)counts[v]++;
      for(let i=0;i<palN;i++)if(stockCaps[i]>=0)stockCaps[i]=Math.max(stockCaps[i],counts[i]);
    }
    const acceptable=grid=>{
      if(!allowedMask&&!stockCaps)return true;
      if(stockCaps)counts.fill(0);
      for(const v of grid){
        if(v<0)continue;
        if(allowedMask&&!allowedMask.has(v))return false;
        if(stockCaps&&++counts[v]>stockCaps[v]&&stockCaps[v]>=0)return false;
      }
      return true;
    };
    if(o.pel){
      const po=typeof o.pel==='object'?o.pel:{};
      const r=SV.pel(result,src,pal,gridW,gridH,po);
      if(acceptable(r.result))result.set(r.result);
    }
    if(o.repair){
      const ro=typeof o.repair==='object'?o.repair:{};
      const tau=o.feas?20:(ro.tau||0);
      const r=SV.dppSolve(result,src,pal,gridW,gridH,{rounds:ro.rounds,tau,seed:ro.seed,k:ro.k,track:true});
      if(acceptable(r.result)){
        result.set(r.result);
        REPAIRED=r.hist.length>1?Math.max(0,r.hist[0]-r.objective):0;
      }
    }
    if(o.jps&&maxColors>0){
      const jo=typeof o.jps==='object'?o.jps:{};
      const r=SV.jps(result,src,pal,gridW,gridH,{K:maxColors,rounds:jo.rounds,seed:jo.seed,k:jo.k});
      // JPS selects a different subset itself. With tight stock the found
      // subset may be infeasible; use the inventory-aware selector instead.
      if(!acceptable(r.result))return process({...o,jps:false});
      result.set(r.result);JPS_COLORS=r.colors;LAST_SUB=r.colors.length;
      if(r.colors.length){allowedColors=r.colors;allowedMask=new Set(r.colors)}
    }
    // C-tier representation leap (opt-in): HYB-GATE convex-hull optical mixing
    // on the top-scoring flat blocks. Every bead stays a real palette color;
    // the gain is from the enlarged feasible set, not a new optimizer. Default
    // off → grid bit-identical. S = the active JPS/greedy subset (else full pal).
    let HULL_MIXED=0;
    if(o.hull){
      const ho=typeof o.hull==='object'?o.hull:{};
      const subset=JPS_COLORS||(SUB?SUB.idx:null);
      const r=HL.hybGate(result,src,pal,gridW,gridH,Object.assign({},ho,{subset}));
      if(acceptable(r.result)){result.set(r.result);HULL_MIXED=r.mixed}
    }
    // F-tier frontier optimizer (opt-in): PDS full-grid direct search on the
    // advisor's own multi-scale objective. Runs AFTER the other solvers so it
    // refines their best output; monotone by construction (never worse than
    // its seed). Default off → grid bit-identical.
    let PDS_GAIN=0;
    if(o.pds){
      const fo=Object.assign({lambda:0.3},typeof o.pds==='object'?o.pds:{});
      const r=FR.pds(result,src,pal,gridW,gridH,fo);
      if(acceptable(r.result)){result.set(r.result);PDS_GAIN=r.gain}
    }
    // A-tier all-metric Pareto sampler (opt-in): APEX constrained direct search
    // + histogram-preserving relocation. Caps every advisor metric at the seed
    // value while minimizing wms, then drops singletons and polishes per-cell
    // ΔE → dominates the incoming grid on all five metrics by construction.
    // Runs last so it refines any tier's output. Default off → bit-identical.
    let APEX_GAIN=0;
    if(o.apex){
      const ao=typeof o.apex==='object'?o.apex:{};
      const r=AX.apex(result,src,pal,gridW,gridH,{...ao,colors:allowedColors});
      if(acceptable(r.result)){result.set(r.result);APEX_GAIN=r.gain}
    }
    // B4 viewing-distance solver (opt-in, round 32): serial direct search on
    // the OBSERVER's own CSF-weighted energy — the round-31 judge becomes the
    // generator's objective (model-based halftoning transplanted to beads).
    // Geometry (pitch/dist) is the CALLER's; `pal` is already the effective
    // ctx under phys, so the measured/per-color covariance of rounds 29-30
    // flows through unchanged. Every swap has a closed-form exact cost →
    // monotone in the judged metric by construction. Default off →
    // bit-identical. Runs before the G-tier pool so the configured family
    // carries the refinement into the crown/adaptive selection.
    let VDS=null;
    if(o.vds){
      const vo=typeof o.vds==='object'?o.vds:{};
      const r=VD.vdsSolve(result,src,pal,gridW,gridH,vo);
      if(acceptable(r.result)){
        result.set(r.result);
        VDS={swaps:r.swaps,before:r.energy.before.total,after:r.energy.after.total};
      }
    }
    // G-tier perceptual meta-samplers (opt-ins `adaptive` / `crown`). Shared
    // family pool: the configured grid (carrying the user's solver opt-ins) +
    // the four RAW dither families via recursive sub-runs (solver opt-ins
    // stripped, LUT cache shared, onPhase liveness beats forwarded so the
    // worker watchdog survives the pool; onProgress stays outer-only so the
    // loader bar does not restart per family). Building the pool once serves
    // both meta-samplers — enabling both does NOT re-run the families.
    //
    // DUAL-SPACE POOL under `phys`: no matching space PROVABLY dominates the
    // WYSIWYG crown — on real palettes artwork-space wins the measured 10/10
    // (bench-physical), but on tiny palettes flat-space FS wins smooth
    // textured content (diffusion converges in the finer un-compressed
    // palette before the physical map). So the pool carries BOTH spaces —
    // flat families run against the real catalog (`flat:` prefix), artwork
    // families against the effective palette — and the champion / region
    // selector judges them all under the physical crown. Dominance over every
    // family in EITHER space then holds by construction (round 26's
    // meta-sampler, extended across spaces). Without phys the pool is exactly
    // the historical five — bit-identical.
    let POOL=null,internGrid;
    if(o.adaptive||o.crown){
      if(onPhase)onPhase(o.adaptive?'adaptive':'crown');
      // The pool has at most ten entries. Exact first-difference comparison
      // is cheap against scoring/refining a whole duplicate candidate. Keep
      // every name and insertion order; only the immutable array is shared.
      const grids=[];
      internGrid=grid=>{
        for(const prev of grids){
          if(prev===grid)return prev;
          if(prev.length!==grid.length)continue;
          let i=0;while(i<grid.length&&grid[i]===prev[i])i++;
          if(i===grid.length)return prev;
        }
        grids.push(grid);return grid;
      };
      POOL={configured:internGrid(Int32Array.from(result))};
      const spaces=PHYS
        ?[{pal,tag:'',key:RAWKEY},{pal:o.pal,tag:'flat:',key:String(o.lutKey==null?'':o.lutKey)}]
        :[{pal,tag:'',key:RAWKEY}];
      for(const S of spaces){
        let undithered=null;
        for(const d of ['none','bayer','blue','fs']){
          // The medium and basic tiers don't read the dither option. Their
          // four named families are equal within each palette space.
          let candidate=undithered;
          if(!candidate){
            const raw=process({src,gridW,gridH,mode,maxColors,stock:o.stock,metric,pal:S.pal,dither:d,lutCache,lutKey:S.key,onPhase},allowedColors).result;
            candidate={ok:acceptable(raw),grid:raw};
            if(candidate.ok)candidate.grid=internGrid(raw);
            if(mode!=='perfect')undithered=candidate;
          }
          if(candidate.ok)POOL[S.tag+d]=candidate.grid;
        }
      }
    }
    // Region-adaptive composite: origin-aligned power-of-two tiles (no scored
    // pyramid block straddles a tile) → per-tile CSF-weighted multi-scale
    // ΔE2000 argmin over the pool, hysteresis toward the global crown-best
    // family. Flat regions measure point-sampling optimal, mixed-color regions
    // spatial dithering — selection is measured, not hand-coded. Per-region
    // dominance is exact by construction (see adaptive.js). When `crown` is
    // also on, the composite joins the champion pool so the final output also
    // dominates every family GLOBALLY.
    let ADAPTIVE=null;
    if(o.adaptive){
      const ao=typeof o.adaptive==='object'?o.adaptive:{};
      const a=RA.adaptive(POOL,src,pal,gridW,gridH,ao);
      if(acceptable(a.result)){
        result.set(a.result);
        ADAPTIVE={pref:a.pref,switches:a.switches,tiles:a.tiles,picks:a.picks};
        POOL.adaptive=internGrid(a.result);
      }
    }
    // Crown champion: pool every raw candidate AND its APEX amplification,
    // emit the crown-minimum → crown(output) ≤ crown(M) for every pooled M by
    // construction. The per-cell ΔE proxy is separable and perceptually
    // invalid (the eye low-pass filters the grid); the crown is the valid
    // target. Default off → bit-identical.
    let CROWN=null;
    if(o.crown){
      if(onPhase&&o.adaptive)onPhase('crown');
      const co=typeof o.crown==='object'?o.crown:{};
      const apexPhase=onPhase?phase=>{onPhase(phase);if(co.onPhase!==onPhase)co.onPhase?.(phase)}:co.onPhase;
      const ch=PC.champion(POOL,src,pal,gridW,gridH,{...co,onPhase:apexPhase,accept:acceptable,colors:allowedColors});
      if(ch.name){result.set(ch.result);CROWN={name:ch.name,crown:ch.crown,far:ch.far}}
    }
    // L5 manufacturing post-process (opt-in): repaint singleton beads away.
    // Applied to ANY tier's result; default off so the grid stays bit-identical.
    // Hull splicing introduces boundary singletons; clean up only if the
    // proposed repaint preserves the requested materials and stock bounds.
    let CLEANED=0,CRAFT=null;
    if(o.clean==='contour'){
      if(onPhase)onPhase('craft-clean');
      const before=singletonStats(result,gridW,gridH).singletons;
      const r=before?cleanCraft(result,src,gridW,gridH,pal,{stock:REM?o.stock:null,nominal:o.pal,blockSlack:CRAFT_BLOCK_SLACK}):null;
      if(r&&acceptable(r.result)){
        result.set(r.result);
        CLEANED=before-singletonStats(result,gridW,gridH).singletons;
      }
      CRAFT={before,after:before-CLEANED};
    }else if(o.hull||o.clean){
      const c=cleanSingletons(result,gridW,gridH);
      if(acceptable(c.result)){result.set(c.result);CLEANED=c.removed}
    }
    if(stockCaps){
      // Compute shortage from the actual final design, not from an early
      // pass that may have been replaced by the selected candidate.
      counts.fill(0);for(const v of result)if(v>=0)counts[v]++;
      OVERFLOW=0;
      for(let i=0;i<palN;i++)if(o.stock[i]>=0)OVERFLOW+=Math.max(0,counts[i]-o.stock[i]);
    }
    // publish the LUT for the caller's next run (same palette+metric+gamut)
    if(lutCache){lutCache.key=lutKey;lutCache.lut=LUT}
    const PHYS_FR=PHYS?PH.fractions(PHYS):null;
    return {result,dither:strength,sub:LAST_SUB,out:OVERFLOW,swaps:SUBST,cleaned:CLEANED,repaired:REPAIRED,jps:JPS_COLORS,hull:HULL_MIXED,pds:PDS_GAIN,apex:APEX_GAIN,adaptive:ADAPTIVE,crown:CROWN,vds:VDS,craft:CRAFT,
      phys:PHYS?{preset:PHYS.preset,bead:PHYS.bead,hole:PHYS.hole,holeK:PHYS.holeK,plate:PHYS.plate,kc:PHYS_FR.kc,kp:PHYS_FR.kp,measured:PHYS.measured?{kc:PHYS.measured.kc,add:PHYS.measured.add,mode:PHYS.measured.per?'per':'affine',perN:PHYS.measured.per?PHYS.measured.per.length/3:0}:null}:null};
  }

export {process,pickSubset,pickSubsetLegacy,singletonStats,cleanSingletons,beadComponents};
