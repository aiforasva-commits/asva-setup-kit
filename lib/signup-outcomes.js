// lib/signup-outcomes.js
// Counts, per day and broad email provider, how unconfirmed sign-ups end:
// confirmed (functions/api/confirm.js) or deleted unconfirmed
// (functions/api/unconfirmed-cleanup.js). Writes to signup_outcomes via the
// bump_signup_outcome() function (supabase/signup_outcomes.sql).
//
// Counts only. The email address is reduced to a coarse provider bucket here and
// is never written anywhere; the stored row is just (day, provider, outcome, count).
// Fails soft: a confirmation or cleanup run never depends on it.

// Domain → bucket. Anything not listed is 'other'. Extend freely; the buckets are
// what the Supabase query in supabase/signup_outcomes.sql reports on.
const PROVIDER_BY_DOMAIN = {
  'gmail.com': 'gmail', 'googlemail.com': 'gmail',
  'outlook.com': 'microsoft', 'outlook.co.uk': 'microsoft', 'hotmail.com': 'microsoft',
  'hotmail.co.uk': 'microsoft', 'live.com': 'microsoft', 'live.co.uk': 'microsoft', 'msn.com': 'microsoft',
  'icloud.com': 'apple', 'me.com': 'apple', 'mac.com': 'apple',
  'yahoo.com': 'yahoo', 'yahoo.co.uk': 'yahoo', 'ymail.com': 'yahoo', 'rocketmail.com': 'yahoo',
  'proton.me': 'proton', 'protonmail.com': 'proton', 'pm.me': 'proton',
  'btinternet.com': 'uk_isp', 'bt.com': 'uk_isp', 'sky.com': 'uk_isp',
  'virginmedia.com': 'uk_isp', 'talktalk.net': 'uk_isp', 'ntlworld.com': 'uk_isp',
};

export function emailProvider(email) {
  const raw = String(email ?? '');
  const at = raw.lastIndexOf('@');
  const domain = at === -1 ? '' : raw.slice(at + 1).trim().toLowerCase();
  return PROVIDER_BY_DOMAIN[domain] || 'other';
}

// rows: [{ email, constituency }] for unconfirmed sign-ups the cleanup job has
// just deleted. Everything goes in ONE RPC (bump_expired_counts, see
// supabase/constituency_expired.sql), so the job's subrequest count stays flat
// however many rows a run deletes. Counts by provider and by constituency; a
// row with no constituency is counted by provider only.
export async function countExpiredSignups(supabase, rows) {
  if (!rows.length) return;
  try {
    const providers = {};
    const constituencies = {};
    for (const row of rows) {
      const provider = emailProvider(row.email);
      providers[provider] = (providers[provider] || 0) + 1;
      if (row.constituency) {
        constituencies[row.constituency] = (constituencies[row.constituency] || 0) + 1;
      }
    }
    const { error } = await supabase.rpc('bump_expired_counts', {
      p_providers: providers, p_constituencies: constituencies,
    });
    if (error) console.error('expired count error:', error.message || error);
  } catch (e) {
    console.error('expired count error:', e?.message || e);
  }
}

// rows: [{ email }] for sign-ups that just reached `outcome`
// ('confirmed' | 'expired'). One RPC per provider present, so a whole cleanup
// run costs at most a handful of calls.
export async function countSignupOutcomes(supabase, rows, outcome) {
  try {
    const byProvider = new Map();
    for (const row of rows) {
      const provider = emailProvider(row.email);
      byProvider.set(provider, (byProvider.get(provider) || 0) + 1);
    }
    for (const [provider, count] of byProvider) {
      const { error } = await supabase.rpc('bump_signup_outcome', {
        p_provider: provider, p_outcome: outcome, p_count: count,
      });
      if (error) console.error('signup outcome count error:', error.message || error);
    }
  } catch (e) {
    console.error('signup outcome count error:', e?.message || e);
  }
}
