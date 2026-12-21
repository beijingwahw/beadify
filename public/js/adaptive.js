/* Beadify · region-adaptive sampling (opt-in `adaptive`)
   ---------------------------------------------------------------------------
   THE IDEA: one global sampler cannot be best everywhere. A flat patch wants
   point sampling (nearest reproduces it exactly; dither only adds noise); a
   smooth gradient or an out-of-palette mixed color wants spatial dithering
   (the eye area-averages the beads, so a checkerboard of two palette colors
   reads as their linear-light mean — point sampling bands instead). The
   intelligent move is to LET EACH REGION CHOOSE its own sampler.

   Selection is measured, not hand-coded: for every candidate family we build
   the same linear-light box pyramid the perceptual crown uses, then score each
   region by the CSF-weighted multi-scale ΔE2000 restricted to that region and
   pick the regional argmin (empirical risk minimization under the perceptually
   valid metric). Flat→nearest / mixed→dither falls out of the measurement.

   THE EXACT INVARIANT (why tiles are origin-aligned powers of two ≥ 8):
   pyramid blocks at scales 0..3 span 1/2/4/8 cells from origin-aligned chunk
   boundaries, so with T ≥ 8 every scored block lies WHOLLY inside one tile.
   The composite copies the winning family's labels tile-by-tile, hence for
   every region R and every candidate M:
       regionalCrown(composite, R) == regionalCrown(winner_R, R)
                                  <= regionalCrown(M, R)
   — per-region dominance BY CONSTRUCTION, exact (no seam tolerance needed,
   because no scored block straddles regions). This holds at the default
   margin=0 (each region takes its strict regional argmin). Coarser perception
   beyond the tile scale is what the global crown / champion pool handles; feed
   the composite into perceptual.champion to also dominate globally.

   Hysteresis (opt-in `margin`, ΔE units, default 0): the globally crown-best
   family is preferred on ties; with margin>0 a region leaves that preference
   only for a regional gain > margin, relaxing the bound to
       regionalCrown(composite, R) <= min_M regionalCrown(M, R) + margin
   — suppresses noisy per-tile flips on near-ties. Deterministic (ties → global
   preference / insertion order). Never mutates inputs. ES module: page+worker+node. */
import {buildPyramid,CSF_W} from './frontier.js';
import {blockDE} from './perceptual.js';

// validated partition: T must be a power of two ≥ 8 so every pyramid block
// (max span 8 at scale 3) is contained in one tile; edge tiles truncate.
function partition(W,H,tileSize){
  let T=tileSize==null?8:tileSize|0;
  if(T<8||(T&(T-1))!==0)T=8;
  return {T,cols:Math.ceil(W/T),rows:Math.ceil(H/T)};
}

// per-candidate scoring: one pyramid build yields BOTH the global crown and
// every tile's regional crown. Blocks are assigned to the tile containing
// their top-left cell at the level's PHYSICAL scale (tiny grids pad the
// coarsest level by repeating one physical level object — indexOf recovers
// the true scale so aliased levels map to the right cells).
function scoreGrid(grid,src,pal,W,H,part){
  const {T,cols,rows}=part,nTiles=cols*rows;
  const P=buildPyramid(src,grid,pal,W,H);
  const tSum=new Float64Array(nTiles*4),tCnt=new Int32Array(nTiles*4);
  const gSum=[0,0,0,0],gCnt=[0,0,0,0];
  for(let li=0;li<4;li++){
    const L=P.levels[li],phys=P.levels.indexOf(L);
    for(let by=0;by<L.h;by++)for(let bx=0;bx<L.w;bx++){
      const b=by*L.w+bx;
      if(!L.cnt[b])continue;
      const de=blockDE(P,li,b);
      gSum[li]+=de;gCnt[li]++;
      const ti=(((by<<phys)/T)|0)*cols+(((bx<<phys)/T)|0);
      tSum[ti*4+li]+=de;tCnt[ti*4+li]++;
    }
  }
  let crown=0;
  for(let i=0;i<4;i++)crown+=CSF_W[i]*(gCnt[i]?gSum[i]/gCnt[i]:0);
  const regional=new Float64Array(nTiles);
  for(let t=0;t<nTiles;t++){
    let s=0,w=0;
    for(let i=0;i<4;i++){
      const c=tCnt[t*4+i];if(!c)continue;
      s+=CSF_W[i]*(tSum[t*4+i]/c);w+=CSF_W[i];
    }
    regional[t]=w?s/w:0; // renormalize over scales present (tiny edge tiles)
  }
  return {crown,regional};
}

// regional crown of ONE grid (diagnostics / invariant verification): the same
// contained-block score the selector minimizes, per tile.
function regionalCrownOf(result,src,pal,W,H,opts){
  const o=opts||{};
  const part=partition(W,H,o.tileSize);
  if(W*H===0)return {tiles:part,regional:new Float64Array(0),crown:0};
  const s=scoreGrid(result,src,pal,W,H,part);
  return {tiles:part,regional:s.regional,crown:s.crown};
}

// THE REGION-ADAPTIVE SAMPLER. candidates: {name: grid}. Returns
// {result, picks[tile]=familyName, pref, switches, tiles, field:[{name,crown}]}.
function adaptive(candidates,src,pal,W,H,opts){
  const o=opts||{};
  const total=W*H,names=Object.keys(candidates);
  const part=partition(W,H,o.tileSize);
  if(total===0||names.length===0){
    return {result:new Int32Array(total),picks:[],pref:null,switches:0,tiles:part,field:[]};
  }
  const margin=o.margin==null?0:+o.margin;
  const scoreCache=new WeakMap();
  const scored=names.map(name=>{
    const grid=candidates[name];
    let score=scoreCache.get(grid);
    if(!score){score=scoreGrid(grid,src,pal,W,H,part);scoreCache.set(grid,score)}
    return {name,grid,...score};
  });
  // global preference: lowest global crown (ties → insertion order)
  let pref=0;
  for(let i=1;i<scored.length;i++)if(scored[i].crown<scored[pref].crown-1e-12)pref=i;
  const {cols,rows}=part,nTiles=cols*rows;
  const picks=new Int32Array(nTiles);
  let switches=0;
  for(let t=0;t<nTiles;t++){
    let best=pref;
    for(let i=0;i<scored.length;i++){
      if(i!==pref&&scored[i].regional[t]<scored[best].regional[t]-1e-12)best=i;
    }
    // hysteresis: leave the global preference only for a decisive regional gain
    if(best!==pref&&scored[pref].regional[t]-scored[best].regional[t]<=margin)best=pref;
    picks[t]=best;
    if(best!==pref)switches++;
  }
  const result=new Int32Array(total);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x,ti=((y/part.T)|0)*cols+((x/part.T)|0);
    result[i]=scored[picks[ti]].grid[i];
  }
  return {
    result,
    picks:Array.from(picks,pi=>scored[pi].name),
    pref:scored[pref].name,
    switches,
    tiles:part,
    field:scored.map(s=>({name:s.name,crown:s.crown})),
  };
}

export {adaptive,regionalCrownOf,partition,CSF_W};