// lib/signatory-store.js
// The signatory snapshot ingest should check drafts against: the newest copy
// stored by POST /api/signatories/rebuild (Supabase signatory_snapshots), when it
// is at least as new as the committed lib/signatory-snapshot.js, else the
// committed file. Fails soft to the committed file, so a missing table or a read
// error never blocks ingest.

import { SIGNATORY_SNAPSHOT } from './signatory-snapshot.js';

export async function loadSnapshot(supabase) {
  try {
    const { data, error } = await supabase
      .from('signatory_snapshots')
      .select('snapshot, generated_at')
      .order('generated_at', { ascending: false })
      .limit(1);
    if (error) throw error;
    const row = data && data[0];
    const stored = row && row.snapshot;
    if (stored && stored.controlai && stored.pauseaiPm &&
        String(stored.generatedAt || '') >= String(SIGNATORY_SNAPSHOT.generatedAt)) {
      return stored;
    }
  } catch (e) {
    console.error('signatory snapshot read error (using committed copy):', e.message || e);
  }
  return SIGNATORY_SNAPSHOT;
}
