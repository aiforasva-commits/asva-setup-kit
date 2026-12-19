// share-og.js — the 1200×630 link-preview ("og:image") versions of the share
// cards: one per MP, plus the national overview and pledge cards. Loaded only
// by og-render.html, which the scheduled renderer
// (scripts/render-share-images.mjs, run by .github/workflows/share-images.yml)
// opens in a headless browser to draw every card and upload the images that
// changed. functions/s/ serves them as each share link's preview.
//
// Drawn with share-cards.js's own palette, fonts and parts (window.ASVACards)
// so they always match the cards on the site. The layouts are the reviewed
// mockups in docs/design/link-previews/; every number is canvas pixels and
// text y values are baselines. Bump LAYOUT_VERSION after changing anything
// here so the next run re-renders every image rather than only changed ones.
(function(){
  var LAYOUT_VERSION = 1;
  var S = window.ASVACards, W = 1200, H = 630;
  var NAVY = S.MP_NAVY, CREAM = S.MP_CREAM, RED = S.RED, SERIF = S.SERIF, SANS = S.SANS;

  function base(ctx, navyH){
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = CREAM; ctx.fillRect(0,0,W,H);
    ctx.fillStyle = NAVY; ctx.fillRect(0,0,W,navyH);
  }
  function underline(ctx, x, y, w){ ctx.fillStyle = RED; S.roundRect(ctx, x, y, w, 8, 4); ctx.fill(); }

  // MP: the card's header, A–F scale and grade word, then the MP beside the
  // "Rated by ASVA" mark along the bottom.
  var MP_ROW = { cy: 236, smallR: 50, smallGap: 100, bigGap: 168, smallLetter: 62, smallLetterDy: 20,
                 bigROuter: 118, bigR: 104, bigLetter: 148, bigLetterDy: 49 };
  function drawMpOG(ctx, mp, photo, logoCard){
    base(ctx, MP_ROW.cy);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '400 74px ' + SERIF;
    S.boldSerifText(ctx, 'MY MP’S AI SAFETY GRADE', W/2, 92, 74, 0.02);
    S.drawGradeRow(ctx, { w: W, row: MP_ROW }, mp.grade);
    ctx.fillStyle = NAVY; ctx.font = '400 70px ' + SERIF;
    S.boldSerifText(ctx, S.GRADE_WORD[mp.grade] || S.GRADE_WORD['?'], W/2, 394, 70, 0.02);

    var p = { cx: 160, cy: 510, r: 64 };
    ctx.save();
    ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r, 0, Math.PI*2); ctx.clip();
    if(photo){
      var iw = photo.naturalWidth || photo.width, ih = photo.naturalHeight || photo.height;
      var sc = Math.max(2*p.r/iw, 2*p.r/ih);
      ctx.fillStyle = '#fff'; ctx.fillRect(p.cx-p.r, p.cy-p.r, 2*p.r, 2*p.r);
      ctx.drawImage(photo, p.cx - iw*sc/2, p.cy - ih*sc/2, iw*sc, ih*sc);
    } else {
      ctx.fillStyle = NAVY; ctx.fillRect(p.cx-p.r, p.cy-p.r, 2*p.r, 2*p.r);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 ' + Math.round(p.r*0.64) + 'px ' + SANS;
      ctx.fillText(initials(mp.name), p.cx, p.cy + 3);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
    ctx.strokeStyle = NAVY; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r + 1, 0, Math.PI*2); ctx.stroke();

    var tx = 242, maxW = 600;                       // stops short of the logo
    ctx.textAlign = 'left'; ctx.fillStyle = NAVY;
    var name = mp.name + (/\bMP$/i.test(mp.name) ? '' : ' MP');
    S.fitFont(ctx, name, '400', SERIF, 50, 30, maxW);
    var ns = parseFloat(ctx.font.match(/(\d+(?:\.\d+)?)px/)[1]);
    S.boldSerifText(ctx, name, tx, 506, ns, 0.02);
    var cons = (mp.constituency || '').toUpperCase();
    S.fitFont(ctx, cons, '400', SANS, 24, 14, maxW);
    ctx.fillText(cons, tx, 544);

    if(logoCard){
      var lh = 70, lw = lh * logoCard.naturalWidth / logoCard.naturalHeight, lx = 934;
      ctx.textAlign = 'center'; ctx.font = '400 22px ' + SANS;
      ctx.fillText('RATED BY', lx + lw/2, 488);
      ctx.drawImage(logoCard, lx, 496, lw, lh);
    }
  }
  function initials(name){
    var parts = String(name || '').replace(/^(Rt Hon|Sir|Dame|Dr|Mr|Mrs|Ms|Miss)\s+/i,'').trim().split(/\s+/);
    return (((parts[0]||'')[0] || '') + ((parts[parts.length-1]||'')[0] || '')).toUpperCase() || 'MP';
  }

  // National: the stat and the hex map on navy, then the logo, A–F counts
  // and call to action on cream.
  function drawNationalOG(ctx, d, logoCard){
    base(ctx, 470);
    var B = S.NAT_MAP_BOUNDS, s = 0.52, ox = 1032 - (B.maxX - B.minX)*s, oy = 22;
    d.seats.forEach(function(p){
      ctx.fillStyle = p.g === '?' ? S.NAT_UNRATED_MAP : (S.GRADE_COLOUR[p.g] || S.NAT_UNRATED_MAP);
      ctx.fill(S.hexFlatPath(ox + (p.cx - B.minX)*s, oy + (p.cy - B.minY)*s, B.hexR*s*0.86));
    });
    var cx = 359;
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = '400 50px ' + SERIF; S.boldSerifText(ctx, 'Out of ' + d.total + ' MPs', cx, 79, 50, 0.02);
    ctx.font = '400 176px ' + SERIF; S.boldSerifText(ctx, String(d.unrated), cx, 242, 176, 0.02);
    ctx.font = '400 58px ' + SERIF;
    S.boldSerifText(ctx, 'have no clear stance', cx, 325, 58, 0.02);
    S.boldSerifText(ctx, 'on AI safety.', cx, 395, 58, 0.02);
    var lw = ctx.measureText('on AI safety.').width;
    underline(ctx, cx - lw/2, 417, lw);

    var r = 36, step = 2*r + 2, order = ['A','B','C','?','D','E','F'], cy = 520, x0 = W/2 - 3*step;
    order.forEach(function(g, i){
      var x = x0 + i*step;
      ctx.fillStyle = g === '?' ? S.UNRATED_COLOUR : S.GRADE_COLOUR[g]; ctx.fill(S.hexFlatPath(x, cy, r));
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '400 42px ' + SERIF;
      S.boldSerifText(ctx, g, x, cy + 15, 42, 0.015);
      ctx.fillStyle = NAVY; ctx.font = '700 26px ' + SANS; ctx.fillText(String(d.counts[g] || 0), x, cy + 74);
    });
    // Centred lines, the block's right edge at 1121.
    ctx.fillStyle = NAVY; ctx.font = '400 27px ' + SANS; ctx.textAlign = 'center';
    var ctaX = 1121 - ctx.measureText('take a stand.').width/2;
    ctx.fillText('Make them', ctaX, 538); ctx.fillText('take a stand.', ctaX, 572);
    if(logoCard){
      var lh = 74; ctx.drawImage(logoCard, 52, 512, lh * logoCard.naturalWidth / logoCard.naturalHeight, lh);
    }
  }

  // Pledge: the card's title in one line, the ballot across the navy/cream
  // line, then JOIN ME.
  function drawPledgeOG(ctx, logoDark){
    base(ctx, 330);
    if(logoDark){
      var A = S.NAT_LOGO_ART, lh = 58, lw = lh*A.w/A.h;
      ctx.drawImage(logoDark, A.x, A.y, A.w, A.h, W/2 - lw/2, 26, lw, lh);
    }
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '400 80px ' + SERIF;
    S.boldSerifText(ctx, 'I’VE PLEDGED MY VOTE FOR', W/2, 172, 80, 0.02);
    S.drawBallot(ctx, { cx: W/2, top: 206, scale: 0.6 });
    ctx.fillStyle = NAVY; ctx.font = '400 74px ' + SERIF;
    S.boldSerifText(ctx, 'JOIN ME', W/2, 564, 74, 0.02);
    var cw = ctx.measureText('JOIN ME').width;
    underline(ctx, W/2 - cw/2, 585, cw);
  }

  // A short, stable signature of what a card shows, so the renderer only
  // redraws (and re-uploads) cards whose content changed. FNV-1a.
  function sig(str){
    var h = 0x811c9dc5;
    str = LAYOUT_VERSION + '|' + str;
    for(var i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }

  // Every card there is now, keyed as the share links name them
  // ('pledge', 'national', 'mp/<slug>'), each with its signature and the
  // details the link preview's title and description use.
  var cards = null;
  function listCards(){
    return Promise.all([S.fetchCardData(), S.loadNationalData()]).then(function(res){
      var d = res[0], nat = res[1], out = {};
      out.pledge = { sig: sig('pledge'), meta: {} };
      if(nat){
        // grades: every seat's grade, one letter each in the site data's seat
        // order (N = DNR), so the share page can draw its national card from
        // the same snapshot as this image (share-cards.js).
        out.national = { sig: sig(nat.seats.map(function(p){ return p.g; }).join('')),
          meta: { total: nat.total, unrated: nat.unrated, grades: nat.seats.map(function(p){ return p.g === 'DNR' ? 'N' : p.g; }).join('') }, data: nat };
      }
      ((d.data && d.data.hexMap) || []).forEach(function(seat){
        var mp = S.resolveMpFrom(seat.name, d.ratings, d.mps, d.data);
        if(!mp || !mp.name) return;
        var slug = S.slugify(mp.constituency || seat.name);
        if(!slug || out['mp/' + slug]) return;
        out['mp/' + slug] = {
          sig: sig([mp.name, mp.constituency, mp.grade || '', mp.photoId || ''].join('|')),
          meta: { name: mp.name, constituency: mp.constituency, grade: mp.grade || null },
          data: mp
        };
      });
      cards = out;
      return Object.keys(out).map(function(k){ return { key: k, sig: out[k].sig, meta: out[k].meta }; });
    });
  }

  var logos = null;
  function loadLogos(){
    return logos || (logos = Promise.all([S.loadImage('ASVA_Logo_card.png?v=3'), S.loadImage(S.NAT_LOGO_SRC), S.cardFontsReady()]));
  }
  // Draws one card (after listCards()) and resolves to a PNG data URL.
  function render(key){
    var c = cards && cards[key];
    if(!c) return Promise.reject(new Error('unknown card ' + key));
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    return loadLogos().then(function(l){
      if(key === 'pledge'){ drawPledgeOG(ctx, l[1]); return; }
      if(key === 'national'){ drawNationalOG(ctx, c.data, l[0]); return; }
      return S.loadPhoto(c.data.photoId).then(function(photo){ drawMpOG(ctx, c.data, photo, l[0]); });
    }).then(function(){ return canvas.toDataURL('image/png'); });
  }

  window.ASVAShareOG = { listCards: listCards, render: render, width: W, height: H };
})();
