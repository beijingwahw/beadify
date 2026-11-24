/* Beadify · APEX — All-metric Pareto EXchange sampling (opt-in `apex`)
   A photo→bead sampler designed to dominate EVERY advisor metric at once,
   not trade one for another. Two cooperating searches over the full grid:

   1. CPDS (constrained pyramid direct search): minimizes the advisor's own
      linear-light 2×2 box pyramid wms (CSF weights [.13,.24,.30,.33], Lab L1
      per scale — bit-identical to advisor.multiScale) while HARD-capping the
      four other scored quantities at their seed values: per-cell ΔE2000 sum,
      2×2 block ΔE2000 sum (advisor.blockMean), the 3-scale low-pass sum
      (advisor.ms), and the singleton count. A move is accepted only if wms
      strictly decreases AND no capped metric rises. Dominance over the seed
      is therefore a construction invariant, not an empirical hope.
   2. HPR (histogram-preserving relocation): windowed pair swaps (radius R,
      not just adjacent) exchange two beads' labels. The global color histogram
      is invariant, so coarse pyramid scales barely move; the swap relocates a
      lone bead into a same-color cluster. Accepted only when the singleton
      count strictly drops with wms non-increasing and all caps intact —
      buildability improves at zero fidelity cost. This is the move class
      single-site error diffusion / DBS cannot express: dither's isolated
      minority beads are a spatial-arrangement defect, not a color defect.

   Singleton status is exactly local under 4-connectivity (a size-1 component
   ⟺ no same-color 4-neighbor), so both searches maintain it in O(1) per move.
   All trial evaluation is exact incremental (apply→measure→revert); accepted
   moves never mutate the input grid. Deterministic. ES module: page+worker+node. */
import * as CM from './colormath.js';
import * as AP from './appearance.js';
import {buildPyramid,blockL1,CSF_W} from './frontier.js';

const EPS=1e-12,CAP_EPS=1e-9;
const tmpA=new Float64Array(3),tmpB=new Float64Array(3),tmpLab=new Float64Array(3);

function beadLin(S,v,out){
  const bl=S.P.lin&&S.P.lin[v];
  if(bl){out[0]=bl[0];out[1]=bl[1];out[2]=bl[2];return}
  const pr=S.P.RGB[v];
  out[0]=CM.srgbToLinear(pr[0]);out[1]=CM.srgbToLinear(pr[1]);out[2]=CM.srgbToLinear(pr[2]);
}

// scale li = mean Lab L1 over NON-EMPTY blocks (advisor levelL1 convention).
// Aliased coarsest levels (tiny grids) share one physical object → same value,
// exactly the "repeat the coarsest scale" convention advisor.multiScale uses.
function scaleOf(S,li){const L=S.P.levels[li];return L._n?L._sum/L._n:0}
function wmsOf(S){let s=0;for(let li=0;li<4;li++)s+=CSF_W[li]*scaleOf(S,li);return s}
function msSumOf(S){return scaleOf(S,1)+scaleOf(S,2)+scaleOf(S,3)}

function refreshL1(S,li,b){
  const L=S.P.levels[li],nl=blockL1(S.P,li,b),old=L._l1[b];
  L._l1[b]=nl;L._sum+=nl-old;
}

// singleton ⟺ bead has no same-color 4-neighbor holding a bead (4-connectivity,
// size-1 component; pipeline.beadComponents convention). -1/empty never counts.
function isSing(S,i){
  const v=S.labels[i];if(v<0)return 0;
  const x=i%S.W;
  if(x>0&&S.labels[i-1]===v)return 0;
  if(x<S.W-1&&S.labels[i+1]===v)return 0;
  if(i>=S.W&&S.labels[i-S.W]===v)return 0;
  if(i<S.total-S.W&&S.labels[i+S.W]===v)return 0;
  return 1;
}
function refreshSing(S,i){const s=isSing(S,i);S.singCount+=s-S.sing[i];S.sing[i]=s}

// recompute one block's bead linear sum from its children (level 0 reads the
// cell). Same aggregation as buildPyramid → exact under pair swaps and shared
// coarse ancestors. Mirrors frontier.js's internal recomputeBlock.
function recomputeBlock(S,li,b){
  const L=S.P.levels[li],o=b*3;let sr=0,sg=0,sb=0;
  if(li===0){
    if(S.valid[b]){beadLin(S,S.labels[b],tmpA);sr=tmpA[0];sg=tmpA[1];sb=tmpA[2]}
  }else{
    const C=S.P.levels[li-1],bx=(b%L.w)*2,by=((b/L.w)|0)*2;
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const xx=bx+dx,yy=by+dy;if(xx>=C.w||yy>=C.h)continue;
      const cb=yy*C.w+xx;if(!C.cnt[cb])continue;const co=cb*3;
      sr+=C.bSum[co];sg+=C.bSum[co+1];sb+=C.bSum[co+2];
    }
  }
  L.bSum[o]=sr;L.bSum[o+1]=sg;L.bSum[o+2]=sb;
}

function blockDeltaE(S,li,b){
  const L=S.P.levels[li],c=L.cnt[b];if(!c)return 0;
  const o=b*3;
  CM.linearToLabInto(tmpLab,L.bSum[o]/c,L.bSum[o+1]/c,L.bSum[o+2]/c);
  return CM.deltaE2000(L.sLab[o],L.sLab[o+1],L.sLab[o+2],tmpLab[0],tmpLab[1],tmpLab[2]);
}
function cellDeltaE(S,i,v){
  const t=i*3,p=v*3;
  return CM.deltaE2000(S.Tlab[t],S.Tlab[t+1],S.Tlab[t+2],S.FLAB[p],S.FLAB[p+1],S.FLAB[p+2]);
}

function prepare(src,labels,pal,W,H,k){
  const total=W*H,n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  const P=buildPyramid(src,labels,pal,W,H);P.RGB=pal.RGB;
  const FLAB=P.FLAB;
  const valid=new Uint8Array(total),Tlab=new Float64Array(total*3),lab=[0,0,0];
  let nValid=0;
  for(let i=0;i<total;i++){
    const v=labels[i];
    if(src[i*4+3]<128||v<0||v>=n)continue;
    valid[i]=1;nValid++;
    CM.rgbToLabInto(lab,src[i*4],src[i*4+1],src[i*4+2]);
    Tlab[i*3]=lab[0];Tlab[i*3+1]=lab[1];Tlab[i*3+2]=lab[2];
  }
  const S={P,labels,valid,Tlab,FLAB,n,W,H,total,nValid,
    cellD:new Float64Array(total),cellSum:0,
    blockD:new Float64Array(P.levels[1].w*P.levels[1].h),blockSum:0,
    sing:new Uint8Array(total),singCount:0,cap:{cell:0,block:0,ms:0,sing:0}};
  // per-physical-level L1 cache + non-empty count
  const seen=[];
  for(let li=0;li<4;li++){
    const L=P.levels[li];if(seen.includes(L))continue;seen.push(L);
    const m=L.w*L.h;L._l1=new Float64Array(m);L._sum=0;L._n=0;
    for(let b=0;b<m;b++){if(!L.cnt[b])continue;L._n++;const v=blockL1(P,li,b);L._l1[b]=v;L._sum+=v}
  }
  for(let i=0;i<total;i++){
    if(!valid[i])continue;
    S.cellD[i]=cellDeltaE(S,i,labels[i]);S.cellSum+=S.cellD[i];
    S.sing[i]=isSing(S,i);S.singCount+=S.sing[i];
  }
  const L1=P.levels[1];
  for(let b=0;b<L1.w*L1.h;b++){if(!L1.cnt[b])continue;S.blockD[b]=blockDeltaE(S,1,b);S.blockSum+=S.blockD[b]}
  // top-k Oklab candidates per cell (partial selection, O(n·k))
  const kk=Math.min(k,n),cand=new Int32Array(total*kk);
  const okP=new Float64Array(n*3),ok=[0,0,0],okT=new Float64Array(3);
  for(let c=0;c<n;c++){const pr=pal.RGB[c];AP.rgbToOklabInto(ok,pr[0],pr[1],pr[2]);okP[c*3]=ok[0];okP[c*3+1]=ok[1];okP[c*3+2]=ok[2]}
  const bestD=new Float64Array(kk),bestI=new Int32Array(kk);
  for(let i=0;i<total;i++){
    if(!valid[i])continue;
    AP.rgbToOklabInto(okT,src[i*4],src[i*4+1],src[i*4+2]);
    let cnt=0;
    for(let c=0;c<n;c++){
      const c3=c*3,dl=okT[0]-okP[c3],da=okT[1]-okP[c3+1],db=okT[2]-okP[c3+2],d=dl*dl+da*da+db*db;
      if(cnt<kk){let p=cnt++;while(p>0&&bestD[p-1]>d){bestD[p]=bestD[p-1];bestI[p]=bestI[p-1];p--}bestD[p]=d;bestI[p]=c}
      else if(d<bestD[kk-1]){let p=kk-1;while(p>0&&bestD[p-1]>d){bestD[p]=bestD[p-1];bestI[p]=bestI[p-1];p--}bestD[p]=d;bestI[p]=c}
    }
    for(let j=0;j<kk;j++)cand[i*kk+j]=bestI[j];
  }
  S.cand=cand;S.kk=kk;
  return S;
}

// logical-level ancestor list for a cell, with physical dedup (aliased tiny-grid
// levels share one object; the L1 change counts once per LOGICAL level for the
// CSF/ms sums, exactly as advisor repeats the coarsest scale).
function ancestors(S,i){
  const x=i%S.W,y=(i/S.W)|0,touch=[],phys=[];
  let bx=x,by=y;
  for(let li=0;li<4;li++){
    const L=S.P.levels[li],b=by*L.w+bx;
    let ph=phys.find(p=>p.L===L);
    if(!ph){ph={L,b,o:b*3,r:0,g:0,bl:0,oldL1:L._l1[b],newL1:0};phys.push(ph)}
    touch.push({li,ph});bx>>=1;by>>=1;
  }
  return {touch,phys};
}

// ---- single-site trial: apply Δ to bSum, measure every metric, then the
// caller commits (keep sums, refresh caches) or reverts (restore raw sums).
function evalSingle(S,i,c){
  const {touch,phys}=ancestors(S,i);
  const cur=S.labels[i];
  beadLin(S,cur,tmpA);beadLin(S,c,tmpB);
  const dr=tmpB[0]-tmpA[0],dg=tmpB[1]-tmpA[1],db=tmpB[2]-tmpA[2];
  for(const p of phys){p.r=p.L.bSum[p.o];p.g=p.L.bSum[p.o+1];p.bl=p.L.bSum[p.o+2];
    p.L.bSum[p.o]+=dr;p.L.bSum[p.o+1]+=dg;p.L.bSum[p.o+2]+=db;
    p.newL1=blockL1(S.P,touch.find(t=>t.ph===p).li,p.b)}
  let dwms=0,dms=0;
  for(const t of touch){const ds=(t.ph.newL1-t.ph.oldL1)/t.ph.L._n;dwms+=CSF_W[t.li]*ds;if(t.li>=1)dms+=ds}
  const newCellD=cellDeltaE(S,i,c),dcell=newCellD-S.cellD[i];
  // level-1 block ΔE2000 (advisor.blockMean term)
  const b1=touch[1].ph,newBlockD=blockDeltaE(S,1,b1.b),dblock=newBlockD-S.blockD[b1.b];
  // singleton delta over {i}∪N(i) under the hypothetical label
  const x=i%S.W,aff=[i];
  if(x>0)aff.push(i-1);if(x<S.W-1)aff.push(i+1);if(i>=S.W)aff.push(i-S.W);if(i<S.total-S.W)aff.push(i+S.W);
  let dsing=0;
  for(const q of aff){
    const v=q===i?c:S.labels[q];let s=0;
    if(v>=0){const qx=q%S.W;s=1;
      if(qx>0&&(q-1===i?c:S.labels[q-1])===v)s=0;
      else if(qx<S.W-1&&(q+1===i?c:S.labels[q+1])===v)s=0;
      else if(q>=S.W&&(q-S.W===i?c:S.labels[q-S.W])===v)s=0;
      else if(q<S.total-S.W&&(q+S.W===i?c:S.labels[q+S.W])===v)s=0}
    dsing+=s-S.sing[q];
  }
  return {i,c,cur,touch,phys,dr,dg,db,dwms,dms,dcell,dblock,dsing,newCellD,newBlockD,b1,aff};
}
function revertSingle(S,e){for(const p of e.phys){p.L.bSum[p.o]=p.r;p.L.bSum[p.o+1]=p.g;p.L.bSum[p.o+2]=p.bl}}
function commitSingle(S,e){
  S.labels[e.i]=e.c;
  // no dedup needed: aliased logical levels recompute the same physical block,
  // so the second refresh sees nl==cache and adds exactly 0
  for(const t of e.touch)refreshL1(S,t.li,t.ph.b);
  S.cellD[e.i]=e.newCellD;S.cellSum+=e.dcell;
  S.blockD[e.b1.b]=e.newBlockD;S.blockSum+=e.dblock;
  for(const q of e.aff)refreshSing(S,q);
}

// ---- pair-swap trial: exchange labels of i,j; recompute the union of affected
// blocks fine→coarse (exact even when the cells share a coarse ancestor).
function evalSwap(S,i,j){
  const a=S.labels[i],b=S.labels[j];
  const keys=[];
  for(const cell of [i,j]){
    let bx=cell%S.W,by=(cell/S.W)|0;
    for(let li=0;li<4;li++){const L=S.P.levels[li],bb=by*L.w+bx,key=li*S.total+bb;
      if(!keys.includes(key))keys.push(key);bx>>=1;by>>=1}
  }
  keys.sort((u,v)=>((u/S.total)|0)-((v/S.total)|0));
  // save old L1 per logical key + old raw sums are rebuilt by recompute on revert
  const oldL1=keys.map(key=>{const li=(key/S.total)|0,bb=key%S.total;return S.P.levels[li]._l1[bb]});
  labelsSwap(S,i,j);
  for(const key of keys)recomputeBlock(S,(key/S.total)|0,key%S.total);
  let dwms=0,dms=0;
  for(let q=0;q<keys.length;q++){
    const li=(keys[q]/S.total)|0,bb=keys[q]%S.total,L=S.P.levels[li];
    const nl=blockL1(S.P,li,bb),ds=(nl-oldL1[q])/L._n;
    dwms+=CSF_W[li]*ds;if(li>=1)dms+=ds;
  }
  // cell ΔE2000: targets differ, so the swap is NOT cell-invariant
  const ndi=cellDeltaE(S,i,b),ndj=cellDeltaE(S,j,a);
  const dcell=ndi-S.cellD[i]+ndj-S.cellD[j];
  // level-1 blocks touched (1 or 2 distinct)
  const L1=S.P.levels[1],bi=((i/S.W)|0)>>1,bj=((j/S.W)|0)>>1;
  const b1i=bi*L1.w+((i%S.W)>>1),b1j=bj*L1.w+((j%S.W)>>1);
  const ndbi=blockDeltaE(S,1,b1i);let dblock=ndbi-S.blockD[b1i],ndbj=ndbi;
  if(b1j!==b1i){ndbj=blockDeltaE(S,1,b1j);dblock+=ndbj-S.blockD[b1j]}
  // singleton delta over {i,j}∪N(i)∪N(j)
  const aff=[i,j];
  for(const cell of [i,j]){const x=cell%S.W;
    if(x>0)aff.push(cell-1);if(x<S.W-1)aff.push(cell+1);if(cell>=S.W)aff.push(cell-S.W);if(cell<S.total-S.W)aff.push(cell+S.W)}
  let dsing=0;const seen=[];
  for(const q of aff){if(seen.includes(q))continue;seen.push(q);dsing+=isSing(S,q)-S.sing[q]}
  return {i,j,a,b,keys,oldL1,dwms,dms,dcell,dblock,dsing,ndi,ndj,b1i,b1j,ndbi,ndbj,aff:seen};
}
function labelsSwap(S,i,j){const t=S.labels[i];S.labels[i]=S.labels[j];S.labels[j]=t}
function commitSwap(S,e){
  for(const key of e.keys)refreshL1(S,(key/S.total)|0,key%S.total);
  S.cellD[e.i]=e.ndi;S.cellD[e.j]=e.ndj;S.cellSum+=e.dcell;
  S.blockD[e.b1i]=e.ndbi;S.blockSum+=e.dblock;
  if(e.b1j!==e.b1i)S.blockD[e.b1j]=e.ndbj;
  for(const q of e.aff)refreshSing(S,q);
}
function revertSwap(S,e){
  labelsSwap(S,e.i,e.j);
  for(const key of e.keys)recomputeBlock(S,(key/S.total)|0,key%S.total);
}

function metrics(S){
  const L1=S.P.levels[1];
  return {wms:wmsOf(S),ms:msSumOf(S)/3,blockMean:L1._n?S.blockSum/L1._n:0,
    cellMean:S.nValid?S.cellSum/S.nValid:0,singleton:S.nValid?S.singCount/S.nValid:0};
}
function pinCaps(S){S.cap={cell:S.cellSum,block:S.blockSum,ms:msSumOf(S),sing:S.singCount}}
function capsOk(S,e){
  return S.cellSum+e.dcell<=S.cap.cell+CAP_EPS&&S.blockSum+e.dblock<=S.cap.block+CAP_EPS&&
    msSumOf(S)+e.dms<=S.cap.ms+CAP_EPS&&S.singCount+e.dsing<=S.cap.sing;
}

// CPDS: full-grid coordinate descent on wms under hard metric caps.
function cpds(S,o){
  const {total,W,H,kk,cand}=S;let moves=0,swaps=0;
  const sweeps=o.sweeps==null?6:Math.max(1,o.sweeps|0);
  for(let sweep=0;sweep<sweeps;sweep++){
    if(o.onPhase)o.onPhase('apex');
    let changed=0;
    for(let i=0;i<total;i++){
      if(!S.valid[i])continue;
      const cur=S.labels[i],set=new Set();
      for(let j=0;j<kk;j++)set.add(cand[i*kk+j]);
      const x=i%W,y=(i/W)|0;
      if(x>0&&S.valid[i-1])set.add(S.labels[i-1]);
      if(x<W-1&&S.valid[i+1])set.add(S.labels[i+1]);
      if(y>0&&S.valid[i-W])set.add(S.labels[i-W]);
      if(y<H-1&&S.valid[i+W])set.add(S.labels[i+W]);
      set.delete(cur);
      let bestC=-1,bestD=-EPS;
      for(const c of set){
        if(c<0||c>=S.n)continue;
        const e=evalSingle(S,i,c);
        if(e.dwms<bestD&&capsOk(S,e)){bestD=e.dwms;bestC=c}
        revertSingle(S,e); // every trial restores raw sums exactly
      }
      if(bestC>=0){const e=evalSingle(S,i,bestC);commitSingle(S,e);moves++;changed++}
    }
    // adjacent mean-preserving swaps under the same caps
    for(let i=0;i<total;i++){
      if(!S.valid[i])continue;
      const x=i%W,y=(i/W)|0;
      for(let d=0;d<2;d++){
        const j=d===0?(x<W-1?i+1:-1):(y<H-1?i+W:-1);
        if(j<0||!S.valid[j]||S.labels[i]===S.labels[j])continue;
        const e=evalSwap(S,i,j);
        if(e.dwms<-EPS&&capsOk(S,e)){commitSwap(S,e);swaps++;changed++}
        else revertSwap(S,e);
      }
    }
    if(!changed)break;
  }
  return {moves,swaps};
}

// HPR: windowed histogram-preserving relocation. Primary key = singleton count
// (strictly down), secondary = wms (non-increasing for sing-reducing swaps;
// strictly down for sing-neutral fidelity swaps). All metric caps stay intact.
function hpr(S,o){
  const {total,W,H}=S,R=o.radius==null?2:Math.max(1,o.radius|0);
  const passes=o.passes==null?2:Math.max(1,o.passes|0);
  let relocations=0,fidelitySwaps=0;
  for(let pass=0;pass<passes;pass++){
    if(o.onPhase)o.onPhase('apex');
    let changed=0;
    // a sing-reducing swap needs a singleton in {i,j}∪N(i)∪N(j); those cells
    // all lie within Chebyshev R+1 of i, so dilate the singleton mask by R+1
    // and skip i outside it (necessary filter, snapshot rebuilt each pass)
    const nearSing=new Uint8Array(total);
    for(let q=0;q<total;q++){
      if(!S.sing[q])continue;
      const qx=q%W,qy=(q/W)|0;
      for(let dy=-(R+1);dy<=R+1;dy++){const yy=qy+dy;if(yy<0||yy>=H)continue;
        for(let dx=-(R+1);dx<=R+1;dx++){const xx=qx+dx;if(xx<0||xx>=W)continue;nearSing[yy*W+xx]=1}}
    }
    for(let i=0;i<total;i++){
      if(!S.valid[i]||!nearSing[i])continue;
      const x=i%W,y=(i/W)|0;
      for(let dy=-R;dy<=R;dy++){
        const yy=y+dy;if(yy<0||yy>=H)continue;
        for(let dx=-R;dx<=R;dx++){
          const xx=x+dx;if(xx<0||xx>=W)continue;
          const j=yy*W+xx;if(j<=i||!S.valid[j]||S.labels[i]===S.labels[j])continue;
          const e=evalSwap(S,i,j);
          const ok=capsOk(S,e)&&((e.dsing<0&&e.dwms<=EPS)||(e.dsing===0&&e.dwms<-EPS));
          if(ok){commitSwap(S,e);changed++;if(e.dsing<0)relocations++;else fidelitySwaps++}
          else revertSwap(S,e);
        }
      }
    }
    if(!changed)break;
  }
  return {relocations,fidelitySwaps};
}

// cell polish: minimize the per-cell ΔE2000 sum subject to the FOUR other
// metrics staying ≤ their current values. Pulls close-view fidelity strictly
// below the seed (the wms objective alone leaves it pinned at the cap), so the
// final grid dominates the seed on all five metrics, not just non-strictly.
function cellPolish(S,o){
  const {total,W,H,kk,cand}=S;
  const capW=wmsOf(S),capMs=msSumOf(S),capB=S.blockSum,capS=S.singCount;
  let moves=0;
  const sweeps=o.polish==null?2:Math.max(0,o.polish|0);
  for(let sweep=0;sweep<sweeps;sweep++){
    let changed=0;
    for(let i=0;i<total;i++){
      if(!S.valid[i])continue;
      const cur=S.labels[i],set=new Set();
      for(let j=0;j<kk;j++)set.add(cand[i*kk+j]);
      const x=i%W,y=(i/W)|0;
      if(x>0&&S.valid[i-1])set.add(S.labels[i-1]);
      if(x<W-1&&S.valid[i+1])set.add(S.labels[i+1]);
      if(y>0&&S.valid[i-W])set.add(S.labels[i-W]);
      if(y<H-1&&S.valid[i+W])set.add(S.labels[i+W]);
      set.delete(cur);
      let bestC=-1,bestD=-EPS;
      for(const c of set){
        if(c<0||c>=S.n)continue;
        const e=evalSingle(S,i,c);
        const ok=e.dcell<bestD&&wmsOf(S)+e.dwms<=capW+CAP_EPS&&msSumOf(S)+e.dms<=capMs+CAP_EPS&&
          S.blockSum+e.dblock<=capB+CAP_EPS&&S.singCount+e.dsing<=capS;
        if(ok){bestD=e.dcell;bestC=c}
        revertSingle(S,e);
      }
      if(bestC>=0){const e=evalSingle(S,i,bestC);commitSingle(S,e);moves++;changed++}
    }
    if(!changed)break;
  }
  return moves;
}

// APEX entry: seed → CPDS → HPR → (re-pin caps → CPDS → HPR) × rounds → cell polish.
// Returns a NEW grid plus exact before/after advisor metrics. Every after
// metric is ≤ the seed's by construction; wms strictly improves when any move
// is accepted. opts: {sweeps=6, k=8, radius=2, passes=2, rounds=2, onPhase}.
function apex(result,src,pal,W,H,opts){
  const o=opts||{};
  const labels=Int32Array.from(result);
  const total=W*H,n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  if(total===0||n===0)return {result:labels,gain:0,moves:0,swaps:0,relocations:0,before:null,after:null};
  const S=prepare(src,labels,pal,W,H,o.k==null?8:o.k|0);
  if(!S.nValid)return {result:labels,gain:0,moves:0,swaps:0,relocations:0,before:null,after:null};
  const before=metrics(S);
  pinCaps(S);
  const rounds=o.rounds==null?2:Math.max(1,o.rounds|0);
  let moves=0,swaps=0,relocations=0,fidelitySwaps=0;
  for(let r=0;r<rounds;r++){
    const a=cpds(S,o);moves+=a.moves;swaps+=a.swaps;
    const b=hpr(S,o);relocations+=b.relocations;fidelitySwaps+=b.fidelitySwaps;
    pinCaps(S); // later rounds never degrade what earlier rounds achieved
    if(a.moves+a.swaps+b.relocations+b.fidelitySwaps===0)break;
  }
  moves+=cellPolish(S,o);
  const after=metrics(S);
  return {result:S.labels,gain:Math.max(0,before.wms-after.wms),moves,swaps:swaps+fidelitySwaps,relocations,before,after};
}

export {apex,metrics as apexMetrics,prepare as apexPrepare,wmsOf,msSumOf,CSF_W};