// functions/api/ratings/review-diffs.js
// GET /api/ratings/review-diffs[?changed=1]
// Authorization: Bearer <AGENT_INGEST_SECRET>
//
// Read-only. For every HUMAN-REVIEWED live rating (mp_ratings.human_reviewed_at
// set), returns what Claude drafted next to what the reviewer actually saved, so
// the research skill can be tuned from real review decisions: grade changes,
// reworded/dropped bullets, added/removed sources — and, just as useful, the
// cards confirmed unchanged (where the current rules already work).
//
// The "draft" is the latest mp_recommendations row for that seat created at or
// before the review (a later refresh draft is not what the reviewer saw). Rows
// with no matching draft (e.g. hand-entered ratings) come back with draft: null.
// Note signatory_fixed_at / updated_by on the result: the signatory-fix and
// add-sources passes edit live rows automatically, so a difference on such a row
// may be machine-made rather than the reviewer's.
//
// Pass ?changed=1 to return only rows where grade, bullets or sources differ.
// It never writes anything.

import { makeSupabase, agentSecretOk, json } from '../../../lib/admin-auth.js';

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

const list = v => (Array.isArray(v) ? v : []);
const sourceKey = s => String((s && s.url) || '').trim().replace(/\/+$/, '').toLowerCase();

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(context.env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  const changedOnly = /^(1|true|yes)$/i.test(new URL(context.request.url).searchParams.get('changed') || '');

  let reviewed, drafts;
  try {
    reviewed = await selectAll(() => supabase
      .from('mp_ratings')
      .select('constituency, mp_name, party, grade, bullets, sources, rationale, model, updated_by, human_reviewed_at, signatory_fixed_at')
      .not('human_reviewed_at', 'is', null)
      .order('constituency', { ascending: true }));
    drafts = await selectAll(() => supabase
      .from('mp_recommendations')
      .select('id, constituency, recommended_grade, rationale, bullets, sources, status, model, created_at')
      .neq('status', 'pending')
      .order('created_at', { ascending: false }));
  } catch (error) {
    console.error('review-diffs error:', error.message || error);
    return json({ error: 'Failed to load ratings' }, 500);
  }

  // Newest first per seat, so the first one at/before the review is the match.
  const draftsBySeat = new Map();
  for (const d of drafts) {
    if (!draftsBySeat.has(d.constituency)) draftsBySeat.set(d.constituency, []);
    draftsBySeat.get(d.constituency).push(d);
  }

  const summary = { reviewed: reviewed.length, no_draft: 0, unchanged: 0, grade_changed: 0, bullets_changed: 0, sources_changed: 0 };
  const items = [];

  for (const r of reviewed) {
    const reviewedAt = new Date(r.human_reviewed_at).getTime();
    const d = (draftsBySeat.get(r.constituency) || [])
      .find(x => new Date(x.created_at).getTime() <= reviewedAt) || null;

    const final = { grade: r.grade, bullets: list(r.bullets), sources: list(r.sources) };
    let diff = null;
    if (d) {
      const draftBullets = list(d.bullets);
      const draftUrls = new Set(list(d.sources).map(sourceKey));
      const finalUrls = new Set(final.sources.map(sourceKey));
      diff = {
        grade_changed:   d.recommended_grade !== final.grade,
        bullets_removed: draftBullets.filter(b => !final.bullets.includes(b)),
        bullets_added:   final.bullets.filter(b => !draftBullets.includes(b)),
        sources_removed: list(d.sources).filter(s => !finalUrls.has(sourceKey(s))),
        sources_added:   final.sources.filter(s => !draftUrls.has(sourceKey(s))),
      };
      diff.bullets_changed = diff.bullets_removed.length + diff.bullets_added.length > 0;
      diff.sources_changed = diff.sources_removed.length + diff.sources_added.length > 0;
      diff.unchanged = !diff.grade_changed && !diff.bullets_changed && !diff.sources_changed;

      if (diff.grade_changed)   summary.grade_changed++;
      if (diff.bullets_changed) summary.bullets_changed++;
      if (diff.sources_changed) summary.sources_changed++;
      if (diff.unchanged)       summary.unchanged++;
    } else {
      summary.no_draft++;
    }

    if (changedOnly && (!diff || diff.unchanged)) continue;

    items.push({
      constituency:       r.constituency,
      mp_name:            r.mp_name,
      party:              r.party || null,
      human_reviewed_at:  r.human_reviewed_at,
      updated_by:         r.updated_by || null,
      signatory_fixed_at: r.signatory_fixed_at || null,
      draft: d && {
        id:        d.id,
        grade:     d.recommended_grade,
        rationale: d.rationale || null,
        bullets:   list(d.bullets),
        sources:   list(d.sources),
        model:     d.model || null,
        created_at: d.created_at,
      },
      final,
      diff,
    });
  }

  return json({ summary, count: items.length, items });
}
