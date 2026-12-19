// functions/api/research/queue.js
// GET /api/research/queue?limit=N[&offset=N][&redraft=1[&before=<ISO date>]]
// Authorization: Bearer <AGENT_INGEST_SECRET>
//
// Returns the next batch of current MPs to research, so the research skill can
// work through the ~650 seats a batch at a time.
//
// Ordering & priority:
//   • Seats are ordered MOST-MARGINAL FIRST (smallest majority → largest;
//     unknown majorities last). Marginal seats are where a scorecard rating
//     matters most electorally, so they get researched first.
//   • Two phases. Phase "unscored" returns seats that have NO real grade yet
//     (grade '?' / blank and no live rating). Only once every unscored seat has
//     been worked through does phase "refresh" begin, re-checking already-scored
//     seats (again most-marginal first) so ratings can be kept current.
//   • Within "unscored", NEW MPs come first: seats whose MP took the seat at a
//     by-election (or whose only rating belongs to the previous MP), since
//     those seats otherwise show nothing — or showed a predecessor's grade.
//   • Within the refresh phase, the LEAST-RECENTLY-CHECKED seats come first
//     (never-checked first). A seat is stamped checked by ingest or by
//     POST /api/research/checked (a reviewed card with nothing new), so each run
//     moves on to seats it hasn't looked at instead of getting the same ones back.
//     Among seats checked equally recently, those whose live rating has NOT been
//     human-reviewed come first: a reviewed card is already right as of its
//     review, so it only needs re-checking once the Claude-only cards are done.
//   • Seats with a PENDING draft awaiting review are always skipped (in progress) —
//     except in ?redraft=1 mode, which returns ONLY those seats (unreviewed first;
//     with &before=<ISO date>, only drafts created before then, so a run never
//     redoes drafts written under the current rules),
//     so drafts written under an older version of the skill can be redone; ingest
//     replaces a seat's pending draft.
//
// Each MP carries live_grade / human_reviewed_at so the skill can start a
// reviewed seat from the reviewer's card instead of from scratch, and
// last_checked_at (null if never checked).
//
// &offset=N skips the first N seats of the current phase (for manual runs).
//
// A seat counts as already scored when data.json shows a real grade (A–F or DNR,
// from the sheet or a previously-confirmed rating) or it has a live mp_ratings
// row for the SAME person (covers ratings confirmed since the last build). A row
// left over from a seat's previous MP doesn't count. No seeding step required.
//
// The full MP list comes from the built /data.json (the same file the site
// serves), so this needs no separate copy of the constituency roster.

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';
import { sameMp } from '../../../lib/mp-match.js';

// Grades that count as "already assessed". Mirrors REAL_GRADES in
// scripts/import-ratings.js.
const SCORED_GRADES = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'DNR']);

// Most-marginal first: ascending majority, with unknown (null) majorities last.
function byMarginality(a, b) {
  const am = a.majority == null ? Infinity : a.majority;
  const bm = b.majority == null ? Infinity : b.majority;
  return am - bm;
}

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const url   = new URL(context.request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '30', 10) || 30, 1), 100);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);

  // Pull the current-MP roster from the deployed data.json.
  let hexMap;
  try {
    const res = await fetch(`${url.origin}/data.json`);
    if (!res.ok) throw new Error(`data.json ${res.status}`);
    ({ hexMap } = await res.json());
  } catch (e) {
    console.error('research queue: could not load data.json:', e.message || e);
    return json({ error: 'Could not load MP list' }, 502);
  }

  const currentMps = (hexMap || [])
    .filter(h => h && h.mpName && h.name)
    .map(h => ({
      constituency: h.name,
      mp_name:      h.mpName,
      party:        h.party || null,
      majority:     typeof h.majority === 'number' ? h.majority : null,
      sheetScored:  SCORED_GRADES.has(String(h.asvaGrade || '').trim().toUpperCase()),
      byElection:   !!h.isByElec,
    }));

  // Supabase state: pending drafts (in progress) and live ratings (scored).
  const [pendingRes, ratingsRes, checksRes] = await Promise.all([
    supabase.from('mp_recommendations').select('constituency, created_at').eq('status', 'pending'),
    supabase.from('mp_ratings').select('constituency, mp_name, grade, human_reviewed_at'),
    supabase.from('research_checks').select('constituency, last_checked_at'),
  ]);
  if (pendingRes.error || ratingsRes.error) {
    console.error('research queue state error:', (pendingRes.error || ratingsRes.error)?.message);
    return json({ error: 'Failed to read review state' }, 500);
  }
  // Fail soft: without the check stamps (e.g. table not migrated yet) the
  // queue just falls back to its review/marginality order.
  if (checksRes.error) console.error('research queue checks error:', checksRes.error.message);
  const checkedAt = new Map((checksRes.data || []).map(r => [r.constituency, r.last_checked_at]));
  const checkedTime = m => {
    const t = Date.parse(checkedAt.get(m.constituency) || '');
    return Number.isNaN(t) ? -Infinity : t;   // never checked sorts first
  };
  const pendingSet = new Set((pendingRes.data || []).map(r => r.constituency));
  const before     = Date.parse(url.searchParams.get('before') || '');
  const staleSet   = new Set((pendingRes.data || [])
    .filter(r => Number.isNaN(before) || Date.parse(r.created_at) < before)
    .map(r => r.constituency));
  // A rating only counts when it's for the seat's current MP — a row left over
  // from the previous MP (by-election) is ignored, not built on.
  const ratingRows = new Map((ratingsRes.data || []).map(r => [r.constituency, r]));
  const liveRating = m => {
    const r = ratingRows.get(m.constituency);
    return r && sameMp(r.mp_name, m.mp_name) ? r : null;
  };
  const reviewed   = m => !!liveRating(m)?.human_reviewed_at;
  // Unreviewed before human-reviewed, most-marginal first within each.
  const byReviewThenMarginality = (a, b) => (reviewed(a) - reviewed(b)) || byMarginality(a, b);
  const byLastChecked = (a, b) => {
    const ta = checkedTime(a), tb = checkedTime(b);
    return ta === tb ? 0 : (ta < tb ? -1 : 1);
  };

  const isScored  = m => m.sheetScored || !!liveRating(m);
  const isNewMp   = m => m.byElection || ratingRows.has(m.constituency);   // only asked of unscored seats

  // Pending-draft seats are always excluded; everything else splits into the two
  // phases, each ordered most-marginal first.
  const available = currentMps.filter(m => !pendingSet.has(m.constituency));
  const unscored  = available.filter(m => !isScored(m))
    .sort((a, b) => (isNewMp(b) - isNewMp(a)) || byMarginality(a, b));
  const refresh   = available.filter(m =>  isScored(m))
    .sort((a, b) => byLastChecked(a, b) || byReviewThenMarginality(a, b));
  const redraftPool = currentMps.filter(m => staleSet.has(m.constituency)).sort(byReviewThenMarginality);

  // Refresh scored seats only once no unscored seats remain.
  const redraft = /^(1|true|yes)$/i.test(url.searchParams.get('redraft') || '');
  const phase = redraft ? 'redraft' : (unscored.length ? 'unscored' : 'refresh');
  const pool  = redraft ? redraftPool : (unscored.length ? unscored : refresh);
  const batch = pool.slice(offset, offset + limit).map(m => {
    const live = liveRating(m);
    return {
      constituency: m.constituency, mp_name: m.mp_name, party: m.party, majority: m.majority,
      live_grade:        live?.grade ?? null,
      human_reviewed_at: live?.human_reviewed_at ?? null,
      last_checked_at:   checkedAt.get(m.constituency) ?? null,
    };
  });

  return json({
    total_mps:          currentMps.length,
    phase,                                 // 'unscored' (initial sweep), 'refresh' or 'redraft'
    unscored_remaining: unscored.length,
    refresh_remaining:  refresh.length,
    refresh_unreviewed: refresh.filter(m => !reviewed(m)).length,  // Claude-only cards still to refresh
    pending_review:     pendingSet.size,   // awaiting Confirm/Reject, not re-queued
    remaining:          pool.length,       // remaining in the current phase
    offset,
    returned:           batch.length,
    mps:                batch,             // in the phase's order (see top of file)
  });
}
