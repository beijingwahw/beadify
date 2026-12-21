/* Search only in the optional review Worker, over real colors and board-local
   eight-peg supports. No source pixels, materials, or locked rows change. */
import {CONTOUR_CELL_DELTA,CONTOUR_PATCHES,makeContourStencilModel,verifyContourStencilReview} from './contour-stencil-model.js';
import {stockForUnchangedMaterials} from './guarded-beads-proof.js';

const VISIT_LIMIT=500000,EPS=1e-10;
export function findContourStencils(before,sample,lin,w,h,locked,stock){
  const m=makeContourStencilModel(before,sample,lin,w,h,locked);
  if(!m)return {reason:'unavailable'};
  if(!stockForUnchangedMaterials(before,stock,lin.length))return {reason:'stock-gap'};
  let visits=0;
  const grid=before.slice();
  for(const board of m.boards){
    const touched=new Set();
    let accepted=0;
    for(const e of board.edges){
      if(accepted===CONTOUR_PATCHES)break;
      const passes=(a,g)=>m.pairMeets(a,g[a.i],g[a.j]);
      if(passes(e,grid))continue;
      if(!board.colors.some(a=>board.colors.some(b=>m.pairMeets(e,a,b))))continue;
      const x=e.i%w,y=Math.floor(e.i/w),hor=e.j===e.i+1;
      let chosen=null;
      for(const axis of [0,-1,1])for(const side of [0,1]){
        const l=hor?x-1+axis:x-side,t=hor?y-side:y-1+axis,sx=hor?4:2,sy=hor?2:4;
        if(l<board.left||t<board.top||l+sx>board.right||t+sy>board.bottom)continue;
        const slots=[];
        for(let r=t;r<t+sy;r++)for(let c=l;c<l+sx;c++)slots.push(r*w+c);
        if(slots.some(k=>touched.has(k)||m.fixed[k]))continue;
        const map=new Map(slots.map((k,j)=>[k,j])),original=slots.map(k=>grid[k]);
        const labels=[...new Set(original)].sort((a,b)=>a-b);
        const remaining=labels.map(k=>original.filter(v=>v===k).length);
        const allowed=slots.map((at,i)=>labels.flatMap((k,j)=>
          m.distance(at,k)<=m.distance(at,original[i])+CONTOUR_CELL_DELTA?[j]:[]));
        const patchA=slots.reduce((s,at,i)=>s+m.distance(at,original[i]),0);
        const affected=board.edges.filter(a=>map.has(a.i)||map.has(a.j)).map(a=>[a,passes(a,grid)]);
        const startGood=affected.filter(a=>a[1]).length;
        const changed=new Int32Array(slots.length);
        const value=at=>map.has(at)?changed[map.get(at)]:grid[at];
        let best=null;
        const solve=(i,edits,loss)=>{
          if(++visits>VISIT_LIMIT)return;
          if(i===slots.length){
            if(!m.pairMeets(e,value(e.i),value(e.j)))return;
            let kept=0;
            for(const [a,was] of affected){
              const now=m.pairMeets(a,value(a.i),value(a.j));
              if(was&&!now)return;
              kept+=Number(now);
            }
            const restores=kept-startGood,delta=loss-patchA;
            if(!best||restores>best.restores||restores===best.restores&&
              (edits<best.edits||edits===best.edits&&delta<best.delta-EPS))
              best={slots,plan:changed.slice(),restores,edits,delta};
            return;
          }
          for(const j of allowed[i]){
            if(!remaining[j]||visits>VISIT_LIMIT)continue;
            const q=labels[j];remaining[j]--;changed[i]=q;
            solve(i+1,edits+Number(q!==original[i]),loss+m.distance(slots[i],q));
            remaining[j]++;
          }
        };
        solve(0,0,0);
        if(visits>VISIT_LIMIT)return {reason:'budget'};
        if(!best)continue;
        if(!chosen||best.restores>chosen.restores||best.restores===chosen.restores&&
          (best.edits<chosen.edits||best.edits===chosen.edits&&best.delta<chosen.delta-EPS))chosen=best;
      }
      if(!chosen)continue;
      chosen.slots.forEach((at,i)=>{grid[at]=chosen.plan[i];touched.add(at)});
      accepted++;
    }
  }
  const proof=verifyContourStencilReview(before,grid,sample,lin,w,h,locked);
  return proof?{grid,method:'contour-stencil'}:{reason:'no-gain'};
}
