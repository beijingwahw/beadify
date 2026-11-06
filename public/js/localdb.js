/* Beadify · local pattern library + token vault (IndexedDB v3)
   v1 kept exactly ONE pattern under a fixed key — v2 upgraded that to N records:
   - 'library'  light pattern records (no undo/redo: listing never reads MBs of
                snapshot history — undo is capped at 30 full-grid encodings)
   - 'history'  undo/redo snapshots per pattern (keyPath 'pid'), joined on restore
   - 'tokens'   cloud delete-token vault ({id, token}) mirroring localStorage, so
                clearing site data can't strand a cloud pattern as undeletable
   The v1 single 'patterns' store migrates automatically on first open: the old
   record is split into library+history AND the store itself is dropped. v2 could
   only delete the record (deleteObjectStore is only legal inside upgradeneeded),
   leaving the empty store behind in every upgraded database — v3 finishes the
   job inside the same version-change transaction, which also makes the
   migration atomic: either the data lands AND the store goes, or nothing does.
  Without IndexedDB at all (some privacy modes) the same API serves from a
  small localStorage blob: newest FB_MAX patterns, undo/redo dropped, tokens
  kept — on quota pressure the oldest patterns go first, tokens last, and a
  pattern that cannot fit even alone REJECTS the save instead of wiping the
  store and claiming success.
   ES module (page + node tests). */
export const LocalDB=(function(){
  const DB='beadify',DBV=3;
  const LIB='library',HIST='history',TOK='tokens';
  const LEGACY='patterns',LEGACY_KEY='current';
  const FB_KEY='beadify:libFallback:v1',FB_MAX=3;
  let dbp=null,lsOK=null,fbCache=null,idbProbeP=null;

  function hasIDB(){return typeof indexedDB!=='undefined'}
  function newId(){
    if(typeof crypto!=='undefined'&&crypto.randomUUID)return crypto.randomUUID();
    return 'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);
  }

  // ---- IndexedDB path ----
  // how long a blocked versioned open waits before failing: after a deploy an
  // old tab (pre-onversionchange bundle) can hold the previous version
  // forever — unbounded, the first save in a new tab hung with the button
  // stuck and no message. Bounded, it rejects with a typed error so the save
  // paths run their existing failure toasts.
  const OPEN_BLOCKED_MS=8000;
  function open(){
    if(dbp)return dbp;
    dbp=(async()=>{
      const db=await new Promise((res,rej)=>{
        const r=indexedDB.open(DB,DBV);
        let blockedT=null,abandoned=false;
        const clearBlockedT=()=>{if(blockedT!==null){clearTimeout(blockedT);blockedT=null}};
        r.onupgradeneeded=()=>{
          clearBlockedT();
          const d=r.result;
          if(!d.objectStoreNames.contains(LIB))d.createObjectStore(LIB,{keyPath:'id'});
          if(!d.objectStoreNames.contains(HIST))d.createObjectStore(HIST,{keyPath:'pid'});
          if(!d.objectStoreNames.contains(TOK))d.createObjectStore(TOK,{keyPath:'id'});
          // legacy 'patterns' store still present — a v1 database jumping
          // straight to DBV 3, or a v2 database whose migration transaction
          // once failed. Carry its record over, then DROP the store
          // (deleteObjectStore only runs in upgradeneeded — v2 could delete
          // the record but never the store, so it lingered in every upgraded
          // database). The carry-over must happen BEFORE the drop or a v1
          // database would lose its only pattern in this upgrade; doing both
          // in THIS transaction makes it atomic and idempotent — a failed
          // upgrade rolls the whole thing back and the next open retries.
          if(d.objectStoreNames.contains(LEGACY)){
            const tx=r.transaction; // the version-change transaction
            const rq=tx.objectStore(LEGACY).get(LEGACY_KEY);
            rq.onsuccess=()=>{
              const rec=rq.result;
              if(rec){
                const {undo,redo,...light}=rec;
                // deterministic legacy id: two tabs first-opening the same v1
                // database used to mint DIFFERENT random ids and fork the
                // library into duplicate 'legacy:<uuid>' records. A fixed
                // 'legacy:current' (very old records carry no ts) or
                // 'legacy:<ts>' collides by design — the second tab's put
                // overwrites the byte-identical record instead of adding a copy
                light.id=rec.ts?'legacy:'+rec.ts:'legacy:current';
                tx.objectStore(LIB).put(light);
                tx.objectStore(HIST).put({pid:light.id,undo:undo||[],redo:redo||[]});
              }
              d.deleteObjectStore(LEGACY);
            };
          }
        };
        // another tab wants to upgrade the schema: release OUR connection now
        // so its onupgradeneeded can proceed — the cached handle would keep
        // the old version alive forever and block that tab until it's closed.
        // BUT: blocked = an OLD tab holds a previous version and never answers
        // versionchange (pre-onversionchange bundle after a deploy). Wait a
        // bounded time for it, then fail the open with an actionable error
        // instead of leaving every later save hanging on a request that never
        // settles. If the block releases after we already gave up, the late
        // success closes its connection instead of leaking it.
        r.onblocked=()=>{
          blockedT=setTimeout(()=>{
            abandoned=true;
            rej(Object.assign(new Error('本地数据库被旧版标签页占用，请关闭其他 beadify 标签页后重试'),{name:'BlockedError'}));
          },OPEN_BLOCKED_MS);
        };
        r.onsuccess=()=>{
          clearBlockedT();
          const d=r.result;
          if(abandoned){try{d.close()}catch(e){}return} // the block released after we already failed the open
          d.onversionchange=()=>{try{d.close()}catch(e){}dbp=null};
          // abnormal closure (corruption, forced connection reclaim): without
          // this handler the cached dbp kept pointing at a dead handle and
          // every later op failed InvalidStateError until reload — with it
          // the next operation transparently re-opens. An explicit close()
          // (like ours above) never fires 'close', so this only triggers on
          // the abnormal path.
          d.onclose=()=>{dbp=null};
          res(d);
        };
        r.onerror=()=>{clearBlockedT();dbp=null;rej(r.error)}; // reset so a later call can retry
      });
      return db;
    })();
    dbp.catch(()=>{dbp=null}); // failures surface per-op; a retry may succeed
    return dbp;
  }
  function reqDone(rq){return new Promise((res,rej)=>{rq.onsuccess=()=>res(rq.result);rq.onerror=()=>rej(rq.error)})}
  function txDone(tx){return new Promise((res,rej)=>{tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('transaction aborted'))})}

  // ---- localStorage fallback (no IndexedDB at all) ----
  function fbState(){
    if(fbCache)return fbCache;
    let s=null;try{s=JSON.parse(localStorage.getItem(FB_KEY)||'null')}catch(e){}
    fbCache=(s&&typeof s==='object'&&Array.isArray(s.patterns))?s:{patterns:[],tokens:{}};
    if(typeof fbCache.tokens!=='object'||!fbCache.tokens)fbCache.tokens={};
    return fbCache;
  }
  function fbFlush(keepId){
    try{localStorage.setItem(FB_KEY,JSON.stringify(fbState()))}
    catch(e){
      // quota exceeded: shed the oldest patterns first — tokens are tiny and
      // irreplaceable (a lost token means a cloud pattern can never be
      // deleted). The array is kept ts-descending, so the tail is the oldest.
      // keepId pins the record a caller is saving RIGHT NOW: it is never shed
      // and the old "wipe everything, write the empty state, report success"
      // finale is gone — a save whose own record could not fit even alone
      // used to RESOLVE with an id while the pattern silently vanished (the
      // UI toasted 已保存到本地画廊 over an empty gallery). That end-state
      // now rejects, so the caller's failure path runs instead.
      const st=fbState();
      const keepIdx=keepId?st.patterns.findIndex(p=>p.id===keepId):-1;
      while(st.patterns.length>(keepIdx>=0?1:0)){
        // drop the oldest NON-kept entry (a backdated ts can sort a fresh
        // record to the tail — shed the one before it, never the save itself)
        for(let i=st.patterns.length-1;i>=0;i--){
          if(i!==keepIdx){st.patterns.splice(i,1);break}
        }
        try{localStorage.setItem(FB_KEY,JSON.stringify(st));return}catch(e2){}
      }
      throw Object.assign(new Error('存储空间不足：图纸未能保存到本地画廊'),{name:'QuotaExceededError'});
    }
  }

  // ---- public API (identical surface in both modes) ----
  // rec: full v3 snapshot {v,gridW,gridH,mode,tier,brand,nospec,maxColors,name,
  // data,undo,redo,thumb?,ts}. Undo/redo are stripped from the library record
  // and stored (IndexedDB mode only) beside it. Returns the assigned id.
  async function addPattern(rec){
    const id=rec.id||newId();
    const {undo,redo,...light}=rec;
    light.id=id;
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction([LIB,HIST],'readwrite');
      tx.objectStore(LIB).put(light);
      tx.objectStore(HIST).put({pid:id,undo:undo||[],redo:redo||[]});
      await txDone(tx);
      return id;
    }
    const st=fbState();
    const before=st.patterns.slice(); // rollback target = what storage holds pre-save
    st.patterns.push(light); // no history in fallback mode (documented degradation)
    st.patterns.sort((a,b)=>(b.ts||0)-(a.ts||0));
    if(st.patterns.length>FB_MAX)st.patterns.length=FB_MAX;
    try{
      fbFlush(light.id); // degradation may shed OLD entries, never this save
    }catch(e){
      // the save could not land even alone: every degraded write failed, so
      // localStorage still holds `before` — realign the cache to it and
      // reject, so the UI's failure toast runs instead of a false 已保存
      st.patterns.length=0;st.patterns.push(...before);
      throw e;
    }
    return id;
  }
  // light records, newest first — history payloads are never read here.
  // LIST PROJECTION: rows carry the metadata + thumb the gallery card and the
  // boot banner need (name/dims/ts/thumb), but NOT the pattern `data` payload
  // — the local gallery list used to materialize every archive's full base64
  // grid into memory just to render cards, and only the restore path (which
  // goes through getPattern) actually reads payloads (lazy loading).
  // Consumer survey (2026-11): the local gallery card renderer reads p.thumb
  // (app-cloud.js _localCard), so thumbs MUST stay in list rows. We still
  // walk with openCursor instead of getAll(): getAll materializes the whole
  // store into one array before the success event, while the cursor hands
  // records over one at a time and the projection below keeps only the light
  // fields — the materialization the old "streaming" comment promised but
  // never delivered (it pushed c.value wholesale). Cursor order is
  // primary-key, not ts, so the ts-descending sort stays client-side; a ts
  // INDEX was considered and rejected — an index-driven listing silently
  // drops records whose ts is absent (IDB omits records whose key path
  // yields no key), and this schema never guaranteed ts on old records.
  const summaryOf=(rec)=>{
    // 载荷（data 字段）留在库里按需经 getPattern 懒加载
    const {data:_,...meta}=rec||{};
    return meta;
  };
  async function listPatterns(){
    if(hasIDB()){
      const db=await open();
      const rows=await new Promise((res,rej)=>{
        const out=[];
        const rq=db.transaction(LIB,'readonly').objectStore(LIB).openCursor();
        rq.onsuccess=()=>{
          const c=rq.result;
          if(c){out.push(summaryOf(c.value));c.continue()}else res(out);
        };
        rq.onerror=()=>rej(rq.error);
      });
      return rows.sort((a,b)=>(b.ts||0)-(a.ts||0));
    }
    // deep-clone the fallback rows: the IndexedDB path isolates every record
    // via structured clone at the storage boundary, and the fallback must
    // honor the same "you own what you get back" surface — a shallow slice
    // used to share the record objects with fbCache, so a caller mutating a
    // restored grid in place silently corrupted the store (and the next
    // fbFlush wrote the damage back to localStorage)
    return structuredClone(fbState().patterns.map(summaryOf)).sort((a,b)=>(b.ts||0)-(a.ts||0));
  }
  // full record (undo/redo joined back in); null when unknown. NOTE: a request
  // AND its success handler must both be in place synchronously — an IDB
  // transaction auto-commits once the task that created it yields, so issuing
  // get #2 (or even attaching its onsuccess) after awaiting get #1 races the
  // transaction's death (TransactionInactiveError) or the request's event
  async function getPattern(id){
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction([LIB,HIST],'readonly');
      const libP=reqDone(tx.objectStore(LIB).get(id));
      const histP=reqDone(tx.objectStore(HIST).get(id));
      // the early return below leaves histP un-awaited: an IDB error after a
      // successful lib get then surfaced as an unhandled rejection (console
      // noise, potential crash hooks) — a no-op catch keeps the early-exit
      // contract without swallowing anything the caller still reads
      histP.catch(()=>{});
      const light=await libP;
      if(!light)return null;
      const h=await histP;
      // readonly: values are ours at success time — no need to await complete
      light.undo=(h&&h.undo)||[];light.redo=(h&&h.redo)||[];
      return light;
    }
    const rec=fbState().patterns.find(p=>p.id===id);
    // deep clone (see listPatterns): Object.assign's shallow merge used to
    // share the nested data/thumb arrays with fbCache
    return rec?Object.assign({undo:[],redo:[]},structuredClone(rec)):null;
  }
  async function removePattern(id){
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction([LIB,HIST],'readwrite');
      tx.objectStore(LIB).delete(id);tx.objectStore(HIST).delete(id);
      await txDone(tx);return true;
    }
    const st=fbState();st.patterns=st.patterns.filter(p=>p.id!==id);fbFlush();return true;
  }
  // ---- token vault: mirrors Cloud.saveToken's localStorage copy ----
  async function putToken(id,token){
    if(!id||!token)return;
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction(TOK,'readwrite');
      tx.objectStore(TOK).put({id,token});
      await txDone(tx);return;
    }
    fbState().tokens[id]=token;fbFlush();
  }
  async function getToken(id){
    if(hasIDB()){
      const db=await open();
      const rec=await reqDone(db.transaction(TOK,'readonly').objectStore(TOK).get(id));
      return rec?rec.token:null;
    }
    return fbState().tokens[id]||null;
  }
  // the vault is a mirror, not an archive: once the pattern is deleted the
  // token is dead weight (the server rejects unknown ids) — drop it so the
  // store doesn't grow monotonically with the gallery's lifetime
  async function removeToken(id){
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction(TOK,'readwrite');
      tx.objectStore(TOK).delete(id);
      await txDone(tx);return;
    }
    const st=fbState();
    if(st.tokens[id]!==undefined){delete st.tokens[id];fbFlush()}
  }
  async function clearAll(){
    if(hasIDB()){
      const db=await open();
      const tx=db.transaction([LIB,HIST,TOK],'readwrite');
      [LIB,HIST,TOK].forEach(s=>tx.objectStore(s).clear());
      await txDone(tx);return;
    }
    fbCache={patterns:[],tokens:{}};
    try{localStorage.removeItem(FB_KEY)}catch(e){}
  }
  function lsUsable(){
    if(lsOK!==null)return lsOK;
    try{localStorage.setItem('beadify:fb-probe','1');localStorage.removeItem('beadify:fb-probe');lsOK=true}
    catch(e){lsOK=false}
    return lsOK;
  }
  // availability probe: some environments expose the indexedDB IDENTIFIER but
  // every open() fails or hangs (privacy modes). The old `hasIDB()||lsUsable()`
  // used to enable the library there and then reject every operation, never
  // falling back. The probe runs the SAME versioned open() the per-operation
  // routing uses (audited drift: a NO-VERSION open used to pass in
  // environments where every real versioned op then failed — a blocked
  // upgrade, a corrupt schema — so available() advertised what the operations
  // could not deliver). One trial open, bounded to 500ms: success = IndexedDB
  // usable, and the cached connection is exactly the one the next operation
  // reuses; failure/timeout = fall through to lsUsable(). Side effect on a
  // fresh profile: the v3 schema is created up front — harmless, the first
  // operation would create it anyway. NOTE: per-operation routing still keys
  // on hasIDB(), so a broken-IDB environment rejects IDB-path ops rather than
  // transparently switching mid-session (callers catch per-op); the probe
  // only decides whether the library ADVERTISES availability.
  function probeIDB(){
    if(idbProbeP)return idbProbeP;
    idbProbeP=new Promise(res=>{
      const t=setTimeout(()=>res(false),500); // a stuck open counts as unusable
      open().then(
        ()=>{clearTimeout(t);res(true)}, // the open() cache now holds the connection — ops reuse it
        ()=>{clearTimeout(t);res(false)}
      );
    });
    return idbProbeP;
  }
  async function available(){
    if(!hasIDB())return lsUsable();
    return (await probeIDB())||lsUsable();
  }
  function _reset(){dbp=null;lsOK=null;fbCache=null;idbProbeP=null} // tests only
  return {addPattern,listPatterns,getPattern,removePattern,putToken,getToken,removeToken,clearAll,available,_reset};
})();
