-- Run this ONCE in the Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Keeps an exact log of every live grade change from now on, so the
-- month-by-month map (Golden Path → Ratings History tab, /api/ratings/history) no longer has
-- to reconstruct history from drafts and timestamps. Before this table existed,
-- mp_ratings was overwritten in place and only the latest hand edit per seat can
-- be recovered; from the day this runs, every change is recorded.
--
-- A trigger on mp_ratings does the logging, so no endpoint needs to change: any
-- insert, or any update that changes the grade (review confirm, manual edit,
-- member submission, signatory fix, a hand edit in the Supabase dashboard),
-- appends one row. Edits that leave the grade alone (bullets, sources) are not
-- logged, as the map only shows grades.
--
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS mp_rating_history (
  id           BIGSERIAL   PRIMARY KEY,
  constituency TEXT        NOT NULL,
  mp_name      TEXT,
  grade        TEXT        NOT NULL,
  prev_grade   TEXT,                       -- NULL on a seat's first live rating
  updated_by   TEXT,
  changed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mp_rating_history_changed_idx ON mp_rating_history (changed_at);
CREATE INDEX IF NOT EXISTS mp_rating_history_seat_idx    ON mp_rating_history (constituency);

-- Service-role only (read by /api/ratings/history behind the admin session).
ALTER TABLE mp_rating_history ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION log_mp_rating_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.grade IS DISTINCT FROM OLD.grade THEN
    INSERT INTO mp_rating_history (constituency, mp_name, grade, prev_grade, updated_by, changed_at)
    VALUES (
      NEW.constituency, NEW.mp_name, NEW.grade,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.grade END,
      NEW.updated_by, NOW()
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS mp_ratings_log_change ON mp_ratings;
CREATE TRIGGER mp_ratings_log_change
  AFTER INSERT OR UPDATE ON mp_ratings
  FOR EACH ROW EXECUTE FUNCTION log_mp_rating_change();
