// functions/api/admin/share-clicks.js
// GET /api/admin/share-clicks?days=30  (admin session cookie required)
// The share option counts (supabase/share_clicks.sql) for the Golden Path
// page's Sharing tab: every row from the last `days` days (default 30,
// 0 = all time). { rows: [{ day, action, card, device, page, count }] }

import { requireAdmin, makeSupabase, json } from '../../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const session = await requireAdmin(context);
  if (!session) return json({ error: 'Unauthorized' }, 401);
  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const days = Math.max(0, Math.min(3650, parseInt(new URL(context.request.url).searchParams.get('days') ?? '30', 10) || 0));
  let q = supabase.from('share_clicks').select('day, action, card, device, page, count').order('day', { ascending: false }).limit(10000);
  if (days) q = q.gte('day', new Date(Date.now() - days * 86400000).toISOString().slice(0, 10));
  const { data, error } = await q;
  if (error) {
    console.error('admin share-clicks error:', error.message || error);
    // Most likely the table hasn't been made yet.
    return json({ error: 'Could not load share counts. Has supabase/share_clicks.sql been run?' }, 500);
  }
  return json({ rows: data || [] }, 200, { 'Cache-Control': 'no-store' });
}
