-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query)
-- BEFORE the first run of the unconfirmed-cleanup job
-- (.github/workflows/unconfirmed-cleanup.yml → /api/unconfirmed-cleanup).
--
-- Records when the one reminder email went to an unconfirmed sign-up. The job
-- reminds a sign-up two days after its confirmation email, and deletes it if
-- it is still unconfirmed five days after the reminder. A reminder stamped
-- before the latest confirm_sent_at belongs to an earlier window (the person
-- signed again since), so the clock restarts without pledge.js touching this.

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS confirm_reminder_sent_at TIMESTAMPTZ;
