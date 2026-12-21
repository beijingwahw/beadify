/* A necessary-and-sufficient count test when every occupied peg may use
   any single active catalog color. This does not promise photo fidelity. */
export function knownCapacityBound(needed,counts,limit){
  if(!Number.isSafeInteger(needed)||needed<=0||!Array.isArray(counts)||!counts.length||
    !Number.isSafeInteger(limit)||limit<1||Array.from(counts).some(v=>!Number.isSafeInteger(v)||v<0))return null;
  const k=Math.min(counts.length,limit),highest=counts.map(v=>Math.min(v,needed)).sort((a,b)=>b-a);
  let sum=0;
  for(let i=0;i<k&&sum<needed;i++)sum+=highest[i];
  return {limit:k,shortage:Math.max(0,needed-sum)};
}
