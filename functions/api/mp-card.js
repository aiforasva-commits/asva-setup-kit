// functions/api/mp-card.js
// GET /api/mp-card?constituency=<seat>
// Public, read-only. Just what one seat's share card needs, the MP's name,
// constituency, grade and Parliament id (for /api/mp-photo):
//   { mp: { name, constituency, grade, photoId } }   or 404 { error }
//
// The card used to be resolved in the browser from /api/current-ratings and
// /api/current-mps (every seat, ~500 KB between them) — slow on a phone for
// someone who's just tapped a shared MP card link. This resolves it here the
// same way (share-cards.js resolveMpFrom): the seat's confirmed rating unless
// it belongs to a previous MP, else the sheet's grade in data.json, else
// just the MP with no grade. Kept at the edge for a minute per seat, so a
// confirmed rating still shows on the card within a minute.

import { makeSupabase, json } from '../../lib/admin-auth.js';
import { sameMp } from '../../lib/mp-match.js';

// Preview deployments (and local dev) have no Supabase secrets: ask the live site.
const LIVE_URL = 'https://aisafetyvoteralliance.co.uk/api/mp-card';

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const findKey = (map, cons) => Object.keys(map || {}).find(k => norm(k) === norm(cons)) || null;

async function readJson(res) {
  try { return res && res.ok ? await res.json() : null; } catch (e) { return null; }
}

// The current MPs (Parliament's roster). Slow to build — it pages through
// Parliament's API — so a copy is kept at the edge for an hour.
async function currentMps(context) {
  const url = new URL('/api/current-mps', context.request.url).toString();
  try {
    const cache = caches.default;
    const hit = await cache.match(url);
    if (hit) return readJson(hit);
    const res = await fetch(url);
    if (!res.ok) return null;
    const copy = new Response(res.clone().body, res);
    copy.headers.set('Cache-Control', 'public, max-age=3600');
    context.waitUntil(cache.put(url, copy));
    return readJson(res);
  } catch (e) {
    return readJson(await fetch(url).catch(() => null));
  }
}

async function siteData(context) {
  const url = new URL('/data.json', context.request.url);
  const res = context.env && context.env.ASSETS ? await context.env.ASSETS.fetch(url) : await fetch(url);
  return readJson(res);
}

async function ratingRow(supabase, cons) {
  const { data, error } = await supabase.from('mp_ratings').select('constituency, mp_name, grade');
  if (error) { console.error('mp-card ratings error:', error.message || error); return null; }
  return (data || []).find(r => norm(r.constituency) === norm(cons)) || null;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const url = new URL(request.url);
  const cons = (url.searchParams.get('constituency') || '').trim();
  if (!cons || cons.length > 120) return json({ error: 'Missing constituency' }, 400);

  const supabase = makeSupabase(env);
  if (!supabase) {
    if (url.host === new URL(LIVE_URL).host) return json({ error: 'Not configured' }, 503);
    const res = await fetch(LIVE_URL + '?constituency=' + encodeURIComponent(cons)).catch(() => null);
    const body = await readJson(res);
    return body ? json(body, res.status, { 'Cache-Control': 'no-store' }) : json({ error: 'Unavailable' }, 502);
  }

  // One cached answer per seat, however the name is spelt or cased.
  const cacheKey = new URL('/api/mp-card?constituency=' + encodeURIComponent(norm(cons)), url.origin).toString();
  let cache = null;
  try { cache = caches.default; const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) { cache = null; }

  const [row, mps, data] = await Promise.all([ratingRow(supabase, cons), currentMps(context), siteData(context)]);

  const mKey = findKey(mps, cons);
  const mpInfo = mKey ? mps[mKey] : null;
  const photoId = mpInfo ? mpInfo.id : null;
  const hex = ((data && data.hexMap) || []).find(h => norm(h.name) === norm(cons));
  const currentName = hex && hex.mpName;

  let mp = null;
  // A confirmed rating, unless it's the seat's previous MP's (after a by-election).
  if (row && !(currentName && !sameMp(row.mp_name, currentName))) {
    mp = { name: row.mp_name || (mpInfo && mpInfo.name) || null, constituency: row.constituency, grade: (row.grade || '').trim().toUpperCase() || null, photoId };
  } else {
    const key = data && data.candidates ? findKey(data.candidates, cons) : null;
    const list = key ? data.candidates[key] || [] : [];
    const c = list.find(x => x.current_mp) || list[0];
    if (c && c.name) mp = { name: c.name, constituency: key, grade: (c.grade || '').trim().toUpperCase() || null, photoId };
    else if (mpInfo) mp = { name: mpInfo.name, constituency: mKey, grade: null, photoId };
  }
  if (!mp) return json({ error: 'Unknown constituency' }, 404, { 'Cache-Control': 'public, max-age=60' });

  const res = json({ mp }, 200, { 'Cache-Control': 'public, max-age=60' });
  if (cache) context.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
