// Admin and member magic links must not sign anyone in on a plain GET (mail
// scanners open links), only on the "Sign in" button's POST (GitHub issue #57).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { localSupabaseEnv, adminClient, makeContext, uniqueEmail } from './helpers.js';
import { onRequest as adminVerify } from '../../functions/api/admin/verify.js';
import { onRequest as memberVerify } from '../../functions/api/member/verify.js';
import { randomToken } from '../../lib/admin-auth.js';

const setup = await localSupabaseEnv();
const skip = setup.skip || false;
let env, db, memberId;
const memberEmail = uniqueEmail('verify');

before(async () => {
  if (skip) return;
  env = setup.env;
  db = adminClient(env);
  const { data, error } = await db.from('members').insert([{
    first_name: 'Verify', last_name: 'Test', email: memberEmail, email_canonical: memberEmail,
    pledge_level: 'L1', contact_pref: 'urgent_only', confirmed: true,
  }]).select('id');
  if (error) throw error;
  memberId = data[0].id;
});

after(async () => {
  if (skip) return;
  await db.from('member_login_sessions').delete().eq('member_id', memberId);
  await db.from('members').delete().eq('id', memberId);
});

const ORIGIN = 'http://localhost';
const KINDS = [
  { name: 'admin', table: 'admin_sessions', handler: adminVerify, path: '/api/admin/verify', page: '/goldenpath.html',
    row: () => ({}) },
  { name: 'member', table: 'member_login_sessions', handler: memberVerify, path: '/api/member/verify', page: '/scorecard.html',
    row: () => ({ member_id: memberId }) },
];

async function newLink(kind) {
  const magic = randomToken();
  const session = randomToken();
  const { error } = await db.from(kind.table).insert([{
    ...kind.row(), magic_token: magic, session_token: session,
    magic_expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(), activated: false,
  }]);
  if (error) throw error;
  return { magic, session };
}

const activated = async (kind, magic) =>
  (await db.from(kind.table).select('activated').eq('magic_token', magic).single()).data.activated;

function post(kind, token, origin = ORIGIN) {
  const request = new Request(ORIGIN + kind.path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
    body: new URLSearchParams({ token }).toString(),
  });
  return kind.handler({ env, request, waitUntil() {} });
}

for (const kind of KINDS) {
  test(`${kind.name} link: GET changes nothing and shows a sign-in button`, { skip }, async () => {
    const { magic } = await newLink(kind);
    const ctx = makeContext({ env, method: 'GET', url: `${ORIGIN}${kind.path}?token=${magic}` });
    const res = await kind.handler(ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Set-Cookie'), null, 'no cookie on GET');
    const html = await res.text();
    assert.match(html, /<form method="post" action="[^"]*verify"/);
    assert.ok(html.includes(magic));
    assert.equal(await activated(kind, magic), false, 'GET must not use the link up');
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  });

  test(`${kind.name} link: POST signs in once`, { skip }, async () => {
    const { magic, session } = await newLink(kind);
    const res = await post(kind, magic);
    assert.equal(res.status, 303);
    assert.ok(res.headers.get('Location').startsWith(ORIGIN + kind.page));
    assert.ok((res.headers.get('Set-Cookie') || '').includes(session));
    assert.equal(await activated(kind, magic), true);

    const again = await post(kind, magic);
    assert.equal(again.headers.get('Set-Cookie'), null, 'second use refused');
    assert.match(again.headers.get('Location'), /invalid/);
  });

  test(`${kind.name} link: POST from another site is refused`, { skip }, async () => {
    const { magic } = await newLink(kind);
    const res = await post(kind, magic, 'https://evil.example');
    assert.equal(res.headers.get('Set-Cookie'), null);
    assert.equal(await activated(kind, magic), false);
  });
}
