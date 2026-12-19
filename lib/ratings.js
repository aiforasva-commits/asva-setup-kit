// lib/ratings.js
// Validation/sanitisation shared by the recommendation ingest endpoint (writes
// drafts) and the confirm endpoint (writes the live rating). Keeps the accepted
// shape of a rating identical whichever door it comes through.

// Drafts created before this date were written under an older rubric, so the
// confirm endpoint refuses them unless the reviewer explicitly forces it (see
// confirm.js). Move it forward when the research-mps skill is recalibrated and
// the weekly run has redrafted the older pending drafts.
export const RUBRIC_CALIBRATED_AT = '2026-10-19T21:00:00Z';

export function isPreRubricDraft(createdAt) {
  return !!createdAt && Date.parse(createdAt) < Date.parse(RUBRIC_CALIBRATED_AT);
}

// The scorecard rubric — same set fetch-data.js / scorecard.html understand.
export const VALID_GRADES = ['A', 'B', 'C', '?', 'DNR', 'D', 'E', 'F'];

// Map a few common spellings onto the canonical grade, mirroring the GRADE_NORM
// in scripts/fetch-data.js. Returns null if it isn't a recognised grade.
export function normalizeGrade(g) {
  const raw = String(g ?? '').trim().toUpperCase();
  const alias = {
    'NO RESPONSE': 'DNR', 'NO_RESPONSE': 'DNR', 'DID NOT RESPOND': 'DNR',
    'NOT SCORED': '?', 'NOT_SCORED': '?', 'TBC': '?',
  };
  const g2 = alias[raw] ?? raw;
  return VALID_GRADES.includes(g2) ? g2 : null;
}

// Length caps (#59): well above any real bullet or source, but enough to stop
// a submission storing (and the site serving) arbitrarily long text. Applied
// only where new text comes in (`{ limit: true }`: member suggestions and the
// research agent's ingest), so re-saving a stored rating never cuts it.
export const MAX_BULLET_CHARS       = 1000;
export const MAX_SOURCE_TITLE_CHARS = 300;
export const MAX_SOURCE_URL_CHARS   = 2048;

// Cut by code points, so an emoji is never split in half.
function cap(s, n) {
  const chars = Array.from(s);
  return chars.length > n ? chars.slice(0, n - 1).join('').trimEnd() + '…' : s;
}

// ≤5 non-empty trimmed bullet strings (with `limit`, each at most
// MAX_BULLET_CHARS).
export function sanitizeBullets(bullets, { limit = false } = {}) {
  if (!Array.isArray(bullets)) return [];
  return bullets
    .map(b => String(b ?? '').trim())
    .map(b => (limit ? cap(b, MAX_BULLET_CHARS) : b))
    .filter(Boolean)
    .slice(0, 5);
}

// ≤4 sources of the form { title, url } with an http(s) URL. Anything without a
// valid absolute URL is dropped, so nothing on the site links to a bad target.
export const MAX_SOURCES = 4;
export function sanitizeSources(sources, { limit = false } = {}) {
  if (!Array.isArray(sources)) return [];
  const out = [];
  for (const s of sources) {
    if (!s) continue;
    const url   = String(s.url ?? '').trim();
    let title = String(s.title ?? '').trim();
    if (limit) {
      title = cap(title, MAX_SOURCE_TITLE_CHARS);
      if (url.length > MAX_SOURCE_URL_CHARS) continue;
    }
    let parsed;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    out.push({ title: title || parsed.hostname, url });
    if (out.length >= MAX_SOURCES) break;
  }
  return out;
}
