/* Beadify · Web Worker: message bridge around the shared pipeline
   All color math / conversion logic lives in colormath.js + pipeline.js
   (single source of truth, also used by the main-thread sync fallback).
   Created as a MODULE worker (app.js: new Worker(url, {type:'module'})), so
   the algorithm libs arrive as static imports. Deploy-window coherence no
   longer needs the old importScripts('?v=') propagation: the service worker
   caches the whole module graph under one content-hashed CACHE (any lib edit
   rolls it atomically) and the server serves unversioned js/css with
   no-cache, so a fresh worker shell can never run stale algorithm libs. */
import * as CM from './colormath.js';
import * as BP from './pipeline.js';
import * as BA from './advisor.js';
import * as PH from './physical.js';

// {LAB,RGB,LIN,C} arrays for the active palette (LAB is flat) — constructed
// by the ONE shared builder in colormath.js (same shape as colorscience's
// main-thread ctx, so worker and sync-fallback match bit-for-bit)
let PAL_CTX=null;
// identity token of the palette PAL_CTX was built from (echoed in every
// done/error): result grids are positions in ONE specific palette, and the
// app may switch palettes mid-job (undo/restore realign it without a
// regen). Echoing the token lets the app drop results computed against a
// palette it has since replaced — applying them would recolor every index.
let PAL_TOK='';
// medium-tier LUT cache (see the process branch): {key,lut} — the key names
// PAL_TOK+metric so a palette switch naturally misses; dropped wholesale on
// palette accept to free the 1MB array instead of leaving it for a dead key
let LUT_CACHE=null;
// artwork-space (physical forward model) palette, memoized by param digest
// AND palette token — process/scan messages carrying `phys` run against the
// bead-geometry effective colors (dot-gain pre-compensation) while labels
// keep addressing the real catalog (index-aligned transform)
let PHYS_CTX=null;
function workPal(phys){
  if(!phys)return PAL_CTX;
  const p=PH.params(typeof phys==='object'?phys:{});
  const dig=PH.digest(p);
  if(!PHYS_CTX||PHYS_CTX.dig!==dig||PHYS_CTX.tok!==PAL_TOK)
    PHYS_CTX={dig,tok:PAL_TOK,ctx:PH.effectiveCtx(PAL_CTX,p)};
  return PHYS_CTX.ctx;
}
// highest process jobId accepted so far. Messages queue up while a job
// grinds; a queued job the app has already superseded (slider drag, mode
// switch) would still run to completion and burn seconds of CPU for a reply
// the app's jobId guard drops anyway — skip it at the door instead.
let latestJob=-1;

// scan runs ONE config per macrotask. A synchronous 15-config loop used to
// monopolize the worker thread: a scanCancel or a queued {type:'process'}
// could not be observed until the whole scan finished — and app.js's generate
// watchdog, which renews only on worker liveness signals, then terminated a
// perfectly healthy worker mid-scan (killing the scan AND forcing a sync
// re-run of the queued generate). Yielding between configs lets those
// messages interleave (a queued generate even jumps the queue); scanToken
// supersedes any in-flight scan (new scan or cancel bumps it).
let scanToken=0;
function startScan(msg){
  const token=++scanToken;
  const jobs=msg.jobs||[],seq=msg.seq,total=jobs.length;
  // reference-scale evaluation context, derived ONCE from the whole batch:
  // BA.scan is called one job per turn below, and its auto-derivation would
  // degenerate the reference to that single job's own grid (refMean==mean,
  // cross-config ranking lost). Finest grid's src IS the source resampled to
  // the reference resolution — no extra resample pass needed.
  const ref=BA.refOf(jobs);
  // phys snapshot for the WHOLE scan (one params validation + one effective
  // palette): every scored config and the reference-scale fidelity all judge
  // the same artwork space the generator would emit
  const pal=workPal(msg.phys); // snapshot: an init arriving mid-scan must not mix palettes
  const tok=PAL_TOK; // snapshot with it: scores are bound to the palette that was live at scan START — echoing a later PAL_TOK would stamp stale results with a token the app's gate trusts (process path does the same at its entry)
  const results=[];let i=0;
  // liveness beat BEFORE the first config: config 0 runs synchronously inside
  // this dispatch, so without it the worker is silent for that config's whole
  // duration — long enough to expire a concurrent generate's watchdog (the
  // app renews on scanProgress unconditionally)
  self.postMessage({type:'scanProgress',done:0,total,seq});
  const step=()=>{
    if(token!==scanToken)return; // superseded/cancelled — app already bumped its seq
    // scanDone carries the palette token (same gate as process done): a scan
    // spanning a palette switch returns scores for a palette the app replaced
    if(i>=total){self.postMessage({type:'scanDone',results,seq,tok});return}
    try{
      // onPhase beats inside each config (k-means restarts/gamut/dither) keep
      // the app's watchdog renewed while a heavy config grinds
      const r=BA.scan([jobs[i]],pal,(done,t)=>self.postMessage({type:'scanProgress',done:i+done,total,seq}),
        phase=>self.postMessage({type:'alive',phase,seq}),ref);
      results.push(r[0]);i++;
      setTimeout(step,0);
    }catch(err){
      self.postMessage({type:'scanError',message:String(err),seq});
    }
  };
  step();
}

self.onmessage=function(e){
  const msg=e.data;
  if(msg.type==='init'){
    try{
      PAL_CTX=CM.buildPaletteCtx(msg.palette);
      PAL_TOK=String(msg.tok||''); // accepted: ctx and token advance together
      LUT_CACHE=null; // the old palette's LUT is dead weight now
      self.postMessage({type:'ready'});
    }catch(err){
      // rejected: PAL_CTX keeps its OLD palette, so PAL_TOK must keep its
      // OLD value too — the pair the next done echoes stays consistent
      self.postMessage({type:'error',message:String(err),jobId:msg.jobId});
    }
    return;
  }
  if(msg.type==='process'){
    // supersession: a newer job already arrived — the app's jobId guard
    // would drop this reply anyway; don't spend seconds computing it
    if(typeof msg.jobId==='number'){
      if(msg.jobId<latestJob)return;
      latestJob=msg.jobId;
    }
    const tok=PAL_TOK; // palette identity this result is bound to
    try{
      // immediate ack: subset selection / gamut detection run BEFORE the
      // first pixel-loop progress and can take seconds on their own — the
      // ack renews the app's liveness watchdog before that silence begins
      self.postMessage({type:'progress',p:0,jobId:msg.jobId});
      const t0=performance.now();
      // LUT cache (medium tier, 1MB): a pure function of palette+metric+gamut
      // — reuse across jobs with the same settings instead of refilling
      if(!LUT_CACHE)LUT_CACHE={key:null,lut:null};
      const out=BP.process({
        src:msg.imgData.data,gridW:msg.gridW,gridH:msg.gridH,mode:msg.mode,
        maxColors:msg.maxColors|0,stock:msg.stock||null,metric:msg.metric||null,pal:PAL_CTX,
        dither:msg.dither||'fs',clean:msg.clean==='contour'?'contour':!!msg.clean,phys:msg.phys||undefined,
        pel:msg.pel,repair:msg.repair,jps:msg.jps,feas:msg.feas,hull:msg.hull,pds:msg.pds,apex:msg.apex,crown:msg.crown,adaptive:msg.adaptive,vds:msg.vds,
        lutCache:LUT_CACHE,lutKey:tok+'|'+(msg.metric||'de2000'),
        onPhase:phase=>self.postMessage({type:'alive',phase,jobId:msg.jobId}),
        onProgress:p=>self.postMessage({type:'progress',p,jobId:msg.jobId})
      });
      const dt=(performance.now()-t0).toFixed(0);
      self.postMessage({type:'done',result:out.result,gridW:msg.gridW,gridH:msg.gridH,mode:msg.mode,dt,jobId:msg.jobId,tok,dither:out.dither,sub:out.sub,out:out.out,swaps:out.swaps,cleaned:out.cleaned,repaired:out.repaired,jps:out.jps,hull:out.hull,pds:out.pds,apex:out.apex,crown:out.crown,adaptive:out.adaptive,vds:out.vds||null,phys:out.phys||null,craft:out.craft||null},[out.result.buffer]);
    }catch(err){
      self.postMessage({type:'error',message:String(err),jobId:msg.jobId,tok});
    }
    return;
  }
  // Pareto advisor: run the pipeline over configs (columns × mode) and score
  // each with the shared fidelity metric; results are small plain objects.
  // The preamble (ref derivation, phys params) can throw on a malformed
  // message — route that to scanError like the per-config failures instead of
  // killing the worker
  if(msg.type==='scan'){try{startScan(msg)}catch(err){self.postMessage({type:'scanError',message:String(err),seq:msg.seq})}return}
  // closing the scan panel (or superseding it with a new scan) must stop the
  // grind instead of burning the remaining configs for a discarded result
  if(msg.type==='scanCancel'){scanToken++;return}
  // version skew (cached shell vs fresh worker) or a future sender must not
  // vanish silently — the sender may be waiting on a reply that never comes.
  // Correlation ids echo back so the app's jobId filter can attribute (or
  // ignore) the error instead of toasting it against a healthy current job
  self.postMessage({type:'error',message:'unknown message type: '+String(msg.type),jobId:msg.jobId,seq:msg.seq});
};
