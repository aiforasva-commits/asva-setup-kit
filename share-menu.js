// share-menu.js — the nav's share icon opens a small menu instead of going
// straight to the share page:
//   * Share this page… (phones/tablets with a share sheet: WhatsApp, Messages…)
//   * Copy link
//   * Share cards & QR code → share.html
// The icon stays a plain link to share.html, so it still works without
// JavaScript, and Ctrl/Cmd/middle-click still open the share page in a tab.
//
// The nav is data-turbo-permanent and this script is loaded on every page
// with the same src, so it runs once per visit; it listens on the document,
// so it keeps working across Turbo page changes.
(function(){
  if(window.__asvaShareMenu) return;
  window.__asvaShareMenu = true;

  var ICON = {
    share: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
    cards: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 11h8V3H3v8zm2-6h4v4H5V5zm-2 16h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zm-6 4h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm2 2h2v2h-2zm2-2h2v2h-2zm0-4h2v2h-2zm2 2h2v2h-2z"/></svg>'
  };

  // Constituency name -> slug, as lib/slug.js and share-cards.js make it.
  function slugify(name){
    return String(name || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/&/g, ' and ').replace(/'/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // The link to share for the page you're on. Pages with their own share link
  // (/s/...) use it, so the message shows that page's card as its preview;
  // private or one-off pages share the homepage instead.
  function shareTarget(){
    var origin = location.origin;
    var path = location.pathname.replace(/\/index\.html$/, '/');
    var page = path.split('/').filter(Boolean).pop() || '';
    page = page.replace(/\.html$/, '');
    var m = path.match(/^\/scorecard\/([^\/]+)\/?$/);
    var params = new URLSearchParams(location.search);
    if(m) return { url: origin + '/s/mp/' + m[1], title: document.title };
    if(page === 'scorecard'){
      var c = params.get('constituency');
      return c ? { url: origin + '/s/mp/' + slugify(c), title: document.title }
               : { url: origin + '/scorecard', title: document.title };
    }
    if(page === 'overview') return { url: origin + '/s/national', title: document.title };
    if(page === 'pledge' || page === 'confirmed') return { url: origin + '/s/pledge', title: 'Sign the AI safety pledge' };
    if(page === '' || page === 'index' || page === 'goldenpath' || page === 'member-edit-guide'){
      return { url: origin + '/', title: 'ASVA - AI Safety Voter Alliance' };
    }
    // Any other page: itself, without query string or #fragment.
    return { url: origin + path, title: document.title };
  }

  function canNativeShare(){
    // Only where the share sheet is the natural thing (touch devices): on
    // desktops the system dialog is unfamiliar, and Copy link is what people
    // want.
    var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    return !!(navigator.share && touch);
  }

  function copyText(text){
    if(navigator.clipboard && navigator.clipboard.writeText){
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function(resolve, reject){
      try{
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'absolute'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        ok ? resolve() : reject();
      }catch(e){ reject(e); }
    });
  }

  var menu = null, trigger = null;

  function item(act, icon, label, href){
    var tag = href ? 'a' : 'button';
    return '<' + tag + ' class="share-menu-item" role="menuitem" data-share-act="' + act + '"' +
      (href ? ' href="' + href + '"' : ' type="button"') + '>' +
      '<span class="share-menu-ic">' + ICON[icon] + '</span><span class="share-menu-label">' + label + '</span></' + tag + '>';
  }

  function build(){
    var onSharePage = /\/share(\.html)?$/.test(location.pathname);
    var html = '';
    if(canNativeShare()) html += item('native', 'share', 'Share this page…');
    html += item('copy', 'link', 'Copy link');
    if(!onSharePage) html += item('page', 'cards', 'Share cards &amp; QR code', '/share.html');
    menu.innerHTML = html;
  }

  function open(link){
    trigger = link;
    var host = link.closest('.sitenav-right') || link.parentNode;
    if(!menu){
      menu = document.createElement('div');
      menu.className = 'share-menu';
      menu.id = 'shareMenu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'Share');
      menu.addEventListener('click', onMenuClick);
      menu.addEventListener('keydown', onMenuKey);
    }
    if(menu.parentNode !== host) host.appendChild(menu);
    build();
    menu.hidden = false;
    link.setAttribute('aria-expanded', 'true');
    link.classList.add('is-open');
    var first = menu.querySelector('.share-menu-item');
    if(first) first.focus({ preventScroll: true });
  }

  function close(returnFocus){
    if(!menu || menu.hidden) return;
    menu.hidden = true;
    if(trigger){
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('is-open');
      if(returnFocus) trigger.focus({ preventScroll: true });
    }
  }

  function isOpen(){ return menu && !menu.hidden; }

  function onMenuClick(e){
    var btn = e.target.closest('[data-share-act]');
    if(!btn) return;
    var act = btn.getAttribute('data-share-act');
    var t = shareTarget();
    if(act === 'native'){
      close(false);
      navigator.share({ title: t.title, url: t.url }).catch(function(){});
    } else if(act === 'copy'){
      e.preventDefault();
      copyText(t.url).then(function(){
        btn.classList.add('is-done');
        btn.querySelector('.share-menu-ic').innerHTML = ICON.check;
        btn.querySelector('.share-menu-label').textContent = 'Link copied';
        setTimeout(function(){ close(false); }, 1100);
      }, function(){
        btn.querySelector('.share-menu-label').textContent = t.url;   // let them copy it by hand
      });
    } else if(act === 'page'){
      close(false);              // the link itself navigates (via Turbo)
    }
  }

  function onMenuKey(e){
    var items = Array.prototype.slice.call(menu.querySelectorAll('.share-menu-item'));
    var i = items.indexOf(document.activeElement);
    if(e.key === 'ArrowDown'){ e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if(e.key === 'ArrowUp'){ e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if(e.key === 'Home'){ e.preventDefault(); items[0].focus(); }
    else if(e.key === 'End'){ e.preventDefault(); items[items.length - 1].focus(); }
    else if(e.key === 'Tab'){ close(false); }
  }

  document.addEventListener('click', function(e){
    var link = e.target.closest && e.target.closest('.sitenav-share-link');
    if(link){
      // Let modified clicks open the share page as usual.
      if(e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if(isOpen() && trigger === link) close(false); else open(link);
      return;
    }
    if(isOpen() && !menu.contains(e.target)) close(false);
  }, true);

  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && isOpen()) close(true);
  });

  // Mark the icon as a menu button for screen readers.
  function markTriggers(){
    document.querySelectorAll('.sitenav-share-link').forEach(function(a){
      a.setAttribute('aria-haspopup', 'menu');
      a.setAttribute('aria-expanded', isOpen() && trigger === a ? 'true' : 'false');
      a.setAttribute('aria-controls', 'shareMenu');
    });
  }
  markTriggers();
  document.addEventListener('DOMContentLoaded', markTriggers);
  document.addEventListener('turbo:load', function(){ close(false); markTriggers(); });
})();
