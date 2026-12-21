/* Buildability refinement: keep source-supported tiny features while reducing
   unnecessary lone beads, with explicit local color-error and stock limits. */
import * as CM from './colormath.js';
const CRAFT_BLOCK_SLACK=.45;

function adjacent(i,w,h){
  const a=[];
  const x=i%w,y=Math.floor(i/w);
  if(x)a.push(i-1);
  if(x+1<w)a.push(i+1);
  if(y)a.push(i-w);
  if(y+1<h)a.push(i+w);
  return a;
}

function distance(l,a,x,b,y){
  return l(a[x],a[x+1],a[x+2],b[y],b[y+1],b[y+2]);
}

// A chromatic or luminance edge is protected only when the existing bead
// boundary points the same direction as the reference. A dark wrong-color
// speck on a flat region is not an edge just because the bead grid says so.
function supportsEdge(src,a,b,lab,c,d,minContrast){
  const dl=src[a]-src[b],da=src[a+1]-src[b+1],db=src[a+2]-src[b+2];
  const energy=dl*dl+da*da+db*db;
  if(energy<minContrast*minContrast)return false;
  const agreement=dl*(lab[c]-lab[d])+da*(lab[c+1]-lab[d+1])+db*(lab[c+2]-lab[d+2]);
  return agreement>=energy*.38;
}

// Pin every 2×2 region's error to the seed's value plus a small budget.
// This is a local invariant, not a weight in a composite score: the mean
// and any percentile across the same set of nonempty regions can rise by
// at most that budget. We can enforce it for both on-screen and effective
// physical palette colors without changing the set of real pigment IDs.
function blockGuard(seed,src,w,h,palette,budget){
  const across=Math.ceil(w/2);
  const n=across*Math.ceil(h/2),counts=new Uint32Array(n);
  const reference=new Float64Array(3*n),sums=new Float64Array(3*n);
  const cap=new Float64Array(n);
  const linear=palette.RGB.map(rgb=>rgb.map(CM.srgbToLinear));
  const lab=new Float64Array(3);
  const blockOf=i=>(Math.floor(i/w)>>1)*across+((i%w)>>1);
  function error(b,from,to){
    const p=b*3,c=counts[b];
    const a=from==null?[0,0,0]:linear[from],z=to==null?[0,0,0]:linear[to];
    CM.linearToLabInto(lab,(sums[p]+z[0]-a[0])/c,
      (sums[p+1]+z[1]-a[1])/c,(sums[p+2]+z[2]-a[2])/c);
    return distance(CM.deltaE2000,reference,p,lab,0);
  }
  for(let i=0;i<seed.length;i++){
    const color=seed[i];if(color<0)continue;
    const b=blockOf(i),p=b*3;
    counts[b]++;
    for(let c=0;c<3;c++){
      reference[p+c]+=CM.srgbToLinear(src[4*i+c]);
      sums[p+c]+=linear[color][c];
    }
  }
  for(let b=0;b<n;b++){
    const c=counts[b],p=b*3;
    if(!c)continue;
    CM.linearToLabInto(lab,reference[p]/c,reference[p+1]/c,reference[p+2]/c);
    reference.set(lab,p);
    cap[b]=error(b,null,null)+budget;
  }
  return {
    fits(i,from,to){const b=blockOf(i);return error(b,from,to)<=cap[b]+1e-9},
    move(i,from,to){
      const p=blockOf(i)*3;
      for(let c=0;c<3;c++)sums[p+c]+=linear[to][c]-linear[from][c];
    },
  };
}

function cleanCraft(seed,src,w,h,palette,{stock=null,edge=14,colorSlack=2.0,passes=2,blockSlack=null,nominal=null}={}){
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||seed.length!==n||src.length!==n*4)
    throw new RangeError('craft cleanup needs a nonempty aligned grid');
  const lab=palette.LAB instanceof Float64Array?palette.LAB:CM.flatLab(palette.LAB);
  const psize=lab.length/3, grid=Int32Array.from(seed);
  if(stock&&stock.length!==psize)throw new RangeError('craft stock must match palette');
  const source=new Float64Array(n*3),scratch=new Float64Array(3);
  const use=new Uint32Array(psize), limits=new Float64Array(psize).fill(Infinity);
  for(let i=0;i<n;i++){
    if(grid[i]<0)continue;
    if(grid[i]>=psize)throw new RangeError('craft grid contains an invalid palette index');
    use[grid[i]]++;
    const j=i*4;
    CM.rgbToLabInto(scratch,src[j],src[j+1],src[j+2]);
    source.set(scratch,3*i);
  }
  if(stock)for(let j=0;j<psize;j++){
    const count=stock[j];
    if(Number.isFinite(count)&&count>=0)limits[j]=Math.max(Math.floor(count),use[j]);
  }
  const guards=blockSlack!=null?[blockGuard(seed,src,w,h,palette,blockSlack)]:[];
  if(blockSlack!=null&&nominal&&nominal!==palette)guards.push(blockGuard(seed,src,w,h,nominal,blockSlack));
  let removed=0,kept=0;
  for(let pass=0;pass<passes;pass++){
    let updated=0;
    // Reverse the traversal on alternate passes; choose candidates on the
    // LIVE grid. A singleton has ZERO neighbors of its old color, and it
    // must join a neighbor of its new color. Each accepted step therefore
    // removes at least one singleton, and cannot create any elsewhere.
    for(let k=0;k<n;k++){
      const i=pass%2?n-1-k:k,c=grid[i];if(c<0)continue;
      const near=adjacent(i,w,h).filter(j=>grid[j]>=0);
      if(!near.length||near.some(j=>grid[j]===c))continue;
      const z=i*3,old=c*3;
      const oldLoss=distance(CM.deltaE2000,source,z,lab,old);
      let best=-1,bestScore=Infinity;
      for(const candidate of new Set(near.map(j=>grid[j]))){
        if(use[candidate]>=limits[candidate])continue;
        const color=candidate*3;
        const loss=distance(CM.deltaE2000,source,z,lab,color);
        if(loss>oldLoss+colorSlack)continue;
        // A recolor can only collapse an edge at neighbors it joins.
        // Keep a tiny feature even if its matching color is not a perfect
        // real-world bead, rather than spending it as cleanup budget.
        if(near.some(j=>grid[j]===candidate&&supportsEdge(source,z,j*3,lab,old,color,edge)))continue;
        if(guards.some(g=>!g.fits(i,c,candidate)))continue;
        const neighbors=near.reduce((sum,j)=>sum+Number(grid[j]===candidate),0);
        const score=loss-0.15*neighbors;
        if(score<bestScore||(score===bestScore&&candidate<best)){
          best=candidate;bestScore=score;
        }
      }
      if(best<0){kept++;continue}
      for(const guard of guards)guard.move(i,c,best);
      grid[i]=best;use[c]--;use[best]++;updated++;removed++;
    }
    if(!updated)break;
  }
  return {result:grid,changed:removed,blockedAttempts:kept};
}

export {cleanCraft,CRAFT_BLOCK_SLACK};
