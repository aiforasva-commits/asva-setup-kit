-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Counts how unconfirmed sign-ups end, per day and broad email provider, so we
-- can see how many people never confirm and whether that differs by provider
-- (for example, whether Outlook addresses are going missing because of spam
-- filters). Counts only: one row per day, provider and outcome, holding a
-- number. Nothing about the person is stored; the email address is reduced to a
-- provider bucket in lib/signup-outcomes.js before it gets here.
--
--   outcome 'confirmed' — a sign-up confirmed its email (functions/api/confirm.js)
--   outcome 'expired'   — an unconfirmed sign-up was deleted after its reminder
--                         (functions/api/unconfirmed-cleanup.js)
--
-- Idempotent: safe to run again.

CREATE TABLE IF NOT EXISTS signup_outcomes (
  day      DATE    NOT NULL,
  provider TEXT    NOT NULL,   -- gmail | microsoft | apple | yahoo | proton | uk_isp | other
  outcome  TEXT    NOT NULL CHECK (outcome IN ('confirmed', 'expired')),
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, outcome)
);

-- Server-side only (the service role); no public access.
ALTER TABLE signup_outcomes ENABLE ROW LEVEL SECURITY;

-- Add p_count to today's row for that provider and outcome (made if new).
CREATE OR REPLACE FUNCTION bump_signup_outcome(p_provider TEXT, p_outcome TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO signup_outcomes (day, provider, outcome, count)
  VALUES ((now() AT TIME ZONE 'Europe/London')::date, p_provider, p_outcome, p_count)
  ON CONFLICT (day, provider, outcome)
  DO UPDATE SET count = signup_outcomes.count + EXCLUDED.count;
$$;

-- Only the service role may call it (the site's Functions); not the public.
REVOKE ALL ON FUNCTION bump_signup_outcome(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;

-- Attrition by provider over the last 60 days. Read-only; run it whenever you
-- want the picture. Expired counts lag confirmations by about a week (2 days to
-- the reminder, then 5 more to deletion), so the newest sign-ups are not settled yet.
--
-- SELECT provider,
--        COALESCE(SUM(count) FILTER (WHERE outcome = 'confirmed'), 0) AS confirmed,
--        COALESCE(SUM(count) FILTER (WHERE outcome = 'expired'), 0)   AS expired,
--        ROUND(100.0 * SUM(count) FILTER (WHERE outcome = 'expired')
--              / NULLIF(SUM(count), 0), 1)                            AS pct_expired
-- FROM signup_outcomes
-- WHERE day >= CURRENT_DATE - 60
-- GROUP BY provider
-- ORDER BY pct_expired DESC NULLS LAST;
