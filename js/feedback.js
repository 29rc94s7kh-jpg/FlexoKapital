// Visuelles Feedback bei Interaktionen (ab 7.12.2026). Styles: Block „Feedback bei Interaktionen“ am Ende von css/light.css.
// Jeder Abschnitt ist für sich entfernbar. Der Erstgespräch-Fragebogen (#page-erstgespraech) bleibt bewusst unverändert.
//   1. Antippen: :active-Zustände auch auf dem iPhone
//   2. Formulare (Kontakt, Polizzen-Check): grünes Häkchen, sobald E-Mail bzw. Telefonnummer passt (beim Tippen);
//      Fehler erst beim Abschicken, direkt am Feld, und sie verschwinden, sobald das Feld passt;
//      Button-Zustände laden/gesendet/Fehler (window.flexoFeedback.buttonState, genutzt von main.js und polizzen.js)
//   3. Polizzen-Check-Fragebogen: gewählte Antwort ploppt kurz auf
//   4. Auswahl-Leisten (.seg): blaue Markierung gleitet zur neuen Auswahl
//   5. KESt-Rechner: Beträge zählen statt zu springen, großer Betrag pulsiert bei Änderung
//   6. Seitenwechsel: neuer Navigationspunkt leuchtet kurz auf
//   7. Kontakt: E-Mail-Adresse antippen = kopieren, mit kurzer Meldung
//   8. Vergleichstabelle (Warum, am Handy): rechter Rand blendet aus, solange man weiterwischen kann
(function(){
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  function inFunnel(el){ return !!(el && el.closest && el.closest('#page-erstgespraech')); }

  // ---- 1. iOS zeigt :active (Nachgeben beim Antippen) nur, wenn irgendwo ein touchstart-Listener hängt ----
  document.addEventListener('touchstart', function(){}, {passive:true});

  // ---- kurze Meldung unten (z. B. „E-Mail-Adresse kopiert“) ----
  var toastEl = null, toastTimer = null;
  function toast(msg, ms){
    if(!toastEl){
      toastEl = document.createElement('div');
      toastEl.className = 'fb-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.innerHTML = '<span class="fb-toast-ico" aria-hidden="true">' + CHECK + '</span>';
    toastEl.appendChild(document.createTextNode(msg));
    toastEl.classList.remove('on'); void toastEl.offsetWidth; toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toastEl.classList.remove('on'); }, ms || 2200);
  }

  // ---- 2a. Button-Zustände ----
  // state: 'loading' | 'success' | 'error' | null (zurück zum ursprünglichen Text)
  function buttonState(btn, state, label){
    if(!btn) return;
    if(btn._fbHtml === undefined) btn._fbHtml = btn.innerHTML;
    btn.classList.remove('is-loading', 'is-success', 'is-error');
    btn.removeAttribute('aria-busy');
    if(!state){ btn.innerHTML = btn._fbHtml; return; }
    if(state === 'loading'){ btn.innerHTML = btn._fbHtml; btn.classList.add('is-loading'); btn.setAttribute('aria-busy', 'true'); return; }
    btn.innerHTML = (state === 'success' ? '<span class="fb-btn-ico" aria-hidden="true">' + CHECK + '</span>' : '') + '<span>' + (label || '') + '</span>';
    btn.classList.add('is-' + state);
  }
  window.flexoFeedback = { buttonState: buttonState, toast: toast };

  // ---- 2b. Erstgespräch: kurze Bestätigung „Guter erster Schritt“ (ab 7.12.2026) ----
  // Nur beim ersten Ankommen im Fragebogen (pro Browser einmal, gemerkt in localStorage), nur auf Frage 1,
  // erst wenn kein Cookie-Fenster mehr darüber liegt. Kommt unten rein, bleibt ca. 1,8 s, geht wieder.
  (function(){
    var KEY = 'flexo_erstgespraech_begruesst';
    var done = false, timer = null;
    try { done = localStorage.getItem(KEY) === '1'; } catch(e) {}
    if(done) return;
    // Ab 12.12.2026 (Fragebogen v5, Raphael: minimalistisch, wenig Text) nicht mehr gezeigt
    if(document.querySelector('.funnel-v5')) return;
    function cookieOpen(){ var c = document.getElementById('cookie-banner'); return !!(c && !c.hidden && c.classList.contains('is-modal')); }
    function onFirstQuestion(){ var s = document.querySelector('#funnelStage .funnel-step.active'); return !!(s && s.getAttribute('data-step') === '1'); }
    function ready(){ return document.body.classList.contains('funnel-active') && !cookieOpen() && onFirstQuestion(); }
    var mo = new MutationObserver(check);
    function check(){
      if(done) return;
      clearTimeout(timer);
      if(!ready()) return;
      timer = setTimeout(function(){
        if(done || !ready()) return;
        done = true;
        try { localStorage.setItem(KEY, '1'); } catch(e) {}
        mo.disconnect();
        toast('Guter erster Schritt', 1800);
      }, 600);
    }
    mo.observe(document.body, {attributes:true, attributeFilter:['class']});
    var cb = document.getElementById('cookie-banner');
    if(cb) mo.observe(cb, {attributes:true, attributeFilter:['hidden', 'class']});
    var stage = document.getElementById('funnelStage');
    if(stage) mo.observe(stage, {attributes:true, subtree:true, attributeFilter:['class']});
    check();
  })();

  // ---- 2b. Formulare: Fehler direkt am Feld statt Browser-Blase ----
  function fieldOf(input){ return input.closest && input.closest('.field'); }
  function messageFor(input){
    var v = input.validity;
    if(v.customError) return input.validationMessage;
    // Ab 12.12.2026 (Fragebogen v5, Sie-Form): eigene Texte direkt am Feld (data-msg-missing / data-msg-invalid)
    if(v.valueMissing && input.dataset.msgMissing) return input.dataset.msgMissing;
    if(v.typeMismatch && input.dataset.msgInvalid) return input.dataset.msgInvalid;
    if(v.valueMissing){
      if(input.type === 'email') return 'Bitte gib deine E-Mail-Adresse ein.';
      if(input.type === 'tel') return 'Bitte gib deine Telefonnummer ein.';
      if(input.tagName === 'TEXTAREA') return 'Bitte schreib kurz, worum es geht.';
      if(input.id === 'pcFirstName') return 'Bitte gib deinen Vornamen ein.';
      return 'Bitte gib deinen Namen ein.';
    }
    if(v.typeMismatch && input.type === 'email') return 'Bitte gib eine gültige E-Mail-Adresse ein.';
    return 'Bitte überprüfe deine Eingabe.';
  }
  function describe(input, id, on){
    var ids = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(function(x){ return x && x !== id; });
    if(on) ids.push(id);
    if(ids.length) input.setAttribute('aria-describedby', ids.join(' ')); else input.removeAttribute('aria-describedby');
  }
  function showError(input){
    var f = fieldOf(input); if(!f) return;
    f.classList.remove('is-valid'); f.classList.add('is-invalid');
    var m = f.querySelector('.field-error');
    if(!m){ m = document.createElement('p'); m.className = 'field-error'; m.id = (input.id || 'feld') + '-fehler'; f.appendChild(m); }
    m.textContent = messageFor(input);
    describe(input, m.id, true);
    input.setAttribute('aria-invalid', 'true');
    if(!reduced){ f.classList.remove('fb-shake'); void f.offsetWidth; f.classList.add('fb-shake'); }
  }
  function clearError(input){
    var f = fieldOf(input); if(!f) return;
    f.classList.remove('is-invalid', 'fb-shake');
    input.removeAttribute('aria-invalid');
    var m = f.querySelector('.field-error');
    if(m){ describe(input, m.id, false); m.parentNode.removeChild(m); }
  }
  // Positiv sofort, negativ erst beim Abschicken: Häkchen, sobald E-Mail/Telefonnummer passt;
  // ein Fehler (nur nach dem Abschicken) verschwindet, sobald das Feld passt.
  // (validity lesen statt checkValidity(), sonst würde jedes Tippen ein "invalid"-Ereignis auslösen)
  function checkField(input){
    var f = fieldOf(input); if(!f) return;
    var ok = input.validity.valid;
    if(f.classList.contains('is-invalid') && ok) clearError(input);
    f.classList.toggle('is-valid', ok && input.value.trim() !== '' && (input.type === 'email' || input.type === 'tel'));
  }
  // Ab 7.12.2026 auch der Kontaktschritt im Erstgespräch (funnelContactForm), gleich wie der Polizzen-Check
  ['contactMsgForm', 'pcNameForm', 'pcContactForm', 'funnelNameForm', 'funnelContactForm'].forEach(function(id){
    var form = document.getElementById(id);
    if(!form) return;
    form.addEventListener('invalid', function(e){
      e.preventDefault();
      showError(e.target);
      if(!form._fbFocus){
        form._fbFocus = true;
        e.target.focus();
        setTimeout(function(){ form._fbFocus = false; }, 0);
      }
    }, true);
    // E-Mail ohne Endung (z. B. „max@gmail“) lässt der Browser durch; hier gilt sie als unvollständig
    var mail = form.querySelector('input[type="email"]');
    function checkMail(){
      if(!mail) return;
      var v = mail.value.trim();
      mail.setCustomValidity(v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? (mail.dataset.msgInvalid || 'Bitte gib eine gültige E-Mail-Adresse ein.') : '');
    }
    if(mail){ mail.addEventListener('input', checkMail); mail.addEventListener('change', checkMail); }
    form.addEventListener('submit', checkMail, true);
    form.addEventListener('input', function(e){ if(e.target.matches('input, textarea')) checkField(e.target); });
    form.addEventListener('reset', function(){
      setTimeout(function(){
        Array.prototype.forEach.call(form.querySelectorAll('input, textarea'), function(i){ clearError(i); var f = fieldOf(i); if(f) f.classList.remove('is-valid'); });
      }, 0);
    });
  });

  // ---- 3. Polizzen-Check-Fragebogen: gewählte Antwort ploppt kurz auf ----
  var pcStage = document.getElementById('pcStage');
  if(pcStage && !reduced) pcStage.addEventListener('click', function(e){
    var opt = e.target.closest && e.target.closest('.funnel-opt');
    if(!opt) return;
    opt.classList.remove('fb-pop'); void opt.offsetWidth; opt.classList.add('fb-pop');
    setTimeout(function(){ opt.classList.remove('fb-pop'); }, 450);
  });

  // ---- 4. Auswahl-Leisten: Markierung gleitet ----
  var segs = [];
  Array.prototype.forEach.call(document.querySelectorAll('.seg'), function(seg){
    if(inFunnel(seg)) return;
    var ind = document.createElement('span');
    ind.className = 'seg-ind';
    ind.setAttribute('aria-hidden', 'true');
    seg.insertBefore(ind, seg.firstChild);
    seg.classList.add('has-ind');
    function place(animate){
      var on = seg.querySelector('button.on');
      if(!on || !on.offsetWidth){ ind.style.opacity = '0'; return; }
      if(!animate || reduced) ind.style.transition = 'none';
      ind.style.opacity = '1';
      ind.style.width = on.offsetWidth + 'px';
      ind.style.height = on.offsetHeight + 'px';
      ind.style.transform = 'translate(' + on.offsetLeft + 'px,' + on.offsetTop + 'px)';
      if(!animate || reduced){ void ind.offsetWidth; ind.style.transition = ''; }
    }
    new MutationObserver(function(){ place(true); }).observe(seg, {attributes:true, subtree:true, attributeFilter:['class']});
    segs.push(place);
    place(false);
  });
  // ---- 8. Vergleichstabelle: weicher rechter Rand, solange man noch weiterwischen kann ----
  var cmpWrap = document.querySelector('#page-warum .compare-wrap');
  function cmpFade(){
    if(!cmpWrap) return;
    cmpWrap.classList.toggle('fade-right', cmpWrap.scrollWidth - cmpWrap.clientWidth - cmpWrap.scrollLeft > 4);
  }
  if(cmpWrap){
    cmpWrap.addEventListener('scroll', cmpFade, {passive:true});
    if('MutationObserver' in window) new MutationObserver(function(){ setTimeout(cmpFade, 30); }).observe(cmpWrap, {attributes:true, attributeFilter:['class'], childList:true, subtree:true});
  }

  function placeAll(){ segs.forEach(function(p){ p(false); }); cmpFade(); }
  window.addEventListener('resize', placeAll);
  window.addEventListener('load', placeAll);
  // Seiten, die beim Laden versteckt waren, haben noch keine Maße: beim Seitenwechsel neu setzen
  if('MutationObserver' in window){
    var pageMo = new MutationObserver(function(){ setTimeout(placeAll, 30); });
    Array.prototype.forEach.call(document.querySelectorAll('section.page'), function(s){ pageMo.observe(s, {attributes:true, attributeFilter:['hidden']}); });
  }

  // ---- 5. KESt-Rechner: Beträge zählen, großer Betrag pulsiert bei Änderung ----
  if(document.getElementById('kestCalc')){
    var fmt = function(v){ return String(Math.round(v / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' €'; };
    var num = function(t){ var d = String(t).replace(/[^\d]/g, ''); return d ? +d : null; };
    if(!reduced) ['kcRun', 'kcEnd', 'kcLost', 'kcGross', 'kcNet', 'kcPaidIn'].forEach(function(id){
      var el = document.getElementById(id);
      if(!el) return;
      var shown = num(el.textContent), from = 0, to = 0, targetText = '', t0 = 0, raf = null;
      function step(now){
        var k = Math.min(1, (now - t0) / 320), e = 1 - Math.pow(1 - k, 3);
        shown = from + (to - from) * e;
        el._fbLast = k < 1 ? fmt(shown) : targetText;
        el.textContent = el._fbLast;
        raf = k < 1 ? requestAnimationFrame(step) : null;
      }
      new MutationObserver(function(){
        var text = el.textContent;
        if(text === el._fbLast) return;
        var n = num(text);
        if(n === null || shown === null){ shown = n; el._fbLast = text; return; }
        from = shown; to = n; targetText = text; t0 = performance.now();
        el._fbLast = fmt(from); el.textContent = el._fbLast;
        if(raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(step);
      }).observe(el, {childList:true, characterData:true, subtree:true});
    });
    var tax = document.getElementById('kcTax');
    var bump = function(){
      if(!tax || reduced) return;
      tax.classList.remove('fb-bump'); void tax.offsetWidth; tax.classList.add('fb-bump');
    };
    Array.prototype.forEach.call(document.querySelectorAll('#kcMode button, #kcRate button, #kcAge button'), function(b){ b.addEventListener('click', bump); });
    Array.prototype.forEach.call(document.querySelectorAll('#kestCalc input[type=range]'), function(r){ r.addEventListener('change', bump); });
  }

  // ---- 6. Seitenwechsel: neuer Navigationspunkt leuchtet kurz auf ----
  if(!reduced && 'MutationObserver' in window){
    Array.prototype.forEach.call(document.querySelectorAll('nav.links button'), function(b){
      new MutationObserver(function(){
        if(b.getAttribute('aria-current') !== 'page') return;
        b.classList.remove('fb-flash'); void b.offsetWidth; b.classList.add('fb-flash');
        setTimeout(function(){ b.classList.remove('fb-flash'); }, 800);
      }).observe(b, {attributes:true, attributeFilter:['aria-current']});
    });
  }

  // ---- 7. Kontakt: E-Mail-Adresse antippen kopiert sie ----
  Array.prototype.forEach.call(document.querySelectorAll('#page-kontakt .contact-info-list .row'), function(row){
    var h = row.querySelector('h4'), p = row.querySelector('p');
    if(!h || !p || !/e-?mail/i.test(h.textContent)) return;
    var mail = p.textContent.trim();
    row.classList.add('fb-copy');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-label', 'E-Mail-Adresse ' + mail + ' kopieren');
    var ico = document.createElement('span');
    ico.className = 'fb-copy-ico';
    ico.setAttribute('aria-hidden', 'true');
    ico.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>';
    row.appendChild(ico);
    function copy(){
      var done = function(){ toast('E-Mail-Adresse kopiert'); };
      var fallback = function(){ location.href = 'mailto:' + mail; };
      if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(mail).then(done, fallback);
      else fallback();
    }
    row.addEventListener('click', copy);
    row.addEventListener('keydown', function(e){ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); copy(); } });
  });
})();
