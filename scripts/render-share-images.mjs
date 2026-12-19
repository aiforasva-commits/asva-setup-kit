// scripts/render-share-images.mjs
//
// Draws the share links' 1200×630 preview images and uploads the ones that
// changed. Run hourly (in practice every few hours) by .github/workflows/share-images.yml (Pages Functions
// can't schedule themselves, and drawing needs a browser's canvas).
//
// Opens the live site's og-render.html in headless Chromium, so every image is
// drawn by the site's own share-og.js / share-cards.js with live data, then:
//   1. asks the page for every card and its content signature,
//   2. renders and uploads each card whose signature differs from the current
//      manifest (all of them with FORCE=1),
//   3. posts the new manifest, which also tidies away superseded images.
//
// Env: BASE_URL (default the live site), AGENT_INGEST_SECRET, FORCE=1 to
// re-render everything. Needs the `playwright` package and its Chromium.

import { chromium } from 'playwright';

const BASE = (process.env.BASE_URL || 'https://aisafetyvoteralliance.co.uk').replace(/\/+$/, '');
const SECRET = (process.env.AGENT_INGEST_SECRET || '').trim();
const FORCE = /^(1|true|yes)$/i.test(process.env.FORCE || '');
const CONCURRENCY = 4;

if (!SECRET) { console.error('AGENT_INGEST_SECRET is not set'); process.exit(1); }

async function post(body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(BASE + '/api/share-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SECRET },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    if (attempt >= 3 || res.status < 500) throw new Error(`${body.action} ${body.key || ''} failed (${res.status}): ${text}`);
    await new Promise(r => setTimeout(r, 2000 * attempt));
  }
}

const prev = (await (await fetch(BASE + '/api/share-images')).json()).cards || {};
console.log(`Current manifest: ${Object.keys(prev).length} cards`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto(BASE + '/og-render.html', { waitUntil: 'load' });
  await page.waitForFunction(() => window.ASVAShareOG, null, { timeout: 30000 });
  const cards = await page.evaluate(() => window.ASVAShareOG.listCards());

  // A failed data fetch would list (almost) no MPs; don't let that replace a
  // full manifest with an empty one.
  const mpCount = cards.filter(c => c.key.startsWith('mp/')).length;
  const prevMpCount = Object.keys(prev).filter(k => k.startsWith('mp/')).length;
  if (mpCount < 600 || mpCount < prevMpCount * 0.95) {
    throw new Error(`Only ${mpCount} MP cards listed (manifest has ${prevMpCount}); not updating.`);
  }

  const todo = cards.filter(c => FORCE || !prev[c.key] || prev[c.key].sig !== c.sig);
  console.log(`${cards.length} cards, ${todo.length} to render${FORCE ? ' (forced)' : ''}`);

  const failed = new Set();
  let done = 0;
  async function worker() {
    for (let c; (c = todo.shift()); ) {
      try {
        const png = await page.evaluate(key => window.ASVAShareOG.render(key), c.key);
        await post({ action: 'upload', key: c.key, sig: c.sig, png: png.split(',')[1] });
        if (++done % 50 === 0) console.log(`  ${done} uploaded`);
      } catch (e) {
        failed.add(c.key);
        console.error(`  ${c.key}: ${e.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`Uploaded ${done}, failed ${failed.size}`);

  // A card whose upload failed keeps its previous image, if it had one.
  const manifest = {};
  for (const c of cards) {
    if (!failed.has(c.key)) manifest[c.key] = { sig: c.sig, meta: c.meta };
    else if (prev[c.key]) manifest[c.key] = { sig: prev[c.key].sig, meta: prev[c.key].meta };
  }
  const result = await post({ action: 'manifest', cards: manifest });
  console.log(`Manifest written: ${result.cards} cards, ${result.removed} old images removed`);
  if (failed.size) process.exitCode = 1;
} finally {
  await browser.close();
}
