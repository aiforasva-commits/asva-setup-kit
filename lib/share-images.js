// lib/share-images.js
// The share links' preview images (one per MP, plus the national and pledge
// cards), drawn by share-og.js and uploaded by the scheduled renderer
// (scripts/render-share-images.mjs) into a public Supabase Storage bucket.
// manifest.json in that bucket lists every card's current image:
//   { updated, cards: { 'pledge' | 'national' | 'mp/<slug>': { path, sig, meta } } }
// Each image's path carries its content signature, so a changed card gets a
// new URL and platforms that cached the old preview fetch the new one.

export const BUCKET = 'share-cards';
export const KEY_RE = /^(pledge|national|mp\/[a-z0-9-]{1,80})$/;
export const SIG_RE = /^[a-z0-9]{1,16}$/;

const LIVE_ORIGIN = 'https://aisafetyvoteralliance.co.uk';

export function imagePath(key, sig) {
  return `${key}-${sig}.png`;
}

export function publicBase(env) {
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  return url ? `${url}/storage/v1/object/public/${BUCKET}/` : null;
}

// { imageBase, cards } — or an empty card list if nothing's been rendered
// yet. Preview deployments have no Supabase secrets, so like
// /api/current-ratings they read the live site's copy instead.
export async function readManifest(env, request) {
  const base = publicBase(env);
  try {
    if (base) {
      // A minute's edge cache: the renderer runs every few hours, and every share
      // link's preview reads this.
      const res = await fetch(base + 'manifest.json', { cf: { cacheTtl: 60, cacheEverything: true } });
      if (!res.ok) return { imageBase: base, cards: {} };
      const m = await res.json();
      return { imageBase: base, cards: (m && m.cards) || {} };
    }
    if (new URL(request.url).host === new URL(LIVE_ORIGIN).host) return { imageBase: null, cards: {} };
    const res = await fetch(LIVE_ORIGIN + '/api/share-images', { headers: { accept: 'application/json' } });
    if (!res.ok) return { imageBase: null, cards: {} };
    const m = await res.json();
    return { imageBase: m.imageBase || null, cards: m.cards || {} };
  } catch (e) {
    console.error('share-images manifest error:', e.message || e);
    return { imageBase: null, cards: {} };
  }
}
