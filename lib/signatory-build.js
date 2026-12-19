// lib/signatory-build.js
// Builds the signatory snapshot (the shape of lib/signatory-snapshot.js) from the
// live campaign rosters. Shared by:
//   • scripts/build-signatory-snapshot.js — writes the committed JS file, and
//   • POST /api/signatories/rebuild — stores a fresh copy in Supabase, so ingest
//     sees a roster change without waiting for a deploy (lib/signatory-store.js).
//
// Sources (all public):
//   • ControlAI   — https://controlai.org/statement embeds a members.parliament.uk
//                   member ID per signatory; each ID is resolved to house +
//                   constituency via members-api.parliament.uk. Commons members are
//                   kept as MP signatories; Lords are recorded as peers (audit only).
//   • PauseAI PM  — https://pauseai.uk/api/signatories → {name,party,constituency};
//                   MPs kept by their given constituency.
//   • PauseAI DM  — MP lines ("<name>, MP") from the hand-maintained roster in
//                   scripts/data/pauseai-deepmind-signatories.txt (that page is
//                   JS-rendered), matched to the current-MP roster by name.
//
// resolveAllIds (the script's default) looks every ControlAI member ID up in the
// Members API. The endpoint passes false to stay within the Functions subrequest
// limit: a signer whose name already matches a current MP is taken from the
// roster, an obvious peer title skips the lookup, and only the rest hit the API.

const stripAccents = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
const TITLES = new Set(['sir','dr','dame','rt','hon','mr','mrs','ms','the','lord','lady','baroness','rev','revd']);
const ROLES  = new Set(['mp','msp','ms','mla','mc','td','peer','bishop']);
export function normName(s) {
  let toks = stripAccents(String(s)).toLowerCase().replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
  while (toks.length && TITLES.has(toks[0])) toks = toks.slice(1);
  while (toks.length && ROLES.has(toks[toks.length - 1])) toks = toks.slice(0, -1);
  return toks.join(' ').trim();
}

const PEER_TITLE_RE = /^(the\s+)?(lord|lady|baroness|viscount|earl|countess|marquess|duke|bishop|lord bishop)\b/i;

export const LIST_URLS = {
  controlai:       'https://controlai.org/statement',
  pauseaiPm:       'https://pauseai.uk/campaigns',
  pauseaiDeepmind: 'https://pauseai.uk/campaigns/dear-sir-demis-2025',
};

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}
async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.text();
}

// hexMap: the current-MP roster from data.json. deepmindText: the contents of
// pauseai-deepmind-signatories.txt. Returns { snapshot, unresolved }.
export async function buildSnapshot({ hexMap, deepmindText, resolveAllIds = true }) {
  const roster = (hexMap || []).filter(h => h && h.name && h.mpName);
  const consSet = new Set(roster.map(h => h.name));
  const name2cons = new Map();
  for (const h of roster) name2cons.set(normName(h.mpName), h.name);

  const unresolved = [];

  // ── ControlAI: name+memberId from the page, resolved via the Members API ──
  const ctrlHtml = await getText(LIST_URLS.controlai);
  const pairRe = /"([^"]{2,80}?)"\s*,\s*\{"type":\d+,"value":\d+\}\s*,\s*"https:\/\/members\.parliament\.uk\/member\/(\d+)[^"]*"/g;
  const seen = new Set();
  const ctrlIds = [];
  for (const m of ctrlHtml.matchAll(pairRe)) {
    if (seen.has(m[2])) continue;
    seen.add(m[2]);
    ctrlIds.push({ name: m[1], memberId: m[2] });
  }
  if (!ctrlIds.length) throw new Error('ControlAI statement page: no signatories found (page layout changed?)');
  const controlaiSigned = new Set();
  const controlaiPeers = [];
  for (const { name, memberId } of ctrlIds) {
    if (!resolveAllIds) {
      if (PEER_TITLE_RE.test(name.trim())) { controlaiPeers.push(name.trim()); continue; }
      const cons = name2cons.get(normName(name));
      if (cons) { controlaiSigned.add(cons); continue; }
    }
    let v;
    try { v = (await getJson(`https://members-api.parliament.uk/api/Members/${memberId}`)).value; }
    catch { unresolved.push(`ControlAI member ${memberId} (${name}): API error`); continue; }
    const lm = v?.latestHouseMembership || {};
    if (lm.house === 2) { controlaiPeers.push(v.nameDisplayAs); continue; }   // Lords: out of scope
    if (lm.house === 1) {
      if (consSet.has(lm.membershipFrom)) controlaiSigned.add(lm.membershipFrom);
      else unresolved.push(`ControlAI: ${v.nameDisplayAs} → "${lm.membershipFrom}" not in current roster`);
    }
  }

  // ── PauseAI PM (current campaign): constituency given directly ──
  const pm = await getJson('https://pauseai.uk/api/signatories');
  if (!Array.isArray(pm) || !pm.length) throw new Error('PauseAI signatories API: empty or unexpected response');
  const pauseaiPmSigned = new Set();
  for (const s of pm) {
    const c = String(s.constituency || '').trim();
    if (!c) continue;   // Peer
    if (consSet.has(c)) pauseaiPmSigned.add(c);
    else if (name2cons.has(normName(s.name))) pauseaiPmSigned.add(name2cons.get(normName(s.name)));
    else unresolved.push(`PauseAI-PM: ${s.name} → "${c}" not in current roster`);
  }

  // ── PauseAI DeepMind: MP entries from the roster file, by name ──
  const pauseaiDeepmindSigned = new Set();
  for (const line of String(deepmindText || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !/,\s*MP$/.test(t)) continue;
    const nm = t.replace(/,\s*MP$/, '').trim();
    if (name2cons.has(normName(nm))) pauseaiDeepmindSigned.add(name2cons.get(normName(nm)));
    else unresolved.push(`PauseAI-DeepMind: ${nm} → no matching current MP`);
  }

  const sorted = (set) => [...set].sort();
  const snapshot = {
    generatedAt: new Date().toISOString().slice(0, 10),
    controlai:       { listUrl: LIST_URLS.controlai,       signed: sorted(controlaiSigned) },
    pauseaiPm:       { listUrl: LIST_URLS.pauseaiPm,       signed: sorted(pauseaiPmSigned) },
    pauseaiDeepmind: { listUrl: LIST_URLS.pauseaiDeepmind, signed: sorted(pauseaiDeepmindSigned) },
    controlaiPeers:  sorted(new Set(controlaiPeers)),
  };
  return { snapshot, unresolved };
}

// Per-campaign changes between two snapshots, for logs and the rebuild response.
export function diffSnapshots(before, after) {
  const out = {};
  for (const key of ['controlai', 'pauseaiPm', 'pauseaiDeepmind']) {
    const a = new Set(before?.[key]?.signed || []);
    const b = new Set(after?.[key]?.signed || []);
    out[key] = { added: [...b].filter(c => !a.has(c)), removed: [...a].filter(c => !b.has(c)) };
  }
  return out;
}

// The committed lib/signatory-snapshot.js module text for a snapshot.
export function renderSnapshotModule(snapshot) {
  const arr = (list) => '[\n' + list.map(c => '    ' + JSON.stringify(c)).join(',\n') + ',\n  ]';
  return `// lib/signatory-snapshot.js
// AUTHORITATIVE snapshot of which CURRENT MPs have signed each public AI-safety
// campaign, keyed by constituency. GENERATED by scripts/build-signatory-snapshot.js
// — do not edit by hand; re-run the script to refresh. See lib/signatory-status.js.

export const SIGNATORY_SNAPSHOT = {
  generatedAt: ${JSON.stringify(snapshot.generatedAt)},
  controlai: {
    listUrl: '${snapshot.controlai.listUrl}',
    signed: ${arr(snapshot.controlai.signed)},
  },
  pauseaiPm: {
    listUrl: '${snapshot.pauseaiPm.listUrl}',
    signed: ${arr(snapshot.pauseaiPm.signed)},
  },
  pauseaiDeepmind: {
    listUrl: '${snapshot.pauseaiDeepmind.listUrl}',
    signed: ${arr(snapshot.pauseaiDeepmind.signed)},
  },
  // Peers who signed ControlAI — recorded for audit; out of MP-only scope.
  controlaiPeers: ${arr(snapshot.controlaiPeers)},
};

export default SIGNATORY_SNAPSHOT;
`;
}
