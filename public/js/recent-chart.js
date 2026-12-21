/* App-session memo for exact, already-solved inputs. No pixel hashes,
   persisted photos, approximation, or new palette decisions. */
export const MAX_RECENT_CHART_BYTES=256*1024;

function encoded(v,depth=0){
  if(depth>8)throw new TypeError('not a memo-compatible value');
  if(v===undefined)return ['undefined'];
  if(v===null)return ['null'];
  if(typeof v==='number'&&Number.isFinite(v))return ['number',Object.is(v,-0)?'-0':v];
  if(typeof v==='string'||typeof v==='boolean')return [typeof v,v];
  if(Array.isArray(v))return ['array',Array.from({length:v.length},(_,i)=>Object.hasOwn(v,i)?encoded(v[i],depth+1):['hole'])];
  if(typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype)
    return ['object',Object.keys(v).sort().map(k=>[k,encoded(v[k],depth+1)])];
  throw new TypeError('not a memo-compatible value');
}

export function recentChartKey(tok,options){
  if(!tok||typeof tok!=='string')return null;
  try{return JSON.stringify([tok,encoded(options)])}catch(e){return null}
}

function exactlySame(a,b){
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}

export class RecentChart{
  constructor(limit=MAX_RECENT_CHART_BYTES){this.limit=limit;this.records=[];this.bytes=0}
  match(key,rgba){
    if(!key||!(rgba instanceof Uint8ClampedArray)||rgba.byteLength>=this.limit||typeof structuredClone!=='function')return null;
    const i=this.records.findIndex(r=>r.key===key&&exactlySame(r.rgba,rgba));
    if(i<0)return null;
    const [r]=this.records.splice(i,1);
    this.records.unshift(r);
    return structuredClone(r.message);
  }
  remember(key,rgba,message){
    if(!key||!(rgba instanceof Uint8ClampedArray)||!ArrayBuffer.isView(message?.result)||typeof structuredClone!=='function')return false;
    const base=2*key.length+rgba.byteLength+message.result.byteLength;
    if(base>this.limit)return false;
    let bytes,saved;
    try{
      bytes=base+2*JSON.stringify({...message,result:undefined}).length;
      if(bytes>this.limit)return false;
      saved=structuredClone(message);
    }catch(e){return false}
    const i=this.records.findIndex(r=>r.key===key&&exactlySame(r.rgba,rgba));
    if(i>=0){const [old]=this.records.splice(i,1);this.bytes-=old.bytes}
    while(this.records.length&&(this.records.length>=2||this.bytes+bytes>this.limit))this.bytes-=this.records.pop().bytes;
    this.records.unshift({key,rgba:rgba.slice(),message:saved,bytes});
    this.bytes+=bytes;return true;
  }
}
