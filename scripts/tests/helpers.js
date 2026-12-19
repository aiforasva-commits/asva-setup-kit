// scripts/tests/helpers.js
// Shared helpers for the `npm test` suite (node:test). Lives under scripts/,
// which functions/scripts/[[path]].js already keeps off the public site.
//
// Tests that touch the database run the real Pages Function handlers against
// the LOCAL Supabase stack (`supabase start`), using SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY from the environment or from .dev.vars. They skip
// themselves (with a message) when no local Supabase is reachable, and refuse
// to run against anything that isn't localhost, so they can never write to the
// live database.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readDevVars() {
  const out = {};
  let text = '';
  try { text = readFileSync(join(ROOT, '.dev.vars'), 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

// { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } for the local stack, or null
// (with the reason) if there isn't one to test against.
export async function localSupabaseEnv() {
  const vars = readDevVars();
  const url = (process.env.SUPABASE_URL || vars.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || vars.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return { skip: 'no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (run `supabase start` and fill .dev.vars)' };
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') return { skip: `SUPABASE_URL is not local (${host}); refusing to run DB tests against it` };
  try {
    const res = await realFetch(`${url}/rest/v1/`, { headers: { apikey: key } });
    if (!res.ok && res.status !== 404) return { skip: `local Supabase answered ${res.status}` };
  } catch (e) {
    return { skip: `local Supabase not reachable at ${url}` };
  }
  return { env: { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } };
}

export function adminClient(env) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
}

// ── fetch stub ────────────────────────────────────────────────────────────────
// Passes database traffic through and records outgoing email (Resend API)
// instead of sending it. Set `hold = true` to keep email sends pending until
// release() is called, to check a handler answers before its email goes out.
// (Local Supabase keeps idle connections open for 75 s; `npm test` passes
// --test-force-exit so they don't hold the run open.)
const realFetch = globalThis.fetch.bind(globalThis);

export const mail = {
  sent: [],
  hold: false,
  _waiting: [],
  reset() { this.sent = []; this.hold = false; this.release(); },
  release() { const w = this._waiting; this._waiting = []; w.forEach(f => f()); },
};

export const external = {
  // Extra hosts a test wants to answer itself: { 'api.postcodes.io': (url, init) => Response }
  handlers: {},
};

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  const host = new URL(url).hostname;
  if (host === 'api.resend.com') {
    const body = JSON.parse(init.body);
    if (mail.hold) await new Promise(r => mail._waiting.push(r));
    mail.sent.push({ to: body.to[0], subject: body.subject, html: body.html });
    return new Response(JSON.stringify({ id: 'test' }), { status: 200 });
  }
  if (external.handlers[host]) return external.handlers[host](url, init);
  if (host === '127.0.0.1' || host === 'localhost') return realFetch(input, init);
  throw new Error(`test fetch stub: unexpected request to ${host}`);
};

// Env that turns email on (via a stubbed Resend) on top of the DB env.
export function withEmail(env) {
  return { ...env, RESEND_API_KEY: 'test-resend-key', EMAIL_FROM: 'ASVA <test@example.org>' };
}

// A Pages Functions context. waitUntil() promises are collected so a test can
// await them with `await ctx.settled()`.
export function makeContext({ env, method = 'POST', url = 'http://localhost/', body, headers = {} }) {
  const pending = [];
  const init = { method, headers: { 'Content-Type': 'application/json', ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    env,
    request: new Request(url, init),
    waitUntil: p => { pending.push(p); },
    settled: () => Promise.all(pending),
    pending,
  };
}

export function uniqueEmail(tag = 't') {
  return `asva-test-${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@example.org`;
}

export function randomIP() {
  return `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`;
}
