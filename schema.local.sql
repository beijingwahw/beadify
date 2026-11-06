-- Beadify · patterns table for local PostgreSQL (DATABASE_URL mode)
-- Same table shape and constraints as schema.sql, minus the Supabase-specific
-- RLS/anon-role hardening: in local mode a single app role owns this table,
-- and DELETE protection is the application-level del_token gate in server.js.
-- Applied automatically (idempotent) by lib/localpg.js on the first query —
-- requires PostgreSQL >= 13 (gen_random_uuid() is core there).
CREATE TABLE IF NOT EXISTS patterns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL DEFAULT '未命名图纸',
  grid_w      int  NOT NULL,
  grid_h      int  NOT NULL,
  mode        text NOT NULL DEFAULT 'perfect',
  brand       text    NOT NULL DEFAULT 'mard',
  tier        int     NOT NULL DEFAULT 96,
  nospec      boolean NOT NULL DEFAULT true,
  max_colors  int     NOT NULL DEFAULT 0,
  data        text NOT NULL,            -- compact base64 (1 byte per cell; 255 = transparent)
  palette     jsonb,                     -- [{idx,name,code,hex,count}, ...] counts
  thumb       text,                      -- small PNG data URL preview
  del_token   text,                      -- owner credential for DELETE (never listed)
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- data-integrity backstop for writes that bypass the API layer
  CONSTRAINT patterns_grid CHECK (grid_w >= 1 AND grid_w <= 256 AND grid_h >= 1 AND grid_h <= 256),
  CONSTRAINT patterns_tier CHECK (tier >= 1 AND tier <= 1024),
  CONSTRAINT patterns_max_colors CHECK (max_colors >= 0 AND max_colors <= 1024),
  CONSTRAINT patterns_mode CHECK (mode IN ('perfect','medium','basic')),
  CONSTRAINT patterns_data_nonempty CHECK (length(data) > 0),
  -- size/shape caps: the same five laws the Supabase insert policy enforces
  -- (schema.sql "patterns public insert"), expressed here as plain CHECK
  -- constraints — this mode has no RLS, so the table-level backstop is all a
  -- bypassing write (ops script, stray process) sees. parity with the other
  -- two dialects is asserted by test/schema-parity.test.js. NOTE: CREATE
  -- TABLE IF NOT EXISTS never re-runs on an existing table, but the DO-block
  -- backfill below re-adds every constraint by name for ALTER-upgraded
  -- databases (NOT VALID — new writes enforced, legacy rows left alone)
  CONSTRAINT patterns_name_size CHECK (length(name) <= 80),
  -- brand law = BRAND_RE in server.js / schema.sql (single slug or the
  -- 'mix:brand+a+b' palette form); same regex, same dialect — zero translation
  CONSTRAINT patterns_brand_shape CHECK (brand ~ '^[a-z0-9]{1,16}(:[a-z0-9]{1,12}(\+[a-z0-9]{1,12}){0,5})?$'),
  CONSTRAINT patterns_thumb_size CHECK (coalesce(length(thumb), 0) <= 100000),
  -- data must be EXACTLY a valid encoding for the declared grid — the same
  -- law as validPatternData() in server.js (v1 = 4*ceil(cells/3) chars,
  -- v2 = 'v2:' + 4*ceil(2*cells/3) chars). Bounds the column (~175KB at
  -- 256x256 v2) AND rejects garbage shapes in one check; the ALPHABET arm
  -- rejects fixed-length non-base64 garbage the length equalities alone
  -- used to accept (same P2 fix as schema.sql's insert policy)
  CONSTRAINT patterns_data_encoding CHECK (
    data ~ '^(v2:)?[A-Za-z0-9+/]+={0,2}$'
    AND (length(data) = 4 * ceil(grid_w * grid_h::numeric / 3)
         OR length(data) = 3 + 4 * ceil(grid_w * grid_h::numeric * 2 / 3))
  ),
  -- palette is echoed verbatim by GET /:id: array shape + entry count +
  -- serialized size, identical to the Supabase policy
  CONSTRAINT patterns_palette_shape CHECK (palette IS NULL OR (jsonb_typeof(palette) = 'array'
    AND jsonb_array_length(palette) <= 1024
    AND length(palette::text) <= 65536))
);
-- composite index for the (created_at DESC, id DESC) cursor pagination used by
-- the list endpoint — single-timestamp rows need the id tiebreaker
CREATE INDEX IF NOT EXISTS patterns_created_at_id_idx ON patterns (created_at DESC, id DESC);
-- the old single-column index is redundant with the composite one
DROP INDEX IF EXISTS patterns_created_at_idx;

-- Idempotent upgrade path for tables created before the palette columns existed
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS brand      text    NOT NULL DEFAULT 'mard';
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS tier       int     NOT NULL DEFAULT 96;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS nospec     boolean NOT NULL DEFAULT true;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS max_colors int     NOT NULL DEFAULT 0;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS del_token  text;

-- Backfill the integrity CHECKs for tables created before they existed
-- (CREATE TABLE IF NOT EXISTS never re-runs on an existing table). NOT VALID
-- on purpose: validating would scan-and-fail on legacy garbage rows and
-- abort the whole auto-apply; NOT VALID still enforces every NEW write,
-- which is the backstop's job. Mirrors the DO block in schema.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_grid') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_grid CHECK (grid_w >= 1 AND grid_w <= 256 AND grid_h >= 1 AND grid_h <= 256) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_tier') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_tier CHECK (tier >= 1 AND tier <= 1024) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_max_colors') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_max_colors CHECK (max_colors >= 0 AND max_colors <= 1024) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_mode') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_mode CHECK (mode IN ('perfect','medium','basic')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_data_nonempty') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_data_nonempty CHECK (length(data) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_name_size') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_name_size CHECK (length(name) <= 80) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_brand_shape') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_brand_shape CHECK (brand ~ '^[a-z0-9]{1,16}(:[a-z0-9]{1,12}(\+[a-z0-9]{1,12}){0,5})?$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_thumb_size') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_thumb_size CHECK (coalesce(length(thumb), 0) <= 100000) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_data_encoding') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_data_encoding CHECK (
      data ~ '^(v2:)?[A-Za-z0-9+/]+={0,2}$'
      AND (length(data) = 4 * ceil(grid_w * grid_h::numeric / 3)
           OR length(data) = 3 + 4 * ceil(grid_w * grid_h::numeric * 2 / 3))
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patterns_palette_shape') THEN
    ALTER TABLE patterns ADD CONSTRAINT patterns_palette_shape CHECK (
      palette IS NULL OR (jsonb_typeof(palette) = 'array'
      AND jsonb_array_length(palette) <= 1024
      AND length(palette::text) <= 65536)
    ) NOT VALID;
  END IF;
END
$$;
