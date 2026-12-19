// functions/api/share-images.js
//
// GET /api/share-images
//   Public. The manifest of share-link preview images: { imageBase, cards }.
//   The renderer reads it to work out which cards changed; preview
//   deployments read it from the live site (see lib/share-images.js).
//
// POST /api/share-images
// Authorization: Bearer <AGENT_INGEST_SECRET>
//   { action: 'upload', key, sig, png }   png = base64 PNG; stored at <key>-<sig>.png
//   { action: 'manifest', cards: { key: { sig, meta } } }
//       Writes manifest.json, pointing each card at <key>-<sig>.png, then
//       deletes stored images the manifest no longer points at.
//
// Called by scripts/render-share-images.mjs (.github/workflows/share-images.yml),
// which uploads every changed image first and the manifest last, so a share
// link never points at an image that isn't there yet.

import { makeSupabase, agentSecretOk, json } from '../../lib/admin-auth.js';
import { BUCKET, KEY_RE, SIG_RE, imagePath, readManifest } from '../../lib/share-images.js';

const MAX_PNG_BYTES = 3 * 1024 * 1024;

function decodePng(b64) {
  if (typeof b64 !== 'string') return null;
  const bin = atob(b64.replace(/^data:image\/png;base64,/, ''));
  if (bin.length > MAX_PNG_BYTES) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // PNG signature
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return magic.every((b, i) => bytes[i] === b) ? bytes : null;
}

async function upload(supabase, path, body, contentType, cacheControl) {
  const store = () => supabase.storage.from(BUCKET).upload(path, body, { contentType, cacheControl, upsert: true });
  let { error } = await store();
  // First run: create the (public) bucket, then try again.
  if (error && /not found/i.test(error.message || '')) {
    const made = await supabase.storage.createBucket(BUCKET, { public: true });
    if (made.error && !/already exists/i.test(made.error.message || '')) return made.error;
    ({ error } = await store());
  }
  return error;
}

// Every stored image, as paths relative to the bucket.
async function listImages(supabase) {
  const paths = [];
  for (const folder of ['', 'mp']) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: 1000, offset });
      if (error) throw error;
      for (const f of data || []) {
        if (f.id && /\.png$/.test(f.name)) paths.push(folder ? `${folder}/${f.name}` : f.name);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return paths;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'GET') {
    const m = await readManifest(env, request);
    return json(m, 200, { 'Cache-Control': 'public, max-age=60' });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!agentSecretOk(context)) return json({ error: 'Unauthorized' }, 401);

  const supabase = makeSupabase(env);
  if (!supabase) return json({ error: 'Server not configured' }, 500);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  if (body.action === 'upload') {
    const { key, sig } = body;
    if (!KEY_RE.test(key || '') || !SIG_RE.test(sig || '')) return json({ error: 'Bad key or sig' }, 400);
    const png = decodePng(body.png);
    if (!png) return json({ error: 'Not a PNG, or too large' }, 400);
    // The path changes with the content, so the image itself never needs revalidating.
    const error = await upload(supabase, imagePath(key, sig), png, 'image/png', '31536000');
    if (error) return json({ error: error.message || String(error) }, 502);
    return json({ ok: true, path: imagePath(key, sig) });
  }

  if (body.action === 'manifest') {
    const cards = {};
    for (const [key, c] of Object.entries(body.cards || {})) {
      if (!KEY_RE.test(key) || !SIG_RE.test((c && c.sig) || '')) return json({ error: `Bad card ${key}` }, 400);
      cards[key] = { path: imagePath(key, c.sig), sig: c.sig, meta: c.meta && typeof c.meta === 'object' ? c.meta : {} };
    }
    const manifest = JSON.stringify({ updated: new Date().toISOString(), cards });
    const error = await upload(supabase, 'manifest.json', new TextEncoder().encode(manifest), 'application/json', '60');
    if (error) return json({ error: error.message || String(error) }, 502);

    // Tidy away images nothing points at any more (superseded versions).
    const keep = new Set(Object.values(cards).map(c => c.path));
    let removed = 0;
    try {
      const stale = (await listImages(supabase)).filter(p => !keep.has(p));
      for (let i = 0; i < stale.length; i += 500) {
        const { error: rmError } = await supabase.storage.from(BUCKET).remove(stale.slice(i, i + 500));
        if (rmError) throw rmError;
        removed += Math.min(500, stale.length - i);
      }
    } catch (e) {
      console.error('share-images cleanup error:', e.message || e);
    }
    return json({ ok: true, cards: Object.keys(cards).length, removed });
  }

  return json({ error: 'Unknown action' }, 400);
}
