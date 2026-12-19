// functions/s/[[path]].js
// The share links: /s/pledge, /s/national and /s/mp/<constituency-slug>.
//
// Social platforms build a link's preview from the page's og: tags, so each
// link gets its own page whose preview image is that card (the 1200×630
// versions in lib/share-images.js's manifest), with a title naming what it
// shows. People who open the link are sent straight on to the real page —
// the pledge, the national overview, or the seat's scorecard — by script
// only. Crawlers don't run scripts, but Facebook's does follow a meta
// refresh or a canonical link to the destination and takes that page's
// preview instead, so this page has neither; og:url points back at the
// share link itself, so the preview stays this card's.
//
// Until the renderer has drawn a card (or if the manifest can't be read) the
// link still works, just with the site's usual banner as its preview.

import { readManifest } from '../../lib/share-images.js';
import { slugify } from '../../lib/slug.js';
import { isSource } from '../../lib/sources.js';
import { countSourceVisit } from '../../lib/source-link.js';

const BANNER = 'https://aisafetyvoteralliance.co.uk/og-banner.png';
const GRADE_WORD = { A: 'Excellent', B: 'Supportive', C: 'Adequate', D: 'Sceptical', E: 'Opposed', F: 'Hostile', DNR: 'Unresponsive' };

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function describe(parts, card) {
  const meta = (card && card.meta) || {};
  if (parts[0] === 'pledge' && parts.length === 1) {
    return {
      to: '/pledge.html',
      title: 'I’ve pledged my vote for AI safety. Join me.',
      description: 'Sign the pledge to factor AI safety into how you vote at the next election.',
    };
  }
  if (parts[0] === 'national' && parts.length === 1) {
    const stat = meta.total && meta.unrated != null
      ? `Out of ${meta.total} MPs, ${meta.unrated} have no clear stance on AI safety.`
      : 'How every UK MP is graded on AI safety.';
    return {
      to: '/overview.html',
      title: stat,
      description: 'See how every UK MP has been graded on AI safety, and make them take a stand.',
    };
  }
  if (parts[0] === 'mp' && parts.length === 2 && parts[1] === slugify(parts[1])) {
    const g = (meta.grade || '').toUpperCase();
    const name = meta.name ? meta.name + (/\bMP$/i.test(meta.name) ? '' : ' MP') : null;
    let title = 'My MP’s AI safety grade';
    if (name && /^[A-F]$/.test(g)) title = `${name}’s AI safety grade: ${g} (${GRADE_WORD[g]})`;
    else if (name) title = `${name}’s AI safety grade: ${g === 'DNR' ? 'Unresponsive' : 'Unclear'}`;
    return {
      // The scorecard picks the seat from ?constituency=, and card=1 opens
      // this MP's card over it first — what the person clicked to see.
      // mp= names them in the card's loading message (the page tidies it away).
      to: meta.constituency ? `/scorecard?constituency=${encodeURIComponent(meta.constituency)}&card=1${meta.name ? '&mp=' + encodeURIComponent(meta.name) : ''}` : '/scorecard',
      title,
      description: 'We’ve graded every UK MP on AI safety. See what mark your MP got, and the evidence behind it.',
    };
  }
  return null;
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const parts = [].concat(params.path || []).map(p => String(p).toLowerCase());
  const origin = new URL(request.url).origin;

  const key = parts.join('/');
  const manifest = await readManifest(env, request);
  const card = manifest.cards[key];
  const d = describe(parts, card);
  if (!d) return Response.redirect(origin + '/', 302);
  // A seat the renderer doesn't know (a mistyped link): the scorecard's search.
  if (parts[0] === 'mp' && !card && Object.keys(manifest.cards).length) return Response.redirect(origin + '/scorecard', 302);

  const image = card && card.path && manifest.imageBase ? manifest.imageBase + card.path : BANNER;
  const self = origin + '/s/' + key;
  // A tagged link, such as the "Tell a friend" message's /s/pledge?src=friend:
  // count the visit and pass the tag on, so a pledge signed from it is counted
  // too (source-tag.js, functions/api/pledge.js). The preview stays the same.
  const src = new URL(request.url).searchParams.get('src');
  const tagged = isSource(src);
  if (tagged) countSourceVisit(context, src);
  const to = origin + d.to + (tagged ? (d.to.includes('?') ? '&' : '?') + 'src=' + encodeURIComponent(src) : '');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${esc(d.title)} | ASVA</title>
<meta name="robots" content="noindex" />
<meta name="description" content="${esc(d.description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="AI Safety Voter Alliance" />
<meta property="og:url" content="${esc(self)}" />
<meta property="og:title" content="${esc(d.title)}" />
<meta property="og:description" content="${esc(d.description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:image:type" content="image/png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${esc(d.title)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(d.title)}" />
<meta name="twitter:description" content="${esc(d.description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<script>location.replace(${JSON.stringify(to)});</script>
</head>
<body>
<p><a href="${esc(to)}">Continue to the AI Safety Voter Alliance</a></p>
</body>
</html>`;

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Short, so a re-rendered card's new image is picked up within minutes.
      'Cache-Control': tagged ? 'no-store' : 'public, max-age=300',
    },
  });
}
