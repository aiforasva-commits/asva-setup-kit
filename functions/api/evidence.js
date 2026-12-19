// functions/api/evidence.js
// GET /api/evidence
// Public, read-only. Lists the files in the site's evidence/ folder (constituent
// correspondence forwarded by ASVA members), each with its URL, so the research
// skill can check for an MP's reply without guessing filenames. The files
// themselves are already public at /evidence/<file>; Pages just has no directory
// listing, so the build writes evidence/index.json (see
// scripts/build-constituency-pages.js) and this serves it.

import { json } from '../../lib/admin-auth.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const url = new URL('/evidence/index.json', context.request.url);
  let index = null;
  try {
    const res = context.env && context.env.ASSETS ? await context.env.ASSETS.fetch(url) : await fetch(url);
    // A missing asset can come back as the site's HTML page, so only accept JSON.
    if (res.ok) index = await res.json().catch(() => null);
  } catch (e) {
    console.error('evidence index read error:', e.message || e);
  }
  if (!index || !Array.isArray(index.files)) {
    return json({ error: 'Evidence index not built' }, 503, { 'Cache-Control': 'no-store' });
  }

  const origin = new URL(context.request.url).origin;
  return json({
    generated_at: index.generated_at || null,
    files: index.files.map(name => ({ name, url: `${origin}/evidence/${encodeURIComponent(name)}` })),
  }, 200, { 'Cache-Control': 'no-store' });
}
