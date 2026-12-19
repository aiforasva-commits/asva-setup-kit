// source-tag.js — remembers that a visit came from printed material or an
// advert, such as the QR code on the protest cards (/card forwards to
// /?src=card) or a Facebook advert (/fb forwards to /pledge?src=fb), so a pledge
// signed later in the visit, or within 30 days on this browser, can be counted
// against it (pledge.html sends it; functions/api/pledge.js counts it).
//
// Only the source name and when it was seen are kept, in this browser's
// localStorage; nothing is sent until someone signs the pledge. The ?src= is
// then taken out of the address bar, so a link copied or shared from the page
// doesn't carry it to other people.
//
// Also carries Meta's advert click ID through the visit's links (see
// carryClickId below).
//
// Loaded on every page (same src, so Turbo runs it once); checks again on
// each Turbo page change.
(function(){
  if(window.ASVASource) return;
  var KEY = 'asva-src', MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  var SOURCES = ['card', 'fb', 'fb-robot', 'fb-domino', 'fb-yellow', 'fb-white', 'friend', 'jf', 'jf-pledge'];   // keep in step with lib/sources.js

  function capture(){
    var params;
    try{ params = new URLSearchParams(location.search); }catch(e){ return; }
    var src = params.get('src');
    if(!src) return;
    if(SOURCES.indexOf(src) !== -1){
      try{ localStorage.setItem(KEY, JSON.stringify({ src: src, at: Date.now() })); }catch(e){}
    }
    params.delete('src');
    var q = params.toString();
    try{ history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash); }catch(e){}
  }

  window.ASVASource = function(){
    try{
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if(v && SOURCES.indexOf(v.src) !== -1 && Date.now() - v.at < MAX_AGE) return v.src;
    }catch(e){}
    return null;
  };

  // Meta's advert click ID (?fbclid=, passed on by /fb links). Carried along
  // in this visit's links only — added to the site's own links while it's in
  // the address bar, never stored — so that if someone lands on the homepage
  // and goes on to pledge, the pledge page still has it (pledge.html sends it;
  // see supabase/ad_tracking.sql and meta-pixel.js).
  function carryClickId(){
    var id;
    try{ id = new URLSearchParams(location.search).get('fbclid'); }catch(e){ return; }
    if(!id || !/^[A-Za-z0-9_.-]{1,500}$/.test(id)) return;
    var links = document.querySelectorAll('a[href]');
    for(var i = 0; i < links.length; i++){
      var a = links[i], u;
      var raw = a.getAttribute('href') || '';
      if(/^(#|mailto:|tel:|javascript:)/i.test(raw)) continue;
      try{ u = new URL(raw, location.href); }catch(e){ continue; }
      if(u.origin !== location.origin) continue;
      if(/^\/(api|s|fb|card)(\/|-|$)/.test(u.pathname)) continue;
      if(/\.(png|jpe?g|svg|pdf|json|js|css|ico|webmanifest)$/i.test(u.pathname)) continue;
      if(u.searchParams.has('fbclid')) continue;
      u.searchParams.set('fbclid', id);
      a.setAttribute('href', u.pathname + u.search + u.hash);
    }
  }

  function onPage(){ capture(); carryClickId(); }
  onPage();
  document.addEventListener('turbo:load', onPage);
})();
