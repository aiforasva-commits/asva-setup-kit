// email-typo.js — "Did you mean …?" for mistyped email domains on the pledge
// form (gmial.com → gmail.com, hotmail.co → hotmail.co.uk, gmail.con → gmail.com).
// Only a suggestion: the signer can keep what they typed. The server separately
// refuses a domain that can't receive mail at all (lib/email-domain-check.js).
//
// Plain script (no modules) so pledge.html can load it with a <script> tag; the
// tests import it and read globalThis.ASVAEmailTypo.
(function (root) {
  // Common inboxes for UK signers. A domain that matches one exactly is never
  // "corrected".
  const DOMAINS = [
    'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com',
    'outlook.co.uk', 'live.com', 'live.co.uk', 'msn.com', 'yahoo.com', 'yahoo.co.uk',
    'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'aol.co.uk',
    'btinternet.com', 'btopenworld.com', 'sky.com', 'virginmedia.com', 'ntlworld.com',
    'talktalk.net', 'tiscali.co.uk', 'blueyonder.co.uk', 'protonmail.com', 'proton.me',
    'pm.me', 'gmx.com', 'gmx.co.uk', 'mail.com', 'fastmail.com', 'zoho.com',
  ];
  // Frequent slips in the ending of any domain. Real endings such as ".co" or
  // ".uk" are left out: they're only corrected for the providers above.
  const TLD_FIXES = {
    con: 'com', cmo: 'com', ocm: 'com', vom: 'com', xom: 'com', comm: 'com', 'com.uk': 'co.uk',
    nte: 'net', ner: 'net',
    'co.uj': 'co.uk', 'co.ul': 'co.uk', 'co.ik': 'co.uk', 'co.um': 'co.uk', 'co.k': 'co.uk', 'co.u': 'co.uk',
  };

  // Optimal string alignment distance (Levenshtein plus swapped neighbours),
  // so "gmial" is one slip from "gmail", not two.
  function distance(a, b) {
    const d = [];
    for (let i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (let j = 0; j <= b.length; j++) { d[0][j] = j; }
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[a.length][b.length];
  }

  // Returns the corrected full address, or '' when there's nothing to suggest.
  function suggest(email) {
    const raw = String(email || '').trim();
    const at = raw.lastIndexOf('@');
    if (at < 1 || at === raw.length - 1) return '';
    const local = raw.slice(0, at);
    const domain = raw.slice(at + 1).toLowerCase().replace(/\.+$/, '');
    if (!domain || DOMAINS.includes(domain)) return '';

    // 1. Close to a well-known domain (allow 2 slips for longer names, 1 for short).
    let best = '', bestD = Infinity;
    // Short names (me.com, sky.com, aol.com) are skipped as targets: too many
    // real domains are one letter away from them.
    for (const known of DOMAINS) {
      if (known.length < 9) continue;
      const dist = distance(domain, known);
      if (dist < bestD) { best = known; bestD = dist; }
    }
    const allowed = domain.length >= 8 ? 2 : 1;
    if (bestD > 0 && bestD <= allowed) return local + '@' + best;

    // 2. Missing dot before the ending: "gmailcom", "hotmailco.uk".
    for (const known of DOMAINS) {
      if (domain.replace(/\./g, '') === known.replace(/\./g, '')) return local + '@' + known;
    }

    // 3. A slip in the ending of any other domain: "mycompany.con".
    for (const bad of Object.keys(TLD_FIXES).sort((a, b) => b.length - a.length)) {
      if (domain.endsWith('.' + bad)) {
        return local + '@' + domain.slice(0, -bad.length) + TLD_FIXES[bad];
      }
    }
    return '';
  }

  root.ASVAEmailTypo = suggest;
})(typeof window !== 'undefined' ? window : globalThis);
