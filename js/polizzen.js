// Polizzen-Check (ab 6.12.2026): eigene Seite #polizzen-check mit kurzem Fragebogen.
// Ab 12.12.2026 (Raphael) neu aufgebaut wie der Erstgespräch-Fragebogen v5: minimalistisch, Sie-Form, Kontaktdaten zuerst.
// 1 Anrede + Vor-/Nachname · 2 E-Mail + Telefon (hier wird die Anfrage gespeichert) · 3 Alter · 4 Anliegen · 5 Vertragsart
// · 6 Danke mit Polizzen-Upload. „Seit wann?“ und „Wann läuft er aus?“ sind weggefallen. Vorher: backups/pc_v2_*/polizzen.js
// Nutzt die Helfer aus js/main.js (window.flexoLead): Lead speichern, anonyme Trichter-Ereignisse,
// Push an Raphael, Meta-Ereignisse (nur mit Cookie-Zustimmung), Bestätigungsmail.
// Lead: source "polizzen_check", funnelVersion "pc2", answersPending bis zur letzten Frage. Die Antworten ab Seite 3
// kommen als eigene Dokumente (source "funnel_antworten", parentLead = Lead-ID), Dashboard/Connector hängen sie an.
// Trichter-Ereignisse (funnel_events, Präfix "pc_", Besuche erkennbar am Marker "pc_v2"; bis 12.12. abends hieß er "pc2_version" – der kam nie an, vermutlich weil die Speicher-Regeln nur Ereignisse mit "pc_" am Anfang annehmen): pc_seite, pc_gesehen,
// pc_gestartet (Anrede/Name angefangen), pc_kontakt (Seite 2 erreicht), pc_nummer_start, pc_abgeschickt (gespeichert),
// pc_alter, pc_anliegen, pc_fertig.
// Meta: ViewContent (angefangen), InitiateCheckout (Seite 2), Lead (gespeichert). CompleteRegistration (Kampagne 04) entfällt.
(function(){
  var api = window.flexoLead;
  var page = document.getElementById('page-polizzen-check');
  var stage = document.getElementById('pcStage');
  if(!api || !page || !stage) return;
  var prefersReduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var QUESTIONS = [
    {field:'alter', q:'Wie alt sind Sie?', event:'pc_alter', options:[
      ['u30','unter 30'],
      ['30-39','30–39'],
      ['40-49','40–49'],
      ['50+','ab 50']
    ]},
    {field:'anliegen', q:'Worum geht es Ihnen?', event:'pc_anliegen', options:[
      ['pruefen','Ich möchte wissen, ob meine Polizze gut ist'],
      ['ablauf','Meine Polizze läuft bald aus'],
      ['angebot','Ich habe ein neues Angebot bekommen'],
      ['kuendigen','Ich überlege zu kündigen']
    ]},
    {field:'vertragsart', q:'Was für ein Vertrag ist es?', event:'pc_fertig', last:true, options:[
      ['klassisch','Klassische Lebensversicherung'],
      ['fondsgebunden','Fondsgebundene Lebensversicherung'],
      ['zukunftsvorsorge','Zukunftsvorsorge (staatlich gefördert)'],
      ['unbekannt','Weiß ich nicht genau']
    ]}
  ];
  var NAME = 1, CONTACT = 2, FIRST_Q = 3, DONE = 6;
  var state = {step:1, answers:{}};
  var tracked = {};
  var leadId = null, leadSent = false, leadFailed = false;

  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  QUESTIONS.forEach(function(q, i){
    var el = stage.querySelector('.pc-step[data-step="'+(i + FIRST_Q)+'"]');
    if(!el) return;
    el.innerHTML = '<div class="funnel-q"><h2>'+esc(q.q)+'</h2></div>' +
      '<div class="funnel-options" data-field="'+q.field+'">' + q.options.map(function(o){
        return '<button type="button" class="funnel-opt" data-value="'+esc(o[0])+'" data-label="'+esc(o[1])+'">'+esc(o[1])+'</button>';
      }).join('') + '</div>';
  });

  var fill = document.getElementById('pcFill'), track = document.getElementById('pcTrack'), back = document.getElementById('pcBack');
  function prevStep(n){
    if(n === CONTACT) return NAME;
    if(n > FIRST_Q && n < DONE) return n - 1;
    return null; // nach dem Speichern nicht mehr zurück zu den Kontaktdaten
  }
  function goTo(n){
    stage.querySelectorAll('.pc-step').forEach(function(s){ s.classList.remove('active'); });
    var target = stage.querySelector('.pc-step[data-step="'+n+'"]');
    if(target) target.classList.add('active');
    state.step = n;
    var pct = n >= DONE ? 100 : Math.round(n / DONE * 100);
    if(fill) fill.style.width = pct + '%';
    if(track) track.setAttribute('aria-valuenow', String(pct));
    if(back) back.hidden = prevStep(n) === null;
    if(n === CONTACT && !tracked.kontakt){
      tracked.kontakt = true;
      api.logVisitEvent('pc_kontakt');
      api.trackMeta('InitiateCheckout', {content_category: 'polizzen_check'});
    }
    if(n === DONE){
      var t = document.getElementById('pcThanksTitle'), a = state.answers;
      if(t) t.textContent = (a._anrede && a._nachname) ? 'Vielen Dank, ' + a._anrede + ' ' + a._nachname + '!' : 'Vielen Dank!';
    }
    // nach einem Schritt die Seite oben im Bild halten
    var top = stage.getBoundingClientRect().top;
    if(top < 70 || top > window.innerHeight * 0.6) stage.scrollIntoView({behavior: prefersReduced ? 'auto' : 'smooth', block:'start'});
  }
  function reset(){
    if(uploader) uploader.reset();
    state.answers = {};
    tracked = {};
    leadId = null; leadSent = false; leadFailed = false;
    stage.querySelectorAll('.funnel-opt.selected').forEach(function(b){ b.classList.remove('selected'); });
    setAnrede(null);
    ['pcNameForm', 'pcContactForm'].forEach(function(id){ var f = document.getElementById(id); if(f) f.reset(); });
    state.step = 1;
    stage.querySelectorAll('.pc-step').forEach(function(s){ s.classList.remove('active'); });
    var first = stage.querySelector('.pc-step[data-step="1"]'); if(first) first.classList.add('active');
    if(fill) fill.style.width = Math.round(1 / DONE * 100) + '%';
    if(back) back.hidden = true;
  }

  // ---- Anrede ----
  var anredeField = document.getElementById('pcAnredeField');
  function setAnrede(val){
    if(val) state.answers._anrede = val; else delete state.answers._anrede;
    if(!anredeField) return;
    anredeField.querySelectorAll('[data-anrede]').forEach(function(b){
      var on = b.dataset.anrede === val;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if(val){
      anredeField.classList.remove('is-invalid');
      var err = anredeField.querySelector('.field-error'); if(err) err.parentNode.removeChild(err);
    }
  }
  function started(){
    if(tracked.started) return;
    tracked.started = true;
    api.logVisitEvent('pc_gestartet');
    api.trackMeta('ViewContent', {content_category: 'polizzen_check'});
  }
  if(anredeField){
    anredeField.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('[data-anrede]');
      if(!b) return;
      started(); setAnrede(b.dataset.anrede);
    });
    anredeField.addEventListener('keydown', function(e){
      if(e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var bs = anredeField.querySelectorAll('[data-anrede]'), i = e.key === 'ArrowRight' ? 1 : 0;
      bs[i].focus(); setAnrede(bs[i].dataset.anrede); started();
      e.preventDefault();
    });
  }

  // ---- Polizze hochladen im Danke-Schritt (ab 9.12.2026, js/polizze-upload.js, Server worker/polizze.js) ----
  // Freiwillig. Der Hinweis „Foto an office@…“ erscheint nur, wenn der Upload nicht geht.
  // Der Link für später kommt als {{upload_link}} in die Bestätigungsmail.
  var photoHint = document.getElementById('pcPhotoHint');
  var uploadBox = document.getElementById('pcUpload');
  var uploader = (uploadBox && window.flexoPolizzeUpload) ? window.flexoPolizzeUpload.create(uploadBox, {
    datenschutzHref: '/#datenschutz',
    onState: function(s){ if(photoHint) photoHint.hidden = s !== 'off'; }
  }) : null;
  reset();

  // Seite aufgerufen (Seitenwechsel über main.js setzt/entfernt "hidden")
  function onShow(){
    if(page.hidden) return;
    api.logVisitEvent('pc_seite');
    if(state.step === DONE) reset();
  }
  new MutationObserver(onShow).observe(page, {attributes:true, attributeFilter:['hidden']});
  onShow();

  // Fragebogen tatsächlich gesehen (mind. 40 % im Bild)
  if('IntersectionObserver' in window){
    var seen = new IntersectionObserver(function(entries){
      entries.forEach(function(en){ if(en.isIntersecting && !page.hidden){ api.logVisitEvent('pc_gesehen'); api.logVisitEvent('pc_v2'); seen.disconnect(); } });
    }, {threshold:0.4});
    seen.observe(stage);
  }

  function scrollToForm(){
    var target = document.getElementById('pcFragebogen') || stage;
    target.scrollIntoView({behavior: prefersReduced ? 'auto' : 'smooth', block:'start'});
  }
  var startBtn = document.getElementById('pcStartBtn');
  if(startBtn) startBtn.addEventListener('click', scrollToForm);

  // Direkter Einstieg auf #polizzen-check (z. B. über die Anzeige, ab 8.12.2026): gleich zum Fragebogen
  // scrollen. Nur beim ersten Laden der Seite – wer innerhalb der Website zum Polizzen-Check wechselt
  // (Navigation, Leistungen-Karte), landet wie bisher oben und liest zuerst. Scrollt jemand schon selbst,
  // passiert nichts.
  // Seit 10.12.2026 sofort und ohne Animation (Raphael am Handy: das verzögerte, weiche Scrollen war verwirrend,
  // wer währenddessen tippte, landete irgendwo auf der Seite). Verschiebt sich danach noch etwas (Schrift,
  // Bilder), wird ohne Animation nachjustiert – aber nur, solange die Person noch nichts selbst gemacht hat.
  if(/^#polizzen-check(?:$|[?&])/.test(location.hash)){
    var userMoved = false;
    var markMoved = function(){ userMoved = true; };
    ['wheel', 'touchstart', 'touchmove', 'keydown', 'mousedown'].forEach(function(t){ window.addEventListener(t, markMoved, {once: true, passive: true}); });
    var jumpToForm = function(){
      if(userMoved || page.hidden) return false;
      var target = document.getElementById('pcFragebogen') || stage;
      target.scrollIntoView({behavior: 'instant', block: 'start'});
      return true;
    };
    // sofort, sobald die Seite sichtbar ist (spätestens nach ca. 1 s aufgeben)
    var tries = 0;
    (function first(){
      if(jumpToForm() || ++tries > 60) return;
      requestAnimationFrame(first);
    })();
    var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    fontsReady.then(function(){ requestAnimationFrame(jumpToForm); });
    window.addEventListener('load', function(){ requestAnimationFrame(jumpToForm); }, {once: true});
  }
  // Button in der Leistungen-Karte: nur die Seite wechseln, die Karte nicht zuklappen
  document.querySelectorAll('.pc-card-link').forEach(function(b){
    b.addEventListener('click', function(e){ e.stopPropagation(); });
  });

  // ---- Seite 1: Anrede + Name ----
  var nameForm = document.getElementById('pcNameForm');
  if(nameForm){
    nameForm.addEventListener('input', started);
    nameForm.addEventListener('submit', function(e){
      e.preventDefault();
      var okAnrede = !!state.answers._anrede;
      if(!okAnrede && anredeField && !anredeField.querySelector('.field-error')){
        anredeField.classList.add('is-invalid');
        var m = document.createElement('p'); m.className = 'field-error'; m.textContent = 'Bitte wählen Sie eine Anrede.';
        anredeField.appendChild(m);
      }
      var okFields = nameForm.checkValidity();
      if(!okFields) nameForm.reportValidity();
      if(!okAnrede || !okFields){
        if(!okAnrede && okFields){ var b0 = anredeField && anredeField.querySelector('[data-anrede]'); if(b0) b0.focus(); }
        return;
      }
      started();
      state.answers._vorname = document.getElementById('pcVorname').value.trim().replace(/\s+/g, ' ');
      state.answers._nachname = document.getElementById('pcNachname').value.trim().replace(/\s+/g, ' ');
      goTo(CONTACT);
    });
  }

  // ---- Seite 2: E-Mail + Telefon, Anfrage speichern ----
  // Telefon: jede Schreibweise, aber mindestens 8 Ziffern (wie im Erstgespräch-Fragebogen)
  var phone = document.getElementById('pcPhone');
  function checkPhone(){
    if(!phone) return;
    var digits = phone.value.replace(/\D/g, '').length;
    phone.setCustomValidity(phone.value.trim() && digits < 8 ? 'Bitte geben Sie Ihre vollständige Telefonnummer ein.' : '');
  }
  if(phone) phone.addEventListener('input', function(){
    checkPhone();
    if(phone.value.replace(/\D/g, '').length >= 3) api.logVisitEvent('pc_nummer_start');
  });
  // Nummer einheitlich speichern (jede Schreibweise wird angenommen), z. B. „0660/123 45 67“ -> „+43 660 1234567“.
  // Unbekannte Formate bleiben, wie eingegeben (nur doppelte Leerzeichen raus).
  function cleanPhone(raw){
    var s = String(raw || '').trim(), p = s.replace(/[^\d+]/g, '');
    if(p.indexOf('00') === 0) p = '+' + p.slice(2);
    else if(p.charAt(0) === '0') p = '+43' + p.slice(1);
    else if(p.charAt(0) !== '+' && /^43\d{8,}$/.test(p)) p = '+' + p;
    if(p.charAt(0) !== '+' || p.length < 9) return s.replace(/\s+/g, ' ');
    var d = p.slice(1);
    if(d.indexOf('43') === 0){
      var rest = d.slice(2);
      return /^6\d{2}/.test(rest) ? '+43 ' + rest.slice(0, 3) + ' ' + rest.slice(3) : '+43 ' + rest;
    }
    return '+' + d;
  }
  function publicAnswers(){
    var out = {};
    Object.keys(state.answers).forEach(function(k){ if(k.indexOf('_') !== 0) out[k] = state.answers[k]; });
    return out;
  }
  function notes(){
    return QUESTIONS.map(function(q){ var a = state.answers[q.field]; return a ? (q.q + ' → ' + a.label) : null; }).filter(Boolean).join(' | ');
  }
  function payload(){
    var a = state.answers, full = (a._vorname + ' ' + a._nachname).trim();
    return {
      source: 'polizzen_check',
      funnelVersion: 'pc2',
      anrede: a._anrede,
      name: full,
      vorname: a._vorname,
      nachname: a._nachname,
      email: a._email,
      phone: a._phone,
      message: notes(),
      answers: Object.assign({anrede: {value: a._anrede === 'Frau' ? 'frau' : 'herr', label: a._anrede}}, publicAnswers(), {_name: full, _email: a._email, _phone: a._phone}),
      answersPending: true
    };
  }
  // Bisherigen Stand der Antworten an den Lead hängen (jedes Mal ein neues Dokument mit allen Antworten bis jetzt).
  // Konnte die Anfrage auf Seite 2 nicht gespeichert werden, wird sie am Ende samt Antworten erneut versucht.
  function saveAnswers(final){
    var n = 0;
    (function attempt(){
      if(!leadId){
        if(!leadFailed && ++n <= 20){ setTimeout(attempt, 500); return; }
        if(final && leadFailed){
          leadFailed = false;
          var p = payload(); p.answersPending = false;
          api.saveLead(p).then(function(res){
            if(res.ok){ leadId = res.id; api.logVisitEvent('pc_abgeschickt'); api.notifyNewLead('polizzen'); if(uploader && res.id) uploader.setLead(res.id); }
          });
        }
        return;
      }
      api.saveLead({source: 'funnel_antworten', parentLead: leadId, answers: publicAnswers(), message: notes(), final: !!final});
    })();
  }

  var form = document.getElementById('pcContactForm');
  if(form) form.addEventListener('submit', function(e){
    e.preventDefault();
    checkPhone();
    if(!form.checkValidity()){ form.reportValidity(); return; }
    if(leadSent){ goTo(FIRST_Q); return; }
    leadSent = true;
    var a = state.answers;
    a._email = document.getElementById('pcEmail').value.trim().toLowerCase();
    a._phone = cleanPhone(phone.value);
    // Button lädt kurz und zeigt „Gesendet“; spätestens nach 1,5 s geht es weiter (nie blockieren).
    var fb = window.flexoFeedback, btn = form.querySelector('button[type="submit"]'), done = false;
    function next(){
      if(done) return;
      done = true;
      if(!fb || !btn){ goTo(FIRST_Q); return; }
      fb.buttonState(btn, 'success', 'Gesendet');
      setTimeout(function(){ goTo(FIRST_Q); fb.buttonState(btn, null); btn.disabled = false; }, prefersReduced ? 0 : 500);
    }
    if(fb && btn){ btn.disabled = true; fb.buttonState(btn, 'loading'); }
    // Upload (Danke-Seite) wartet auf die Lead-ID; kommt sie nicht innerhalb von 10 s, Hinweis „Foto an office@…“.
    var uploadTimer = null;
    if(uploader){ uploader.wait(); uploadTimer = setTimeout(function(){ uploader.unavailable(); }, 10000); }
    api.saveLead(payload()).then(function(res){
      clearTimeout(uploadTimer);
      if(res.ok){
        leadId = res.id;
        api.logVisitEvent('pc_abgeschickt');
        api.notifyNewLead('polizzen');
        api.trackMeta('Lead', {content_category: 'polizzen_check'});
        // EmailJS-Vorlage (template_31eunzx, Teil {{#pc}}, ab 12.12.2026 in Sie-Form): anrede_name = „Herr Muster“
        api.sendConfirmationEmail(api.TEMPLATE_FUNNEL, {pc: 'ja', bt: 'Ihre Anfrage zum Polizzen-Check',
          anrede_name: a._anrede + ' ' + a._nachname, name: (a._vorname + ' ' + a._nachname).trim(),
          email: a._email, phone: a._phone, note: '',
          upload_link: res.id ? location.origin + '/polizze-hochladen?id=' + res.id : ''});
      } else {
        leadFailed = true;
      }
      if(uploader){ if(res.ok && res.id) uploader.setLead(res.id); else uploader.unavailable(); }
      next();
    }, function(){ clearTimeout(uploadTimer); leadFailed = true; if(uploader) uploader.unavailable(); next(); });
    setTimeout(next, 1500);
  });

  // ---- Seiten 3–5: Fragen ----
  stage.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('.funnel-opt');
    if(!btn || !stage.contains(btn)) return;
    var group = btn.closest('.funnel-options');
    group.querySelectorAll('.funnel-opt').forEach(function(b){ b.classList.remove('selected'); });
    btn.classList.add('selected');
    state.answers[group.dataset.field] = {value: btn.dataset.value, label: btn.dataset.label};
    var q = QUESTIONS.filter(function(x){ return x.field === group.dataset.field; })[0];
    if(q && q.event) api.logVisitEvent(q.event);
    saveAnswers(!!(q && q.last));
    var nextStep = state.step + 1;
    if(prefersReduced) goTo(nextStep); else setTimeout(function(){ goTo(nextStep); }, 320);
  });
  if(back) back.addEventListener('click', function(){ var p = prevStep(state.step); if(p) goTo(p); });

  // Lokale Vorschau des Danke-Schritts ohne echte Anfrage: http://localhost:…/#polizzen-check?vorschau=danke
  if(/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /vorschau=danke/.test(location.hash)){
    setTimeout(function(){ goTo(DONE); if(uploader) uploader.setLead('vorschau'); }, 300);
  }
})();
