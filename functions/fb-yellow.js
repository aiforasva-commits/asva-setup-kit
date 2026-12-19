// functions/fb-yellow.js
// GET /fb-yellow — the link used in the 'yellow' Facebook/Instagram advert. Same
// as /fb (functions/fb.js), but counted separately so adverts can be compared
// on the Golden Path page's Sharing tab.

import { sourceRedirect } from '../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'fb-yellow');
}
