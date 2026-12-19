// functions/api/partners/export-controlai.js
// POST /api/partners/export-controlai           — run the weekly export (used by the cron)
// GET  /api/partners/export-controlai?dry_run=1  — preview the batch without writing/sending/stamping
//
// ControlAI's own channel: unlike export.js (PauseAI, monthly, by email),
// ControlAI asked for a shared Drive folder updated weekly instead. Overwrites
// the content of the pre-existing file GOOGLE_DRIVE_CONTROLAI_FILE_ID (inside
// GOOGLE_DRIVE_CONTROLAI_FOLDER_ID — see lib/google-drive.js for why it's an
// update rather than a fresh file each run) with a CSV of the NEW opted-in
// members since the last run (confirmed, opted in to AI safety news, and
// controlai_exported_at IS NULL — see supabase/controlai_export.sql), then
// emails the partner a short heads-up with the count. Tracked independently of
// partner_exported_at so PauseAI's monthly export is unaffected by this
// running every week.
//
// Auth:
//   • Run (POST): Authorization: Bearer <AGENT_INGEST_SECRET> (the scheduled
//     job) or a valid admin session cookie (a manual run from /goldenpath.html).
//   • Dry-run preview: admin session ONLY — it returns the member CSV, and the
//     agent secret is also held by the Claude Code research environment (see
//     export.js for the reasoning).

import { requireAdmin, agentSecretOk, makeSupabase, json } from '../../../lib/admin-auth.js';
import { sendEmail, confirmationEnabled } from '../../../lib/email.js';
import { partnerExportCsv, controlaiNotifySubject, controlaiNotifyHTML } from '../../../lib/comms-templates.js';
import { writeCsvToDriveFile, driveConfigured } from '../../../lib/google-drive.js';

const OPTED_IN = 'urgent_and_updates';   // the "send me AI safety news" contact pref
const MAX_BATCH = 5000;                   // safety cap; weekly volumes are far smaller

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  if (method !== 'POST' && method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const url = new URL(request.url);
  const dryRun = url.searchParams.get('dry_run') === '1' || method === 'GET';

  // The preview returns member PII, so only an admin session may see it; the
  // agent secret is accepted for a real run only (see header).
  const isAdmin = (await requireAdmin(context)) != null;
  const authed = isAdmin || (!dryRun && agentSecretOk(context));
  if (!authed) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);
  // Lets a manual run write to Drive and stamp members without emailing the partner —
  // e.g. to inspect the folder's contents before the first real notification
  // goes out. The scheduled weekly job never sets this.
  const skipNotify = url.searchParams.get('skip_notify') === '1';

  const { data: members, error } = await supabase
    .from('members')
    .select('id, first_name, last_name, email, confirmed_at, signed_at')
    .eq('confirmed', true)
    .eq('contact_pref', OPTED_IN)
    .is('controlai_exported_at', null)
    .order('signed_at', { ascending: true })
    .limit(MAX_BATCH);

  if (error) {
    console.error('controlai export select error:', error.message || error);
    return json({ error: 'Failed to read members' }, 500);
  }

  const batch = members || [];
  const csv = partnerExportCsv(batch);
  const folderId = (env.GOOGLE_DRIVE_CONTROLAI_FOLDER_ID || '').trim();

  if (dryRun) {
    return json({ dry_run: true, count: batch.length, folder_id: folderId || null, file_id: (env.GOOGLE_DRIVE_CONTROLAI_FILE_ID || '').trim() || null, csv }, 200, { 'Cache-Control': 'no-store' });
  }

  // Nothing new → leave last week's file as-is, no email, no stamp.
  if (batch.length === 0) return json({ sent: false, count: 0, reason: 'no new members' });

  const fileId = (env.GOOGLE_DRIVE_CONTROLAI_FILE_ID || '').trim();
  if (!fileId) return json({ error: 'No target file configured. Set GOOGLE_DRIVE_CONTROLAI_FILE_ID.' }, 501);
  if (!driveConfigured(env)) return json({ error: 'Drive not configured. Set GOOGLE_SERVICE_ACCOUNT_JSON.' }, 501);

  const dateLabel = new Date().toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London',
  });
  const folderUrl = folderId
    ? `https://drive.google.com/drive/folders/${folderId}`
    : `https://drive.google.com/file/d/${fileId}`;

  const driveResult = await writeCsvToDriveFile(env, fileId, csv);
  if (!driveResult.ok) {
    // Leave the batch unstamped so the next run retries the write.
    console.error('controlai export: Drive write failed — not stamping', driveResult.error);
    return json({ sent: false, count: batch.length, error: driveResult.error }, 502);
  }

  // Written — stamp now. The folder is the source of truth for this channel,
  // so a failed/misconfigured notification email below must not cause the same
  // batch to be re-written (and the partner re-notified) next run.
  const now = new Date().toISOString();
  const ids = batch.map(m => m.id);
  const { error: stampError } = await supabase
    .from('members')
    .update({ controlai_exported_at: now })
    .in('id', ids);

  if (stampError) {
    console.error('controlai export: written but FAILED to stamp — batch may re-write next run:', stampError.message || stampError);
    return json({ sent: true, count: batch.length, folder_url: folderUrl, warning: 'Written but failed to record export; may re-write next run' }, 200);
  }

  // Notification email is best-effort — the partner can always just check the folder.
  const notifyTo = (env.CONTROLAI_NOTIFY_EMAIL || '').trim();
  let notified = false;
  if (!skipNotify && notifyTo && confirmationEnabled(env)) {
    try {
      notified = await sendEmail(env, notifyTo, controlaiNotifySubject(batch.length, dateLabel), controlaiNotifyHTML(batch.length, dateLabel, folderUrl));
    } catch (e) {
      console.error('controlai export: notify email threw:', e?.message || e);
    }
  }

  return json({ sent: true, count: batch.length, folder_url: folderUrl, notified, notify_skipped: skipNotify }, 200, { 'Cache-Control': 'no-store' });
}
