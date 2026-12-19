// functions/api/link-check.js
// ANY /api/link-check?t=<confirm_token>
//
// The hidden "trap" link in confirmation emails (see trapLinkHTML in
// lib/comms-templates.js). People can't see it, so anything that requests it
// is an automated link scanner. We stamp scanner_hit_at on the matching
// member, and /api/confirm then refuses to auto-confirm that member for a
// couple of minutes (the page shows a "Confirm my email" button instead).
//
// Always answers with the same bland 200, whatever happens, so it reveals
// nothing about whether the token exists.

import { createClient } from '@supabase/supabase-js';

export async function onRequest(context) {
  const token = (new URL(context.request.url).searchParams.get('t') || '').trim();
  const supabaseUrl = (context.env.SUPABASE_URL || '').trim();
  const supabaseKey = (context.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (token && token.length <= 100 && supabaseUrl && supabaseKey) {
    try {
      const supabase = createClient(supabaseUrl, supabaseKey);
      const { error } = await supabase
        .from('members')
        .update({ scanner_hit_at: new Date().toISOString() })
        .eq('confirm_token', token);
      if (error) console.error('link-check stamp error (has link_scanner.sql been run?):', error.message || error);
    } catch (e) {
      console.error('link-check error:', e?.message || e);
    }
  }

  return new Response('<!doctype html><title>OK</title>', {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
