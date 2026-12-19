// lib/email-domain-check.js
// Asks DNS whether the part of an email address after the @ can receive mail,
// so /api/pledge can tell a signer "check your email address" on the spot
// instead of silently sending a confirmation link to nowhere.
//
// Uses Cloudflare's public DNS-over-HTTPS resolver. A domain counts as able to
// receive mail if it has an MX record, or (the RFC 5321 fallback) an A or AAAA
// record. Only a definite "no" refuses the sign-up: if the lookup fails, times
// out or answers oddly, the address is accepted, so an outage at the resolver
// never turns real people away.

const DOH = 'https://cloudflare-dns.com/dns-query';
const TIMEOUT_MS = 2500;

async function lookup(name, type, fetchImpl) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const hasAnswer = (r, typeNum) => Array.isArray(r?.Answer) && r.Answer.some(a => a.type === typeNum);

// Resolves to false only when DNS says the domain can't take mail; true otherwise.
export async function emailDomainAcceptsMail(email, fetchImpl = fetch) {
  const at = String(email ?? '').lastIndexOf('@');
  const domain = String(email ?? '').slice(at + 1).trim().toLowerCase().replace(/\.+$/, '');
  if (at === -1 || !domain) return true; // shape is checked elsewhere
  try {
    const mx = await lookup(domain, 'MX', fetchImpl);
    if (!mx || (mx.Status !== 0 && mx.Status !== 3)) return true; // resolver trouble: let it through
    if (mx.Status === 3) return false;                             // NXDOMAIN: no such domain
    if (hasAnswer(mx, 15)) {
      // A "null MX" (RFC 7505: priority 0, target ".") means "this domain takes no mail".
      const real = mx.Answer.filter(a => a.type === 15 && !/^0\s+\.?$/.test(String(a.data).trim()));
      return real.length > 0;
    }
    const [a, aaaa] = await Promise.all([lookup(domain, 'A', fetchImpl), lookup(domain, 'AAAA', fetchImpl)]);
    if (!a || !aaaa) return true;
    return hasAnswer(a, 1) || hasAnswer(aaaa, 28);
  } catch {
    return true;
  }
}
