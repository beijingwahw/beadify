/* Bounded alpha-only silhouette diagnostics. Unlike a topology solver,
   this compares global component/hole counts and measured regional coverage;
   see docs/silhouette-experiment.md for known mismatches and limits. */
function alphaOf(rgba){
  const out=new Uint8Array(rgba.length/4);
  for(let i=0;i<out.length;i++)out[i]=rgba[i*4+3];
  return out;
}
function threshold(alpha,t=128){return Uint8Array.from(alpha,n=>+ (n>=t))}

// Use 8-neighbor foreground and dual 4-neighbor background, as the paper
// does. Significant reference details use an explicit coarse-area floor;
// every actual peg in the output is counted, including tiny islands.
function regions(mask,w,h,val,diag){
  const labels=new Int32Array(w*h),q=new Int32Array(w*h),out=[];
  for(let start=0;start<mask.length;start++){
    if(labels[start]||mask[start]!==val)continue;
    const id=out.length+1;let head=0,tail=1,border=false;
    q[0]=start;labels[start]=id;
    while(head<tail){
      const i=q[head++],x=i%w,y=Math.floor(i/w);
      if(!x||x===w-1||!y||y===h-1)border=true;
      for(let dy=Math.max(-1,-y);dy<=Math.min(1,h-1-y);dy++){
        for(let dx=Math.max(-1,-x);dx<=Math.min(1,w-1-x);dx++){
          if((!dx&&!dy)||(!diag&&dx&&dy))continue;
          const k=i+dy*w+dx;
          if(mask[k]!==val||labels[k])continue;
          labels[k]=id;q[tail++]=k;
        }
      }
    }
    out.push({id,area:tail,border});
  }
  return {labels,out};
}
function signature(mask,w,h,minArea=1){
  const n=regions(mask,w,h,1,true).out.filter(b=>b.area>=minArea).length;
  const hCount=regions(mask,w,h,0,false).out.filter(b=>!b.border&&b.area>=minArea).length;
  return [n,hCount];
}
const topoError=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
function score(mask,alpha,w,h,ref){
  let inter=0,union=0,beads=0;
  for(let i=0;i<mask.length;i++){
    const part=alpha[i]/255;
    if(mask[i]){inter+=part;union++;beads++}
    else union+=part;
  }
  const signatureCounts=signature(mask,w,h);
  return {sig:signatureCounts,err:topoError(ref,signatureCounts),iou:union?inter/union:1,beads};
}
// Starting from a threshold with a better signature, undo changes that do
// not participate in its topology. A simple flip can join only a single
// incident component of each color in the local dual neighborhoods.
function simpleFlip(mask,w,h,i){
  const x=i%w,y=Math.floor(i/w);
  if(x===0||x===w-1||y===0||y===h-1)return false;
  const local=new Uint8Array(9);
  for(let k=0;k<9;k++)local[k]=mask[i+(Math.floor(k/3)-1)*w+(k%3-1)];
  function incident(color,diag){
    let seen=1<<4,components=0;
    const reach=k=>diag||k===1||k===3||k===5||k===7;
    for(let start=0;start<9;start++){
      if((seen&(1<<start))||local[start]!==color)continue;
      const stack=[start];seen|=1<<start;let touches=false;
      while(stack.length){
        const k=stack.pop(),kx=k%3,ky=Math.floor(k/3);
        if(reach(k))touches=true;
        for(let n=0;n<9;n++){
          const dx=Math.abs(n%3-kx),dy=Math.abs(Math.floor(n/3)-ky);
          if(seen&(1<<n)||local[n]!==color||dx>1||dy>1||(!diag&&dx+dy>1))continue;
          seen|=1<<n;stack.push(n);
        }
      }
      if(touches)components++;
    }
    return components;
  }
  return incident(1,true)===1&&incident(0,false)===1;
}
function projectHoles(fine,w,h,s=4){
  const fw=w*s,fh=h*s;
  const z=regions(fine,fw,fh,0,false);
  const holes=z.out.filter(r=>!r.border&&r.area>=s*s);
  const idMap=new Int32Array(z.out.length+1);
  holes.forEach((hole,i)=>{idMap[hole.id]=i+1});
  const weights=Array.from({length:w*h},()=>null);
  for(let y=0;y<fh;y++)for(let x=0;x<fw;x++){
    const id=idMap[z.labels[y*fw+x]];
    if(!id)continue;
    const i=Math.floor(y/s)*w+Math.floor(x/s);
    if(!weights[i])weights[i]=new Map();
    weights[i].set(id,(weights[i].get(id)||0)+1);
  }
  return {holes,weights};
}
function holeRecall(mask,w,h,prior){
  if(!prior.holes.length)return 1;
  const z=regions(mask,w,h,0,false),enclosed=[];
  for(const r of z.out)if(!r.border)enclosed[r.id]=true;
  const matched=new Uint32Array(prior.holes.length);
  for(let i=0;i<mask.length;i++)if(enclosed[z.labels[i]]&&prior.weights[i])
    for(const [id,n] of prior.weights[i])matched[id-1]+=n;
  return matched.reduce((s,n,i)=>s+n/prior.holes[i].area,0)/matched.length;
}
function rollback(base,candidate,alpha,w,h,prior=null){
  const mask=new Uint8Array(candidate);
  const covered=new Uint32Array((prior?.holes.length||0)+1);
  if(prior)for(let i=0;i<mask.length;i++)if(!mask[i]&&prior.weights[i])
    for(const [id,n] of prior.weights[i])covered[id]+=n;
  const floor=covered.map(n=>Math.ceil(n*.70));
  const changed=[];
  for(let i=0;i<mask.length;i++)if(mask[i]!==base[i])changed.push(i);
  changed.sort((a,b)=>Math.abs(alpha[b]-127.5)-Math.abs(alpha[a]-127.5)||a-b);
  // Revisit neighboring cells made simple by an earlier rollback. Four
  // passes is deliberately bounded; proof of global sameness is checked
  // again in the benchmark after all local changes.
  for(let pass=0;pass<4;pass++){
    let n=0;
    for(const i of changed){
      if(mask[i]===base[i]||!simpleFlip(mask,w,h,i))continue;
      const weights=prior?.weights[i];
      if(weights){
        // A long, one-peg-wide transparent slit must not be reduced to a
        // single transparent dot just to obtain the same Euler numbers.
        if(base[i]&&[...weights].some(([id,q])=>covered[id]-q<floor[id]))continue;
        for(const [id,q] of weights)covered[id]+=base[i]?-q:q;
      }
      mask[i]=base[i];n++;
    }
    if(!n)break;
  }
  return mask;
}

function analyzeSilhouette(alpha,fine,w,h,diagnostics=false){
  const fineMask=threshold(fine),ref=signature(fineMask,w*4,h*4,16);
  const base=threshold(alpha),baseline=score(base,alpha,w,h,ref);
  if(!baseline.err)return {w,h,reference:ref,alpha,base,baseline,loose:null,guarded:null,localized:null,holeGuard:null};
  const holes=projectHoles(fineMask,w,h);
  const global=[];
  if(baseline.err){
    for(const t of [32,48,64,80,96,112,120,136,144,160,176,192,208,224]){
      const mask=threshold(alpha,t),s=score(mask,alpha,w,h,ref);
      if(s.err<baseline.err)global.push({t,mask,s});
    }
  }
  global.sort((a,b)=>a.s.err-b.s.err||b.s.iou-a.s.iou||Math.abs(a.t-128)-Math.abs(b.t-128));
  const loose=global[0]||null;
  const accept=a=>baseline.iou-a.s.iou<=.02&&Math.abs(a.s.beads-baseline.beads)<=Math.max(4,Math.round(baseline.beads*.06));
  const guarded=global.find(accept)||null;
  const propose=prior=>global.map(g=>{
    const mask=rollback(base,g.mask,alpha,w,h,prior),s=score(mask,alpha,w,h,ref);
    s.holeRecall=holeRecall(mask,w,h,holes);
    if(s.sig[0]!==g.s.sig[0]||s.sig[1]!==g.s.sig[1])throw new Error('local flip lost global signature');
    let flips=0;for(let i=0;i<mask.length;i++)if(mask[i]!==base[i])flips++;
    return {t:g.t,mask,s,flips};
  }).filter(accept).sort((a,b)=>a.s.err-b.s.err||b.s.iou-a.s.iou||a.flips-b.flips)[0]||null;
  const localized=diagnostics?propose(null):null,holeGuard=propose(holes);
  return {w,h,reference:ref,alpha,base,baseline,loose,guarded,localized,holeGuard};
}

export {alphaOf,threshold,regions,signature,score,simpleFlip,analyzeSilhouette};
