// lib/sources.js
// The sources (printed material, adverts) whose visits and pledges we count
// (supabase/source_counts.sql). Each has a short link on the site
// (functions/<name>.js, lib/source-link.js) that counts the visit and forwards
// to the page below.
// Keep in step with SOURCES in source-tag.js.

export const SOURCES = {
  card: '/',                 // QR code on the protest cards → homepage
  // Facebook / Instagram adverts → homepage, whose opening ("See what mark
  // your MP got and pledge your vote") is what the adverts promise.
  fb: '/',                   // general advert link
  // One link per Facebook advert, so pledges can be compared advert by advert
  // (Golden Path → Sharing). All count as Facebook for everything else.
  'fb-robot': '/',
  'fb-domino': '/',
  'fb-yellow': '/',          // notes-app advert, yellow
  'fb-white': '/',           // notes-app advert, white
  // The confirmation page's "Tell a friend" message. Not a short link of its
  // own: the message's /s/pledge?src=friend link counts the visit and keeps
  // its link preview (functions/s/[[path]].js).
  friend: '/pledge',
  // A supporter's referral links: /jf → homepage, /jf/pledge → pledge page.
  // Shown together on Golden Path → Sharing, split by link.
  jf: '/',
  'jf-pledge': '/pledge',
};

export function isSource(s) {
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, s);
}

// Any of the Facebook advert links ('fb' or 'fb-<advert>').
export function isFacebookSource(s) {
  return s === 'fb' || (isSource(s) && s.startsWith('fb-'));
}
