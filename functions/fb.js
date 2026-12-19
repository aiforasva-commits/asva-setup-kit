// functions/fb.js
// GET /fb — the link used in Facebook and Instagram adverts.
// Counts the click and sends the visitor on to the homepage, tagged
// ?src=fb so a pledge they go on to sign can be counted too
// (lib/source-link.js), which gives the adverts' clicks-to-pledges rate on the
// Golden Path page's Sharing tab.

import { sourceRedirect } from '../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'fb');
}
