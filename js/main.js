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
      if(id !== 'erstgespraech') document.body.classList.remove('funnel-contact');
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
  // Fragebogen v3 (ab 25.11.2026): leichte Ja-Frage zuerst, dann von leicht nach schwer.
  // Reihenfolge = Schrittnummer (1–6). "Wie möchtest du investieren?" steht direkt vor dem Betrag,
  // weil der Betrag (5) davon abhängt und dynamisch gebaut wird (siehe renderStep3()).
  // Die Erfahrungsfrage (6) kommt bewusst zuletzt: wer so weit ist, bricht dort kaum noch ab.
  var funnelQuestions = [
    {field:'kest', q:'Willst du deine Fondsgewinne ohne KESt?', options:[
      ['ja','Ja, klar','daumen'],
      ['wie','Erst mal wissen, wie das geht','birne']
    ]},
    {field:'alter', q:'Wie alt bist du?', options:[
      ['u30','unter 30'],
      ['30-39','30–39'],
      ['40-49','40–49'],
      ['50+','ab 50']
    ]},
    {field:'zeithorizont', q:'Wie lange kannst du das Geld liegen lassen?', options:[
      ['kurz','unter 15 Jahre','spross'],
      ['mittel','15–20 Jahre','baum1'],
      ['lang','20–25 Jahre','baum2'],
      ['sehr_lang','mehr als 25 Jahre','baum3']
    ]},
    {field:'art', q:'Wie möchtest du investieren?', options:[
      ['einmalig','Einmalbetrag','muenzen'],
      ['monatlich','Monatlich per Sparplan','kalender'],
      ['beides','Beides — Einmalbetrag & monatlich','ebenen'],
      ['unsicher','Weiß ich noch nicht','frage']
    ]},
    {field:'groessenordnung', q:'In welcher Größenordnung denkst du?', options:[]}, // dynamisch, siehe renderStep3()
    // Mehrfachauswahl; "Noch nichts davon" schließt die anderen Antworten aus (siehe Klick-Handler)
    {field:'erfahrung_mit', q:'Womit hast du schon Erfahrung?', multi:true, options:[
      // Ab 7.12.2026 (Raphael): ETFs/Fonds + Einzelaktien zu „Depot“ zusammengefasst, ETF-Sparplan statt FLV, Krypto raus
      ['depot','Depot mit Fonds, ETFs oder Aktien','torte'],
      ['sparplan','ETF-Sparplan','kurve'],
      ['anderes','Anderes (z. B. Anleihen, Gold, Bausparer)','bank'],
      ['keine','Noch nichts davon','fahne']
    ]}
  ];
  var funnelState = {step:1, answers:{}};
  // Schritte 1–6 = Fragen, 7 = Kontaktdaten, 8 = Danke
  var funnelTotal = 8;
  var FUNNEL_CONTACT_STEP = 7;
  var FUNNEL_ALMOST_STEP = 6; // Hinweis "Fast geschafft"
  var FUNNEL_BETRAG_STEP = 5;
  // Anonyme Trichter-Ereignisse beim Erreichen eines Schritts. Benannt nach der Frage
  // (nicht nach der Nummer), damit sich die Auswertung bei Umbauten nicht vermischt.
  // Präfix "f3_" = Fragebogen-Version ab 25.11.2026 (f2_ = 15.–25.11.).
  // Ereignis beim Erreichen von Schritt n = Frage n-1 beantwortet (Frage 1 loggt "gestartet").
  var FUNNEL_STEP_EVENTS = {3:'f3_alter', 4:'f3_zeithorizont', 5:'f3_art', 6:'f3_betrag', 7:'f3_erfahrung'};

  // Step 6 ("Womit hast du schon Erfahrung?") is skipped for beginners,
  // so their path has one step less.
  // Meta-Pixel: Fragebogen-Fortschritt als Standard-Events melden
  // (eigene "trackCustom"-Events verwirft Meta bei der Finanzkategorie).
  // Wird nur an Meta gesendet, wenn der Besucher Cookies akzeptiert hat (fbq existiert).
  // Seit 1.12.2026 blockiert die Cookie-Leiste die Seite nicht mehr: Wer erst antwortet und später
  // "Akzeptieren" klickt, bekommt die bis dahin passierten Ereignisse nachgeschickt (siehe trackMeta).
  // Seit 5.12.2026 zwei "Zwischending"-Ereignisse fuer die Optimierung auf passende Leute
  // (Anlagedauer 15+ Jahre, siehe renderFunnelResult): Kontaktschritt mit 15+ Jahren und
  // Telefonnummer angefangen (mind. 3 Ziffern) mit 15+ Jahren. Nur Standard-Ereignisse,
  // die eine Lead-Kampagne als Ziel erlaubt. Es geht nie eine Antwort an Meta, nur das Ereignis.
  var FUNNEL_META_EVENTS = {
    FragebogenGestartet: 'ViewContent',
    FragebogenKontaktschritt: 'InitiateCheckout',
    Kontaktschritt15: 'CompleteRegistration',
    Nummer15: 'Contact'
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
  var FUNNEL_EXPERIENCE_STEP = 0; // Erfahrungsfragen gibt es seit v3 nicht mehr

  // Reihenfolge: Fragen 1–6, Kontaktdaten 7, Danke 8.
  // Der A/B-Test "Kontaktdaten zuerst" (29.11.–1.12.2026) ist beendet und entfernt: Seit 1.12.2026
  // zeigt der Kontaktschritt ein Ergebnis aus den Antworten, dafür müssen die Fragen zuerst kommen.
  var FUNNEL_ORDER = [1, 2, 3, 4, 5, 6, 7, 8];
  function funnelSkipsExperienceStep(){
    var e = funnelState.answers.erfahrung;
    return !!e && e.value === 'einsteiger';
  }
  function funnelNextStep(n){
    var i = FUNNEL_ORDER.indexOf(n);
    return FUNNEL_ORDER[Math.min(i + 1, FUNNEL_ORDER.length - 1)];
  }
  // null = kein Zurück (erster Schritt, Danke-Seite)
  function funnelPrevStep(n){
    var i = FUNNEL_ORDER.indexOf(n);
    if(i <= 0 || n === funnelTotal) return null;
    return FUNNEL_ORDER[i - 1];
  }
  // ohne Danke-Bildschirm
  function funnelDisplayQuestions(){ return FUNNEL_ORDER.length - 1; }
  function funnelDisplayStep(n){ return FUNNEL_ORDER.indexOf(n) + 1; }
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

  // Symbole in den Antworten (ab 7.12.2026): nur wo sie etwas zeigen (Art, Dauer, Erfahrung), nicht bei Alter und Betrag.
  // Schlüssel = drittes Feld in den Antworten oben. Vorher: backups/icons_bestaetigung_*
  var FUNNEL_ICON_PATHS = {
    daumen:'<path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3z"/><path d="M7 10l4-7a2.5 2.5 0 0 1 3 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 7.5A2 2 0 0 1 17.8 21H7"/>',
    birne:'<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    spross:'<path d="M12 21v-9"/><path d="M12 12C12 8 9.5 5.5 5 5.5c0 4.2 2.8 6.5 7 6.5z"/><path d="M12 10c0-3.2 2.2-5.5 6.5-5.5 0 3.3-2.3 5.5-6.5 5.5z"/>',
    baum1:'<path d="M8.5 15a4 4 0 0 1-.6-7.95A4.5 4.5 0 0 1 16.4 7a4 4 0 0 1-.9 8z"/><path d="M12 15v6M12 18l-2-1.5"/>',
    baum2:'<path d="M12 2.5 6.5 10h3L6 15.5h12L14.5 10h3z"/><path d="M12 15.5V21"/>',
    baum3:'<path d="M5.5 15a3 3 0 0 1-.4-5.95A3.4 3.4 0 0 1 11.3 9a3 3 0 0 1-.8 6z"/><path d="M8 15v6"/><path d="M16.5 3.5 12.8 9h2.4L12 14h9l-3.2-5h2.4z"/><path d="M16.5 14v7"/>',
    muenzen:'<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
    kalender:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    ebenen:'<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    frage:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2.2-2.3 3.5M12 17h.01"/>',
    torte:'<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.4A9 9 0 0 1 20.6 9H15z"/>',
    kurve:'<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    bank:'<path d="M3 10h18L12 4z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
    fahne:'<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'
  };
  function funnelOptButton(opt){
    var ico = opt[2] && FUNNEL_ICON_PATHS[opt[2]];
    if(!ico) return '<button type="button" class="funnel-opt" data-value="'+opt[0]+'" data-label="'+opt[1]+'">'+opt[1]+'</button>';
    return '<button type="button" class="funnel-opt has-ico" data-value="'+opt[0]+'" data-label="'+opt[1]+'">' +
      '<span class="funnel-opt-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+ico+'</svg></span>' +
      '<span class="funnel-opt-text">'+opt[1]+'</span></button>';
  }

  function renderFunnelQuestions(){
    funnelQuestions.forEach(function(q, i){
      if(q.field === 'groessenordnung') return; // dynamisch, siehe renderStep3()
      var stepEl = document.querySelector('.funnel-step[data-step="'+(i+1)+'"]');
      if(!stepEl) return;
      var optsHtml = q.options.map(funnelOptButton).join('');
      var isMulti = !!q.multi;
      stepEl.innerHTML =
        '<div class="funnel-q"><h2>'+q.q+'</h2>' +
          (isMulti ? '<p>Mehrfachauswahl möglich.</p>' : '') + '</div>' +
        '<div class="funnel-options'+(isMulti ? ' is-multi' : '')+'" data-field="'+q.field+'"'+(isMulti ? ' data-multi="1"' : '')+'>'+optsHtml+'</div>' +
        (isMulti ? '<button type="button" class="cta-btn funnel-multi-next" disabled>Weiter</button>' : '');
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

  // Step 3 depends on the answer to step 2 ("Wie möchtest du investieren?"):
  // lump sum, monthly savings rate, or both — each gets realistic, matching ranges.
  var funnelLumpOptions = [
    ['bis5k','bis 5.000 €'],
    ['5-20k','5.000–20.000 €'],
    ['20-50k','20.000–50.000 €'],
    ['50k+','mehr als 50.000 €']
  ];
  var funnelRateOptions = [
    ['bis150','bis 150 €'],
    ['150-400','150–400 €'],
    ['400-800','400–800 €'],
    ['800-1500','800–1.500 €'],
    ['1500+','mehr als 1.500 €']
  ];
  function funnelOptsHtml(field, opts){
    return '<div class="funnel-options" data-field="'+field+'">' +
      opts.map(function(opt){
        return '<button type="button" class="funnel-opt" data-value="'+opt[0]+'" data-label="'+opt[1]+'">'+opt[1]+'</button>';
      }).join('') +
      '</div>';
  }
  function renderStep3(){
    var stepEl = document.querySelector('.funnel-step[data-step="'+FUNNEL_BETRAG_STEP+'"]');
    if(!stepEl) return;
    var artVal = funnelState.answers.art ? funnelState.answers.art.value : 'einmalig';
    var eyebrow = '';
    var html;
    if(artVal === 'monatlich'){
      html = '<div class="funnel-q">'+eyebrow+'<h2>Wie viel möchtest du monatlich investieren?</h2></div>' +
        funnelOptsHtml('sparrate', funnelRateOptions);
    } else if(artVal === 'beides'){
      html = '<div class="funnel-q">'+eyebrow+'<h2>Wie viel möchtest du investieren?</h2><p>Einmalig und monatlich — wähl bei beidem eine Größenordnung.</p></div>' +
        '<div class="funnel-opt-group-label">Einmalbetrag</div>' + funnelOptsHtml('einmalbetrag', funnelLumpOptions) +
        '<div class="funnel-opt-group-label">Monatliche Sparrate</div>' + funnelOptsHtml('sparrate', funnelRateOptions);
    } else {
      html = '<div class="funnel-q">'+eyebrow+'<h2>In welcher Größenordnung denkst du?</h2></div>' +
        funnelOptsHtml('groessenordnung', funnelLumpOptions);
    }
    stepEl.innerHTML = html;
  }

  function updateFunnelProgress(){
    var fill = document.getElementById('funnelFill');
    var label = document.getElementById('funnelLabel');
    if(!fill || !label) return;
    // Balken ohne Zahlen: schon beim ersten Schritt ein Stück gefüllt, voll erst nach dem Absenden
    var step = funnelState.step;
    var pct = step >= funnelTotal ? 100 : Math.round(funnelDisplayStep(step) / (funnelDisplayQuestions() + 1) * 100);
    fill.style.width = pct + '%';
    label.textContent = step === FUNNEL_CONTACT_STEP ? 'Letzter Schritt' : (step === FUNNEL_ALMOST_STEP ? 'Fast geschafft' : '');
  }

  // ---- Ergebnis im Kontaktschritt (ab 1.12.2026) ----
  // Zeigt nur, was passt, nie etwas Negatives. Ab 15 Jahren Zeit: "passt" + Zeitraum-Haken.
  // Unter 15 Jahren: neutrale Überschrift ohne Zeitraum-Haken. Allgemein, keine Anlageempfehlung.
  var funnelResultKind = null; // 'passt' | 'neutral', wird mit dem Lead gespeichert
  var FUNNEL_RESULT_ART = {
    einmalig: 'Einmalbetrag – geht',
    monatlich: 'Monatlich investieren – geht',
    beides: 'Einmalbetrag und monatlich – geht beides',
    unsicher: 'Einmalig oder monatlich – muss noch nicht feststehen'
  };
  // Erfahrung: die erste passende Antwort gewinnt (Reihenfolge = Priorität)
  var FUNNEL_RESULT_ERFAHRUNG = [
    ['sparplan', 'Einen Sparplan kennst du schon – der Unterschied liegt in der Steuer'],
    ['depot', 'Fonds und ETFs kennst du schon – der Unterschied liegt in der Steuer'],
    ['anderes', 'Erfahrung mit Geldanlage hast du schon']
  ];
  function renderFunnelResult(){
    var a = funnelState.answers;
    var zh = a.zeithorizont && a.zeithorizont.value;
    var longTerm = zh === 'mittel' || zh === 'lang' || zh === 'sehr_lang';
    funnelResultKind = longTerm ? 'passt' : 'neutral';
    var items = [];
    if(longTerm) items.push((zh === 'sehr_lang' ? 'Mehr als 25 Jahre' : a.zeithorizont.label) + ' Zeit – genau dafür ist sie gemacht');
    if(a.art && FUNNEL_RESULT_ART[a.art.value]) items.push(FUNNEL_RESULT_ART[a.art.value]);
    var exp = a.erfahrung_mit ? String(a.erfahrung_mit.value).split(',') : [];
    if(exp.indexOf('keine') !== -1) items.push('Kein Vorwissen nötig');
    else {
      for(var i = 0; i < FUNNEL_RESULT_ERFAHRUNG.length; i++){
        if(exp.indexOf(FUNNEL_RESULT_ERFAHRUNG[i][0]) !== -1){ items.push(FUNNEL_RESULT_ERFAHRUNG[i][1]); break; }
      }
    }
    // Ab 7.12.2026: statt Ergebnis-Block nur ein Abzeichen „Passt zu deinen Angaben“ (bei 15+ Jahren)
    var badge = document.getElementById('funnelResultBadge');
    if(badge) badge.hidden = !longTerm;
    var eyebrow = document.getElementById('funnelResultEyebrow');
    var title = document.getElementById('funnelResultTitle');
    var list = document.getElementById('funnelResultList');
    if(eyebrow){ eyebrow.textContent = longTerm ? 'Dein Ergebnis' : 'Deine Angaben'; eyebrow.classList.toggle('is-neutral', !longTerm); }
    if(title) title.textContent = longTerm ? 'Die KESt-Ausnahme passt zu deinen Angaben.' : 'Danke! Jetzt schauen wir, was für dich drin ist.';
    if(list){
      list.innerHTML = '';
      items.forEach(function(t){ var li = document.createElement('li'); li.textContent = t; list.appendChild(li); });
      list.hidden = items.length === 0;
    }
  }

  function funnelGoTo(n){
    if(n === FUNNEL_CONTACT_STEP) renderFunnelResult();
    document.querySelectorAll('.funnel-step').forEach(function(s){ s.classList.remove('active'); });
    var target = document.querySelector('.funnel-step[data-step="'+n+'"]');
    if(target) target.classList.add('active');
    funnelState.step = n;
    // Im Kontaktschritt die Cookie-Leiste nicht über den Absenden-Button legen
    document.body.classList.toggle('funnel-contact', n === FUNNEL_CONTACT_STEP);
    // Meta-Ereignis "Kontaktschritt" beim Erreichen der Kontaktdaten
    if(n === FUNNEL_CONTACT_STEP) trackFunnelOnce('FragebogenKontaktschritt');
    if(n === FUNNEL_CONTACT_STEP && funnelResultKind === 'passt'){
      trackFunnelOnce('Kontaktschritt15');
      logVisitEvent('f4_kontakt_15plus');
    }
    if(FUNNEL_STEP_EVENTS[n]) logVisitEvent(FUNNEL_STEP_EVENTS[n]);
    var intro = document.getElementById('funnelIntro');
    if(intro) intro.hidden = (n !== FUNNEL_ORDER[0]);
    var back = document.getElementById('funnelBack');
    if(back) back.hidden = (funnelPrevStep(n) === null);
    // Nach einem langen Schritt (z. B. Kontaktdaten) wieder nach oben, damit die nächste Frage sichtbar ist
    var stageEl = document.getElementById('funnelStage');
    if(stageEl){
      var topY = stageEl.getBoundingClientRect().top;
      if(topY < 70) window.scrollTo({top: 0, behavior: prefersReduced ? 'auto' : 'smooth'});
    }
    if(n === FUNNEL_BETRAG_STEP && !target.innerHTML.trim()) renderStep3();
    updateFunnelProgress();
  }

  function resetFunnel(){
    funnelState.step = 1;
    funnelState.answers = {};
    funnelTracked = {};
    document.querySelectorAll('.funnel-opt.selected').forEach(function(b){ b.classList.remove('selected'); });
    document.querySelectorAll('.funnel-multi-next').forEach(function(b){ b.disabled = true; });
    var form = document.getElementById('funnelContactForm');
    if(form) form.reset();
    funnelGoTo(FUNNEL_ORDER[0]);
  }

  function buildFunnelNotes(){
    var lines = funnelQuestions.map(function(q){
      var a = funnelState.answers[q.field];
      return a ? (q.q + ' → ' + a.label) : null;
    }).filter(Boolean);
    if(funnelState.answers.einmalbetrag) lines.push('Einmalbetrag → ' + funnelState.answers.einmalbetrag.label);
    if(funnelState.answers.sparrate) lines.push('Monatliche Sparrate → ' + funnelState.answers.sparrate.label);
    return lines.join(' | ');
  }

  var funnelStage = document.getElementById('funnelStage');
  // Fragebogen tatsächlich gesehen (mind. 40 % im Bild)
  if(funnelStage && 'IntersectionObserver' in window){
    var funnelSeenObserver = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(en.isIntersecting){ logVisitEvent('fragebogen_gesehen'); logVisitEvent('f4_version'); funnelSeenObserver.disconnect(); }
      });
    }, {threshold: 0.4});
    funnelSeenObserver.observe(funnelStage);
  }
  if(funnelStage){
    funnelStage.addEventListener('click', function(e){
      var multiNext = e.target.closest && e.target.closest('.funnel-multi-next');
      if(multiNext){
        if(!multiNext.disabled) funnelGoTo(funnelNextStep(funnelState.step));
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
      if(group.dataset.field === 'kest'){
        trackFunnelOnce('FragebogenGestartet');
        logVisitEvent('gestartet');
      }

      // Der Betrag (Schritt 5) hängt von dieser Antwort ab, und die Feldnamen ändern
      // sich je nach Weg: alte Betragsantworten löschen und neu bauen.
      if(group.dataset.field === 'art'){
        delete funnelState.answers.groessenordnung;
        delete funnelState.answers.einmalbetrag;
        delete funnelState.answers.sparrate;
        renderStep3();
      }

      // beginners skip "Womit hast du schon Erfahrung?", so drop any earlier answer to it
      if(group.dataset.field === 'erfahrung' && btn.dataset.value === 'einsteiger'){
        var expGroup = document.querySelector('.funnel-options[data-field="erfahrung_mit"]');
        if(expGroup){
          expGroup.querySelectorAll('.funnel-opt.selected').forEach(function(b){ b.classList.remove('selected'); });
          updateMultiAnswer(expGroup);
        }
      }

      // a step can hold more than one option group (e.g. "beides" asks for
      // both a lump sum and a monthly rate) — only advance once every group
      // on the current step has an answer.
      var activeStep = document.querySelector('.funnel-step.active');
      var allGroups = activeStep ? activeStep.querySelectorAll('.funnel-options') : [];
      var allAnswered = Array.prototype.every.call(allGroups, function(g){
        return g.querySelector('.funnel-opt.selected') !== null;
      });
      if(!allAnswered) return;

      var next = funnelNextStep(funnelState.step);
      if(prefersReduced){ funnelGoTo(next); }
      else { setTimeout(function(){ funnelGoTo(next); }, 320); }
    });
  }
  var funnelBackBtn = document.getElementById('funnelBack');
  if(funnelBackBtn){
    funnelBackBtn.addEventListener('click', function(){
      var prev = funnelPrevStep(funnelState.step);
      if(prev) funnelGoTo(prev);
    });
  }
  var funnelContactForm = document.getElementById('funnelContactForm');
  // Telefon: jede Schreibweise erlaubt, aber mindestens 8 Ziffern (gegen Tippfehler/Fantasienummern)
  var funnelPhoneInput = document.getElementById('funnelPhone');
  function checkFunnelPhone(){
    if(!funnelPhoneInput) return;
    var digits = funnelPhoneInput.value.replace(/\D/g, '').length;
    funnelPhoneInput.setCustomValidity(funnelPhoneInput.value.trim() && digits < 8 ? 'Bitte gib deine vollständige Telefonnummer ein.' : '');
  }
  if(funnelPhoneInput) funnelPhoneInput.addEventListener('input', checkFunnelPhone);
  // Ab 7.12.2026 wie im Polizzen-Check (js/polizzen.js, cleanPhone): Nummer einheitlich speichern,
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
  function trackFunnelPhoneStart(){
    if(!funnelPhoneInput || funnelPhoneInput.value.replace(/\D/g, '').length < 3) return;
    logVisitEvent('f4_nummer_start');
    if(funnelResultKind === 'passt'){
      trackFunnelOnce('Nummer15');
      logVisitEvent('f4_nummer_15plus');
    }
  }
  if(funnelPhoneInput) funnelPhoneInput.addEventListener('input', trackFunnelPhoneStart);
  // Nachricht ist eingeklappt und erscheint erst auf Klick
  var funnelNoteToggle = document.getElementById('funnelNoteToggle');
  if(funnelNoteToggle){
    funnelNoteToggle.addEventListener('click', function(){
      var noteField = document.getElementById('funnelNoteField');
      if(noteField) noteField.hidden = false;
      funnelNoteToggle.hidden = true;
      funnelNoteToggle.setAttribute('aria-expanded', 'true');
      var ta = document.getElementById('funnelNote');
      if(ta) ta.focus();
    });
  }
  if(funnelContactForm){
    funnelContactForm.addEventListener('submit', function(e){
      e.preventDefault();
      checkFunnelPhone();
      if(!funnelContactForm.checkValidity()){ funnelContactForm.reportValidity(); return; }
      // Ab 7.12.2026 ein Feld „Name“; fürs Dashboard (Anrede, WhatsApp) in Vor- und Nachname aufgeteilt
      var funnelFullName = document.getElementById('funnelName').value.trim().replace(/\s+/g, ' ');
      var funnelFirst = funnelFullName.split(' ')[0] || '';
      var funnelLast = funnelFullName.split(' ').slice(1).join(' ');
      funnelState.answers._name = funnelFullName;
      funnelState.answers._email = document.getElementById('funnelEmail').value.trim().toLowerCase();
      funnelState.answers._phone = cleanFunnelPhone(document.getElementById('funnelPhone').value);
      var funnelVisitorNote = document.getElementById('funnelNote').value.trim();
      var leadPayload = {
        source: 'erstgespraech_funnel',
        name: funnelState.answers._name,
        vorname: funnelFirst,
        nachname: funnelLast,
        email: funnelState.answers._email,
        phone: funnelState.answers._phone,
        message: buildFunnelNotes(),
        visitorNote: funnelVisitorNote,
        answers: JSON.parse(JSON.stringify(funnelState.answers)),
        resultShown: funnelResultKind
      };
      // Rückmeldung wie im Polizzen-Check (ab 7.12.2026): Button lädt, zeigt kurz „Gesendet“, dann Danke-Schritt.
      // Spätestens nach 1,5 s geht es weiter, auch wenn das Speichern noch läuft oder scheitert (nie blockieren).
      var fb = window.flexoFeedback, funnelSubmitBtn = funnelContactForm.querySelector('button[type="submit"]'), funnelFinished = false;
      function funnelFinish(){
        if(funnelFinished) return;
        funnelFinished = true;
        if(!fb || !funnelSubmitBtn){ funnelGoTo(funnelTotal); return; }
        fb.buttonState(funnelSubmitBtn, 'success', 'Gesendet');
        setTimeout(function(){ funnelGoTo(funnelTotal); fb.buttonState(funnelSubmitBtn, null); funnelSubmitBtn.disabled = false; }, prefersReduced ? 0 : 650);
      }
      if(fb && funnelSubmitBtn){ funnelSubmitBtn.disabled = true; fb.buttonState(funnelSubmitBtn, 'loading'); }
      saveLead(leadPayload).then(function(res){
        if(res.ok){
          logVisitEvent('abgeschickt');
          notifyNewLead('funnel');
          trackMeta('Lead', {content_category: 'erstgespraech_funnel'});
          // Ab 10.12.2026 zusätzlich ein Wert-Signal für eine spätere Wert-Optimierung (Kampagnenziel „Umsatz“,
          // „Wert der Conversions maximieren“): jede Anfrage als Standard-Ereignis „Purchase“ mit Wert –
          // 15+ Jahre Zeit (Ergebnis „passt“) = 100, sonst 30. So nimmt Meta alle Leads mit, gewichtet aber die passenden höher.
          // Es geht keine Antwort an Meta, nur Ereignis und Wert; ohne Cookie-Zustimmung gar nichts (trackMeta).
          trackMeta('Purchase', {value: funnelResultKind === 'passt' ? 100 : 30, currency: 'EUR', content_category: 'erstgespraech_funnel'});
          // Bestätigungsmail nur, wenn eine E-Mail angegeben wurde (seit 1.12.2026 optional)
          if(funnelState.answers._email) sendConfirmationEmail(EMAILJS_TEMPLATE_FUNNEL, {
            name: funnelState.answers._name,
            email: funnelState.answers._email,
            phone: funnelState.answers._phone,
            note: funnelVisitorNote
          });
        }
        funnelFinish();
      }, funnelFinish);
      setTimeout(funnelFinish, 1500);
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
