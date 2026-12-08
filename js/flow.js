// Helle Flächen + Glas-Navigation (ab 7.12.2026), Styles am Ende von css/light.css.
// 1. Helle Flächen (.band-light) auf den Inhaltsseiten fahren beim Reinscrollen von leicht verkleinert
//    auf volle Größe auf. Nur beim ersten Reinscrollen (ab 7.12.2026), danach nie wieder, auch nicht beim
//    Hochscrollen oder späteren Seitenwechsel; ohne transform (spart Speicher am Handy).
//    Bei „Bewegung reduzieren“ aus.
// 2. Die Navigation bekommt die Klasse "on-light", solange sie über einer hellen Fläche schwebt
//    (helles Glas, dunkle Schrift). Im Erstgespräch-Fragebogen nie.
// 3. Ab 7.12.2026 genauso die Cookie-Leiste unten (#cookie-banner.on-light).
(function(){
  var header = document.querySelector('header');
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var ticking = false;

  function update(){
    ticking = false;
    var page = document.querySelector('section.page:not([hidden])');
    if(!page) return;
    var vh = window.innerHeight || 800;
    var bands = page.classList.contains('flow') ? page.querySelectorAll('.band-light') : [];
    var probe = header ? header.getBoundingClientRect().top + 36 : -1;
    var onLight = false;
    var cookie = document.getElementById('cookie-banner'), cookieY = -1, cookieLight = false;
    if(cookie && !cookie.hidden && cookie.firstElementChild){
      var cr = cookie.firstElementChild.getBoundingClientRect();
      cookieY = (cr.top + cr.bottom) / 2;
    }
    for(var i = 0; i < bands.length; i++){
      var b = bands[i], r = b.getBoundingClientRect();
      if(r.top <= probe && r.bottom >= probe) onLight = true;
      if(cookieY >= 0 && r.top <= cookieY && r.bottom >= cookieY) cookieLight = true;
      if(reduce || b._flowDone) continue;
      var p = (vh - r.top) / (vh * 0.55);
      p = p < 0 ? 0 : (p > 1 ? 1 : p);
      var e = 1 - (1 - p) * (1 - p);
      if(e >= 1){ if(b.style.transform) b.style.transform = ''; b._flowDone = true; }
      else b.style.transform = 'scale(' + (0.94 + 0.06 * e).toFixed(4) + ')';
    }
    var funnel = document.body.classList.contains('funnel-active');
    if(header) header.classList.toggle('on-light', onLight && !funnel);
    if(cookie) cookie.classList.toggle('on-light', cookieLight && !funnel && !cookie.classList.contains('is-modal')); // Fenster (ab 8.12.2026 auch im Polizzen-Check) hat eigenen Look
  }
  function request(){ if(!ticking){ ticking = true; requestAnimationFrame(update); } }

  window.addEventListener('scroll', request, {passive:true});
  window.addEventListener('resize', request);
  // Seitenwechsel: main.js setzt "hidden" an den Seiten (ohne hashchange), dazu body.funnel-active
  function soon(){ request(); setTimeout(request, 250); setTimeout(request, 600); }
  window.addEventListener('hashchange', soon);
  if('MutationObserver' in window){
    var mo = new MutationObserver(soon);
    document.querySelectorAll('section.page').forEach(function(s){ mo.observe(s, {attributes:true, attributeFilter:['hidden']}); });
    mo.observe(document.body, {attributes:true, attributeFilter:['class']});
  }
  window.addEventListener('load', request);
  request();
})();
