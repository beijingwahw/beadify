-- Beadify · patterns table (idempotent migration)
-- Run via the page database control API (migrate) AFTER upgrading the plan
-- and provisioning the database. Do NOT run DDL from the app runtime.
--
-- brand/tier/nospec/max_colors capture the creator's palette context and are
-- REQUIRED to decode the cell indices correctly when a shared pattern loads
-- (indices are positions in the creator's brand+tier palette).
--
-- del_token is the owner credential: the server returns it once at save time
-- and DELETE requires it (header x-delete-token). It is never exposed by
-- list/GET responses, and the column stores only 'sha256:<hex>' (server.js
-- hashes at insert; DELETE hashes the provided token before comparing), so
-- reading the table does not reveal a usable credential. Rows written before
-- this scheme held the plaintext token — the one-time backfill UPDATE at the
-- bottom of this file rewrites every such row to the hashed form, so the
-- invariant holds for the WHOLE table, not just post-migration writes (until
-- it runs, server.js still compares those legacy values directly as a
-- transitional fallback).
--
-- RLS is enabled here (idempotently): the anon key lives server-side only, and
-- anon holds ONLY select+insert privileges (least-privilege grant at the
-- bottom — no update/delete/truncate at all). The API deletes through the
-- service-role key (SUPABASE_SERVICE_KEY, server-side only, bypasses RLS)
-- after the application-level del_token check. A leaked anon key can therefore
-- read and insert, but never modify or drop rows: the public read policy below
-- does expose the del_token column, but its hashed contents are not a
-- credential the DELETE endpoint accepts.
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
  del_token   text,                      -- 'sha256:<hex>' of the owner credential (never listed; see header)
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- data-integrity backstop for writes that bypass the API layer
  CONSTRAINT patterns_grid CHECK (grid_w >= 1 AND grid_w <= 256 AND grid_h >= 1 AND grid_h <= 256),
  CONSTRAINT patterns_tier CHECK (tier >= 1 AND tier <= 1024),
  CONSTRAINT patterns_max_colors CHECK (max_colors >= 0 AND max_colors <= 1024),
  CONSTRAINT patterns_mode CHECK (mode IN ('perfect','medium','basic')),
  CONSTRAINT patterns_data_nonempty CHECK (length(data) > 0)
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

-- Backfill the five data-integrity CHECKs for tables created BEFORE they
-- existed (CREATE TABLE IF NOT EXISTS never re-runs on an existing table, so
-- an ALTER-upgraded install sat without any of them). Added NOT VALID on
-- purpose: validating would scan-and-fail on whatever legacy garbage rows a
-- bypassing write already planted, aborting the whole migration; NOT VALID
-- still enforces for every NEW write, which is the backstop's entire job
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
END
$$;

-- RLS: idempotent so re-running the migration is safe. Select is open (reading
-- shared patterns is the product). Insert stays open but backstops the same
-- shape rules the API enforces, so a leaked anon key can't write garbage rows.
-- DELETE: the old "USING (true)" policy is dropped and the privilege revoked —
-- deletion now runs exclusively through the service-role client after the
-- application's del_token comparison in server.js.
ALTER TABLE patterns ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'patterns' AND policyname = 'patterns public read') THEN
    CREATE POLICY "patterns public read" ON patterns FOR SELECT USING (true);
  END IF;
END
$$;
DROP POLICY IF EXISTS "patterns public insert" ON patterns;
CREATE POLICY "patterns public insert" ON patterns FOR INSERT WITH CHECK (
  length(coalesce(name, '')) <= 80
  AND coalesce(brand, 'mard') ~ '^[a-z0-9]{1,16}(:[a-z0-9]{1,12}(\+[a-z0-9]{1,12}){0,5})?$'
  AND coalesce(length(thumb), 0) <= 100000
  -- data must be EXACTLY a valid encoding for the declared grid — the same
  -- law as validPatternData() in server.js (v1 = 4*ceil(cells/3) chars,
  -- v2 = 'v2:' + 4*ceil(2*cells/3) chars). Bounds the column (~175KB at
  -- 256x256 v2) AND rejects garbage shapes in one check; the grid CHECK
  -- constraints above already cap cells at 65536. The ALPHABET regex matters
  -- as much as the lengths: length-only checks accepted any fixed-length
  -- garbage ('####...' x N), which validPatternData would never emit — the
  -- "same law" claim was only half true until this line
  AND data ~ '^(v2:)?[A-Za-z0-9+/]+={0,2}$'
  AND (length(data) = 4 * ceil(grid_w * grid_h::numeric / 3)
       OR length(data) = 3 + 4 * ceil(grid_w * grid_h::numeric * 2 / 3))
  -- palette is echoed verbatim by GET /:id and rides every gallery-era load:
  -- same entry-count + serialized-size caps as the API path
  AND (palette IS NULL OR (jsonb_typeof(palette) = 'array'
       AND jsonb_array_length(palette) <= 1024
       AND length(palette::text) <= 65536))
  -- created_at pinned to ~now: without this, a leaked anon key could forge
  -- arbitrary timestamps — permanently pinning rows to the gallery top and
  -- skewing the (created_at DESC, id DESC) pagination cursor for every
  -- honest row behind them. One minute of clock-skew tolerance on EACH
  -- side: the future bound is the load-bearing one (a forged 2999 timestamp
  -- used to pass the past-only check and pin the row to the top forever)
  AND created_at >= now() - interval '1 minute'
  AND created_at <= now() + interval '1 minute'
);
DROP POLICY IF EXISTS "patterns public delete" ON patterns;
-- Least privilege: Supabase's default privileges hand anon/authenticated a
-- blanket ALL on public tables, so the old REVOKE DELETE alone left UPDATE/
-- TRUNCATE/REFERENCES/TRIGGER granted — and TRUNCATE is NOT constrained by
-- RLS (FOR ALL policies bind DML, not TRUNCATE); only PostgREST not exposing
-- the route kept it unreachable. Narrow both roles to exactly what the product
-- needs: anon may only create+read. Deletes run through the service-role
-- client after the app-level del_token check (service_role grants are
-- deliberately untouched — it must keep full access).
REVOKE ALL PRIVILEGES ON public.patterns FROM anon, authenticated;
GRANT SELECT, INSERT ON public.patterns TO anon;
GRANT SELECT, INSERT ON public.patterns TO authenticated;

-- One-time backfill for pre-hashing rows: rewrite every plaintext del_token
-- to 'sha256:<hex>' so the public-read policy above hands out no usable
-- credential on ANY row (the header invariant then holds table-wide, not
-- just for rows saved after the hashing deploy). pgcrypto ships enabled on
-- Supabase projects; digest(text,'sha256') hashes the same UTF-8 bytes
-- server.js's crypto.createHash('sha256') does (tokens are crypto.randomUUID
-- — pure ASCII, so the text and bytea forms agree). The WHERE guard makes
-- re-running this migration a no-op, and the UPDATE itself is RLS-exempt
-- when run through the SQL editor / service role like the rest of this file.
UPDATE patterns
SET del_token = 'sha256:' || encode(digest(del_token, 'sha256'), 'hex')
WHERE del_token IS NOT NULL AND del_token NOT LIKE 'sha256:%';
