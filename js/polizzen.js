// Polizzen-Check (ab 6.12.2026): eigene Seite #polizzen-check mit kurzem Fragebogen.
// Nutzt die Helfer aus js/main.js (window.flexoLead): Lead speichern, anonyme Trichter-Ereignisse,
// Push an Raphael, Meta-Ereignis "Lead" (nur mit Cookie-Zustimmung), Bestätigungsmail.
// Leads: source "polizzen_check", Antworten unter answers.anliegen/vertragsart/seit/ablauf.
// Trichter-Ereignisse (funnel_events, Präfix "pc_"): pc_seite, pc_gesehen, pc_gestartet,
// pc_vertragsart, pc_seit, pc_kontakt, pc_nummer_start, pc_abgeschickt.
// Meta-Ereignisse: "Lead" bei jeder Anfrage; ab 8.12.2026 zusätzlich "CompleteRegistration", sobald der Kontaktschritt
// erreicht ist (einmal pro Besuch), damit die Polizzen-Check-Anzeigengruppe in Kampagne 04 dasselbe Ziel-Ereignis hat
// wie die Erstgespräch-Anzeigengruppen. Meta rechnet jeder Anzeigengruppe nur Ereignisse aus ihren eigenen Klicks zu.
// Ohne Cookie-Zustimmung geht nichts an Meta (trackMeta in js/main.js merkt es bis zur Zustimmung). Vorher: backups/pc_meta_signal_*
(function(){
  var api = window.flexoLead;
  var page = document.getElementById('page-polizzen-check');
  var stage = document.getElementById('pcStage');
  if(!api || !page || !stage) return;
  var prefersReduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var QUESTIONS = [
    {field:'anliegen', q:'Worum geht’s dir?', event:'pc_gestartet', options:[
      ['pruefen','Ich will wissen, ob meine Polizze gut ist'],
      ['ablauf','Meine Polizze läuft bald aus'],
      ['angebot','Ich hab ein neues Angebot bekommen'],
      ['kuendigen','Ich überlege zu kündigen']
    ]},
    {field:'vertragsart', q:'Was für ein Vertrag ist es?', event:'pc_vertragsart',
      hint:'Steht meistens ganz oben auf der Polizze. Wenn nicht, kein Problem.', options:[
      ['klassisch','Klassische Lebensversicherung'],
      ['fondsgebunden','Fondsgebundene Lebensversicherung'],
      ['zukunftsvorsorge','Zukunftsvorsorge (staatlich gefördert)'],
      ['unbekannt','Weiß ich nicht genau']
    ]},
    {field:'seit', q:'Seit wann läuft er?', event:'pc_seit', options:[
      ['vor2005','Vor 2005'],
      ['2005-2015','2005 bis 2015'],
      ['nach2015','Nach 2015'],
      ['unbekannt','Weiß ich nicht genau']
    ]},
    {field:'ablauf', q:'Wann läuft er aus?', event:'pc_kontakt', options:[
      ['unter2','In den nächsten 2 Jahren'],
      ['2-5','In 2 bis 5 Jahren'],
      ['spaeter','Später'],
      ['unbekannt','Weiß ich nicht genau']
    ]}
  ];
  var CONTACT = 5, DONE = 6;
  var metaKontaktSent = false; // CompleteRegistration nur einmal pro Besuch
  var state = {step:1, answers:{}};

  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  QUESTIONS.forEach(function(q, i){
    var el = stage.querySelector('.pc-step[data-step="'+(i+1)+'"]');
    if(!el) return;
    el.innerHTML = '<div class="funnel-q"><h2>'+esc(q.q)+'</h2>' + (q.hint ? '<p>'+esc(q.hint)+'</p>' : '') + '</div>' +
      '<div class="funnel-options" data-field="'+q.field+'">' + q.options.map(function(o){
        return '<button type="button" class="funnel-opt" data-value="'+esc(o[0])+'" data-label="'+esc(o[1])+'">'+esc(o[1])+'</button>';
      }).join('') + '</div>';
  });

  var fill = document.getElementById('pcFill'), label = document.getElementById('pcLabel'), back = document.getElementById('pcBack');
  function goTo(n){
    stage.querySelectorAll('.pc-step').forEach(function(s){ s.classList.remove('active'); });
    var target = stage.querySelector('.pc-step[data-step="'+n+'"]');
    if(target) target.classList.add('active');
    state.step = n;
    if(fill) fill.style.width = (n >= DONE ? 100 : Math.round(n / CONTACT * 100)) + '%';
    if(label) label.textContent = n === CONTACT ? 'Letzter Schritt' : (n === CONTACT - 1 ? 'Fast geschafft' : '');
    if(back) back.hidden = (n === 1 || n === DONE);
    // nach einem Schritt die Frage oben im Bild halten
    var top = stage.getBoundingClientRect().top;
    if(top < 70 || top > window.innerHeight * 0.6) stage.scrollIntoView({behavior: prefersReduced ? 'auto' : 'smooth', block:'start'});
  }
  function reset(){
    if(uploader) uploader.reset();
    state.answers = {};
    stage.querySelectorAll('.funnel-opt.selected').forEach(function(b){ b.classList.remove('selected'); });
    var f = document.getElementById('pcContactForm'); if(f) f.reset();
    var nf = document.getElementById('pcNoteField'), nt = document.getElementById('pcNoteToggle');
    if(nf) nf.hidden = true;
    if(nt){ nt.hidden = false; nt.setAttribute('aria-expanded', 'false'); }
    state.step = 1;
    stage.querySelectorAll('.pc-step').forEach(function(s){ s.classList.remove('active'); });
    var first = stage.querySelector('.pc-step[data-step="1"]'); if(first) first.classList.add('active');
    if(fill) fill.style.width = Math.round(1 / CONTACT * 100) + '%';
    if(label) label.textContent = '';
    if(back) back.hidden = true;
  }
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
      entries.forEach(function(en){ if(en.isIntersecting && !page.hidden){ api.logVisitEvent('pc_gesehen'); seen.disconnect(); } });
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

  stage.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('.funnel-opt');
    if(!btn || !stage.contains(btn)) return;
    var group = btn.closest('.funnel-options');
    group.querySelectorAll('.funnel-opt').forEach(function(b){ b.classList.remove('selected'); });
    btn.classList.add('selected');
    state.answers[group.dataset.field] = {value: btn.dataset.value, label: btn.dataset.label};
    var q = QUESTIONS.filter(function(x){ return x.field === group.dataset.field; })[0];
    if(q && q.event) api.logVisitEvent(q.event);
    if(q && q.event === 'pc_kontakt' && !metaKontaktSent){
      metaKontaktSent = true;
      api.trackMeta('CompleteRegistration', {content_category: 'polizzen_check'});
    }
    var next = state.step + 1;
    if(prefersReduced) goTo(next); else setTimeout(function(){ goTo(next); }, 320);
  });
  if(back) back.addEventListener('click', function(){ if(state.step > 1 && state.step < DONE) goTo(state.step - 1); });

  var noteToggle = document.getElementById('pcNoteToggle');
  if(noteToggle) noteToggle.addEventListener('click', function(){
    var nf = document.getElementById('pcNoteField'); if(nf) nf.hidden = false;
    noteToggle.hidden = true; noteToggle.setAttribute('aria-expanded', 'true');
    var ta = document.getElementById('pcNote'); if(ta) ta.focus();
  });

  // Telefon: jede Schreibweise, aber mindestens 8 Ziffern (wie im Erstgespräch-Fragebogen)
  var phone = document.getElementById('pcPhone');
  function checkPhone(){
    if(!phone) return;
    var digits = phone.value.replace(/\D/g, '').length;
    phone.setCustomValidity(phone.value.trim() && digits < 8 ? 'Bitte gib deine vollständige Telefonnummer ein.' : '');
  }
  if(phone) phone.addEventListener('input', function(){
    checkPhone();
    if(phone.value.replace(/\D/g, '').length >= 3) api.logVisitEvent('pc_nummer_start');
  });

  // Ab 7.12.2026: Nummer einheitlich speichern (jede Schreibweise wird angenommen), z. B. „0660/123 45 67“ -> „+43 660 1234567“.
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

  // ---- Polizze hochladen im Danke-Schritt (ab 9.12.2026, js/polizze-upload.js, Server worker/polizze.js) ----
  // Freiwillig und erst nach dem Absenden: kostet keine Anfrage. Der Hinweis „Foto an office@…“ erscheint nur,
  // wenn der Upload nicht geht. Der Link für später kommt als {{upload_link}} in die Bestätigungsmail.
  var photoHint = document.getElementById('pcPhotoHint');
  var uploadBox = document.getElementById('pcUpload');
  var uploader = (uploadBox && window.flexoPolizzeUpload) ? window.flexoPolizzeUpload.create(uploadBox, {
    datenschutzHref: '/#datenschutz',
    onState: function(s){ if(photoHint) photoHint.hidden = s !== 'off'; }
  }) : null;
  // Lokale Vorschau des Danke-Schritts ohne echte Anfrage: http://localhost:…/#polizzen-check?vorschau=danke
  if(/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /vorschau=danke/.test(location.hash)){
    setTimeout(function(){ goTo(DONE); if(uploader) uploader.setLead('vorschau'); }, 300);
  }

  var form = document.getElementById('pcContactForm');
  if(form) form.addEventListener('submit', function(e){
    e.preventDefault();
    checkPhone();
    if(!form.checkValidity()){ form.reportValidity(); return; }
    var first = document.getElementById('pcFirstName').value.trim().replace(/\s+/g, ' ');
    var email = document.getElementById('pcEmail').value.trim().toLowerCase();
    var tel = cleanPhone(phone.value);
    var note = document.getElementById('pcNote').value.trim();
    var payload = {
      source: 'polizzen_check',
      name: first,
      vorname: first,
      email: email,
      phone: tel,
      visitorNote: note,
      answers: JSON.parse(JSON.stringify(state.answers))
    };
    // Visuelles Feedback (js/feedback.js): Button lädt, zeigt kurz „Gesendet“, dann Danke-Schritt.
    // Spätestens nach 1,5 s geht es weiter, auch wenn das Speichern noch läuft oder scheitert (wie bisher nie blockieren).
    var fb = window.flexoFeedback, btn = form.querySelector('button[type="submit"]'), finished = false;
    function finish(){
      if(finished) return;
      finished = true;
      if(!fb || !btn){ goTo(DONE); return; }
      fb.buttonState(btn, 'success', 'Gesendet');
      setTimeout(function(){ goTo(DONE); fb.buttonState(btn, null); btn.disabled = false; }, prefersReduced ? 0 : 650);
    }
    if(fb && btn){ btn.disabled = true; fb.buttonState(btn, 'loading'); }
    // Upload wartet auf die Lead-ID; kommt sie nicht innerhalb von 10 s (offline, blockiert), Hinweis „Foto an office@…“.
    // Kommt sie später doch noch, wird der Upload wieder freigeschaltet.
    var uploadTimer = null;
    if(uploader){ uploader.wait(); uploadTimer = setTimeout(function(){ uploader.unavailable(); }, 10000); }
    api.saveLead(payload).then(function(res){
      clearTimeout(uploadTimer);
      if(res.ok){
        api.logVisitEvent('pc_abgeschickt');
        api.notifyNewLead('polizzen');
        api.trackMeta('Lead', {content_category: 'polizzen_check'});
        api.sendConfirmationEmail(api.TEMPLATE_FUNNEL, {pc: 'ja', bt: 'Deine Anfrage zum Polizzen-Check', name: first, email: email, phone: tel, note: note,
          upload_link: res.id ? location.origin + '/polizze-hochladen?id=' + res.id : ''});
      }
      if(uploader){ if(res.ok && res.id) uploader.setLead(res.id); else uploader.unavailable(); }
      finish();
    }, function(){ clearTimeout(uploadTimer); if(uploader) uploader.unavailable(); finish(); });
    setTimeout(finish, 1500);
  });
})();
