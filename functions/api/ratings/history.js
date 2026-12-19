// functions/api/ratings/history.js
// GET /api/ratings/history   (admin session cookie required)
// Read-only. Reconstructs each seat's grade at the end of every month since the
// first dated grade, for the month-by-month map in the Golden Path Ratings History tab. See
// lib/rating-history.js for which records are used and the limits of the
// reconstruction (only the latest hand edit per seat is recoverable).
//
// Response: { generated_at, months: [{ month, asOf, partial, grades: {seat: grade}, changed: [seat] }],
//             sources: { sheet, recommendations, submissions, history, live } }
// The `sources` counts say how many records of each kind fed the result, and
// history is null when the mp_rating_history table isn't installed yet.

import { requireAdmin, makeSupabase, json } from '../../../lib/admin-auth.js';
import { CANDIDATES_CSV_URL, sheetEvents, collectEvents, monthlySnapshots } from '../../../lib/rating-history.js';

const PAGE = 1000; // Supabase's default max rows per select

async function selectAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const session = await requireAdmin(context);
  if (!session) return json({ error: 'Not authenticated' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  let sheet, recommendations, submissions, live, history = null;
  try {
    const res = await fetch(context.env.GOOGLE_SHEET_CANDIDATES_URL || CANDIDATES_CSV_URL);
    if (!res.ok) throw new Error(`sheet fetch ${res.status}`);
    sheet = sheetEvents(await res.text());

    recommendations = await selectAll(() => supabase
      .from('mp_recommendations')
      .select('constituency, recommended_grade, confirmed_grade, reviewed_at')
      .eq('status', 'confirmed')
      .order('reviewed_at', { ascending: true }));
    submissions = await selectAll(() => supabase
      .from('member_submissions')
      .select('constituency, proposed_grade, confirmed_grade, reviewed_at')
      .eq('status', 'confirmed')
      .order('reviewed_at', { ascending: true }));
    live = await selectAll(() => supabase
      .from('mp_ratings')
      .select('constituency, grade, updated_at')
      .order('constituency', { ascending: true }));
  } catch (error) {
    console.error('ratings history error:', error.message || error);
    return json({ error: 'Failed to load rating records' }, 500);
  }

  // Optional: exact change log, once supabase/mp_rating_history.sql has been run.
  try {
    history = await selectAll(() => supabase
      .from('mp_rating_history')
      .select('constituency, grade, changed_at')
      .order('changed_at', { ascending: true }));
  } catch {
    history = null;
  }

  const bySeat = collectEvents({ sheet, recommendations, submissions, history: history || [], live });
  const months = monthlySnapshots(bySeat, new Date());

  return json({
    generated_at: new Date().toISOString(),
    months,
    sources: {
      sheet:           sheet.length,
      recommendations: recommendations.length,
      submissions:     submissions.length,
      history:         history ? history.length : null,
      live:            live.length,
    },
  }, 200, { 'Cache-Control': 'no-store' });
}
