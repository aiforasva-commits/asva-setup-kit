// functions/api/admin/verify.js
// The destination of the emailed admin magic link. Two steps (see
// lib/magic-link-page.js), so a mail scanner opening the link can't use it up
// or end up holding the session:
//
//   GET  /api/admin/verify?token=<magic_token>
//        Changes nothing: a page with a "Sign in" button that POSTs the token.
//   POST /api/admin/verify   (form field `token`)
//        Activates the matching, unexpired, not-yet-used admin_sessions row,
//        sets its 8-hour session window, drops the session_token into an
//        HttpOnly cookie, and redirects to /goldenpath.html.
//
// Bad/expired/used tokens redirect to /goldenpath.html?login=invalid|expired.

import { makeSupabase, sessionCookie, SESSION_TTL_MS } from '../../../lib/admin-auth.js';
import { signInPage, postedToken } from '../../../lib/magic-link-page.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  // 303 so the browser follows the POST with a GET.
  const redirect = (query, cookie) => {
    const headers = { Location: `${url.origin}/goldenpath.html${query}`, 'Cache-Control': 'no-store' };
    if (cookie) headers['Set-Cookie'] = cookie;
    return new Response(null, { status: 303, headers });
  };
  const method = context.request.method;

  if (method === 'GET' || method === 'HEAD') {
    const token = (url.searchParams.get('token') || '').trim();
    if (!token || token.length > 200) return redirect('?login=invalid');
    return signInPage({
      action: '/api/admin/verify',
      token,
      heading: 'Sign in to Golden Path',
      text: 'Press the button to finish signing in. The link works once and expires 15 minutes after it was sent.',
      button: 'Sign in',
    });
  }

  if (method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { 'Content-Type': 'application/json' },
    });
  }

  const token = await postedToken(context.request);
  if (!token || token.length > 200) return redirect('?login=invalid');

  const supabase = makeSupabase(context.env);
  if (!supabase) return redirect('?login=error');

  try {
    const { data: row, error } = await supabase
      .from('admin_sessions')
      .select('id, session_token, activated, magic_expires_at')
      .eq('magic_token', token)
      .maybeSingle();

    if (error) throw error;
    if (!row) return redirect('?login=invalid');
    if (row.activated) return redirect('?login=invalid');             // single-use
    if (new Date(row.magic_expires_at) < new Date()) return redirect('?login=expired');

    // Guarded on activated = false, so two concurrent POSTs can't both win.
    const sessionExpires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const { data: claimed, error: updateError } = await supabase
      .from('admin_sessions')
      .update({ activated: true, session_expires_at: sessionExpires })
      .eq('id', row.id)
      .eq('activated', false)
      .select('id');
    if (updateError) throw updateError;
    if (!claimed || !claimed.length) return redirect('?login=invalid');

    return redirect('', sessionCookie(row.session_token, Math.floor(SESSION_TTL_MS / 1000)));
  } catch (e) {
    console.error('admin verify error:', e.message || e);
    return redirect('?login=error');
  }
}
