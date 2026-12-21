'use strict';
/* Three-dialect schema parity gate (audit 09-config-deploy P2-2).
   schema.sql (Supabase), schema.local.sql (local PostgreSQL) and
   schema.sqlite.sql (node:sqlite) describe the SAME patterns table in three
   hand-maintained SQL dialects — this suite is the automatic drift check that
   used not to exist (P2-1 in the audit was exactly such a drift: the five
   size/shape caps existed only in the Supabase insert policy).

   What is asserted, and how each mechanism maps across dialects
   (capability-appropriate equivalents, not literal copies):

     invariant            | Supabase (schema.sql)    | local PG (schema.local.sql)    | SQLite (schema.sqlite.sql)
     -------------------- | ------------------------ | ------------------------------ | ------------------------------------------
     column set           | CREATE TABLE             | identical CREATE TABLE         | identical CREATE TABLE (TEXT/INTEGER typing)
     (created_at,id) idx  | CREATE INDEX ... DESC    | same CREATE INDEX              | same CREATE INDEX
     grid/tier/mode/      | table CHECK              | identical table CHECK          | identical table CHECK
     max_colors/nonempty  |                          |                                |
     name <= 80           | RLS insert policy        | CHECK patterns_name_size       | CHECK patterns_name_size
     thumb <= 100000      | RLS insert policy        | CHECK patterns_thumb_size      | CHECK patterns_thumb_size
     data exact length    | policy ceil() forms      | CHECK, same PG ceil() forms    | CHECK, integer-ceil ((n+2)/3) forms
     palette caps         | policy jsonb dual check  | CHECK, identical jsonb dual    | CHECK length(palette) <= 65536
     (1024 entries /      |                          | check                          | (TEXT column; the entry count stays
      65536 bytes)        |                          |                                | an application-layer concern)
     brand shape          | policy PG regex          | CHECK, verbatim same regex     | CHECK NOT GLOB '*[^a-z0-9:+]*'
                          | (= BRAND_RE, server.js)  |                                | plus 1..94 length (GLOB cannot
                          |                          |                                | express the mix: segment structure)

   The three data-length formulas are each verified against the REAL
   validPatternData from lib/pattern-data.js (the module server.js uses) at
   every grid shape — the same anti-hand-copy approach as migrate.test.js. */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { validPatternData } = require('../lib/pattern-data');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const FILES = {
  supabase: read('schema.sql'),
  local: read('schema.local.sql'),
  sqlite: read('schema.sqlite.sql'),
};
const each = fn => { for (const [name, sql] of Object.entries(FILES)) fn(name, sql); };

// ---- 1. identical patterns column set (and order) in all three dialects ----
const EXPECTED_COLS = ['id', 'name', 'grid_w', 'grid_h', 'mode', 'brand', 'tier', 'nospec',
  'max_colors', 'data', 'palette', 'thumb', 'del_token', 'created_at'];
// KNOWN = the type vocabulary this gate understands. The old column regex
// enumerated these types INLINE, so a column added to one dialect under any
// other type (varchar/json/real/…) simply didn't match and was silently
// dropped from the compared set — deepStrictEqual still passed, which is the
// exact single-dialect-drift this suite exists to catch. Now every
// column-definition line (lowercase name start, exactly two-space indent —
// comments/constraints/DEFAULT continuations have different shapes) must
// carry a KNOWN type: unknown ⇒ loud failure, never silent skip.
const KNOWN_TYPES = new Set(['text', 'integer', 'int', 'uuid', 'boolean', 'timestamptz', 'jsonb']);
each((name, sql) => {
  const body = (sql.match(/CREATE TABLE IF NOT EXISTS patterns \(([\s\S]*?)\n\);/) || [])[1];
  assert.ok(body, `${name}: patterns CREATE TABLE block found`);
  const cols = [];
  for (const m of body.matchAll(/^  ([a-z_][a-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
    const type = m[2].toLowerCase();
    assert.ok(KNOWN_TYPES.has(type),
      `${name}: column "${m[1]}" has type "${m[2]}" — outside this gate's KNOWN_TYPES. ` +
      `If intentional, add the type AND the column to EXPECTED_COLS in all three dialects; ` +
      `unknown column types must fail here, not silently vanish from the parity set`);
    cols.push(m[1]);
  }
  assert.deepStrictEqual(cols, EXPECTED_COLS, `${name}: patterns column set/order identical`);
});

// ---- 2. the (created_at DESC, id DESC) cursor-pagination composite index ----
each((name, sql) => {
  assert.ok(/CREATE INDEX IF NOT EXISTS patterns_created_at_id_idx ON patterns \(created_at DESC, id DESC\);/.test(sql),
    `${name}: composite (created_at DESC, id DESC) index present`);
});

// ---- 3. the shared table CHECKs are byte-identical in all three dialects ----
const SHARED_CHECKS = [
  ['grid', /CONSTRAINT patterns_grid CHECK \(grid_w >= 1 AND grid_w <= 256 AND grid_h >= 1 AND grid_h <= 256\)/],
  ['tier', /CONSTRAINT patterns_tier CHECK \(tier >= 1 AND tier <= 1024\)/],
  ['max_colors', /CONSTRAINT patterns_max_colors CHECK \(max_colors >= 0 AND max_colors <= 1024\)/],
  ['mode', /CONSTRAINT patterns_mode CHECK \(mode IN \('perfect','medium','basic'\)\)/],
  ['data_nonempty', /CONSTRAINT patterns_data_nonempty CHECK \(length\(data\) > 0\)/],
];
each((name, sql) => {
  for (const [what, re] of SHARED_CHECKS) {
    assert.ok(re.test(sql), `${name}: ${what} CHECK identical across dialects`);
  }
});

// ---- 3b. created_at anti-forgery is TWO-SIDED in the Supabase insert policy ----
// the policy's own comment names the threat ("permanently pinning rows to
// the gallery top" — a FUTURE-timestamp forge); the check used to carry
// only the past bound, so created_at=2999 sailed through exactly that
// attack. Pin BOTH bounds here so neither side can silently vanish again.
{
  assert.ok(/AND created_at >= now\(\) - interval '1 minute'[\s\S]{0,80}AND created_at <= now\(\) \+ interval '1 minute'/.test(FILES.supabase),
    'supabase: created_at pinned to now ± 1 minute (past AND future bounds)');
}

// ---- 3c. anon holds least privilege on patterns: SELECT + INSERT only ----
// Supabase's default privileges grant anon a blanket ALL; the old REVOKE
// DELETE left UPDATE/TRUNCATE standing, and TRUNCATE is NOT constrained by
// RLS — only PostgREST not exposing the route protected it. Pin the exact
// end state so neither the revoke nor the narrow re-grant can silently
// regress to a broader form.
{
  assert.ok(/REVOKE ALL PRIVILEGES ON public\.patterns FROM anon, authenticated;/.test(FILES.supabase),
    'supabase: blanket ALL revoked from anon and authenticated');
  const anonGrants = FILES.supabase.match(/^GRANT.*TO anon;$/gm) || [];
  assert.deepStrictEqual(anonGrants, ['GRANT SELECT, INSERT ON public.patterns TO anon;'],
    'supabase: the ONLY anon grant is SELECT+INSERT on patterns (no UPDATE/TRUNCATE)');
}

// ---- 3d. local DO block re-adds EVERY CREATE TABLE constraint, verbatim ----
// the DO block is the upgrade path for databases created before a CHECK
// existed; it used to re-add only 6 of the 10 while its header claimed
// "every" — ALTER-upgraded DBs silently diverged from fresh ones. Extract
// each `CONSTRAINT <name> CHECK (<expr>)` with a paren/string-aware walk
// (the brand regex carries literal parens inside SQL strings) and require a
// name-identical, whitespace-normalized-identical twin in the DO block.
{
  const constraintExprs = sql => {
    const out = new Map();
    const re = /CONSTRAINT (patterns_[a-z0-9_]+) CHECK \(/g;
    let m;
    while ((m = re.exec(sql)) !== null) {
      let depth = 1, i = m.index + m[0].length;
      while (i < sql.length && depth > 0) {
        const c = sql[i];
        if (c === "'") { i++; while (i < sql.length && sql[i] !== "'") i++; } // skip string literal
        else if (c === '(') depth++;
        else if (c === ')') depth--;
        i++;
      }
      out.set(m[1], sql.slice(m.index + m[0].length, i - 1).replace(/\s+/g, ' ').trim());
    }
    return out;
  };
  const ctBody = (FILES.local.match(/CREATE TABLE IF NOT EXISTS patterns \(([\s\S]*?)\n\);/) || [])[1];
  const doBody = (FILES.local.match(/DO \$\$([\s\S]*?)\$\$;/) || [])[1];
  assert.ok(ctBody && doBody, 'local: CREATE TABLE and DO block both found');
  const ct = constraintExprs(ctBody), db = constraintExprs(doBody);
  assert.strictEqual(db.size, ct.size,
    `local: DO block re-adds every CHECK (${ct.size} in CREATE TABLE, ${db.size} in DO)`);
  for (const [name, expr] of ct) {
    assert.ok(db.has(name), `local: DO block re-adds ${name}`);
    assert.strictEqual(db.get(name), expr,
      `local: DO block ${name} expression identical to CREATE TABLE (no drift)`);
  }
}

// ---- 4. the five size/shape caps, per-dialect mechanism (see map above) ----
// name: the Supabase policy coalesces (policy rows may predate NOT NULL);
// the two CHECK dialects see a NOT NULL column, so plain length() suffices.
const NAME_CAP = {
  supabase: /length\(coalesce\(name, ''\)\) <= 80/,
  local: /CONSTRAINT patterns_name_size CHECK \(length\(name\) <= 80\)/,
  sqlite: /CONSTRAINT patterns_name_size CHECK \(length\(name\) <= 80\)/,
};
// thumb is nullable everywhere -> every dialect uses the coalesce form.
const THUMB_CAP = {
  supabase: /coalesce\(length\(thumb\), 0\) <= 100000/,
  local: /CONSTRAINT patterns_thumb_size CHECK \(coalesce\(length\(thumb\), 0\) <= 100000\)/,
  sqlite: /CONSTRAINT patterns_thumb_size CHECK \(coalesce\(length\(thumb\), 0\) <= 100000\)/,
};
// palette: jsonb dual check in the two PostgreSQL dialects; serialized-size
// only in SQLite (JSON TEXT column — entry count enforced by the API layer).
const PALETTE_CAP = {
  supabase: /jsonb_array_length\(palette\) <= 1024[\s\S]{0,100}length\(palette::text\) <= 65536/,
  local: /CONSTRAINT patterns_palette_shape CHECK \(palette IS NULL OR \(jsonb_typeof\(palette\) = 'array'[\s\S]{0,100}jsonb_array_length\(palette\) <= 1024[\s\S]{0,100}length\(palette::text\) <= 65536\)\)/,
  sqlite: /CONSTRAINT patterns_palette_size CHECK \(palette IS NULL OR length\(palette\) <= 65536\)/,
};
for (const [cap, perDialect] of [['name', NAME_CAP], ['thumb', THUMB_CAP], ['palette', PALETTE_CAP]]) {
  for (const [name, re] of Object.entries(perDialect)) {
    assert.ok(re.test(FILES[name]), `${name}: ${cap} cap present (${name} mechanism)`);
  }
}

// brand: the local CHECK must carry the Supabase policy's regex VERBATIM, and
// that regex must be BRAND_RE from server.js (JS non-capturing groups aside) —
// one law, three enforcement points. SQLite gets the charset+length twin.
{
  const BRAND_LAW = String.raw`^[a-z0-9]{1,16}(:[a-z0-9]{1,12}(\+[a-z0-9]{1,12}){0,5})?$`;
  assert.ok(FILES.supabase.includes("~ '" + BRAND_LAW + "'"), 'supabase: brand law regex in insert policy');
  assert.ok(FILES.local.includes("~ '" + BRAND_LAW + "'"), 'local: identical brand law regex as CHECK');
  const jsRe = (read('server.js').match(/BRAND_RE = \/(.+?)\/;/) || [])[1];
  assert.ok(jsRe, 'server.js: BRAND_RE found');
  assert.strictEqual(jsRe.replace(/\(\?:/g, '('), BRAND_LAW,
    'schema brand regex is verbatim BRAND_RE from server.js');

  // 16 + 1 + 12 + 5 * (1 + 12) = 94 is the law's own maximum length. SQLite
  // GLOB's '*' is a plain wildcard (NOT class repetition), so the charset law
  // must use the negated-class idiom: no character outside [a-z0-9:+]
  // anywhere; GLOB cannot express the mix: segment structure — hence the
  // explicit ceiling on top.
  assert.ok(FILES.sqlite.includes("brand NOT GLOB '*[^a-z0-9:+]*'"),
    "sqlite: brand charset via negated GLOB (only chars BRAND_RE admits)");
  assert.ok(/length\(brand\) BETWEEN 1 AND 94/.test(FILES.sqlite),
    'sqlite: brand length 1..94 = BRAND_RE charset + its own maximum length');
}

// data: the exact validPatternData() length law in three spellings — PG
// ceil() (Supabase policy AND local CHECK, same dialect) and SQLite
// integer-division ((n + 2) / 3 == ceil(n / 3) for positive n).
const PG_FORM = /length\(data\) = (\d+) \* ceil\(grid_w \* grid_h::numeric \/ (\d+)\)[\s\S]{0,80}length\(data\) = (\d+) \+ (\d+) \* ceil\(grid_w \* grid_h::numeric \* (\d+) \/ (\d+)\)/;
const SQLITE_FORM = /length\(data\) = (\d+) \* \(\(grid_w \* grid_h \+ (\d+)\) \/ (\d+)\)[\s\S]{0,80}length\(data\) = (\d+) \+ (\d+) \* \(\(grid_w \* grid_h \* (\d+) \+ (\d+)\) \/ (\d+)\)/;
{
  const pgS = FILES.supabase.match(PG_FORM);
  const pgL = FILES.local.match(PG_FORM);
  const sq = FILES.sqlite.match(SQLITE_FORM);
  assert.ok(pgS, 'supabase: both data length laws present (insert policy)');
  assert.ok(pgL, 'local: both data length laws present (CHECK)');
  assert.ok(sq, 'sqlite: both data length laws present (CHECK, integer-ceil form)');

  const pgLens = m => ({
    v1: cells => Number(m[1]) * Math.ceil(cells / Number(m[2])),
    v2: cells => Number(m[3]) + Number(m[4]) * Math.ceil(cells * Number(m[5]) / Number(m[6])),
  });
  // SQLite '/' on integers truncates toward zero; operands are always positive
  const sqLens = m => ({
    v1: cells => Number(m[1]) * Math.floor((cells + Number(m[2])) / Number(m[3])),
    v2: cells => Number(m[4]) + Number(m[5]) * Math.floor((cells * Number(m[6]) + Number(m[7])) / Number(m[8])),
  });
  const supa = pgLens(pgS), loc = pgLens(pgL), lite = sqLens(sq);

  const shapes = [[1, 1], [1, 2], [1, 3], [2, 2], [3, 7], [52, 52], [96, 96], [100, 161], [255, 255], [256, 256]];
  for (const [w, h] of shapes) {
    const cells = w * h;
    for (const [dialect, lens] of [['supabase', supa], ['local', loc], ['sqlite', lite]]) {
      const l1 = lens.v1(cells), l2 = lens.v2(cells);
      assert.ok(validPatternData('A'.repeat(l1), cells), `${dialect}: v1 length accepted by validPatternData for ${w}x${h}`);
      assert.ok(validPatternData('v2:' + 'A'.repeat(l2 - 3), cells), `${dialect}: v2 length accepted by validPatternData for ${w}x${h}`);
      assert.ok(!validPatternData('A'.repeat(l1 + 1), cells) && !validPatternData('A'.repeat(l1 - 1), cells),
        `${dialect}: v1 length exact, ±1 rejected (${w}x${h})`);
      assert.ok(!validPatternData('v2:' + 'A'.repeat(l2 - 2), cells) && !validPatternData('v2:' + 'A'.repeat(l2 - 4), cells),
        `${dialect}: v2 length exact, ±1 rejected (${w}x${h})`);
    }
    // the three dialects must derive the SAME lengths (cross-dialect equality,
    // not just each matching the JS law independently)
    assert.strictEqual(supa.v1(cells), loc.v1(cells), `v1 lengths equal supabase/local (${w}x${h})`);
    assert.strictEqual(supa.v1(cells), lite.v1(cells), `v1 lengths equal supabase/sqlite (${w}x${h})`);
    assert.strictEqual(supa.v2(cells), lite.v2(cells), `v2 lengths equal supabase/sqlite (${w}x${h})`);
  }
  // the documented ~175KB bound: max legit v2 payload (256x256) is 174767
  assert.strictEqual(supa.v2(256 * 256), 174767, 'v2 max bound is the law-accepted 256x256 length');
}

console.log('   three-dialect parity: columns + cursor index + shared CHECKs + name/thumb/palette caps');
console.log('   anon least-privilege grants + local DO block re-adds every CHECK verbatim');
console.log('   brand law verbatim across server.js/supabase/local; data length law verified vs validPatternData at 10 grid shapes x 3 dialects');
