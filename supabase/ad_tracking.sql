-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query).
-- Safe to run before or after deploying: the code reads and writes these
-- columns defensively and simply skips them if they don't exist yet.
--
-- Lets the email-confirmation page ask people who came from one of our Facebook
-- adverts whether we may tell Meta their pledge came from the advert
-- (meta-pixel.js). They usually confirm in a different browser from the one
-- they pledged in, so the server keeps, ONLY while the sign-up is unconfirmed:
--   ad_source   — 'fb' if the pledge came from a Facebook advert (/fb link).
--   ad_click_id — Meta's click ID (fbclid) from the advert link, if present.
-- functions/api/confirm.js hands them to the confirmation page once and clears
-- both columns in the same update that confirms the member. Unconfirmed
-- sign-ups are deleted entirely by the existing cleanup. Nothing is sent to
-- Meta unless the person says yes on the confirmation page.

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS ad_source   TEXT,
  ADD COLUMN IF NOT EXISTS ad_click_id TEXT;
