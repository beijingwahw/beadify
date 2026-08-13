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
-- list/GET responses.
--
-- RECOMMENDED RLS (the anon key lives server-side only; enable this so that
-- even a leaked key cannot read or alter data):
--   alter table patterns enable row level security;
--   create policy "patterns public read"   on patterns for select using (true);
--   create policy "patterns public insert" on patterns for insert with check (true);
--   create policy "patterns public delete" on patterns for delete using (true);
-- DELETE is additionally gated by the application-level del_token check above.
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
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patterns_created_at_idx ON patterns (created_at DESC);

-- Idempotent upgrade path for tables created before the palette columns existed
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS brand      text    NOT NULL DEFAULT 'mard';
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS tier       int     NOT NULL DEFAULT 96;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS nospec     boolean NOT NULL DEFAULT true;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS max_colors int     NOT NULL DEFAULT 0;
ALTER TABLE patterns ADD COLUMN IF NOT EXISTS del_token  text;
