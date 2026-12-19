// The pledge form's "Did you mean …?" email suggestion (email-typo.js) and
// the server's check that an email's domain can receive mail
// (lib/email-domain-check.js). No database needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../email-typo.js';
import { emailDomainAcceptsMail } from '../../lib/email-domain-check.js';

const suggest = globalThis.ASVAEmailTypo;

test('suggests the fix for common domain typos', () => {
  const cases = {
    'sam@gmial.com': 'sam@gmail.com',
    'sam@gmail.con': 'sam@gmail.com',
    'sam@gmailcom': 'sam@gmail.com',
    'sam@hotmial.co.uk': 'sam@hotmail.co.uk',
    'sam@hotmail.co': 'sam@hotmail.com',
    'sam@outlok.com': 'sam@outlook.com',
    'sam@yahoo.co.ul': 'sam@yahoo.co.uk',
    'Sam.Jones@ICLOUD.CO': 'Sam.Jones@icloud.com',
    'sam@mycompany.con': 'sam@mycompany.com',
  };
  for (const [typed, fixed] of Object.entries(cases)) assert.equal(suggest(typed), fixed, typed);
});

test('leaves correct and unfamiliar addresses alone', () => {
  for (const ok of ['sam@gmail.com', 'sam@bt.com', 'sam@me.com', 'sam@ucl.ac.uk', 'sam@work.co.uk',
                    'sam@sky.com', 'sam@gmx.de', 'sam@mi.com', 'not-an-email', '', 'sam@']) {
    assert.equal(suggest(ok), '', ok);
  }
});

// A stand-in DNS-over-HTTPS resolver: zones maps a domain to its records.
function resolver(zones, { fail = false } = {}) {
  return async url => {
    if (fail) throw new Error('network down');
    const u = new URL(url);
    const name = u.searchParams.get('name'), type = u.searchParams.get('type');
    const zone = zones[name];
    if (!zone) return Response.json({ Status: 3 });
    const typeNum = { MX: 15, A: 1, AAAA: 28 }[type];
    return Response.json({ Status: 0, Answer: (zone[type] || []).map(data => ({ type: typeNum, data })) });
  };
}

test('domain check: accepts domains with MX, or only an A record', async () => {
  const dns = resolver({ 'gmail.com': { MX: ['5 gmail-smtp-in.l.google.com.'] }, 'tiny.org': { A: ['1.2.3.4'] } });
  assert.equal(await emailDomainAcceptsMail('a@gmail.com', dns), true);
  assert.equal(await emailDomainAcceptsMail('a@tiny.org', dns), true);
});

test('domain check: refuses a domain that does not exist or takes no mail', async () => {
  const dns = resolver({ 'parked.com': {}, 'nomail.com': { MX: ['0 .'], A: ['1.2.3.4'] } });
  assert.equal(await emailDomainAcceptsMail('a@gmial.co', dns), false);
  assert.equal(await emailDomainAcceptsMail('a@parked.com', dns), false);
  assert.equal(await emailDomainAcceptsMail('a@nomail.com', dns), false);
});

test('domain check: lets the address through when DNS cannot be asked', async () => {
  assert.equal(await emailDomainAcceptsMail('a@anything.com', resolver({}, { fail: true })), true);
  const serverError = async () => new Response('oops', { status: 502 });
  assert.equal(await emailDomainAcceptsMail('a@anything.com', serverError), true);
  const servfail = async () => Response.json({ Status: 2 });
  assert.equal(await emailDomainAcceptsMail('a@anything.com', servfail), true);
});
