'use strict';
/* Shared test helpers — one place for port allocation, raw HTTP, child-server
   spawn/teardown and env hygiene, so suites stop colliding on ports (a hung
   server in one file used to poison the next) and stop leaking parent-process
   env mutations.

   Ports are per-suite unique on purpose: test/run.js executes each file in
   its OWN subprocess, but a crashed file can still leave a grandchild server
   holding its port — distinct ports make that failure isolated and obvious. */
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

// unique per-suite ports (og uses 0 = kernel-assigned ephemeral)
const PORTS = {
  server: 3987,      // LEGACY, NO CURRENT USER: server.test.js actually binds
                     // 3999 (see serverMain below) — this key predates that move
                     // and nothing reads it anymore. Kept (not deleted) so any
                     // external reference keeps resolving; do not hand the value
                     // to a NEW suite without reclaiming this entry first.
  dbapi: 3985,       // test/dbapi.test.js (was 3987 — collided with cluster)
  dbapiMock: 3986,   //   its mock supabase (was 3988)
  cluster: 3989,     // test/cluster.test.js (was 3987 — collided with dbapi)
  localpg: 3991,     // test/localpg.test.js spawned-server leg (its legacy value)
  p3backend: 3994,   // test/p3-backend.test.js (also uses 3993/3995/3996 in-file)
  sqlite: 3992,      // test/sqlite.test.js (unchanged legacy value)
  golden: 3997,      // test/golden-image.test.js dev-server (was an unregistered literal)
  ctquota: 3998,     // test/ct-quota.test.js
  og: 0,             // test/og.test.js — ephemeral, reserved then handed to the child
  // server.test.js binds its whole family as in-file literals: main 3999, then
  // PORT+1..PORT+5 spawned legs (4000-4004), plus an inline db-on server on
  // 3990 behind a PostgREST mock on 3988. Registered so a future suite cannot
  // collide with the family's high end (3999-4003 were previously invisible
  // to this table — the 8th-round port sweep corrected the drift; 4004 joins
  // with server.test.js's read-body probe leg, same rationale).
  serverMain: 3999,
};

// raw HTTP request with a default timeout; resolves {status, headers, body}
function rawRequest(port, reqPath, { method = 'GET', headers = {}, body = null, timeoutMs = 5000, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: reqPath, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`rawRequest timeout after ${timeoutMs}ms`)));
    if (body != null) req.write(body);
    req.end();
  });
}

const rawGet = (port, reqPath, headers, timeoutMs) => rawRequest(port, reqPath, { headers, timeoutMs });

// strip every backend selector from an env object (SQLITE_PATH included — a
// developer's exported SQLITE_PATH silently turned "db off" cases into sqlite),
// plus the four behavior switches that demonstrably flip suite assertions when
// inherited from the parent env (audited against every process.env read in
// server.js/db.js/lib; suites that test one of these layer it back per-spawn
// AFTER this clean, so stripping the parent copy never mutes a deliberate set):
// - REDIS_URL: /api/health reports the limiter state and the health
//   deep-equals pin redis:'off' — a leaked URL flips them far from the cause
// - PUBLIC_ORIGIN: overrides the canonical origin baked into og:image
//   absolute URLs (server.js canonicalOrigin)
// - TRUST_PROXY: re-keys the rate limiter on X-Forwarded-For and lets a
//   trusted X-Forwarded-Proto arm HSTS (server.test.js XFF arms, p3-backend D3)
// - DISABLE_HSTS: the strict-'1' kill switch — server.test.js asserts HSTS
//   PRESENT in an arm that never sets it, so a leaked '1' breaks that arm
function dbEnvClean(env) {
  const out = { ...env };
  for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_INSTANCE_ID', 'DATABASE_URL', 'SQLITE_PATH', 'REDIS_URL', 'PUBLIC_ORIGIN', 'TRUST_PROXY', 'DISABLE_HSTS'])
    delete out[k];
  return out;
}

// kill a spawned server's whole process tree (ported from test/run.js's
// killTree): plain kill() on the direct child orphans grandchildren — an
// orphaned server keeps its port bound against whatever runs next, the exact
// failure mode this file's header documents.
function killTree(proc) {
  if (proc.killed || proc.exitCode !== null) return;
  if (process.platform === 'win32') {
    // /T = take the whole tree (spawned mock servers, workers, …)
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    // negative pid = the child's whole process group when it leads one; the
    // group-miss (not a leader) falls back to the direct child
    try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) {
      try { proc.kill('SIGKILL'); } catch (e2) { /* already gone */ }
    }
  }
}

// spawn a server-shaped child and resolve the ChildProcess once it announces
// itself on stdout. Replaces the seven hand-copied startServer wrappers whose
// timeout path rejected WITHOUT killing the child — one slow boot leaked an
// orphan holding its port (P2-28). Every failure below (timeout, wrong port,
// early exit, spawn error) killTree()s the child BEFORE rejecting.
// - readyText: ready = stdout containing this line (default 'Beadify server')
// - expectPort: ready = the "Beadify server on http://HOST:PORT" banner, with
//   the parsed port REQUIRED to equal this value (og.test.js pre-reserves an
//   ephemeral port and pins that the child bound exactly it)
// - timeoutMs / label: start timeout in ms (default 5000) and error prefix
function startServer({ script, env, readyText = 'Beadify server', expectPort, timeoutMs = 5000, label = 'server' }) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const fail = msg => { clearTimeout(t); killTree(p); reject(new Error(msg + '\n' + out)); };
    const t = setTimeout(() => fail(`${label} start timeout after ${timeoutMs}ms`), timeoutMs);
    p.stdout.on('data', d => {
      out += d;
      if (expectPort !== undefined) {
        const m = /Beadify server on http:\/\/[\d.]+:(\d+)/.exec(out);
        if (m) {
          if (Number(m[1]) !== expectPort) fail(`${label} bound port ${m[1]}, expected ${expectPort}`);
          else { clearTimeout(t); resolve(p); }
        }
      } else if (out.includes(readyText)) {
        clearTimeout(t);
        resolve(p);
      }
    });
    p.stderr.on('data', d => { out += d; });
    p.on('exit', code => { clearTimeout(t); reject(new Error(`${label} exited early: ${code}\n` + out)); });
    p.on('error', fail);
  });
}

module.exports = { PORTS, rawRequest, rawGet, dbEnvClean, killTree, startServer };
