/* Beadify · shared query-builder base class (lib/sqlite.js + lib/localpg.js)
   Both dialects used to carry the same ~90-line chain surface as two
   parallel copies — every semantic fix (PGRST116 shape, hostile-value
   parameterization) had to be applied twice and could drift. The shared
   parts live here exactly once:
   - the chain surface server.js uses: from().select/insert/delete +
     eq/order/limit/or + single/maybeSingle
   - SQL assembly (_buildSql/_where/_colList) and the {data,error} exec
     contract (supabase-js never throws for database failures — dbSafe and
     classifyDbError rely on that)
   A dialect subclasses this and implements exactly three hooks:
   - _param(v): convert a JS value for binding, push it, return the placeholder
   - _runSql(sql, params): execute and return the RAW rows
   - _mapRow(row): normalize one row to the PostgREST wire shape
   Everything here is backend-agnostic and pure apart from those hooks:
   every identifier reaching SQL passes the pgrest.js gate; values are
   ALWAYS bound parameters, never interpolated — a malformed name is a
   programming error and must fail loudly, not become an injection vector. */
'use strict';

const { ident, parseOr } = require('./pgrest');

// thenable query builder mirroring the supabase-js chain style. Awaiting it
// (dbSafe does) runs the statement; every method returns the same object.
class QueryBuilder {
  constructor(client, table) {
    this._client = client;
    this._table = ident(table);
    this._kind = 'select';       // 'select' | 'insert' | 'delete'
    this._cols = null;           // SELECT list / RETURNING list
    this._params = [];
    this._filters = [];          // SQL fragments, AND-ed
    this._orders = [];
    this._limit = null;
    this._single = null;         // 'single' | 'maybe'
    this._insert = null;
    this._p = null;              // memoized exec promise (see then())
  }
  select(cols) {
    // on insert AND delete chains, select() names the RETURNING columns
    // (PostgREST representation=.select) — it only starts/rewrites a SELECT
    // list on a plain select chain. It used to flip a delete()'s kind back
    // to 'select', silently converting `delete().select()` into a filtered
    // SELECT of the very rows the caller meant to remove.
    if (this._kind !== 'select') { this._cols = cols; return this; }
    this._cols = cols;
    return this;
  }
  insert(row) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new Error('insert() expects a single row object');
    }
    this._kind = 'insert';
    this._insert = row;
    return this;
  }
  delete() { this._kind = 'delete'; return this; }
  eq(col, val) { this._filters.push(ident(col) + ' = ' + this._param(val)); return this; }
  order(col, opts) { this._orders.push(ident(col) + ' ' + ((opts && opts.ascending) ? 'ASC' : 'DESC')); return this; }
  // LIMIT is interpolated into the SQL text (not bound) in this builder
  // surface, so anything but a non-negative integer must fail LOUDLY at
  // chain time: Number() coercion used to turn a string like '5x' into
  // ` LIMIT NaN`, a syntax error that only resurfaced later as a generic
  // {error} at exec. Number's output is always numeric/NaN, so the old
  // path could not inject — this is about failing at the actual bug site.
  limit(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error('limit must be a non-negative integer, got ' + n);
    }
    this._limit = n;
    return this;
  }
  or(expr) { this._filters.push(parseOr(expr, v => this._param(v))); return this; }
  single() { this._single = 'single'; return this; }
  maybeSingle() { this._single = 'maybe'; return this; }
  // thenable: the FIRST await/then triggers exec exactly once and memoizes
  // the promise — a second await used to re-run the statement (insert()
  // double-writes, delete() double-drops). exec() itself stays public and
  // deliberately re-runnable for callers that ask again by name.
  then(onOk, onErr) {
    if (!this._p) this._p = this.exec();
    return this._p.then(onOk, onErr);
  }

  async exec() {
    // supabase-js never throws for database failures — it answers {error} —
    // and dbSafe/classifyDbError rely on that; keep the contract identical
    try {
      await this._client.ensureSchema(); // idempotent; cached per process
      const raw = await this._runSql(this._buildSql(), this._params);
      const rows = raw.map(r => this._mapRow(r));
      if (this._single === 'single' && rows.length !== 1) {
        // PostgREST 406/PGRST116 semantics: object requested, != 1 rows returned
        return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null } };
      }
      if (this._single) return { data: rows[0] || null, error: null };
      return { data: rows, error: null };
    } catch (e) {
      return { data: null, error: e };
    }
  }
  _buildSql() {
    if (this._kind === 'insert') {
      const keys = Object.keys(this._insert);
      if (!keys.length) throw new Error('insert() with an empty row');
      const cols = keys.map(ident).join(', ');
      const vals = keys.map(k => this._param(this._insert[k])).join(', ');
      return 'INSERT INTO ' + this._table + ' (' + cols + ') VALUES (' + vals + ') RETURNING ' + this._colList();
    }
    if (this._kind === 'delete') {
      // RETURNING id is the long-standing default (tests pin it); select()
      // on a delete chain narrows the RETURNING list instead of flipping the
      // statement into a SELECT
      return 'DELETE FROM ' + this._table + this._where() + ' RETURNING ' + (this._cols ? this._colList() : 'id');
    }
    return 'SELECT ' + this._colList() + ' FROM ' + this._table + this._where()
      + (this._orders.length ? ' ORDER BY ' + this._orders.join(', ') : '')
      + (this._limit != null ? ' LIMIT ' + this._limit : '');
  }
  _where() { return this._filters.length ? ' WHERE ' + this._filters.join(' AND ') : ''; }
  _colList() {
    if (!this._cols) return '*';
    return this._cols.split(',').map(c => c.trim()).filter(Boolean)
      .map(c => (c === '*' ? c : ident(c))).join(', ');
  }
  // ---- dialect hooks (see the file header) ----
  _param(_v) { throw new Error('QueryBuilder subclass must implement _param()'); }
  _runSql(_sql, _params) { throw new Error('QueryBuilder subclass must implement _runSql()'); }
  _mapRow(_row) { throw new Error('QueryBuilder subclass must implement _mapRow()'); }
}

module.exports = { QueryBuilder };
