// lib/email.js
// Shared transactional-email sender for the Cloudflare Pages Functions.
//
// Extracted from functions/api/pledge.js so both the pledge double-opt-in flow
// and the admin magic-link login (functions/api/admin/*) send mail through one
// implementation. Three backends are tried in order, falling through on failure:
//   1. Gmail API via OAuth refresh token (GMAIL_CLIENT_ID / _SECRET /
//      _REFRESH_TOKEN / _FROM_ADDRESS). Preferred: no password login, so
//      nothing for Google's login risk checks to refuse. Set up on the
//      Workspace account with an *Internal* OAuth app, whose refresh token
//      doesn't expire (docs/gmail-confirmation-setup.md). On a personal Gmail
//      account an unverified app's token expires after 7 days — use SMTP there.
//   2. Gmail SMTP + App Password (GMAIL_USER / GMAIL_APP_PASSWORD). Each send
//      is a fresh password login from a Cloudflare address, which Google
//      intermittently refuses ("5.7.8 Username and Password not accepted"), so
//      it's the backup.
//   3. Resend (RESEND_API_KEY) — needs a verified domain, not a Gmail address.
// If none are configured, sendEmail() returns false and callers degrade
// gracefully (see docs and each caller for the fallback behaviour).

// Origin to build emailed links from. The production deployment is reachable at
// both the custom domain and asva-scorecard.pages.dev; links to free *.pages.dev
// hosts are a strong phishing signal to spam filters, so production mail always
// links to the custom domain. Preview deployments and local dev keep their own
// origin so their links still point back at the build being tested.
const PRODUCTION_PAGES_HOST = 'asva-scorecard.pages.dev';
const CANONICAL_ORIGIN      = 'https://aisafetyvoteralliance.co.uk';

export function emailLinkOrigin(request) {
  const url = new URL(request.url);
  return url.hostname === PRODUCTION_PAGES_HOST ? CANONICAL_ORIGIN : url.origin;
}

export function escapeHTML(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// ── Gmail SMTP sender (App Password) ──────────────────────────────────────────
// Speaks raw SMTP over an implicit-TLS TCP socket to smtp.gmail.com:465,
// authenticating with AUTH LOGIN using a Google Account "App Password" (not the
// account's real password). Requires the Cloudflare TCP Sockets runtime API
// (`cloudflare:sockets`), available in Workers/Pages Functions — imported
// dynamically so a platform without it degrades to "unavailable" instead of
// crashing the whole module at load time.

// btoa() only handles Latin1 — encode UTF-8 bytes first so names/subjects with
// non-ASCII characters (e.g. accented names) don't corrupt the message.
function base64EncodeUTF8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

// Plain-text rendering of an email's HTML body. HTML-only messages are a common
// spam signal (SpamAssassin's MIME_HTML_ONLY, and Outlook/Yahoo filters weigh it
// too), so every send carries this as a text/plain alternative. Links keep their
// URL ("Confirm my email: https://...") since a button means nothing in text.
export function htmlToText(html) {
  return String(html ?? '')
    // Hidden scanner-trap link (lib/comms-templates.js trapLinkHTML): never
    // shown to people, so it must not appear in the text version either.
    .replace(/<!--TRAP-->[\s\S]*?<!--\/TRAP-->/g, '')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const text = label.replace(/<[^>]+>/g, '').trim();
      const bare = href.replace(/^https?:\/\//, '').replace(/\/$/, '');
      return text && text !== href && text !== bare ? `${text}: ${href}` : href;
    })
    .replace(/\s+/g, ' ') // source line breaks mean nothing in HTML
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Quoted-printable body (RFC 2045 §6.7). Plain-English text stays readable in
// the raw message: base64-encoding text that doesn't need it is a mild spam
// signal (SpamAssassin's MIME_BASE64_TEXT). Non-ASCII bytes and "=" become =XX,
// and lines are soft-wrapped at 76 columns, so every line stays well under
// SMTP's 998-character limit whatever the template contains.
function quotedPrintableBody(str) {
  const hex = b => '=' + b.toString(16).toUpperCase().padStart(2, '0');
  return String(str ?? '').replace(/\r\n|\r/g, '\n').split('\n').map(line => {
    const bytes = new TextEncoder().encode(line);
    const tokens = [];
    bytes.forEach((b, i) => {
      const last = i === bytes.length - 1;
      if ((b === 0x20 || b === 0x09) && last) tokens.push(hex(b)); // trailing whitespace
      else if (b === 0x20 || b === 0x09 || (b >= 33 && b <= 126 && b !== 61)) tokens.push(String.fromCharCode(b));
      else tokens.push(hex(b));
    });
    // A leading "." would need SMTP dot-stuffing; encoding it avoids relying on that.
    if (tokens[0] === '.') tokens[0] = '=2E';
    const out = [];
    let cur = '';
    for (const t of tokens) {
      if (cur.length + t.length > 75) { out.push(cur + '='); cur = ''; }
      cur += t;
    }
    out.push(cur);
    return out.join('\r\n');
  }).join('\r\n');
}

// Subjects are only encoded when they contain non-ASCII characters; a plain
// ASCII subject wrapped in =?UTF-8?B?…?= looks like obfuscation to filters.
function encodeSubject(subject) {
  return /^[\x20-\x7E]*$/.test(subject) ? subject : `=?UTF-8?B?${base64EncodeUTF8(subject)}?=`;
}

// Templates are HTML fragments. Wrap them in a complete document so the email
// arrives as a normal HTML page (Gmail otherwise prepends a bare <meta> tag).
function wrapHTMLDocument(html) {
  if (/<html[\s>]/i.test(html)) return html;
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n</head>\n' +
    `<body>\n${html}\n</body>\n</html>`;
}

// Full RFC 5322 message: multipart/alternative (text + HTML), plus the Date and
// Message-ID headers spam filters expect from a well-behaved sender.
function buildMimeMessage(fromAddress, to, subject, html) {
  const boundary = 'asva-' + crypto.randomUUID();
  const domain = fromAddress.split('@')[1] || 'localhost';
  return [
    `From: ASVA <${fromAddress}>`,
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintableBody(htmlToText(html)),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintableBody(wrapHTMLDocument(html)),
    `--${boundary}--`,
  ].join('\r\n');
}

// SMTP DATA framing: any line beginning with "." must be escaped to ".." or the
// server reads it as the end-of-message marker.
function smtpDotStuff(text) {
  return text.split('\r\n').map(line => (line.startsWith('.') ? '.' + line : line)).join('\r\n');
}

// Buffers arbitrary-sized reads from the socket into complete CRLF-terminated
// lines — a raw stream reader has no framing of its own, and SMTP responses can
// arrive split across TCP segments or bundled together.
function makeLineReader(readableStream) {
  const reader = readableStream.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  return {
    async readLine() {
      for (;;) {
        const idx = buf.indexOf('\r\n');
        if (idx !== -1) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          return line;
        }
        const { value, done } = await reader.read();
        if (done) return null;
        buf += decoder.decode(value, { stream: true });
      }
    },
    release() { try { reader.releaseLock(); } catch { /* already released */ } },
  };
}

function makeLineWriter(writableStream) {
  const writer = writableStream.getWriter();
  const encoder = new TextEncoder();
  return {
    async writeLine(line) { await writer.write(encoder.encode(line + '\r\n')); },
    release() { try { writer.releaseLock(); } catch { /* already released */ } },
  };
}

// Reads one (possibly multi-line) SMTP response: continuation lines have a "-"
// as the 4th character ("250-..."), the final line has a space ("250 ...").
async function readSmtpResponse(lineReader) {
  let code = null;
  const messageLines = [];
  for (;;) {
    const line = await lineReader.readLine();
    if (line === null) throw new Error('SMTP connection closed unexpectedly');
    const m = /^(\d{3})([ -])(.*)$/.exec(line);
    if (!m) throw new Error('Unexpected SMTP response line: ' + line);
    code = parseInt(m[1], 10);
    messageLines.push(m[3]);
    if (m[2] === ' ') break;
  }
  return { code, text: messageLines.join('\n') };
}

// Gmail sometimes refuses the login itself ("5.7.8 Username and Password not
// accepted") for one connection while the same App Password works for the
// next — seen on the live site, where some sign-ups' emails failed this way
// while emails minutes either side went out. Most likely Google distrusting
// the particular Cloudflare address a connection comes from. So retry a
// failure with a fresh connection, but only if it happened before the message
// itself was handed over (DATA), so a retry can never send someone two emails.
const SMTP_ATTEMPTS = 3;

async function sendViaGmailSMTP(gmailUser, appPassword, to, subject, html) {
  const errors = [];
  for (let i = 1; i <= SMTP_ATTEMPTS; i++) {
    const r = await sendViaGmailSMTPOnce(gmailUser, appPassword, to, subject, html);
    if (r === true) return true;
    errors.push(r.error);
    if (!r.retryable) break;
    if (i < SMTP_ATTEMPTS) await new Promise(res => setTimeout(res, 500 * i));
  }
  return errors.length > 1 ? `${errors.length} tries: ${errors.join(' / ')}` : errors[0];
}

async function sendViaGmailSMTPOnce(gmailUser, appPassword, to, subject, html) {
  let connect;
  try {
    ({ connect } = await import('cloudflare:sockets'));
  } catch {
    console.error('SMTP sender unavailable: cloudflare:sockets not present in this runtime');
    return { error: 'cloudflare:sockets not available in this runtime', retryable: false };
  }

  // Header values are caller-influenced (to = a form email field) — strip CR/LF
  // defensively even though upstream validation already rejects whitespace in
  // the address, since this is a raw-protocol writer.
  const safeTo      = String(to).replace(/[\r\n]/g, '');
  const safeSubject = String(subject).replace(/[\r\n]/g, '');

  const message = smtpDotStuff(buildMimeMessage(gmailUser, safeTo, safeSubject, html));

  const TIMEOUT_MS = 10000;
  let socket, lineReader, lineWriter;
  let messageHandedOver = false; // past this point a retry could send twice
  let accepted = false;          // Gmail took the message: it's sent
  const withTimeout = promise => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('SMTP timed out')), TIMEOUT_MS)),
  ]);

  try {
    await withTimeout((async () => {
      socket = connect(
        { hostname: 'smtp.gmail.com', port: 465 },
        { secureTransport: 'on', allowHalfOpen: false }
      );
      lineReader = makeLineReader(socket.readable);
      lineWriter = makeLineWriter(socket.writable);

      let res = await readSmtpResponse(lineReader);
      if (res.code !== 220) throw new Error('No greeting from SMTP server: ' + res.text);

      // Introduce ourselves as the sender's own domain: this name is recorded in
      // the message's first Received header, and a mismatch with From reads badly.
      await lineWriter.writeLine(`EHLO ${gmailUser.split('@')[1] || 'localhost'}`);
      res = await readSmtpResponse(lineReader);
      if (res.code !== 250) throw new Error('EHLO rejected: ' + res.text);

      await lineWriter.writeLine('AUTH LOGIN');
      res = await readSmtpResponse(lineReader);
      if (res.code !== 334) throw new Error('AUTH LOGIN not accepted: ' + res.text);

      await lineWriter.writeLine(base64EncodeUTF8(gmailUser));
      res = await readSmtpResponse(lineReader);
      if (res.code !== 334) throw new Error('Username rejected: ' + res.text);

      await lineWriter.writeLine(base64EncodeUTF8(appPassword));
      res = await readSmtpResponse(lineReader);
      if (res.code !== 235) throw new Error('Authentication failed — check the App Password: ' + res.text);

      await lineWriter.writeLine(`MAIL FROM:<${gmailUser}>`);
      res = await readSmtpResponse(lineReader);
      if (res.code !== 250) throw new Error('MAIL FROM rejected: ' + res.text);

      await lineWriter.writeLine(`RCPT TO:<${safeTo}>`);
      res = await readSmtpResponse(lineReader);
      if (res.code !== 250 && res.code !== 251) throw new Error('RCPT TO rejected: ' + res.text);

      await lineWriter.writeLine('DATA');
      res = await readSmtpResponse(lineReader);
      if (res.code !== 354) throw new Error('DATA not accepted: ' + res.text);

      messageHandedOver = true;
      await lineWriter.writeLine(message + '\r\n.');
      res = await readSmtpResponse(lineReader);
      if (res.code !== 250) throw new Error('Message not accepted: ' + res.text);
      accepted = true;

      await lineWriter.writeLine('QUIT');
    })());
    return true;
  } catch (e) {
    if (accepted) return true; // only the goodbye failed; the email went
    console.error('Gmail SMTP send failed:', e.message || e);
    return { error: String(e?.message || e), retryable: !messageHandedOver };
  } finally {
    try { lineReader?.release(); } catch { /* ignore */ }
    try { lineWriter?.release(); } catch { /* ignore */ }
    try { await socket?.close(); } catch { /* ignore — already closed or never opened */ }
  }
}

// ── Gmail API sender (OAuth) — see the header comment for the 7-day refresh-token
// caveat that makes the SMTP sender above the preferred path. Exchanges the
// long-lived refresh token for a short-lived access token on every send
// (Functions are stateless), then calls users.messages.send.

async function getGmailAccessToken(clientId, clientSecret, refreshToken) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type:    'refresh_token',
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error('Gmail token refresh error:', res.status, text);
    return { error: `token refresh ${res.status}: ${text}` };
  }
  const data = await res.json();
  return data.access_token ? { token: data.access_token } : { error: 'token refresh returned no access token' };
}

function base64urlEncodeUTF8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sendViaGmail(clientId, clientSecret, refreshToken, fromAddress, to, subject, html) {
  let accessToken;
  try {
    const t = await getGmailAccessToken(clientId, clientSecret, refreshToken);
    if (t.error) return t.error;
    accessToken = t.token;
  } catch (e) {
    console.error('Gmail token refresh request failed:', e);
    return 'token refresh request failed: ' + String(e?.message || e);
  }

  const message = buildMimeMessage(fromAddress, to, subject, html);

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: base64urlEncodeUTF8(message) }),
    });
    if (res.ok) return true;
    const text = await res.text();
    console.error('Gmail send error:', res.status, text);
    return `${res.status}: ${text}`;
  } catch (e) {
    console.error('Gmail send request failed:', e);
    return String(e?.message || e);
  }
}

async function sendViaResend(resendKey, from, to, subject, html) {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html, text: htmlToText(html) }),
    });
    if (res.ok) return true;
    const text = await res.text();
    console.error('Resend error:', res.status, text);
    return `${res.status}: ${text}`;
  } catch (e) {
    console.error('Resend request failed:', e);
    return String(e?.message || e);
  }
}

// Each sender above returns true on success, or a short string saying why it
// failed. sendEmailDetailed() tries each configured backend in order — OAuth
// Gmail API, then SMTP, then Resend — falling through on failure, and returns
// { ok, error }: error (only when ok is false) names every backend tried and
// why it failed, so a caller can record it (see functions/api/pledge.js).
export async function sendEmailDetailed(env, to, subject, html) {
  const errors = [];
  const attempt = async (name, fn) => {
    let r;
    try { r = await fn(); } catch (e) { r = String(e?.message || e); }
    if (r === true) return true;
    errors.push(`${name}: ${r || 'failed'}`);
    console.error(`${name} send failed — trying next configured backend`);
    return false;
  };

  const gmailClientId     = (env.GMAIL_CLIENT_ID || '').trim();
  const gmailClientSecret = (env.GMAIL_CLIENT_SECRET || '').trim();
  const gmailRefreshToken = (env.GMAIL_REFRESH_TOKEN || '').trim();
  const gmailFrom         = (env.GMAIL_FROM_ADDRESS || '').trim();
  if (gmailClientId && gmailClientSecret && gmailRefreshToken && gmailFrom &&
      await attempt('Gmail API', () => sendViaGmail(gmailClientId, gmailClientSecret, gmailRefreshToken, gmailFrom, to, subject, html))) {
    return { ok: true };
  }

  const gmailUser        = (env.GMAIL_USER || '').trim();
  const gmailAppPassword = (env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''); // Google displays it space-separated
  if (gmailUser && gmailAppPassword &&
      await attempt('Gmail SMTP', () => sendViaGmailSMTP(gmailUser, gmailAppPassword, to, subject, html))) {
    return { ok: true };
  }

  const resendKey = (env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    const emailFrom = (env.EMAIL_FROM || 'ASVA <onboarding@resend.dev>').trim();
    if (await attempt('Resend', () => sendViaResend(resendKey, emailFrom, to, subject, html))) return { ok: true };
  }

  if (!errors.length) errors.push('no email sender configured');
  return { ok: false, error: errors.join(' | ') };
}

// Same as sendEmailDetailed, returning just true/false.
export async function sendEmail(env, to, subject, html) {
  return (await sendEmailDetailed(env, to, subject, html)).ok;
}

// Admin health check for the Gmail API sender (functions/api/admin/email-check.js).
// Never returns a secret: only whether each variable is set, whether it has
// the expected shape, and Google's answer to a token refresh. Sends no email.
export async function checkGmailApi(env) {
  const v = name => (env[name] || '').trim();
  const shape = {
    GMAIL_CLIENT_ID:     s => s.endsWith('.apps.googleusercontent.com'),
    GMAIL_CLIENT_SECRET: s => s.length >= 20 && !/["'\s]/.test(s),
    GMAIL_REFRESH_TOKEN: s => s.startsWith('1//') && !/["'\s]/.test(s),
    GMAIL_FROM_ADDRESS:  s => /^[^\s@"']+@[^\s@"']+$/.test(s),
  };
  const variables = {};
  for (const [name, ok] of Object.entries(shape)) {
    const val = v(name);
    variables[name] = !val ? 'missing' : ok(val) ? 'set, looks right' : 'set, but looks wrong';
  }
  const result = { variables, from_address: v('GMAIL_FROM_ADDRESS') || null };
  if (Object.values(variables).includes('missing')) {
    result.token_refresh = 'skipped: a variable is missing, so the Gmail API route is never tried';
    return result;
  }
  try {
    const t = await getGmailAccessToken(v('GMAIL_CLIENT_ID'), v('GMAIL_CLIENT_SECRET'), v('GMAIL_REFRESH_TOKEN'));
    result.token_refresh = t.token ? 'ok' : `failed: ${t.error}`;
  } catch (e) {
    result.token_refresh = `failed: ${String(e?.message || e)}`;
  }
  return result;
}

// True when at least one sender backend is fully configured. Logs which vars
// were detected (booleans only, never values) so Cloudflare's Functions logs
// show exactly why email is/isn't sending on a given deployment.
export function confirmationEnabled(env) {
  const hasGmailUser    = !!(env.GMAIL_USER || '').trim();
  const hasGmailAppPass = !!(env.GMAIL_APP_PASSWORD || '').trim();
  const hasSmtp = hasGmailUser && hasGmailAppPass;
  const hasGmailApi = !!((env.GMAIL_CLIENT_ID || '').trim() && (env.GMAIL_CLIENT_SECRET || '').trim() &&
                          (env.GMAIL_REFRESH_TOKEN || '').trim() && (env.GMAIL_FROM_ADDRESS || '').trim());
  const hasResend = !!(env.RESEND_API_KEY || '').trim();
  console.log('email sender check:', {
    GMAIL_USER: hasGmailUser, GMAIL_APP_PASSWORD: hasGmailAppPass, hasSmtp, hasGmailApi, hasResend,
  });
  return hasSmtp || hasGmailApi || hasResend;
}
