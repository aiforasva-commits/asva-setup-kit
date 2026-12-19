// Proxies the UK Parliament Members API so the browser never hits parliament.uk directly.
// Fetches all current Commons members with pagination, returns a flat map keyed by
// lowercase constituency name: { name, party, partyName, startDate, id }
// `id` is the Parliament member id, used to fetch their official portrait via
// /api/mp-photo. Responses are cached at the edge for 1 hour.
//
// A Pages Function's own Cache-Control header doesn't make Cloudflare cache its
// response, so without the explicit Cache API below every request paged through
// Parliament's API afresh (~30 sequential-ish calls) — the main reason the
// homepage's MP card was slow to appear. Cached per colo for an hour.

const EDGE_TTL = 3600;

export async function onRequest(context) {
  const cacheKey = new URL('/api/current-mps', context.request.url).toString();
  let cache = null;
  try {
    cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  } catch (e) { cache = null; }

  const res = await build();
  if (cache && res.status === 200) {
    try { context.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) { /* best-effort */ }
  }
  return res;
}

async function build() {
  const REQUESTED_TAKE = 100;
  const map  = {};

  const absorb = items => {
    for (const item of (items || [])) {
      const v   = item.value;
      const con = v.latestHouseMembership?.membershipFrom;
      if (con) {
        map[con.toLowerCase()] = {
          id:        v.id,
          name:      v.nameDisplayAs,
          party:     v.latestParty?.abbreviation || '?',
          partyName: v.latestParty?.name || 'Unknown',
          startDate: v.latestHouseMembership?.membershipStartDate?.slice(0, 10) || null,
        };
      }
    }
  };

  const parliamentFetch = (skip, take) =>
    fetch(
      `https://members-api.parliament.uk/api/Members/Search?House=1&IsCurrentMember=true&skip=${skip}&take=${take}`,
      {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; ASVA-Scorecard/1.0)',
          'Accept-Language': 'en-GB,en;q=0.9',
          'Referer': 'https://members.parliament.uk/',
        },
      }
    );

  try {
    const firstRes = await parliamentFetch(0, REQUESTED_TAKE);
    if (!firstRes.ok) {
      return json({ error: `Parliament API returned ${firstRes.status}` }, 502);
    }
    const firstData = await firstRes.json();
    absorb(firstData.items);

    const total = firstData.totalResults || 0;
    // The API silently caps how many items it actually returns per page
    // (currently 20) regardless of the `take` we ask for — step by what it
    // actually gave us, not what we requested, or later pages get skipped
    // over entirely and most of the roster goes missing (this was the bug:
    // requesting take=100 but only ever receiving 20 meant each 100-wide
    // stride left 80 members unfetched).
    const pageSize = (firstData.items && firstData.items.length) || REQUESTED_TAKE;

    if (total > pageSize) {
      const pages = [];
      for (let skip = pageSize; skip < total; skip += pageSize) {
        pages.push(parliamentFetch(skip, REQUESTED_TAKE).then(r => r.ok ? r.json() : { items: [] }));
      }
      for (const page of await Promise.all(pages)) absorb(page.items);
    }

    return json(map, 200, `public, max-age=${EDGE_TTL}`);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

function json(data, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
    },
  });
}
