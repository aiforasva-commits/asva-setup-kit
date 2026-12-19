// meta-pixel.js — on the email-confirmation page, asks people whose pledge came
// from one of our Facebook adverts whether we may tell Meta (Facebook) that the
// advert led to a pledge.
//
// Why: Facebook/Instagram adverts can be set to find people likely to sign and
// confirm the pledge, but only if Meta hears about pledges that came from its
// adverts. The Meta Pixel does that, and it sets an advertising cookie, which UK
// law (PECR) says needs the visitor's prior, specific consent. So:
//   * Nothing from Meta loads anywhere on the site, and there is no cookie
//     banner, until someone says yes here.
//   * Asked only on the confirmation page, only on a pledge's FIRST
//     confirmation, and only if that pledge came from a Facebook advert. The
//     server knows that because it kept 'fb' (and Meta's click ID, if there was
//     one) with the unconfirmed sign-up; it hands them over once and deletes
//     them (supabase/ad_tracking.sql, functions/api/confirm.js). People
//     usually confirm in a different browser from the one they pledged in,
//     which is why this can't just be remembered in the browser.
//   * "Yes" loads the Pixel there and then, sets Meta's click cookie
//     from the stored click ID (so Meta can link the pledge to the advert), and
//     sends one PageView and one Lead. No name, email, postcode or other
//     pledge details are sent.
//   * "No", the \u00d7, or ignoring it means nothing is sent to Meta.
//   * The answer is not remembered, and the Pixel is not loaded on any other
//     page or visit.
// confirmed.html calls ASVAPixel.offer(container, clickId); the container is
// no longer used (the question is a fixed pop-up at the bottom of the screen).
(function(){
  if(window.ASVAPixel) return;
  var PIXEL_ID = '';   // your own Meta Pixel ID; the ad-consent question stays hidden while empty
  var BOX_ID = 'asva-meta-consent';

  function sendToMeta(clickId){
    // Meta's click cookie, in Meta's documented format fb.1.<ms>.<fbclid>, so
    // the Pixel can attribute this pledge to the advert click (the click
    // usually happened in another browser, inside the Facebook app).
    if(clickId && /^[A-Za-z0-9_.-]{1,500}$/.test(clickId)){
      try{
        document.cookie = '_fbc=fb.1.' + Date.now() + '.' + clickId +
          '; path=/; max-age=7776000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
      }catch(e){}
    }
    /* Meta's standard base code */
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
    n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
    document,'script','https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', PIXEL_ID);
    window.fbq('track', 'PageView');
    window.fbq('track', 'Lead');
  }

  // A navy card fixed to the bottom of the screen (centred on desktop, full
  // width on phones) that stays put while the page scrolls. It slides up half a
  // second after the page confirms, so people notice it. The \u00d7 closes it,
  // which counts as "No": nothing is sent.
  var NAVY = '#0b2e42';   // ASVA navy (brand/README.md)
  var CSS = '' +
    '.asva-meta-ask{position:fixed;left:0;right:0;bottom:calc(16px + env(safe-area-inset-bottom,0px));margin:0 auto;' +
      'width:calc(100% - 20px);max-width:520px;box-sizing:border-box;z-index:9999;text-align:left;padding:16px 44px 16px 18px;' +
      'border-radius:16px;background:' + NAVY + ';color:#fff;box-shadow:0 10px 32px rgba(0,0,0,.3);line-height:1.45;' +
      'opacity:0;transform:translateY(24px);transition:opacity .35s ease,transform .35s ease}' +
    '.asva-meta-ask.is-shown{opacity:1;transform:none}' +
    '.asva-meta-ask .asva-meta-h{margin:0 0 4px;font-size:16px;font-weight:700;color:#fff}' +
    '.asva-meta-ask .asva-meta-p{margin:0 0 14px;font-size:14px;color:rgba(255,255,255,.88)}' +
    '.asva-meta-ask .asva-meta-p a{color:#fff;text-decoration:underline}' +
    '.asva-meta-ask .asva-meta-row{display:flex;gap:10px}' +
    '.asva-meta-ask .asva-meta-btn{flex:1 1 0;padding:10px 16px;border-radius:10px;font:inherit;font-size:15px;font-weight:700;' +
      'cursor:pointer;background:#fff;color:' + NAVY + ';border:1px solid #fff}' +
    '.asva-meta-ask .asva-meta-x{position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:8px;' +
      'background:transparent;color:#fff;font-size:24px;line-height:1;cursor:pointer}' +
    '.asva-meta-ask .asva-meta-x:hover{background:rgba(255,255,255,.12)}' +
    '@media (max-width:640px){.asva-meta-ask{bottom:calc(10px + env(safe-area-inset-bottom,0px))}}' +
    '@media (prefers-reduced-motion:reduce){.asva-meta-ask{transition:none}}';

  function offer(container, clickId){
    if(!PIXEL_ID) return;
    if(document.getElementById(BOX_ID)) return;
    if(!document.getElementById(BOX_ID + '-css')){
      var st = document.createElement('style');
      st.id = BOX_ID + '-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    var box = document.createElement('div');
    box.id = BOX_ID;
    box.className = 'asva-meta-ask';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Help us reach more people like you');

    var h = document.createElement('p');
    h.className = 'asva-meta-h';
    h.textContent = 'Help us reach more people like you';
    var p = document.createElement('p');
    p.className = 'asva-meta-p';
    p.append('Allow an ad cookie from Meta so we can tell them our advert worked. ');
    var a = document.createElement('a');
    a.href = '/privacy.html#cookies';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'More info';
    p.append(a);

    function close(){
      box.classList.remove('is-shown');
      setTimeout(function(){ box.remove(); }, 400);
    }
    var row = document.createElement('div');
    row.className = 'asva-meta-row';
    function btn(label, onClick){
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'asva-meta-btn';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    }
    // Both buttons deliberately look the same: saying no must be as easy as yes.
    row.append(
      btn('Yes', function(){ sendToMeta(clickId); close(); }),
      btn('No', close)
    );
    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'asva-meta-x';
    x.setAttribute('aria-label', 'Close (nothing is shared with Meta)');
    x.textContent = '\u00d7';
    x.addEventListener('click', close);

    box.append(x, h, p, row);
    document.body.appendChild(box);
    setTimeout(function(){
      // Next frame so the slide-up transition runs.
      requestAnimationFrame(function(){ box.classList.add('is-shown'); });
    }, 500);
  }

  window.ASVAPixel = { offer: offer };
})();
