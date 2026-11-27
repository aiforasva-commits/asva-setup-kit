// lib/private-files.js
// Keeps the repo's internal files (design notes, SQL, server code, Claude
// instructions, scripts and their data) off the public site.
//
// The site is deployed from the repo root (pages_build_output_dir = "."), so
// every file in the repo would otherwise be served as-is. Each private path
// has a small route file under functions/ that re-exports onRequest below:
//
//   functions/docs/[[path]].js        functions/.claude/[[path]].js
//   functions/supabase/[[path]].js    functions/.github/[[path]].js
//   functions/lib/[[path]].js         functions/CLAUDE.md.js
//   functions/scripts/[[path]].js     functions/package.json.js
//   functions/workers/[[path]].js     functions/package-lock.json.js
//   functions/brand/README.md.js      functions/wrangler.toml.js
//                                     functions/.dev.vars.example.js
//                                     functions/.gitignore.js
//
// To hide another file or folder, add another route file like these. Don't
// list these paths in robots.txt: that would point people at them.
//
// Someone signed in on the Golden Path page (a valid admin session cookie)
// gets the file, and so does a request carrying the agent secret
// (Authorization: Bearer <AGENT_INGEST_SECRET>): the scheduled research and
// skill-review tasks have no repo access and download the research-mps skill
// from /.claude/skills/ this way. Everyone else gets exactly what any made-up
// URL gets (the homepage, via the site's normal fallback), so nothing hints
// that the file exists or that a login would unlock it.
//
// Server code reading these files with env.ASSETS.fetch (for example
// functions/api/signatories/rebuild.js reading scripts/data) is unaffected:
// that goes straight to the static files, not through these routes.

import { requireAdmin, agentSecretOk } from './admin-auth.js';

// A path that is never a real file, so the asset server answers it with its
// usual fallback for unknown URLs.
const MISSING = '/__asva-no-such-page__';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method === 'GET' || request.method === 'HEAD') {
    let allowed = agentSecretOk(context);
    if (!allowed) {
      try { allowed = !!(await requireAdmin(context)); } catch (_) { allowed = false; }
    }
    if (allowed) {
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'private, no-store');
      return out;
    }
  }

  return env.ASSETS.fetch(new Request(new URL(MISSING, url.origin), request));
}
