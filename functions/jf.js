// functions/jf.js
// GET /jf: A supporter's referral link to the homepage. Counts the visit and
// sends the visitor on to the homepage, tagged ?src=jf so a pledge they go on
// to sign is counted too (lib/source-link.js). Golden Path → Sharing.

import { sourceRedirect } from '../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'jf');
}
