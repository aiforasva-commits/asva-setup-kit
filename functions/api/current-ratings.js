// functions/api/current-ratings.js
// GET /api/current-ratings
// Public, read-only. Returns the confirmed ASVA ratings from Supabase mp_ratings,
// keyed by constituency, so the scorecard and hex map can overlay them at runtime
// without a rebuild. Grades are public information, so no auth is required.
//
// This is the runtime counterpart to the (optional) build-time overlay in
// scripts/fetch-data.js — it exists because Cloudflare does not expose the
// Supabase secrets to the build, and it has the nice side effect that a confirmed
// rating appears on the site immediately.

import { makeSupabase, json } from '../../lib/admin-auth.js';
import { sameMp } from '../../lib/mp-match.js';

// Preview deployments (and local dev) deliberately don't get the Supabase
// secrets, since the service-role key can write to live data. Without them
// they'd show only the stale data.json grades, so they read the live site's
// copy of this same public, read-only endpoint instead.
const LIVE_RATINGS_URL = 'https://aisafetyvoteralliance.co.uk/api/current-ratings';

async function liveRatings(request) {
  // Never proxy to ourselves: if the live site ever lost its secrets it would
  // otherwise fetch itself in a loop.
  if (new URL(request.url).host === new URL(LIVE_RATINGS_URL).host) return {};
  try {
    const res = await fetch(LIVE_RATINGS_URL, { headers: { accept: 'application/json' } });
    if (!res.ok) return {};
    const body = await res.json();
    return (body && body.ratings) || {};
  } catch (e) {
    console.error('current-ratings live fallback error:', e.message || e);
    return {};
  }
}

// The current MP per seat, from the sheet-built data.json (the sheet's 'C'
// marker, else the 2024 GE winner) — the same source the rest of the site uses
// for who holds each seat. Keyed by lowercase constituency. Empty if the asset
// can't be read, in which case no rating is dropped.
async function currentMpNames(context) {
  try {
    const url = new URL('/data.json', context.request.url);
    const res = context.env && context.env.ASSETS
      ? await context.env.ASSETS.fetch(url)
      : await fetch(url);
    if (!res.ok) return {};
    const data = await res.json();
    const map = {};
    for (const h of (data && data.hexMap) || []) {
      if (h.name && h.mpName) map[h.name.toLowerCase()] = h.mpName;
    }
    return map;
  } catch (e) {
    console.error('current-ratings data.json read error:', e.message || e);
    return {};
  }
}

// Drop any rating that belongs to a seat's previous MP. A rating row is keyed
// by constituency, so after a by-election the old MP's grade would otherwise
// be shown against the new MP (e.g. Keir Starmer's D on Sagal Abdi-Wali's
// card). The seat then reads as unrated until the new MP gets their own rating.
function dropStale(ratings, current) {
  const out = {};
  for (const [cons, r] of Object.entries(ratings)) {
    const mp = current[cons.toLowerCase()];
    if (mp && !sameMp(r.mp_name, mp)) {
      console.warn(`current-ratings: skipping stale rating for "${cons}" — rated MP "${r.mp_name}", current MP "${mp}"`);
      continue;
    }
    out[cons] = r;
  }
  return out;
}

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const supabase = makeSupabase(context.env);
  // No Supabase configured → the live site's ratings, or failing that an
  // empty overlay, so the site falls back to data.json.
  if (!supabase) {
    const [live, current] = await Promise.all([liveRatings(context.request), currentMpNames(context)]);
    return json({ ratings: dropStale(live, current) }, 200, { 'Cache-Control': 'no-store' });
  }

  const [{ data, error }, current] = await Promise.all([
    supabase
      .from('mp_ratings')
      .select('constituency, mp_name, grade, bullets, sources, updated_at, signatory_fixed_at, human_reviewed_at'),
    currentMpNames(context),
  ]);

  if (error) {
    console.error('current-ratings error:', error.message || error);
    // Fail soft: an empty overlay just shows the built-in (sheet) grades.
    return json({ ratings: {} }, 200, { 'Cache-Control': 'no-store' });
  }

  const ratings = {};
  for (const r of data || []) {
    ratings[r.constituency] = {
      mp_name:    r.mp_name,
      grade:      r.grade,
      bullets:    Array.isArray(r.bullets) ? r.bullets : [],
      sources:    Array.isArray(r.sources) ? r.sources : [],
      updated_at: r.updated_at || null,
      // Marker so the review page can filter to cards touched by the both-campaign
      // signatory-coverage pass. NULL/absent for every other rating.
      signatory_fixed_at: r.signatory_fixed_at || null,
      // When a person last Saved/Confirmed this card (null = Claude-only), so
      // the research skill's roster check can tell reviewed cards apart.
      human_reviewed_at:  r.human_reviewed_at || null,
    };
  }

  // No caching: a confirmed or amended rating must surface immediately. The
  // payload is small and this site's traffic is modest, so a live read per page
  // load is fine.
  return json({ ratings: dropStale(ratings, current) }, 200, { 'Cache-Control': 'no-store' });
}
