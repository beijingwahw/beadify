-- Beadify · patterns table for SQLite (SQLITE_PATH mode, lib/sqlite.js)
-- Same row shape as schema.sql / schema.local.sql, translated to SQLite's
-- dynamic typing: uuid/timestamp/jsonb/boolean all live in TEXT/INTEGER
-- columns and are normalized back to the PostgREST shapes on read by
-- lib/sqlite.js (palette parses to JSON, nospec maps to true/false).
-- Applied automatically (idempotent) on the first query — requires the
-- RETURNING clause (SQLite >= 3.35, bundled with every node:sqlite build).
CREATE TABLE IF NOT EXISTS patterns (
  id          text PRIMARY KEY DEFAULT (
    -- RFC 4122 v4: random blob hex spliced with the version/variant nibbles
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2)))
    || '-4' || substr(lower(hex(randomblob(2))), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1)
             || substr(lower(hex(randomblob(2))), 2)
    || '-' || lower(hex(randomblob(6)))
  ),
  name        text NOT NULL DEFAULT '未命名图纸',
  grid_w      integer NOT NULL,
  grid_h      integer NOT NULL,
  mode        text NOT NULL DEFAULT 'perfect',
  brand       text NOT NULL DEFAULT 'mard',
  tier        integer NOT NULL DEFAULT 96,
  nospec      integer NOT NULL DEFAULT 1,  -- boolean stored as 0/1
  max_colors  integer NOT NULL DEFAULT 0,
  data        text NOT NULL,               -- compact base64 (v2: prefix = 2 bytes/cell)
  palette     text,                        -- JSON text: [{idx,name,code,hex,count}, ...]
  thumb       text,                        -- small PNG data URL preview
  del_token   text,                        -- owner credential for DELETE (never listed)
  -- ISO-8601 UTC with fixed width, so plain string comparison (cursor
  -- pagination) matches chronological order; shape = CURSOR_RE in server.js
  created_at  text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- data-integrity backstop for writes that bypass the API layer
  CONSTRAINT patterns_grid CHECK (grid_w >= 1 AND grid_w <= 256 AND grid_h >= 1 AND grid_h <= 256),
  CONSTRAINT patterns_tier CHECK (tier >= 1 AND tier <= 1024),
  CONSTRAINT patterns_max_colors CHECK (max_colors >= 0 AND max_colors <= 1024),
  CONSTRAINT patterns_mode CHECK (mode IN ('perfect','medium','basic')),
  CONSTRAINT patterns_data_nonempty CHECK (length(data) > 0),
  -- size/shape caps: the same five laws the Supabase insert policy and
  -- schema.local.sql enforce, translated to what SQLite CHECKs can say
  -- (palette entry count stays an application-layer concern here: the column
  -- is JSON TEXT, and keeping JSON functions out of CHECK keeps the file
  -- dependency-free). parity is asserted by test/schema-parity.test.js.
  -- NOTE: binds freshly created databases only (CREATE TABLE IF NOT EXISTS
  -- never re-runs on an existing one) — old files need no rewrite
  CONSTRAINT patterns_name_size CHECK (length(name) <= 80),
  -- charset law: reject any character outside [a-z0-9:+] — exactly the set
  -- BRAND_RE in server.js permits. Note GLOB's '*' is a wildcard ("any
  -- sequence"), NOT a repetition of the previous class, so the whitelist
  -- form '[a-z0-9:+]*' would only pin the FIRST character; the negated-class
  -- form below is the correct whole-string idiom. GLOB still cannot express
  -- the 'mix:' segment structure — that stays enforced by the API layer; the
  -- length ceiling is the regex's own maximum (16 + 1 + 12 + 5*(1+12) = 94)
  CONSTRAINT patterns_brand_shape CHECK (brand NOT GLOB '*[^a-z0-9:+]*' AND length(brand) BETWEEN 1 AND 94),
  CONSTRAINT patterns_thumb_size CHECK (coalesce(length(thumb), 0) <= 100000),
  -- data must be EXACTLY a valid encoding for the declared grid — the same
  -- law as validPatternData() in server.js. SQLite integer division
  -- truncates toward zero (operands are always positive), so
  -- ceil(n/3) = (n + 2) / 3 and ceil(2n/3) = (2n + 2) / 3 — identical
  -- lengths to the PG ceil() forms; bounds data at 174767 chars (~175KB at
  -- 256x256 v2). The charset arms add the base64 alphabet law the length
  -- equalities alone missed (fixed-length garbage used to pass) — v2 rows
  -- carry a 'v2:' prefix, so the class check runs on substr(data, 4) there
  CONSTRAINT patterns_data_encoding CHECK (
    (data NOT GLOB '*[^A-Za-z0-9+/=]*'
     OR (data GLOB 'v2:*' AND substr(data, 4) NOT GLOB '*[^A-Za-z0-9+/=]*'))
    AND (length(data) = 4 * ((grid_w * grid_h + 2) / 3)
         OR length(data) = 3 + 4 * ((grid_w * grid_h * 2 + 2) / 3))
  ),
  CONSTRAINT patterns_palette_size CHECK (palette IS NULL OR length(palette) <= 65536)
);
-- composite index for the (created_at DESC, id DESC) cursor pagination used by
-- the list endpoint — single-timestamp rows need the id tiebreaker
CREATE INDEX IF NOT EXISTS patterns_created_at_id_idx ON patterns (created_at DESC, id DESC);
