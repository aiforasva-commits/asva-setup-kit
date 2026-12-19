// lib/source-link.js
// The short links that count where visitors came from (/card, /fb): counts the
// visit (supabase/source_counts.sql) and sends the visitor on to that source's
// page (SOURCES in lib/sources.js), tagged ?src=<name> so a pledge they go on
// to sign can be counted too (source-tag.js, functions/api/pledge.js).

import { makeSupabase } from './admin-auth.js';
import { SOURCES } from './sources.js';

// Link-preview fetchers and crawlers (Facebook checks an ad's link before and
// while it runs): sent on like anyone else, but not counted as a visit.
// Messaging apps fetch a link's preview too (WhatsApp, Telegram and so on).
export const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-external|whatsapp|telegram|slack|discord|skype|linkedin|pinterest|embedly|iframely/i;

// Count one visit for a source, in the background (never holds up or breaks
// the page). Skips link-preview fetchers.
export function countSourceVisit(context, name) {
  const { request, env } = context;
  if (request.method !== 'GET' || BOT_UA.test(request.headers.get('User-Agent') || '')) return;
  const supabase = makeSupabase(env);
  if (!supabase) return;
  context.waitUntil(
    supabase.rpc('bump_source_count', { p_source: name, p_event: 'scan' })
      .then(({ error }) => { if (error) console.error(name + ' visit count error:', error.message || error); })
      .catch((e) => console.error(name + ' visit count error:', e && e.message || e))
  );
}

export function sourceRedirect(context, name) {
  const { request } = context;
  const url = new URL(request.url);
  const dest = new URL(SOURCES[name], url.origin);
  dest.searchParams.set('src', name);
  // Meta adds ?fbclid= to advert links. Pass it on (as is, nothing stored) so
  // a pledge from the advert can carry it: see supabase/ad_tracking.sql.
  const fbclid = url.searchParams.get('fbclid');
  if (fbclid) dest.searchParams.set('fbclid', fbclid);

  countSourceVisit(context, name);
  return new Response(null, {
    status: 302,
    headers: { Location: dest.pathname + dest.search, 'Cache-Control': 'no-store' },
  });
}
