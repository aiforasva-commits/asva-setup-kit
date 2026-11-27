// workers/cleanup-cron/worker.js
// A standalone Cloudflare Worker whose only job is to call
// /api/unconfirmed-cleanup once a day. Pages Functions can't schedule
// themselves, and GitHub's free scheduler delays or drops runs, so this
// Worker's cron trigger is the daily scheduler. The GitHub workflow
// (.github/workflows/unconfirmed-cleanup.yml) stays for manual runs.
//
// Set up in the Cloudflare dashboard, or deploy from this folder with
// `npx wrangler deploy` (see wrangler.toml):
//   • Cron trigger: "0 10 * * *" (UTC, once a day).
//   • Secret CLEANUP_CRON_SECRET: same value as the Pages project's variable
//     of that name, which lets a caller run the cleanup and nothing else.
//   • Variable SITE_BASE_URL: your site's address, e.g. https://example.org

const MAX_CALLS = 20;   // each call sends at most 20 reminders

async function runCleanup(env) {
  const base = (env.SITE_BASE_URL || '').trim().replace(/\/$/, '');
  const secret = (env.CLEANUP_CRON_SECRET || '').trim();
  if (!base) throw new Error('SITE_BASE_URL is not set');
  if (!secret) throw new Error('CLEANUP_CRON_SECRET is not set');

  // Keep calling while a backlog remains and the last call made progress
  // (a failing sender stops it), as the GitHub workflow does.
  for (let i = 1; i <= MAX_CALLS; i++) {
    const res = await fetch(`${base}/api/unconfirmed-cleanup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Cleanup request failed: ${res.status} ${body}`);
    console.log(`Run ${i}: ${body}`);
    const result = JSON.parse(body);
    if (!result.remaining_reminders || !result.reminded) break;
  }
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCleanup(env));
  },
};
