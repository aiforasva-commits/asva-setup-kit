-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query),
-- AFTER supabase/signup_outcomes.sql.
--
-- Counts unconfirmed sign-ups that were deleted, per day and constituency, so we
-- can see where sign-ups are not being confirmed and use that to decide which
-- constituencies to prioritise. Counts only: one row per day and constituency,
-- holding a number. Nothing about the person is kept.
--
-- Also adds bump_expired_counts(), which records one cleanup run's deletions by
-- provider and by constituency in a single call. Batched so the cleanup job
-- stays within its subrequest limit however many rows a run deletes.
--
-- Confirmed sign-ups per constituency are not counted here. They are already in
-- members (confirmed = true, confirmed_at, constituency); see the query at the bottom.
--
-- Idempotent: safe to run again.

CREATE TABLE IF NOT EXISTS constituency_expired (
  day          DATE    NOT NULL,
  constituency TEXT    NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, constituency)
);

-- Server-side only (the service role); no public access.
ALTER TABLE constituency_expired ENABLE ROW LEVEL SECURITY;

-- p_providers and p_constituencies are JSON objects of name -> count, e.g.
-- {"gmail": 3, "other": 1}. Adds each count to today's row (made if new).
CREATE OR REPLACE FUNCTION bump_expired_counts(p_providers JSONB, p_constituencies JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_day DATE := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  INSERT INTO signup_outcomes (day, provider, outcome, count)
  SELECT v_day, key, 'expired', value::int FROM jsonb_each_text(p_providers)
  ON CONFLICT (day, provider, outcome)
  DO UPDATE SET count = signup_outcomes.count + EXCLUDED.count;

  INSERT INTO constituency_expired (day, constituency, count)
  SELECT v_day, key, value::int FROM jsonb_each_text(p_constituencies)
  ON CONFLICT (day, constituency)
  DO UPDATE SET count = constituency_expired.count + EXCLUDED.count;
END;
$$;

-- Only the service role may call it (the site's Functions); not the public.
REVOKE ALL ON FUNCTION bump_expired_counts(JSONB, JSONB) FROM PUBLIC, anon, authenticated;

-- Not confirmed, per constituency, over the last 90 days. Read the numbers as a
-- trend: most constituencies will have only a handful of sign-ups a month, so a
-- single expired sign-up moves the percentage a lot. Look at expired counts
-- alongside the rate.
--
-- WITH conf AS (
--   SELECT constituency, COUNT(*) AS confirmed
--   FROM members
--   WHERE confirmed AND confirmed_at >= now() - INTERVAL '90 days' AND constituency IS NOT NULL
--   GROUP BY constituency
-- ), ex AS (
--   SELECT constituency, SUM(count) AS expired
--   FROM constituency_expired
--   WHERE day >= CURRENT_DATE - 90
--   GROUP BY constituency
-- )
-- SELECT COALESCE(conf.constituency, ex.constituency) AS constituency,
--        COALESCE(confirmed, 0) AS confirmed,
--        COALESCE(expired, 0)   AS expired,
--        ROUND(100.0 * COALESCE(expired, 0)
--              / NULLIF(COALESCE(confirmed, 0) + COALESCE(expired, 0), 0), 1) AS pct_expired
-- FROM conf
-- FULL JOIN ex ON conf.constituency = ex.constituency
-- ORDER BY pct_expired DESC NULLS LAST, expired DESC;
