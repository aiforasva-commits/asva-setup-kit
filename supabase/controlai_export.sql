-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query)
-- BEFORE enabling the ControlAI Drive export (setting GOOGLE_SERVICE_ACCOUNT_JSON
-- and GOOGLE_DRIVE_CONTROLAI_FOLDER_ID in Cloudflare).
--
-- Adds the per-member "already written to the ControlAI Drive folder" stamp used
-- by the weekly ControlAI export (functions/api/partners/export-controlai.js).
-- Tracked independently of partner_exported_at (supabase/partner_export.sql,
-- which now covers only PauseAI's monthly email export) because the two
-- partners asked for different cadences and different delivery mechanisms:
-- ControlAI wants a shared Drive folder updated weekly; PauseAI is happy with a
-- monthly email. A single shared "exported" stamp can't serve both schedules.

ALTER TABLE members
  ADD COLUMN IF NOT EXISTS controlai_exported_at TIMESTAMPTZ;

-- Partial index over exactly the hot set the export query scans: opted-in,
-- confirmed members not yet exported to ControlAI. Keeps the weekly lookup
-- cheap as the members table grows.
CREATE INDEX IF NOT EXISTS members_controlai_pending_idx
  ON members (signed_at)
  WHERE controlai_exported_at IS NULL
    AND confirmed
    AND contact_pref = 'urgent_and_updates';
