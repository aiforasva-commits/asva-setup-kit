-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Counts how the share options are used (functions/api/share-click.js), so we
-- can see which ways of sharing people actually choose: the card image or a
-- link, which platforms, on phones or computers. Counts only: one row per day
-- per combination, holding a number. Nothing about who pressed what.
--
-- Shown on the Golden Path page's "Sharing" tab (functions/api/admin/share-clicks.js).
-- Idempotent: safe to run again.

CREATE TABLE IF NOT EXISTS share_clicks (
  day     DATE    NOT NULL,
  action  TEXT    NOT NULL,   -- e.g. native, download, copyimg, link-open, whatsapp, x, copylink, qr
  card    TEXT    NOT NULL,   -- pledge | national | mp
  device  TEXT    NOT NULL,   -- phone | desktop
  page    TEXT    NOT NULL,   -- share | confirmed | scorecard
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, action, card, device, page)
);

-- Server-side only (the service role); no public access.
ALTER TABLE share_clicks ENABLE ROW LEVEL SECURITY;

-- One press: add one to today's row for that combination (made if new).
CREATE OR REPLACE FUNCTION bump_share_click(p_action TEXT, p_card TEXT, p_device TEXT, p_page TEXT)
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO share_clicks (day, action, card, device, page, count)
  VALUES ((now() AT TIME ZONE 'Europe/London')::date, p_action, p_card, p_device, p_page, 1)
  ON CONFLICT (day, action, card, device, page)
  DO UPDATE SET count = share_clicks.count + 1;
$$;

REVOKE ALL ON FUNCTION bump_share_click(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
