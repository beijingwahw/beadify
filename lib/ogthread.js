/* Beadify · OG render worker-thread entry (spawned only by lib/ogpool.js)
   Runs lib/ogimage.js's synchronous renderOg OFF the server's event loop:
   each message is one {id, row} render request, the reply carries the PNG
   with its backing ArrayBuffer in the transfer list. Render throws become
   {error} replies, never thread crashes; boot failures surface via the
   Worker 'error' event on the pool side. */
'use strict';
const { parentPort } = require('node:worker_threads');
const { renderOg } = require('./ogimage.js');

parentPort.on('message', (m) => {
  let png = null;
  let error = null;
  try { png = renderOg(m.row); } catch (e) { error = String((e && e.message) || e); }
  if (png == null) {
    parentPort.postMessage({ id: m.id, png: null, error });
    return;
  }
  // Buffer.concat results under ~32KB come out of Node's shared 64KB pool
  // (byteOffset != 0) — a pooled ArrayBuffer can never be transferred, and
  // detaching it would tear every other pooled Buffer in this thread. So the
  // PNG moves into an exact-size Uint8Array that owns its backing store: one
  // ~100KB memcpy against a ~150ms render, and the receive side stays
  // zero-copy via the transfer list (structured clone types the view back as
  // a plain Uint8Array; ogpool re-wraps it into a Buffer over the same memory).
  const u = new Uint8Array(png.length);
  u.set(png);
  parentPort.postMessage({ id: m.id, png: u, error: null }, [u.buffer]);
});
