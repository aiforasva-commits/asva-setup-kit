-- Run in the Supabase SQL editor (Dashboard → SQL Editor → New query). Adds the
-- columns behind the golden-path split of live ratings into "Live Claude
-- Ratings" and "Live Human Reviewed". Safe to re-run.
--
-- What it does:
--   1. Adds a `human_reviewed_at` flag to mp_ratings. NULL = a live "Claude
--      rating" that a person has not checked yet; a timestamp = a person has
--      Saved/Confirmed it (it then shows under "Live Human Reviewed"). Both
--      states stay live on the public map either way.
--   2. Adds `rationale`, `party`, `model` to mp_ratings so the extra context a
--      draft carried in the Pending review tab (its one-line rationale — including
--      any leading ⚑ "borderline" marker — the MP's party, and which model drafted
--      it) survives once the rating is live, and is shown on the Live Claude card.
--
-- Schema only, and safe to re-run: the ALTERs and the index use IF NOT EXISTS.
--
-- This file used to end with a one-time data step that published every
-- PENDING recommendation to the live map as an unreviewed Claude rating and
-- marked those drafts confirmed. It ran once, in September 2026, when this
-- file was first applied (commit 32aadc0). It was taken out because running
-- this file again would have published whatever drafts were pending at the
-- time, without review. Don't add data changes back to a schema file.


-- 1 + 2 · new columns ---------------------------------------------------------
ALTER TABLE mp_ratings ADD COLUMN IF NOT EXISTS human_reviewed_at TIMESTAMPTZ;
ALTER TABLE mp_ratings ADD COLUMN IF NOT EXISTS rationale         TEXT;
ALTER TABLE mp_ratings ADD COLUMN IF NOT EXISTS party             TEXT;
ALTER TABLE mp_ratings ADD COLUMN IF NOT EXISTS model             TEXT;

CREATE INDEX IF NOT EXISTS mp_ratings_human_reviewed_idx
  ON mp_ratings (human_reviewed_at);
