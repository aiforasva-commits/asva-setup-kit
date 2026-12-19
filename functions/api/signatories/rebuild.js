// functions/api/signatories/rebuild.js
// POST /api/signatories/rebuild
// Authorization: Bearer <AGENT_INGEST_SECRET>
//
// Rebuilds the signatory snapshot from the live campaign rosters (same logic as
// scripts/build-signatory-snapshot.js, via lib/signatory-build.js) and stores it
// in Supabase signatory_snapshots. Ingest then checks new drafts against it
// straight away (lib/signatory-store.js) — no commit or deploy needed. The weekly
// "Signatory snapshot" Action calls this and also commits the refreshed file.
//
// Returns the per-campaign counts, what changed against the snapshot ingest was
// using, and any signer that didn't resolve to a current seat.

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';
import { buildSnapshot, diffSnapshots } from '../../../lib/signatory-build.js';
import { loadSnapshot } from '../../../lib/signatory-store.js';

async function asset(context, pathname) {
  const url = new URL(pathname, context.request.url);
  return context.env && context.env.ASSETS ? context.env.ASSETS.fetch(url) : fetch(url);
}

export async function onRequest(context) {
  if (context.request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const previous = await loadSnapshot(supabase);

  let hexMap, deepmindText = null;
  try {
    const res = await asset(context, '/data.json');
    if (!res.ok) throw new Error(`data.json ${res.status}`);
    ({ hexMap } = await res.json());
    const dm = await asset(context, '/scripts/data/pauseai-deepmind-signatories.txt');
    if (dm.ok) deepmindText = await dm.text();
  } catch (e) {
    console.error('signatory rebuild: could not load roster inputs:', e.message || e);
    return json({ error: 'Could not load MP list' }, 502);
  }

  let built;
  try {
    built = await buildSnapshot({ hexMap, deepmindText: deepmindText || '', resolveAllIds: false });
  } catch (e) {
    console.error('signatory rebuild failed:', e.message || e);
    return json({ error: 'Rebuild failed', detail: String(e.message || e) }, 502);
  }
  const { snapshot, unresolved } = built;
  // The DeepMind letter is a hand-kept file; if it couldn't be read, keep the
  // previous list rather than emptying it.
  if (deepmindText == null) snapshot.pauseaiDeepmind.signed = previous.pauseaiDeepmind?.signed || [];

  const { error } = await supabase.from('signatory_snapshots').insert({ snapshot, unresolved });
  if (error) {
    console.error('signatory rebuild store error:', error.message || error);
    return json({ error: 'Failed to store snapshot' }, 500);
  }

  return json({
    success:     true,
    generatedAt: snapshot.generatedAt,
    counts: {
      controlai:       snapshot.controlai.signed.length,
      pauseaiPm:       snapshot.pauseaiPm.signed.length,
      pauseaiDeepmind: snapshot.pauseaiDeepmind.signed.length,
    },
    changes: diffSnapshots(previous, snapshot),
    unresolved,
  });
}
