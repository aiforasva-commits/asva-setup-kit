// lib/magic-link-page.js
// Two-step sign-in for the emailed magic links (/api/admin/verify and
// /api/member/verify), on the same idea as functions/api/confirm.js:
//
//   GET  …/verify?token=…  changes NOTHING. It returns a small page with a
//        "Sign in" button. Mail scanners (Microsoft Safe Links, corporate and
//        university gateways) open links in emails but don't press buttons,
//        so they can no longer use the link up or end up holding the session.
//   POST …/verify          (the button; form field `token`) is the only
//        thing that activates the session and sets the cookie.

import { escapeHTML } from './email.js';

export function signInPage({ action, token, heading, text, button }) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHTML(heading)} · AI Safety Voter Alliance</title>
<style>
  html { -webkit-tap-highlight-color: transparent; }
  body { margin: 0; padding: 16px; box-sizing: border-box; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f4f6fb; color: #1b2440; }
  main { background: #fff; border-radius: 14px; padding: 32px 28px; max-width: 380px; width: 100%; box-sizing: border-box;
         box-shadow: 0 4px 24px rgba(20, 30, 60, .08); text-align: center; }
  h1 { font-size: 22px; margin: 0 0 10px; }
  p { margin: 0 0 22px; line-height: 1.5; color: #4a5470; }
  button { font: inherit; font-weight: 600; font-size: 16px; color: #fff; background: #1a6ef5; border: 0;
           border-radius: 10px; padding: 13px 28px; cursor: pointer; width: 100%; }
  button:focus-visible { outline: 3px solid #9cc1ff; outline-offset: 2px; }
</style>
</head>
<body>
<main>
  <h1>${escapeHTML(heading)}</h1>
  <p>${escapeHTML(text)}</p>
  <form method="post" action="${escapeHTML(action)}">
    <input type="hidden" name="token" value="${escapeHTML(token)}">
    <button type="submit">${escapeHTML(button)}</button>
  </form>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // Not no-referrer: that would make the form's POST carry Origin: null.
      'Referrer-Policy': 'same-origin',
      'X-Robots-Tag': 'noindex',
      // _headers doesn't reach Function responses: never let another site
      // frame the button.
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
    },
  });
}

// The token from the sign-in button's form POST, or '' if there isn't one.
// Refuses a POST that says it came from another site (Origin header), so
// another site can't sign a visitor in to a session of its choosing.
export async function postedToken(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return '';
  try {
    const form = await request.formData();
    return String(form.get('token') || '').trim();
  } catch {
    return '';
  }
}
