-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Counts visits and pledges that came from printed material, such as the
-- QR code on the protest cards (aisafetyvoteralliance.co.uk/card), so we can
-- see whether the cards are worth reprinting. Counts only: one row per day per
-- source and event, holding a number. Nothing about who scanned or pledged.
--
--   event 'scan'   — someone opened the source's link (functions/card.js)
--   event 'pledge' — a new pledge was signed by someone who arrived that way
--                    within the last 30 days (functions/api/pledge.js; counted
--                    when the form is sent, before email confirmation)
--
-- Shown on the Golden Path page's "Sharing" tab (functions/api/admin/source-counts.js).
-- Idempotent: safe to run again.

CREATE TABLE IF NOT EXISTS source_counts (
  day     DATE    NOT NULL,
  source  TEXT    NOT NULL,   -- e.g. card
  event   TEXT    NOT NULL,   -- scan | pledge
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source, event)
);

-- Server-side only (the service role); no public access.
ALTER TABLE source_counts ENABLE ROW LEVEL SECURITY;

-- Add one to today's row for that source and event (made if new).
CREATE OR REPLACE FUNCTION bump_source_count(p_source TEXT, p_event TEXT)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO source_counts (day, source, event, count)
  VALUES ((now() AT TIME ZONE 'Europe/London')::date, p_source, p_event, 1)
  ON CONFLICT (day, source, event)
  DO UPDATE SET count = source_counts.count + 1;
$$;

-- Only the service role may call it (the site's Functions); not the public.
REVOKE ALL ON FUNCTION bump_source_count(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
