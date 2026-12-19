// share-cards.js — the shareable card carousel and share tools, used by the
// email confirmation page (confirmed.html) and the share page (share.html).
// Draws the pledge, "My MP's grade" and national overview cards to <canvas>
// and wires the share buttons to whichever card is showing. Each page
// supplies the same markup (#scWrap and the share controls); the share page
// also has an MP search (#mpSearch) and asks for the visitor's likely MP
// (data-mp-source="local" on #scWrap).
(function(){
  // Turbo can keep an earlier copy of this script alive after leaving a
  // page; only the newest copy sets up a page (see setup()).
  var GEN = window.__asvaCardsGen = (window.__asvaCardsGen || 0) + 1;
  var SUBJECT = 'Making AI safety a voting issue';
  var DEFAULT_MESSAGE = "ASVA is building a voter bloc to make sure AI is developed and regulated safely; before it outpaces our ability to control it. Take a look and add your voice:";
  var current = { text: DEFAULT_MESSAGE, url: '' };

  function siteUrl(path){
    // Share the site, on whatever domain this is served from.
    try { return location.origin + '/' + (path || ''); } catch(e){ return 'https://aisafetyvoteralliance.co.uk/' + (path || ''); }
  }

  // Constituency name -> URL slug, as the static /scorecard/<slug>/ pages and
  // the /s/mp/<slug> link previews use it. Keep in step with lib/slug.js.
  function slugify(name){
    return String(name || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/'/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function flash(btn, labelEl, done){
    if(!btn || !labelEl) return;
    var prev = labelEl.getAttribute('data-base') || labelEl.textContent;
    labelEl.setAttribute('data-base', prev);
    labelEl.textContent = done;
    btn.classList.add('copied');
    clearTimeout(btn._t);
    btn._t = setTimeout(function(){ labelEl.textContent = prev; btn.classList.remove('copied'); }, 1800);
  }

  function copyText(text){
    if(navigator.clipboard && navigator.clipboard.writeText){
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function(resolve, reject){
      try{
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly','');
        ta.style.position = 'absolute'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        ok ? resolve() : reject();
      }catch(e){ reject(e); }
    });
  }

  // ── Card art ─────────────────────────────────────────────────────────
  // Drawn entirely with the Canvas 2D API (not SVG-to-canvas) so the MP
  // photo — the one real external-ish image involved — can be composited
  // in with a plain drawImage() of a same-origin <img>, with no risk of
  // tainting the canvas (and so no risk to the "download image" export).
  var NAVY = '#0b2e42', RED = '#e11f29';
  var GRADE_COLOUR = { A:'#2D5A3D', B:'#4CAF73', C:'#A8D5B0', D:'#F2A0A0', E:'#D94040', F:'#8B1A1A', DNR:'#F0D080', '?':'#cccccc' };
  var GRADE_DISPLAY = { DNR:'?' };
  // The official ASVA shield (brand/asva-shield.svg): navy shield, white box,
  // red tick, as SVG path data in that file's viewBox units. Each layer is
  // solid and drawn over the one before (no cut-outs), so no seams show.
  var SHIELD_VB = [34.5, 19.5, 406.8, 474.2];
  var SHIELD_NAVY_D = 'M233.50,491.54C231.93,491.02 231.09,490.60 228.62,489.13C225.90,487.49 217.42,482.51 214.38,480.75C205.64,475.70 189.53,465.78 182.12,460.88C178.55,458.51 173.94,455.47 171.88,454.13C164.46,449.29 148.57,437.59 141.08,431.46C139.68,430.31 137.83,428.79 136.96,428.08C122.40,416.16 108.20,402.64 97.89,390.88C96.69,389.50 94.76,387.31 93.61,386.00C88.52,380.23 83.15,373.29 77.08,364.62C69.27,353.49 62.34,341.47 57.25,330.24C53.46,321.88 48.90,309.27 45.68,298.25C44.00,292.49 39.99,273.54 40.00,271.38C40.00,270.96 39.77,269.47 39.50,268.05C39.22,266.64 39.00,264.90 38.99,264.18C38.99,263.46 38.77,261.52 38.49,259.88C38.22,258.23 38.00,256.13 38.00,255.22C38.00,254.31 37.84,251.89 37.64,249.85C36.84,241.67 36.76,232.85 36.73,145.85C36.71,65.71 36.74,58.50 37.12,57.60C37.91,55.71 40.22,53.84 43.25,52.65C44.89,52.01 51.50,49.97 55.62,48.83C58.37,48.07 59.32,47.81 63.00,46.77C64.58,46.32 66.61,45.75 67.50,45.50C69.84,44.85 88.37,40.28 95.82,38.52C97.03,38.23 98.25,38.00 98.54,38.00C98.82,38.00 99.97,37.79 101.09,37.53C104.14,36.83 107.79,36.08 111.00,35.49C112.58,35.20 114.55,34.81 115.38,34.63C116.20,34.45 117.38,34.22 118.00,34.14C119.11,33.98 121.35,33.53 126.05,32.52C127.38,32.23 128.88,32.00 129.38,32.00C129.87,32.00 131.26,31.79 132.45,31.52C134.77,31.01 136.98,30.63 140.00,30.21C141.03,30.07 142.59,29.79 143.46,29.59C144.33,29.40 146.23,29.12 147.69,28.98C149.14,28.85 150.41,28.68 150.51,28.62C150.62,28.55 152.20,28.33 154.04,28.11C155.87,27.90 158.32,27.56 159.47,27.36C160.62,27.16 162.14,27.00 162.85,27.00C163.55,26.99 164.82,26.83 165.68,26.63C166.53,26.43 168.89,26.15 170.93,26.01C172.96,25.87 175.27,25.65 176.06,25.52C176.85,25.39 179.32,25.15 181.56,25.00C183.79,24.85 186.30,24.62 187.12,24.48C187.95,24.35 190.76,24.13 193.38,24.00C195.99,23.86 198.80,23.63 199.62,23.48C200.45,23.33 203.26,23.11 205.88,22.99C208.49,22.87 211.30,22.65 212.12,22.52C214.20,22.17 231.70,21.69 241.50,21.72C251.20,21.74 265.29,22.16 268.25,22.50C269.42,22.64 272.85,22.86 275.88,22.99C278.90,23.12 282.94,23.45 284.85,23.73C286.76,24.01 288.60,24.17 288.92,24.09C289.25,24.01 291.51,24.18 293.95,24.47C300.39,25.24 305.22,25.75 308.62,26.02C310.27,26.15 312.64,26.41 313.88,26.61C315.11,26.81 316.97,27.02 318.01,27.09C319.04,27.15 321.07,27.38 322.51,27.60C323.95,27.82 326.81,28.23 328.88,28.51C330.94,28.80 334.00,29.25 335.68,29.52C337.36,29.78 339.14,30.00 339.63,30.00C340.13,30.00 341.56,30.22 342.83,30.48C344.09,30.74 346.48,31.20 348.12,31.50C349.77,31.80 352.19,32.24 353.50,32.50C354.81,32.75 357.23,33.20 358.88,33.49C360.52,33.79 363.00,34.24 364.38,34.50C365.75,34.75 367.32,35.03 367.88,35.11C368.43,35.19 369.55,35.42 370.38,35.62C371.20,35.82 372.94,36.21 374.25,36.50C376.51,37.00 378.61,37.48 383.12,38.51C384.23,38.76 386.25,39.22 387.62,39.52C389.00,39.82 390.63,40.22 391.25,40.40C391.87,40.59 393.95,41.15 395.88,41.66C397.80,42.16 400.11,42.76 401.00,43.00C401.89,43.25 403.98,43.80 405.62,44.23C407.27,44.66 409.30,45.23 410.12,45.48C410.95,45.74 412.52,46.19 413.62,46.49C428.44,50.54 434.79,53.03 437.45,55.84C438.46,56.91 438.76,57.44 439.04,58.64C439.32,59.88 439.38,75.36 439.38,150.88C439.38,241.93 439.28,252.84 438.49,257.69C438.36,258.48 438.14,260.59 438.00,262.38C437.86,264.16 437.64,266.02 437.50,266.50C437.36,266.98 437.13,268.42 437.00,269.69C436.86,270.97 436.59,272.71 436.40,273.57C436.21,274.42 435.93,275.86 435.78,276.75C434.72,283.12 431.88,295.68 430.11,301.75C427.44,310.95 420.99,326.81 415.41,337.93C410.20,348.31 400.17,363.49 390.50,375.60C386.59,380.49 379.48,388.86 375.28,393.50C368.16,401.37 354.53,414.53 344.75,422.98C341.43,425.84 327.36,437.19 325.34,438.64C324.77,439.04 322.92,440.41 321.22,441.68C317.93,444.13 311.89,448.49 306.75,452.11C299.83,456.98 283.98,467.21 277.63,470.89C276.67,471.46 273.96,473.04 271.62,474.41C262.56,479.74 257.30,482.59 246.28,488.14L238.94,491.84L236.91,491.92C235.43,491.98 234.50,491.88 233.50,491.54Z';
  var SHIELD_BOX_D = 'M124.38,338.01C119.83,337.57 115.79,335.19 113.22,331.44C111.92,329.54 111.42,328.32 110.64,325.17L110.00,322.56L110.00,222.97L110.01,123.38L110.63,121.43C110.97,120.36 111.52,118.95 111.85,118.29C112.68,116.67 115.19,113.32 116.42,112.22C119.20,109.72 123.66,107.40 126.72,106.86C129.60,106.34 346.27,106.34 349.69,106.85C353.78,107.47 357.75,109.74 361.42,113.58C364.00,116.28 365.42,118.73 366.23,121.91L366.75,123.94L366.75,221.97C366.76,318.83 366.75,320.03 366.26,322.44C365.44,326.48 364.16,329.53 362.13,332.30C360.76,334.16 357.29,336.30 353.62,337.53L351.88,338.12L239.00,338.15C176.92,338.17 125.34,338.10 124.38,338.01Z';
  var SHIELD_TICK_D = 'M211.07,296.00C210.49,295.88 209.49,295.47 208.86,295.10C208.20,294.71 203.84,290.52 198.54,285.17C187.14,273.67 178.93,265.39 161.37,247.72C150.88,237.17 147.43,233.55 146.87,232.50C146.19,231.24 146.12,230.92 146.12,228.62C146.12,224.58 146.12,224.58 155.47,215.18C164.69,205.91 164.69,205.91 168.37,205.91C172.56,205.91 172.96,206.23 184.84,218.88C188.98,223.28 195.40,229.95 199.12,233.71C202.83,237.47 207.34,242.06 209.12,243.90C210.91,245.75 212.52,247.25 212.70,247.25C213.42,247.25 214.47,246.45 216.36,244.46C217.45,243.31 237.03,223.64 259.87,200.75C282.72,177.86 303.46,156.91 305.97,154.20C312.38,147.30 313.00,146.87 316.66,146.91C320.37,146.96 320.37,146.96 329.54,156.04C338.63,165.04 338.86,165.35 338.87,168.78C338.87,170.52 338.79,170.85 337.88,172.60C336.95,174.37 335.84,175.55 322.50,188.95C309.95,201.56 293.41,218.36 279.39,232.75C277.04,235.16 269.72,242.64 263.11,249.38C256.51,256.11 247.74,265.11 243.62,269.38C239.51,273.64 232.26,281.04 227.51,285.82C217.72,295.69 217.37,295.95 213.97,296.13C212.96,296.18 211.65,296.13 211.07,296.00Z';
  function roundRect(ctx,x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.arcTo(x+w,y,x+w,y+h,r);
    ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);
    ctx.arcTo(x,y,x+w,y,r);
    ctx.closePath();
  }
  // Flat-top hexagon — points left/right, flat edges top/bottom — matching
  // the orientation the National Overview map and its legend use.
  function hexFlatPath(cx, cy, r){
    var dy = r * 0.8660254;
    var pts = [[cx+r,cy],[cx+r/2,cy+dy],[cx-r/2,cy+dy],[cx-r,cy],[cx-r/2,cy-dy],[cx+r/2,cy-dy]];
    var p = new Path2D();
    p.moveTo(pts[0][0], pts[0][1]);
    for(var i=1;i<pts.length;i++) p.lineTo(pts[i][0], pts[i][1]);
    p.closePath();
    return p;
  }
  function drawShieldFull(ctx, cx, cy, size){        // the official shield, `size` tall, centred on (cx, cy)
    var V = SHIELD_VB, s = size / V[3];
    ctx.save(); ctx.translate(cx - (V[0] + V[2]/2)*s, cy - (V[1] + V[3]/2)*s); ctx.scale(s, s);
    ctx.fillStyle = NAVY; ctx.fill(new Path2D(SHIELD_NAVY_D), 'evenodd');
    ctx.fillStyle = '#fff'; ctx.fill(new Path2D(SHIELD_BOX_D), 'evenodd');
    ctx.fillStyle = RED; ctx.fill(new Path2D(SHIELD_TICK_D), 'evenodd');
    ctx.restore();
  }
  function fitFont(ctx, text, weight, family, maxSize, minSize, maxWidth){
    var size = maxSize;
    for(; size > minSize; size--){ ctx.font = weight+' '+size+'px '+family; if(ctx.measureText(text).width <= maxWidth) break; }
    ctx.font = weight+' '+size+'px '+family;
  }
  function truncate(ctx, text, maxWidth){
    if(ctx.measureText(text).width <= maxWidth) return text;
    var t = text;
    while(t.length > 1 && ctx.measureText(t+'…').width > maxWidth) t = t.slice(0,-1);
    return t + '…';
  }
  function initials(name){
    if(!name) return 'MP';
    var parts = name.replace(/^(Rt Hon|Sir|Dame|Dr|Mr|Mrs|Ms|Miss)\s+/i,'').trim().split(/\s+/);
    var a = (parts[0]||'')[0] || '', b = (parts[parts.length-1]||'')[0] || '';
    return (a+b).toUpperCase() || 'MP';
  }

  // Matches the Canva mockups in docs/design/mp-card/. Every number in
  // MP_LAYOUT_P / MP_LAYOUT_L was measured off those exports in canvas
  // pixels; text y values are baselines. Re-check against the mockups with
  // the comparison steps in docs/design/mp-card/README.md after changing
  // anything here.
  //
  // DM Serif Display only ships at weight 400, but Canva renders this
  // design with a synthetic bold — matched by stroking each serif glyph
  // (`bold`, as a fraction of the font size) underneath its fill.
  var MP_NAVY = '#0c2d41', MP_CREAM = '#f4f1ec', MP_URL = '#0b202d';
  var MP_LAYOUT_P = {
    w: 1080, h: 1350, headerH: 452,
    title: [{ text: 'MY MP’S', size: 105, y: 154 }, { text: 'AI SAFETY GRADE', size: 106, y: 274 }],
    // The A–F scale: seven slots (A B C ? D E F) along the header line, the
    // MP's own one drawn large and white-outlined, the rest small and faded.
    row: { cy: 452, smallR: 64, smallGap: 128.5, bigGap: 217.5, smallLetter: 80, smallLetterDy: 26,
           bigROuter: 151.8, bigR: 135, bigLetter: 192, bigLetterDy: 64 },
    word: { size: 106, y: 679 },
    photo: { cx: 265.5, cy: 847, r: 88 },
    textX: 378, textRight: 1050, name: { size: 66.5, y: 840 }, cons: { size: 32, y: 887 },
    rated: { size: 31.5, y: 1024 },
    logo: { x: 419, y: 1034, h: 106 },
    question: { size: 38.5, y: 1230 },
    url: { size: 39.8, y: 1279 }
  };
  var MP_LAYOUT_L = {
    w: 1350, h: 1080, headerH: 362,
    title: [{ text: 'MY MP’S', size: 88, y: 118 }, { text: 'AI SAFETY GRADE', size: 88, y: 213 }],
    row: { cy: 362, smallR: 53, smallGap: 106, bigGap: 179.5, smallLetter: 66, smallLetterDy: 21,
           bigROuter: 126.4, bigR: 109.7, bigLetter: 158, bigLetterDy: 52 },
    word: { size: 87, y: 545 },
    photo: { cx: 444.5, cy: 699.5, r: 73 },
    textX: 537, textRight: 1300, name: { size: 55, y: 694 }, cons: { size: 26.5, y: 733 },
    rated: { size: 26.5, y: 841 },
    logo: { x: 575, y: 850, h: 87 },
    question: { size: 32, y: 1001 },
    url: { size: 33, y: 1041 }
  };
  var SERIF = "'DM Serif Display', serif", SANS = "'DM Sans', sans-serif";
  var GRADE_SLOTS = ['A', 'B', 'C', '?', 'D', 'E', 'F'];
  // The inactive grades, faded into the cream but keeping each grade's hue
  // (stepped so A/F stay deepest, as in the full palette).
  var GRADE_FADED = { A:'#9AD6AF', B:'#AFDEC2', C:'#C9E9CE', '?':'#D9D9D9', D:'#E9C9C9', E:'#DEAFAF', F:'#D69A9A' };
  var UNRATED_COLOUR = '#B4B4B4';
  // One word under the hex: ASVA's verdict, shareable rather than a strict rubric.
  var GRADE_WORD = { A:'EXCELLENT', B:'SUPPORTIVE', C:'ADEQUATE', D:'SCEPTICAL', E:'OPPOSED', F:'HOSTILE',
                     DNR:'UNRESPONSIVE', '?':'UNCLEAR' };
  function boldSerifText(ctx, text, x, y, size, bold){
    ctx.lineWidth = size * bold; ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }
  // x centre of each of the seven slots, packed so the big hex's
  // neighbours sit bigGap away and the rest smallGap apart, centred on the
  // card — then slid inwards if that would push the big hex (an A or F at
  // the end of the row) off the edge.
  function gradeSlotXs(R, active, W){
    var xs = [0];
    for(var i = 1; i < GRADE_SLOTS.length; i++){
      xs.push(xs[i-1] + ((i === active || i-1 === active) ? R.bigGap : R.smallGap));
    }
    var shift = W/2 - (xs[0] + xs[xs.length-1]) / 2, edge = R.bigROuter + 4;
    shift += Math.max(0, edge - (xs[active] + shift)) - Math.max(0, (xs[active] + shift) - (W - edge));
    return xs.map(function(x){ return x + shift; });
  }
  function drawGradeRow(ctx, L, grade){
    var R = L.row, slot = grade ? (grade === 'DNR' ? '?' : grade) : '?';
    var active = GRADE_SLOTS.indexOf(slot); if(active === -1) active = 3;
    var xs = gradeSlotXs(R, active, L.w);
    ctx.textAlign = 'center';
    GRADE_SLOTS.forEach(function(g, i){
      if(i === active) return;
      ctx.fillStyle = GRADE_FADED[g]; ctx.fill(hexFlatPath(xs[i], R.cy, R.smallR));
      ctx.fillStyle = '#fff'; ctx.font = '400 ' + R.smallLetter + 'px ' + SERIF;
      boldSerifText(ctx, g, xs[i], R.cy + R.smallLetterDy, R.smallLetter, 0.015);
    });
    var x = xs[active];
    ctx.fillStyle = '#fff'; ctx.fill(hexFlatPath(x, R.cy, R.bigROuter));
    ctx.fillStyle = grade ? (GRADE_COLOUR[grade] || UNRATED_COLOUR) : UNRATED_COLOUR;
    ctx.fill(hexFlatPath(x, R.cy, R.bigR));
    ctx.fillStyle = '#fff'; ctx.font = '400 ' + R.bigLetter + 'px ' + SERIF;
    boldSerifText(ctx, grade ? (GRADE_DISPLAY[grade] || grade) : '?', x, R.cy + R.bigLetterDy, R.bigLetter, 0.015);
  }
  // A line of centred text made of [text, fontStyle] runs (for the italic "your").
  function drawRuns(ctx, runs, size, cx, y){
    var widths = runs.map(function(r){ ctx.font = r[1] + ' 400 ' + size + 'px ' + SANS; return ctx.measureText(r[0]).width; });
    var x = cx - widths.reduce(function(a, b){ return a + b; }, 0) / 2;
    ctx.textAlign = 'left';
    runs.forEach(function(r, i){ ctx.font = r[1] + ' 400 ' + size + 'px ' + SANS; ctx.fillText(r[0], x, y); x += widths[i]; });
  }
  function drawMpCardLayout(ctx, L, data, photoImg, logoImg){
    var W = L.w, H = L.h, grade = data && data.grade;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = MP_NAVY; ctx.fillRect(0,0,W,L.headerH);
    ctx.fillStyle = MP_CREAM; ctx.fillRect(0,L.headerH,W,H-L.headerH);

    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    L.title.forEach(function(t){
      ctx.font = '400 ' + t.size + 'px ' + SERIF;
      boldSerifText(ctx, t.text, W/2, t.y, t.size, 0.02);
    });

    drawGradeRow(ctx, L, grade);

    ctx.fillStyle = MP_NAVY; ctx.textAlign = 'center';
    ctx.font = '400 ' + L.word.size + 'px ' + SERIF;
    boldSerifText(ctx, GRADE_WORD[grade] || GRADE_WORD['?'], W/2, L.word.y, L.word.size, 0.02);

    var p = L.photo;
    ctx.save();
    ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r, 0, Math.PI*2); ctx.closePath(); ctx.clip();
    if(photoImg){
      ctx.fillStyle = '#fff'; ctx.fillRect(p.cx-p.r, p.cy-p.r, p.r*2, p.r*2);
      var iw = photoImg.naturalWidth || photoImg.width, ih = photoImg.naturalHeight || photoImg.height;
      var scale = Math.max((p.r*2)/iw, (p.r*2)/ih), dw = iw*scale, dh = ih*scale;
      ctx.drawImage(photoImg, p.cx-dw/2, p.cy-dh/2, dw, dh);
    } else {
      ctx.fillStyle = MP_NAVY; ctx.fillRect(p.cx-p.r, p.cy-p.r, p.r*2, p.r*2);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 ' + Math.round(p.r*0.64) + 'px ' + SANS;
      ctx.fillText(initials(data && data.name), p.cx, p.cy+3);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
    ctx.strokeStyle = MP_NAVY; ctx.lineWidth = 3;           // the mockup's white ring, made navy
    ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r + 1, 0, Math.PI*2); ctx.stroke();

    var maxTextW = L.textRight - L.textX;
    ctx.textAlign = 'left'; ctx.fillStyle = MP_NAVY;
    var name = (data && data.name) || 'Your MP';
    if(data && data.name && !/\bMP$/i.test(name)) name += ' MP';
    fitFont(ctx, name, '400', SERIF, L.name.size, Math.round(L.name.size*0.5), maxTextW);
    var nameSize = parseFloat(ctx.font.match(/(\d+(?:\.\d+)?)px/)[1]);
    boldSerifText(ctx, truncate(ctx, name, maxTextW), L.textX, L.name.y, nameSize, 0.02);
    var cons = ((data && data.constituency) || '').toUpperCase();
    if(cons){
      fitFont(ctx, cons, '400', SANS, L.cons.size, Math.round(L.cons.size*0.5), maxTextW);
      ctx.fillText(truncate(ctx, cons, maxTextW), L.textX, L.cons.y);
    }

    ctx.textAlign = 'center';
    ctx.font = '400 ' + L.rated.size + 'px ' + SANS;
    ctx.fillText('RATED BY', W/2, L.rated.y);
    if(logoImg){
      var lw = L.logo.h * (logoImg.naturalWidth || logoImg.width) / (logoImg.naturalHeight || logoImg.height);
      ctx.drawImage(logoImg, L.logo.x, L.logo.y, lw, L.logo.h);
    } else {
      drawShieldFull(ctx, W/2, L.logo.y + L.logo.h/2, L.logo.h);
    }

    drawRuns(ctx, [['What grade did ', 'normal'], ['your', 'italic'], [' MP get?', 'normal']], L.question.size, W/2, L.question.y);
    var url = 'aisafetyvoteralliance.co.uk', u = L.url;
    ctx.fillStyle = MP_URL; ctx.textAlign = 'center';
    ctx.font = '400 ' + u.size + 'px ' + SANS;
    var uw = ctx.measureText(url).width;
    ctx.fillText(url, W/2, u.y);
    ctx.fillRect(W/2 - uw/2, u.y + u.size*0.13, uw, Math.max(2, u.size*0.06));
  }
  function drawMpCard(ctx, data, photoImg, logoImg){ drawMpCardLayout(ctx, MP_LAYOUT_P, data, photoImg, logoImg); }
  function drawMpCardLandscape(ctx, data, photoImg, logoImg){ drawMpCardLayout(ctx, MP_LAYOUT_L, data, photoImg, logoImg); }

  // ── National overview card ───────────────────────────────────────────
  // "482 of 650 MPs have no clear stance on AI safety." beside the hex map
  // of every seat coloured by its MP's grade, over the A–F counts. Built
  // from live data on every load (/api/current-ratings + data.json's
  // hexMap), so the figures are always current. Portrait layout is the
  // reviewed mockup; landscape follows the same structure.
  var NAT_LAYOUT_P = {
    w: 1080, h: 1350, navyH: 915, logo: { x: 59, y: 771, h: 83 },
    map: { right: 1050, top: 36, scale: 1.0 },
    col: { cx: 253, leadSize: 62, lineSize: 72, numSize: 235, leadY: 102, numY: 310, firstLineY: 407, lh: 101.5, ruleDy: 31 },
    row: { cy: 1010, r: 58, letter: 66, countSize: 40, countDy: 112 },
    question: MP_LAYOUT_P.question, url: MP_LAYOUT_P.url   // footer shared with the MP card so the two match
  };
  var NAT_LAYOUT_L = {
    w: 1350, h: 1080, navyH: 790, logo: { x: 150, y: 678, h: 72 },
    map: { right: 1215, top: 28, scale: 0.88 },
    col: { cx: 365, leadSize: 62, lineSize: 72, numSize: 235, leadY: 82, numY: 290, firstLineY: 387, lh: 101.5, ruleDy: 31 },
    row: { cy: 852, r: 44, letter: 50, countSize: 31, countDy: 84 },
    question: MP_LAYOUT_L.question, url: MP_LAYOUT_L.url
  };
  var NAT_MAP_BOUNDS = { minX: 10, maxX: 571, minY: 9, maxY: 841, hexR: 10.9 };   // data.json hexMap layout units
  var NAT_UNRATED_MAP = '#cccccc';                                             // as on the light-mode map
  // ASVA_Logo_FS_Dark.png (white wordmark + shield, for navy) and the
  // bounds of its artwork inside the padded PNG.
  var NAT_LOGO_SRC = 'ASVA_Logo_FS_Dark.png?v=5', NAT_LOGO_ART = { x: 51, y: 40, w: 1038, h: 450 };
  function drawNationalCard(ctx, L, d, logoImg){
    var W = L.w, H = L.h;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = MP_CREAM; ctx.fillRect(0,0,W,H);
    ctx.fillStyle = MP_NAVY; ctx.fillRect(0,0,W,L.navyH);

    // Map, right-aligned in the navy panel; each hex a little under its
    // layout size so neighbouring seats never touch.
    var B = NAT_MAP_BOUNDS, s = L.map.scale, ox = L.map.right - (B.maxX - B.minX)*s, oy = L.map.top;
    d.seats.forEach(function(p){
      ctx.fillStyle = p.g === '?' ? NAT_UNRATED_MAP : (GRADE_COLOUR[p.g] || NAT_UNRATED_MAP);
      ctx.fill(hexFlatPath(ox + (p.cx - B.minX)*s, oy + (p.cy - B.minY)*s, B.hexR*s*0.86));
    });

    // Left column: "Out of 650 MPs", the number, then the rest of the
    // sentence, every line centred on C.cx, with a red rule under the last
    // line only. Positions are the reviewed mockup's, measured in canvas
    // pixels (y values are baselines); the white ASVA logo sits bottom-left.
    var C = L.col, lead = 'Out of ' + d.total + ' MPs', lines = ['have no', 'clear stance', 'on AI safety.'];
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = '400 ' + C.leadSize + 'px ' + SERIF;
    boldSerifText(ctx, lead, C.cx, C.leadY, C.leadSize, 0.02);
    ctx.font = '400 ' + C.numSize + 'px ' + SERIF;
    boldSerifText(ctx, String(d.unrated), C.cx, C.numY, C.numSize, 0.02);
    ctx.font = '400 ' + C.lineSize + 'px ' + SERIF;
    lines.forEach(function(l, i){ boldSerifText(ctx, l, C.cx, C.firstLineY + i*C.lh, C.lineSize, 0.02); });
    var lastY = C.firstLineY + (lines.length-1)*C.lh, lastW = ctx.measureText(lines[lines.length-1]).width;
    ctx.fillStyle = RED; roundRect(ctx, C.cx - lastW/2, lastY + C.ruleDy, lastW, 9, 4.5); ctx.fill();
    if(logoImg){
      var A = NAT_LOGO_ART, lg = L.logo;
      ctx.drawImage(logoImg, A.x, A.y, A.w, A.h, lg.x, lg.y, lg.h * A.w / A.h, lg.h);
    }

    // A–F counts, hexes meeting point to point as on the MP card.
    var R = L.row, order = ['A','B','C','?','D','E','F'], step = 2*R.r + 2;
    order.forEach(function(g, i){
      var x = W/2 + (i-3)*step;
      ctx.fillStyle = g === '?' ? UNRATED_COLOUR : GRADE_COLOUR[g];
      ctx.fill(hexFlatPath(x, R.cy, R.r));
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '400 ' + R.letter + 'px ' + SERIF;
      boldSerifText(ctx, g, x, R.cy + R.letter*0.35, R.letter, 0.015);
      ctx.fillStyle = MP_NAVY; ctx.font = '700 ' + R.countSize + 'px ' + SANS;
      ctx.fillText(String(d.counts[g] || 0), x, R.cy + R.countDy);
    });

    ctx.fillStyle = MP_NAVY; ctx.textAlign = 'center';
    ctx.font = '400 ' + L.question.size + 'px ' + SANS;
    ctx.fillText('Make them take a stand.', W/2, L.question.y);
    var url = 'aisafetyvoteralliance.co.uk', u = L.url;
    ctx.fillStyle = MP_URL; ctx.font = '400 ' + u.size + 'px ' + SANS;
    var uw = ctx.measureText(url).width;
    ctx.fillText(url, W/2, u.y);
    ctx.fillRect(W/2 - uw/2, u.y + u.size*0.13, uw, Math.max(2, u.size*0.06));
  }
  // Every seat with its MP's live grade ('?' if unrated; DNR counts with
  // '?' in the A–F row but keeps its own colour on the map).
  function loadNationalData(){
    return Promise.all([
      fetch('/api/current-ratings', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : { ratings:{} }; }),
      fetch('/data.json').then(function(r){ return r.ok ? r.json() : null; })
    ]).then(function(res){
      var hexMap = res[1] && res[1].hexMap;
      if(!hexMap || !hexMap.length) return null;
      var byName = {};
      Object.keys(res[0].ratings || {}).forEach(function(k){ byName[normName(k)] = (res[0].ratings[k].grade || '').trim().toUpperCase(); });
      var counts = { A:0, B:0, C:0, '?':0, D:0, E:0, F:0 };
      var seats = hexMap.map(function(p){
        var g = byName[normName(p.name)] || '?';
        if(!GRADE_COLOUR[g] || g === '?') g = g === 'DNR' ? 'DNR' : '?';
        counts[g === 'DNR' ? '?' : g]++;
        return { cx: p.cx, cy: p.cy, g: g };
      });
      return { seats: seats, counts: counts, unrated: counts['?'], total: seats.length };
    }).catch(function(){ return null; });
  }

  // The national data as the link preview image has it: each seat's grade
  // from the manifest's snapshot (see share-og.js), placed on the live map.
  // Live data if there's no snapshot, or it doesn't fit the map.
  function snapshotNational(live, manifest){
    var meta = manifest && manifest.cards && manifest.cards.national && manifest.cards.national.meta;
    var grades = meta && meta.grades;
    if(!live || typeof grades !== 'string' || grades.length !== live.seats.length) return live;
    var counts = { A:0, B:0, C:0, '?':0, D:0, E:0, F:0 };
    var seats = live.seats.map(function(p, i){
      var g = grades.charAt(i);
      g = g === 'N' ? 'DNR' : (GRADE_COLOUR[g] ? g : '?');
      counts[g === 'DNR' ? '?' : g]++;
      return { cx: p.cx, cy: p.cy, g: g };
    });
    return { seats: seats, counts: counts, unrated: counts['?'], total: seats.length };
  }

  // ── Pledge card ──────────────────────────────────────────────────────
  // "I've pledged my vote for" over a ballot paper with AI SAFETY marked
  // (its row in the B-grade green), then "JOIN ME". Nothing on it is
  // personal or live, so it's drawn straight away and opens the carousel
  // while the MP and national cards load. The ballot is drawn in its own
  // 640-wide units and scaled per layout.
  var PLEDGE_LAYOUT_P = {
    w: 1080, h: 1350, navyH: 660, logo: { cy: 95, h: 95 },
    title: [{ text: 'I’VE PLEDGED', size: 105, y: 262 }, { text: 'MY VOTE FOR', size: 105, y: 380 }],
    ballot: { cx: 540, top: 448, scale: 1 },
    cta: { size: 106, y: 1075 },
    question: MP_LAYOUT_P.question, url: MP_LAYOUT_P.url
  };
  var PLEDGE_LAYOUT_L = {
    w: 1350, h: 1080, navyH: 540, logo: { cy: 78, h: 78 },
    title: [{ text: 'I’VE PLEDGED', size: 92, y: 218 }, { text: 'MY VOTE FOR', size: 92, y: 322 }],
    ballot: { cx: 675, top: 368, scale: 0.86 },
    cta: { size: 92, y: 906 },
    question: MP_LAYOUT_L.question, url: MP_LAYOUT_L.url
  };
  var BALLOT = { w: 640, head: 96, row: 150, h: 426 };
  function drawBallot(ctx, B){
    var W = BALLOT.w, H = BALLOT.h;
    ctx.save();
    ctx.translate(B.cx, B.top + H*B.scale/2); ctx.rotate(-3*Math.PI/180); ctx.scale(B.scale, B.scale);
    ctx.translate(-W/2, -H/2);
    ctx.fillStyle = 'rgba(0,0,0,.2)'; roundRect(ctx, 7, 11, W, H, 10); ctx.fill();
    ctx.fillStyle = '#fff'; roundRect(ctx, 0, 0, W, H, 10); ctx.fill();
    ctx.fillStyle = '#9a948a'; ctx.textAlign = 'left'; ctx.font = '700 22px ' + SANS;
    if('letterSpacing' in ctx) ctx.letterSpacing = '3px';
    ctx.fillText('BALLOT PAPER', 44, 62);
    if('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    for(var i = 0; i < 2; i++){
      var y = BALLOT.head + i*BALLOT.row, bx = W - 150, by = y + 24;
      ctx.strokeStyle = '#d9d4ca'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(30, y); ctx.lineTo(W - 30, y); ctx.stroke();
      if(i === 0){
        ctx.fillStyle = GRADE_COLOUR.B; roundRect(ctx, 18, y + 10, W - 36, BALLOT.row - 20, 10); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '400 66px ' + SERIF;
        boldSerifText(ctx, 'AI SAFETY', 44, y + 97, 66, 0.02);
        ctx.fillStyle = '#fff'; roundRect(ctx, bx, by, 102, 102, 6); ctx.fill();
      } else {
        ctx.fillStyle = '#e4dfd6'; roundRect(ctx, 44, y + 52, 240, 22, 11); ctx.fill();
        ctx.fillStyle = '#ece8e0'; roundRect(ctx, 44, y + 90, 160, 16, 8); ctx.fill();
      }
      ctx.strokeStyle = MP_NAVY; ctx.lineWidth = 5; roundRect(ctx, bx, by, 102, 102, 6); ctx.stroke();
      if(i === 0){
        ctx.strokeStyle = RED; ctx.lineWidth = 16; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(bx+20, by+20); ctx.lineTo(bx+82, by+82); ctx.moveTo(bx+82, by+20); ctx.lineTo(bx+20, by+82); ctx.stroke();
        ctx.lineCap = 'butt';
      }
    }
    ctx.restore();
  }
  function drawPledgeCard(ctx, L, logoImg){
    var W = L.w, H = L.h;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = MP_CREAM; ctx.fillRect(0,0,W,H);
    ctx.fillStyle = MP_NAVY; ctx.fillRect(0,0,W,L.navyH);
    if(logoImg){
      var A = NAT_LOGO_ART, lw = L.logo.h * A.w / A.h;
      ctx.drawImage(logoImg, A.x, A.y, A.w, A.h, W/2 - lw/2, L.logo.cy - L.logo.h/2, lw, L.logo.h);
    }
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    L.title.forEach(function(t){ ctx.font = '400 ' + t.size + 'px ' + SERIF; boldSerifText(ctx, t.text, W/2, t.y, t.size, 0.02); });
    drawBallot(ctx, L.ballot);
    ctx.fillStyle = MP_NAVY; ctx.textAlign = 'center';
    ctx.font = '400 ' + L.cta.size + 'px ' + SERIF;
    boldSerifText(ctx, 'JOIN ME', W/2, L.cta.y, L.cta.size, 0.02);
    var cw = ctx.measureText('JOIN ME').width;
    ctx.fillStyle = RED; roundRect(ctx, W/2 - cw/2, L.cta.y + 30*L.cta.size/106, cw, 9, 4.5); ctx.fill();
    ctx.fillStyle = MP_NAVY; ctx.font = '400 ' + L.question.size + 'px ' + SANS;
    ctx.fillText('Make your pledge at:', W/2, L.question.y);
    var url = 'aisafetyvoteralliance.co.uk', u = L.url;
    ctx.fillStyle = MP_URL; ctx.font = '400 ' + u.size + 'px ' + SANS;
    var uw = ctx.measureText(url).width;
    ctx.fillText(url, W/2, u.y);
    ctx.fillRect(W/2 - uw/2, u.y + u.size*0.13, uw, Math.max(2, u.size*0.06));
  }

  // ── MP data for the personalised card ───────────────────────────────
  function normName(s){ return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(); }
  function findKey(map, cons){
    var nc = normName(cons), key = null;
    Object.keys(map||{}).forEach(function(k){ if(!key && normName(k) === nc) key = k; });
    return key;
  }
  // The MP record behind a constituency's card, from already-fetched
  // /api/current-ratings, /api/current-mps and data.json (null if there's
  // no data for it). Pure, so the link-preview renderer (share-og.js) can
  // run it over every seat from one fetch of each.
  function resolveMpFrom(constituency, ratings, mps, data){
    ratings = ratings || {}; mps = mps || {};
    var mKey = findKey(mps, constituency);
    var mpInfo = mKey ? mps[mKey] : null;
    var fallback = mpInfo ? { name: mpInfo.name, constituency: mKey, grade: null, photoId: mpInfo.id } : null;
    var rKey = findKey(ratings, constituency);
    if(rKey){
      var r = ratings[rKey];
      return { name: r.mp_name || (mpInfo && mpInfo.name) || null, constituency: rKey, grade: (r.grade||'').trim().toUpperCase() || null, photoId: mpInfo && mpInfo.id };
    }
    // No confirmed rating yet — fall back to the built-in sheet data, the same source the homepage showcase uses.
    var key = data && data.candidates ? findKey(data.candidates, constituency) : null;
    if(!key) return fallback;
    var list = data.candidates[key] || [], mp = null;
    for(var i=0; i<list.length; i++){ if(list[i].current_mp){ mp = list[i]; break; } }
    if(!mp) mp = list[0];
    if(!mp || !mp.name) return fallback;
    return { name: mp.name, constituency: key, grade: (mp.grade||'').trim().toUpperCase() || null, photoId: mpInfo && mpInfo.id };
  }
  function fetchCardData(){
    return Promise.all([
      fetch('/api/current-ratings', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : { ratings:{} }; }).catch(function(){ return { ratings:{} }; }),
      fetch('/api/current-mps', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; }),
      fetch('/data.json').then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; })
    ]).then(function(res){ return { ratings: res[0].ratings || {}, mps: res[1] || {}, data: res[2] }; });
  }
  // One seat's card comes from /api/mp-card, a couple of hundred bytes
  // resolved on the server the same way as resolveMpFrom. If that can't
  // answer, it's worked out here from every seat's data instead (the site
  // data, data.json, the largest download, only when the seat has no
  // confirmed rating to draw from).
  // Each seat's lookup is remembered for the page's life, so switching back
  // to an MP is instant and a prefetch (see wireMpSearch) is reused by the
  // pick that follows it. A failed lookup is forgotten so it can be retried.
  var mpCardMemo = {};
  function resolveMpCard(constituency){
    var k = normName(constituency);
    if(!mpCardMemo[k]){
      mpCardMemo[k] = resolveMpCardUncached(constituency).then(function(mp){
        if(!mp) delete mpCardMemo[k];
        return mp;
      });
    }
    return mpCardMemo[k];
  }
  function resolveMpCardUncached(constituency){
    return fetch('/api/mp-card?constituency=' + encodeURIComponent(constituency))
      .then(function(r){ return r.ok ? r.json() : null; })
      .catch(function(){ return null; })
      .then(function(body){ return body && body.mp && body.mp.name ? body.mp : resolveMpCardFull(constituency); });
  }
  function resolveMpCardFull(constituency){
    return Promise.all([
      fetch('/api/current-ratings', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : { ratings:{} }; }).catch(function(){ return { ratings:{} }; }),
      fetch('/api/current-mps', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; })
    ]).then(function(res){
      var ratings = res[0].ratings || {}, mps = res[1] || {};
      if(findKey(ratings, constituency)) return resolveMpFrom(constituency, ratings, mps, null);
      return fetch('/data.json').then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; })
        .then(function(data){ return resolveMpFrom(constituency, ratings, mps, data); });
    });
  }
  function loadImage(src){
    return new Promise(function(resolve){
      if(!src){ resolve(null); return; }
      var img = new Image();
      img.onload = function(){ resolve(img); };
      img.onerror = function(){ resolve(null); };
      img.src = src;
    });
  }
  var photoMemo = {};
  function loadPhoto(photoId){
    if(!photoId) return Promise.resolve(null);
    return photoMemo[photoId] || (photoMemo[photoId] = loadImage('/api/mp-photo?id=' + encodeURIComponent(photoId)));
  }
  // Start loading a seat's card and portrait ahead of a pick (no drawing).
  function prefetchMp(cons){
    resolveMpCard(cons).then(function(mp){ if(mp) loadPhoto(mp.photoId); }).catch(function(){});
  }

  // Canvas text doesn't wait for (or even trigger) a web-font download,
  // so a card drawn before DM Serif Display / DM Sans arrive is stuck in
  // a fallback font. Every card draw waits on this first.
  var cardFonts = null;
  function cardFontsReady(){
    if(!cardFonts){
      cardFonts = (document.fonts && document.fonts.load)
        ? Promise.all(["400 100px 'DM Serif Display'", "400 100px 'DM Sans'", "italic 400 100px 'DM Sans'", "600 100px 'DM Sans'", "700 100px 'DM Sans'"].map(function(f){ return document.fonts.load(f); })).catch(function(){})
        : Promise.resolve();
    }
    return cardFonts;
  }
  var cardLogo = null;                              // the mockup's ASVA wordmark+shield, loaded once
  function loadCardLogo(){ return cardLogo || (cardLogo = loadImage('ASVA_Logo_card.png?v=3')); }

  // Resolves and draws the "My MP's grade" card for a constituency, adding
  // it to the carousel's rotation once ready. Shared by the real
  // confirmation flow (via the 'asva:constituency' event, dispatched from
  // the token lookup or the admin preview hook up top) and the on-page
  // constituency picker below (calls this directly, to preview any seat
  // on demand). Resolves to the resolved MP record, or null if this
  // constituency has no data — the caller decides what null means for it.
  // The link preview's title, as functions/s/ gives it.
  function mpPreviewTitle(mp){
    var g = (mp.grade || '').toUpperCase(), name = mp.name ? mp.name + (/\bMP$/i.test(mp.name) ? '' : ' MP') : 'My MP';
    if(/^[A-F]$/.test(g)) return name + '’s AI safety grade: ' + g + ' (' + GRADE_WORD[g].charAt(0) + GRADE_WORD[g].slice(1).toLowerCase() + ')';
    return name + '’s AI safety grade: ' + (g === 'DNR' ? 'Unresponsive' : 'Unclear');
  }
  var mpApplySeq = 0;                               // only the most recent request draws the card
  function applyMpConstituency(cons){
    var my = ++mpApplySeq;
    return resolveMpCard(cons).then(function(mp){
      if(!mp) return null;                           // no data for this constituency — carousel just runs without it
      // Waits for the portrait: the card is made to be shared, so it only
      // appears complete (initials only if there's no portrait at all).
      return Promise.all([loadPhoto(mp.photoId), loadCardLogo(), cardFontsReady()]).then(function(imgs){
        if(my !== mpApplySeq) return null;           // overtaken by a newer pick
        drawMpCard(canvases[1].getContext('2d'), mp, imgs[0], imgs[1]);
        slides[1] = {
          key: 'mp',
          // A–F by letter; DNR and unrated by their card word (Unresponsive / Unclear).
          text: 'My MP is graded ‘' + (/^[A-F]$/.test(mp.grade || '') ? mp.grade
                  : (function(w){ return w.charAt(0) + w.slice(1).toLowerCase(); })(GRADE_WORD[mp.grade] || GRADE_WORD['?']))
                + '’ on AI safety, see what mark yours got.',
          // Link previews (functions/s/) show this card; people land on the seat's scorecard page.
          url: siteUrl('s/mp/' + slugify(mp.constituency || cons)),
          title: mpPreviewTitle(mp),
          ogKey: 'mp/' + slugify(mp.constituency || cons),
          file: 'asva-' + slugify(mp.constituency || cons) + '.png'
        };
        canvases[1].hidden = false;
        addSlide(1, true);
        return mp;
      });
    }).catch(function(){ return null; });             // card 2 stays out of the rotation
  }

  // ── Carousel ─────────────────────────────────────────────────────────
  // Slots: 0 pledge (drawn straight away, so it opens the carousel),
  // 1 MP grade and 3 national overview (both load data asynchronously and
  // join as they arrive — the MP card right after the pledge card).
  var canvases = [], order = [], activeRaw = -1, autoTimer = null, slides = {};
  // Turbo runs this script afresh on each page, but an earlier page's copy
  // keeps its timers: once its carousel has left the document it must
  // leave the new page's share options alone (or it cycles them).
  var carouselEl = null;
  function alive(){ return !!(carouselEl && carouselEl.isConnected); }
  function addSlide(raw, atFront){
    if(order.indexOf(raw) !== -1) return;
    if(atFront) order.splice(order.indexOf(0) + 1, 0, raw); else order.push(raw);   // atFront: straight after the pledge card
    syncPreviewArrows();
    renderDots();
    equalisePreview();
    var wrap = document.getElementById('scWrap');
    if(wrap && wrap.hidden){ wrap.hidden = false; fitNavButtons(); }
    if(activeRaw === -1) showSlide(raw);
    startAuto();
  }
  var blobSource = null;                            // set by shareCard(): a page sharing its own canvas
  function currentBlob(cb){
    if(blobSource){ blobSource(cb); return; }
    var c = canvases[activeRaw];
    if(!c || !c.toBlob){ cb(null); return; }
    c.toBlob(function(blob){ cb(blob); }, 'image/png');
  }
  // Progress dots (as on the Why AI Safety slides) under the card and under
  // the link preview: one per card, the showing one in red; each jumps to
  // its card. Shown once there's more than one card.
  function renderDots(){
    if(!alive()) return;
    var holders = [document.getElementById('scDots')].concat(Array.prototype.slice.call(document.querySelectorAll('#shareOptions .so-dots')));
    holders.forEach(function(h){
      if(!h) return;
      if(h.children.length !== order.length){
        h.innerHTML = '';
        order.forEach(function(raw){
          var d = document.createElement('button');
          d.type = 'button'; d.className = 'sc-dot';
          d.addEventListener('click', function(){ steppedManually = true; stopAuto(); showSlide(raw); });
          h.appendChild(d);
        });
      }
      Array.prototype.forEach.call(h.children, function(d, i){
        d.classList.toggle('on', order[i] === activeRaw);
        d.setAttribute('aria-label', 'Card ' + (i + 1) + ' of ' + order.length);
      });
      h.hidden = order.length < 2;
      h.removeAttribute('aria-hidden');
    });
  }

  // The link preview's message and title vary in length between cards, so
  // reserve the tallest of them: the preview then keeps one height as you
  // step through, with no more space than the longest card needs.
  function equalisePreview(){
    var root = document.getElementById('shareOptions');
    var text = root && root.querySelector('.so-ptext'), meta = root && root.querySelector('.so-pmeta');
    if(!alive() || !text || !meta || order.length < 2 || !text.clientWidth) return;
    function tallest(el, fill){
      var probe = el.cloneNode(true);
      probe.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;min-height:0;width:' + el.clientWidth + 'px';
      el.parentNode.appendChild(probe);
      var max = 0;
      order.forEach(function(raw){ var sl = slides[raw]; if(!sl) return; fill(probe, sl); max = Math.max(max, probe.offsetHeight); });
      probe.parentNode.removeChild(probe);
      return max;
    }
    text.style.minHeight = tallest(text, function(p, sl){
      p.querySelector('[data-f="text"]').textContent = sl.linkText || sl.text;
      p.querySelector('[data-f="link"]').textContent = sl.url.replace(/^https?:\/\//, '');
    }) + 'px';
    meta.style.minHeight = tallest(meta, function(p, sl){ p.querySelector('[data-f="title"]').textContent = sl.title || ''; }) + 'px';
  }
  var eqT;
  window.addEventListener('resize', function(){ clearTimeout(eqT); eqT = setTimeout(equalisePreview, 150); });

  // The link preview crossfades between cards, as the card above does
  // (its canvases fade over .5s, see .sc-canvas in app.css): a snapshot of
  // the old preview, laid over the new one in the same grid cell, fades
  // out. Not while it's being swiped, which slides instead (slideSwap).
  var previewSwiping = false, previewFade = null;
  function fadePreview(){
    if(previewFade){ previewFade.remove(); previewFade = null; }
    var root = document.getElementById('shareOptions');
    var pv = root && root.querySelector('.so-preview');
    if(previewSwiping || !pv || !pv.offsetWidth || !pv.parentNode) return;
    var g = pv.cloneNode(true);
    Array.prototype.forEach.call(g.querySelectorAll('[id]'), function(n){ n.removeAttribute('id'); });
    g.removeAttribute('data-swipe');
    g.setAttribute('aria-hidden', 'true');
    g.style.pointerEvents = 'none';
    g.style.transition = 'opacity .5s ease';
    pv.parentNode.insertBefore(g, pv.nextSibling);
    previewFade = g;
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ g.style.opacity = '0'; }); });
    setTimeout(function(){ g.remove(); if(previewFade === g) previewFade = null; }, 550);
  }

  function showSlide(raw){
    var s = slides[raw]; if(!s || !alive()) return;
    if(activeRaw !== -1 && activeRaw !== raw) fadePreview();
    activeRaw = raw;
    current.text = s.text; current.linkText = s.linkText; current.url = s.url; current.title = s.title; current.ogKey = s.ogKey; current.file = s.file;
    canvases.forEach(function(c,i){ if(c) c.classList.toggle('is-active', i === raw); });
    syncMpLoading();
    applyShareLinks();
    renderDots();
    equalisePreview();
  }
  // While a newly picked MP's card loads, the old card is swapped for the
  // shimmering placeholder (whenever the MP slide is the one showing) and the
  // share buttons are paused, so nobody shares the previous MP by mistake.
  var mpLoading = false;
  function syncMpLoading(){
    var card = document.getElementById('scCard');
    var on = mpLoading && activeRaw === 1;
    if(card) card.classList.toggle('is-mp-loading', on);
    var opts = document.getElementById('shareOptions');
    if(opts) opts.classList.toggle('is-mp-loading', on);
  }
  function stepSlide(dir){
    var i = order.indexOf(activeRaw); if(i === -1) i = 0;
    showSlide(order[(i + dir + order.length) % order.length]);
  }
  // The auto-advance is only there to catch the eye: once someone steps
  // through the cards themselves, it stays off for good (every startAuto()
  // caller — mouse leaving, press release, share panel closing, the MP
  // card arriving — respects this).
  var steppedManually = false;
  function stopAuto(){ if(autoTimer){ clearInterval(autoTimer); autoTimer = null; } }
  function startAuto(){
    stopAuto();
    if(steppedManually) return;
    if(order.length > 1){
      autoTimer = setInterval(function(){
        if(!alive()){ stopAuto(); return; }
        // Mobile reveals the download button on press (see .is-pressed in
        // app.css); fade it back out right as the slide auto-advances,
        // in sync with the card transition. Manual nav leaves it be.
        var w = document.getElementById('scWrap');
        if(w) w.classList.remove('is-pressed');
        stepSlide(1);
      }, 5000);
    }
  }
  function manualStep(dir){ steppedManually = true; stepSlide(dir); stopAuto(); }

  // Each card orientation is sized by pure CSS (80% of the content box,
  // see .sc-wrap in app.css). The nav buttons' width/shape/offset are
  // static CSS too (matching the homepage's .gc-nav pill shape exactly) —
  // only their height needs runtime measurement, to be 1/3 of whichever
  // card orientation is actually visible right now.
  function fitNavButtons(){
    var portrait = document.getElementById('scCard');
    var prev = document.getElementById('scPrev');
    var next = document.getElementById('scNext');
    if(!prev || !next) return;
    var h = (portrait && portrait.getBoundingClientRect().height) || 0;
    if(!h) return;
    var size = Math.round(h / 3) + 'px';
    prev.style.height = size;
    next.style.height = size;
  }

  // Touch screens: drag left/right and the content follows the finger (as
  // on the Why AI Safety slides); let go past a quarter of the width, or
  // flick, to move on, otherwise it springs back. Vertical drags still
  // scroll the page, and a swipe isn't also taken as a tap.
  //   o.canStep(dir)        may it move that way (dir 1 = next, -1 = back)?
  //   o.drag(dx, width)     follow the finger
  //   o.settle(dir, width)  let go: dir is the step to take, or 0 to spring back
  function dragSwipe(el, o){
    if(!el || el.dataset.swipe) return;
    el.dataset.swipe = '1';
    el.style.touchAction = 'pan-y';
    var sx = 0, sy = 0, t0 = 0, active = false, axis = '', dx = 0, width = 1, swiped = false;
    el.addEventListener('pointerdown', function(e){
      if(e.pointerType === 'mouse') return;
      active = true; axis = ''; dx = 0; sx = e.clientX; sy = e.clientY; t0 = Date.now();
      width = el.getBoundingClientRect().width || 1;
    });
    el.addEventListener('pointermove', function(e){
      if(!active) return;
      var mx = e.clientX - sx, my = e.clientY - sy;
      if(!axis){
        if(Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
        if(axis === 'y'){ active = false; return; }
        try{ el.setPointerCapture(e.pointerId); }catch(err){}
      }
      dx = mx;
      if(!o.canStep(dx < 0 ? 1 : -1)) dx = dx / 4;       // resist where there's nothing to move to
      o.drag(dx, width);
    });
    function end(cancelled){
      if(!active) return;
      active = false;
      if(axis !== 'x') return;
      var dir = dx < 0 ? 1 : -1, dt = Date.now() - t0;
      var go = !cancelled && o.canStep(dir) && (Math.abs(dx) > width * 0.25 || (Math.abs(dx) > 20 && dt < 250));
      swiped = true; setTimeout(function(){ swiped = false; }, 400);
      o.settle(go ? dir : 0, width);
    }
    el.addEventListener('pointerup', function(){ end(false); });
    el.addEventListener('pointercancel', function(){ end(true); });
    el.addEventListener('click', function(e){ if(swiped){ swiped = false; e.preventDefault(); e.stopPropagation(); } }, true);
  }
  // For content that shows one item at a time (the link preview): as it's
  // dragged, a snapshot of it moves with the finger while the real one
  // shows the next item coming in alongside (no fade, so nothing blank
  // between them). Let go and they slide on together, or spring back.
  // step(dir) moves the content on (or back, with -dir). The parent clips.
  function slideSwap(el, step, canStep){
    var SLIDE = 'transform .25s ease', ghost = null, peekDir = 0, settling = false;
    function move(n, x, anim){ n.style.transition = anim ? SLIDE : 'none'; n.style.transform = x == null ? '' : 'translateX(' + x + 'px)'; }
    function dropGhost(){ if(ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost); ghost = null; peekDir = 0; }
    function peek(dir){
      if(dir === peekDir) return;
      if(ghost){ dropGhost(); step(-dir); }               // the drag turned back: undo the other side's peek
      ghost = el.cloneNode(true);
      ghost.removeAttribute('id');
      Array.prototype.forEach.call(ghost.querySelectorAll('[id]'), function(n){ n.removeAttribute('id'); });
      ghost.removeAttribute('data-swipe');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.cssText += ';position:absolute;pointer-events:none;margin:0;left:' + el.offsetLeft + 'px;top:' + el.offsetTop + 'px;width:' + el.offsetWidth + 'px;height:' + el.offsetHeight + 'px;';
      el.parentNode.insertBefore(ghost, el.nextSibling);
      step(dir);
      peekDir = dir;
    }
    dragSwipe(el, {
      canStep: canStep,
      drag: function(dx, w){
        if(settling) return;                              // still sliding from the last swipe
        var dir = dx < 0 ? 1 : -1;
        if(!dx || !canStep(dir)){ if(!ghost) move(el, dx, false); return; }
        peek(dir);
        move(ghost, dx, false);
        move(el, dir * w + dx, false);
      },
      settle: function(dir, w){
        if(!ghost){ move(el, null, true); return; }
        var d = peekDir, g = ghost;
        settling = true; setTimeout(function(){ settling = false; }, 330);
        if(dir){
          move(el, 0, true); move(g, -d * w, true);
          setTimeout(function(){ dropGhost(); el.style.transition = ''; el.style.transform = ''; }, 280);
        } else {
          move(el, d * w, true); move(g, 0, true);
          setTimeout(function(){
            step(-d);                                     // back to where it was, under the snapshot
            move(el, null, false);
            requestAnimationFrame(function(){ requestAnimationFrame(dropGhost); });
          }, 280);
        }
      }
    });
  }

  function initCarousel(){
    var wrap = document.getElementById('scWrap');
    var card = document.getElementById('scCard');
    if(!wrap || !card || wrap.dataset.scBooted) return;
    wrap.dataset.scBooted = '1';
    // A fresh start for this page: a copy of this script that set up an
    // earlier page still holds that page's cards, which made this one think
    // its cards were already showing (so none did).
    stopAuto();
    canvases = []; order = []; activeRaw = -1; slides = {};
    steppedManually = false; blobSource = null; mpChosen = false; mpApplySeq++; mpLoading = false; showMpSeq++;
    current = { text: DEFAULT_MESSAGE, url: '' };
    carouselEl = wrap;
    canvases[0] = document.getElementById('scCanvas0');
    canvases[1] = document.getElementById('scCanvas1');
    canvases[3] = document.getElementById('scCanvas3');
    if(!canvases[0] || !canvases[1] || !canvases[3]) return;

    // The pledge card opens the carousel at once (drawn now in whatever
    // fonts are ready, again once the web fonts and logo are in).
    function drawPledge(logo){
      drawPledgeCard(canvases[0].getContext('2d'), PLEDGE_LAYOUT_P, logo);
    }
    drawPledge(null);
    Promise.all([cardFontsReady(), loadImage(NAT_LOGO_SRC)]).then(function(res){ drawPledge(res[1]); });
    slides[0] = { key:'pledge', text: 'I’ve pledged my vote for AI safety. Join me:', url: siteUrl('s/pledge'),
                  title: 'I’ve pledged my vote for AI safety. Join me.', ogKey: 'pledge', file: 'asva-pledge.png' };
    addSlide(0, false);

    // The national overview card joins the end of the rotation once its
    // data is in. It's drawn from the same snapshot as its link's preview
    // image (redrawn every few hours by scripts/render-share-images.mjs, its
    // grades kept in the manifest), so the card, the link's message and the
    // picture people see in the post all give the same numbers, a little
    // behind the live site at most. Live data until there's a snapshot.
    Promise.all([loadNationalData(), loadPreviewManifest(), cardFontsReady(), loadImage(NAT_LOGO_SRC)]).then(function(res){
      var d = snapshotNational(res[0], res[1]); if(!d) return;
      drawNationalCard(canvases[3].getContext('2d'), NAT_LAYOUT_P, d, res[3]);
      slides[3] = { key:'national', text: 'Out of ' + d.total + ' MPs, ' + d.unrated + ' have no clear stance on AI safety. Make them take a stand:', url: siteUrl('s/national'),
                    title: 'Out of ' + d.total + ' MPs, ' + d.unrated + ' have no clear stance on AI safety.', ogKey: 'national', file: 'asva-national.png' };
      canvases[3].hidden = false;
      addSlide(3, false);
    });

    wrap.addEventListener('mouseenter', stopAuto);
    wrap.addEventListener('mouseleave', startAuto);
    // Mobile has no hover, so a press pauses auto-advance for as long as
    // it's held — otherwise the
    // card can flip to the next one while someone's still looking closely
    // at this one. Scoped to mobile widths only: on desktop, hover
    // already pauses auto-advance for as long as the mouse stays over the
    // card, and restarting on pointerup there would cut that short the
    // moment a mouse click released, before mouseleave ever fires.
    wrap.addEventListener('pointerdown', function(){
      wrap.classList.add('is-pressed');
      if(window.innerWidth <= 700) stopAuto();
    });
    ['pointerup','pointercancel','pointerleave'].forEach(function(evt){
      wrap.addEventListener(evt, function(){
        if(window.innerWidth > 700) return;
        startAuto();
      });
    });
    document.getElementById('scPrev').addEventListener('click', function(){ manualStep(-1); });
    document.getElementById('scNext').addEventListener('click', function(){ manualStep(1); });
    function tapToStep(e){
      if(e.target.closest('button')) return;
      if(window.innerWidth > 700) return;             // tap-to-cycle is mobile only, matching the homepage card — desktop uses the hover arrows instead
      var rect = e.currentTarget.getBoundingClientRect();
      var x = e.clientX - rect.left;
      if(x < rect.width * 0.30) manualStep(-1);
      else if(x > rect.width * 0.70) manualStep(1);
    }
    card.addEventListener('click', tapToStep);
    // Dragging: this card moves with the finger and the next (or previous)
    // one slides in alongside it.
    var nb = null, nbDir = 0, SLIDE = 'transform .25s ease';
    function neighbour(dir){ var i = order.indexOf(activeRaw); return order.length > 1 && i !== -1 ? order[(i + dir + order.length) % order.length] : null; }
    function resetNb(){ if(nb){ var c = canvases[nb.raw]; c.style.transition = ''; c.style.transform = ''; c.style.opacity = ''; } nb = null; nbDir = 0; }
    dragSwipe(card, {
      canStep: function(){ return order.length > 1; },
      drag: function(dx, w){
        stopAuto();
        var cur = canvases[activeRaw]; if(!cur) return;
        var dir = dx < 0 ? 1 : -1;
        if(dir !== nbDir){ resetNb(); var raw = neighbour(dir); if(raw !== null && raw !== activeRaw){ nb = { raw: raw }; nbDir = dir; } }
        cur.style.transition = 'none'; cur.style.transform = 'translateX(' + dx + 'px)';
        if(nb){ var c = canvases[nb.raw]; c.style.transition = 'none'; c.style.opacity = '1'; c.style.transform = 'translateX(' + (dx + dir * w) + 'px)'; }
      },
      settle: function(dir, w){
        var cur = canvases[activeRaw]; if(!cur) return;
        var target = nb;
        cur.style.transition = SLIDE;
        if(!dir || !target){
          cur.style.transform = '';
          if(target){ var c0 = canvases[target.raw]; c0.style.transition = SLIDE; c0.style.transform = 'translateX(' + (nbDir * w) + 'px)'; setTimeout(resetNb, 260); }
          return;
        }
        var next = canvases[target.raw];
        cur.style.transform = 'translateX(' + (-dir * w) + 'px)';
        next.style.transition = SLIDE; next.style.transform = 'translateX(0)';
        setTimeout(function(){
          // Swap which card is active without the usual crossfade, then tidy up.
          cur.style.transition = 'none'; cur.style.opacity = '0'; cur.style.transform = '';
          next.style.transition = 'none'; next.style.transform = ''; next.style.opacity = '';
          nb = null; nbDir = 0;
          steppedManually = true; stopAuto();
          showSlide(target.raw);
          requestAnimationFrame(function(){ cur.style.transition = ''; cur.style.opacity = ''; next.style.transition = ''; });
        }, 260);
      }
    });

    // The confirmation page names the member's own constituency (from their
    // sign-up) — once their MP's card is ready, bring it to the front, unless
    // they've already started stepping through the cards themselves.
    function showMemberMp(cons){
      applyMpConstituency(cons).then(function(mp){
        if(mp && !steppedManually){ showSlide(1); startAuto(); }
      });
    }
    document.addEventListener('asva:constituency', function(e){ showMemberMp(e.detail); });
    // Named before this script was listening (it loaded after the lookup answered).
    if(window.ASVA_MEMBER_CONSTITUENCY) showMemberMp(window.ASVA_MEMBER_CONSTITUENCY);

    wireMpSearch();
    if(wrap.dataset.mpSource === 'local') loadLocalMp();
  }

  // ── MP search (share page) ────────────────────────────────────────────
  // Find any MP's card by postcode, constituency or MP name — the same
  // behaviour as the scorecard's search (a full postcode is resolved via
  // postcodes.io, nothing stored). Picking one redraws the "My MP's grade"
  // card and jumps the carousel to it.
  var searchIndex = null;
  function loadSearchIndex(){
    if(searchIndex) return Promise.resolve(searchIndex);
    return fetch('/data.json').then(function(r){ return r.ok ? r.json() : null; }).then(function(data){
      searchIndex = ((data && data.hexMap) || []).map(function(h){ return { cons: h.name, mp: h.mpName || '' }; })
        .sort(function(a, b){ return a.cons.localeCompare(b.cons); });
      return searchIndex;
    });
  }
  var mpChosen = false;                             // the visitor has picked an MP — the location guess must not override it
  var FULL_POSTCODE_RE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/;
  function setMpStatus(text){ var el = document.getElementById('mpSearchStatus'); if(el) el.textContent = text || ''; }
  var showMpSeq = 0;
  function showMpFor(cons, how){
    var my = ++showMpSeq;
    setMpStatus('Loading ' + cons + '…');
    // Straight to the MP slot, showing the placeholder until the card is in.
    var hadMpCard = !!slides[1];
    if(!hadMpCard){
      slides[1] = { key:'mp', text: slides[0].text, url: slides[0].url, title: slides[0].title, ogKey: slides[0].ogKey, file: slides[0].file };
      canvases[1].hidden = false;
      addSlide(1, true);
    }
    mpLoading = true;
    steppedManually = true; stopAuto();
    showSlide(1);
    return applyMpConstituency(cons).then(function(mp){
      // Hold the placeholders until the link preview's picture is in too, so
      // the preview's text and picture change together.
      if(!mp || my !== showMpSeq) return mp;
      return preloadPreviewImage('mp/' + slugify(mp.constituency || cons)).then(function(){ return mp; });
    }).then(function(mp){
      if(my !== showMpSeq) return null;            // a newer pick owns the card and the status line
      mpLoading = false;
      if(!mp){
        if(!hadMpCard){                            // nothing to fall back to: take the empty slot out again
          delete slides[1]; canvases[1].hidden = true;
          order = order.filter(function(r){ return r !== 1; });
          showSlide(order[0]); renderDots(); syncPreviewArrows();
        } else syncMpLoading();                    // the previous MP's card comes back
        setMpStatus('Sorry, we couldn’t find an MP card for ' + cons + '.');
        return null;
      }
      syncMpLoading();
      setMpStatus((how || 'Showing') + ' ' + (mp.name || 'the MP') + ' (' + (mp.constituency || cons) + ').');
      return mp;
    });
  }
  function wireMpSearch(){
    var input = document.getElementById('mpSearchInput');
    var dropdown = document.getElementById('mpSearchDropdown');
    if(!input || !dropdown) return;
    var seq = 0;
    function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]; }); }
    function render(items, note){
      dropdown.innerHTML = (note ? '<div class="mp-search-item muted">' + esc(note) + '</div>' : '') +
        items.slice(0, 30).map(function(it){
          return '<div class="mp-search-item" data-cons="' + esc(it.cons) + '"><strong>' + esc(it.mp || it.cons) + '</strong>' +
            (it.mp ? '<span>' + esc(it.cons) + '</span>' : '') + '</div>';
        }).join('');
      dropdown.hidden = !dropdown.innerHTML;
    }
    function pick(cons){
      mpChosen = true;
      input.value = ''; dropdown.hidden = true; input.blur();
      showMpFor(cons, 'Showing').then(function(mp){
        if(!mp) return;
        steppedManually = true; stopAuto(); showSlide(1);
      });
    }
    // A finger or button going down on a result starts its download a
    // moment before the pick itself registers.
    dropdown.addEventListener('pointerdown', function(e){
      var item = e.target.closest('.mp-search-item[data-cons]');
      if(item) prefetchMp(item.getAttribute('data-cons'));
    });
    dropdown.addEventListener('mousedown', function(e){
      var item = e.target.closest('.mp-search-item[data-cons]');
      if(item){ e.preventDefault(); pick(item.getAttribute('data-cons')); }
    });
    function update(){
      var q = input.value.trim(), my = ++seq;
      if(!q){ dropdown.hidden = true; return; }
      if(FULL_POSTCODE_RE.test(q)){
        render([], 'Looking up postcode…');
        fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(q)).then(function(r){ return r.ok ? r.json() : null; })
          .then(function(j){
            if(my !== seq) return;
            var res = j && j.result, cons = res && (res.parliamentary_constituency_2024 || res.parliamentary_constituency);
            return loadSearchIndex().then(function(list){
              var hit = cons && list.filter(function(it){ return normName(it.cons) === normName(cons); })[0];
              if(hit) prefetchMp(hit.cons);         // one answer: fetch it while they reach for it
              hit ? render([hit], 'Constituency for this postcode') : render([], 'We couldn’t find a constituency for that postcode.');
            });
          }).catch(function(){ if(my === seq) render([], 'We couldn’t look up that postcode just now.'); });
        return;
      }
      loadSearchIndex().then(function(list){
        if(my !== seq) return;
        var t = normName(q);
        var hits = list.filter(function(it){ return normName(it.cons).indexOf(t) !== -1 || normName(it.mp).indexOf(t) !== -1; });
        if(hits.length === 1) prefetchMp(hits[0].cons);
        hits.length ? render(hits) : render([], 'No matches. Try a postcode, constituency or MP’s name.');
      }).catch(function(){ if(my === seq) render([], 'Couldn’t load the list of MPs, please try again.'); });
    }
    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    input.addEventListener('blur', function(){ setTimeout(function(){ dropdown.hidden = true; }, 150); });
    input.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ var first = dropdown.querySelector('.mp-search-item[data-cons]'); if(first){ e.preventDefault(); pick(first.getAttribute('data-cons')); } }
      if(e.key === 'Escape'){ dropdown.hidden = true; }
    });
  }
  // The visitor's likely MP from their approximate (IP-based) location —
  // only a guess, so it's labelled as one and never jumps the carousel.
  function loadLocalMp(){
    fetch('/api/local-mp', { cache:'no-store' }).then(function(r){ return r.ok ? r.json() : null; }).then(function(j){
      if(!j || !j.constituency || mpChosen) return;
      applyMpConstituency(j.constituency).then(function(mp){
        if(mp && !mpChosen) setMpStatus('Based on your approximate location, we’re showing ' + (mp.name || 'your likely MP') + ' (' + (mp.constituency || j.constituency) + ').\nNot your MP? Search above.');
      });
    }).catch(function(){});
  }

  // ── Share tools (WhatsApp / X / Facebook / LinkedIn / Instagram / Email /
  //    native share / copy / QR) — mirrors share.html's logic, but every
  //    button reflects whichever carousel card is currently showing. ─────
  function setup(){
    // Turbo re-runs this script on every render, and turbo:load can also
    // reach an older copy of it — so set up each page's DOM exactly once.
    var scWrapEl = document.getElementById('scWrap');
    if(GEN !== window.__asvaCardsGen) return;           // an older copy: leave the page to the newest
    if(!scWrapEl || scWrapEl.dataset.scSetup) return;
    scWrapEl.dataset.scSetup = '1';

    initCarousel();
    if(!current.url) current.url = siteUrl();          // carousel unavailable — still give the tools a sane default
    applyShareLinks();

    // The share options act on whichever card is showing; while someone is
    // reading or using them, the carousel holds still.
    var so = document.getElementById('shareOptions');
    if(so){
      so.addEventListener('mouseenter', stopAuto);
      so.addEventListener('mouseleave', startAuto);
      so.addEventListener('touchstart', function(){ steppedManually = true; stopAuto(); }, { passive: true });
    }
    soStep = manualStep;
    wireShareTools();
  }

  // ── Share options ────────────────────────────────────────────────────
  // Two clearly separate ways to share the card that's showing (`current`):
  //   Post the card — on phones the share menu with the image attached;
  //      on computers Download / Copy card, then attach it.
  //   Or share a link — a preview of exactly what the post will look like
  //      (the card's 1200×630 link preview, from /api/share-images), then
  //      one tile per platform, which opens a ready-written post.
  // Built into #shareOptions by this script, so the share page, the
  // confirmation page and the scorecard's card pop-up all get the same.
  var SO_ICON = {
    x: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
    whatsapp: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>',
    bluesky: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.478 0-.69-.139-1.861-.902-2.206-.659-.298-1.664-.62-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z"/></svg>',
    threads: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z"/></svg>',
    reddit: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z"/></svg>',
    email: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="igGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".28" stop-color="#fa7e1e"/><stop offset=".54" stop-color="#d62976"/><stop offset=".78" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><path fill="url(#igGrad)" d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 20h14v-2H5v2zm7-3 6-6-1.41-1.41L13 13.17V4h-2v9.17l-3.59-3.58L6 11l6 6z"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 11h8V3H3v8zm2-6h4v4H5V5zm-2 16h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zm-6 4h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm2 2h2v2h-2zm2-2h2v2h-2zm0-4h2v2h-2zm2 2h2v2h-2z"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg>'
  };
  var SO_PLATFORMS = [['whatsapp','WhatsApp'],['x','X'],['facebook','Facebook'],['linkedin','LinkedIn'],['bluesky','Bluesky'],['threads','Threads'],['reddit','Reddit'],['email','Email']];
  var isMobile = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(navigator.userAgent || '');
  // Phones and tablets (including iPads, which report a desktop Mac browser):
  // they get the share-menu "Share image" option, card first. Judged by the
  // device, not by a touchscreen: a touchscreen laptop is still a computer.
  var isTouchFirst = isMobile ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent || ''));
  function canShareFiles(){
    try{ return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File([''], 'asva.png', { type: 'image/png' })] })); }catch(e){ return false; }
  }
  var canCopyImage = !!(navigator.clipboard && navigator.clipboard.write && window.ClipboardItem);
  // Set by the carousel (share and confirmation pages): step to the
  // previous/next card from the link preview's arrows. null = one card only.
  var soStep = null;

  // Link preview images, from the renderer's manifest (preview deployments
  // read the live site's). Falls back to the site banner.
  var previewManifest = null;
  function loadPreviewManifest(){
    return previewManifest || (previewManifest = fetch('/api/share-images').then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; }));
  }
  function previewImageUrl(m, key){
    var c = m && m.cards && m.cards[key];
    return (c && c.path && m.imageBase) ? m.imageBase + c.path : siteUrl('og-banner.png');
  }
  // Resolves once a card's link-preview picture is downloaded (or failed),
  // so it shows the moment the preview switches to it.
  function preloadPreviewImage(key){
    return loadPreviewManifest().then(function(m){ return loadImage(previewImageUrl(m, key)); });
  }
  function setPreviewImage(img, key){
    loadPreviewManifest().then(function(m){
      if(current.ogKey === key) img.src = previewImageUrl(m, key);
      // Fetch the other cards' previews too, so swiping never shows a blank one.
      order.forEach(function(raw){
        var k = slides[raw] && slides[raw].ogKey, cc = k && m && m.cards && m.cards[k];
        if(cc && cc.path && m.imageBase){ var pre = new Image(); pre.src = m.imageBase + cc.path; }
      });
    });
  }

  function soHtml(phone, qr){
    var post = phone
      ? '<p class="so-sub">Opens your phone’s share menu with the card attached. Pick WhatsApp, Instagram, X or any app, add a few words and post.</p>' +
        '<button type="button" class="so-btn so-red so-wide" data-act="native">' + SO_ICON.share + 'Share image</button>' +
        '<button type="button" class="so-alt" data-act="download">Or download it to post later</button>'
      : '<div class="so-row"><button type="button" class="so-btn so-red" data-act="download">' + SO_ICON.download + 'Download image</button>' +
        (canCopyImage ? '<button type="button" class="so-btn so-navy" data-act="copyimg">' + SO_ICON.copy + '<span>Copy image</span></button>' : '') + '</div>' +
        '<div class="so-steps"><div class="so-step"><b>Step 1</b>Download' + (canCopyImage ? ' (or copy)' : '') + ' the card</div>' +
        '<div class="so-step"><b>Step 2</b>Start a new post on any site or app</div>' +
        '<div class="so-step"><b>Step 3</b>Attach the image' + (canCopyImage ? ' (or paste with <span class="so-key">Ctrl+V</span>)' : '') + ' and post</div></div>' +
        '<div class="so-works">Works on ' + ['instagram','x','facebook','whatsapp','linkedin','threads'].map(function(k){ return '<span class="so-mini so-ico-' + k + '">' + SO_ICON[k] + '</span>'; }).join('') + ' and anywhere you can post a picture</div>';
    var TAG = '<span class="so-tag">Recommended</span>';
    // On phones posting the card is one tap (the share menu), so it comes
    // first (which says "recommended" enough: no tag there); on computers it's download, open the site, attach, so the
    // one-click link comes first there (its preview shows the card anyway).
    var cardOpt = '<section class="so-opt so-card-opt' + (phone ? ' so-primary' : '') + '">' +
        '<div class="so-head"><h3>Post the card</h3></div>' + post +
      '</section>';
    return (phone ? cardOpt : '') +
      '<section class="so-opt' + (phone ? '' : ' so-primary') + '">' +
        '<div class="so-head"><h3>Share a link</h3>' + (phone ? '' : TAG) + '</div>' +
        // The preview, with arrows to step through the cards (as on the card
        // above) and the platform tiles over it once Share is pressed.
        '<div class="so-pwrap">' +
          '<button type="button" class="so-nav so-prev" data-act="prev" aria-label="Previous card">&lsaquo;</button>' +
          '<div class="so-pstack">' +
            '<div class="so-preview"><div class="so-ptext"><span data-f="text"></span> <span class="so-plink" data-f="link"></span></div>' +
              '<img data-f="img" alt="" loading="lazy"><div class="so-pmeta"><div class="so-pdom">aisafetyvoteralliance.co.uk</div><div class="so-ptitle" data-f="title"></div></div></div>' +
        '<div class="so-tiles" id="soTiles">' +
          SO_PLATFORMS.map(function(p){ return '<a class="so-tile so-ico-' + p[0] + '" data-plat="' + p[0] + '" href="#" target="_blank" rel="noopener noreferrer"><span class="so-ic">' + SO_ICON[p[0]] + '</span><span class="so-label">' + p[1] + '</span></a>'; }).join('') +
          '<button type="button" class="so-tile so-tile-wide" data-act="copylink"><span class="so-ic">' + SO_ICON.link + '</span><span class="so-label">Copy link</span></button>' +
          '<button type="button" class="so-tile so-tile-wide" data-act="copymsg"><span class="so-ic">' + SO_ICON.copy + '</span><span class="so-label">Copy message</span></button>' +
        '</div>' +
          '</div>' +
          '<button type="button" class="so-nav so-next" data-act="next" aria-label="Next card">&rsaquo;</button>' +
        '</div>' +
        '<div class="sc-dots so-dots" aria-hidden="true" hidden></div>' +
        '<div class="so-center"><button type="button" class="so-btn so-red" data-act="toggle" aria-expanded="false" aria-controls="soTiles">' + SO_ICON.share + '<span>Share</span></button></div>' +
      '</section>' +
      (phone ? '' : cardOpt) +
      // A QR code for the homepage, for someone standing next to you.
      (!qr ? '' : '<section class="so-opt so-inperson">' +
        '<div class="so-head"><h3>Share the homepage</h3></div>' +
        '<div class="so-center"><button type="button" class="so-btn so-navy" data-act="qr" aria-expanded="false" aria-controls="soQr">' + SO_ICON.qr + '<span>Show QR code</span></button></div>' +
        // Below the button, so the button stays put when the code appears.
        '<div class="so-qr" id="soQr" hidden><div class="so-qr-code"></div><div class="so-qr-url">' + siteUrl().replace(/^https?:\/\//, '').replace(/\/$/, '') + '</div></div>' +
      '</section>');
  }

  // The preview's arrows show once there's more than one card to step to.
  function syncPreviewArrows(){
    var root = document.getElementById('shareOptions');
    if(root) root.classList.toggle('so-multi', !!(soStep && order.length > 1));
  }

  // Fill the options with the current card's message, link and preview.
  function applyShareLinks(){
    var root = document.getElementById('shareOptions');
    if(!root || !root.dataset.built) return;
    // A link's message can differ from the card's (see the national card).
    var msg = current.linkText || current.text;
    var full = msg + ' ' + current.url;
    var eText = encodeURIComponent(msg), eUrl = encodeURIComponent(current.url);
    var hrefs = {
      whatsapp: 'https://wa.me/?text=' + encodeURIComponent(full),
      x: 'https://twitter.com/intent/tweet?text=' + eText + '&url=' + eUrl,
      facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + eUrl,
      linkedin: 'https://www.linkedin.com/sharing/share-offsite/?url=' + eUrl,
      bluesky: 'https://bsky.app/intent/compose?text=' + encodeURIComponent(full),
      threads: 'https://www.threads.net/intent/post?text=' + encodeURIComponent(full),
      reddit: 'https://www.reddit.com/submit?url=' + eUrl + '&title=' + eText,
      email: 'mailto:?subject=' + encodeURIComponent(SUBJECT) + '&body=' + encodeURIComponent(full)
    };
    root.querySelectorAll('[data-plat]').forEach(function(a){ a.setAttribute('href', hrefs[a.getAttribute('data-plat')]); });
    function f(name){ return root.querySelector('[data-f="' + name + '"]'); }
    f('text').textContent = msg;
    f('link').textContent = current.url.replace(/^https?:\/\//, '');
    f('title').textContent = current.title || 'AI Safety Voter Alliance';
    syncPreviewArrows();
    if(f('img').getAttribute('data-key') !== (current.ogKey || '')){
      f('img').setAttribute('data-key', current.ogKey || '');
      setPreviewImage(f('img'), current.ogKey || '');
    }
  }

  // The homepage's QR code, drawn on first use (qrcode.min.js loads then).
  // Build a styled QR as SVG: connected ASVA-blue "blobs" (each module is a
  // unit square whose OUTER corners round off where it has no orthogonal
  // neighbour, so runs merge into thick rounded shapes), rounded blue finder
  // "eyes", and the ASVA shield in the middle. Only the modules within a
  // thin margin (~5px on screen) of the shield's own outline are cleared, so
  // the code runs right up to its curves. Without the shield's shape (it
  // failed to load) a small square is cleared instead. Level 'H' (~30%
  // recoverable) keeps it scannable despite the cleared centre.
  function styledQR(text, shield){
    var BLUE = '#0b2e42', RED2 = '#e11f29';
    var qr = qrcode(0, 'H');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var m = 4;                       // quiet-zone margin, in modules
    var size = n + m * 2;
    var cover = Math.round(size * 0.24);        // cleared centre (modules)
    if((n - cover) % 2 !== 0) cover += 1;        // keep it centred on odd n
    var from = (n - cover) / 2, to = from + cover - 1;
    function isFinder(r, c){
      return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    }
    // The shield, in module units: the same size it has always shown at
    // (22% of the box, whose drawn area is 240px at its full 260px).
    var logo = size * 0.22 * 260 / 240, sh = null;
    if(shield){
      var k = logo / Math.max(shield.w, shield.h);
      sh = { k: k, w: shield.w * k, h: shield.h * k };
      sh.x = (size - sh.w) / 2; sh.y = (size - sh.h) / 2;
      // Which modules come within the margin of the shield: sample points
      // across each module and test them against the shield's paths, plus
      // a stroke as wide as twice the margin.
      var pad = 5 * size / 240;      // 5px, in modules, at full size
      var ctx = document.createElement('canvas').getContext('2d');
      ctx.setTransform(k, 0, 0, k, sh.x - shield.x * k, sh.y - shield.y * k);
      ctx.lineWidth = 2 * pad / k; ctx.lineJoin = 'round';
      var hits = {};
      for(var hr = 0; hr < n; hr++){
        for(var hc = 0; hc < n; hc++){
          var x0 = m + hc, y0 = m + hr;
          if(x0 + 1 < sh.x - pad || x0 > sh.x + sh.w + pad ||
             y0 + 1 < sh.y - pad || y0 > sh.y + sh.h + pad) continue;
          test: for(var i = 0; i <= 5; i++){
            for(var j = 0; j <= 5; j++){
              var px = x0 + i / 5, py = y0 + j / 5;
              for(var q = 0; q < shield.paths.length; q++){
                if(ctx.isPointInPath(shield.paths[q], px, py) ||
                   ctx.isPointInStroke(shield.paths[q], px, py)){
                  hits[hr + ',' + hc] = 1; break test;
                }
              }
            }
          }
        }
      }
    }
    function on(r, c){
      if(r < 0 || c < 0 || r >= n || c >= n) return false;
      if(isFinder(r, c)) return false;
      if(sh ? hits[r + ',' + c] : (r >= from && r <= to && c >= from && c <= to)) return false;
      return qr.isDark(r, c);
    }
    // One rounded-rect path per module, corners rounded only where free.
    function blob(x, y, tl, tr, br, bl){
      return 'M' + (x + tl) + ',' + y +
             'L' + (x + 1 - tr) + ',' + y + (tr ? 'A' + tr + ',' + tr + ' 0 0 1 ' + (x + 1) + ',' + (y + tr) : '') +
             'L' + (x + 1) + ',' + (y + 1 - br) + (br ? 'A' + br + ',' + br + ' 0 0 1 ' + (x + 1 - br) + ',' + (y + 1) : '') +
             'L' + (x + bl) + ',' + (y + 1) + (bl ? 'A' + bl + ',' + bl + ' 0 0 1 ' + x + ',' + (y + 1 - bl) : '') +
             'L' + x + ',' + (y + tl) + (tl ? 'A' + tl + ',' + tl + ' 0 0 1 ' + (x + tl) + ',' + y : '') + 'Z';
    }
    var rr = 0.5, d = '';
    for(var r = 0; r < n; r++){
      for(var c = 0; c < n; c++){
        if(!on(r, c)) continue;
        var up = on(r - 1, c), dn = on(r + 1, c), lf = on(r, c - 1), rt = on(r, c + 1);
        d += blob(m + c, m + r,
                  (!up && !lf) ? rr : 0, (!up && !rt) ? rr : 0,
                  (!dn && !rt) ? rr : 0, (!dn && !lf) ? rr : 0);
      }
    }
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size +
            '" shape-rendering="geometricPrecision"><rect width="' + size + '" height="' + size + '" fill="#fff"/>';
    s += '<path fill="' + BLUE + '" d="' + d + '"/>';
    [[0, 0], [0, n - 7], [n - 7, 0]].forEach(function(p){
      var y = m + p[0], x = m + p[1];
      s += '<rect x="' + x + '" y="' + y + '" width="7" height="7" rx="2.3" fill="' + BLUE + '"/>' +
           '<rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" rx="1.6" fill="#fff"/>' +
           '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" rx="1" fill="' + RED2 + '"/>';
    });
    if(sh){
      s += '<svg x="' + sh.x + '" y="' + sh.y + '" width="' + sh.w + '" height="' + sh.h +
           '" viewBox="' + [shield.x, shield.y, shield.w, shield.h].join(' ') + '">' + shield.markup + '</svg>';
    }
    return s + '</svg>';
  }
  // The shield's paths (for the QR's cut-out) from asva-shield.svg.
  var shieldData = null;
  function loadShield(){
    return shieldData || (shieldData = fetch('/asva-shield.svg?v=3').then(function(res){
      if(!res.ok) throw new Error('shield');
      return res.text();
    }).then(function(txt){
      var doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
      var root = doc.documentElement, vb = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      var els = root.querySelectorAll('path'), paths = [], markup = '';
      for(var i = 0; i < els.length; i++){
        paths.push(new Path2D(els[i].getAttribute('d')));
        markup += new XMLSerializer().serializeToString(els[i]).replace(/ xmlns="[^"]*"/, '');
      }
      if(vb.length !== 4 || !paths.length || typeof CanvasRenderingContext2D.prototype.isPointInStroke !== 'function') return null;
      return { x: vb[0], y: vb[1], w: vb[2], h: vb[3], paths: paths, markup: markup };
    }).catch(function(){ return null; }));
  }
  var qrLib = null;
  function loadQrLib(){
    return qrLib || (qrLib = new Promise(function(resolve, reject){
      if(typeof qrcode === 'function'){ resolve(); return; }
      var sc = document.createElement('script');
      sc.src = '/qrcode.min.js'; sc.onload = resolve; sc.onerror = function(){ qrLib = null; reject(); };
      document.head.appendChild(sc);
    }));
  }
  function showHomepageQR(el){
    if(!el || el.dataset.drawn) return;
    Promise.all([loadQrLib(), loadShield()]).then(function(got){
      el.innerHTML = got[1] ? styledQR(siteUrl(), got[1])
        : styledQR(siteUrl()) + '<span class="so-qr-logo"><img src="/asva-shield.svg?v=3" alt=""></span>';
      el.dataset.drawn = '1';
    }).catch(function(){ el.textContent = 'QR code unavailable'; });
  }

  function downloadCurrent(){
    currentBlob(function(blob){
      if(!blob) return;
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = current.file || 'asva-card.png';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(a.href); }, 4000);
    });
  }

  // Which share options get used (functions/api/share-click.js): the
  // option, which card, phone or computer layout, and which page. Counts
  // only, nothing about the person; never in the way of the share itself.
  function countShare(action, phone){
    try{
      var card = String(current.ogKey || '').split('/')[0];
      var page = (location.pathname.match(/^\/(share|confirmed|scorecard)\b/) || [])[1];
      if(!/^(pledge|national|mp)$/.test(card) || !page) return;
      var body = JSON.stringify({ action: action, card: card, device: phone ? 'phone' : 'desktop', page: page });
      if(!(navigator.sendBeacon && navigator.sendBeacon('/api/share-click', new Blob([body], { type: 'application/json' })))){
        fetch('/api/share-click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function(){});
      }
    }catch(e){}
  }

  // Open or close a box smoothly: its height and opacity ease in or out
  // together (the code itself rises slightly into place). Skipped for anyone
  // who has asked their device for reduced motion.
  function slideBox(box, open){
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(box.__soAnim){ box.__soAnim.cancel(); box.__soAnim = null; }
    if(reduce || !box.animate){ box.hidden = !open; return; }
    var h = box.scrollHeight, cs = getComputedStyle(box), mt = cs.marginTop;
    var shut = { height:'0px', opacity:0, marginTop:'0px', transform:'translateY(-6px)' };
    var full = { height:h + 'px', opacity:1, marginTop:mt, transform:'translateY(0)' };
    box.style.overflow = 'hidden';
    if(!open) box.__soClosing = true;
    var a = box.animate(open ? [shut, full] : [full, shut], { duration: open ? 320 : 240, easing:'cubic-bezier(.2,.7,.2,1)' });
    box.__soAnim = a;
    a.onfinish = function(){
      box.__soAnim = null; box.style.overflow = '';
      if(!open && box.__soClosing){ box.hidden = true; box.__soClosing = false; }
    };
  }

  // Phones: once the QR code opens, scroll so its whole box is on screen
  // (as it will be once it has finished opening), unless it already is.
  function revealWhole(section, grown){
    if(!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches)) return;
    var nav = document.querySelector('.sitenav'), navH = nav ? nav.offsetHeight : 0;
    var r = section.getBoundingClientRect();
    // The box starts at no height and grows to its full height.
    var extra = Math.max(0, grown.scrollHeight - grown.getBoundingClientRect().height);
    var bottom = r.bottom + extra + 12, top = r.top - navH - 12;
    var vh = window.innerHeight, dy = 0;
    if(bottom > vh) dy = bottom - vh;
    if(top - dy < 0) dy = top;   // taller than the screen: line its top up under the menu
    if(dy > 0) window.scrollBy({ top: dy, behavior: 'smooth' });
  }

  // Build and wire #shareOptions, once per page's DOM.
  // single: one card only (the scorecard's pop-up) — no homepage QR there.
  function wireShareTools(single){
    var root = document.getElementById('shareOptions');
    // Wired already? Checked on the element itself, not an attribute: Turbo's
    // saved copy of a page keeps the attributes but not the button handlers.
    if(!root || root.__soWired) return;
    root.__soWired = true;
    var phone = isTouchFirst && canShareFiles();
    root.innerHTML = soHtml(phone, !single);
    root.classList.toggle('so-phone', phone);
    root.dataset.built = '1';
    // Computers: the link comes first, so the card itself (the carousel and
    // its dots, above the options on the page) moves down into the "Post the
    // card" box, under its heading.
    var scWrapEl = document.getElementById('scWrap'), scDotsEl = document.getElementById('scDots'), cardSec = root.querySelector('.so-card-opt');
    if(!phone && scWrapEl && cardSec){
      var after = cardSec.querySelector('.so-head').nextSibling;
      cardSec.insertBefore(scWrapEl, after);
      if(scDotsEl) cardSec.insertBefore(scDotsEl, after);
      root.classList.add('so-card-inside');
      // Seen after the link here, so it reads "a card", not "the card".
      cardSec.querySelector('.so-head h3').textContent = 'Share a card';
      fitNavButtons();
    }
    var key = root.querySelector('.so-key');
    if(key && /Mac/i.test(navigator.platform || navigator.userAgent || '')) key.textContent = '⌘V';
    function label(btn){ return btn.querySelector('.so-label') || btn.querySelector('span') || btn; }

    if(document.fonts && document.fonts.ready) document.fonts.ready.then(equalisePreview);   // text heights change with the web font
    slideSwap(root.querySelector('.so-preview'),
      function(dir){ previewSwiping = true; try{ if(soStep) soStep(dir); } finally { previewSwiping = false; } },
      function(){ return !!(soStep && order.length > 1 && !root.classList.contains('so-open')); });
    root.addEventListener('click', function(e){
      var btn = e.target.closest('[data-act], [data-plat]');
      // Phones: a tap on the left/right of the preview steps the cards, as on the card above.
      if(!btn && soStep && order.length > 1 && window.innerWidth <= 700 && !root.classList.contains('so-open')){
        var pv = e.target.closest('.so-preview');
        if(pv){
          var r = pv.getBoundingClientRect(), x = e.clientX - r.left;
          if(x < r.width * 0.30) soStep(-1); else if(x > r.width * 0.70) soStep(1);
        }
        return;
      }
      if(!btn) return;
      var act = btn.getAttribute('data-act'), plat = btn.getAttribute('data-plat');
      // Count the press (opening the link tiles or the QR code, not closing them).
      var counted = plat || (/^(native|download|copyimg|copylink|copymsg)$/.test(act) ? act : null);
      if(act === 'toggle' && !root.classList.contains('so-open')) counted = 'link-open';
      if(act === 'qr' && root.querySelector('.so-qr').hidden) counted = 'qr';
      if(counted) countShare(counted, phone);
      if(act === 'native'){
        currentBlob(function(blob){
          var data = { title: 'AI Safety Voter Alliance', text: current.text, url: current.url };
          try{ if(blob) data.files = [new File([blob], current.file || 'asva-card.png', { type: 'image/png' })]; }catch(err){}
          navigator.share(data).catch(function(){});
        });
      } else if(act === 'toggle'){
        var open = !root.classList.contains('so-open');
        root.classList.toggle('so-open', open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        label(btn).textContent = open ? 'Hide' : 'Share';
      } else if(act === 'qr'){
        var box = root.querySelector('.so-qr'), show = box.hidden || box.__soClosing;
        btn.setAttribute('aria-expanded', show ? 'true' : 'false');
        label(btn).textContent = show ? 'Hide QR code' : 'Show QR code';
        if(show){ box.__soClosing = false; box.hidden = false; showHomepageQR(box.querySelector('.so-qr-code')); }
        slideBox(box, show);
        if(show) revealWhole(box.closest('.so-opt') || box, box);
      } else if(act === 'prev' || act === 'next'){
        if(soStep) soStep(act === 'next' ? 1 : -1);
      } else if(act === 'download'){
        downloadCurrent();
      } else if(act === 'copyimg'){
        // A promise of the image, not the image, so Safari still counts the write as part of the click.
        var png = new Promise(function(resolve, reject){ currentBlob(function(b){ b ? resolve(b) : reject(new Error('no image')); }); });
        try{
          navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
            .then(function(){ flash(btn, label(btn), 'Copied, now paste it'); })
            .catch(function(){ flash(btn, label(btn), 'Use Download instead'); });
        }catch(err){ flash(btn, label(btn), 'Use Download instead'); }
      } else if(act === 'copylink' || act === 'copymsg'){
        copyText(act === 'copylink' ? current.url : (current.linkText || current.text) + ' ' + current.url)
          .then(function(){ flash(btn, label(btn), 'Copied!'); })
          .catch(function(){ flash(btn, label(btn), 'Press Ctrl+C'); });
      } else if(btn.getAttribute('data-plat') === 'linkedin' && isMobile && navigator.share){
        // LinkedIn's web composer shows a login wall in mobile browsers; the
        // share menu reaches the (logged-in) app instead.
        e.preventDefault();
        navigator.share({ title: 'AI Safety Voter Alliance', text: current.linkText || current.text, url: current.url }).catch(function(){});
      }
    });
    applyShareLinks();
  }

  setup();
  document.addEventListener('turbo:load', setup);
  // Re-measure the nav buttons whenever the viewport resizes — the card's
  // rendered height (and so 1/3 of it) changes with its width-based box.
  var scResizeT;
  window.addEventListener('resize', function(){ clearTimeout(scResizeT); scResizeT = setTimeout(fitNavButtons, 150); });

  // For share-og.js, which draws the 1200×630 link-preview versions of
  // these cards with the same palette, fonts and parts, and for the
  // scorecard's "View card" pop-up (scorecard.html), which shows the MP card.
  window.ASVACards = {
    MP_NAVY: MP_NAVY, MP_CREAM: MP_CREAM, RED: RED, SERIF: SERIF, SANS: SANS,
    GRADE_WORD: GRADE_WORD, GRADE_COLOUR: GRADE_COLOUR, UNRATED_COLOUR: UNRATED_COLOUR,
    NAT_MAP_BOUNDS: NAT_MAP_BOUNDS, NAT_UNRATED_MAP: NAT_UNRATED_MAP, NAT_LOGO_ART: NAT_LOGO_ART, NAT_LOGO_SRC: NAT_LOGO_SRC,
    roundRect: roundRect, hexFlatPath: hexFlatPath, fitFont: fitFont, boldSerifText: boldSerifText,
    drawGradeRow: drawGradeRow, drawBallot: drawBallot, slugify: slugify,
    drawMpCard: drawMpCard, drawMpCardLandscape: drawMpCardLandscape, loadCardLogo: loadCardLogo, resolveMpCard: resolveMpCard,
    fetchCardData: fetchCardData, resolveMpFrom: resolveMpFrom, loadNationalData: loadNationalData,
    loadImage: loadImage, loadPhoto: loadPhoto, cardFontsReady: cardFontsReady,
    // Point the share options at one card: its message, link, preview and
    // image (blob(cb) hands back a PNG Blob). Builds them on first use.
    // opts: { text, url, title, ogKey, file, blob(cb) }.
    shareCard: function(opts){
      ['text','linkText','url','title','ogKey','file'].forEach(function(k){ current[k] = opts[k]; });
      blobSource = opts.blob;
      wireShareTools(true);
      applyShareLinks();
    },
    mpPreviewTitle: mpPreviewTitle
  };
})();
