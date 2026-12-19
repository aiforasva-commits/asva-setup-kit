// functions/api/confirm.js
// Confirms a member's email address, and applies any pending detail edits.
//
// Two steps, so that email link scanners (mail-tester, Microsoft Safe Links,
// corporate/university gateways) can't confirm people just by opening the link:
//
//   GET  /api/confirm?token=<confirm_token>
//        What the emails link to. Changes NOTHING — it only forwards to
//        /confirmed.html?status=confirming&token=<token>. That page waits until
//        its tab is actually visible, pauses briefly, then POSTs below. Most
//        scanners only fetch the HTML and never run the page's script, so they
//        never confirm anyone. For a person it's still a single click.
//
//   POST /api/confirm   JSON { token, mode: 'auto' | 'click' }
//        'auto'  — sent by the page's script. Refused with
//                  { status: 'needs_click' } if anything looks automated:
//                    • the hidden trap link in the email (/api/link-check) was
//                      opened in the last SCANNER_WINDOW_MS, or
//                    • the email went out less than MIN_HUMAN_MS ago.
//                  The page then shows a "Confirm my email" button instead.
//                  A confirmed member's pending edit is only applied once the
//                  page has shown what would change (#59): any POST without
//                  seen: true gets { status: 'needs_click', changes }, and the
//                  page's "Confirm these changes" button sends seen: true.
//        'click' — sent by that button. Confirms any valid token.
//        Replies { status: 'ok' | 'needs_click' | 'invalid' | 'error' }. A first
//        confirmation of a Facebook-advert pledge also carries fb_ad (see
//        supabase/ad_tracking.sql).
//
// The 'ok' that actually confirms (or applies an edit) also carries details:
// { contact_pref, constituency }, which confirmed.html uses to personalise the
// page. Re-clicking a used link still shows success, but with no details.
// (This replaces /api/member-details, which looked the details up by token
// for as long as the token existed.)

import { createClient } from '@supabase/supabase-js';
import { countSignupOutcomes } from '../../lib/signup-outcomes.js';
import { describeChanges, MEMBER_FIELDS } from '../../lib/member-changes.js';

const SCANNER_WINDOW_MS = 2 * 60 * 1000;
const MIN_HUMAN_MS      = 10 * 1000;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

const validToken = t => !!t && t.length <= 100;

export async function onRequest(context) {
  const method = context.request.method;
  if (method === 'GET' || method === 'HEAD') return forward(context);
  if (method === 'POST') return confirm(context);
  return json({ error: 'Method not allowed' }, 405);
}

// ── GET: read-only forward to the confirmation page ───────────────────────────
function forward(context) {
  const url = new URL(context.request.url);
  const token = (url.searchParams.get('token') || '').trim();
  const qs = validToken(token)
    ? `status=confirming&token=${encodeURIComponent(token)}`
    : 'status=invalid';
  return new Response(null, {
    status: 302,
    headers: { Location: `${url.origin}/confirmed.html?${qs}`, 'Cache-Control': 'no-store' },
  });
}

// ── POST: the only place a member is confirmed or an edit applied ─────────────
async function confirm(context) {
  let body;
  try {
    body = await context.request.json();
  } catch {
    return json({ status: 'invalid' }, 400);
  }
  const token = String(body?.token || '').trim();
  const mode  = body?.mode === 'click' ? 'click' : 'auto';
  if (!validToken(token)) return json({ status: 'invalid' }, 400);

  const supabaseUrl = (context.env.SUPABASE_URL || '').trim();
  const supabaseKey = (context.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !supabaseKey) return json({ status: 'error' }, 500);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Columns added by later migrations (pending_update.sql, confirm_reminder.sql,
    // link_scanner.sql) are read defensively: if one hasn't been run yet, fall
    // back to the columns that definitely exist rather than failing to confirm.
    const selects = [
      'id, email, confirmed, pending_update, confirm_sent_at, confirm_reminder_sent_at, scanner_hit_at',
      'id, email, confirmed, pending_update, confirm_sent_at',
      'id, email, confirmed, confirm_sent_at',
    ];
    let sel;
    for (const cols of selects) {
      sel = await supabase.from('members').select(`${cols}, ${MEMBER_FIELDS.join(', ')}`).eq('confirm_token', token).maybeSingle();
      if (!sel.error) break;
    }
    if (sel.error) throw sel.error;
    const member = sel.data;
    if (!member) return json({ status: 'invalid' });

    // Build one update covering both jobs this link can do:
    //   • first-time confirmation (flip an unconfirmed member to confirmed)
    //   • applying a pending detail edit made by an already-confirmed member
    const updates = {};
    if (member.pending_update && typeof member.pending_update === 'object') {
      Object.assign(updates, member.pending_update);
      updates.pending_update = null; // consume it so a re-click is a no-op
    }
    if (!member.confirmed) {
      updates.confirmed = true;
      updates.confirmed_at = new Date().toISOString();
    }

    // Nothing left to do (already confirmed, no pending edit): success.
    if (Object.keys(updates).length === 0) return json({ status: 'ok' });

    // A confirmed member's edit: always show what would change and wait for
    // the button, so an edit someone else submitted can be spotted.
    if (member.confirmed && updates.pending_update === null && body?.seen !== true) {
      return json({ status: 'needs_click', changes: describeChanges(member, member.pending_update) });
    }
    if (mode === 'auto' && looksAutomated(member)) return json({ status: 'needs_click' });

    // A first-time confirmation of a pledge that came from one of our Facebook
    // adverts (supabase/ad_tracking.sql): hand the advert details to the
    // confirmation page ONCE, so it can ask whether to tell Meta, and delete
    // them in the same update. Read separately so confirming still works if
    // that migration hasn't been run.
    let fbAd = null;
    if (!member.confirmed) {
      const adSel = await supabase.from('members').select('ad_source, ad_click_id').eq('id', member.id).maybeSingle();
      if (!adSel.error && adSel.data && adSel.data.ad_source === 'fb') {
        fbAd = { click_id: adSel.data.ad_click_id || null };
        updates.ad_source = null;
        updates.ad_click_id = null;
      }
    }

    if (!member.confirmed) updates.confirmed_via = mode;

    let upd = await supabase.from('members').update(updates).eq('id', member.id);
    if (upd.error && 'confirmed_via' in updates) {
      // link_scanner.sql not run yet — confirm without recording how.
      delete updates.confirmed_via;
      upd = await supabase.from('members').update(updates).eq('id', member.id);
    }
    if (upd.error) throw upd.error;

    // First-time confirmation: count it by broad email provider (supabase/signup_outcomes.sql).
    if (!member.confirmed) await countSignupOutcomes(supabase, [member], 'confirmed');

    const after = { ...member, ...updates };
    const details = { contact_pref: after.contact_pref ?? null, constituency: after.constituency ?? null };
    return json(fbAd ? { status: 'ok', details, fb_ad: fbAd } : { status: 'ok', details });
  } catch (e) {
    console.error('Confirm error:', e);
    return json({ status: 'error' }, 500);
  }
}

function looksAutomated(member) {
  const now = Date.now();
  const ago = ts => (ts ? now - new Date(ts).getTime() : Infinity);
  if (ago(member.scanner_hit_at) < SCANNER_WINDOW_MS) return true;
  // Whichever email carried the link (sign-up / update, or the reminder).
  const lastSent = Math.min(ago(member.confirm_sent_at), ago(member.confirm_reminder_sent_at));
  return lastSent < MIN_HUMAN_MS;
}
