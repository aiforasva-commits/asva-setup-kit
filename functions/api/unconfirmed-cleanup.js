// functions/api/unconfirmed-cleanup.js
// POST /api/unconfirmed-cleanup           — remind, delete and expire (the daily job)
// POST /api/unconfirmed-cleanup?dry_run=1 — counts only; nothing sent or changed
// GET  /api/unconfirmed-cleanup           — same as dry_run
//
// Keeps unconfirmed sign-ups from sitting in the members table forever:
//   0. Resend: an unconfirmed sign-up whose last email failed to send
//      (confirm_send_error is set — supabase/confirm_send_error.sql) gets its
//      confirmation email again. On success the error is cleared and
//      confirm_sent_at restarts, so the remind/delete clock starts afresh.
//   1. Remind: an unconfirmed sign-up whose confirmation email went out more
//      than REMIND_AFTER_DAYS ago, and that hasn't been reminded in this
//      window, gets one reminder with the same confirm link.
//   2. Delete: an unconfirmed sign-up reminded more than DELETE_AFTER_DAYS ago
//      is deleted outright — the whole row, which is everything they submitted.
//      Nothing is ever deleted without a reminder having actually been sent.
//      Each run adds its deletions to today's 'expired' counts, by broad email
//      provider and by constituency (lib/signup-outcomes.js,
//      supabase/signup_outcomes.sql, supabase/constituency_expired.sql). Only the
//      counts are kept; the rows and their addresses are gone.
//   3. Expire edits: a confirmed member's unconfirmed detail edit
//      (pending_update) older than the full window is discarded. The member
//      themselves is never touched.
//   4. Purge (#59): admin and member login rows whose link was never used and
//      has expired, or whose session has ended, and rate-limit rows older than
//      RATE_LIMIT_KEEP_DAYS (every limit window is an hour or less). Nothing
//      else ever removed them.
//
// "This window": signing again refreshes confirm_sent_at (functions/api/pledge.js),
// so a reminder stamped before it belongs to an earlier window and the clock
// restarts. Membership confirmation itself is unaffected: /api/confirm works
// until the row is gone.
//
// Auth: Authorization: Bearer <CLEANUP_CRON_SECRET> (the Cloudflare Worker cron
// in workers/cleanup-cron; a secret that can do nothing but this),
// Bearer <AGENT_INGEST_SECRET> (the manual GitHub workflow), or an admin
// session. The response carries counts only, never member details.
//
// Each email costs at least two subrequests (send + stamp), and a send Gmail
// refuses can take up to three connections (lib/email.js), so one call sends
// at most MAX_SENDS_PER_CALL emails (resends first, then reminders) to stay
// inside the Functions subrequest limit. `remaining_reminders` (resends and
// reminders still to do) tells the caller to call again; `reminded` counts
// every email sent this call, resends included, since the callers' loops
// (workers/cleanup-cron, the GitHub workflow) stop when it is 0.

import { requireAdmin, agentSecretOk, makeSupabase, json } from '../../lib/admin-auth.js';
import { sendEmailDetailed, confirmationEnabled, emailLinkOrigin } from '../../lib/email.js';
import { SUBJECTS, confirmReminderEmailHTML, confirmationEmailHTML } from '../../lib/comms-templates.js';
import { countExpiredSignups } from '../../lib/signup-outcomes.js';

const REMIND_AFTER_DAYS      = 2;
const DELETE_AFTER_DAYS      = 5;   // counted from the reminder
const MAX_SENDS_PER_CALL     = 10;
const RATE_LIMIT_KEEP_DAYS   = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

function cronSecretOk(context) {
  const expected = (context.env.CLEANUP_CRON_SECRET || '').trim();
  if (!expected) return false;
  const m = /^Bearer\s+(.+)$/i.exec((context.request.headers.get('Authorization') || '').trim());
  return !!m && m[1].trim() === expected;
}

// e.g. "Saturday 7 November", in the site's time zone (SITE_TIME_ZONE, default
// UTC), for the reminder's deadline line.
function formatDeadline(date, timeZone) {
  return date.toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone,
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  if (method !== 'POST' && method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const authed = cronSecretOk(context) || agentSecretOk(context) || (await requireAdmin(context)) != null;
  if (!authed) return json({ error: 'Unauthorized' }, 401);

  const dryRun = method === 'GET' || new URL(request.url).searchParams.get('dry_run') === '1';

  const supabase = makeSupabase(env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  // 4. Purge spent login rows and old rate-limit rows. First, so it happens
  //    even when the steps below stop early; it needs neither email nor members.
  const purged = dryRun ? {} : await purgeExpired(supabase, Date.now());

  // Without a sender there can be no reminder, so nothing may be deleted either.
  if (!confirmationEnabled(env)) {
    return json({ dry_run: dryRun, skipped: 'No email sender configured; nothing reminded or deleted.', ...purged });
  }

  const now = Date.now();
  const remindCutoff = new Date(now - REMIND_AFTER_DAYS * DAY_MS).toISOString();

  const { data: rows, error } = await supabase
    .from('members')
    .select('id, first_name, email, constituency, confirm_token, confirm_sent_at, confirm_reminder_sent_at')
    .eq('confirmed', false)
    .lt('confirm_sent_at', remindCutoff)
    .order('confirm_sent_at', { ascending: true })
    .limit(5000);

  if (error) {
    console.error('unconfirmed-cleanup select error:', error.message || error);
    return json({ error: 'Failed to read members — has supabase/confirm_reminder.sql been run?' }, 500);
  }

  // Unconfirmed sign-ups whose last email failed to send (step 0). Fails soft
  // if confirm_send_error.sql hasn't been run: nothing to resend.
  const { data: failedRows, error: failedErr } = await supabase
    .from('members')
    .select('id, first_name, email, confirm_token')
    .eq('confirmed', false)
    .not('confirm_send_error', 'is', null)
    .order('confirm_send_error_at', { ascending: true })
    .limit(1000);
  if (failedErr) console.error('unconfirmed-cleanup resend select error:', failedErr.message || failedErr);
  const toResend = (failedRows || []).filter(m => m.email && m.confirm_token);
  // A sign-up waiting for a resend isn't reminded in the same run.
  const resendIds = new Set(toResend.map(m => m.id));

  const remindedThisWindow = m =>
    m.confirm_reminder_sent_at && new Date(m.confirm_reminder_sent_at) >= new Date(m.confirm_sent_at);

  const toRemind = (rows || []).filter(m =>
    !remindedThisWindow(m) && m.email && m.confirm_token && !resendIds.has(m.id));
  const toDelete = (rows || []).filter(m =>
    remindedThisWindow(m) && now - new Date(m.confirm_reminder_sent_at).getTime() > DELETE_AFTER_DAYS * DAY_MS);

  const editCutoff = new Date(now - (REMIND_AFTER_DAYS + DELETE_AFTER_DAYS) * DAY_MS).toISOString();
  const staleEdits = () => supabase
    .from('members')
    .select('id', { count: 'exact', head: true })
    .eq('confirmed', true)
    .not('pending_update', 'is', null)
    .lt('confirm_sent_at', editCutoff);

  if (dryRun) {
    const { count: editCount, error: editErr } = await staleEdits();
    return json({
      dry_run: true,
      to_resend: toResend.length,
      to_remind: toRemind.length,
      to_delete: toDelete.length,
      edits_to_expire: editErr ? null : editCount,
    }, 200, { 'Cache-Control': 'no-store' });
  }

  const origin = emailLinkOrigin(request);
  let budget = MAX_SENDS_PER_CALL;

  // 0. Resend failed confirmation emails.
  let resent = 0, resendFailures = 0;
  const resendBatch = toResend.slice(0, budget);
  budget -= resendBatch.length;
  for (const m of resendBatch) {
    const { ok, error: sendErr } = await sendEmailDetailed(
      env, m.email, SUBJECTS.signupConfirm,
      confirmationEmailHTML(
        m.first_name, `${origin}/api/confirm?token=${m.confirm_token}`,
        `${origin}/api/link-check?t=${m.confirm_token}`)
    );
    const update = ok
      ? { confirm_send_error: null, confirm_send_error_at: null, confirm_sent_at: new Date().toISOString() }
      : { confirm_send_error: `resend: ${sendErr || 'unknown error'}`.slice(0, 2000),
          confirm_send_error_at: new Date().toISOString() };
    const { error: updErr } = await supabase.from('members').update(update).eq('id', m.id);
    if (updErr) console.error('unconfirmed-cleanup resend stamp error:', updErr.message || updErr);
    if (ok) resent++; else resendFailures++;
  }

  // 1. Remind — stamp only after a successful send, so a failed send is retried
  //    tomorrow and the deletion clock never starts without a reminder.
  const deadline = formatDeadline(new Date(now + DELETE_AFTER_DAYS * DAY_MS), env.SITE_TIME_ZONE || 'UTC');
  let reminded = 0, reminderFailures = 0;
  const remindBatch = toRemind.slice(0, budget);
  for (const m of remindBatch) {
    const { ok, error: sendErr } = await sendEmailDetailed(
      env, m.email, SUBJECTS.signupReminder,
      confirmReminderEmailHTML(
        m.first_name, `${origin}/api/confirm?token=${m.confirm_token}`, deadline,
        `${origin}/api/link-check?t=${m.confirm_token}`)
    );
    if (!ok) {
      reminderFailures++;
      // Record why (supabase/confirm_send_error.sql), as pledge.js does.
      const { error: recErr } = await supabase
        .from('members')
        .update({
          confirm_send_error: `reminder: ${sendErr || 'unknown error'}`.slice(0, 2000),
          confirm_send_error_at: new Date().toISOString(),
        })
        .eq('id', m.id);
      if (recErr) console.error('unconfirmed-cleanup could not record send error:', recErr.message || recErr);
      continue;
    }
    const { error: stampErr } = await supabase
      .from('members')
      .update({ confirm_reminder_sent_at: new Date().toISOString(), confirm_send_error: null, confirm_send_error_at: null })
      .eq('id', m.id);
    if (stampErr) console.error('unconfirmed-cleanup stamp error:', stampErr.message || stampErr);
    reminded++;
  }

  // 2. Delete — re-check confirmed and confirm_sent_at in the delete itself, so
  //    someone who confirms or signs again moments before isn't caught by it.
  let deleted = 0;
  if (toDelete.length) {
    const sentCutoff = new Date(now - (REMIND_AFTER_DAYS + DELETE_AFTER_DAYS) * DAY_MS).toISOString();
    const { data: gone, error: delErr } = await supabase
      .from('members')
      .delete()
      .in('id', toDelete.map(m => m.id))
      .eq('confirmed', false)
      .lt('confirm_sent_at', sentCutoff)
      .select('id');
    if (delErr) console.error('unconfirmed-cleanup delete error:', delErr.message || delErr);
    deleted = gone ? gone.length : 0;
    // Count only the rows that were actually deleted, by provider and constituency.
    if (deleted) {
      const goneIds = new Set(gone.map(r => r.id));
      await countExpiredSignups(supabase, toDelete.filter(m => goneIds.has(m.id)));
    }
  }

  // 3. Expire unconfirmed detail edits on confirmed members.
  const { data: expired, error: expErr } = await supabase
    .from('members')
    .update({ pending_update: null })
    .eq('confirmed', true)
    .not('pending_update', 'is', null)
    .lt('confirm_sent_at', editCutoff)
    .select('id');
  if (expErr) console.error('unconfirmed-cleanup edit-expiry error:', expErr.message || expErr);

  const result = {
    dry_run: false,
    resent,
    resend_failures: resendFailures,
    reminded: reminded + resent, // every email sent this call (see the header)
    reminder_failures: reminderFailures,
    remaining_reminders: (toResend.length - resendBatch.length) + (toRemind.length - remindBatch.length),
    deleted,
    edits_expired: expired ? expired.length : 0,
    ...purged,
  };
  console.log('unconfirmed-cleanup:', result);
  return json(result, 200, { 'Cache-Control': 'no-store' });
}

// Step 4. Each delete fails soft (logged, counted as null): a purge problem
// must never stop the reminders and deletions above.
async function purgeExpired(supabase, now) {
  const nowIso = new Date(now).toISOString();
  const spentLogins = table => supabase
    .from(table)
    .delete()
    .or(`and(activated.eq.false,magic_expires_at.lt.${nowIso}),session_expires_at.lt.${nowIso}`)
    .select('id');
  const run = async (label, q) => {
    try {
      const { data, error } = await q;
      if (error) { console.error(`unconfirmed-cleanup ${label} purge error:`, error.message || error); return null; }
      return data ? data.length : 0;
    } catch (e) {
      console.error(`unconfirmed-cleanup ${label} purge error:`, e?.message || e);
      return null;
    }
  };
  return {
    admin_sessions_purged:  await run('admin_sessions', spentLogins('admin_sessions')),
    member_logins_purged:   await run('member_login_sessions', spentLogins('member_login_sessions')),
    rate_limits_purged:     await run('rate_limits', supabase
      .from('rate_limits')
      .delete()
      .lt('window_start', new Date(now - RATE_LIMIT_KEEP_DAYS * DAY_MS).toISOString())
      .select('ip_hash')),
  };
}
