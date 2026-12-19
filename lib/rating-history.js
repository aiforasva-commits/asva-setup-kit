// lib/rating-history.js
// Rebuilds the grade every seat had at the end of each month, so the map can be
// shown changing over time (Golden Path → Ratings History tab, via /api/ratings/history).
//
// We never kept snapshots, so this is a RECONSTRUCTION from the dated records
// that do survive. Per seat, each record below is an "event" (when, grade):
//
//   1. The Candidates Google Sheet: the original hand-entered grades. The
//      Supabase overlay never writes back to the sheet, so its grades are still
//      the pre-database ones. Dated by the sheet's "Last Updated" column; a blank
//      date falls back to the earliest sheet date.
//   2. mp_recommendations rows with status 'confirmed': confirmed_grade at
//      reviewed_at. This covers drafts confirmed on the review page and the
//      one-time bulk publish (its reviewed_at is the publish time).
//   3. member_submissions rows with status 'confirmed': confirmed_grade at
//      reviewed_at.
//   4. mp_rating_history rows, if that table exists (see
//      supabase/mp_rating_history.sql): every grade change from the day it was
//      installed, exactly.
//   5. The live mp_ratings row: its grade at updated_at. This catches hand edits
//      (updated_by 'manual', 'signatory-fix', …) that left no other record. Only
//      the LATEST hand edit is recoverable this way. Earlier ones were
//      overwritten.
//
// The snapshot for a month is each seat's latest event at or before the end of
// that month. Rejected drafts are never used: they were never on the map.

export const CANDIDATES_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vQtB8nRucg3b1UmBPL0dDveJIch6jsBWTNSHkaxt7RooNzibEMh7AeINTNrMP-u1tdySdiz-eKFk1Ra/pub?gid=0&single=true&output=csv';

const GRADES = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'DNR', '?']);
const ALIAS  = {
  'NO RESPONSE': 'DNR', 'NO_RESPONSE': 'DNR', 'DID NOT RESPOND': 'DNR',
  'NOT SCORED': '?', 'NOT_SCORED': '?', 'TBC': '?',
};

export function normGrade(g) {
  const raw = String(g ?? '').trim().toUpperCase();
  const g2  = ALIAS[raw] ?? raw;
  return GRADES.has(g2) ? g2 : null;
}

// Minimal CSV parser: quoted fields may contain commas, quotes ("") or newlines.
export function parseCSV(raw) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i], nx = raw[i + 1];
    if (q) {
      if (ch === '"' && nx === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && nx === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

// The sheet's "Last Updated" column holds "22 May 2026", "12 July 2026" and the
// occasional US-style "07/28/2026" (month first). Returns an ISO string or null.
export function parseSheetDate(s) {
  const t = String(s ?? '').trim();
  let m = t.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mon < 0) return null;
    return new Date(Date.UTC(+m[3], mon, +m[1], 12)).toISOString();
  }
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const mo = +m[1], d = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return new Date(Date.UTC(+m[3], mo - 1, d, 12)).toISOString();
  }
  return null;
}

// Sheet rows → events for the CURRENT MP of each seat (the map shows current
// MPs). Ungraded rows and the "Example Constituency" demo rows are skipped.
export function sheetEvents(csvText) {
  const rows = parseCSV(csvText);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col  = name => head.indexOf(name);
  const iCons = col('constituency'), iGrade = col('grade'), iDate = col('last updated'), iCur = col('current mp');
  if (iCons < 0 || iGrade < 0) return [];

  const graded = [];
  for (const r of rows.slice(1)) {
    const constituency = String(r[iCons] ?? '').trim();
    if (!constituency || /^example constituency$/i.test(constituency)) continue;
    if (iCur >= 0 && String(r[iCur] ?? '').trim().toUpperCase() !== 'C') continue;
    const grade = normGrade(r[iGrade]);
    if (!grade || grade === '?') continue;
    graded.push({ constituency, grade, at: iDate >= 0 ? parseSheetDate(r[iDate]) : null });
  }
  const dated    = graded.map(e => e.at).filter(Boolean).sort();
  const earliest = dated[0] || null;
  return graded
    .map(e => ({ ...e, at: e.at || earliest, source: 'sheet' }))
    .filter(e => e.at);
}

// Turns the raw records into one ordered event list per seat.
export function collectEvents({ sheet = [], recommendations = [], submissions = [], history = [], live = [] }) {
  const bySeat = new Map();
  const add = (constituency, grade, at, source) => {
    const c = String(constituency ?? '').trim();
    const g = normGrade(grade);
    if (!c || !g || !at || Number.isNaN(Date.parse(at))) return;
    if (!bySeat.has(c)) bySeat.set(c, []);
    bySeat.get(c).push({ at: new Date(at).toISOString(), grade: g, source });
  };

  for (const e of sheet)           add(e.constituency, e.grade, e.at, 'sheet');
  for (const r of recommendations) add(r.constituency, r.confirmed_grade || r.recommended_grade, r.reviewed_at, 'review');
  for (const r of submissions)     add(r.constituency, r.confirmed_grade || r.proposed_grade, r.reviewed_at, 'member');
  for (const r of history)         add(r.constituency, r.grade, r.changed_at, 'history');

  for (const list of bySeat.values()) list.sort((a, b) => a.at.localeCompare(b.at));

  // The live row only adds an event if its grade isn't already what the record
  // says at its updated_at, i.e. it was changed by a path that left no trace.
  for (const r of live) {
    const c = String(r.constituency ?? '').trim();
    const g = normGrade(r.grade);
    if (!c || !g || !r.updated_at) continue;
    const list = bySeat.get(c) || [];
    const at   = new Date(r.updated_at).toISOString();
    let prior = null;
    for (const e of list) if (e.at <= at) prior = e;
    if (!prior || prior.grade !== g) {
      list.push({ at, grade: g, source: 'live' });
      list.sort((a, b) => a.at.localeCompare(b.at));
      bySeat.set(c, list);
    }
  }
  return bySeat;
}

// End-of-month snapshots from the month of the first event to the month of
// `now`. The current month is a snapshot as of `now` and is flagged partial.
export function monthlySnapshots(bySeat, now = new Date()) {
  let first = null;
  for (const list of bySeat.values()) if (list.length && (!first || list[0].at < first)) first = list[0].at;
  if (!first) return [];

  const out = [];
  const start = new Date(first);
  let y = start.getUTCFullYear(), m = start.getUTCMonth();
  const nowIso = now.toISOString();
  for (;;) {
    const monthEnd = new Date(Date.UTC(y, m + 1, 1) - 1).toISOString();
    const partial  = monthEnd >= nowIso;
    const asOf     = partial ? nowIso : monthEnd;
    const grades   = {};
    const changed  = [];
    for (const [seat, list] of bySeat) {
      let g = null;
      for (const e of list) { if (e.at <= asOf) g = e.grade; else break; }
      if (g && g !== '?') grades[seat] = g;
    }
    const prev = out[out.length - 1];
    if (prev) {
      for (const seat of new Set([...Object.keys(prev.grades), ...Object.keys(grades)])) {
        if (prev.grades[seat] !== grades[seat]) changed.push(seat);
      }
    }
    out.push({ month: `${y}-${String(m + 1).padStart(2, '0')}`, asOf, partial, grades, changed: changed.sort() });
    if (partial) break;
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}
