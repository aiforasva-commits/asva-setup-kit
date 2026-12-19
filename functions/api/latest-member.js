// functions/api/latest-member.js
// Returns the constituency of the most recently confirmed member, so the
// constituency map (member view) can highlight it with a celebratory animation.
// "Most recent" is the time they confirmed their email (confirmed_at). Members
// with no confirmed_at (signups made without email confirmation, or predating
// it) fall back to signed_at. Only confirmed members with a constituency are
// considered — the same rule the constituency_counts view uses — so an
// unconfirmed signup is never surfaced.
// Returns: { "constituency": "Constituency Name" }  (constituency is null if none)

import { createClient } from '@supabase/supabase-js';

export async function onRequest(context) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };

  if (context.request.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = (context.env.SUPABASE_URL || '').trim();
  const supabaseKey = (context.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!supabaseUrl || !supabaseKey) {
    return new Response(JSON.stringify({ constituency: null }), { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const base = () => supabase
      .from('members')
      .select('constituency, confirmed_at, signed_at')
      .eq('confirmed', true)
      .not('constituency', 'is', null);

    // Two cheap queries, combined below: confirmed members with a confirmed_at,
    // and those without one (ranked by signed_at). Postgres can't order by
    // COALESCE(confirmed_at, signed_at) through PostgREST, so compare in JS.
    const [withConfirm, withoutConfirm] = await Promise.all([
      base().not('confirmed_at', 'is', null)
        .order('confirmed_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      base().is('confirmed_at', null)
        .order('signed_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const error = withConfirm.error || withoutConfirm.error;
    if (error) {
      return new Response(JSON.stringify({ constituency: null, _error: error.message }), { status: 200, headers: corsHeaders });
    }

    // Activity time for ranking: confirmed_at, else signed_at. Rows with neither
    // sort last, but are still used if nothing else exists.
    const stamp = r => {
      const t = Date.parse(r.confirmed_at || r.signed_at);
      return Number.isNaN(t) ? -Infinity : t;
    };
    const candidates = [withConfirm.data, withoutConfirm.data].filter(Boolean);
    candidates.sort((a, b) => stamp(b) - stamp(a));
    const latest = candidates[0] || null;

    return new Response(
      JSON.stringify({ constituency: latest ? latest.constituency : null }),
      { status: 200, headers: corsHeaders }
    );
  } catch (e) {
    return new Response(JSON.stringify({ constituency: null, _error: e.message }), { status: 200, headers: corsHeaders });
  }
}
