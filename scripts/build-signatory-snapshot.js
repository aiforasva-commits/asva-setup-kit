// scripts/build-signatory-snapshot.js
// Regenerates lib/signatory-snapshot.js — the authoritative list of which CURRENT
// MPs have signed each public AI-safety campaign, keyed by constituency. Run it to
// refresh coverage after campaigns gain signatories or a new PauseAI letter opens:
//
//   node scripts/build-signatory-snapshot.js
//
// The rosters and how each is read are described in lib/signatory-build.js (shared
// with POST /api/signatories/rebuild). The weekly "Signatory snapshot" Action runs
// this script and commits the result.
//
// The current-MP roster (for name→constituency matching and validation) comes from
// the deployed data.json. Every signer must resolve to a real current seat; the
// script prints any that don't so they can be reconciled before committing.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, renderSnapshotModule } from '../lib/signatory-build.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SITE = process.env.ASVA_SITE_ORIGIN || 'https://aisafetyvoteralliance.co.uk';

async function main() {
  const res = await fetch(`${SITE}/data.json`);
  if (!res.ok) throw new Error(`${SITE}/data.json → ${res.status}`);
  const { hexMap } = await res.json();
  const deepmindText = fs.readFileSync(path.join(HERE, 'data', 'pauseai-deepmind-signatories.txt'), 'utf8');

  const { snapshot, unresolved } = await buildSnapshot({ hexMap, deepmindText });

  if (unresolved.length) {
    console.error('\n⚠  UNRESOLVED signers (reconcile before committing):');
    for (const u of unresolved) console.error('   - ' + u);
    console.error('');
  }

  fs.writeFileSync(path.join(ROOT, 'lib', 'signatory-snapshot.js'), renderSnapshotModule(snapshot));
  console.log(`Wrote lib/signatory-snapshot.js — ControlAI ${snapshot.controlai.signed.length} MPs (+${snapshot.controlaiPeers.length} peers), ` +
    `PauseAI-PM ${snapshot.pauseaiPm.signed.length}, PauseAI-DeepMind ${snapshot.pauseaiDeepmind.signed.length}, unresolved ${unresolved.length}.`);
  if (unresolved.length) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exit(1); });
