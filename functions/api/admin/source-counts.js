// functions/api/admin/source-counts.js
// GET /api/admin/source-counts?days=30  (admin session cookie required)
// Scans of, and pledges from, printed material such as the protest cards
// (supabase/source_counts.sql), for the Golden Path page's Sharing tab: every
// row from the last `days` days (default 30, 0 = all time).
// { rows: [{ day, source, event, count }] }

import { requireAdmin, makeSupabase, json } from '../../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const session = await requireAdmin(context);
  if (!session) return json({ error: 'Unauthorized' }, 401);
  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const days = Math.max(0, Math.min(3650, parseInt(new URL(context.request.url).searchParams.get('days') ?? '30', 10) || 0));
  let q = supabase.from('source_counts').select('day, source, event, count').order('day', { ascending: false }).limit(10000);
  if (days) q = q.gte('day', new Date(Date.now() - days * 86400000).toISOString().slice(0, 10));
  const { data, error } = await q;
  if (error) {
    console.error('admin source-counts error:', error.message || error);
    return json({ error: 'Could not load card counts. Has supabase/source_counts.sql been run?' }, 500);
  }
  return json({ rows: data || [] }, 200, { 'Cache-Control': 'no-store' });
}
