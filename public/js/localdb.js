/* Beadify · local persistence (IndexedDB)
   Stores the current pattern + undo history so work survives tab close / refresh
   even while cloud persistence is unavailable (plan-gated). */
'use strict';
window.LocalDB=(function(){
  const DB='beadify',STORE='patterns',KEY='current';
  let dbp=null;
  function open(){
    if(dbp)return dbp;
    dbp=new Promise((res,rej)=>{
      const r=indexedDB.open(DB,1);
      r.onupgradeneeded=()=>{r.result.createObjectStore(STORE)};
      r.onsuccess=()=>res(r.result);
      r.onerror=()=>{dbp=null;rej(r.error)}; // reset so a later call can retry
    });
    return dbp;
  }
  async function set(obj){
    const db=await open();
    return new Promise((res,rej)=>{
      const tx=db.transaction(STORE,'readwrite');
      tx.objectStore(STORE).put(obj,KEY);
      tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);
    });
  }
  async function get(){
    const db=await open();
    return new Promise((res,rej)=>{
      const tx=db.transaction(STORE,'readonly');
      const rq=tx.objectStore(STORE).get(KEY);
      rq.onsuccess=()=>res(rq.result||null);rq.onerror=()=>rej(rq.error);
    });
  }
  async function clear(){
    const db=await open();
    return new Promise((res,rej)=>{
      const tx=db.transaction(STORE,'readwrite');
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);
    });
  }
  return {set,get,clear,available:()=>typeof indexedDB!=='undefined'};
})();
