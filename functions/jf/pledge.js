// functions/jf/pledge.js
// GET /jf/pledge: A supporter's referral link straight to the pledge page.
// Same as /jf (functions/jf.js) but counted separately as 'jf-pledge'.

import { sourceRedirect } from '../../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'jf-pledge');
}
