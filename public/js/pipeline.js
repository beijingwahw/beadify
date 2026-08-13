/* Beadify · shared beadification pipeline (page sync-fallback + worker + node tests)
   Image RGBA -> bead-index grid. Three quality tiers, color-count limiting
   (median-cut + greedy residual refill) and stock-aware matching.
   Depends on ColorMath — load colormath.js first (or importScripts it). */
'use strict';
(function(root){
  const CM=root.ColorMath;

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

  // Best <=K beads for THIS image: median-cut quantize opaque pixels in Lab,
  // map each box centroid to its nearest bead (provable two-stage), dedup,
  // then greedily refill by residual-error voting until K (or no improvement).
  function pickSubset(src,gridW,gridH,K,PAL_LAB,fullNearest){
    const total=gridW*gridH;
    let count=0;for(let i=0;i<total;i++)if(src[i*4+3]>=128)count++;
    if(count===0)return null;
    const stride=Math.max(1,Math.floor(count/6000));
    const pts=[];let seen=0;
    for(let i=0;i<total;i++){if(src[i*4+3]<128)continue;if((seen++%stride)!==0)continue;pts.push(CM.rgbToLab(src[i*4],src[i*4+1],src[i*4+2]))}
    if(pts.length===0)return null;
    K=Math.max(1,Math.min(K,PAL_LAB.length));

    let boxes=[pts];
    while(boxes.length<K){
      // choose box with the largest channel range (weighted by size)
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
    // box centroid -> nearest bead (full palette)
    const chosen=[];const inSet=new Set();
    for(const list of boxes){
      if(!list.length)continue;
      let L=0,a=0,b=0;for(const p of list){L+=p[0];a+=p[1];b+=p[2]}
      L/=list.length;a/=list.length;b/=list.length;
      const i=fullNearest(L,a,b);
      if(i>=0&&!inSet.has(i)){inSet.add(i);chosen.push(i)}
    }
    // greedy refill: each sample votes for its nearest bead, weighted by the
    // improvement over the current chosen set. The full-palette nearest bead
    // and its distance don't depend on `chosen`, so they're computed once.
    const votes0=[]; // {p, bi, db}
    for(let s=0;s<pts.length;s+=13){
      const p=pts[s];
      const bi=fullNearest(p[0],p[1],p[2]);
      if(bi<0)continue;
      const bo=bi*3;
      votes0.push({p,bi,db:CM.deltaE2000(p[0],p[1],p[2],PAL_LAB[bo],PAL_LAB[bo+1],PAL_LAB[bo+2])});
    }
    while(chosen.length<K){
      const votes=new Map();
      for(let v=0;v<votes0.length;v++){
        const s0=votes0[v];
        if(inSet.has(s0.bi))continue;
        let dn=Infinity;
        for(let c=0;c<chosen.length;c++){
          const co=chosen[c]*3;
          const dd=CM.deltaE2000(s0.p[0],s0.p[1],s0.p[2],PAL_LAB[co],PAL_LAB[co+1],PAL_LAB[co+2]);
          if(dd<dn)dn=dd;
        }
        const gain=dn-s0.db;
        if(gain<=0)continue;
        votes.set(s0.bi,(votes.get(s0.bi)||0)+gain);
      }
      let bestI=-1,bestGain=0;
      votes.forEach((g,i)=>{if(g>bestGain){bestGain=g;bestI=i}});
      if(bestI<0)break;
      inSet.add(bestI);chosen.push(bestI);
    }
    chosen.sort((x,y)=>x-y);
    return chosen;
  }

  function nearestRgb(r,g,b,RGB){
    let best=0,minD=Infinity;
    for(let i=0;i<RGB.length;i++){
      const pr=RGB[i];
      const d=(pr[0]-r)*(pr[0]-r)+(pr[1]-g)*(pr[1]-g)+(pr[2]-b)*(pr[2]-b);
      if(d<minD){minD=d;best=i}
    }
    return best;
  }

  // o: {src:Uint8ClampedArray(RGBA), gridW, gridH, mode:'perfect'|'medium'|'basic',
  //     maxColors:int, stock:ArrayLike|null, pal:{LAB,RGB,LIN,C}, onProgress:fn|null}
  // -> {result:Int32Array, dither:number, sub:number, out:number, swaps:number}
  function process(o){
    const src=o.src,gridW=o.gridW,gridH=o.gridH,mode=o.mode,pal=o.pal,onProgress=o.onProgress||null;
    const total=gridW*gridH;
    const result=new Int32Array(total);
    const PROGRESS_INTERVAL=Math.max(1024,Math.floor(total/20)); // ~5% steps
    const fullNearest=CM.createMatcher(pal.LAB,pal.C);
    let strength=1;

    // color-count limiting: candidate catalog = active tier; pick the K beads
    // that best cover THIS image's colors
    let SUB=null,subNearest=null,subRgbArr=null,LAST_SUB=0;
    if(o.maxColors&&o.maxColors>0&&o.maxColors<pal.LAB.length){
      const idxs=pickSubset(src,gridW,gridH,o.maxColors,pal.LAB,fullNearest);
      if(idxs&&idxs.length){
        // flat LAB slice for the subset matcher; LIN is not carried over —
        // beads are always read from the FULL palette by index
        const subLab=new Float64Array(idxs.length*3);
        const subRgb=[];const subC=new Float64Array(idxs.length);
        idxs.forEach((idx,j)=>{
          const o=idx*3;subLab[j*3]=pal.LAB[o];subLab[j*3+1]=pal.LAB[o+1];subLab[j*3+2]=pal.LAB[o+2];
          subRgb.push(pal.RGB[idx]);subC[j]=pal.C[idx];
        });
        SUB={idx:idxs,LAB:subLab,RGB:subRgb,LIN:null,C:subC};
        subNearest=CM.createMatcher(SUB.LAB,SUB.C);
        subRgbArr=SUB.RGB;
        LAST_SUB=idxs.length;
      }
    }

    // stock-aware setup: REM parallels the FULL palette (-1 = unlimited)
    const REM=(o.stock&&o.stock.length===pal.LAB.length)?Float64Array.from(o.stock):null;
    if(o.stock&&REM===null)console.warn('stock length mismatch: '+o.stock.length+' entries vs palette '+pal.LAB.length+' colors');
    let OVERFLOW=0,SUBST=0;
    const ALLOWED=SUB?new Set(SUB.idx):null;
    const inStock=i=>{
      if(ALLOWED&&!ALLOWED.has(i))return false;
      const v=REM[i];return v<0||v>0; // -1 unlimited, 0 exhausted
    };
    // best AVAILABLE bead (two-stage, scoped by live stock predicate)
    const availLab=REM?CM.createMatcher(pal.LAB,pal.C,inStock):null;
    const availRgb=(r,g,b)=>{
      let best=-1,minD=Infinity;
      for(let i=0;i<pal.RGB.length;i++){
        if(!inStock(i))continue;
        const pr=pal.RGB[i];
        const d=(pr[0]-r)*(pr[0]-r)+(pr[1]-g)*(pr[1]-g)+(pr[2]-b)*(pr[2]-b);
        if(d<minD){minD=d;best=i}
      }
      return best;
    };
    const subRgb=(r,g,b)=>SUB.idx[nearestRgb(r,g,b,subRgbArr)];
    // match -> stock check -> decrement; overflow fallback when all exhausted
    const takeLab=(L,a,b)=>{
      const uncon=SUB?SUB.idx[subNearest(L,a,b)]:fullNearest(L,a,b);
      let pi=inStock(uncon)?uncon:availLab(L,a,b);
      if(pi<0){pi=uncon;OVERFLOW++;return pi}
      if(pi!==uncon)SUBST++;
      if(REM[pi]>=0)REM[pi]--;
      return pi;
    };
    const takeRgb=(r,g,b)=>{
      const uncon=SUB?subRgb(r,g,b):nearestRgb(r,g,b,pal.RGB);
      let pi=inStock(uncon)?uncon:availRgb(r,g,b);
      if(pi<0){pi=uncon;OVERFLOW++;return pi}
      if(pi!==uncon)SUBST++;
      if(REM[pi]>=0)REM[pi]--;
      return pi;
    };

    // lazy memoized 3D LUT: step-4 RGB cube (64^3 entries), -1 = not yet
    // computed. Each cell is matched on first use, so we never pay for cells
    // an image doesn't touch (eager full-cube builds took ~9s on 408 colors).
    let LUT=null;
    const nearestLUT=(r,g,b)=>{
      if(!LUT)LUT=new Int32Array(64*64*64).fill(-1);
      const cell=((r>>2)<<12)|((g>>2)<<6)|(b>>2);
      let idx=LUT[cell];
      if(idx<0){
        const lab=CM.rgbToLab((r>>2<<2)|2,(g>>2<<2)|2,(b>>2<<2)|2); // cell center
        idx=fullNearest(lab[0],lab[1],lab[2]);
        LUT[cell]=idx;
      }
      return idx;
    };

    if(mode==='basic'){
      // Tier 1 · fastest: direct RGB euclidean nearest — no Lab, no LUT.
      for(let i=0;i<total;i++){
        if(src[i*4+3]<128){result[i]=-1;continue}
        result[i]=REM?takeRgb(src[i*4],src[i*4+1],src[i*4+2]):(SUB?subRgb(src[i*4],src[i*4+1],src[i*4+2]):nearestRgb(src[i*4],src[i*4+1],src[i*4+2],pal.RGB));
        if(onProgress&&(i%PROGRESS_INTERVAL===0))onProgress(i/total);
      }
    } else if(mode==='medium'){
      // Tier 2 · perceptual: CIEDE2000 nearest via lazy LUT, no dithering.
      // The LUT approximates cell centers (≤2px quantization); REM/SUB paths
      // stay exact per-pixel below — stock accounting needs true matches.
      for(let i=0;i<total;i++){
        if(src[i*4+3]<128){result[i]=-1;continue}
        if(REM){const lab=CM.rgbToLab(src[i*4],src[i*4+1],src[i*4+2]);result[i]=takeLab(lab[0],lab[1],lab[2])}
        else if(SUB){const lab=CM.rgbToLab(src[i*4],src[i*4+1],src[i*4+2]);result[i]=SUB.idx[subNearest(lab[0],lab[1],lab[2])]}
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
      const MIN_REGION=6;
      const s2=new Uint8ClampedArray(src);
      {
        const visited=new Uint8Array(total);
        const stack=new Int32Array(total),members=new Int32Array(total);
        for(let i=0;i<total;i++){
          if(visited[i]||alphaMask[i]===0)continue;
          const sr=src[i*4],sg=src[i*4+1],sb=src[i*4+2];
          let sp=0,mc=0,sumR=0,sumG=0,sumB=0;
          stack[sp++]=i;visited[i]=1;
          while(sp>0){
            const p=stack[--sp];members[mc++]=p;
            sumR+=src[p*4];sumG+=src[p*4+1];sumB+=src[p*4+2];
            const x=p%gridW;
            if(x>0)sp=tryPush(stack,sp,visited,alphaMask,src,p-1,sr,sg,sb);
            if(x<gridW-1)sp=tryPush(stack,sp,visited,alphaMask,src,p+1,sr,sg,sb);
            if(p>=gridW)sp=tryPush(stack,sp,visited,alphaMask,src,p-gridW,sr,sg,sb);
            if(p<total-gridW)sp=tryPush(stack,sp,visited,alphaMask,src,p+gridW,sr,sg,sb);
          }
          if(mc>=MIN_REGION){
            const mr=(sumR/mc+0.5)|0,mg=(sumG/mc+0.5)|0,mb=(sumB/mc+0.5)|0;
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
      const colSet=new Set();
      for(let i=0;i<total;i++){if(alphaMask[i])colSet.add(((s2[i*4]>>4)<<8)|((s2[i*4+1]>>4)<<4)|(s2[i*4+2]>>4))}
      const flatFrac=nAct?nFlat/nAct:0;
      const rich=Math.max(0,Math.min(1,colSet.size/(total*0.15)));
      const flatPull=Math.max(0,Math.min(1,(flatFrac-0.25)/0.6));
      strength=Math.max(0.35,Math.min(1,1-0.65*flatPull*(1-rich)));

      // (c) linear-light dither buffer from the consolidated source
      const buf=new Float32Array(total*3);
      for(let i=0;i<total;i++){buf[i*3]=CM.srgbToLinear(s2[i*4]);buf[i*3+1]=CM.srgbToLinear(s2[i*4+1]);buf[i*3+2]=CM.srgbToLinear(s2[i*4+2])}

      for(let y=0;y<gridH;y++){
        const ltr=(y&1)===0; // even rows left→right, odd rows right→left
        const xStart=ltr?0:gridW-1,xEnd=ltr?gridW:-1,xStep=ltr?1:-1;
        for(let x=xStart;x!==xEnd;x+=xStep){
          const idx=y*gridW+x;
          if(alphaMask[idx]===0){result[idx]=-1;continue}
          // linear -> sRGB for perceptual matching (gamma-correct diffusion)
          const r=CM.linearToSrgb255(buf[idx*3]),g=CM.linearToSrgb255(buf[idx*3+1]),b=CM.linearToSrgb255(buf[idx*3+2]);
          let pi;
          if(REM){const lab=CM.rgbToLab(r,g,b);pi=takeLab(lab[0],lab[1],lab[2])}
          else if(SUB){const lab=CM.rgbToLab(r,g,b);pi=SUB.idx[subNearest(lab[0],lab[1],lab[2])]}
          else pi=nearestLUT(r,g,b);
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
    }
    if(onProgress)onProgress(1);
    return {result,dither:strength,sub:LAST_SUB,out:OVERFLOW,swaps:SUBST};
  }

  root.BeadPipeline={process,pickSubset};
})(typeof globalThis!=='undefined'?globalThis:(typeof self!=='undefined'?self:this));
