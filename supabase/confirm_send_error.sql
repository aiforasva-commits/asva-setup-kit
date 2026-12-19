-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Records why a confirmation, update or reminder email to a member couldn't be
-- sent (functions/api/pledge.js, functions/api/unconfirmed-cleanup.js). Without
-- it a failed send is only in Cloudflare's live log, which isn't kept.
--   confirm_send_error    — which site address the form was sent from, then
--                           each email sender tried and the error it gave.
--                           Cleared when a later send to the member succeeds.
--   confirm_send_error_at — when that failure happened.
-- The code works before this is run; it just can't record failures.

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS confirm_send_error    TEXT,
  ADD COLUMN IF NOT EXISTS confirm_send_error_at TIMESTAMPTZ;
