(function(){
  var prefersReduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Firebase (Leads-Speicherung) ----
  // Nach Anlegen des Firebase-Projekts hier die echten Werte eintragen:
  // Projekteinstellungen (Zahnrad oben links) -> "Meine Apps" -> Web-App
  // anlegen -> der angezeigte firebaseConfig-Block kommt hier rein.
  // Diese Werte sind alle oeffentlich unbedenklich -- der eigentliche Schutz
  // laeuft ueber die Firestore-Sicherheitsregeln (firestore.rules), nicht
  // ueber Geheimhaltung dieser Werte.
  var FIREBASE_CONFIG = {
    apiKey: 'AIzaSyAAM0T4LjFNpm8K3pohfJVB5w8LA3zHrWQ',
    authDomain: 'flexokapital.firebaseapp.com',
    projectId: 'flexokapital',
    storageBucket: 'flexokapital.firebasestorage.app',
    messagingSenderId: '663972345841',
    appId: '1:663972345841:web:63bb7e1e00eb9e410eb650'
  };
  var leadsCollection = null;
  if(FIREBASE_CONFIG.apiKey.indexOf('DEIN_') !== 0 && window.firebase){
    firebase.initializeApp(FIREBASE_CONFIG);
    leadsCollection = firebase.firestore().collection('leads');
  }

  // ---- Anonymes Funnel-Tracking (eigene Auswertung im Dashboard) ----
  // Keine Cookies, kein localStorage, keine personenbezogenen Daten: die
  // Besuchs-ID existiert nur im Speicher dieses Seitenaufrufs. Gespeichert
  // wird nur, welcher Schritt erreicht wurde und woher der Besuch kam.
  var funnelEventsCollection = leadsCollection ? firebase.firestore().collection('funnel_events') : null;
  var visitId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : (Date.now().toString(36) + Math.random().toString(36).slice(2));
  // Parameter können je nach Link auch hinter dem #-Anker hängen
  // (z. B. #erstgespraech?utm_source=meta), deshalb beide Stellen lesen.
  var hashQuery = location.hash.replace(/^#[^?&]*[?&]?/, '');
  var visitParams = new URLSearchParams(location.search.replace(/^\?/, '') + (hashQuery ? '&' + hashQuery : ''));
  var visitSource = (function(){
    var utm = visitParams.get('utm_source');
    if(utm) return utm.slice(0, 40);
    if(visitParams.get('fbclid')) return 'meta';
    var ref = document.referrer || '';
    if(/instagram\./.test(ref)) return 'instagram';
    if(/facebook\.|fb\.me/.test(ref)) return 'facebook';
    if(/google\./.test(ref)) return 'google';
    return ref && ref.indexOf(location.hostname) === -1 ? 'andere' : 'direkt';
  })();
  // Meta kodiert Leerzeichen im Anzeigennamen teils als "+" (z. B. "B+-+Ad+01.10.2026")
  var visitAd = (visitParams.get('utm_content') || '').replace(/\+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  var visitDevice = (window.matchMedia && matchMedia('(max-width: 760px)').matches) ? 'mobil' : 'desktop';
  // Eigene Besuche nicht mitzählen: Wer sich im Dashboard anmeldet (oder die
  // Seite einmal mit ?notrack=1 öffnet), wird auf diesem Gerät dauerhaft
  // ausgenommen. ?notrack=0 schaltet das Zählen wieder ein. Lokale Tests
  // (nicht auf flexokapital.at) werden nie gezählt.
  var visitNotTracked = (function(){
    if(!/(^|\.)flexokapital\.at$/.test(location.hostname)) return true;
    try{
      if(visitParams.get('notrack') === '1') localStorage.setItem('fk_notrack', '1');
      if(visitParams.get('notrack') === '0') localStorage.removeItem('fk_notrack');
      return localStorage.getItem('fk_notrack') === '1';
    }catch(e){ return false; }
  })();
  var visitLogged = {};
  function logVisitEvent(key){
    if(!funnelEventsCollection || visitNotTracked || visitLogged[key]) return;
    visitLogged[key] = true;
    funnelEventsCollection.add({
      v: visitId, e: key, src: visitSource, ad: visitAd, dev: visitDevice,
      t: firebase.firestore.FieldValue.serverTimestamp()
    }).catch(function(){ /* Tracking darf die Seite nie stören */ });
  }
  logVisitEvent('seite');

  function saveLead(payload){
    if(!leadsCollection){
      console.warn('Firebase ist noch nicht konfiguriert (siehe FIREBASE_CONFIG) -- Lead wurde NICHT gespeichert:', payload);
      return Promise.resolve({ok:false});
    }
    payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
    return leadsCollection.add(payload).then(function(ref){
      return {ok:true, id: ref && ref.id};
    }).catch(function(err){
      console.error('Lead konnte nicht gespeichert werden:', err);
      return {ok:false, error:err};
    });
  }

  // ---- EmailJS (automatische Bestätigungsmail) ----
  var EMAILJS_PUBLIC_KEY = 'KrqqtVAW5EXiJlnEU';
  var EMAILJS_SERVICE_ID = 'service_office';
  var EMAILJS_TEMPLATE_FUNNEL = 'template_31eunzx';   // Erstgespräch-Funnel (mit Telefonnummer)
  var EMAILJS_TEMPLATE_KONTAKT = 'template_dvkkkw9';  // einfaches Kontaktformular (ohne Telefonnummer)
  if(window.emailjs){
    emailjs.init({publicKey: EMAILJS_PUBLIC_KEY});
  }

  // Push-Benachrichtigung an Raphaels Handy (Text wird serverseitig festgelegt)
  function notifyNewLead(src){
    if(!/(^|\.)flexokapital\.at$/.test(location.hostname)) return;
    try{
      fetch('/api/lead-notify', {method: 'POST', keepalive: true, headers: {'Content-Type': 'application/json'}, body: JSON.stringify({src: src})}).catch(function(){});
    }catch(e){}
  }

  function sendConfirmationEmail(templateId, params){
    if(!window.emailjs) return;
    emailjs.send(EMAILJS_SERVICE_ID, templateId, params).catch(function(err){
      console.error('Bestätigungsmail konnte nicht gesendet werden:', err);
    });
  }

  // ---- navigation (hash-based, single file "pages") ----
  var pages = ['start','warum','leistungen','polizzen-check','ueber-mich','kontakt','erstgespraech','impressum','datenschutz'];
  var mobileMenu = document.getElementById('mobileMenu');
  var mobileToggle = document.getElementById('mobileNavToggle');
  function closeMobileMenu(){
    mobileMenu.classList.remove('open');
    mobileToggle.setAttribute('aria-expanded','false');
  }

  // ---- header: sticky scroll state ----
  var headerEl = document.querySelector('header');
  // Ab 8.12.2026 mit Abstand zwischen Ein- (über 12px) und Ausschalten (unter 4px), damit die Leiste beim
  // ganz leichten Scrollen nicht hin- und herspringt.
  var headerScrolled = false;
  function onScroll(){
    var y = window.scrollY;
    if(!headerScrolled && y > 12) headerScrolled = true;
    else if(headerScrolled && y < 4) headerScrolled = false;
    headerEl.classList.toggle('scrolled', headerScrolled);
  }
  window.addEventListener('scroll', onScroll, {passive:true});
  onScroll();

  // ---- desktop nav: sliding active-page indicator ----
  var navLinks = document.querySelector('nav.links');
  var navIndicator = document.createElement('div');
  navIndicator.className = 'nav-indicator';
  navLinks.insertBefore(navIndicator, navLinks.firstChild);
  function updateNavIndicator(skipTransition){
    var active = navLinks.querySelector('button[aria-current="page"]');
    if(!active || navLinks.offsetWidth === 0){ navIndicator.style.opacity = 0; return; }
    if(skipTransition) navIndicator.style.transition = 'none';
    navIndicator.style.opacity = 1;
    navIndicator.style.width = active.offsetWidth + 'px';
    navIndicator.style.transform = 'translateX(' + active.offsetLeft + 'px)';
    if(skipTransition){
      void navIndicator.offsetWidth;
      navIndicator.style.transition = '';
    }
  }
  var navResizeTimer;
  window.addEventListener('resize', function(){
    clearTimeout(navResizeTimer);
    navResizeTimer = setTimeout(function(){ updateNavIndicator(true); }, 120);
  });
  function showPage(id, push){
    if(pages.indexOf(id) === -1) id = 'start';
    var current = document.querySelector('section.page:not([hidden])');
    var next = document.getElementById('page-'+id);
    function activate(){
      pages.forEach(function(p){
        var el = document.getElementById('page-'+p);
        if(el){ el.hidden = (p !== id); el.classList.remove('page-out'); }
      });
      if(next){
        next.classList.remove('page-in');
        void next.offsetWidth; // reflow, so the enter animation replays every switch
        next.classList.add('page-in');
      }
      document.querySelectorAll('nav.links button, .mobile-menu button').forEach(function(b){
        if(b.dataset.nav === id) b.setAttribute('aria-current','page');
        else b.removeAttribute('aria-current');
      });
      document.body.classList.toggle('funnel-active', id === 'erstgespraech');
      // Beim allerersten Aufruf mit #erstgespraech ist der Fragebogen-Code weiter unten noch nicht
      // gelaufen (passiert bei "Bewegung reduzieren", weil dann ohne Verzoegerung umgeschaltet wird).
      // Dann erst nach dem Laden zuruecksetzen, sonst bricht das ganze Skript ab.
      if(id === 'erstgespraech' && typeof resetFunnel === 'function'){
        if(typeof funnelState === 'object' && funnelState) resetFunnel();
        else setTimeout(resetFunnel, 0);
      }
      updateNavIndicator();
      if(push !== false) history.replaceState(null,'','#'+id);
      window.scrollTo({top:0,behavior:'instant' in window ? 'instant' : 'auto'});
      closeMobileMenu();
    }
    if(current && current !== next && !prefersReduced){
      current.classList.add('page-out');
      setTimeout(activate, 160);
    } else {
      activate();
    }
  }
  document.querySelectorAll('[data-nav]').forEach(function(el){
    el.addEventListener('click', function(){ showPage(this.dataset.nav); });
  });
  mobileToggle.addEventListener('click', function(){
    var open = mobileMenu.classList.toggle('open');
    mobileToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  // Seiten-ID aus dem Anker lesen, angehängte Parameter ignorieren
  function pageFromHash(){
    return (location.hash || '').replace('#', '').split(/[?&]/)[0] || 'start';
  }
  window.addEventListener('hashchange', function(){
    showPage(pageFromHash());
  });
  showPage(pageFromHash(), false);
  updateNavIndicator(true);

  // ---- scroll-reveal for cards/rows/tiles, staggered by position among siblings ----
  var revealEls = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if(prefersReduced || !('IntersectionObserver' in window)){
    revealEls.forEach(function(el){ el.classList.add('in'); });
  } else {
    revealEls.forEach(function(el){
      var siblings = Array.prototype.filter.call(el.parentElement.children, function(c){
        return c.classList.contains('reveal');
      });
      el.style.transitionDelay = Math.min(siblings.indexOf(el) * 70, 420) + 'ms';
    });
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        if(entry.isIntersecting){
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, {threshold:0.15, rootMargin:'0px 0px -60px 0px'});
    revealEls.forEach(function(el){ io.observe(el); });
  }

  // ---- Erstgespräch funnel ----
  // Fragebogen v5 (ab 12.12.2026, Raphael): minimalistisch, Sie-Form, Kontaktdaten zuerst.
  // 1 Anrede + Vor-/Nachname · 2 E-Mail + Telefon (hier wird die Anfrage gespeichert, Meta „Lead“)
  // 3 Alter · 4 Vorhaben (Art + Größenordnung in einer Frage) · 5 Erfahrung · 6 Danke.
  // Die Antworten ab Schritt 3 kommen als eigenes Dokument (source "funnel_antworten", parentLead = Lead-ID),
  // weil die Website bestehende Leads nicht ändern darf; Dashboard und Connector hängen sie an den Lead.
  // Nach jeder Antwort wird der bisherige Stand gespeichert, damit auch halbe Antworten ankommen.
  // Vorher (v4, Fragen zuerst, Kontaktschritt am Ende): backups/fragebogen_v5_*/main.js
  var funnelQuestions = [
    {field:'alter', q:'Wie alt sind Sie?', options:[
      ['u30','unter 30'],
      ['30-39','30–39'],
      ['40-49','40–49'],
      ['50+','ab 50']
    ]},
    {field:'vorhaben', q:'Was haben Sie ungefähr vor?', options:[
      ['monatlich_bis200','Monatlich bis 200 € sparen'],
      ['monatlich_200plus','Monatlich mehr als 200 € sparen'],
      ['einmalig','Einmal einen Betrag anlegen'],
      ['unsicher','Weiß ich noch nicht']
    ]},
    // Mehrfachauswahl; "Noch nichts davon" schließt die anderen Antworten aus (siehe Klick-Handler)
    {field:'erfahrung_mit', q:'Womit haben Sie schon Erfahrung?', multi:true, options:[
      ['depot','Depot mit Fonds, ETFs oder Aktien'],
      ['sparplan','ETF-Sparplan'],
      ['anderes','Anderes (z. B. Anleihen, Gold, Bausparer)'],
      ['keine','Noch nichts davon']
    ]}
  ];
  var FUNNEL_FIRST_QUESTION_STEP = 3; // Frage i steht in Schritt i + 3
  var funnelState = {step:1, answers:{}};
  var funnelTotal = 6;              // Danke
  var FUNNEL_NAME_STEP = 1;
  var FUNNEL_CONTACT_STEP = 2;
  // Anonyme Trichter-Ereignisse (Präfix "f5_", Besuche erkennbar am Marker "f5_version").
  // gestartet = erste Eingabe auf Seite 1, f5_kontakt = Seite 2 erreicht, abgeschickt = Anfrage gespeichert,
  // f5_alter / f5_vorhaben = Frage beantwortet, f5_fertig = alle Fragen beantwortet.
  var FUNNEL_ANSWER_EVENTS = {alter:'f5_alter', vorhaben:'f5_vorhaben', erfahrung_mit:'f5_fertig'};
  // Meta-Pixel: nur Standard-Ereignisse (eigene "trackCustom"-Events verwirft Meta bei der Finanzkategorie).
  // Wird nur an Meta gesendet, wenn der Besucher Cookies akzeptiert hat (fbq existiert).
  // Es geht nie eine Antwort an Meta, nur das Ereignis. Das Wert-Ereignis „Purchase“ (10.–12.12.2026) ist mit v5
  // entfallen, weil die Anlagedauer-Frage weggefallen ist; Meta bekommt bei der Anfrage nur „Lead“.
  var FUNNEL_META_EVENTS = {
    FragebogenGestartet: 'ViewContent',
    FragebogenKontaktschritt: 'InitiateCheckout'
  };
  var funnelTracked = {};
  // Meta-Standard-Ereignis senden oder bis zur Zustimmung merken. Ohne Zustimmung geht nie etwas an Meta.
  var metaPending = [];
  function trackMeta(std, params){
    if(typeof fbq === 'function'){ if(params) fbq('track', std, params); else fbq('track', std); }
    else metaPending.push([std, params]);
  }
  // Nach "Akzeptieren" (cookie-consent.js lädt den Pixel im Klick-Handler des Buttons) Gemerktes nachschicken
  document.addEventListener('click', function(e){
    if(!e.target.closest || !e.target.closest('#cookie-accept') || typeof fbq !== 'function') return;
    var q = metaPending; metaPending = [];
    q.forEach(function(ev){ trackMeta(ev[0], ev[1]); });
  });
  function trackFunnelOnce(name){
    if(funnelTracked[name]) return;
    funnelTracked[name] = true;
    var std = FUNNEL_META_EVENTS[name];
    if(std) trackMeta(std);
  }

  // Zurück: von Seite 2 auf Seite 1; nach dem Speichern der Anfrage nicht mehr zu den Kontaktdaten zurück
  function funnelPrevStep(n){
    if(n === FUNNEL_CONTACT_STEP) return FUNNEL_NAME_STEP;
    if(n > FUNNEL_FIRST_QUESTION_STEP && n < funnelTotal) return n - 1;
    return null;
  }
  function updateMultiAnswer(group){
    var sel = Array.prototype.slice.call(group.querySelectorAll('.funnel-opt.selected'));
    if(sel.length){
      funnelState.answers[group.dataset.field] = {
        value: sel.map(function(b){ return b.dataset.value; }).join(','),
        label: sel.map(function(b){ return b.dataset.label; }).join(', ')
      };
    } else {
      delete funnelState.answers[group.dataset.field];
    }
    var stepEl = group.closest('.funnel-step');
    var nextBtn = stepEl && stepEl.querySelector('.funnel-multi-next');
    if(nextBtn) nextBtn.disabled = sel.length === 0;
  }
  function funnelOptButton(opt){
    return '<button type="button" class="funnel-opt" data-value="'+opt[0]+'" data-label="'+opt[1]+'">'+opt[1]+'</button>';
  }
  function renderFunnelQuestions(){
    funnelQuestions.forEach(function(q, i){
      var stepEl = document.querySelector('.funnel-step[data-step="'+(i + FUNNEL_FIRST_QUESTION_STEP)+'"]');
      if(!stepEl) return;
      var isMulti = !!q.multi;
      stepEl.innerHTML =
        '<div class="funnel-q"><h2>'+q.q+'</h2>' + (isMulti ? '<p>Mehrere Antworten möglich.</p>' : '') + '</div>' +
        '<div class="funnel-options'+(isMulti ? ' is-multi' : '')+'" data-field="'+q.field+'"'+(isMulti ? ' data-multi="1"' : '')+'>' +
          q.options.map(funnelOptButton).join('') + '</div>' +
        (isMulti ? '<button type="button" class="cta-btn funnel-multi-next" disabled>Abschließen</button>' : '');
    });
  }
  renderFunnelQuestions();

  // ---- comparison table (Startseite): flexo.kapital vs. andere Wege ----
  var compareCols = [
    {label:'flexo.kapital', badge:'Direkt und unabhängig', highlight:true},
    {label:'Bank'},
    {label:'Klassische Lebens&shy;versicherung'},
    {label:'Onlinedepot'}
  ];
  var compareRows = [
    {feature:'Flexibilität', vals:['yes','yes','mid','yes']},
    {feature:'KESt-befreit', vals:['yes','no','yes','no']},
    {feature:'Persönliche Beratung', vals:['yes','mid','mid','no']},
    {feature:'Laufende Begleitung', vals:['yes','mid','no','no']},
    {feature:'Geringe laufende Kosten', vals:['yes','mid','no','yes']}
  ];
  var cmpIcons = {
    yes:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>',
    mid:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12h14"/></svg>',
    no:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M18 6 6 18M6 6l12 12"/></svg>'
  };
  var cmpTitle = {yes:'trifft zu', mid:'teilweise', no:'trifft nicht zu'};
  function renderCompareTable(){
    var head = document.getElementById('compareHead');
    var body = document.getElementById('compareBody');
    if(!head || !body) return;
    var gridCols = 'grid-template-columns:minmax(0,1.6fr) repeat('+compareCols.length+',minmax(0,1fr))';
    head.setAttribute('style', gridCols);
    head.innerHTML = '<div class="cmp-head-cell cmp-label-head"></div>' + compareCols.map(function(c){
      var badge = c.badge ? '<span class="compare-badge'+(c.highlight ? ' is-accent' : '')+'">'+c.badge+'</span>' : '';
      return '<div class="cmp-head-cell'+(c.highlight ? ' is-highlight' : '')+'"><span class="compare-col-title">'+c.label+'</span>'+badge+'</div>';
    }).join('');
    body.setAttribute('style', gridCols);
    var n = compareRows.length;
    body.innerHTML = compareRows.map(function(row, ri){
      var edge = (ri === 0 ? ' is-first' : '') + (ri === n - 1 ? ' is-last' : '');
      var label = '<div class="cmp-row-label'+edge+'">'+row.feature+'</div>';
      var cells = row.vals.map(function(v, ci){
        var isHi = compareCols[ci] && compareCols[ci].highlight;
        var cls = 'cmp-cell'+(isHi ? ' is-highlight' : '')+edge;
        return '<div class="'+cls+'"><span class="cmp-icon cmp-'+v+'" title="'+cmpTitle[v]+'">'+cmpIcons[v]+'</span></div>';
      }).join('');
      return label + cells;
    }).join('');
  }
  renderCompareTable();

  function updateFunnelProgress(){
    var fill = document.getElementById('funnelFill');
    var track = document.getElementById('funnelTrack');
    if(!fill) return;
    // Schon auf Seite 1 ein Stück gefüllt, voll erst auf der Danke-Seite
    var pct = funnelState.step >= funnelTotal ? 100 : Math.round(funnelState.step / funnelTotal * 100);
    fill.style.width = pct + '%';
    if(track) track.setAttribute('aria-valuenow', String(pct));
  }

  function funnelGoTo(n){
    document.querySelectorAll('.funnel-step').forEach(function(s){ s.classList.remove('active'); });
    var target = document.querySelector('.funnel-step[data-step="'+n+'"]');
    if(target) target.classList.add('active');
    funnelState.step = n;
    if(n === FUNNEL_CONTACT_STEP){
      trackFunnelOnce('FragebogenKontaktschritt');
      logVisitEvent('f5_kontakt');
    }
    if(n === funnelTotal){
      var a = funnelState.answers, title = document.getElementById('funnelThanksTitle');
      if(title) title.textContent = (a._anrede && a._nachname) ? 'Vielen Dank, ' + a._anrede + ' ' + a._nachname + '!' : 'Vielen Dank!';
    }
    var back = document.getElementById('funnelBack');
    if(back) back.hidden = (funnelPrevStep(n) === null);
    // Nach einem langen Schritt wieder nach oben, damit die nächste Seite ganz sichtbar ist
    var stageEl = document.getElementById('funnelStage');
    if(stageEl){
      var topY = stageEl.getBoundingClientRect().top;
      if(topY < 70) window.scrollTo({top: 0, behavior: prefersReduced ? 'auto' : 'smooth'});
    }
    updateFunnelProgress();
  }

  function resetFunnel(){
    // Wer schon abgeschickt hat und zurück auf #erstgespraech kommt, landet wieder auf der Danke-Seite
    if(funnelLeadSent){ funnelGoTo(funnelState.step >= FUNNEL_FIRST_QUESTION_STEP ? funnelState.step : funnelTotal); return; }
    funnelState.step = 1;
    funnelState.answers = {};
    document.querySelectorAll('#funnelStage .funnel-opt.selected').forEach(function(b){ b.classList.remove('selected'); });
    document.querySelectorAll('.funnel-multi-next').forEach(function(b){ b.disabled = true; });
    setFunnelAnrede(null);
    ['funnelNameForm', 'funnelContactForm'].forEach(function(id){ var f = document.getElementById(id); if(f) f.reset(); });
    funnelGoTo(FUNNEL_NAME_STEP);
  }

  function buildFunnelNotes(){
    return funnelQuestions.map(function(q){
      var a = funnelState.answers[q.field];
      return a ? (q.q + ' → ' + a.label) : null;
    }).filter(Boolean).join(' | ');
  }
  function funnelPublicAnswers(){
    var out = {};
    Object.keys(funnelState.answers).forEach(function(k){ if(k.indexOf('_') !== 0) out[k] = funnelState.answers[k]; });
    return out;
  }

  // ---- Speichern ----
  var funnelLeadId = null, funnelLeadSent = false, funnelLeadFailed = false;
  // Bisherigen Stand der Antworten an den Lead hängen (jedes Mal ein neues Dokument mit allen Antworten bis jetzt;
  // Dashboard/Connector nehmen pro Feld die neueste Antwort). Wenn die Anfrage beim Absenden nicht gespeichert
  // werden konnte, wird am Ende die ganze Anfrage samt Antworten noch einmal versucht.
  function saveFunnelAnswers(final){
    var tries = 0;
    (function attempt(){
      if(!funnelLeadId){
        if(!funnelLeadFailed && ++tries <= 20){ setTimeout(attempt, 500); return; }
        if(final && funnelLeadFailed){
          funnelLeadFailed = false;
          var p = funnelLeadPayload();
          p.answersPending = false;
          saveLead(p).then(function(res){ if(res.ok){ funnelLeadId = res.id; logVisitEvent('abgeschickt'); notifyNewLead('funnel'); } });
        }
        return;
      }
      saveLead({ source: 'funnel_antworten', parentLead: funnelLeadId, answers: funnelPublicAnswers(), message: buildFunnelNotes(), final: !!final });
    })();
  }
  function funnelLeadPayload(){
    var a = funnelState.answers;
    return {
      source: 'erstgespraech_funnel',
      funnelVersion: 'v5',
      anrede: a._anrede,
      name: (a._vorname + ' ' + a._nachname).trim(),
      vorname: a._vorname,
      nachname: a._nachname,
      email: a._email,
      phone: a._phone,
      message: buildFunnelNotes(),
      answers: Object.assign({anrede: {value: a._anrede === 'Frau' ? 'frau' : 'herr', label: a._anrede}}, funnelPublicAnswers(), {
        _name: (a._vorname + ' ' + a._nachname).trim(), _email: a._email, _phone: a._phone
      }),
      answersPending: true
    };
  }

  var funnelStage = document.getElementById('funnelStage');
  // Fragebogen tatsächlich gesehen (mind. 40 % im Bild)
  if(funnelStage && 'IntersectionObserver' in window){
    var funnelSeenObserver = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(en.isIntersecting){ logVisitEvent('fragebogen_gesehen'); logVisitEvent('f5_version'); funnelSeenObserver.disconnect(); }
      });
    }, {threshold: 0.4});
    funnelSeenObserver.observe(funnelStage);
  }
  function funnelStarted(){
    if(funnelTracked._started) return;
    funnelTracked._started = true;
    trackFunnelOnce('FragebogenGestartet');
    logVisitEvent('gestartet');
  }

  // ---- Seite 1: Anrede + Name ----
  var funnelNameForm = document.getElementById('funnelNameForm');
  var funnelAnredeField = document.getElementById('funnelAnredeField');
  function setFunnelAnrede(val){
    funnelState.answers._anrede = val || undefined;
    if(!val) delete funnelState.answers._anrede;
    if(!funnelAnredeField) return;
    funnelAnredeField.querySelectorAll('[data-anrede]').forEach(function(b){
      var on = b.dataset.anrede === val;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if(val){
      funnelAnredeField.classList.remove('is-invalid');
      var err = funnelAnredeField.querySelector('.field-error');
      if(err) err.parentNode.removeChild(err);
    }
  }
  if(funnelAnredeField){
    funnelAnredeField.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('[data-anrede]');
      if(!b) return;
      funnelStarted();
      setFunnelAnrede(b.dataset.anrede);
    });
    // Pfeiltasten wie bei Radio-Buttons
    funnelAnredeField.addEventListener('keydown', function(e){
      if(e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var bs = funnelAnredeField.querySelectorAll('[data-anrede]');
      var i = e.key === 'ArrowRight' ? 1 : 0;
      bs[i].focus(); setFunnelAnrede(bs[i].dataset.anrede); funnelStarted();
      e.preventDefault();
    });
  }
  if(funnelNameForm){
    funnelNameForm.addEventListener('input', funnelStarted);
    funnelNameForm.addEventListener('submit', function(e){
      e.preventDefault();
      var okAnrede = !!funnelState.answers._anrede;
      if(!okAnrede && funnelAnredeField && !funnelAnredeField.querySelector('.field-error')){
        funnelAnredeField.classList.add('is-invalid');
        var m = document.createElement('p'); m.className = 'field-error'; m.textContent = 'Bitte wählen Sie eine Anrede.';
        funnelAnredeField.appendChild(m);
      }
      var okFields = funnelNameForm.checkValidity();
      if(!okFields) funnelNameForm.reportValidity();
      if(!okAnrede || !okFields){
        if(!okAnrede && okFields){ var first = funnelAnredeField && funnelAnredeField.querySelector('[data-anrede]'); if(first) first.focus(); }
        return;
      }
      funnelStarted();
      funnelState.answers._vorname = document.getElementById('funnelVorname').value.trim().replace(/\s+/g, ' ');
      funnelState.answers._nachname = document.getElementById('funnelNachname').value.trim().replace(/\s+/g, ' ');
      funnelGoTo(FUNNEL_CONTACT_STEP);
    });
  }

  // ---- Seite 2: E-Mail + Telefon, Anfrage speichern ----
  var funnelContactForm = document.getElementById('funnelContactForm');
  // Telefon: jede Schreibweise erlaubt, aber mindestens 8 Ziffern (gegen Tippfehler/Fantasienummern)
  var funnelPhoneInput = document.getElementById('funnelPhone');
  function checkFunnelPhone(){
    if(!funnelPhoneInput) return;
    var digits = funnelPhoneInput.value.replace(/\D/g, '').length;
    funnelPhoneInput.setCustomValidity(funnelPhoneInput.value.trim() && digits < 8 ? 'Bitte geben Sie Ihre vollständige Telefonnummer ein.' : '');
  }
  if(funnelPhoneInput) funnelPhoneInput.addEventListener('input', checkFunnelPhone);
  // Wie im Polizzen-Check (js/polizzen.js, cleanPhone): Nummer einheitlich speichern,
  // z. B. „0660/123 45 67“ -> „+43 660 1234567“. Unbekannte Formate bleiben, wie eingegeben (nur doppelte Leerzeichen raus).
  function cleanFunnelPhone(raw){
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
  // "Nummer angefangen": ab 3 Ziffern (auch bei Autofill), je Besuch nur einmal
  if(funnelPhoneInput) funnelPhoneInput.addEventListener('input', function(){
    if(funnelPhoneInput.value.replace(/\D/g, '').length >= 3) logVisitEvent('f5_nummer_start');
  });
  if(funnelContactForm){
    funnelContactForm.addEventListener('submit', function(e){
      e.preventDefault();
      checkFunnelPhone();
      if(!funnelContactForm.checkValidity()){ funnelContactForm.reportValidity(); return; }
      if(funnelLeadSent){ funnelGoTo(FUNNEL_FIRST_QUESTION_STEP); return; }
      funnelLeadSent = true;
      var a = funnelState.answers;
      a._email = document.getElementById('funnelEmail').value.trim().toLowerCase();
      a._phone = cleanFunnelPhone(document.getElementById('funnelPhone').value);
      // Button lädt kurz und zeigt „Gesendet“; spätestens nach 1,5 s geht es weiter, auch wenn das Speichern
      // noch läuft oder scheitert (nie blockieren, siehe saveFunnelAnswers).
      var fb = window.flexoFeedback, btn = funnelContactForm.querySelector('button[type="submit"]'), done = false;
      function next(){
        if(done) return;
        done = true;
        if(!fb || !btn){ funnelGoTo(FUNNEL_FIRST_QUESTION_STEP); return; }
        fb.buttonState(btn, 'success', 'Gesendet');
        setTimeout(function(){ funnelGoTo(FUNNEL_FIRST_QUESTION_STEP); fb.buttonState(btn, null); btn.disabled = false; }, prefersReduced ? 0 : 500);
      }
      if(fb && btn){ btn.disabled = true; fb.buttonState(btn, 'loading'); }
      saveLead(funnelLeadPayload()).then(function(res){
        if(res.ok){
          funnelLeadId = res.id;
          logVisitEvent('abgeschickt');
          notifyNewLead('funnel');
          trackMeta('Lead', {content_category: 'erstgespraech_funnel'});
          // EmailJS-Vorlage (template_31eunzx, angepasst 12.12.2026): {{gruss}} ersetzt dort „Sehr geehrte(r) {{name}}“,
          // z. B. „Sehr geehrter Herr Muster“; ohne gruss (Polizzen-Check) bleibt die alte Anrede.
          sendConfirmationEmail(EMAILJS_TEMPLATE_FUNNEL, {
            gruss: (a._anrede === 'Frau' ? 'Sehr geehrte Frau ' : 'Sehr geehrter Herr ') + a._nachname,
            name: (a._vorname + ' ' + a._nachname).trim(),
            anrede: a._anrede, vorname: a._vorname, nachname: a._nachname,
            email: a._email, phone: a._phone, note: ''
          });
        } else {
          funnelLeadFailed = true;
        }
        next();
      }, function(){ funnelLeadFailed = true; next(); });
      setTimeout(next, 1500);
    });
  }

  // ---- Seiten 3–5: Fragen ----
  if(funnelStage){
    funnelStage.addEventListener('click', function(e){
      var multiNext = e.target.closest && e.target.closest('.funnel-multi-next');
      if(multiNext){
        if(multiNext.disabled) return;
        logVisitEvent(FUNNEL_ANSWER_EVENTS.erfahrung_mit);
        saveFunnelAnswers(true);
        funnelGoTo(funnelTotal);
        return;
      }
      var btn = e.target.closest && e.target.closest('.funnel-opt');
      if(!btn) return;
      var group = btn.closest('.funnel-options');
      if(group.dataset.multi){
        btn.classList.toggle('selected');
        // "Noch nichts davon" und konkrete Erfahrungen schließen sich gegenseitig aus
        if(btn.classList.contains('selected')){
          var pickedNone = btn.dataset.value === 'keine';
          group.querySelectorAll('.funnel-opt.selected').forEach(function(b){
            if(b === btn) return;
            if(pickedNone || b.dataset.value === 'keine') b.classList.remove('selected');
          });
        }
        updateMultiAnswer(group);
        return;
      }
      group.querySelectorAll('.funnel-opt').forEach(function(b){ b.classList.remove('selected'); });
      btn.classList.add('selected');
      funnelState.answers[group.dataset.field] = {value:btn.dataset.value, label:btn.dataset.label};
      if(FUNNEL_ANSWER_EVENTS[group.dataset.field]) logVisitEvent(FUNNEL_ANSWER_EVENTS[group.dataset.field]);
      saveFunnelAnswers(false);
      var nextStep = funnelState.step + 1;
      if(prefersReduced){ funnelGoTo(nextStep); }
      else { setTimeout(function(){ funnelGoTo(nextStep); }, 320); }
    });
  }
  var funnelBackBtn = document.getElementById('funnelBack');
  if(funnelBackBtn){
    funnelBackBtn.addEventListener('click', function(){
      var prev = funnelPrevStep(funnelState.step);
      if(prev) funnelGoTo(prev);
    });
  }
  var contactMsgForm = document.getElementById('contactMsgForm');
  if(contactMsgForm){
    contactMsgForm.addEventListener('submit', function(e){
      e.preventDefault();
      var statusEl = document.getElementById('contactMsgStatus');
      if(!contactMsgForm.checkValidity()){ contactMsgForm.reportValidity(); return; }
      var submitBtn = contactMsgForm.querySelector('button[type="submit"]');
      var fb = window.flexoFeedback; // visuelles Feedback (js/feedback.js), optional
      submitBtn.disabled = true;
      if(fb) fb.buttonState(submitBtn, 'loading');
      statusEl.style.color = 'var(--text-dim)';
      statusEl.textContent = 'Wird gesendet …';
      var contactMsgName = document.getElementById('f-name').value.trim();
      var contactMsgEmail = document.getElementById('f-mail').value.trim().toLowerCase();
      var contactMsgText = document.getElementById('f-msg').value.trim();
      saveLead({
        source: 'kontaktformular',
        name: contactMsgName,
        email: contactMsgEmail,
        message: contactMsgText
      }).then(function(res){
        submitBtn.disabled = false;
        if(fb){
          fb.buttonState(submitBtn, res.ok ? 'success' : 'error', res.ok ? 'Gesendet' : 'Nicht gesendet');
          setTimeout(function(){ fb.buttonState(submitBtn, null); }, 2600);
        }
        if(res.ok){
          statusEl.style.color = 'var(--success, #4FBF8B)';
          statusEl.textContent = 'Danke! Wir melden uns bald bei dir.';
          contactMsgForm.reset();
          notifyNewLead('kontakt');
          trackMeta('Lead', {content_category: 'kontaktformular'});
          sendConfirmationEmail(EMAILJS_TEMPLATE_KONTAKT, {
            name: contactMsgName,
            email: contactMsgEmail,
            note: contactMsgText
          });
        } else {
          statusEl.style.color = 'var(--warn, #E0654C)';
          statusEl.textContent = 'Senden hat nicht geklappt — schreib uns bitte direkt an office@flexokapital.at';
        }
      });
    });
  }
  document.addEventListener('keydown', function(e){
    if(!document.body.classList.contains('funnel-active')) return;
    var activeStep = document.querySelector('.funnel-step.active');
    if(!activeStep) return;
    var opts = activeStep.querySelectorAll('.funnel-opt');
    if(!opts.length) return;
    var n = parseInt(e.key, 10);
    if(n >= 1 && n <= opts.length) opts[n-1].click();
  });

  // Für den Polizzen-Check (js/polizzen.js, ab 6.12.2026): dieselben Helfer wie der Erstgespräch-Fragebogen
  window.flexoLead = {
    saveLead: saveLead,
    logVisitEvent: logVisitEvent,
    notifyNewLead: notifyNewLead,
    trackMeta: trackMeta,
    sendConfirmationEmail: sendConfirmationEmail,
    TEMPLATE_FUNNEL: EMAILJS_TEMPLATE_FUNNEL
  };
})();
