// Member data hardening (GitHub issue #59).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  localSupabaseEnv, adminClient, makeContext, withEmail, mail, external, uniqueEmail, randomIP,
} from './helpers.js';
import { onRequest as pledge } from '../../functions/api/pledge.js';
import { onRequest as confirm } from '../../functions/api/confirm.js';
import { onRequest as cleanup } from '../../functions/api/unconfirmed-cleanup.js';
import { partnerExportCsv } from '../../lib/comms-templates.js';
import { sanitizeBullets, sanitizeSources } from '../../lib/ratings.js';
import { randomToken } from '../../lib/admin-auth.js';

const setup = await localSupabaseEnv();
const skip = setup.skip || false;
let env, db;
const createdEmails = [];

before(() => {
  if (skip) return;
  env = withEmail(setup.env);
  db = adminClient(setup.env);
  external.handlers['api.postcodes.io'] = () => new Response('{}', { status: 404 });
});

after(async () => {
  if (skip || !createdEmails.length) return;
  await db.from('members').delete().in('email', createdEmails);
});

async function addMember(fields) {
  const email = uniqueEmail('md');
  createdEmails.push(email);
  const { data, error } = await db.from('members').insert([{
    first_name: 'Mary', last_name: 'Member', email, email_canonical: email,
    pledge_level: 'L1', contact_pref: 'urgent_only', constituency: 'Islington North',
    postcode: 'N7 6NB', address_line1: '1 Test Street', city: 'London',
    pledge_signed: true, signed_at: new Date().toISOString(), confirmed: true, ...fields,
  }]).select('*');
  if (error) throw error;
  return data[0];
}

async function pledgeAs(email, extra = {}) {
  mail.reset();
  const ctx = makeContext({
    env, url: 'http://localhost/api/pledge', headers: { 'CF-Connecting-IP': randomIP() },
    body: {
      first_name: 'Mary', last_name: 'Member', email, address_line1: '1 Test Street', city: 'London',
      postcode: 'N7 6NB', constituency: 'Islington North', pledge_level: 'L1', contact_pref: 'urgent_only', ...extra,
    },
  });
  const res = await pledge(ctx);
  await ctx.settled();
  return res;
}

const postConfirm = (token, mode, seen) => confirm(makeContext({
  env, url: 'http://localhost/api/confirm', body: { token, mode, seen },
})).then(r => r.json());

test('1. the update email lists what would change', { skip }, async () => {
  const m = await addMember();
  await pledgeAs(m.email, { postcode: 'N1 1AA', contact_pref: 'election_only' });
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, m.email);
  const html = mail.sent[0].html;
  for (const s of ['N7 6NB', 'N1 1AA', 'Occasional ASVA updates', 'Only before an election']) {
    assert.ok(html.includes(s), `email shows ${s}`);
  }
});

test('1. the confirm page is shown the changes and nothing applies until the button', { skip }, async () => {
  const m = await addMember();
  await pledgeAs(m.email, { last_name: 'Changed' });
  const { data: row } = await db.from('members').select('confirm_token').eq('id', m.id).single();
  // An old send time, so the scanner heuristics aren't what holds it back.
  await db.from('members').update({ confirm_sent_at: new Date(Date.now() - 3600e3).toISOString() }).eq('id', m.id);

  const auto = await postConfirm(row.confirm_token, 'auto');
  assert.equal(auto.status, 'needs_click');
  assert.deepEqual(auto.changes.map(c => [c.label, c.from, c.to]), [['Last name', 'Member', 'Changed']]);
  // The page's fallback button (no changes shown yet) doesn't apply it either.
  const blind = await postConfirm(row.confirm_token, 'click');
  assert.equal(blind.status, 'needs_click');
  assert.ok(Array.isArray(blind.changes));
  assert.equal((await db.from('members').select('last_name').eq('id', m.id).single()).data.last_name, 'Member');

  const click = await postConfirm(row.confirm_token, 'click', true);
  assert.equal(click.status, 'ok');
  assert.equal((await db.from('members').select('last_name').eq('id', m.id).single()).data.last_name, 'Changed');
});

test('2. the token gives the details once, in the confirm reply, then no more', { skip }, async () => {
  const token = crypto.randomUUID();
  const m = await addMember({ confirmed: false, confirm_token: token, confirm_sent_at: new Date(Date.now() - 3600e3).toISOString() });
  const first = await postConfirm(token, 'click');
  assert.equal(first.status, 'ok');
  assert.deepEqual(first.details, { contact_pref: 'urgent_only', constituency: 'Islington North' });

  const again = await postConfirm(token, 'click');
  assert.equal(again.status, 'ok');
  assert.equal(again.details, undefined, 're-click shows success without details');
  assert.ok(m.id);
  assert.throws(() => readFileSync(new URL('../../functions/api/member-details.js', import.meta.url)),
    'the token lookup endpoint is gone');
});

test('2. confirmed.html takes the token out of the URL and never puts it back', () => {
  const src = readFileSync(new URL('../../confirmed.html', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /replaceState\([^)]*token=/, 'no replaceState that writes the token');
  assert.doesNotMatch(src, /member-details\?token=/, 'no token lookup after confirming');
  assert.match(src, /q\.delete\('token'\)/);
});

test('3. partner CSV neutralises spreadsheet formulas', () => {
  const csv = partnerExportCsv([
    { first_name: '=HYPERLINK("http://x","y")', last_name: '+1', email: '@a.org' },
    { first_name: '-2', last_name: 'Normal', email: 'n@example.org' },
  ]).split('\n');
  assert.equal(csv[1], `"'=HYPERLINK(""http://x"",""y"")",'+1,'@a.org`);
  assert.equal(csv[2], `'-2,Normal,n@example.org`);
});

test('4. the daily cleanup purges spent sessions and old rate-limit rows', { skip }, async () => {
  const past = new Date(Date.now() - 2 * 86400e3).toISOString();
  const future = new Date(Date.now() + 3600e3).toISOString();
  const m = await addMember();
  const mk = () => ({ magic_token: randomToken(), session_token: randomToken() });
  const expiredAdmin = mk(), liveAdmin = mk(), endedMember = mk(), liveMember = mk();
  await db.from('admin_sessions').insert([
    { ...expiredAdmin, magic_expires_at: past, activated: false },
    { ...liveAdmin, magic_expires_at: past, activated: true, session_expires_at: future },
  ]);
  await db.from('member_login_sessions').insert([
    { ...endedMember, member_id: m.id, magic_expires_at: past, activated: true, session_expires_at: past },
    { ...liveMember, member_id: m.id, magic_expires_at: future, activated: false },
  ]);
  const oldKey = 'test-old-' + randomToken(), newKey = 'test-new-' + randomToken();
  await db.from('rate_limits').insert([
    { ip_hash: oldKey, attempts: 1, window_start: past },
    { ip_hash: newKey, attempts: 1, window_start: new Date().toISOString() },
  ]);

  const res = await cleanup(makeContext({
    env: { ...env, CLEANUP_CRON_SECRET: 'test-cron' }, url: 'http://localhost/api/unconfirmed-cleanup',
    headers: { Authorization: 'Bearer test-cron' },
  }));
  assert.equal(res.status, 200);

  const has = async (table, col, v) => !!(await db.from(table).select(col).eq(col, v).maybeSingle()).data;
  assert.equal(await has('admin_sessions', 'magic_token', expiredAdmin.magic_token), false);
  assert.equal(await has('admin_sessions', 'magic_token', liveAdmin.magic_token), true);
  assert.equal(await has('member_login_sessions', 'magic_token', endedMember.magic_token), false);
  assert.equal(await has('member_login_sessions', 'magic_token', liveMember.magic_token), true);
  assert.equal(await has('rate_limits', 'ip_hash', oldKey), false);
  assert.equal(await has('rate_limits', 'ip_hash', newKey), true);

  await db.from('admin_sessions').delete().eq('magic_token', liveAdmin.magic_token);
  await db.from('member_login_sessions').delete().eq('member_id', m.id);
  await db.from('rate_limits').delete().eq('ip_hash', newKey);
});

test('5. pledge refuses over-long fields', { skip }, async () => {
  const email = uniqueEmail('long');
  createdEmails.push(email);
  const res = await pledgeAs(email, { first_name: 'x'.repeat(5000) });
  assert.equal(res.status, 400);
  assert.equal((await db.from('members').select('id').eq('email', email).maybeSingle()).data, null);
});

test('5. rating bullets and sources are length-capped where new text comes in', () => {
  const [b] = sanitizeBullets(['y'.repeat(50000)], { limit: true });
  assert.ok(b.length <= 1000, `bullet length ${b.length}`);
  const [s] = sanitizeSources([{ title: 't'.repeat(5000), url: 'https://example.org/' }], { limit: true });
  assert.ok(s.title.length <= 300);
  assert.equal(sanitizeSources([{ title: 'x', url: 'https://example.org/' + 'a'.repeat(5000) }], { limit: true }).length, 0);
  // Stored ratings passed through again are left alone.
  assert.equal(sanitizeBullets(['y'.repeat(5000)])[0].length, 5000);
  // An emoji at the cut isn't split.
  const [e] = sanitizeBullets(['x'.repeat(998) + '😀😀'], { limit: true });
  assert.ok(!/[\uD800-\uDBFF]…$/.test(e), 'no lone surrogate before the ellipsis');
});
