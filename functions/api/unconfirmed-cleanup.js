// functions/api/unconfirmed-cleanup.js
// POST /api/unconfirmed-cleanup           — remind, delete and expire (the daily job)
// POST /api/unconfirmed-cleanup?dry_run=1 — counts only; nothing sent or changed
// GET  /api/unconfirmed-cleanup           — same as dry_run
//
// Keeps unconfirmed sign-ups from sitting in the members table forever:
//   1. Remind: an unconfirmed sign-up whose confirmation email went out more
//      than REMIND_AFTER_DAYS ago, and that hasn't been reminded in this
//      window, gets one reminder with the same confirm link.
//   2. Delete: an unconfirmed sign-up reminded more than DELETE_AFTER_DAYS ago
//      is deleted outright — the whole row, which is everything they submitted.
//      Nothing is ever deleted without a reminder having actually been sent.
//   3. Expire edits: a confirmed member's unconfirmed detail edit
//      (pending_update) older than the full window is discarded. The member
//      themselves is never touched.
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
// Each reminder costs two subrequests (send + stamp), so one call handles at
// most MAX_REMINDERS_PER_CALL to stay inside the Functions subrequest limit;
// `remaining_reminders` tells the caller to call again.

import { requireAdmin, agentSecretOk, makeSupabase, json } from '../../lib/admin-auth.js';
import { sendEmail, confirmationEnabled } from '../../lib/email.js';
import { SUBJECTS, confirmReminderEmailHTML } from '../../lib/comms-templates.js';

const REMIND_AFTER_DAYS      = 2;
const DELETE_AFTER_DAYS      = 5;   // counted from the reminder
const MAX_REMINDERS_PER_CALL = 20;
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

  // Without a sender there can be no reminder, so nothing may be deleted either.
  if (!confirmationEnabled(env)) {
    return json({ dry_run: dryRun, skipped: 'No email sender configured; nothing reminded or deleted.' });
  }

  const now = Date.now();
  const remindCutoff = new Date(now - REMIND_AFTER_DAYS * DAY_MS).toISOString();

  const { data: rows, error } = await supabase
    .from('members')
    .select('id, first_name, email, confirm_token, confirm_sent_at, confirm_reminder_sent_at')
    .eq('confirmed', false)
    .lt('confirm_sent_at', remindCutoff)
    .order('confirm_sent_at', { ascending: true })
    .limit(5000);

  if (error) {
    console.error('unconfirmed-cleanup select error:', error.message || error);
    return json({ error: 'Failed to read members — has supabase/confirm_reminder.sql been run?' }, 500);
  }

  const remindedThisWindow = m =>
    m.confirm_reminder_sent_at && new Date(m.confirm_reminder_sent_at) >= new Date(m.confirm_sent_at);

  const toRemind = (rows || []).filter(m => !remindedThisWindow(m) && m.email && m.confirm_token);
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
      to_remind: toRemind.length,
      to_delete: toDelete.length,
      edits_to_expire: editErr ? null : editCount,
    }, 200, { 'Cache-Control': 'no-store' });
  }

  // 1. Remind — stamp only after a successful send, so a failed send is retried
  //    tomorrow and the deletion clock never starts without a reminder.
  const origin = new URL(request.url).origin;
  const deadline = formatDeadline(new Date(now + DELETE_AFTER_DAYS * DAY_MS), env.SITE_TIME_ZONE || 'UTC');
  let reminded = 0, reminderFailures = 0;
  for (const m of toRemind.slice(0, MAX_REMINDERS_PER_CALL)) {
    const ok = await sendEmail(
      env, m.email, SUBJECTS.signupReminder,
      confirmReminderEmailHTML(
        m.first_name, `${origin}/api/confirm?token=${m.confirm_token}`, deadline)
    );
    if (!ok) { reminderFailures++; continue; }
    const { error: stampErr } = await supabase
      .from('members')
      .update({ confirm_reminder_sent_at: new Date().toISOString() })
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
    reminded,
    reminder_failures: reminderFailures,
    remaining_reminders: Math.max(0, toRemind.length - MAX_REMINDERS_PER_CALL),
    deleted,
    edits_expired: expired ? expired.length : 0,
  };
  console.log('unconfirmed-cleanup:', result);
  return json(result, 200, { 'Cache-Control': 'no-store' });
}
