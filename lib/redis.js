/* Beadify · minimal RESP2 Redis client (zero dependencies)
   Scope: exactly what shared rate limiting needs — pipelined command batches,
   AUTH/SELECT handshake, bounded wait while disconnected, auto-reconnect with
   backoff. NOT a general-purpose client: no pub/sub, no MULTI, no RESP3.
   Wire format (RESP2): commands are arrays of bulk strings; replies are
   +simple / -error / :integer / $bulk / *array. Replies arrive in request
   order, which is what the per-command slot queue below relies on. */
'use strict';
const net = require('node:net');
const tls = require('node:tls');

const CRLF = '\r\n';
const CRLF_BIN = Buffer.from(CRLF);

function parseUrl(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch { throw new Error('invalid REDIS_URL'); }
  if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') throw new Error('REDIS_URL must be redis:// or rediss://');
  const db = u.pathname && u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0;
  if (!Number.isInteger(db) || db < 0) throw new Error('invalid REDIS_URL db index');
  // a lone '%' or bad escape in a credential used to surface as a bare
  // URIError from deep inside the URL parser — name the variable instead
  const dec = s => { try { return decodeURIComponent(s); } catch { throw new Error('invalid REDIS_URL (bad percent-encoding in credentials)'); } };
  return {
    host: u.hostname || '127.0.0.1',
    port: Number(u.port) || 6379,
    username: u.username ? dec(u.username) : '',
    // percent-encoded passwords are common in managed-provider URLs
    password: u.password ? dec(u.password) : '',
    db,
    secure: u.protocol === 'rediss:',
  };
}

// encode one command (array of strings/numbers) as a RESP array of bulk strings
function encodeCommand(cmd) {
  let out = Buffer.from('*' + cmd.length + CRLF);
  for (const arg of cmd) {
    const b = Buffer.from(String(arg));
    out = Buffer.concat([out, Buffer.from('$' + b.length + CRLF), b, Buffer.from(CRLF)]);
  }
  return out;
}

// typed errors (the exec doc below names these codes): callers pick fallbacks
// by class, and logs distinguish config/protocol/timeouts at a glance
function rerr(code, msg) { const e = new Error(msg); e.code = code; return e; }

/* Incremental RESP2 reply parser: feed(buf) accumulates and returns every
   complete reply as { type, value } — type 'ok' (string) | 'err' (message) |
   'int' (number) | 'bulk' (Buffer|null). Incomplete frames consume NOTHING:
   each feed re-parses from the start of the pending buffer, so replies split
   across TCP segments (which absolutely happen) survive intact. */
function createReplyParser() {
  let buf = Buffer.alloc(0);
  // try to parse exactly one reply off `b`; null when the bytes so far can't
  // complete it yet (caller keeps b untouched and retries after the next feed)
  function parseOne(b) {
    if (b.length === 0) return null;
    const type = String.fromCharCode(b[0]);
    const eol = b.indexOf(CRLF_BIN, 1);
    if (type === '+' || type === '-' || type === ':') {
      if (eol < 0) return null;
      const str = b.toString('utf8', 1, eol);
      // integer replies must BE integers: `:abc` used to parse as NaN and flow
      // into ratelimit's `n <= limit`, which is false for NaN — the key then
      // fail-closed with no protocol error anywhere. Same loud-garbage rule as
      // the bulk-length guard below (the throw routes into destroy-on-garbage).
      // Digits alone are not enough: a syntactically valid 400-digit `:999…`
      // parses to Infinity, and `n <= limit` is then false for EVERY limit —
      // the key fails closed while looking perfectly healthy. Out-of-safe-range
      // integers are garbage a healthy Redis never sends, so they take the same
      // destroy-the-connection path
      if (type === ':') {
        if (!/^-?\d+$/.test(str)) throw new Error('bad RESP integer: ' + str);
        if (!Number.isSafeInteger(Number(str))) throw new Error('RESP integer out of safe range');
      }
      return { reply: type === '+' ? { type: 'ok', value: str }
        : type === '-' ? { type: 'err', value: str }
        : { type: 'int', value: Number(str) }, rest: b.subarray(eol + 2) };
    }
    if (type === '$') {
      if (eol < 0) return null;
      const len = Number(b.toString('utf8', 1, eol));
      // a corrupt (or MITM-injected) length must fail loudly, not parse: NaN
      // compares false against the completeness check below and subarray(NaN)
      // hands back the whole buffer, so feed() would re-parse the same frame
      // forever — a synchronous hang no watchdog can catch. Lengths below -1
      // (the null-bulk marker) equally de-sync the stream
      if (!Number.isInteger(len) || len < -1) throw new Error('bad RESP bulk length');
      if (len === -1) return { reply: { type: 'bulk', value: null }, rest: b.subarray(eol + 2) };
      const body = eol + 2 + len; // first payload byte .. last
      if (b.length < body + 2) return null; // payload + trailing CRLF not fully arrived
      return { reply: { type: 'bulk', value: b.subarray(eol + 2, body) }, rest: b.subarray(body + 2) };
    }
    if (type === '*') {
      // arrays never appear in this client's command set (no MULTI/EXEC, no
      // commands with array replies), so an array reply means the stream is
      // out of sync — treat it as a protocol error and drop the connection
      // rather than silently misparse the bytes that follow
      throw new Error('unexpected RESP array reply');
    }
    throw new Error('bad RESP reply type: ' + type);
  }
  // cap on un-parsed bytes (P2-6): this client's replies are tiny (ints,
  // short bulks), so 1MB pending means the stream is garbage — e.g. an
  // endless '+' header with no CRLF, which used to accumulate `buf` without
  // bound until OOM. Throwing routes into the existing destroy-on-garbage path.
  const MAX_PENDING = 1024 * 1024;
  return {
    feed(chunk) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      if (buf.length > MAX_PENDING) throw new Error('RESP pending buffer exceeds 1MB');
      const replies = [];
      for (;;) {
        const one = parseOne(buf);
        if (!one) return replies;
        replies.push(one.reply);
        buf = one.rest;
      }
    },
  };
}

/* One slot per in-flight command; replies pop slots in order. Each exec()
   batch tracks its commands' slots and settles once all of them do. */
class RedisClient {
  constructor(urlStr, opts = {}) {
    this.cfg = parseUrl(urlStr);
    this.connectTimeoutMs = opts.connectTimeoutMs || 3000;
    // injectable clock (tests only): gates the handshake-failure log dedupe,
    // so the "one line per backoff window" bound can be asserted without any
    // real-time sleep
    this._now = opts.now || Date.now;
    this.execTimeoutMs = opts.execTimeoutMs || 2000;
    this.reconnectBaseMs = opts.reconnectBaseMs || 250;
    this.keepAliveMs = opts.keepAliveMs || 30000;
    this.maxPending = opts.maxPending || 256;
    // per-batch command ceiling: with it, in-flight slots are bounded by
    // maxPending × maxBatchCommands even if a caller hands exec() a giant array
    this.maxBatchCommands = opts.maxBatchCommands || 256;
    this.state = 'idle'; // idle | connecting | connected | closed
    this.socket = null;
    this.parser = null;
    this.slots = [];          // written-but-unanswered commands (FIFO)
    this.pending = [];        // exec() batches waiting for a live connection
    this.reconnectTimer = null;
    this.keepAliveTimer = null;
    this.deadSuspects = 0;    // consecutive written-but-unanswered execs
    this.backoff = this.reconnectBaseMs;
    this.lastHsLogAt = 0;     // [redis] handshake-failure log dedupe (P2-7, P3)
  }

  get connected() { return this.state === 'connected'; }

  /* exec([['INCR', 'k'], ['EXPIRE', 'k', '60', 'NX']]) -> Promise<[1, 1]>
     Resolves with each command's reply (string|number|Buffer|null|array);
     rejects if any reply is an error, the deadline lapses, or the client is
     closed/overloaded. Errors carry .code: ER_CLOSED | ER_BATCH | ER_FULL |
     ER_TIMEOUT | ER_LOST (link died mid-exec) | ER_RESP (server -ERR reply). */
  exec(commands) {
    const p = new Promise((resolve, reject) => {
      if (this.state === 'closed') return reject(rerr('ER_CLOSED', 'redis client closed'));
      if (!Array.isArray(commands) || commands.length === 0) return reject(rerr('ER_BATCH', 'exec: empty command batch'));
      // each command must be a non-empty array: a bare string command iterates
      // char-by-char into a mis-framed write whose replies never line up with
      // the slot count — the batch then times out and the dead-link suspicion
      // destroys a perfectly healthy connection
      for (const c of commands) if (!Array.isArray(c) || c.length === 0) return reject(rerr('ER_BATCH', 'exec: each command must be a non-empty array'));
      // batch-size ceiling (P3): maxPending caps the NUMBER of queued batches,
      // but one exec() with a million commands still minted a million slots and
      // one giant socket write — reject oversized batches at the door like every
      // other malformed batch (the limiter sends 1 command, tests top out at 50)
      if (commands.length > this.maxBatchCommands) return reject(rerr('ER_BATCH', `exec: batch exceeds ${this.maxBatchCommands} commands`));
      if (this.pending.length >= this.maxPending) return reject(rerr('ER_FULL', 'redis offline queue full'));
      const entry = {
        commands,
        resolve, reject,
        timer: setTimeout(() => this._expire(entry), this.execTimeoutMs),
      };
      entry.timer.unref();
      this.pending.push(entry);
      // queued work arrived while a reconnect timer is pending: that timer
      // must now hold the event loop (see _updateRefs), or this entry's
      // unref'd deadline can never fire and an awaiting caller hangs past
      // process exit
      this._updateRefs();
      if (this.state === 'connected') this._write(entry);
      else if (this.state === 'idle') this._connect();
      // 'connecting' entries flush on connect; 'closed' handled above
    });
    // socket events can reject an entry in a later macrotask — potentially
    // before the caller's await attaches its handler (Node crashes the
    // process on an unhandled rejection). This no-op catch only suppresses
    // that global crash signal; callers' own then/catch still run normally.
    p.catch(() => {});
    return p;
  }

  _expire(entry) {
    // _write stamps `slots` — the authoritative "commands reached the wire"
    // marker (the close handler relies on the same evidence)
    const written = !!entry.slots;
    const i = this.pending.indexOf(entry);
    if (i >= 0) this.pending.splice(i, 1);
    // the queue may just have emptied: re-evaluate the armed reconnect
    // timer's ref (P2-5) — a timer nothing waits on anymore must not keep
    // pinning the loop until the backoff cap fires
    this._updateRefs();
    if (written) {
      // mark its slots answered so late replies are discarded WITHOUT
      // shifting them out of the FIFO (that would de-phase every reply that
      // arrives after the expired ones)
      for (const s of entry.slots) s.settled = true;
      // commands were on the wire and NOTHING came back inside the deadline:
      // strong evidence of a dead or black-holed link (a healthy Redis answers
      // in milliseconds). Two consecutive suspicions destroy the socket so
      // the close path rejects everything in flight and reconnect starts —
      // otherwise a half-dead TCP link stays 'connected' forever and every
      // future exec pays the full timeout before degrading
      this.deadSuspects++;
      if (this.deadSuspects >= 2 && this.socket && this.state === 'connected') this.socket.destroy();
    }
    entry.reject(rerr('ER_TIMEOUT', 'redis exec timeout'));
  }

  _write(entry) {
    entry.slots = [];
    let failed = null, remaining = entry.commands.length, settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(entry.timer);
      const i = this.pending.indexOf(entry);
      if (i >= 0) this.pending.splice(i, 1);
      this._updateRefs(); // queue-clear path: keep the reconnect timer's ref honest
      if (failed) entry.reject(failed);
      else entry.resolve(entry.commands.map((_, idx) => entry.slots[idx].value));
    };
    for (let idx = 0; idx < entry.commands.length; idx++) {
      const slot = { value: undefined, settled: false };
      entry.slots.push(slot);
      this.socket.write(encodeCommand(entry.commands[idx]));
      // slot resolution happens in _onReply; stash a settle fn on the slot
      slot.settle = (reply) => {
        if (slot.settled) return;
        slot.settled = true;
        if (reply.type === 'err') { if (!failed) failed = rerr('ER_RESP', 'redis: ' + reply.value); }
        else slot.value = reply.value;
        remaining--;
        if (remaining === 0) done();
      };
      this.slots.push(slot);
    }
  }

  _onReply(reply) {
    // ANY reply proves the link passes bytes — clear the dead-link suspicion
    // streak (a server that answers at all is not the black-holed socket
    // _expire guards against)
    if (this.deadSuspects) this.deadSuspects = 0;
    // replies map 1:1 onto the oldest unwritten slot — even across a batch
    // whose earlier command errored (its later replies still arrive)
    const slot = this.slots.shift();
    if (!slot || !slot.settle) return; // slot expired/timed out: discard reply
    slot.settle(reply);
  }

  _connect() {
    if (this.state === 'closed' || this.state === 'connecting' || this.state === 'connected') return;
    this.state = 'connecting';
    const s = this.cfg.secure
      ? tls.connect({ host: this.cfg.host, port: this.cfg.port, rejectUnauthorized: true })
      : net.connect({ host: this.cfg.host, port: this.cfg.port });
    this.socket = s;
    s.setNoDelay(true);
    // TCP-level liveness: a silently-dropped path (NAT/LB idle reaping with no
    // FIN/RST) never surfaces as a socket error on its own — writes keep
    // "succeeding" into the OS buffer. Kernel keepalive probes turn that into
    // a close event → reconnect, complementing the app-level suspicion in
    // _expire (which catches links that accept writes but swallow replies)
    s.setKeepAlive(true, Math.max(this.keepAliveMs, 30000));
    const connectTimer = setTimeout(() => { s.destroy(); }, this.connectTimeoutMs);
    connectTimer.unref();
    // ONE handshake per link (P2-8): TLSSocket emits 'connect' (TCP layer)
    // BEFORE 'secureConnect' (TLS handshake done) — verified with a
    // standalone probe against a live TLS listener — so listening to both
    // used to run _handshake() twice per connect and write AUTH/SELECT 2-3x,
    // only surviving on RESP's FIFO slot order. Secure links wait for
    // 'secureConnect'; plaintext links for 'connect'.
    const onUp = () => { clearTimeout(connectTimer); this._handshake(); };
    if (this.cfg.secure) s.once('secureConnect', onUp);
    else s.once('connect', onUp);
    s.on('error', () => { /* close handler owns the state transition */ });
    s.on('close', () => {
      clearTimeout(connectTimer);
      this.socket = null;
      this.parser = null;
      this.slots = [];
      this.deadSuspects = 0; // a fresh wire starts with a clean bill of health
      if (this.state === 'closed') return;
      // batches already on the dead wire may or may not have applied; re-running
      // them after reconnect would double-execute INCR — reject so callers fall
      // back for that one hit (queued-but-unwritten batches re-send on the new
      // link, which is safe: they never reached the server)
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const entry = this.pending[i];
        if (entry.slots) { // _write stamps slots — the "was written" marker
          this.pending.splice(i, 1);
          clearTimeout(entry.timer);
          entry.reject(rerr('ER_LOST', 'redis connection lost'));
        }
      }
      this.state = 'idle';
      this._scheduleReconnect();
    });
    s.on('data', chunk => {
      if (!this.parser) return; // data after close
      let replies;
      try { replies = this.parser.feed(chunk); }
      catch (e) { s.destroy(); return; } // garbage framing: drop the connection
      for (const r of replies) this._onReply(r);
    });
  }

  // AUTH/SELECT ride the same slot queue so ordering with user commands holds
  _handshake() {
    this.parser = createReplyParser();
    const pre = [];
    if (this.cfg.password) pre.push(this.cfg.username && this.cfg.username !== 'default'
      ? ['AUTH', this.cfg.username, this.cfg.password]
      : ['AUTH', this.cfg.password]);
    if (this.cfg.db > 0) pre.push(['SELECT', String(this.cfg.db)]);
    const handshakeEntry = {
      commands: pre.length ? pre : [['PING']],
      resolve: () => {
        this.state = 'connected';
        this.backoff = this.reconnectBaseMs; // healthy connect resets the backoff
        this._startKeepAlive();
        // flush everything that queued while offline, in order — shift() drains:
        // _write only removes an entry from `pending` when it settles (async),
        // so re-writing pending[0] in a loop would never terminate
        while (this.pending.length && this.state === 'connected') this._write(this.pending.shift());
      },
      reject: (err) => {
        // a failed handshake must not retry silently forever (P2-7 + P3): the
        // close→backoff loop below reconnects with the SAME config until the
        // cap, and pre-fix the only symptom was /api/health's state(). Log
        // once per backoff period (lastHsLogAt dedupe) so a capped 10s retry
        // loop can't flood the console with one line per attempt — and say
        // WHICH class failed: credentials never self-heal (operator must fix
        // REDIS_URL); everything else (SELECT out of range, handshake timeout,
        // protocol garbage) may clear on its own, so the retry is the remedy.
        // Pre-P3 only WRONGPASS-class failures logged; a bad db index or a
        // server that hangs the handshake looped with zero output.
        const msg = String((err && err.message) || '').replace(/^redis:\s*/, '');
        const credential = /(WRONGPASS|NOAUTH|invalid password|auth)/i.test(msg);
        const now = this._now();
        if (now - this.lastHsLogAt >= this.backoff) {
          this.lastHsLogAt = now;
          console.error('[redis]', credential
            ? 'handshake failed (credential — fix REDIS_URL user/password): ' + msg
            : 'handshake failed (will keep retrying): ' + msg);
        }
        if (this.socket) this.socket.destroy(); /* close → backoff retry */
      },
      timer: null, slots: null,
    };
    // reuse the _write slot machinery with a synthetic pending entry
    this.pending.unshift(handshakeEntry);
    this._write(handshakeEntry);
    // handshake gets its own deadline so a silent server can't wedge _write's
    // per-command settle bookkeeping forever
    handshakeEntry.timer = setTimeout(() => this._expire(handshakeEntry), this.execTimeoutMs);
    handshakeEntry.timer.unref();
  }

  /* Ref discipline for the reconnect timer (P2-5): it must hold the event
     loop ONLY while queued batches are waiting on the retry — every other
     timer on a downed link (exec deadlines) is unref'd, so an unref'd
     reconnect timer let an awaited exec during an outage exit the process
     with code 0 mid-retry (see _scheduleReconnect). Queue membership changes
     asynchronously AFTER the timer is armed (exec deadlines fire, batches
     settle, the link dies), so the ref state is re-evaluated through here on
     every enqueue and queue-clear path rather than decided once at
     scheduling time: pre-fix, an entry that queued during an outage ref'd
     the timer at exec() and its later TIMEOUT left the ref latched — an
     otherwise-idle client then pinned the loop for the backoff cap (10s)
     plus a doomed connect attempt, violating the "idle client never pins
     the loop" invariant. */
  _updateRefs() {
    if (!this.reconnectTimer) return;
    if (this.pending.length > 0) this.reconnectTimer.ref();
    else this.reconnectTimer.unref();
  }

  _scheduleReconnect() {
    if (this.state === 'closed' || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect();
    }, this.backoff);
    // ref discipline (see _updateRefs): while batches are queued this timer
    // must KEEP the loop alive — every other timer on a downed link (exec
    // deadlines) is unref'd, so an awaited exec during an outage used to let
    // the process exit with code 0 mid-retry, silently truncating everything
    // after it (observed in the outage section of test/redis.test.js: the
    // run "passed" while half the suite never executed). An idle client
    // (nothing pending) stays unref'd and never pins the loop.
    this._updateRefs();
    this.backoff = Math.min(this.backoff * 2, 10000); // capped exponential
  }

  // managed providers drop idle TCP; a periodic PING doubles as a liveness
  // probe that flips `connected` back off the moment the link dies
  _startKeepAlive() {
    if (!this.keepAliveMs) return;
    this._stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.state !== 'connected') return;
      this.exec([['PING']]).catch(() => {}); // errors surface via state/degrade
    }, this.keepAliveMs);
    this.keepAliveTimer.unref();
  }
  _stopKeepAlive() {
    if (this.keepAliveTimer) { clearInterval(this.keepAliveTimer); this.keepAliveTimer = null; }
  }

  close() {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this._stopKeepAlive();
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    const err = rerr('ER_CLOSED', 'redis client closed');
    for (const entry of this.pending.splice(0)) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(err);
    }
    if (this.socket) this.socket.destroy();
  }
}

module.exports = { RedisClient, parseUrl, encodeCommand, createReplyParser };
