// functions/api/research/progress.js
// GET /api/research/progress?since=<ISO date>[&target=N][&days=N]
// Authorization: Bearer <AGENT_INGEST_SECRET>
//
// How far the weekly research run has got. A seat counts as "looked at" once
// research_checks.last_checked_at is stamped, which happens when a draft is
// ingested for it or when POST /api/research/checked marks a reviewed seat as
// still current. The weekly run (Wednesday 21:00 to Thursday 12:00 UK) aims to
// look at `target` seats (default 325, half the House), so every MP is looked
// at at least once a fortnight. Read-only.
//
// Returns:
//   total_mps          current seats (from /data.json)
//   since, target
//   looked_at_since    current seats checked at or after `since`
//   target_met         looked_at_since >= target
//   window_days        `days` (default 14)
//   checked_in_window  current seats checked within the last `days` days
//   not_in_window      current seats not checked within `days` days (never-checked included)
//   never_checked      current seats never checked
//   oldest             up to 10 least-recently-checked seats { constituency, mp_name, last_checked_at }

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const url = new URL(context.request.url);
  const since = Date.parse(url.searchParams.get('since') || '');
  if (Number.isNaN(since)) return json({ error: 'since must be an ISO date' }, 400);
  const target = Math.max(parseInt(url.searchParams.get('target') || '325', 10) || 325, 1);
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '14', 10) || 14, 1), 365);

  let hexMap;
  try {
    const res = await fetch(`${url.origin}/data.json`);
    if (!res.ok) throw new Error(`data.json ${res.status}`);
    ({ hexMap } = await res.json());
  } catch (e) {
    console.error('research progress: could not load data.json:', e.message || e);
    return json({ error: 'Could not load MP list' }, 502);
  }
  const seats = (hexMap || [])
    .filter(h => h && h.mpName && h.name)
    .map(h => ({ constituency: h.name, mp_name: h.mpName }));

  const { data, error } = await supabase.from('research_checks').select('constituency, last_checked_at');
  if (error) {
    console.error('research progress error:', error.message || error);
    return json({ error: 'Failed to read research checks' }, 500);
  }
  const checked = new Map((data || []).map(r => [r.constituency, Date.parse(r.last_checked_at || '')]));
  const timeOf = s => {
    const t = checked.get(s.constituency);
    return t == null || Number.isNaN(t) ? null : t;
  };

  const windowStart = Date.now() - days * 86400000;
  let lookedAt = 0, inWindow = 0, never = 0;
  for (const s of seats) {
    const t = timeOf(s);
    if (t == null) { never++; continue; }
    if (t >= since) lookedAt++;
    if (t >= windowStart) inWindow++;
  }

  const oldest = seats
    .map(s => ({ ...s, t: timeOf(s) }))
    .sort((a, b) => (a.t ?? -Infinity) - (b.t ?? -Infinity))
    .slice(0, 10)
    .map(s => ({ constituency: s.constituency, mp_name: s.mp_name, last_checked_at: s.t == null ? null : new Date(s.t).toISOString() }));

  return json({
    total_mps:         seats.length,
    since:             new Date(since).toISOString(),
    target,
    looked_at_since:   lookedAt,
    target_met:        lookedAt >= target,
    window_days:       days,
    checked_in_window: inWindow,
    not_in_window:     seats.length - inWindow,
    never_checked:     never,
    oldest,
  });
}
