// /api/pledge and /api/member/login must not reveal whether an address
// belongs to a member, by body or by timing, and must not become a way to
// mail-bomb someone (GitHub issue #55).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  localSupabaseEnv, adminClient, makeContext, withEmail, mail, external,
  uniqueEmail, randomIP,
} from './helpers.js';
import { onRequest as pledge } from '../../functions/api/pledge.js';
import { onRequest as memberLogin } from '../../functions/api/member/login.js';

const setup = await localSupabaseEnv();
const skip = setup.skip || false;
let env, db;
const created = [];

before(() => {
  if (skip) return;
  env = withEmail(setup.env);
  db = adminClient(setup.env);
  // No postcode lookups in these tests (constituency is always given).
  external.handlers['api.postcodes.io'] = () => new Response('{}', { status: 404 });
});

after(async () => {
  if (skip || !created.length) return;
  await db.from('member_login_sessions').delete().in('member_id', (await db.from('members').select('id').in('email_canonical', created)).data.map(r => r.id));
  await db.from('members').delete().in('email_canonical', created);
});

function form(email, extra = {}) {
  return {
    first_name: 'Test', last_name: 'Person', email,
    constituency: 'Islington North', pledge_level: 'L1', contact_pref: 'urgent_only',
    ...extra,
  };
}

// Calls a handler with outgoing email held back. If the handler hasn't
// answered within a couple of seconds it is waiting on the email: the hold is
// lifted so the call can finish, and that is reported as waitedForMail.
async function callHoldingMail(handler, ctx) {
  mail.reset();
  mail.hold = true;
  const call = handler(ctx);
  let t;
  const timer = new Promise(r => { t = setTimeout(() => r('timeout'), 2000); });
  let waitedForMail = false;
  if (await Promise.race([call.then(() => 'answered'), timer]) === 'timeout') {
    waitedForMail = true;
    mail.hold = false;
    mail.release();
  }
  clearTimeout(t);
  const res = await call;
  const body = await res.json();
  mail.hold = false;
  mail.release();
  await ctx.settled();
  return { status: res.status, body, waitedForMail, sent: [...mail.sent] };
}

function submit(email, extra) {
  const ctx = makeContext({ env, url: 'http://localhost/api/pledge', body: form(email, extra), headers: { 'CF-Connecting-IP': randomIP() } });
  return callHoldingMail(pledge, ctx);
}

async function addMember(email, fields) {
  const { normalizeEmail } = await import('../../lib/normalize-email.js');
  const canonical = normalizeEmail(email);
  created.push(canonical);
  const { error } = await db.from('members').insert([{
    first_name: 'Existing', last_name: 'Member', email, email_canonical: canonical,
    pledge_level: 'L1', contact_pref: 'urgent_only', constituency: 'Islington North',
    pledge_signed: true, signed_at: new Date().toISOString(), ...fields,
  }]);
  if (error) throw error;
  return canonical;
}

test('pledge gives the same answer for a new address, an unconfirmed one and a confirmed member', { skip }, async () => {
  const fresh = uniqueEmail('new');
  const { normalizeEmail } = await import('../../lib/normalize-email.js');
  created.push(normalizeEmail(fresh));
  const unconfirmed = uniqueEmail('unconf');
  await addMember(unconfirmed, { confirmed: false, confirm_token: crypto.randomUUID() });
  const confirmed = uniqueEmail('conf');
  await addMember(confirmed, { confirmed: true });

  const a = await submit(fresh);
  const b = await submit(unconfirmed);
  const c = await submit(confirmed);

  assert.equal(a.status, 200);
  assert.deepEqual(b.body, a.body, 'unconfirmed re-signup answers like a new address');
  assert.deepEqual(c.body, a.body, 'confirmed member answers like a new address');
  for (const r of [a, b, c]) {
    assert.equal(r.waitedForMail, false, 'response must not wait for the email');
    assert.equal(r.sent.length, 1, 'one email is still sent after the response');
  }
});

test('pledge caps re-sends to one address', { skip }, async () => {
  const email = uniqueEmail('cap');
  await addMember(email, { confirmed: true });
  let total = 0;
  for (let i = 0; i < 8; i++) total += (await submit(email)).sent.length;
  assert.ok(total <= 5, `expected at most 5 emails to one address in an hour, got ${total}`);
});

test('over the cap a new sign-up is still saved, marked for the daily resend', { skip }, async () => {
  const email = uniqueEmail('capnew');
  const { normalizeEmail } = await import('../../lib/normalize-email.js');
  const canonical = normalizeEmail(email);
  created.push(canonical);
  // Five earlier submissions for this address (e.g. someone else's) use up the cap.
  for (let i = 0; i < 5; i++) await submit(email);
  await db.from('members').delete().eq('email_canonical', canonical);
  const r = await submit(email);
  assert.equal(r.sent.length, 0);
  const { data } = await db.from('members').select('confirmed, confirm_send_error').eq('email_canonical', canonical).single();
  assert.equal(data.confirmed, false);
  assert.match(data.confirm_send_error, /not sent/);
});

test('a write the database refuses is refused the same way for members and strangers', { skip }, async () => {
  const member = uniqueEmail('nul');
  await addMember(member, { confirmed: true });
  const a = await submit(uniqueEmail('nul-new'), { first_name: 'a\u0000' });
  const b = await submit(member, { first_name: 'a\u0000' });
  assert.equal(a.status, b.status);
  assert.deepEqual(a.body, b.body);
});

test('pledge sends an existing member\'s link to the stored address, not the typed alias', { skip }, async () => {
  const stored = `asva.test.${Date.now().toString(36)}@gmail.com`;
  await addMember(stored, { confirmed: true });
  const typed = stored.replace('@gmail.com', '').replace(/\./g, '') + '+other@gmail.com';
  const r = await submit(typed);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].to, stored);
});

test('member login answers before any email is sent, member or not', { skip }, async () => {
  const email = uniqueEmail('login');
  await addMember(email, { confirmed: true });

  for (const who of [email, uniqueEmail('nobody')]) {
    const ctx = makeContext({ env, url: 'http://localhost/api/member/login', body: { email: who }, headers: { 'CF-Connecting-IP': randomIP() } });
    const r = await callHoldingMail(memberLogin, ctx);
    assert.deepEqual(r.body, { success: true });
    assert.equal(r.waitedForMail, false, 'response must not wait for the email');
    assert.equal(r.sent.length, who === email ? 1 : 0);
  }
});
