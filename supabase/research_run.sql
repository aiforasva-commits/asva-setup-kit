-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query),
-- BEFORE deploying the research-run changes (the review page, the recommendations
-- export and ingest all read or write the new signatory_conflict column).
--
-- What it adds:
--   1. research_checks — when the research skill last looked at each seat. Set by
--      POST /api/research/checked (a reviewed card with nothing new) and by ingest
--      (a seat it drafted). The refresh queue puts the least-recently-checked seats
--      first, so an unattended run moves through all ~650 seats instead of getting
--      the same first 100 back every time. Kept apart from mp_ratings so a check
--      never touches a live rating row.
--   2. research_heartbeats — one row per heartbeat a research run posts (start,
--      after each batch, stop), so a firing that stalls or exits early still
--      leaves a record. See /api/research/heartbeat.
--   3. signatory_snapshots — rosters rebuilt at runtime by
--      POST /api/signatories/rebuild (and the weekly Action). Ingest uses the
--      newest row when it is newer than the committed lib/signatory-snapshot.js,
--      so a roster change reaches drafts without waiting for a deploy.
--   4. mp_recommendations.signatory_conflict — set by ingest when a draft's own
--      ControlAI/PauseAI line disagrees with the stored roster. Ingest keeps the
--      draft's wording and flags it for the reviewer instead of overwriting it.
--
-- Idempotent: everything uses IF NOT EXISTS.

-- 1 · per-seat last-checked stamp --------------------------------------------
CREATE TABLE IF NOT EXISTS research_checks (
  constituency    TEXT        PRIMARY KEY,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE research_checks ENABLE ROW LEVEL SECURITY;

-- 2 · run heartbeats -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_heartbeats (
  id          BIGSERIAL   PRIMARY KEY,
  state       TEXT        NOT NULL CHECK (state IN ('running', 'stopped')),
  note        TEXT,
  session_url TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_heartbeats_created_idx
  ON research_heartbeats (created_at DESC);
ALTER TABLE research_heartbeats ENABLE ROW LEVEL SECURITY;

-- 3 · runtime signatory snapshots ---------------------------------------------
CREATE TABLE IF NOT EXISTS signatory_snapshots (
  id           BIGSERIAL   PRIMARY KEY,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  snapshot     JSONB       NOT NULL,   -- same shape as SIGNATORY_SNAPSHOT
  unresolved   JSONB       NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS signatory_snapshots_generated_idx
  ON signatory_snapshots (generated_at DESC);
ALTER TABLE signatory_snapshots ENABLE ROW LEVEL SECURITY;

-- 4 · conflict flag on drafts -------------------------------------------------
-- Array of { campaign, draft_says, snapshot_says, snapshot_date }; NULL when the
-- draft agrees with the roster (the usual case).
ALTER TABLE mp_recommendations ADD COLUMN IF NOT EXISTS signatory_conflict JSONB;

-- Only the Cloudflare Functions (service-role key, bypasses RLS) touch these
-- tables; RLS with no policies keeps anon/public out entirely.
