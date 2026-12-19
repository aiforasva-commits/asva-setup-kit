// functions/api/research/checked.js
// POST /api/research/checked
// Authorization: Bearer <AGENT_INGEST_SECRET>
// Body: { constituencies: ["…", …] }   (max 200)
//
// Marks seats as checked now (research_checks.last_checked_at) without drafting
// anything. The research skill calls this for a human-reviewed seat where it
// found nothing new: the card stays as it is, but the refresh queue
// (/api/research/queue) puts least-recently-checked seats first, so the next
// batch moves on to seats the run hasn't looked at yet. Ingest stamps the seats
// it drafts the same way. Never touches mp_ratings or mp_recommendations.

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  let body;
  try { body = await context.request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  const list = Array.isArray(body.constituencies) ? body.constituencies : null;
  if (!list || !list.length) return json({ error: 'No constituencies provided' }, 400);
  if (list.length > 200) return json({ error: 'Too many constituencies (max 200)' }, 400);

  const seats = [...new Set(list.map(c => String(c ?? '').trim()).filter(Boolean))];
  if (!seats.length) return json({ error: 'No constituencies provided' }, 400);

  const checkedAt = new Date().toISOString();
  const { error } = await supabase
    .from('research_checks')
    .upsert(seats.map(constituency => ({ constituency, last_checked_at: checkedAt })), { onConflict: 'constituency' });
  if (error) {
    console.error('research checked error:', error.message || error);
    return json({ error: 'Failed to mark seats checked' }, 500);
  }

  return json({ success: true, checked: seats.length, last_checked_at: checkedAt });
}
