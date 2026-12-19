// lib/safe-url.js
// Evidence links come from the Google Sheet and from stored ratings
// (scripts/fetch-data.js) and end up in <a href> on the scorecard and the
// static constituency pages (scripts/build-constituency-pages.js). Only plain
// web links are allowed through: anything else (javascript:, data:, a typo)
// becomes '' and the evidence title is shown without a link.
export function httpUrlOrEmpty(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    // u.href, not the raw string: normalised ("https:x.org" → "https://x.org/"),
    // so scorecard.html's /^https?:\/\// check agrees with this one.
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}
