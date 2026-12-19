// functions/api/admin/email-check.js
// GET /api/admin/email-check  (admin session cookie required)
// Checks the Gmail API sender's settings without sending anything: which of
// its four variables are set (never their values) and Google's answer to a
// token refresh. Open it in the browser while logged in to the review page.

import { requireAdmin, json } from '../../../lib/admin-auth.js';
import { checkGmailApi } from '../../../lib/email.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const session = await requireAdmin(context);
  if (!session) return json({ error: 'Unauthorized: log in to the review page first' }, 401);
  return json(await checkGmailApi(context.env), 200, { 'Cache-Control': 'no-store' });
}
