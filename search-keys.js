// search-keys.js — arrow keys and Enter for the site's search boxes.
// While a search box's list of suggestions is showing, Down / Up move a
// highlight through the options and Enter goes to the highlighted one (or the
// first, if none is highlighted). Escape closes nothing itself: each page
// already handles that.
//
// One listener on the document, so it works for boxes and lists that pages
// build or rebuild later (and survives Turbo page changes, which load this
// script once). Picking an option sends the same mousedown + click a mouse
// would, so each page's own "pick" code runs unchanged.
(function(){
  if(window.__asvaSearchKeys) return;
  window.__asvaSearchKeys = true;

  // search box → its suggestions list and which entries in it can be picked
  // (not headings, "Loading…" or "No matches").
  var BOXES = {
    constituencySearch: { list:'#constituencyDropdown', items:'.dropdown-item:not([style])' },        // scorecard
    constituencyFilter: { list:'#constituencyDropdown', items:'div[style*="cursor"]' },        // pledge form
    'search-box':       { list:'#map-search-dropdown',  items:'.dropdown-item:not([style])' },        // national map
    mpSearchInput:      { list:'#mpSearchDropdown',     items:'.mp-search-item[data-cons]' },         // share pages
  };

  function shown(el){
    return !!el && !el.hidden && el.style.display !== 'none' && el.getClientRects().length > 0;
  }

  function setActive(items, i){
    items.forEach(function(it, n){
      var on = n === i;
      it.classList.toggle('kb-active', on);
      if(on){ it.setAttribute('aria-selected', 'true'); it.scrollIntoView({ block:'nearest' }); }
      else it.removeAttribute('aria-selected');
    });
  }

  function choose(item){
    var o = { bubbles:true, cancelable:true, view:window };
    item.dispatchEvent(new MouseEvent('mousedown', o));
    item.dispatchEvent(new MouseEvent('click', o));
  }

  document.addEventListener('keydown', function(e){
    var input = e.target;
    var cfg = input && input.id && BOXES[input.id];
    if(!cfg) return;
    if(e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
    var list = document.querySelector(cfg.list);
    if(!shown(list)) return;
    var items = Array.prototype.slice.call(list.querySelectorAll(cfg.items));
    if(!items.length) return;
    var i = items.findIndex(function(it){ return it.classList.contains('kb-active'); });

    if(e.key === 'Enter'){
      e.preventDefault();
      e.stopImmediatePropagation();
      choose(items[i >= 0 ? i : 0]);
      return;
    }
    e.preventDefault();
    if(e.key === 'ArrowDown') i = i < items.length - 1 ? i + 1 : 0;
    else i = i > 0 ? i - 1 : items.length - 1;
    setActive(items, i);
  }, true);
})();
