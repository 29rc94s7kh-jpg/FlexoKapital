// flexo.kapital Dashboard – nur Optik (ab 8.12.2026), greift nicht in js/dashboard.js ein.
// 1) Glas-Leiste wird über der hellen Fläche hell (wie js/flow.js auf der Website).
// 2) Gleitende Markierung in der Auswahl Leads / EFS.
// 3) Einstiegs-Animation nur einmal pro Sitzung (Designregel: häufig Gesehenes animiert nur einmal).
// 4) Balken wachsen und ein Lead gleitet auf – aber nur bei echter Aktion (erstes Laden, Filter ändern,
//    Lead aufklappen), nicht bei jedem Live-Update, bei dem dashboard.js alles neu zeichnet.
(function(){
  var header = document.querySelector('header');
  var band = document.querySelector('.band');
  var content = document.getElementById('dashboardContent');
  var nav = document.getElementById('viewNav');
  if(!header) return;

  // ---- 1) Leiste über heller Fläche ----
  var ticking = false;
  function updateLight(){
    ticking = false;
    var on = false;
    if(band && content && !content.hidden && !document.body.classList.contains('mode-efs')){
      var hb = header.querySelector('.nav-row').getBoundingClientRect();
      var bb = band.getBoundingClientRect();
      var mid = hb.top + hb.height / 2;
      on = bb.top <= mid && bb.bottom >= mid;
    }
    header.classList.toggle('on-light', on);
  }
  function requestLight(){ if(!ticking){ ticking = true; requestAnimationFrame(updateLight); } }
  window.addEventListener('scroll', requestLight, {passive: true});
  window.addEventListener('resize', requestLight);

  // ---- 2) Gleitende Markierung Leads / EFS ----
  var ind = null, placed = false;
  function placeInd(){
    if(!nav || nav.hidden) return;
    var a = nav.querySelector('a.active');
    if(!a || !a.offsetWidth) return;
    if(!ind){
      ind = document.createElement('span');
      ind.className = 'view-ind';
      ind.setAttribute('aria-hidden', 'true');
      nav.insertBefore(ind, nav.firstChild);
    }
    if(!placed) ind.style.transition = 'none';
    ind.style.width = a.offsetWidth + 'px';
    ind.style.transform = 'translateX(' + a.offsetLeft + 'px)';
    if(!nav.classList.contains('has-ind')) nav.classList.add('has-ind');
    if(!placed){ void ind.offsetWidth; ind.style.transition = ''; placed = true; }
  }
  if(nav){
    // nur auf Änderungen an den Links und am Ein-/Ausblenden reagieren, nicht auf die eigene Klasse
    new MutationObserver(function(list){
      if(list.some(function(m){ return m.target !== nav || m.attributeName === 'hidden'; })) requestAnimationFrame(placeInd);
    }).observe(nav, {attributes: true, subtree: true, attributeFilter: ['class', 'hidden']});
    window.addEventListener('resize', function(){ placed = false; placeInd(); });
    if(document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ placed = false; placeInd(); });
  }

  // ---- 3) Einstieg einmal pro Sitzung, sobald die Leads sichtbar werden ----
  var introDone = false;
  try{ introDone = sessionStorage.getItem('fk_ds_intro') === '1'; }catch(e){}
  function maybeIntro(){
    if(introDone || !content || content.hidden) return;
    introDone = true;
    try{ sessionStorage.setItem('fk_ds_intro', '1'); }catch(e){}
    document.body.classList.add('ds-intro');
    setTimeout(function(){ document.body.classList.remove('ds-intro'); }, 1500);
  }

  // Sichtbarkeit der Bereiche beobachten (Anmeldung, Leads, EFS)
  var watch = [content, document.getElementById('efsView')].filter(Boolean);
  var mo = new MutationObserver(function(){ maybeIntro(); requestLight(); requestAnimationFrame(placeInd); });
  watch.forEach(function(el){ mo.observe(el, {attributes: true, attributeFilter: ['hidden']}); });
  new MutationObserver(requestLight).observe(document.body, {attributes: true, attributeFilter: ['class']});
  maybeIntro();
  requestLight();

  // ---- 4) Bewegung nur bei echter Aktion ----
  function growOn(rowsId, controlIds){
    var rows = document.getElementById(rowsId);
    if(!rows) return;
    var first = true, until = 0, timer = null;
    controlIds.forEach(function(id){
      var c = document.getElementById(id);
      if(c) c.addEventListener(c.tagName === 'BUTTON' ? 'click' : 'change', function(){ until = Date.now() + 4000; });
    });
    new MutationObserver(function(){
      if(!rows.querySelector('.funnel-row')) return;
      if(first || Date.now() < until){
        first = false; until = 0;
        rows.classList.add('grow');
        clearTimeout(timer);
        timer = setTimeout(function(){ rows.classList.remove('grow'); }, 1100);
      }
    }).observe(rows, {childList: true});
  }
  growOn('funnelRows', ['funnelRange', 'funnelSource', 'funnelVersion', 'funnelReload']);
  growOn('qualityRows', ['qualityRange', 'qualitySource']);

  var body = document.getElementById('leadsBody');
  var lastOpen = null;
  if(body){
    new MutationObserver(function(){
      var row = body.querySelector('tr.lead-row.is-open');
      var id = row ? row.getAttribute('data-id') : null;
      if(id && id !== lastOpen){
        var ld = row.nextElementSibling && row.nextElementSibling.querySelector('.ld');
        if(ld) ld.classList.add('ld-anim');
      }
      lastOpen = id;
    }).observe(body, {childList: true});
  }
})();
