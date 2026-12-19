// functions/api/member/verify.js
// The destination of the emailed member magic link. Two steps (see
// lib/magic-link-page.js), so a mail scanner opening the link can't use it up
// or end up holding the session:
//
//   GET  /api/member/verify?token=<magic_token>
//        Changes nothing: a page with a "Sign in" button that POSTs the token.
//   POST /api/member/verify   (form field `token`)
//        Activates the matching, unexpired, not-yet-used member_login_sessions
//        row, sets its session window, drops the session_token into an
//        HttpOnly cookie, and redirects back to /scorecard.html — deep-linked
//        to the constituency/MP the member started from (if any) so the card
//        and the edit panel reopen automatically.
//
// Bad/expired/used tokens redirect with memberLogin=invalid|expired|error so
// the page can show a message.

import { makeSupabase, sessionCookie, SESSION_TTL_MS } from '../../../lib/member-auth.js';
import { signInPage, postedToken } from '../../../lib/magic-link-page.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  // 303 so the browser follows the POST with a GET.
  const redirect = (query, cookie) => {
    const headers = { Location: `${url.origin}/scorecard.html${query}`, 'Cache-Control': 'no-store' };
    if (cookie) headers['Set-Cookie'] = cookie;
    return new Response(null, { status: 303, headers });
  };
  const method = context.request.method;

  if (method === 'GET' || method === 'HEAD') {
    const token = (url.searchParams.get('token') || '').trim();
    if (!token || token.length > 200) return redirect('?memberLogin=invalid');
    return signInPage({
      action: '/api/member/verify',
      token,
      heading: 'Sign in to suggest an edit',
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
  if (!token || token.length > 200) return redirect('?memberLogin=invalid');

  const supabase = makeSupabase(context.env);
  if (!supabase) return redirect('?memberLogin=error');

  try {
    const { data: row, error } = await supabase
      .from('member_login_sessions')
      .select('id, session_token, activated, magic_expires_at, return_to_constituency, return_to_mp_name')
      .eq('magic_token', token)
      .maybeSingle();

    if (error) throw error;
    if (!row) return redirect('?memberLogin=invalid');
    if (row.activated) return redirect('?memberLogin=invalid');             // single-use
    if (new Date(row.magic_expires_at) < new Date()) return redirect('?memberLogin=expired');

    // Guarded on activated = false, so two concurrent POSTs can't both win.
    const sessionExpires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const { data: claimed, error: updateError } = await supabase
      .from('member_login_sessions')
      .update({ activated: true, session_expires_at: sessionExpires })
      .eq('id', row.id)
      .eq('activated', false)
      .select('id');
    if (updateError) throw updateError;
    if (!claimed || !claimed.length) return redirect('?memberLogin=invalid');

    const qs = new URLSearchParams({ memberEdit: '1' });
    if (row.return_to_constituency) qs.set('constituency', row.return_to_constituency);
    if (row.return_to_mp_name) qs.set('editMp', row.return_to_mp_name);

    return redirect('?' + qs.toString(), sessionCookie(row.session_token, Math.floor(SESSION_TTL_MS / 1000)));
  } catch (e) {
    console.error('member verify error:', e.message || e);
    return redirect('?memberLogin=error');
  }
}
