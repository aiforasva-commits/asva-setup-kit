// functions/api/pledge.js
// Handles POST requests from pledge.html and writes to the 'members' table in Supabase.
// Credentials stay server-side — never exposed in the browser.

import { createClient } from '@supabase/supabase-js';
import { sendEmailDetailed, confirmationEnabled, emailLinkOrigin } from '../../lib/email.js';
import { confirmationEmailHTML, updateEmailHTML, SUBJECTS } from '../../lib/comms-templates.js';
import { normalizeEmail } from '../../lib/normalize-email.js';
import { emailDomainAcceptsMail } from '../../lib/email-domain-check.js';
import { describeChanges, MEMBER_FIELDS } from '../../lib/member-changes.js';
import { isSource, isFacebookSource } from '../../lib/sources.js';

// ── Rate limiting helpers ─────────────────────────────────────────────────────
const RATE_LIMIT_MAX     = 5;
const RATE_LIMIT_WINDOW  = 10 * 60 * 1000; // 10 minutes in ms

// Event windows: higher per-IP limits while we run a live pledge drive.
// At protests and other in-person events, hundreds of phones share a handful
// of public IPs (mobile carrier-grade NAT, venue Wi-Fi, iCloud Private Relay),
// so the normal 5-per-10-minutes limit would block most of the crowd.
// Turnstile + the honeypot still guard against bots during these windows.
// ADD A WINDOW HERE BEFORE EVERY PROTEST-TYPE EVENT (see CLAUDE.md).
// Times are UTC: UK time is UTC in winter (GMT) and UTC+1 in summer (BST).
const EVENT_RATE_LIMITS = [
  // PauseAI protest, Sat 21 Nov 2026, 11:00–17:00 UK time (GMT)
  { start: '2026-11-21T11:00:00Z', end: '2026-11-21T17:00:00Z', max: 1000 },
];

function currentRateLimitMax(now = Date.now()) {
  for (const w of EVENT_RATE_LIMITS) {
    if (now >= Date.parse(w.start) && now < Date.parse(w.end)) return w.max;
  }
  return RATE_LIMIT_MAX;
}

async function hashIP(ip) {
  const data = new TextEncoder().encode(ip + ':asva-rl');
  const buf  = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Per-address cap on confirmation emails, so naming one person's address over
// and over (from many IPs, or inside an event window) can't flood their inbox
// or use up the sender's daily quota. Same numbers as /api/member/login. Over
// the cap the form still gets the usual answer; nothing is saved or sent.
const EMAIL_LIMIT_MAX    = 5;
const EMAIL_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour

async function hashEmailKey(canonical) {
  const data = new TextEncoder().encode('pledge-email:' + canonical + ':asva-rl');
  const buf  = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Email canonicalisation ────────────────────────────────────────────────────
// normalizeEmail() (lib/normalize-email.js) collapses alias forms of the SAME
// inbox to one value so a person can't be counted as multiple members by
// tweaking their address. The de-dup lookup and the UNIQUE index both key on
// this value; the raw email (as typed) is still stored separately and used
// for the confirmation email, which delivers fine to any of these alias forms.

// ── Server-side constituency backfill ─────────────────────────────────────────
// Address-mode signups derive their constituency in the browser from postcodes.io
// (see pledge.html) and send it as `constituency`. That client lookup is async and
// best-effort: a network hiccup, a submit that races the fetch, or a postcode
// postcodes.io can't map all leave `constituency` empty while address + postcode
// still satisfy server validation — so the member is stored with NO constituency.
// Such a member is invisible to the whole national overview: member-counts.js and
// latest-member.js both key on constituency, and confirmed.html falls back to its
// generic "your constituency" wording. Resolve it here from the postcode so every
// signup that carries a postcode is counted. Uses the SAME postcodes.io field the
// client uses, so the resolved name matches the hex-grid names the overview keys
// on. Fails open (returns null) — a lookup outage must never block a signup.
async function constituencyFromPostcode(postcode) {
  const raw = String(postcode ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!raw) return null;
  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(raw)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.status !== 200 || !data.result) return null;
    return data.result.parliamentary_constituency_2024 || data.result.parliamentary_constituency || null;
  } catch {
    return null;
  }
}

// ── Confirmation emails (double opt-in) ───────────────────────────────────────
// The actual sending (Gmail SMTP → Gmail API → Resend, tried in order) lives in
// lib/email.js and is shared with the admin magic-link login. The templates and
// subjects live in lib/comms-templates.js (the single source of truth the admin
// Communications viewer also renders from). If no sender backend is configured,
// confirmationEnabled() returns false and signups are stored confirmed
// immediately (the original behaviour); see onRequest below.

// A pledge that came from one of our Facebook adverts (source 'fb' or
// 'fb-<advert>'; stored simply as 'fb'): kept with
// the UNCONFIRMED sign-up only, so the email-confirmation page can ask whether
// to tell Meta (supabase/ad_tracking.sql, functions/api/confirm.js,
// meta-pixel.js). Meta's click ID is only kept if it looks like one.
function adFields(body) {
  if (!body || !isFacebookSource(body.source)) return {};
  const id = typeof body.fb_click_id === 'string' ? body.fb_click_id.trim() : '';
  return {
    ad_source:   'fb',
    ad_click_id: id && id.length <= 500 && /^[A-Za-z0-9_.-]+$/.test(id) ? id : null,
  };
}

// The editable member fields from a submitted pledge form. Shared by the initial
// insert, the in-place refresh of an unconfirmed re-signup, and the
// pending_update payload stored for a confirmed member's edit. Absent optional
// fields are set to null so that on update, switching input (e.g. from a typed
// address to a picked constituency) clears the value that no longer applies.
// Email is deliberately excluded — it's the identity key; a changed email is a
// different canonical inbox and therefore a new member, not an edit.
function buildMemberFields(body) {
  return {
    first_name:    String(body.first_name).trim(),
    last_name:     String(body.last_name).trim(),
    pledge_level:  body.pledge_level,
    contact_pref:  body.contact_pref,
    address_line1: body.address_line1 ? String(body.address_line1).trim() : null,
    address_line2: body.address_line2 ? String(body.address_line2).trim() : null,
    city:          body.city ? String(body.city).trim() : null,
    postcode:      body.postcode ? String(body.postcode).trim().toUpperCase() : null,
    constituency:  body.constituency ? String(body.constituency).trim() : null,
  };
}

// Every confirm-link email also carries the hidden scanner-trap link (see
// functions/api/link-check.js), keyed on the same token as the confirm link.
const confirmLink = (origin, token) => `${origin}/api/confirm?token=${token}`;
const trapLink    = (origin, token) => `${origin}/api/link-check?t=${token}`;

function sendConfirmationEmail(env, to, firstName, origin, token) {
  return sendEmailDetailed(env, to, SUBJECTS.signupConfirm,
    confirmationEmailHTML(firstName, confirmLink(origin, token), trapLink(origin, token)));
}

function sendUpdateEmail(env, to, firstName, origin, token, changes) {
  return sendEmailDetailed(env, to, SUBJECTS.detailsUpdate,
    updateEmailHTML(firstName, confirmLink(origin, token), trapLink(origin, token), changes));
}

// Sends a confirm-link email and records the outcome on the member's row
// (supabase/confirm_send_error.sql): on failure, confirm_send_error says which
// site address the form was sent from and why every sender backend failed; on
// success both columns are cleared. A failed send is otherwise only in
// Cloudflare's live log, which isn't kept. Never throws: the sign-up is already
// saved. Returns true if the email went out.
//
// This runs after the response (context.waitUntil), which Cloudflare cuts off
// about 30 seconds later; a slow fall-through between sender backends can take
// that long. So the row is marked as failed BEFORE sending and cleared only
// once the email is out: if the send is cut off, the mark stays and the daily
// cleanup job resends it. With `capped` (the per-address limit was reached)
// nothing is sent and that is recorded instead, so the daily job still sends
// a real sign-up its link.
async function recordSendResult(supabase, memberId, update) {
  try {
    const { error } = await supabase.from('members').update(update).eq('id', memberId);
    if (error) console.error('Could not record email send result — has confirm_send_error.sql been run?', error.message || error);
  } catch (e) {
    console.error('Could not record email send result:', e?.message || e);
  }
}

async function sendAndRecord(supabase, memberId, send, request, { capped = false } = {}) {
  const host = new URL(request.url).hostname;
  const failed = reason => ({
    confirm_send_error: `via ${host}: ${reason}`.slice(0, 2000),
    confirm_send_error_at: new Date().toISOString(),
  });
  if (capped) {
    await recordSendResult(supabase, memberId, failed(`not sent: more than ${EMAIL_LIMIT_MAX} sign-ups for this address in an hour`));
    return false;
  }
  await recordSendResult(supabase, memberId, failed('send started but did not finish (cut off?)'));
  let result;
  try {
    result = await send();
  } catch (e) {
    result = { ok: false, error: String(e?.message || e) };
  }
  const update = result.ok
    ? { confirm_send_error: null, confirm_send_error_at: null }
    : failed(result.error || 'unknown error');
  if (!result.ok) console.error('Confirmation email failed to send:', update.confirm_send_error);
  await recordSendResult(supabase, memberId, update);
  return !!result.ok;
}

// Returns true if the request should be blocked. Fails open on any DB error so
// a Supabase outage never prevents legitimate submissions.
async function isRateLimited(supabase, ipHash, max = currentRateLimitMax(), windowMs = RATE_LIMIT_WINDOW) {
  try {
    const windowStart = new Date(Date.now() - windowMs).toISOString();

    const { data } = await supabase
      .from('rate_limits')
      .select('attempts, window_start')
      .eq('ip_hash', ipHash)
      .maybeSingle();

    if (!data || data.window_start < windowStart) {
      // No record yet, or the window has expired — start a fresh window
      await supabase.from('rate_limits').upsert(
        { ip_hash: ipHash, attempts: 1, window_start: new Date().toISOString() },
        { onConflict: 'ip_hash' }
      );
      return false;
    }

    if (data.attempts >= max) {
      return true; // blocked
    }

    await supabase
      .from('rate_limits')
      .update({ attempts: data.attempts + 1 })
      .eq('ip_hash', ipHash);

    return false;
  } catch {
    return false; // fail open — never block legitimate users due to a DB error
  }
}

export async function onRequest(context) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };

  // Handle CORS preflight
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Only allow POST
  if (context.request.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: corsHeaders }
    );
  }

  // Check env vars
  const supabaseUrl = (context.env.SUPABASE_URL || '').trim();
  const supabaseKey = (context.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!supabaseUrl || !supabaseKey) {
    return new Response(
      JSON.stringify({ error: 'Missing Supabase configuration' }),
      { status: 500, headers: corsHeaders }
    );
  }

  // Parse body
  let body;
  try {
    body = await context.request.json();
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON body' }),
      { status: 400, headers: corsHeaders }
    );
  }

  // ── Honeypot — real users never fill this in ─────────────────────────────
  if (body.website) {
    return new Response(
      JSON.stringify({ error: 'Bad request' }),
      { status: 400, headers: corsHeaders }
    );
  }

  // ── Turnstile verification ────────────────────────────────────────────────
  const turnstileSecret = (context.env.TURNSTILE_SECRET_KEY || '').trim();
  if (turnstileSecret) {
    const token = (body['cf-turnstile-response'] || '').trim();
    if (!token) {
      return new Response(
        JSON.stringify({ error: 'Security check required' }),
        { status: 400, headers: corsHeaders }
      );
    }
    const ip = context.request.headers.get('CF-Connecting-IP') || '';
    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(turnstileSecret)}&response=${encodeURIComponent(token)}&remoteip=${encodeURIComponent(ip)}`,
    });
    const verifyData = await verifyRes.json();
    if (!verifyData.success) {
      return new Response(
        JSON.stringify({ error: 'Security check failed — please try again' }),
        { status: 403, headers: corsHeaders }
      );
    }
  }

  // ── Rate limiting ─────────────────────────────────────────────────────────
  const supabaseForRL = createClient(supabaseUrl, supabaseKey);
  const ip            = context.request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash        = await hashIP(ip);

  if (await isRateLimited(supabaseForRL, ipHash)) {
    return new Response(
      JSON.stringify({ error: 'Too many submissions — please try again later' }),
      { status: 429, headers: corsHeaders }
    );
  }

  // Basic server-side validation
  const { first_name, last_name, email, address_line1, postcode, contact_pref, pledge_level, constituency } = body;
  const hasAddress = address_line1 && postcode;
  const hasConstituency = !!constituency;
  if (!first_name || !last_name || !email || (!hasAddress && !hasConstituency) || !contact_pref || !pledge_level) {
    return new Response(
      JSON.stringify({ error: 'Missing required fields' }),
      { status: 400, headers: corsHeaders }
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return new Response(
      JSON.stringify({ error: 'Invalid email address' }),
      { status: 400, headers: corsHeaders }
    );
  }
  // Control characters (NUL in particular, which Postgres refuses) would make
  // the database write fail on some paths and not others; refuse them for
  // everyone before anything is looked up.
  const textFields = ['first_name', 'last_name', 'email', 'address_line1', 'address_line2', 'city', 'postcode', 'constituency'];
  if (textFields.some(f => body[f] != null && /[\u0000-\u001f\u007f]/.test(String(body[f])))) {
    return new Response(
      JSON.stringify({ error: 'Invalid characters in form' }),
      { status: 400, headers: corsHeaders }
    );
  }
  // Length caps (#59): well above any real name or address; 254 for email is
  // the RFC 5321 limit. Nothing limited them before.
  const MAX_LEN = {
    first_name: 100, last_name: 100, email: 254, address_line1: 200, address_line2: 200,
    city: 100, postcode: 16, constituency: 200,
  };
  for (const [field, max] of Object.entries(MAX_LEN)) {
    if (body[field] != null && String(body[field]).trim().length > max) {
      return new Response(
        JSON.stringify({ error: 'One of the fields is too long' }),
        { status: 400, headers: corsHeaders }
      );
    }
  }
  const validLevels = ['L1', 'L2'];
  if (!validLevels.includes(pledge_level)) {
    return new Response(
      JSON.stringify({ error: 'Invalid pledge level' }),
      { status: 400, headers: corsHeaders }
    );
  }
  const validPrefs = ['urgent_and_updates', 'urgent_only', 'election_only'];
  if (!validPrefs.includes(contact_pref)) {
    return new Response(
      JSON.stringify({ error: 'Invalid contact preference' }),
      { status: 400, headers: corsHeaders }
    );
  }

  // A domain that can't receive mail (a typo such as "gmial.co" or a made-up
  // one) would mean the confirmation link goes nowhere and the signer is lost.
  // Tell them now, while they're still on the form. Depends only on the
  // domain, never on who is a member, so it reveals nothing (#55). If DNS
  // can't be reached the address is accepted (see lib/email-domain-check.js).
  if (!(await emailDomainAcceptsMail(email))) {
    return new Response(
      JSON.stringify({
        error: 'Email domain cannot receive mail',
        field: 'email',
        message: `We couldn’t find “${String(email).trim()}”. Please check your email address.`,
      }),
      { status: 400, headers: corsHeaders }
    );
  }

  // Backfill a missing constituency from the postcode before anything is stored.
  // An address-mode signup can reach here with a postcode but no constituency if
  // the browser's postcodes.io lookup didn't land (see constituencyFromPostcode).
  // Resolving it here — for the initial insert AND the returning-member update
  // paths below, all of which read body.constituency via buildMemberFields — is
  // what keeps such a member from vanishing from the national overview and the
  // personalised confirmation page. Skipped when a constituency is already set.
  if (!constituency && postcode) {
    const resolved = await constituencyFromPostcode(postcode);
    if (resolved) body.constituency = resolved;
  }

  // Every successful submission gets this same answer, whether the address is
  // new, an unconfirmed sign-up, a confirmed member or over the per-address
  // cap, so the form can't be used to find out who is a member (#55). A
  // failed database write is a 500 on every path. Before answering, each path
  // does the same database work (one lookup, one write); email and the source
  // count happen after the response (context.waitUntil). A send failure is
  // recorded on the member's row (sendAndRecord) and the daily cleanup job
  // resends new sign-ups.
  //
  // Double opt-in is active only when a sender backend is configured (Gmail
  // or Resend — see confirmationEnabled). Without one, signups are stored
  // confirmed immediately (the original behaviour) and none of the
  // confirmation columns are touched — so this code is safe to deploy before
  // the SQL migration has been run.
  const emailEnabled = confirmationEnabled(context.env);
  const answer = () => new Response(
    JSON.stringify({ success: true, confirmation_sent: emailEnabled }),
    { status: 200, headers: corsHeaders }
  );
  const later = p => {
    if (context.waitUntil) context.waitUntil(p);
  };

  // Insert into Supabase
  try {
    const supabase = supabaseForRL;
    const siteOrigin     = emailLinkOrigin(context.request);
    const cleanEmail     = email.trim().toLowerCase();
    const canonicalEmail = normalizeEmail(email);

    // Over the per-address cap the submission is still saved as usual; only
    // the email is held back (see sendAndRecord).
    const capped = emailEnabled &&
      await isRateLimited(supabase, await hashEmailKey(canonicalEmail), EMAIL_LIMIT_MAX, EMAIL_LIMIT_WINDOW);

    // De-dup on the canonical form so alias addresses for the same inbox
    // (e.g. sarah@ and sarah+asva@ / s.arah@ on Gmail) resolve to one member.
    const { data: existing } = await supabase
      .from('members')
      .select(emailEnabled ? `id, email, confirmed, confirm_token, ${MEMBER_FIELDS.join(', ')}` : 'id')
      .eq('email_canonical', canonicalEmail)
      .maybeSingle();

    if (existing) {
      const fields = buildMemberFields(body);
      const now    = new Date().toISOString();

      // Unconfirmed re-signup: they aren't counted yet, so refresh their stored
      // details in place and re-send the standard confirmation email. This
      // recovers a lost or undelivered first email and captures any corrections
      // made on the second submission.
      if (emailEnabled && existing.confirmed === false) {
        const token = existing.confirm_token || crypto.randomUUID();
        const ad = adFields(body);
        let upd = await supabase
          .from('members')
          .update({ ...fields, ...ad, confirm_token: token, confirm_sent_at: now })
          .eq('id', existing.id);
        if (upd.error && Object.keys(ad).length) {
          // ad_tracking.sql not run yet: save without the advert details.
          upd = await supabase
            .from('members')
            .update({ ...fields, confirm_token: token, confirm_sent_at: now })
            .eq('id', existing.id);
        }
        if (upd.error) throw upd.error; // a 500, as for a new sign-up
        // The re-signup is already saved; sendAndRecord never throws and
        // records a failure on the row. The link goes to the address on file,
        // not the one just typed: an alias that canonicalises to the same
        // member may be a different mailbox on some providers.
        later(sendAndRecord(supabase, existing.id, () => sendConfirmationEmail(
          context.env, existing.email || cleanEmail, fields.first_name, siteOrigin, token
        ), context.request, { capped }));
        return answer();
      }

      // Confirmed member editing their details: stage the new details as a
      // pending update and email a fresh confirm link. Nothing on the live
      // record changes until /api/confirm applies it, so an unconfirmed edit
      // (or someone entering an address that isn't theirs) can never silently
      // alter a real membership.
      if (emailEnabled && existing.confirmed === true) {
        const token = crypto.randomUUID();
        const { error: stageError } = await supabase
          .from('members')
          .update({ pending_update: fields, confirm_token: token, confirm_sent_at: now })
          .eq('id', existing.id);
        // A failed write is a 500, as for a new sign-up (a different answer
        // here would show the address belongs to a member).
        if (stageError) throw stageError;
        // The edit is staged; send to the member's own address on file,
        // greeting them by the name on file rather than whatever was typed.
        later(sendAndRecord(supabase, existing.id, () => sendUpdateEmail(
          context.env, existing.email || cleanEmail, existing.first_name || fields.first_name, siteOrigin, token, describeChanges(existing, fields)
        ), context.request, { capped }));
        return answer();
      }

      // Email confirmation disabled (no sender backend configured): silently
      // treat the duplicate as an existing member, with the same answer as a
      // new sign-up — there's no way to confirm an edit without email.
      return answer();
    }

    const record = {
      ...buildMemberFields(body),
      email:           cleanEmail,
      email_canonical: canonicalEmail,
      pledge_signed:   true,
      signed_at:       new Date().toISOString(),
    };

    let confirmToken = null;
    if (emailEnabled) {
      confirmToken           = crypto.randomUUID();
      record.confirmed       = false;
      record.confirm_token   = confirmToken;
      record.confirm_sent_at = new Date().toISOString();
    }

    // Facebook-advert details, only while unconfirmed (see adFields).
    const ad = emailEnabled ? adFields(body) : {};
    let { data: inserted, error } = await supabase.from('members').insert([{ ...record, ...ad }]).select('id');
    if (error && error.code !== '23505' && Object.keys(ad).length) {
      // ad_tracking.sql not run yet: save the pledge without them.
      ({ data: inserted, error } = await supabase.from('members').insert([record]).select('id'));
    }

    if (error) {
      // Unique violation on email_canonical (Postgres 23505): a concurrent
      // submission registered this inbox between our existence check above and
      // this insert. That's the duplicate we wanted to block — treat it as an
      // already-existing member (the other request owns sending confirmation).
      if (error.code === '23505') return answer();
      throw error;
    }

    // A new pledge from someone who arrived via printed material (e.g. the
    // protest cards' QR code): add one to today's count for that source
    // (supabase/source_counts.sql). Only the count; nothing is stored with the
    // member. Fails soft: a pledge never depends on it. After the response,
    // so a new address doesn't take longer to answer than a member's.
    if (isSource(body.source)) {
      later(supabase.rpc('bump_source_count', { p_source: body.source, p_event: 'pledge' })
        .then(({ error: countError }) => { if (countError) console.error('source count error:', countError.message || countError); })
        .catch(e => console.error('source count error:', e?.message || e)));
    }

    // Send after the insert so a mail failure never loses the signup, and
    // after the response (see answer() above). sendAndRecord never throws; a
    // failure is recorded on the row and the daily cleanup job resends it.
    if (confirmToken) {
      const memberId = inserted && inserted[0] && inserted[0].id;
      const send = () => sendConfirmationEmail(context.env, cleanEmail, first_name.trim(), siteOrigin, confirmToken);
      later(memberId != null
        ? sendAndRecord(supabase, memberId, send, context.request, { capped })
        : capped ? Promise.resolve()
        : send().catch(e => console.error('Confirmation email failed to send:', e?.message || e)));
    }

    return answer();

  } catch (error) {
    // Log the full Postgres error (code/message/details/hint) so the real cause
    // is visible in the Function logs rather than a bare stack. A not-null
    // violation (23502) here means the row left a NOT NULL column null — most
    // likely an address column on a "Select my constituency" signup, which
    // sends no address. See supabase/nullable_address.sql for that fix.
    console.error('Supabase insert error:', {
      code:    error?.code,
      message: error?.message,
      details: error?.details,
      hint:    error?.hint,
    });
    return new Response(
      JSON.stringify({ error: 'Failed to save — please try again' }),
      { status: 500, headers: corsHeaders }
    );
  }
}
