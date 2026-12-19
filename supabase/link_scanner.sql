-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query).
-- Safe to run before or after deploying: the code reads and writes these
-- columns defensively and simply skips them if they don't exist yet.
--
-- Supports the scanner-resistant confirmation flow (functions/api/confirm.js):
--   scanner_hit_at — last time the hidden trap link in a confirmation email was
--                    opened (only automated link scanners do that). Set by
--                    functions/api/link-check.js.
--   confirmed_via  — how the member confirmed: 'auto' (the page confirmed itself
--                    after one click on the email link) or 'click' (they pressed
--                    the fallback button). NULL for members confirmed before this.

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS scanner_hit_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmed_via  TEXT;
