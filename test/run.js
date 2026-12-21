'use strict';
/* Test runner: every suite runs in its OWN child process.
   The old in-process runner (require() each file sequentially) let one
   suite's failures leak globals into the next — a leaked hangFetch parked
   every later suite until the watchdog, and a hung synchronous suite could
   never be rescued at all (the timeout was itself a timer). Child processes
   give every file a clean slate, make exit codes the pass/fail signal, and
   let the watchdog actually fire: on timeout the child is killed with its
   whole process tree (taskkill /T on Windows — plain kill() orphans the
   grandchild servers suites spawn). */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
// single source of truth for the backend-selector/behavior-switch strip list —
// requiring it here (rather than re-listing the keys) keeps the runner's
// hygiene and the suite-spawn hygiene from drifting apart
const { dbEnvClean } = require('./helpers');
// optional single-suite argument: `node test/run.js server.test.js` (a bare
// `server` works too) runs exactly that one file through the SAME child-spawn
// machinery as a full run — the verification tool for runner-layer changes
// when a full run is not an option (parallel agents hold the other ports).
// No argument = every suite, exactly as before.
const onlyArg = process.argv[2] ? process.argv[2].replace(/\.test\.js$/, '') + '.test.js' : null;
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js') && (!onlyArg || f === onlyArg)).sort();
if (onlyArg && files.length === 0) { console.error('no test file matches: ' + process.argv[2]); process.exit(2); }
const FILE_TIMEOUT_MS = 120000; // one hung suite must fail, not hang CI forever

// Each suite's child env is the parent env MINUS every behavior switch, by
// default. The old `env: process.env` passthrough meant one exported variable
// in a developer's shell (DATABASE_URL, REDIS_URL, PUBLIC_ORIGIN, TRUST_PROXY,
// DISABLE_HSTS, SQLITE_PATH, SUPABASE_*, CLUSTER_WORKERS, DB_*) silently
// flipped assertions in EVERY suite. helpers.dbEnvClean (7th round) only
// cleaned the env of servers a suite SPAWNS; the suite's OWN process.env
// (in-process requires of db.js, direct reads like localpg's DATABASE_URL
// gate) still inherited the mutation. Suites that deliberately exercise one
// of these layer it back per-spawn AFTER their own dbEnvClean, so the runner
// strip never mutes a deliberate set. Extras beyond dbEnvClean's list: DB_*
// knobs (db.js reads DB_TIMEOUT_MS at require time — localpg/p3-backend pin
// its DEFAULT, and a leaked value flipped their expectation along with the
// config, green either way but testing nothing) and CLUSTER_WORKERS
// (cluster.test.js asserts the UNSET default; an exported value failed it).
// TEST_KEEP_ENV=1 remains a legacy debugging escape hatch. The CI fixture
// uses its own name and goes ONLY to localpg.test.js, without opening the
// entire environment for unrelated tests.
const CHILD_ENV = process.env.TEST_KEEP_ENV === '1'
  ? { ...process.env }
  : (() => {
    const env = dbEnvClean(process.env);
    for (const k of Object.keys(env)) if (/^DB_/.test(k) || k === 'CLUSTER_WORKERS') delete env[k];
    return env;
  })();
const POSTGRES_FIXTURE=process.env.BEADIFY_TEST_POSTGRES_URL;
delete CHILD_ENV.BEADIFY_TEST_POSTGRES_URL;

function killTree(proc) {
  if (proc.killed || proc.exitCode !== null) return;
  if (process.platform === 'win32') {
    // /T = take the whole tree (spawned mock servers, workers, …)
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    // negative pid = the child's whole PROCESS GROUP (granted by detached:
    // true in runFile). A bare kill() on the direct child only orphaned the
    // grandchild servers suites spawn — the exact failure mode this runner's
    // header describes; on Linux CI those orphans kept holding ports against
    // the next suite. Group-miss (already reaped) falls back to the child.
    try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) {
      try { proc.kill('SIGKILL'); } catch (e2) { /* already gone */ }
    }
  }
}

// suites still running right now — the terminal-signal forwarders below need
// them even outside runFile's closure
const live = new Set();

function runFile(f) {
  return new Promise(resolve => {
    const env=f==='localpg.test.js'&&POSTGRES_FIXTURE!==undefined
      ? {...CHILD_ENV,BEADIFY_TEST_POSTGRES_URL:POSTGRES_FIXTURE}:CHILD_ENV;
    const child = spawn(process.execPath, [path.join(__dirname, f)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      // POSIX: own process group so the timeout can kill -PGID the whole
      // tree (see killTree). detached is a no-op for kill semantics on
      // win32, so one spawn shape serves both platforms.
      detached: process.platform !== 'win32',
    });
    live.add(child);
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => {
      killTree(child);
      resolve({ ok: false, out: out + `\n[[ runner: ${f} timed out after ${FILE_TIMEOUT_MS}ms (tree killed) ]]` });
    }, FILE_TIMEOUT_MS);
    child.on('error', e => {
      live.delete(child);
      clearTimeout(timer);
      resolve({ ok: false, out: `spawn failed: ${e.message}` });
    });
    child.on('close', (code) => {
      live.delete(child);
      clearTimeout(timer);
      // suites signal failure by exit code: an uncaught assertion throws or a
      // rejected export promise escapes — both are fatal in a bare node run
      resolve({ ok: code === 0, out });
    });
  });
}

// forward Ctrl+C / deploy stops into every still-running suite BEFORE the
// runner exits: the detached process groups deliberately survive a bare
// runner death, so without this they would keep holding their ports (and
// their mock servers) against whatever runs next
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const c of live) killTree(c);
    process.exit(sig === 'SIGINT' ? 130 : 143);
  });
}

(async () => {
  let failed = 0;
  for (const f of files) {
    process.stdout.write('• ' + f + ' ... ');
    const r = await runFile(f);
    if (r.ok) {
      // surface one informative line when the suite prints one (suites are
      // quiet on success by convention)
      const lines = r.out.split('\n').map(s => s.trim()).filter(Boolean);
      console.log('ok' + (lines.length ? ' (' + lines[lines.length - 1].slice(0, 120) + ')' : ''));
    } else {
      failed++;
      console.log('FAIL');
      console.error('  ' + r.out.trim().split('\n').slice(0, 12).join('\n  '));
    }
  }
  // module-split smoke: merged App object exposes every binder + spot method
  process.stdout.write('• smoke.js ... ');
  const smoke = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'smoke.js')], { encoding: 'utf8', timeout: 60000 });
  if (smoke.status === 0) {
    console.log('ok (' + smoke.stdout.split('\n').filter(Boolean).pop() + ')');
  } else {
    failed++;
    console.log('FAIL');
    console.error(smoke.stdout || smoke.stderr);
  }
  console.log(failed ? `\n${failed} test file(s) failed` : '\nAll tests passed');
  process.exit(failed ? 1 : 0);
})();
