// functions/fb-domino.js
// GET /fb-domino — the link used in the 'domino' Facebook/Instagram advert. Same
// as /fb (functions/fb.js), but counted separately so adverts can be compared
// on the Golden Path page's Sharing tab.

import { sourceRedirect } from '../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'fb-domino');
}
