/* Beadify · shared PostgREST query-language subset (lib/localpg.js + lib/sqlite.js)
   The query builders translate the supabase-js chain surface server.js uses
   into SQL. Everything here is backend-agnostic and pure: the identifier
   quoting gate and the or() expression parser produce SQL fragments with
   bound-parameter placeholders, so the same code serves both PostgreSQL and
   SQLite. Every identifier reaching SQL passes the gate; values are ALWAYS
   bound parameters, never interpolated — a malformed name is a programming
   error and must fail loudly, not become an injection vector. */
'use strict';

const IDENT_RE = /^[a-z_][a-z0-9_]*$/;
function ident(name) {
  if (!IDENT_RE.test(name)) throw new Error('invalid SQL identifier: ' + name);
  return '"' + name + '"';
}

/* PostgREST or() subset used by the cursor pagination:
   'created_at.lt.T,and(created_at.eq.T,id.lt.I)' (comma = OR, and(...) = AND).
   Timestamps and UUIDs contain no commas/parens, so paren-aware top-level
   splitting is sufficient; anything else is rejected by the comparison parser. */
const OR_OPS = { lt: '<', gt: '>', eq: '=', lte: '<=', gte: '>=', neq: '<>' };
function splitTopLevel(s) {
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      // an unmatched ')' used to ride along silently: the comparison regex
      // below happily bound `1)` as a value, producing a weird filter that
      // matched nothing instead of failing loudly. Parameters keep it
      // non-injectable; this makes it non-ignorable.
      if (depth < 0) throw new Error('unbalanced parentheses in or() filter');
    }
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map(t => t.trim()).filter(Boolean);
}
// expr -> SQL condition (values handed to `param` for binding); throws on
// malformed input so dbSafe/classifyDbError handle it like any DB failure
function parseOr(expr, param) {
  // nesting cap: term() recurses per and(...) group, and a hostile/deeply
  // nested expression stack-overflows the parser with the throw landing
  // outside callers' try blocks (the current call sites go through the ident
  // whitelist, so this is a latent gap — the cap makes it structural)
  const MAX_DEPTH = 32;
  function term(t, depth) {
    if (depth > MAX_DEPTH) throw new Error('or() expression nested deeper than ' + MAX_DEPTH);
    if (t.startsWith('and(') && t.endsWith(')')) {
      const inner = splitTopLevel(t.slice(4, -1));
      if (!inner.length) throw new Error('empty and() group in or()');
      return '(' + inner.map(x => term(x, depth + 1)).join(' AND ') + ')';
    }
    const m = /^([a-z_][a-z0-9_]*)\.(lt|gt|eq|lte|gte|neq)\.(.+)$/.exec(t);
    if (!m) throw new Error('invalid PostgREST comparison: ' + t);
    return ident(m[1]) + ' ' + OR_OPS[m[2]] + ' ' + param(m[3]);
  }
  const parts = splitTopLevel(String(expr));
  if (!parts.length) throw new Error('empty or() expression');
  return '(' + parts.map(t => term(t, 0)).join(' OR ') + ')';
}

module.exports = { ident, parseOr, OR_OPS, splitTopLevel };
