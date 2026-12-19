// functions/api/share-click.js
// POST /api/share-click   { action, card, device, page }
// Public. Counts one press of a share option (share-cards.js sends it), so
// we can see which ways of sharing get used: today's count for that
// combination goes up by one (supabase/share_clicks.sql). Counts only:
// nothing about the person is sent or stored. Every field must be one of
// the known values, so the table can't fill with junk.
//
// Read back on the Golden Path page (functions/api/admin/share-clicks.js).

import { makeSupabase, json } from '../../lib/admin-auth.js';

const ACTIONS = ['native', 'download', 'copyimg', 'link-open', 'copylink', 'copymsg', 'qr',
  'whatsapp', 'x', 'facebook', 'linkedin', 'bluesky', 'threads', 'reddit', 'email',
  // The confirmation page's "Tell a friend" tile (confirmed.html).
  'friend-whatsapp', 'friend-other'];
const CARDS = ['pledge', 'national', 'mp'];
const DEVICES = ['phone', 'desktop'];
const PAGES = ['share', 'confirmed', 'scorecard'];

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  b = b || {};
  if (!ACTIONS.includes(b.action) || !CARDS.includes(b.card) || !DEVICES.includes(b.device) || !PAGES.includes(b.page)) {
    return json({ error: 'Bad request' }, 400);
  }
  const supabase = makeSupabase(env);
  if (!supabase) return new Response(null, { status: 204 });   // previews: nothing to count into
  const { error } = await supabase.rpc('bump_share_click', { p_action: b.action, p_card: b.card, p_device: b.device, p_page: b.page });
  // Fails soft (e.g. the table not made yet): sharing never depends on this.
  if (error) console.error('share-click error:', error.message || error);
  return new Response(null, { status: 204 });
}
