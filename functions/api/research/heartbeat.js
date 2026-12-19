// functions/api/research/heartbeat.js
// POST /api/research/heartbeat   Body: { state: "running"|"stopped", note?, session_url? }
// GET  /api/research/heartbeat   → { heartbeats: [ {state, note, session_url, created_at}, … ] }
// Authorization: Bearer <AGENT_INGEST_SECRET> (both)
//
// A research run posts a heartbeat when it starts, after each batch and when it
// stops (note = the stop reason), so a firing that stalls or exits early still
// leaves a record. GET returns the latest 20, newest first; the skill treats a
// "running" heartbeat under 30 minutes old as another run still working.

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';

const STATES = new Set(['running', 'stopped']);

export async function onRequest(context) {
  const method = context.request.method;
  if (method !== 'GET' && method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  if (method === 'GET') {
    const { data, error } = await supabase
      .from('research_heartbeats')
      .select('state, note, session_url, created_at')
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) {
      console.error('heartbeat list error:', error.message || error);
      return json({ error: 'Failed to load heartbeats' }, 500);
    }
    return json({ heartbeats: data || [] }, 200, { 'Cache-Control': 'no-store' });
  }

  let body;
  try { body = await context.request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  const state = String(body.state ?? '').trim().toLowerCase();
  if (!STATES.has(state)) return json({ error: 'state must be "running" or "stopped"' }, 400);
  const row = {
    state,
    note:        body.note ? String(body.note).trim().slice(0, 500) : null,
    session_url: body.session_url ? String(body.session_url).trim().slice(0, 300) : null,
  };

  const { data, error } = await supabase
    .from('research_heartbeats')
    .insert(row)
    .select('state, note, session_url, created_at')
    .single();
  if (error) {
    console.error('heartbeat insert error:', error.message || error);
    return json({ error: 'Failed to save heartbeat' }, 500);
  }
  return json({ success: true, heartbeat: data });
}
