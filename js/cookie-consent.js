(function(){
  var KEY = 'fk_cookie_consent';
  var banner = document.getElementById('cookie-banner');

  function getConsent(){
    try { return localStorage.getItem(KEY); } catch(e){ return null; }
  }
  function setConsent(v){
    try { localStorage.setItem(KEY, v); } catch(e){}
  }
  // Leiste unten (seit 1.12.2026): blockiert die Seite nicht. Der Body bekommt unten Platz in Leistenhöhe,
  // damit nichts darunter verschwindet.
  function syncBarHeight(){
    if (!banner || banner.hidden || banner.classList.contains('is-modal')) return;
    document.body.style.setProperty('--cookie-bar-h', (banner.offsetHeight + 8) + 'px');
  }
  var leaveTimer = null;
  // Ab 7.12.2026: Im Erstgespräch-Fragebogen (Ziel der Anzeigen) als Fenster in der Mitte, das man am Anfang
  // einmal beantwortet (wie bis Mitte November). So verdeckt später nichts den Absende-Button. Sonst Leiste unten.
  function isFunnel(){ return document.body.classList.contains('funnel-active') || /^#erstgespraech/.test(location.hash); }
  function showBanner(){
    clearTimeout(leaveTimer);
    var modal = isFunnel();
    if (banner){
      banner.classList.remove('is-leaving');
      banner.classList.toggle('is-modal', modal);
      banner.setAttribute('role', modal ? 'dialog' : 'region');
      if (modal) banner.setAttribute('aria-modal', 'true'); else banner.removeAttribute('aria-modal');
      banner.hidden = false;
    }
    if (modal){ document.body.classList.remove('cookie-bar-open'); document.body.style.removeProperty('--cookie-bar-h'); return; }
    document.body.classList.add('cookie-bar-open'); syncBarHeight();
  }
  function finishHide(){ if (banner){ banner.hidden = true; banner.classList.remove('is-leaving', 'is-modal'); } document.body.classList.remove('cookie-bar-open'); document.body.style.removeProperty('--cookie-bar-h'); }
  // Ab 7.12.2026: Leiste gleitet kurz nach unten weg statt einfach zu verschwinden (Style in css/light.css)
  function hideBanner(){
    var calm = document.body.classList.contains('funnel-active') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!banner || banner.hidden || calm){ finishHide(); return; }
    banner.classList.add('is-leaving');
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(finishHide, 300);
  }
  window.addEventListener('resize', syncBarHeight);
  // Wechselt jemand bei offener Leiste in den Fragebogen (oder zurück), passt sich die Form an (Leiste <-> Fenster)
  if ('MutationObserver' in window) new MutationObserver(function(){
    if (banner && !banner.hidden && !banner.classList.contains('is-leaving') && banner.classList.contains('is-modal') !== isFunnel()) showBanner();
  }).observe(document.body, {attributes:true, attributeFilter:['class']});

  var priorConsent = getConsent();
  if (priorConsent === 'accepted') {
    if (window.__loadMetaPixel) window.__loadMetaPixel();
  } else if (priorConsent !== 'rejected') {
    showBanner();
  }

  var acceptBtn = document.getElementById('cookie-accept');
  var rejectBtn = document.getElementById('cookie-reject');
  var settingsLink = document.getElementById('cookie-settings-link');
  var datenschutzLink = document.getElementById('cookie-banner-datenschutz-link');

  if (acceptBtn) acceptBtn.addEventListener('click', function(){
    setConsent('accepted');
    hideBanner();
    if (window.__loadMetaPixel) window.__loadMetaPixel();
  });

  if (rejectBtn) rejectBtn.addEventListener('click', function(){
    var wasAccepted = (getConsent() === 'accepted');
    setConsent('rejected');
    hideBanner();
    if (wasAccepted) { location.reload(); }
  });

  if (settingsLink) settingsLink.addEventListener('click', function(){ showBanner(); });
  if (datenschutzLink) datenschutzLink.addEventListener('click', function(){
    hideBanner();
    var target = document.querySelector('.footer-legal [data-nav="datenschutz"]');
    if (target) target.click();
  });
  // Wer nur die Datenschutzerklaerung lesen wollte und noch nicht entschieden hat,
  // bekommt die Abfrage wieder, sobald er die Seite verlaesst.
  window.addEventListener('hashchange', function(){
    var c = getConsent();
    if (c !== 'accepted' && c !== 'rejected' && !/datenschutz|impressum/.test(location.hash)) showBanner();
  });
  if (/#(datenschutz|impressum)/.test(location.hash) && banner && !banner.hidden) hideBanner();
})();
