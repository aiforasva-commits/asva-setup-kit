// functions/api/recommendations/ingest.js
// POST /api/recommendations/ingest
// Authorization: Bearer <AGENT_INGEST_SECRET>
// Body: { recommendations: [ { constituency, mp_name, party?, recommended_grade,
//         rationale?, bullets?, sources?, model? }, ... ] }
//
// Called by the research skill (.claude/skills/research-mps) to drop a batch of
// DRAFT ratings into mp_recommendations as 'pending'. These are never shown on
// the site — they wait for review at /goldenpath.html. Re-ingesting a constituency
// replaces its existing pending draft (there is one pending row per seat), so
// re-running the skill refreshes rather than duplicates.
//
// Campaign lines are checked against the signatory snapshot (lib/signatory-store.js:
// the newest rebuilt copy, else the committed file). A draft line that disagrees
// with it is KEPT and flagged in signatory_conflict for the reviewer — the
// researcher may have read a newer roster than the snapshot. Each drafted seat
// also gets its research_checks.last_checked_at stamped, so the refresh queue
// moves on past it.

import { normalizeGrade, sanitizeBullets, sanitizeSources } from '../../../lib/ratings.js';
import { enforceCoverage, campaignsForGrade } from '../../../lib/signatory-status.js';
import { loadSnapshot } from '../../../lib/signatory-store.js';
import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  let body;
  try { body = await context.request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  const incoming = Array.isArray(body.recommendations) ? body.recommendations : null;
  if (!incoming || !incoming.length) return json({ error: 'No recommendations provided' }, 400);
  if (incoming.length > 100) return json({ error: 'Batch too large (max 100)' }, 400);

  const snapshot = await loadSnapshot(supabase);
  const rows = [];
  const skipped = [];
  const conflicts = [];
  for (const r of incoming) {
    const constituency = String(r?.constituency ?? '').trim();
    const mpName       = String(r?.mp_name ?? '').trim();
    const grade        = normalizeGrade(r?.recommended_grade);
    if (!constituency || !mpName || !grade) {
      skipped.push({ constituency: constituency || '(missing)', reason: !grade ? 'invalid grade' : 'missing name/constituency' });
      continue;
    }
    // Make the campaigns explicit on the draft: add a missing ControlAI/PauseAI
    // "signed / not signed" bullet + its list source where the draft says
    // nothing (or merge two same-polarity lines), so the card is never ambiguous about a
    // campaign it simply didn't mention. Which campaigns depends on the grade
    // (none on D/E/F; on A only a ControlAI signature the MP has). A line that
    // contradicts the snapshot is left as written and flagged instead (see top).
    // See lib/signatory-status.js.
    const cov     = enforceCoverage(constituency, sanitizeBullets(r.bullets, { limit: true }), sanitizeSources(r.sources, { limit: true }),
                                    snapshot, { campaigns: campaignsForGrade(grade, constituency, snapshot),
                                                flagConflicts: true });
    const bullets = sanitizeBullets(cov.bullets);
    const sources = sanitizeSources(cov.sources);
    const signatoryConflict = cov.conflicts.length
      ? cov.conflicts.map(c => ({ ...c, snapshot_date: snapshot.generatedAt || null }))
      : null;
    if (signatoryConflict) conflicts.push({ constituency, mp_name: mpName, conflicts: signatoryConflict });
    rows.push({
      constituency,
      mp_name:           mpName,
      party:             r.party ? String(r.party).trim() : null,
      recommended_grade: grade,
      // Cap matches the research skill's limit ("at most 1,000 characters"). It
      // was 500, which cut longer rationales off mid-word on the review page.
      rationale:         r.rationale ? String(r.rationale).trim().slice(0, 1000) : null,
      bullets,
      sources,
      status:            'pending',
      model:             r.model ? String(r.model).trim().slice(0, 100) : null,
      signatory_conflict: signatoryConflict,
    });
  }

  if (!rows.length) return json({ error: 'No valid recommendations', skipped }, 400);

  // Replace any existing pending draft for these seats, then insert the fresh
  // batch. (There is a partial unique index allowing one pending row per seat.)
  const seats = [...new Set(rows.map(r => r.constituency))];
  const { error: delError } = await supabase
    .from('mp_recommendations')
    .delete()
    .in('constituency', seats)
    .eq('status', 'pending');
  if (delError) {
    console.error('ingest clear-pending error:', delError.message || delError);
    return json({ error: 'Failed to clear existing drafts' }, 500);
  }

  const { error: insError } = await supabase.from('mp_recommendations').insert(rows);
  if (insError) {
    console.error('ingest insert error:', insError.message || insError);
    return json({ error: 'Failed to save recommendations' }, 500);
  }

  // Drafting a seat counts as checking it. Best-effort: the drafts are saved
  // either way, so a failure here is logged rather than returned.
  const checkedAt = new Date().toISOString();
  const { error: chkError } = await supabase
    .from('research_checks')
    .upsert(seats.map(constituency => ({ constituency, last_checked_at: checkedAt })), { onConflict: 'constituency' });
  if (chkError) console.error('ingest last-checked error:', chkError.message || chkError);

  return json({ success: true, ingested: rows.length, skipped, signatory_conflicts: conflicts });
}
