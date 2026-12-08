(function(){
  // Cookie-Abfrage (nur der Meta-Pixel braucht Zustimmung). Stand 8.12.2026 (Raphael), Doku „flexokapital-cookie-zustimmung“:
  // - Beim ersten Besuch auf jeder Seite als Fenster in der Mitte (wie Oktober, damals ca. 43 % Zustimmung;
  //   Leiste unten zuletzt ca. 12 %). Danach erscheint im Fragebogen die Begrüßung (js/feedback.js wartet darauf).
  // - „Akzeptieren“ bewusst hervorgehoben und zuerst, „Nur notwendige“ bleibt als sichtbarer Button auf der ersten Ebene.
  //   Raphael kennt das rechtliche Risiko (BVwG/DSB zu ORF) und hat sich dafür entschieden.
  // - Vor der Zustimmung geht nichts an Meta; Ereignisse werden gemerkt und nach „Akzeptieren“ nachgeschickt (js/main.js).
  // - Anonyme Zählung in funnel_events (je Besuch einmal): cookie_gezeigt, cookie_ja, cookie_nein.
  var KEY = 'fk_cookie_consent';
  var banner = document.getElementById('cookie-banner');

  function getConsent(){
    try { return localStorage.getItem(KEY); } catch(e){ return null; }
  }
  function setConsent(v){
    try { localStorage.setItem(KEY, v); } catch(e){}
  }
  function undecided(){ var c = getConsent(); return c !== 'accepted' && c !== 'rejected'; }
  function log(key){
    try { if (window.flexoLead && window.flexoLead.logVisitEvent) window.flexoLead.logVisitEvent(key); } catch(e){}
  }
  function onLegalPage(){ return /#(datenschutz|impressum)/.test(location.hash); }

  // Leiste: Der Body bekommt unten Platz in Leistenhöhe, damit nichts darunter verschwindet.
  function syncBarHeight(){
    if (!banner || banner.hidden || banner.classList.contains('is-modal')) return;
    document.body.style.setProperty('--cookie-bar-h', (banner.offsetHeight + 8) + 'px');
  }
  var leaveTimer = null;
  function showBanner(){
    if (!banner) return;
    clearTimeout(leaveTimer);
    var modal = true; // ab 8.12.2026 immer Fenster in der Mitte (Leisten-Code bleibt für einen Rückweg)
    banner.classList.remove('is-leaving', 'on-light');
    banner.classList.toggle('is-modal', modal);
    banner.setAttribute('role', modal ? 'dialog' : 'region');
    if (modal) banner.setAttribute('aria-modal', 'true'); else banner.removeAttribute('aria-modal');
    banner.hidden = false;
    log('cookie_gezeigt');
    if (modal){ document.body.classList.remove('cookie-bar-open'); document.body.style.removeProperty('--cookie-bar-h'); return; }
    document.body.classList.add('cookie-bar-open'); syncBarHeight();
  }
  function finishHide(){ if (banner){ banner.hidden = true; banner.classList.remove('is-leaving', 'is-modal'); } document.body.classList.remove('cookie-bar-open'); document.body.style.removeProperty('--cookie-bar-h'); }
  // Leiste gleitet kurz nach unten weg; Fenster und reduzierte Bewegung: sofort weg (Style in css/light.css)
  function hideBanner(){
    var calm = (banner && banner.classList.contains('is-modal')) || document.body.classList.contains('funnel-active') ||
      (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!banner || banner.hidden || calm){ finishHide(); return; }
    banner.classList.add('is-leaving');
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(finishHide, 300);
  }
  // Unentschieden und nicht auf Datenschutz/Impressum -> Fenster zeigen
  function sync(){
    if (!banner || !undecided() || onLegalPage()) return;
    if (banner.classList.contains('is-leaving')) return;
    if (banner.hidden) showBanner();
  }
  window.addEventListener('resize', syncBarHeight);
  window.addEventListener('hashchange', sync);

  if (getConsent() === 'accepted') {
    if (window.__loadMetaPixel) window.__loadMetaPixel();
  } else {
    sync();
  }

  var acceptBtn = document.getElementById('cookie-accept');
  var rejectBtn = document.getElementById('cookie-reject');
  var settingsLink = document.getElementById('cookie-settings-link');
  var datenschutzLink = document.getElementById('cookie-banner-datenschutz-link');

  if (acceptBtn) acceptBtn.addEventListener('click', function(){
    setConsent('accepted');
    log('cookie_ja');
    hideBanner();
    if (window.__loadMetaPixel) window.__loadMetaPixel();
  });

  if (rejectBtn) rejectBtn.addEventListener('click', function(){
    var wasAccepted = (getConsent() === 'accepted');
    setConsent('rejected');
    log('cookie_nein');
    hideBanner();
    if (wasAccepted) { location.reload(); }
  });

  // „Cookie-Einstellungen“ im Fußbereich: jederzeit wieder öffnen (Widerruf so einfach wie Zustimmung)
  if (settingsLink) settingsLink.addEventListener('click', function(){ showBanner(); });
  if (datenschutzLink) datenschutzLink.addEventListener('click', function(){
    hideBanner();
    var target = document.querySelector('.footer-legal [data-nav="datenschutz"]');
    if (target) target.click();
  });
  if (onLegalPage() && banner && !banner.hidden) hideBanner();
})();
