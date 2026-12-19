// functions/card.js
// GET /card — the QR code on the printed protest cards.
// Counts the scan and sends the visitor on to the homepage, tagged ?src=card
// so a pledge they go on to sign can be counted too (lib/source-link.js).
// Printing this short link, rather than the homepage itself, means where the
// cards lead can be changed later (SOURCES in lib/sources.js) without
// reprinting them.

import { sourceRedirect } from '../lib/source-link.js';

export function onRequest(context) {
  return sourceRedirect(context, 'card');
}
