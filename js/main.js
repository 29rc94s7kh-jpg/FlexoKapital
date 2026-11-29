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
  var pages = ['start','warum','leistungen','ueber-mich','kontakt','erstgespraech','impressum','datenschutz'];
  var mobileMenu = document.getElementById('mobileMenu');
  var mobileToggle = document.getElementById('mobileNavToggle');
  function closeMobileMenu(){
    mobileMenu.classList.remove('open');
    mobileToggle.setAttribute('aria-expanded','false');
  }

  // ---- header: sticky scroll state ----
  var headerEl = document.querySelector('header');
  function onScroll(){
    headerEl.classList.toggle('scrolled', window.scrollY > 8);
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
      if(id === 'erstgespraech' && typeof resetFunnel === 'function') resetFunnel();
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
      ['ja','Ja, klar'],
      ['wie','Erst mal wissen, wie das geht']
    ]},
    {field:'alter', q:'Wie alt bist du?', options:[
      ['u30','unter 30'],
      ['30-39','30–39'],
      ['40-49','40–49'],
      ['50+','ab 50']
    ]},
    {field:'zeithorizont', q:'Wie lange kannst du das Geld liegen lassen?', options:[
      ['kurz','unter 15 Jahre'],
      ['mittel','15–20 Jahre'],
      ['lang','20–25 Jahre'],
      ['sehr_lang','mehr als 25 Jahre']
    ]},
    {field:'art', q:'Wie möchtest du investieren?', options:[
      ['einmalig','Einmalbetrag'],
      ['monatlich','Monatlich per Sparplan'],
      ['beides','Beides — Einmalbetrag & monatlich'],
      ['unsicher','Weiß ich noch nicht']
    ]},
    {field:'groessenordnung', q:'In welcher Größenordnung denkst du?', options:[]}, // dynamisch, siehe renderStep3()
    // Mehrfachauswahl; "Noch nichts davon" schließt die anderen Antworten aus (siehe Klick-Handler)
    {field:'erfahrung_mit', q:'Womit hast du schon Erfahrung?', multi:true, options:[
      ['etf','ETFs / Fonds'],
      ['aktien','Einzelaktien'],
      ['flv','Fondsgebundene Lebensversicherung'],
      ['krypto','Krypto'],
      ['anderes','Anderes (z. B. Anleihen, Gold, Bausparer)'],
      ['keine','Noch nichts davon']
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
  // Feuert nur, wenn der Besucher Cookies akzeptiert hat (fbq existiert).
  var FUNNEL_META_EVENTS = {
    FragebogenGestartet: 'ViewContent',
    FragebogenKontaktschritt: 'InitiateCheckout'
  };
  var funnelTracked = {};
  function trackFunnelOnce(name){
    if(funnelTracked[name]) return;
    funnelTracked[name] = true;
    var std = FUNNEL_META_EVENTS[name];
    if(std && typeof fbq === 'function') fbq('track', std);
  }
  var FUNNEL_EXPERIENCE_STEP = 0; // Erfahrungsfragen gibt es seit v3 nicht mehr

  // ---- A/B-Test Kontaktdaten (ab 29.11.2026) ----
  // A = Kontaktdaten am Schluss (wie bisher), B = Kontaktdaten ganz am Anfang, danach die Fragen.
  // Zuteilung zufällig 50/50 pro Seitenaufruf, nur im Arbeitsspeicher (kein Cookie, kein localStorage).
  // Zum Testen erzwingen: ?ab=A oder ?ab=B
  var funnelVariant = (function(){
    var forced = (visitParams.get('ab') || '').toUpperCase();
    if(forced === 'A' || forced === 'B') return forced;
    return Math.random() < 0.5 ? 'A' : 'B';
  })();
  var FUNNEL_ORDER = funnelVariant === 'B' ? [7, 1, 2, 3, 4, 5, 6, 8] : [1, 2, 3, 4, 5, 6, 7, 8];
  // B: Ereignis beim Erreichen von Schritt n = vorherige Frage beantwortet (8 = Danke = letzte Frage beantwortet)
  var FUNNEL_STEP_EVENTS_B = {3:'fb_alter', 4:'fb_zeithorizont', 5:'fb_art', 6:'fb_betrag', 8:'fb_erfahrung'};
  var funnelContactSentB = false;   // B: Kontaktdaten schon abgeschickt (Zurück führt nicht mehr dorthin)
  var funnelLeadIdB = null;         // B: ID des gespeicherten Leads, an den die Antworten danach angehängt werden
  var funnelAnswersSavedB = false;
  function funnelSkipsExperienceStep(){
    var e = funnelState.answers.erfahrung;
    return !!e && e.value === 'einsteiger';
  }
  function funnelNextStep(n){
    var i = FUNNEL_ORDER.indexOf(n);
    return FUNNEL_ORDER[Math.min(i + 1, FUNNEL_ORDER.length - 1)];
  }
  // null = kein Zurück (erster Schritt, Danke-Seite, oder B nach abgeschickten Kontaktdaten)
  function funnelPrevStep(n){
    var i = FUNNEL_ORDER.indexOf(n);
    if(i <= 0 || n === funnelTotal) return null;
    var prev = FUNNEL_ORDER[i - 1];
    if(prev === FUNNEL_CONTACT_STEP && funnelContactSentB) return null;
    return prev;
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

  function renderFunnelQuestions(){
    funnelQuestions.forEach(function(q, i){
      if(q.field === 'groessenordnung') return; // dynamisch, siehe renderStep3()
      var stepEl = document.querySelector('.funnel-step[data-step="'+(i+1)+'"]');
      if(!stepEl) return;
      var optsHtml = q.options.map(function(opt){
        return '<button type="button" class="funnel-opt" data-value="'+opt[0]+'" data-label="'+opt[1]+'">'+opt[1]+'</button>';
      }).join('');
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
    label.textContent = funnelVariant === 'B'
      ? (step === FUNNEL_ALMOST_STEP ? 'Letzte Frage' : '')
      : (step === FUNNEL_CONTACT_STEP ? 'Letzter Schritt' : (step === FUNNEL_ALMOST_STEP ? 'Fast geschafft' : ''));
  }

  function funnelGoTo(n){
    document.querySelectorAll('.funnel-step').forEach(function(s){ s.classList.remove('active'); });
    var target = document.querySelector('.funnel-step[data-step="'+n+'"]');
    if(target) target.classList.add('active');
    funnelState.step = n;
    // Im Kontaktschritt die Cookie-Leiste nicht über den Absenden-Button legen
    document.body.classList.toggle('funnel-contact', n === FUNNEL_CONTACT_STEP);
    // A: Meta-Ereignis "Kontaktschritt" beim Erreichen der Kontaktdaten.
    // B: erst beim Absenden der Kontaktdaten (sonst würde es für jeden Besucher sofort feuern).
    if(n === FUNNEL_CONTACT_STEP && funnelVariant === 'A') trackFunnelOnce('FragebogenKontaktschritt');
    var stepEvents = funnelVariant === 'B' ? FUNNEL_STEP_EVENTS_B : FUNNEL_STEP_EVENTS;
    if(stepEvents[n]) logVisitEvent(stepEvents[n]);
    var intro = document.getElementById('funnelIntro');
    if(intro) intro.hidden = (n !== FUNNEL_ORDER[0]);
    var back = document.getElementById('funnelBack');
    if(back) back.hidden = (funnelPrevStep(n) === null);
    var bNote = document.getElementById('funnelBNote');
    if(bNote) bNote.hidden = !(funnelVariant === 'B' && funnelContactSentB && n !== FUNNEL_CONTACT_STEP && n !== funnelTotal);
    if(funnelVariant === 'B' && n === funnelTotal) saveFunnelAnswersB();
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
    funnelGoTo(funnelContactSentB ? 1 : FUNNEL_ORDER[0]);
  }

  // B: Antworten nach den Kontaktdaten als eigenes Dokument speichern, das Dashboard hängt sie an den Lead
  function saveFunnelAnswersB(){
    if(funnelAnswersSavedB || !funnelContactSentB) return;
    funnelAnswersSavedB = true;
    var tries = 0;
    (function attempt(){
      // Lead-ID kommt asynchron vom Speichern der Kontaktdaten; kurz warten, falls noch unterwegs
      if(!funnelLeadIdB){ if(++tries <= 20) setTimeout(attempt, 500); return; }
      var answers = {};
      Object.keys(funnelState.answers).forEach(function(k){ if(k.indexOf('_') !== 0) answers[k] = funnelState.answers[k]; });
      saveLead({ source: 'funnel_antworten', parentLead: funnelLeadIdB, abVariant: 'B', answers: answers, message: buildFunnelNotes() });
    })();
  }

  // B: Intro ohne "Ein paar kurze Fragen, ca. 1 Minute" (es kommen zuerst die Kontaktdaten)
  if(funnelVariant === 'B'){
    var introSub = document.querySelector('#funnelIntro .funnel-intro-sub');
    if(introSub) introSub.hidden = true;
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
        if(en.isIntersecting){ logVisitEvent('fragebogen_gesehen'); logVisitEvent('ab_' + funnelVariant); funnelSeenObserver.disconnect(); }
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
  if(funnelContactForm){
    funnelContactForm.addEventListener('submit', function(e){
      e.preventDefault();
      if(!funnelContactForm.checkValidity()){ funnelContactForm.reportValidity(); return; }
      var funnelFirst = document.getElementById('funnelFirstName').value.trim().replace(/\s+/g, ' ');
      var funnelLast = document.getElementById('funnelLastName').value.trim().replace(/\s+/g, ' ');
      funnelState.answers._name = (funnelFirst + ' ' + funnelLast).trim();
      funnelState.answers._email = document.getElementById('funnelEmail').value.trim();
      funnelState.answers._phone = document.getElementById('funnelPhone').value.trim();
      var funnelVisitorNote = document.getElementById('funnelNote').value.trim();
      var isB = funnelVariant === 'B';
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
        abVariant: funnelVariant
      };
      if(isB){ leadPayload.answersPending = true; funnelContactSentB = true; }
      saveLead(leadPayload).then(function(res){
        if(res.ok){
          if(isB){ funnelLeadIdB = res.id || null; trackFunnelOnce('FragebogenKontaktschritt'); }
          logVisitEvent('abgeschickt');
          notifyNewLead('funnel');
          if(typeof fbq === 'function') fbq('track', 'Lead', {content_category: 'erstgespraech_funnel'});
          sendConfirmationEmail(EMAILJS_TEMPLATE_FUNNEL, {
            name: funnelState.answers._name,
            email: funnelState.answers._email,
            phone: funnelState.answers._phone,
            note: funnelVisitorNote
          });
        }
      });
      // A: Danke-Seite. B: weiter zu den Fragen (der Lead ist schon gespeichert).
      funnelGoTo(isB ? funnelNextStep(FUNNEL_CONTACT_STEP) : funnelTotal);
    });
  }
  var contactMsgForm = document.getElementById('contactMsgForm');
  if(contactMsgForm){
    contactMsgForm.addEventListener('submit', function(e){
      e.preventDefault();
      var statusEl = document.getElementById('contactMsgStatus');
      if(!contactMsgForm.checkValidity()){ contactMsgForm.reportValidity(); return; }
      var submitBtn = contactMsgForm.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      statusEl.style.color = 'var(--text-dim)';
      statusEl.textContent = 'Wird gesendet …';
      var contactMsgName = document.getElementById('f-name').value.trim();
      var contactMsgEmail = document.getElementById('f-mail').value.trim();
      var contactMsgText = document.getElementById('f-msg').value.trim();
      saveLead({
        source: 'kontaktformular',
        name: contactMsgName,
        email: contactMsgEmail,
        message: contactMsgText
      }).then(function(res){
        submitBtn.disabled = false;
        if(res.ok){
          statusEl.style.color = 'var(--success, #4FBF8B)';
          statusEl.textContent = 'Danke! Wir melden uns bald bei dir.';
          contactMsgForm.reset();
          notifyNewLead('kontakt');
          if(typeof fbq === 'function') fbq('track', 'Lead', {content_category: 'kontaktformular'});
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
})();
