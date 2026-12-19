// functions/api/mp-photo.js
// GET /api/mp-photo?id=<Parliament member id>
// Proxies an MP's official portrait from the UK Parliament Members API
// (Open Parliament Licence — the same licence already covering the other
// Parliament-sourced data this site uses). Same-origin proxying is needed
// (not a direct hotlink) because a cross-origin image without permissive
// CORS headers taints any <canvas> it's drawn into, which would break the
// confirmation page's downloadable/shareable MP-grade card.
// A missing or very recently elected MP without a portrait yet returns 404,
// so the client falls back to an initials avatar.

export async function onRequest(context) {
  if (context.request.method !== 'GET') return new Response('Method not allowed', { status: 405 });

  const url = new URL(context.request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!/^\d{1,10}$/.test(id)) return new Response('Bad request', { status: 400 });

  // Kept at the edge for a day: a Function's Cache-Control header alone never
  // caches it, so without this every portrait was fetched from Parliament
  // afresh (noticeable on the share page, where each MP picked needs one).
  const cacheKey = new URL('/api/mp-photo?id=' + id, url.origin).toString();
  let cache = null;
  try { cache = caches.default; const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) { cache = null; }

  try {
    const res = await fetch(`https://members-api.parliament.uk/api/Members/${id}/Thumbnail`, {
      headers: {
        'Accept': 'image/*',
        'User-Agent': 'Mozilla/5.0 (compatible; ASVA-Scorecard/1.0)',
        'Referer': 'https://members.parliament.uk/',
      },
    });
    if (!res.ok) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=3600' } });
    const out = new Response(res.body, {
      status: 200,
      headers: {
        'Content-Type': res.headers.get('Content-Type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      },
    });
    if (cache) context.waitUntil(cache.put(cacheKey, out.clone()));
    return out;
  } catch (e) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
}
