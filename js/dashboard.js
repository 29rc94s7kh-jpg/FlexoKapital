(function(){
  var ALLOWED_EMAIL = 'raphi.fruehwirth@gmail.com';

  var FIREBASE_CONFIG = {
    apiKey: 'AIzaSyAAM0T4LjFNpm8K3pohfJVB5w8LA3zHrWQ',
    authDomain: 'flexokapital.firebaseapp.com',
    projectId: 'flexokapital',
    storageBucket: 'flexokapital.firebasestorage.app',
    messagingSenderId: '663972345841',
    appId: '1:663972345841:web:63bb7e1e00eb9e410eb650'
  };
  firebase.initializeApp(FIREBASE_CONFIG);
  var auth = firebase.auth();
  var db = firebase.firestore();

  var loginGate = document.getElementById('loginGate');
  var loginError = document.getElementById('loginError');
  var deniedGate = document.getElementById('deniedGate');
  var dashboardContent = document.getElementById('dashboardContent');
  var efsView = document.getElementById('efsView');
  var viewNav = document.getElementById('viewNav');
  var userRow = document.getElementById('userRow');
  var userEmail = document.getElementById('userEmail');
  var statusLine = document.getElementById('statusLine');
  var leadsBody = document.getElementById('leadsBody');
  var emptyState = document.getElementById('emptyState');
  var searchInput = document.getElementById('searchInput');
  var statusFilter = document.getElementById('statusFilter');
  var sourceFilter = document.getElementById('sourceFilter');
  var trashToggleBtn = document.getElementById('trashToggleBtn');
  var unsubscribeLeads = null;
  var allLeadDocs = [];
  var expandedLeadId = null;   // immer nur ein Lead aufgeklappt
  var scrollToLeadId = null;
  var pendingApptId = null;    // Lead, bei dem für "Termin vereinbart" noch Datum/Uhrzeit fehlt

  // Rückruf-Erinnerung: n Tage nach dem letzten Anruf, bis max. 4 Anrufe
  var CALLBACK_DAYS = 3;
  var MAX_CALLS = 4;
  var viewingTrash = false;

  // ---- Anzeigengruppe aus dem Anzeigennamen (seit 5.12.2026) ----
  // Die Website speichert pro Besuch nur den Anzeigennamen (utm_content={{ad.name}}). Jede Kampagne hat
  // genau eine Anzeigengruppe, und der Anzeigenname verrät, zu welcher sie gehört.
  // Neue Anzeigengruppe = neue Zeile ganz oben. Anzeigennamen eindeutig halten ("Name - Ad Datum").
  var ADSET_RULES = [
    // Kampagne 05 (ab 12.12.2026, Finanz-Kategorie, Ziel Lead): Kapitalanlage (Whiteboard, B-neu, E) + Polizzen-Check
    {name: '05 - Polizzen-Check 12.12.2026', test: /^Polizzen-Check - Ad 12\.12\.2026$/},
    {name: '05 - Kapitalanlage 12.12.2026', test: /^(Whiteboard|B-neu|E) - Ad 12\.12\.2026$/},
    // Kampagne 04 (ab 7.12.2026): fairer Test, eine Anzeigengruppe pro Anzeige mit festem Budget
    {name: '04 - Polizzen-Check', test: /^Polizzen-Check - Ad \d/}, // ab 8.12.2026 statt H (H fliegt raus)
    {name: '04 - Whiteboard 07.12.2026', test: /^Whiteboard - Ad 07\.12\.2026$/},
    {name: '04 - B-neu 07.12.2026', test: /^B-neu - Ad 07\.12\.2026$/},
    {name: '03 - Adset Zwischending 05.12.2026', test: /- Ad 05\.12\.2026$/},
    {name: '02 - Adset Kontaktschritt 28.11.2026', test: /- Ad (28|30)\.11\.2026( \(Kontaktschritt\))?$/},
    {name: '01 - Adset 01.10.2026', test: /- Ad (01\.10|15\.11|18\.11)\.2026$/}
  ];
  // Anzeigennamen vereinheitlichen: Meta schickt Leerzeichen teils als "+" und Klammern teils als "%28"/"%29"
  function normAdName(ad){
    var s = String(ad || '');
    if(/%[0-9A-Fa-f]{2}/.test(s)){ try{ s = decodeURIComponent(s); }catch(e){} }
    return s.replace(/\+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // Meta übergibt bei der kopierten Whiteboard-Anzeige von Kampagne 04 noch den alten Namen aus Kampagne 03.
  // 03 ist seit 8.12.2026 ca. 12:00 pausiert, 04 läuft ab 15:33 -> ab 8.12. 15:00 gehört der Name zu 04.
  var AD_RENAMES = [
    {from: 'Whiteboard - Ad 05.12.2026', to: 'Whiteboard - Ad 07.12.2026', ab: new Date('2026-12-08T15:00:00+01:00')}
  ];
  function adNameAt(ad, t){
    var s = normAdName(ad);
    if(!s || !t) return s;
    for(var i = 0; i < AD_RENAMES.length; i++){ var r = AD_RENAMES[i]; if(s === r.from && t >= r.ab) return r.to; }
    return s;
  }
  function adsetOfAd(ad){
    ad = normAdName(ad);
    if(!ad) return '';
    for(var i = 0; i < ADSET_RULES.length; i++){ if(ADSET_RULES[i].test.test(ad)) return ADSET_RULES[i].name; }
    return '';
  }
  // ---- Quellen-Auswahl nach Kampagne und Anzeige (ab 8.12.2026) ----
  // Anzeigengruppen sagen nichts extra aus: bis 03 genau eine Gruppe pro Kampagne, ab 04 genau eine Anzeige pro Gruppe.
  // Kampagne = Nummer vorne am Namen der Anzeigengruppe aus ADSET_RULES. Neue Kampagne = neue Zeile ganz oben.
  // Der Connector für Claude (worker/mcp.js) zählt weiter nach Anzeigengruppen – daran hängen die geplanten Berichte.
  var CAMPAIGNS = [
    {nr: '05', name: 'Leads', zeit: 'ab 12.12.'},
    {nr: '04', name: 'Fairer Test', zeit: '8.–12.12.'},
    {nr: '03', name: 'Zwischending', zeit: '5.–8.12.'},
    {nr: '02', name: 'Kontaktschritt', zeit: '28.11.–5.12.'},
    {nr: '01', name: 'Leads', zeit: '26.10.–28.11.'}
  ];
  var SRC_ORDER = ['direkt', 'meta', 'instagram', 'facebook', 'google', 'email', 'andere', 'test'];
  var SRC_LABELS = {direkt: 'Direkt (ohne Link)', meta: 'Meta, Anzeige unbekannt', instagram: 'Instagram', facebook: 'Facebook',
    google: 'Google', email: 'E-Mail', andere: 'Andere Websites', test: 'Test'};
  function campaignOfAd(ad){ var as = adsetOfAd(ad); return as ? as.split(' ')[0] : ''; }
  // Kurzname in der Liste: "Whiteboard - Ad 07.12.2026" -> "Whiteboard", "H - Ad 28.11.2026 (Kontaktschritt)" -> "H"
  function adShortName(ad){ return normAdName(ad).replace(/ \(Kontaktschritt\)$/, '').replace(/ - Ad \d{2}\.\d{2}\.\d{4}$/, ''); }
  function adDay(ad){ var m = normAdName(ad).match(/(\d{2})\.(\d{2})\.\d{4}/); return m ? m[1] + '.' + m[2] + '.' : ''; }
  function optHtml(value, label){ return '<option value="' + escapeHtml(value).replace(/"/g, '&quot;') + '">' + escapeHtml(label) + '</option>'; }
  // adNames = {Anzeigenname: 1} -> je Kampagne eine Gruppe mit "Ganze Kampagne" und ihren Anzeigen (nur, was vorkommt)
  function campaignOptionsHtml(adNames){
    var html = '';
    CAMPAIGNS.forEach(function(c){
      var ads = Object.keys(adNames).filter(function(a){ return campaignOfAd(a) === c.nr; });
      if(!ads.length) return;
      var shorts = {};
      ads.forEach(function(a){ var k = adShortName(a); shorts[k] = (shorts[k] || 0) + 1; });
      ads.sort(function(a, b){ return adShortName(a).localeCompare(adShortName(b), 'de') || a.localeCompare(b); });
      html += '<optgroup label="' + escapeHtml('Kampagne ' + c.nr + ' · ' + c.name + ' (' + c.zeit + ')') + '">';
      html += optHtml('camp:' + c.nr, 'Ganze Kampagne ' + c.nr);
      // Ab Kampagne 05 (12.12.2026) mehrere Anzeigen pro Anzeigengruppe: dann je Gruppe eine eigene Auswahl,
      // die Anzeigen der Gruppe eingerückt darunter. Sonst (01–04) wie bisher nur die Anzeigen.
      var byAdset = {}, adsetOrder = [];
      ads.forEach(function(a){ var as = adsetOfAd(a); if(!byAdset[as]){ byAdset[as] = []; adsetOrder.push(as); } byAdset[as].push(a); });
      var grouped = adsetOrder.length > 1 && adsetOrder.some(function(as){ return byAdset[as].length > 1; });
      var adOpt = function(a, indent){ var k = adShortName(a); return optHtml('ad:' + a, (indent ? '\u00a0\u00a0\u00a0' : '') + k + (shorts[k] > 1 ? ' (' + adDay(a) + ')' : '')); };
      if(grouped){
        adsetOrder.sort(function(a, b){ return a.localeCompare(b, 'de'); }).forEach(function(as){
          var label = as.replace(/^\d+ - /, '').replace(/ \d{2}\.\d{2}\.\d{4}$/, '');
          html += optHtml('as:' + as, 'Gruppe ' + label + (byAdset[as].length > 1 ? ' (alle ' + byAdset[as].length + ' Anzeigen)' : ''));
          byAdset[as].forEach(function(a){ html += adOpt(a, true); });
        });
      } else {
        ads.forEach(function(a){ html += adOpt(a, false); });
      }
      html += '</optgroup>';
    });
    return html;
  }
  // Passt eine Anzeige zum Filter "camp:04" / "ad:Name" (/ "as:Gruppe", alt)?
  function isAdFilter(f){ return f.indexOf('camp:') === 0 || f.indexOf('ad:') === 0 || f.indexOf('as:') === 0; }
  function adFilterMatches(filter, ad){
    if(filter.indexOf('camp:') === 0) return !!ad && campaignOfAd(ad) === filter.slice(5);
    if(filter.indexOf('ad:') === 0) return !!ad && normAdName(ad) === filter.slice(3);
    if(filter.indexOf('as:') === 0) return !!ad && adsetOfAd(ad) === filter.slice(3);
    return false;
  }
  function setSelectOptions(select, html){
    var current = select.value;
    select.innerHTML = html;
    select.value = Array.prototype.some.call(select.options, function(o){ return o.value === current; }) ? current : 'alle';
  }
  // Leads: Art der Anfrage + Kampagnen/Anzeigen, aus denen es Leads gibt (Zuordnung siehe matchAttribution)
  function fillLeadSourceOptions(){
    if(!sourceFilter) return;
    var ads = {};
    Object.keys(leadAttribution).forEach(function(id){ var a = leadAttribution[id]; if(a && a.ad && campaignOfAd(a.ad)) ads[a.ad] = 1; });
    setSelectOptions(sourceFilter, optHtml('alle', 'Alle Quellen')
      + '<optgroup label="Art der Anfrage">' + optHtml('erstgespraech_funnel', 'Erstgespräch-Fragebogen')
      + optHtml('polizzen_check', 'Polizzen-Check') + optHtml('kontakt', 'Kontaktformular') + optHtml('manuell', 'Manuell angelegt') + '</optgroup>'
      + campaignOptionsHtml(ads));
  }

  // ---- Schalter "Polizzen-Check" in der Leiste (ab 7.12.2026): Lead-Tabelle nur mit diesen Anfragen ----
  // Aus = alle Leads wie bisher. Gemerkt pro Gerät.
  var pcSwitchWrap = document.getElementById('pcSwitchWrap');
  var pcSwitch = document.getElementById('pcSwitch');
  var pcOnly = false;
  try{ pcOnly = localStorage.getItem('fk_pc_only') === '1'; }catch(e){}
  function applyPcOnly(){
    if(pcSwitch) pcSwitch.checked = pcOnly;
    document.body.classList.toggle('pc-only', pcOnly);
    if(sourceFilter){ if(pcOnly) sourceFilter.value = 'alle'; sourceFilter.hidden = pcOnly; }
  }
  applyPcOnly();
  if(pcSwitch) pcSwitch.addEventListener('change', function(){
    pcOnly = pcSwitch.checked;
    try{ localStorage.setItem('fk_pc_only', pcOnly ? '1' : '0'); }catch(e){}
    applyPcOnly();
    renderTable(allLeadDocs);
  });

  var STATUS_META = {
    '': {label: 'Neu', color: 'var(--muted)', bg: 'rgba(72,85,96,.12)'},
    'kontaktiert': {label: 'Kontaktiert', color: 'var(--accent-ink)', bg: 'var(--accent-soft)'},
    'termin': {label: 'Termin vereinbart', color: 'var(--violet)', bg: 'var(--violet-soft)'},
    'abschluss': {label: 'Abschluss', color: 'var(--success)', bg: 'var(--success-soft)'},
    'kein_interesse': {label: 'Kein Interesse', color: 'var(--warn)', bg: 'var(--warn-soft)'}
  };

  function applyStatusStyle(select, value){
    var meta = STATUS_META[value] || STATUS_META[''];
    select.style.color = meta.color;
    select.style.background = meta.bg;
  }

  function showOnly(el){
    [loginGate, deniedGate, dashboardContent, efsView].forEach(function(e){ e.hidden = (e !== el); });
  }

  // ---- Bereichs-Navigation (Leads / EFS) ----
  var VIEWS = { leads: 'Leads', efs: 'EFS' };
  var currentView = 'leads';
  var signedIn = false;

  function viewFromHash(){
    var h = (location.hash || '').replace('#', '');
    if(VIEWS[h]) return h;
    try{ var saved = localStorage.getItem('fk_dashboard_view'); if(VIEWS[saved]) return saved; }catch(e){}
    return 'leads';
  }

  function ensureEfsFrame(){
    if(efsView.querySelector('iframe')) return;
    var frame = document.createElement('iframe');
    frame.src = 'efs.html';
    frame.title = 'EFS Dashboard';
    efsView.appendChild(frame);
  }

  function applyView(view){
    currentView = VIEWS[view] ? view : 'leads';
    try{ localStorage.setItem('fk_dashboard_view', currentView); }catch(e){}
    Array.prototype.forEach.call(viewNav.querySelectorAll('a[data-view]'), function(a){
      var active = a.getAttribute('data-view') === currentView;
      a.classList.toggle('active', active);
      if(active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = VIEWS[currentView] + ' \u00b7 flexo.kapital';
    if(!signedIn) return;
    if(pcSwitchWrap) pcSwitchWrap.hidden = currentView !== 'leads';
    dashboardContent.hidden = currentView !== 'leads';
    efsView.hidden = currentView !== 'efs';
    document.body.classList.toggle('mode-efs', currentView === 'efs');
    if(currentView === 'efs'){
      ensureEfsFrame();
      // Falls das EFS schon unsichtbar im Hintergrund geladen wurde: Layout neu berechnen
      requestAnimationFrame(function(){
        var f = efsView.querySelector('iframe');
        try{ if(f && f.contentWindow) f.contentWindow.dispatchEvent(new Event('resize')); }catch(e){}
      });
    }
  }

  // Zugriff auf das eingebettete EFS-Dashboard (lädt es bei Bedarf unsichtbar im Hintergrund)
  function getEfsApi(){
    ensureEfsFrame();
    var frame = efsView.querySelector('iframe');
    var started = Date.now();
    return new Promise(function(resolve, reject){
      (function poll(){
        var w = null;
        try{ w = frame.contentWindow; }catch(e){}
        if(w && w.efsLeadSync){
          var timer = setTimeout(function(){ reject(new Error('EFS-Daten laden zu lange')); }, 20000);
          w.efsLeadSync.ready().then(function(){ clearTimeout(timer); resolve(w.efsLeadSync); }, function(err){ clearTimeout(timer); reject(err); });
          return;
        }
        if(Date.now() - started > 20000){ reject(new Error('EFS-Dashboard hat nicht geladen')); return; }
        setTimeout(poll, 150);
      })();
    });
  }

  window.addEventListener('hashchange', function(){ applyView(viewFromHash()); });

  function setSignedOutLayout(){
    signedIn = false;
    viewNav.hidden = true;
    if(pcSwitchWrap) pcSwitchWrap.hidden = true;
    document.body.classList.remove('mode-efs');
    efsView.innerHTML = '';
  }

  var AUTH_ERROR_MESSAGES = {
    'auth/popup-blocked': 'Der Anmelde-Popup wurde von deinem Browser blockiert. Bitte Popups f\u00fcr diese Seite erlauben und erneut versuchen.',
    'auth/popup-closed-by-user': 'Anmeldung abgebrochen \u2014 das Popup wurde geschlossen, bevor die Anmeldung fertig war.',
    'auth/unauthorized-domain': 'Diese Domain ist in Firebase noch nicht f\u00fcr die Anmeldung freigeschaltet (Authentication \u2192 Settings \u2192 Authorized domains).',
    'auth/network-request-failed': 'Netzwerkfehler bei der Anmeldung. Bitte Internetverbindung pr\u00fcfen und erneut versuchen.',
    'auth/cancelled-popup-request': null
  };

  function showLoginError(err){
    console.error('Anmeldung fehlgeschlagen:', err);
    var code = err && err.code;
    if(!loginError) return;
    if(AUTH_ERROR_MESSAGES.hasOwnProperty(code) && AUTH_ERROR_MESSAGES[code] === null){
      loginError.hidden = true;
      return;
    }
    loginError.textContent = AUTH_ERROR_MESSAGES[code] || ('Anmeldung fehlgeschlagen (' + (code || 'unbekannter Fehler') + '). Bitte erneut versuchen.');
    loginError.hidden = false;
  }

  document.getElementById('signInBtn').addEventListener('click', function(){
    if(loginError) loginError.hidden = true;
    var provider = new firebase.auth.GoogleAuthProvider();
    auth.signInWithPopup(provider).catch(showLoginError);
  });
  document.getElementById('signOutBtn').addEventListener('click', function(){ auth.signOut(); });
  document.getElementById('deniedSignOutBtn').addEventListener('click', function(){ auth.signOut(); });

  function formatDate(ts){
    if(!ts || !ts.toDate) return '–';
    return ts.toDate().toLocaleString('de-AT', {day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  }

  function escapeHtml(str){
    var div = document.createElement('div');
    div.textContent = (str === undefined || str === null) ? '' : String(str);
    return div.innerHTML;
  }

  function tsToDate(ts){ return (ts && ts.toDate) ? ts.toDate() : null; }
  function dayStart(d){ var x = new Date(d.getTime()); x.setHours(0,0,0,0); return x; }
  function formatDay(d){ return d.toLocaleDateString('de-AT', {weekday:'short', day:'2-digit', month:'2-digit'}); }

  // Erreicht = bei mindestens einem Anruf abgehoben (Ergebnis Abgehoben, Termin oder Kein Interesse)
  function wasReached(lead){
    return (lead.calls || []).some(function(c){ return c.outcome === 'abgehoben' || c.outcome === 'termin' || c.outcome === 'kein_interesse'; });
  }
  // Rückruf-Erinnerung nur, solange die Person noch nie abgehoben hat (max. 4 Anrufe)
  function callbackInfo(lead){
    var calls = lead.calls || [];
    if(lead.deleted || calls.length === 0) return null;
    if(wasReached(lead)) return null;
    var st = lead.status || '';
    if(st === 'termin' || st === 'kein_interesse' || st === 'abschluss') return null;
    if(openAppt(lead) || followUpInfo(lead)) return null;
    if(calls.length >= MAX_CALLS) return {maxed: true};
    var last = null;
    calls.forEach(function(c){ var d = tsToDate(c.at); if(d && (!last || d > last)) last = d; });
    if(!last) return null;
    var due = dayStart(last); due.setDate(due.getDate() + CALLBACK_DAYS);
    var today = dayStart(new Date());
    return {due: due, isDue: due <= today, overdueDays: Math.round((today - due) / 864e5), next: calls.length + 1};
  }
  function openTodoCount(lead){ return (lead.todos || []).filter(function(t){ return !t.done; }).length; }
  function todoDue(t){ return tsToDate(t.due); }
  function isTodoOverdue(t){ var d = todoDue(t); return !t.done && d && d <= new Date(); }
  function formatDueFull(d){ return formatDay(d) + ' · ' + d.toLocaleTimeString('de-AT', {hour:'2-digit', minute:'2-digit'}); }
  // Erinnerung für den Server: nur ein Zeitpunkt, kein Text, keine Namen
  function setReminder(rid, d){
    if(!rid || !d || d <= new Date()) return Promise.resolve();
    return db.collection('reminders').doc(rid).set({ at: firebase.firestore.Timestamp.fromDate(d) }).catch(function(err){ console.error('Erinnerung konnte nicht gespeichert werden:', err); });
  }
  function deleteReminder(rid){
    if(!rid) return Promise.resolve();
    return db.collection('reminders').doc(rid).delete().catch(function(err){ console.error('Erinnerung konnte nicht gelöscht werden:', err); });
  }
  function newId(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  // ---- Termine (verknüpft mit dem EFS-Dashboard) ----
  // lead.appointments = [{ id, type: 'erst'|'beratung', at, result, eh, booked, efs, resultAt }]
  //   Ergebnisse Erstgespräch: beratung | kein_interesse | noshow | abgesagt
  //   Ergebnisse Beratung:     abschluss | kein_abschluss | noshow | abgesagt
  //   booked = im EFS gebuchte EH (Änderungen buchen nur die Differenz), efs = steht gerade im EFS
  // Älteres Format (bis 09.11.2026): ein einzelnes lead.appointment, wird beim Lesen übernommen
  // und beim nächsten Speichern ersetzt.
  // Seit 14.11.2026: "erst" = Kennenlerngespräch (eigentliche Beratung, Details schon am Telefon),
  // "beratung" = Folgeberatung (zweiter und weitere Termine). Interne Schlüssel bleiben gleich,
  // damit Verlauf, EFS und Cal.com mit den älteren Daten weiter funktionieren.
  var APPT_TYPES = { erst: 'Kennenlerngespräch', beratung: 'Folgeberatung' };
  var APPT_OUTCOMES = [['abschluss', 'Abschluss'], ['beratung', 'Folgeberatung vereinbart'], ['kein_abschluss', 'Kein Abschluss'], ['noshow', 'Nicht erschienen'], ['abgesagt', 'Abgesagt']];
  var APPT_RESULTS = { erst: APPT_OUTCOMES, beratung: APPT_OUTCOMES };
  var RESULT_LABEL = { beratung: 'Folgeberatung vereinbart', kein_interesse: 'Kein Interesse', noshow: 'Nicht erschienen', abgesagt: 'Abgesagt', abschluss: 'Abschluss', kein_abschluss: 'Kein Abschluss' };
  var RESULT_TONE = { beratung: 'good', abschluss: 'good', kein_interesse: 'bad', kein_abschluss: 'bad', noshow: 'bad', abgesagt: 'warn' };
  function pad2(n){ return ('0' + n).slice(-2); }
  function ymd(d){ return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function hm(d){ return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function toLocalInput(d){ return ymd(d) + 'T' + hm(d); }
  function fmtEh(n){ return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('de-AT'); }
  function tsNow(){ return firebase.firestore.Timestamp.now(); }
  function tsFrom(d){ return firebase.firestore.Timestamp.fromDate(d); }
  function formatApptWhen(d){
    var today = dayStart(new Date()), day = dayStart(d);
    var diff = Math.round((day - today) / 864e5);
    var label = diff === 0 ? 'Heute' : diff === 1 ? 'Morgen' : formatDay(d);
    return label + ' · ' + hm(d);
  }
  function cloneAppt(a){
    return { id: String(a.id), type: a.type === 'beratung' ? 'beratung' : 'erst', at: a.at || null, result: a.result || null,
      eh: Number(a.eh) || 0, booked: Number(a.booked) || 0, efs: !!a.efs, resultAt: a.resultAt || null, remindedAt: a.remindedAt || null,
      calUid: a.calUid || null, meetUrl: a.meetUrl || null, dur: Number(a.dur) || 0, confirmedAt: a.confirmedAt || null };
  }
  function apptsOf(lead){
    if(Array.isArray(lead.appointments)) return lead.appointments.map(cloneAppt);
    var a = lead.appointment;
    if(a && a.at){
      var res = a.result === 'eh' ? 'abschluss' : a.result === 'none' ? 'kein_abschluss' : null;
      return [{ id: 'legacy', type: a.result ? 'beratung' : 'erst', at: a.at, result: res, eh: Number(a.booked) || 0,
        booked: Number(a.booked) || 0, efs: !!a.efs, resultAt: null }];
    }
    return [];
  }
  function sortedAppts(lead){
    return apptsOf(lead).sort(function(a, b){ return (tsToDate(a.at) || 0) - (tsToDate(b.at) || 0); });
  }
  function openAppt(lead){
    var o = sortedAppts(lead).filter(function(a){ return !a.result && tsToDate(a.at); });
    return o[0] || null;
  }
  function efsKey(docId, apptId){ return apptId === 'legacy' ? docId : docId + ':' + apptId; }
  // Nachfassen: letzter Termin nicht erschienen/abgesagt, danach weder neuer Termin noch Anruf erfasst
  function followUpInfo(lead){
    if(lead.deleted) return null;
    var list = sortedAppts(lead);
    if(!list.length) return null;
    var last = list[list.length - 1];
    if(last.result !== 'noshow' && last.result !== 'abgesagt') return null;
    var since = tsToDate(last.resultAt) || tsToDate(last.at);
    var called = (lead.calls || []).some(function(c){ var d = tsToDate(c.at); return d && since && d > since; });
    return called ? null : { appt: last, since: since };
  }

  // Speichert die Termine eines Leads: gleicht zuerst das EFS ab (Termine eintragen/entfernen,
  // EH als Eigengeschäft buchen), danach wird der Lead gespeichert. extra = weitere Lead-Felder.
  function saveAppointments(docId, lead, list, extra){
    extra = extra || {};
    var deleted = ('deleted' in extra) ? extra.deleted : !!lead.deleted;
    var old = apptsOf(lead);
    function byId(arr, id){ for(var i = 0; i < arr.length; i++){ if(arr[i].id === id) return arr[i]; } return null; }
    var ids = [];
    old.concat(list).forEach(function(a){ if(ids.indexOf(a.id) === -1) ids.push(a.id); });
    var ops = [];
    ids.forEach(function(id){
      var o = byId(old, id), n = byId(list, id);
      var d = n ? tsToDate(n.at) : null, oD = o ? tsToDate(o.at) : null;
      var wantEfs = !!(n && d && !n.result && !deleted);
      var prevBooked = o ? (Number(o.booked) || 0) : 0;
      var newBooked = (n && n.result === 'abschluss') ? Math.round((Number(n.eh) || 0) * 100) / 100 : 0;
      var efsChanged = wantEfs
        ? !(o && o.efs && oD && oD.getTime() === d.getTime() && o.type === n.type)
        : !!(o && o.efs);
      var unitsDelta = Math.round((newBooked - prevBooked) * 100) / 100;
      var customerDelta = (newBooked > 0 ? 1 : 0) - (prevBooked > 0 ? 1 : 0);
      if(efsChanged || unitsDelta || customerDelta){
        ops.push({ leadId: efsKey(docId, id), unitsDelta: unitsDelta, customerDelta: customerDelta,
          termin: wantEfs ? { date: ymd(d), time: hm(d), label: lead.name || 'Lead', type: 'beratung' } : null });
      }
      if(n){ n.booked = newBooked; n.eh = newBooked; n.efs = wantEfs; }
    });
    var updates = {};
    Object.keys(extra).forEach(function(k){ updates[k] = extra[k]; });
    updates.appointments = list.map(function(a){
      return { id: a.id, type: a.type, at: a.at || null, result: a.result || null, eh: a.eh || 0, booked: a.booked || 0, efs: !!a.efs, resultAt: a.resultAt || null, remindedAt: a.remindedAt || null,
        calUid: a.calUid || null, meetUrl: a.meetUrl || null, dur: Number(a.dur) || 0, confirmedAt: a.confirmedAt || null };
    });
    if(lead.appointment) updates.appointment = firebase.firestore.FieldValue.delete();
    var step = Promise.resolve();
    if(ops.length){
      step = getEfsApi().then(function(api){
        return ops.reduce(function(p, op){ return p.then(function(){ return api.apply(op); }); }, Promise.resolve());
      });
    }
    return step.then(function(){ return db.collection('leads').doc(docId).update(updates); });
  }

  // ---- WhatsApp-Erinnerung (öffnet WhatsApp mit fertigem Text, Raphael schickt selbst ab) ----
  function waNumber(phone){
    var p = String(phone || '').replace(/[^\d+]/g, '');
    if(!p) return null;
    if(p.indexOf('+') === 0) p = p.slice(1);
    else if(p.indexOf('00') === 0) p = p.slice(2);
    else if(p.indexOf('0') === 0) p = '43' + p.slice(1);
    p = p.replace(/\D/g, '');
    return p.length >= 8 ? p : null;
  }
  // WhatsApp-Erinnerung (Tag vorher / am Tag): Link nochmal schicken, Vorfreude statt "Erinnerung"
  function waText(lead, a){
    var d = tsToDate(a.at);
    var diff = Math.round((dayStart(d) - dayStart(new Date())) / 864e5);
    var dateTxt = d.toLocaleDateString('de-AT', { weekday: 'long' }) + ', ' + pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.';
    var when = diff === 0 ? 'heute um ' + hm(d) + ' Uhr'
      : diff === 1 ? 'morgen um ' + hm(d) + ' Uhr'
      : 'am ' + dateTxt + ', um ' + hm(d) + ' Uhr';
    return 'Guten Tag ' + (lead.name || '') + ',\n' +
      (a.meetUrl ? 'hier nochmals der Link zu unserem Videocall: ' + a.meetUrl + '\n' : '') +
      (a.meetUrl ? 'Ich freue mich auf unser Gespräch ' : 'ich freue mich auf unser Gespräch ') + when + '.\n\n' +
      'Mit freundlichen Grüßen\nRaphael Frühwirth, flexo.kapital';
  }
  function waLink(lead, a){
    var n = waNumber(lead.phone);
    return n ? 'https://wa.me/' + n + '?text=' + encodeURIComponent(waText(lead, a)) : null;
  }
  // Erinnern sinnvoll für offene Termine, die noch nicht vorbei sind
  function canRemind(a){ var d = a && tsToDate(a.at); return !!(d && !a.result && d > new Date()); }
  function remindLinkHtml(lead, a, small){
    var url = waLink(lead, a);
    if(!url) return small ? '' : '<span class="wa-none">Keine Telefonnummer für WhatsApp</span>';
    var done = tsToDate(a.remindedAt);
    return '<a class="wa-btn' + (small ? ' small' : '') + (done ? ' done' : '') + '" href="' + url + '" target="_blank" rel="noopener" data-appt="' + escapeHtml(a.id) + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.5-.5-1-1.1-1.3-1.7-.1-.2 0-.4.1-.5l.4-.4.3-.5v-.5l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>' +
      (done ? 'Erinnert ' + (dayStart(done).getTime() === dayStart(new Date()).getTime() ? 'heute' : formatDay(done)) : (small ? 'Erinnern' : 'Per WhatsApp erinnern')) + '</a>';
  }
  // Nach dem Klick als "erinnert" markieren (ob wirklich gesendet wurde, sieht das Dashboard nicht)
  function markReminded(docId, apptId, field){
    var doc = allLeadDocs.filter(function(d){ return d.id === docId; })[0];
    if(!doc) return;
    var lead = doc.data();
    var list = apptsOf(lead).map(function(a){ if(a.id === apptId) a[field || 'remindedAt'] = tsNow(); return a; });
    saveAppointments(docId, lead, list).catch(function(err){ console.error('Erinnerung konnte nicht vermerkt werden:', err); });
  }
  function wireRemindLinks(container, docId){
    Array.prototype.forEach.call(container.querySelectorAll('.wa-btn'), function(a){
      a.addEventListener('click', function(e){ e.stopPropagation(); markReminded(docId, a.getAttribute('data-appt'), a.getAttribute('data-mark') || 'remindedAt'); });
    });
  }

  // ---- Cal.com (optional per Häkchen) + Bestätigung per WhatsApp mit Kalender-Link ----
  var apptNote = {};   // leadId -> {text, err, until}: Meldung im Termin-Bereich, überlebt Live-Updates
  function setApptNote(docId, text, isErr, ms){
    apptNote[docId] = { text: text, err: !!isErr, until: Date.now() + (ms || 8000) };
    var el = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"] + tr .appt-msg');
    if(el){ el.className = 'appt-msg' + (isErr ? ' err' : ''); el.textContent = text; }
  }
  function apptNoteHtml(docId){
    var n = apptNote[docId];
    if(!n || Date.now() > n.until) return '<div class="appt-msg" aria-live="polite"></div>';
    return '<div class="appt-msg' + (n.err ? ' err' : '') + '" aria-live="polite">' + escapeHtml(n.text) + '</div>';
  }
  function calApi(action, payload){
    var u = auth.currentUser;
    if(!u) return Promise.reject(new Error('Nicht angemeldet'));
    return u.getIdToken().then(function(tok){
      var body = { action: action };
      Object.keys(payload || {}).forEach(function(k){ body[k] = payload[k]; });
      return fetch('/api/cal', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify(body) });
    }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if(!r.ok || j.error) throw new Error(j.error || ('Fehler ' + r.status + (r.status === 404 ? ' (Worker noch nicht deployt?)' : '')));
        return j;
      });
    });
  }
  function freshLead(docId){ var d = allLeadDocs.filter(function(x){ return x.id === docId; })[0]; return d ? d.data() : null; }
  // wartet, bis ein gerade gespeicherter Termin im Live-Stand angekommen ist
  function waitForAppt(docId, apptId){
    return new Promise(function(resolve, reject){
      (function check(n){
        var l = freshLead(docId);
        if(l && apptsOf(l).some(function(a){ return a.id === apptId; })) return resolve(l);
        if(n <= 0) return reject(new Error('Termin nicht gefunden'));
        setTimeout(function(){ check(n - 1); }, 300);
      })(20);
    });
  }
  function patchAppt(docId, apptId, fields){
    return waitForAppt(docId, apptId).then(function(l){
      var list = apptsOf(l).map(function(a){ if(a.id === apptId) Object.keys(fields).forEach(function(k){ a[k] = fields[k]; }); return a; });
      return saveAppointments(docId, l, list);
    });
  }
  function calBook(docId, apptId){
    setApptNote(docId, 'Wird in Cal.com gebucht …');
    return waitForAppt(docId, apptId).then(function(l){
      var a = apptsOf(l).filter(function(x){ return x.id === apptId; })[0];
      if(!l.email) throw new Error('Für Cal.com braucht der Lead eine E-Mail-Adresse.');
      var n = waNumber(l.phone);
      return calApi('book', { type: a.type, topic: isPcTopic(l) ? 'polizzen' : '', start: tsToDate(a.at).toISOString(), name: l.name || '', email: l.email, phone: n ? '+' + n : '' });
    }).then(function(r){
      return patchAppt(docId, apptId, { calUid: r.uid, meetUrl: r.meetUrl || null, dur: r.dur || 0 }).then(function(){
        setApptNote(docId, 'In Cal.com gebucht ✓' + (r.meetUrl ? '' : ' (kein Videolink zurückbekommen, Ort der Terminart in Cal.com prüfen)'), !r.meetUrl);
      });
    }).catch(function(err){ setApptNote(docId, 'Cal.com: ' + (err.message || err), true, 15000); });
  }
  function calReschedule(docId, apptId, uid){
    setApptNote(docId, 'Wird in Cal.com verschoben …');
    return waitForAppt(docId, apptId).then(function(l){
      var a = apptsOf(l).filter(function(x){ return x.id === apptId; })[0];
      return calApi('reschedule', { uid: uid, start: tsToDate(a.at).toISOString() });
    }).then(function(r){
      return patchAppt(docId, apptId, { calUid: r.uid || uid, meetUrl: r.meetUrl || null, dur: r.dur || 0 }).then(function(){ setApptNote(docId, 'In Cal.com verschoben ✓'); });
    }).catch(function(err){ setApptNote(docId, 'Cal.com: ' + (err.message || err), true, 15000); });
  }
  function calCancel(docId, uid, reason){
    if(!uid) return Promise.resolve();
    setApptNote(docId, 'Wird in Cal.com abgesagt …');
    return calApi('cancel', { uid: uid, reason: reason || 'Termin abgesagt' }).then(function(){
      setApptNote(docId, 'In Cal.com abgesagt ✓');
    }).catch(function(err){ setApptNote(docId, 'Cal.com: ' + (err.message || err) + ' – bitte in Cal.com selbst absagen.', true, 15000); });
  }
  function calCheckboxHtml(lead, cls){
    if(!lead.email) return '<div class="appt-cal off">Cal.com: keine E-Mail-Adresse beim Lead</div>';
    return '<label class="appt-cal"><input type="checkbox" class="' + cls + '"> Videocall über Cal.com buchen</label>';
  }

  // Kalender-Datei-Link (ohne persönliche Daten) und Bestätigungstext
  function apptDuration(a){ return a.dur || 30; }
  // Polizzen-Check-Lead (Website oder manuell angelegt): erster Termin läuft als Polizzen-Check
  function isPcAppt(lead, a){ return isPcTopic(lead) && a.type !== 'beratung'; }
  function icsLink(a, lead){
    var d = tsToDate(a.at);
    return 'https://www.flexokapital.at/api/kalender?s=' + encodeURIComponent(d.toISOString()) + '&d=' + apptDuration(a) + '&t=' + (lead && isPcAppt(lead, a) ? 'pc' : a.type) +
      (a.meetUrl ? '&v=' + encodeURIComponent(a.meetUrl) : '');
  }
  function confirmText(lead, a){
    var d = tsToDate(a.at);
    var dateTxt = d.toLocaleDateString('de-AT', { weekday: 'long' }) + ', ' + pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.';
    var what = a.type === 'beratung' ? 'unsere Folgeberatung' : (isPcAppt(lead, a) ? 'unseren Termin zum Polizzen-Check' : 'unser Kennenlerngespräch');
    return 'Guten Tag ' + (lead.name || '') + ',\n' +
      'vielen Dank für das Gespräch. Hiermit bestätige ich ' + what + ' am ' + dateTxt + ', um ' + hm(d) + ' Uhr' + (a.meetUrl ? ' per Videocall' : '') + '.\n\n' +
      (a.meetUrl ? 'Link zum Videocall: ' + a.meetUrl + '\n' : '') +
      'Termin im Kalender speichern: ' + icsLink(a, lead) + '\n\n' +
      'Mit freundlichen Grüßen\nRaphael Frühwirth, flexo.kapital';
  }
  function confirmLinkHtml(lead, a){
    var n = waNumber(lead.phone);
    if(!n) return '';
    var done = tsToDate(a.confirmedAt);
    return '<a class="wa-btn confirm' + (done ? ' done' : '') + '" href="https://wa.me/' + n + '?text=' + encodeURIComponent(confirmText(lead, a)) +
      '" target="_blank" rel="noopener" data-appt="' + escapeHtml(a.id) + '" data-mark="confirmedAt">' + ICON_WA +
      (done ? 'Bestätigt ' + (dayStart(done).getTime() === dayStart(new Date()).getTime() ? 'heute' : formatDay(done)) : 'Bestätigung per WhatsApp') + '</a>';
  }
  function calStatusHtml(lead, a){
    if(a.calUid){
      return '<span class="cal-chip ok">Cal.com ✓</span>' + (a.meetUrl ? '<a class="cal-chip link" href="' + escapeHtml(a.meetUrl) + '" target="_blank" rel="noopener">Videocall öffnen</a>' : '');
    }
    return lead.email ? '<button type="button" class="cal-chip book appt-cal-btn">Videocall über Cal.com buchen</button>' : '';
  }

  function apptTypeOptions(sel){
    return Object.keys(APPT_TYPES).map(function(k){ return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + APPT_TYPES[k] + '</option>'; }).join('');
  }
  function buildApptHtml(lead, docId){
    var list = sortedAppts(lead);
    var open = openAppt(lead);
    var last = list.length ? list[list.length - 1] : null;
    var fu = followUpInfo(lead);
    var out = '<div class="appt-block' + (pendingApptId === docId && !open ? ' needs-date' : '') + '"><div class="label-sm">Termine' +
      (fu ? '<span class="appt-sync bad">Nachfassen: ' + (fu.appt.result === 'noshow' ? 'nicht erschienen' : 'abgesagt') + '</span>' : '') + '</div>';
    var closed = list.filter(function(a){ return !open || a.id !== open.id; });
    if(closed.length){
      out += '<ul class="appt-history">';
      closed.forEach(function(a){
        var d = tsToDate(a.at);
        out += '<li><span class="ah-type">' + APPT_TYPES[a.type] + '</span>' +
          '<span class="ah-when">' + (d ? formatDay(d) + ' · ' + hm(d) : 'ohne Datum') + '</span>' +
          '<span class="ah-res tone-' + (RESULT_TONE[a.result] || 'open') + '">' + escapeHtml(RESULT_LABEL[a.result] || 'offen') +
          (a.result === 'abschluss' ? ' · ' + fmtEh(a.booked) + ' EH' : '') + '</span>' +
          (last && a.id === last.id && a.result ? '<button type="button" class="appt-reset" data-appt="' + escapeHtml(a.id) + '">Zurücksetzen</button>' : '') + '</li>';
      });
      out += '</ul>';
    }
    if(open){
      var d = tsToDate(open.at), past = d <= new Date();
      out += '<div class="appt-open" data-appt="' + escapeHtml(open.id) + '">' +
        '<div class="appt-row"><select class="appt-type" title="Terminart">' + apptTypeOptions(open.type) + '</select>' +
        '<input type="datetime-local" class="appt-at" value="' + toLocalInput(d) + '">' +
        '<button type="button" class="btn ghost appt-save-btn">Ändern</button>' +
        '<button type="button" class="appt-del">Termin löschen</button>' +
        (open.efs ? '<span class="appt-sync ok">im EFS eingetragen</span>' : '') + '</div>' +
        '<div class="appt-remind">' + (canRemind(open) ? confirmLinkHtml(lead, open) + remindLinkHtml(lead, open, false) : '') + calStatusHtml(lead, open) + '</div>' +
        '<div class="appt-result"><span class="appt-q' + (past ? ' due' : '') + '">Wie lief ' + (open.type === 'beratung' ? 'die Folgeberatung' : 'das Kennenlerngespräch') + '?</span>' +
        APPT_RESULTS[open.type].map(function(r){ return '<button type="button" class="outcome-btn appt-res" data-res="' + r[0] + '">' + r[1] + '</button>'; }).join('') + '</div>' +
        '<div class="appt-sub appt-eh-row" hidden><input type="text" class="appt-eh" inputmode="decimal" autocomplete="off" placeholder="z. B. 4,5"><span>EH</span>' +
          '<button type="button" class="btn appt-eh-btn">Abschluss speichern</button></div>' +
        '<div class="appt-sub appt-next-row" hidden><span class="appt-sub-lbl">Folgeberatung am</span><input type="datetime-local" class="appt-next-at">' +
          '<button type="button" class="btn appt-next-btn">Beratung speichern</button>' + calCheckboxHtml(lead, 'appt-cal-next') + '</div>' +
        '</div>';
    } else {
      // Hat schon ein Gespräch stattgefunden, ist der nächste Termin eine Folgeberatung
      var hadBeratung = list.some(function(a){ return a.result === 'beratung' || a.result === 'abschluss' || a.result === 'kein_abschluss' || a.result === 'kein_interesse'; });
      out += '<div class="appt-new"><div class="appt-row"><select class="appt-type" title="Terminart">' + apptTypeOptions(hadBeratung ? 'beratung' : 'erst') + '</select>' +
        '<input type="datetime-local" class="appt-at"><button type="button" class="btn appt-add-btn">Termin speichern</button></div>' +
        calCheckboxHtml(lead, 'appt-cal-cb') +
        (pendingApptId === docId ? '<div class="appt-hint">' + (justCreatedId === docId
          ? '<b>Lead angelegt ✓</b> Jetzt Datum und Uhrzeit eintragen und „Termin speichern“. Der Termin kommt ins EFS-Dashboard' + (lead.email ? ', mit Häkchen auch in Cal.com' + (isPcTopic(lead) ? ' (Terminart Polizzen-Check)' : '') : '') + '. Steht noch keiner fest, einfach zuklappen.'
          : 'Datum und Uhrzeit eintragen. Danach wird der Status auf „Termin vereinbart“ gesetzt und der Termin im EFS-Dashboard eingetragen.') + '</div>' : '') +
        '</div>';
    }
    out += apptNoteHtml(docId) + '</div>';
    return out;
  }

  function buildTodosHtml(lead){
    var todos = lead.todos || [];
    var out = '<div class="todo-block"><div class="label-sm">To-dos</div><ul class="todo-list">';
    if(todos.length === 0){ out += '<li class="todo-empty">Keine To-dos.</li>'; }
    todos.forEach(function(t){
      out += '<li class="todo-item' + (t.done ? ' done' : '') + '" data-todo-id="' + escapeHtml(t.id) + '">' +
        '<label><input type="checkbox" class="todo-check"' + (t.done ? ' checked' : '') + '><span>' + escapeHtml(t.text) + '</span>' +
          (todoDue(t) ? '<em class="todo-due' + (isTodoOverdue(t) ? ' overdue' : '') + '" title="Erinnerung">' + formatDueFull(todoDue(t)) + '</em>' : '') + '</label>' +
        '<button type="button" class="todo-del" title="To-do löschen">&times;</button></li>';
    });
    out += '</ul><div class="todo-hint">Datum und Uhrzeit sind optional. Wenn gesetzt, bekommst du zu dem Zeitpunkt eine Mitteilung aufs Handy.</div><div class="todo-add"><input type="text" class="todo-input" placeholder="Neues To-do, z. B. Angebot rechnen&hellip;" maxlength="200">' +
      '<input type="datetime-local" class="todo-due-input" title="Erinnerung (optional)">' +
      '<button type="button" class="btn ghost todo-add-btn">Hinzufügen</button></div></div>';
    return out;
  }

  var justAddedCall = null;   // Lead, bei dem gerade ein Anruf angelegt wurde (neuester Anruf wird kurz hervorgehoben)
  var editingContactId = null; // Lead, dessen Kontaktdaten gerade bearbeitet werden
  var noteSavedAt = {};       // leadId -> Zeitpunkt der letzten automatischen Notiz-Speicherung
  var CALL_OUTCOMES = [['nicht_abgehoben', 'Nicht abgehoben'], ['abgehoben', 'Abgehoben'], ['termin', 'Termin vereinbart'], ['kein_interesse', 'Kein Interesse']];

  function buildCallsHtml(lead, docId){
    var calls = lead.calls || [];
    var cb = callbackInfo(lead), cbHint = '';
    if(cb && cb.maxed){ cbHint = '<span class="callback-hint">' + MAX_CALLS + ' Anrufe ohne Erfolg, keine weitere Erinnerung</span>'; }
    else if(!cb && calls.length && wasReached(lead)){ cbHint = '<span class="callback-hint">Erreicht, keine Anruf-Erinnerung mehr</span>'; }
    else if(cb){ cbHint = '<span class="callback-hint' + (cb.isDue ? ' due' : '') + '">' + (cb.isDue ? 'Anruf ' + cb.next + ' von ' + MAX_CALLS + ' fällig' : 'Nächster Anruf ab ' + formatDay(cb.due)) + '</span>'; }
    var out = '<div class="calls-block"><div class="label-sm">Anrufe (' + calls.length + ')' + cbHint + '</div><div class="calls-list">';
    if(calls.length === 0){
      out += '<div class="calls-empty">Noch keine Anrufe erfasst. Oben auf „Anruf erfassen“ tippen.</div>';
    }
    // neuester Anruf oben
    for(var idx = calls.length - 1; idx >= 0; idx--){
      var call = calls[idx];
      out += '<div class="call-item' + (justAddedCall === docId && idx === calls.length - 1 ? ' is-new' : '') + '" data-call-index="' + idx + '">' +
        '<div class="call-top"><span class="call-date">' + formatDate(call.at) + '</span>' +
        '<div class="call-outcomes">' + CALL_OUTCOMES.map(function(o){
          return '<button type="button" class="outcome-btn' + (call.outcome === o[0] ? ' active' : '') + '" data-outcome="' + o[0] + '">' + o[1] + '</button>';
        }).join('') + '</div>' +
        '<button type="button" class="call-delete-btn" title="Anruf löschen" aria-label="Anruf löschen">&times;</button></div>' +
        '<textarea class="call-note-textarea" rows="1" placeholder="Notiz zum Anruf …">' + escapeHtml(call.note || '') + '</textarea>' +
        '</div>';
    }
    out += '</div></div>';
    return out;
  }

  // Name: immer "Vorname Nachname", der Nachname hervorgehoben. Ältere Leads haben nur ein Namensfeld.
  function leadNameHtml(lead){
    var first = (lead.vorname || '').trim(), last = (lead.nachname || '').trim();
    if(!first && !last) return escapeHtml(lead.name || '–');
    return (first ? '<span class="nm-first">' + escapeHtml(first) + '</span> ' : '') +
      (last ? '<span class="nm-last">' + escapeHtml(last) + '</span>' : '');
  }

  var ANSWER_FIELD_ORDER = ['anrede', 'alter', 'vorhaben', 'anliegen', 'vertragsart', 'seit', 'ablauf', 'kest', 'ziel', 'art', 'einmalbetrag', 'sparrate', 'groessenordnung', 'zeithorizont', 'erfahrung', 'erfahrung_mit', 'bestehend', 'entscheidung', 'timing']; // 'bestehend' only on older leads
  var ANSWER_LABELS = { anrede: 'Anrede', vorhaben: 'Vorhaben', kest: 'Ohne KESt?', ziel: 'Ziel', art: 'Art', einmalbetrag: 'Einmalbetrag', sparrate: 'Sparrate', groessenordnung: 'Größenordnung',
    zeithorizont: 'Zeithorizont', erfahrung: 'Erfahrung', erfahrung_mit: 'Erfahrung mit', alter: 'Alter', bestehend: 'Bestehendes', entscheidung: 'Entscheidung', timing: 'Timing',
    anliegen: 'Anliegen', vertragsart: 'Vertragsart', seit: 'Läuft seit', ablauf: 'Läuft aus' };
  // Polizzen-Check (ab 6.12.2026): eigene Quelle neben Fragebogen und Kontaktformular
  var SRC_POLIZZEN = 'polizzen_check';
  function isPolizzen(lead){ return lead.source === SRC_POLIZZEN; }
  // Manuell angelegt (ab 9.12.2026): source 'manuell', thema 'polizzen_check' oder 'kapitalanlage'.
  // Zählt nie als Anzeigen-Lead (keine Zuordnung, nicht in Trichter/Lead-Qualität "Alle Quellen").
  var SRC_MANUELL = 'manuell';
  function isManual(lead){ return lead.source === SRC_MANUELL; }
  function isPcTopic(lead){ return isPolizzen(lead) || (isManual(lead) && lead.thema === SRC_POLIZZEN); }
  function manualTopicLabel(lead){ return lead.thema === SRC_POLIZZEN ? 'Polizzen-Check' : 'Kapitalanlage'; }
  function answerText(val){
    if(Array.isArray(val)) return val.map(answerText).filter(Boolean).join(', ');
    if(val && typeof val === 'object') return ('label' in val) ? String(val.label) : '';
    return (val === undefined || val === null) ? '' : String(val);
  }
  var ICON_PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>';
  var ICON_MAIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';
  var ICON_WA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.5-.5-1-1.1-1.3-1.7-.1-.2 0-.4.1-.5l.4-.4.3-.5v-.5l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';

  var ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  // Vor-/Nachname für das Bearbeiten-Formular (ältere Leads haben nur "name")
  function contactNameParts(lead){
    var first = (lead.vorname || '').trim(), last = (lead.nachname || '').trim();
    if(first || last) return { first: first, last: last };
    var parts = String(lead.name || '').trim().split(/\s+/).filter(Boolean);
    if(parts.length < 2) return { first: parts[0] || '', last: '' };
    return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
  }

  // Detailansicht eines Leads: Kopf (Kontakt + Schnellaktionen), links Verlauf (Termine, Anrufe, To-dos),
  // rechts Profil (Fragebogen, Nachricht, interne Notiz). Am Handy einspaltig.
  function buildDetailHtml(lead, viewingTrashView, docId){
    var isFunnel = lead.source === 'erstgespraech_funnel';
    var meta = [isFunnel ? 'Fragebogen' : (isPolizzen(lead) ? 'Polizzen-Check' : (isManual(lead) ? 'Manuell angelegt' : 'Kontaktformular'))];
    if(isManual(lead)) meta.push(manualTopicLabel(lead));
    if(isPolizzen(lead)){
      var atP = leadAttribution[docId];
      meta.push(atP ? (atP.ad ? 'Anzeige: ' + atP.ad : (atP.src ? 'Quelle: ' + atP.src : 'ohne Anzeige')) : 'Anzeige unbekannt');
    }
    if(isFunnel){
      var at = leadAttribution[docId];
      meta.push(at ? (at.ad ? 'Anzeige: ' + at.ad : (at.src ? 'Quelle: ' + at.src : 'ohne Anzeige')) : 'Anzeige unbekannt');
      if(lead.abVariant) meta.push('Test-Variante ' + lead.abVariant + (lead.abVariant === 'B' ? ' (Kontakt zuerst)' : ''));
      if(lead.resultShown) meta.push('Ergebnis gezeigt: ' + (lead.resultShown === 'passt' ? '„passt“' : 'neutral (unter 15 Jahre)'));
    }
    meta.push((isManual(lead) ? 'angelegt ' : 'eingegangen ') + formatDate(lead.createdAt));
    var wa = waNumber(lead.phone);
    var contactHtml;
    if(editingContactId === docId && !viewingTrashView){
      var cn = contactNameParts(lead);
      contactHtml = '<div class="ld-edit">' +
        '<div class="ld-edit-grid">' +
          '<label>Vorname<input type="text" class="ce-first" autocomplete="off" value="' + escapeHtml(cn.first) + '"></label>' +
          '<label>Nachname<input type="text" class="ce-last" autocomplete="off" value="' + escapeHtml(cn.last) + '"></label>' +
          '<label>Telefon<input type="tel" class="ce-phone" autocomplete="off" value="' + escapeHtml(lead.phone || '') + '"></label>' +
          '<label>E-Mail<input type="email" class="ce-email" autocomplete="off" value="' + escapeHtml(lead.email || '') + '"></label>' +
          (isManual(lead) ? '<label>Worum geht\'s?<select class="ce-thema">' + optHtml('polizzen_check', 'Polizzen-Check') + optHtml('kapitalanlage', 'Kapitalanlage') + '</select></label>' : '') +
        '</div>' +
        (lead.originalContact ? '<div class="ld-edit-orig">Ursprünglich angegeben: ' + escapeHtml([lead.originalContact.name, lead.originalContact.phone, lead.originalContact.email].filter(Boolean).join(' · ')) + '</div>' : '') +
        '<div class="ld-edit-actions"><button type="button" class="btn ce-save">Speichern</button><button type="button" class="btn ghost ce-cancel">Abbrechen</button><span class="ce-msg"></span></div>' +
      '</div>';
    } else {
      contactHtml = '<div class="ld-contact">' +
        (lead.phone ? '<a class="ld-chip" href="tel:' + escapeHtml(String(lead.phone).replace(/[^\d+]/g, '')) + '">' + ICON_PHONE + escapeHtml(lead.phone) + '</a>' : '') +
        (wa ? '<a class="ld-chip wa" href="https://wa.me/' + wa + '" target="_blank" rel="noopener">' + ICON_WA + 'WhatsApp</a>' : '') +
        (lead.email ? '<a class="ld-chip" href="mailto:' + escapeHtml(lead.email) + '">' + ICON_MAIL + escapeHtml(lead.email) + '</a>' : '') +
        (viewingTrashView ? '' : '<button type="button" class="ld-chip ld-edit-contact" title="Name, Telefon oder E-Mail korrigieren">' + ICON_EDIT + 'Bearbeiten</button>') +
      '</div>';
    }
    var head = '<div class="ld-head"><div class="ld-meta">' + meta.map(escapeHtml).join(' · ') + '</div>' +
      contactHtml +
      (viewingTrashView ? '' : '<div class="ld-actions"><button type="button" class="btn call-add-btn">+ Anruf<span class="ld-hide-m"> erfassen</span></button>' +
        '<button type="button" class="btn ghost ld-go-appt">Termin</button><button type="button" class="btn ghost ld-go-todo">To-do</button></div>') +
      '</div>';

    var answers = '';
    if(lead.answers && typeof lead.answers === 'object'){
      var answerKeys = Object.keys(lead.answers).filter(function(key){ return key.indexOf('_') !== 0; }); // _name/_email/_phone sind schon in den Spalten
      var orderedKeys = ANSWER_FIELD_ORDER.filter(function(key){ return answerKeys.indexOf(key) !== -1; });
      var extraKeys = answerKeys.filter(function(key){ return ANSWER_FIELD_ORDER.indexOf(key) === -1; }).sort();
      answers = orderedKeys.concat(extraKeys).map(function(key){
        var t = answerText(lead.answers[key]);
        return t ? '<div class="ld-kv"><dt>' + escapeHtml(ANSWER_LABELS[key] || key) + '</dt><dd>' + escapeHtml(t) + '</dd></div>' : '';
      }).join('');
    }
    if(!answers && lead.answersPending){
      answers = '<div class="ld-kv"><dt>Fragen</dt><dd>Nach den Kontaktdaten (noch) nicht beantwortet</dd></div>';
    } else if(answers && lead.answersPending && (lead.funnelVersion === 'v5' || lead.funnelVersion === 'pc2')){
      answers += '<div class="ld-kv"><dt>Fragen</dt><dd>Nicht fertig beantwortet</dd></div>';
    }
    var savedRecently = noteSavedAt[docId] && Date.now() - noteSavedAt[docId] < 2500;
    var side = '<aside class="ld-side">' +
      (answers ? '<section class="ld-card"><div class="label-sm">' + (isPolizzen(lead) ? 'Polizzen-Check' : 'Fragebogen') + '</div><dl class="ld-answers">' + answers + '</dl></section>' : '') +
      (lead.message && !isFunnel ? '<section class="ld-card"><div class="label-sm">Nachricht</div><p class="ld-text">' + escapeHtml(lead.message) + '</p></section>' : '') +
      (lead.visitorNote ? '<section class="ld-card"><div class="label-sm">Notiz vom Interessenten</div><p class="ld-text">' + escapeHtml(lead.visitorNote) + '</p></section>' : '') +
      '<section class="ld-card note-block"><div class="label-sm">Interne Notiz<span class="note-saved' + (savedRecently ? ' show' : '') + '">Gespeichert &check;</span></div>' +
        '<textarea class="note-textarea" placeholder="Notiz zu diesem Lead, wird automatisch gespeichert …">' + escapeHtml(lead.advisorNote || '') + '</textarea></section>' +
      '</aside>';
    var main = '<div class="ld-main">' + (viewingTrashView ? '' : buildApptHtml(lead, docId)) + buildCallsHtml(lead, docId) + buildTodosHtml(lead) + '</div>';
    return '<div class="ld">' + head + '<div class="ld-cols">' + main + side + '</div>' +
      '<div class="detail-footer">' + (viewingTrashView
        ? '<button type="button" class="btn ghost restore-btn">Lead wiederherstellen</button>'
        : '<button type="button" class="btn ghost delete-lead-btn">Lead löschen</button>') + '</div></div>';
  }

  function computeStats(docs){
    var activeDocs = docs.filter(function(doc){ return !doc.data().deleted; });
    var total = activeDocs.length;
    var funnelCount = 0, kontaktCount = 0, weekCount = 0;
    var weekAgo = Date.now() - 7*24*60*60*1000;
    activeDocs.forEach(function(doc){
      var lead = doc.data();
      if(lead.source === 'erstgespraech_funnel') funnelCount++; else if(!isManual(lead)) kontaktCount++;
      if(lead.createdAt && lead.createdAt.toDate && lead.createdAt.toDate().getTime() > weekAgo) weekCount++;
    });
    document.getElementById('statTotal').textContent = total;
    document.getElementById('statWeek').textContent = weekCount;
    document.getElementById('statFunnel').textContent = funnelCount;
    document.getElementById('statKontakt').textContent = kontaktCount;
  }

  function matchesFilters(lead, docId){
    if(pcOnly && !isPcTopic(lead)) return false;
    var statusVal = statusFilter.value;
    if(statusVal !== 'alle' && (lead.status || '') !== statusVal) return false;

    var sourceVal = sourceFilter.value;
    if(sourceVal !== 'alle'){
      var isFunnel = lead.source === 'erstgespraech_funnel';
      if(sourceVal === 'erstgespraech_funnel' && !isFunnel) return false;
      if(sourceVal === SRC_POLIZZEN && !isPolizzen(lead)) return false;
      if(sourceVal === 'kontakt' && (isFunnel || isPolizzen(lead) || isManual(lead))) return false;
      if(sourceVal === SRC_MANUELL && !isManual(lead)) return false;
      if(isAdFilter(sourceVal)){
        var at = (isFunnel || isPolizzen(lead)) ? leadAttribution[docId] : null;
        if(!at || !adFilterMatches(sourceVal, at.ad)) return false;
      }
    }

    var term = searchInput.value.trim().toLowerCase();
    if(term){
      var hay = [lead.name, lead.email, lead.phone].map(function(v){ return (v || '').toLowerCase(); }).join(' ');
      // Telefonnummer auch ohne Leerzeichen/Vorwahl finden (z. B. "0660123" findet "+43 660 123…")
      var digits = term.replace(/\D/g, '');
      var phoneDigits = String(lead.phone || '').replace(/\D/g, '');
      var phoneHit = digits.length >= 4 && (phoneDigits.indexOf(digits) !== -1 || phoneDigits.indexOf(digits.replace(/^0/, '')) !== -1);
      if(hay.indexOf(term) === -1 && !phoneHit) return false;
    }

    // Eingangsdatum von/bis
    var range = dateRange();
    if(range.from || range.to){
      var c = tsToDate(lead.createdAt);
      if(!c) return false;
      if(range.from && c < range.from) return false;
      if(range.to && c > range.to) return false;
    }
    return true;
  }

  // ---- Zeitraum-Filter (Eingang der Leads) ----
  var dateFilter = document.getElementById('dateFilter');
  var dateFrom = document.getElementById('dateFrom');
  var dateTo = document.getElementById('dateTo');
  var dateReset = document.getElementById('dateReset');
  function dateRange(){
    return {
      from: dateFrom.value ? new Date(dateFrom.value + 'T00:00:00') : null,
      to: dateTo.value ? new Date(dateTo.value + 'T23:59:59.999') : null
    };
  }
  function presetDates(key){
    var t = dayStart(new Date());
    var add = function(d, n){ var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; };
    var monday = add(t, -((t.getDay() + 6) % 7));
    switch(key){
      case 'heute': return [t, t];
      case 'gestern': return [add(t, -1), add(t, -1)];
      case '7tage': return [add(t, -6), t];
      case 'dieseWoche': return [monday, t];
      case 'letzteWoche': return [add(monday, -7), add(monday, -1)];
      case 'dieserMonat': return [new Date(t.getFullYear(), t.getMonth(), 1), t];
      case 'letzterMonat': return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)];
      default: return null;
    }
  }
  function refreshDateReset(){ dateReset.hidden = !dateFrom.value && !dateTo.value; }
  dateFilter.addEventListener('change', function(){
    var r = presetDates(dateFilter.value);
    if(dateFilter.value === 'alle'){ dateFrom.value = ''; dateTo.value = ''; }
    else if(r){ dateFrom.value = ymd(r[0]); dateTo.value = ymd(r[1]); }
    else if(dateFilter.value === 'eigen' && !dateFrom.value){ dateFrom.focus(); }
    refreshDateReset();
    renderTable(allLeadDocs);
  });
  [dateFrom, dateTo].forEach(function(inp){
    inp.addEventListener('change', function(){
      dateFilter.value = (dateFrom.value || dateTo.value) ? 'eigen' : 'alle';
      refreshDateReset();
      renderTable(allLeadDocs);
    });
  });
  dateReset.addEventListener('click', function(){
    dateFrom.value = ''; dateTo.value = ''; dateFilter.value = 'alle';
    refreshDateReset();
    renderTable(allLeadDocs);
  });

  function renderTable(docs){
    var activeDocs = docs.filter(function(doc){ return !doc.data().deleted; });
    var deletedDocs = docs.filter(function(doc){ return !!doc.data().deleted; });
    var baseDocs = viewingTrash ? deletedDocs : activeDocs;
    var filtered = baseDocs.filter(function(doc){ return matchesFilters(doc.data(), doc.id); });
    // Feld, in dem gerade getippt wird, merken, damit ein Live-Update nichts überschreibt
    var keep = null;
    try{
      var ae = document.activeElement;
      // Datumsfeld (js/datum-at.js): Anzeige-Feld oder offener Kalender → das eigentliche Feld merken
      var dtOwner = window.flexoDatum && window.flexoDatum.ownerOf(ae);
      if(dtOwner) ae = dtOwner;
      if(ae && leadsBody.contains(ae) && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && ae.type !== 'checkbox'))){
        var dRow = ae.closest('tr.detail-row'), lRow = dRow && dRow.previousElementSibling;
        var holder = ae.closest('[data-call-index]');
        var sel = null; try{ sel = [ae.selectionStart, ae.selectionEnd]; }catch(_){}
        keep = { id: lRow && lRow.getAttribute('data-id'), cls: (ae.className || '').split(' ')[0], idx: holder ? holder.getAttribute('data-call-index') : null, value: ae.value, sel: sel };
      }
    }catch(_){ keep = null; }
    leadsBody.innerHTML = '';
    emptyState.hidden = filtered.length > 0;
    if(viewingTrash){
      emptyState.textContent = deletedDocs.length === 0 ? 'Der Papierkorb ist leer.' : 'Keine gelöschten Leads passen zu diesem Filter.';
    } else {
      emptyState.textContent = activeDocs.length === 0 ? 'Noch keine Leads eingegangen.'
        : (pcOnly && !activeDocs.some(function(d){ return isPcTopic(d.data()); }) ? 'Noch keine Anfragen zum Polizzen-Check.' : 'Keine Leads passen zu diesem Filter.');
    }

    filtered.forEach(function(doc){
      var lead = doc.data();
      var docId = doc.id;
      var isFunnel = lead.source === 'erstgespraech_funnel';

      var tr = document.createElement('tr');
      tr.className = 'lead-row' + (expandedLeadId === docId ? ' is-open' : '');
      tr.setAttribute('data-id', docId);
      var todoN = openTodoCount(lead), cbRow = callbackInfo(lead);
      var marks = (lead.advisorNote ? '<span class="has-note-dot" title="Notiz vorhanden"></span>' : '') +
        (todoN ? '<span class="has-todo' + ((lead.todos || []).some(isTodoOverdue) ? ' overdue' : '') + '" title="Offene To-dos">' + todoN + '</span>' : '') +
        (cbRow && cbRow.isDue && !viewingTrash ? '<span class="callback-badge" title="Rückruf fällig">Anrufen</span>' : '') +
        (function(){
          if(viewingTrash) return '';
          if(followUpInfo(lead)) return '<span class="appt-badge due" title="Termin nicht stattgefunden, nachfassen">Nachfassen</span>';
          var o = openAppt(lead);
          if(!o) return '';
          var d = tsToDate(o.at);
          if(d <= new Date()) return '<span class="appt-badge due" title="Termin vorbei, Ergebnis eintragen">Ergebnis offen</span>';
          return '<span class="appt-badge' + (o.type === 'beratung' ? ' beratung' : '') + '" title="' + APPT_TYPES[o.type] + '">' + (o.type === 'beratung' ? 'Beratung · ' : '') + formatApptWhen(d) + '</span>';
        })();
      tr.innerHTML =
        '<td>' + formatDate(lead.createdAt) + '</td>' +
        '<td>' + (isManual(lead)
          ? '<span class="badge manual ' + (isPcTopic(lead) ? 'polizzen' : 'funnel') + '" title="Manuell angelegt">' + ICON_EDIT + manualTopicLabel(lead) + '</span>'
          : '<span class="badge ' + (isFunnel ? 'funnel' : (isPolizzen(lead) ? 'polizzen' : 'kontakt')) + '">' + (isFunnel ? 'Fragebogen' : (isPolizzen(lead) ? 'Polizzen-Check' : 'Kontakt')) + '</span>') + '</td>' +
        '<td class="cell-name">' + leadNameHtml(lead) + marks + '</td>' +
        '<td class="cell-mail">' + escapeHtml(lead.email || '–') + '</td>' +
        '<td>' + escapeHtml(lead.phone || '–') + '</td>' +
        '<td class="cell-note">' + escapeHtml(lead.message || '–') + '</td>' +
        '<td class="call-count-badge">' + ((lead.calls || []).length) + '</td>';

      var statusTd = document.createElement('td');
      var statusSelect = document.createElement('select');
      statusSelect.className = 'status-select';
      Object.keys(STATUS_META).forEach(function(key){
        var opt = document.createElement('option');
        opt.value = key;
        opt.textContent = STATUS_META[key].label;
        statusSelect.appendChild(opt);
      });
      statusSelect.value = lead.status || '';
      applyStatusStyle(statusSelect, statusSelect.value);
      statusSelect.addEventListener('click', function(e){ e.stopPropagation(); });
      statusSelect.addEventListener('change', function(e){
        e.stopPropagation();
        var newVal = statusSelect.value;
        var oldVal = lead.status || '';
        // "Termin vereinbart" nur mit Datum und Uhrzeit
        if(newVal === 'termin' && !openAppt(lead)){
          statusSelect.value = oldVal;
          applyStatusStyle(statusSelect, oldVal);
          pendingApptId = docId; expandedLeadId = docId; scrollToLeadId = docId;
          renderTable(allLeadDocs);
          var inp = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"]');
          inp = inp && inp.nextElementSibling && inp.nextElementSibling.querySelector('.appt-new .appt-at');
          if(inp) setTimeout(function(){ inp.focus(); }, 350);
          return;
        }
        applyStatusStyle(statusSelect, newVal);
        var job, opn = openAppt(lead);
        if(newVal !== 'termin' && opn){
          // offener Termin: beim Wegwechseln löschen (auch aus dem EFS), erledigte Termine bleiben im Verlauf
          var od = tsToDate(opn.at);
          if(!confirm('Der offene Termin (' + APPT_TYPES[opn.type] + ', ' + formatDay(od) + ' · ' + hm(od) + ') wird gelöscht. Fortfahren?')){
            statusSelect.value = oldVal; applyStatusStyle(statusSelect, oldVal);
            return;
          }
          job = saveAppointments(docId, lead, apptsOf(lead).filter(function(a){ return a.id !== opn.id; }), { status: newVal });
          if(opn.calUid) job = job.then(function(){ return calCancel(docId, opn.calUid, 'Termin entfällt'); });
        } else {
          job = db.collection('leads').doc(docId).update({ status: newVal });
        }
        statusSelect.disabled = true;
        job.catch(function(err){
          console.error('Status konnte nicht gespeichert werden:', err);
          alert('Status konnte nicht gespeichert werden: ' + (err && err.message || err));
          statusSelect.value = oldVal; applyStatusStyle(statusSelect, oldVal);
        }).then(function(){ statusSelect.disabled = false; });
      });
      statusTd.appendChild(statusSelect);
      tr.appendChild(statusTd);

      var detailTr = document.createElement('tr');
      detailTr.className = expandedLeadId === docId ? 'detail-row is-open' : 'detail-row closed';
      var detailTd = document.createElement('td');
      detailTd.colSpan = 8;
      detailTd.innerHTML = buildDetailHtml(lead, viewingTrash, docId);
      detailTr.appendChild(detailTd);

      tr.addEventListener('click', function(){ toggleLead(docId); });

      leadsBody.appendChild(tr);
      leadsBody.appendChild(detailTr);

      // Interne Notiz: speichert automatisch (kurz nach dem Tippen und beim Verlassen des Felds)
      var noteTextarea = detailTd.querySelector('.note-textarea');
      if(noteTextarea){
        noteTextarea.addEventListener('click', function(e){ e.stopPropagation(); });
        var noteTimer = null;
        var saveNote = function(){
          clearTimeout(noteTimer);
          var text = noteTextarea.value;
          if((lead.advisorNote || '') === text) return;
          db.collection('leads').doc(docId).update({ advisorNote: text }).then(function(){
            noteSavedAt[docId] = Date.now();
            var lbl = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"] + tr .note-saved');
            if(lbl) lbl.classList.add('show');
            setTimeout(function(){
              var l2 = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"] + tr .note-saved');
              if(l2) l2.classList.remove('show');
            }, 2500);
          }).catch(function(err){ console.error('Notiz konnte nicht gespeichert werden:', err); });
        };
        noteTextarea.addEventListener('input', function(){ clearTimeout(noteTimer); noteTimer = setTimeout(saveNote, 1200); });
        noteTextarea.addEventListener('blur', saveNote);
      }

      // Schnellaktionen im Kopf: zum Termin- bzw. To-do-Feld springen
      var focusField = function(sel){
        var el = detailTd.querySelector(sel);
        if(!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(function(){ el.focus({ preventScroll: true }); }, 350);
      };
      var goAppt = detailTd.querySelector('.ld-go-appt');
      if(goAppt) goAppt.addEventListener('click', function(e){ e.stopPropagation(); focusField('.appt-new .appt-at, .appt-open .appt-at'); });
      var goTodo = detailTd.querySelector('.ld-go-todo');
      if(goTodo) goTodo.addEventListener('click', function(e){ e.stopPropagation(); focusField('.todo-input'); });
      Array.prototype.forEach.call(detailTd.querySelectorAll('.ld-chip'), function(a){ a.addEventListener('click', function(e){ e.stopPropagation(); }); });

      // Kontaktdaten bearbeiten (z. B. falsch eingegebene Telefonnummer)
      var editContactBtn = detailTd.querySelector('.ld-edit-contact');
      if(editContactBtn) editContactBtn.addEventListener('click', function(e){
        e.stopPropagation();
        editingContactId = docId;
        renderTable(allLeadDocs);
        var f = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"] + tr .ce-phone');
        if(f) f.focus();
      });
      var editBox = detailTd.querySelector('.ld-edit');
      if(editBox){
        editBox.addEventListener('click', function(e){ e.stopPropagation(); });
        var ceMsg = editBox.querySelector('.ce-msg');
        editBox.querySelector('.ce-cancel').addEventListener('click', function(){ editingContactId = null; renderTable(allLeadDocs); });
        var ceSave = editBox.querySelector('.ce-save');
        var ceThema = editBox.querySelector('.ce-thema');
        if(ceThema) ceThema.value = lead.thema === SRC_POLIZZEN ? SRC_POLIZZEN : 'kapitalanlage';
        var doSave = function(){
          var first = editBox.querySelector('.ce-first').value.trim();
          var last = editBox.querySelector('.ce-last').value.trim();
          var phone = editBox.querySelector('.ce-phone').value.trim();
          var email = editBox.querySelector('.ce-email').value.trim();
          if(!first && !last){ ceMsg.textContent = 'Bitte einen Namen eingeben.'; return; }
          if(!phone && !email){ ceMsg.textContent = 'Bitte Telefon oder E-Mail eingeben.'; return; }
          if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ ceMsg.textContent = 'Die E-Mail-Adresse sieht nicht gültig aus.'; return; }
          if(phone && phone.replace(/\D/g, '').length < 6){ ceMsg.textContent = 'Die Telefonnummer ist zu kurz.'; return; }
          var updates = { vorname: first, nachname: last, name: (first + ' ' + last).trim(), phone: phone, email: email,
            contactEditedAt: firebase.firestore.FieldValue.serverTimestamp() };
          if(ceThema) updates.thema = ceThema.value;
          // Ursprüngliche Angaben einmalig aufheben, damit nachvollziehbar bleibt, was der Lead selbst eingegeben hat
          // (bei manuell angelegten Leads unnötig, die hat Raphael selbst eingetragen)
          if(!lead.originalContact && !isManual(lead)) updates.originalContact = { name: lead.name || '', vorname: lead.vorname || '', nachname: lead.nachname || '', phone: lead.phone || '', email: lead.email || '' };
          ceSave.disabled = true; ceMsg.textContent = 'Speichert …';
          editingContactId = null; // Formular schließen; der Live-Listener zeigt gleich die neuen Daten
          db.collection('leads').doc(docId).update(updates).catch(function(err){
            alert('Kontaktdaten konnten nicht gespeichert werden: ' + (err && err.message || err));
            renderTable(allLeadDocs);
          });
        };
        ceSave.addEventListener('click', doSave);
        Array.prototype.forEach.call(editBox.querySelectorAll('input'), function(inp){
          inp.addEventListener('keydown', function(e){
            if(e.key === 'Enter'){ e.preventDefault(); doSave(); }
            if(e.key === 'Escape'){ editingContactId = null; renderTable(allLeadDocs); }
          });
        });
      }

      var todoInput = detailTd.querySelector('.todo-input');
      var todoAddBtn = detailTd.querySelector('.todo-add-btn');
      function saveTodos(list){
        return db.collection('leads').doc(docId).update({ todos: list }).catch(function(err){
          console.error('To-dos konnten nicht gespeichert werden:', err);
        });
      }
      if(todoInput && todoAddBtn){
        todoInput.addEventListener('click', function(e){ e.stopPropagation(); });
        var todoDueInput = detailTd.querySelector('.todo-due-input');
        if(todoDueInput) todoDueInput.addEventListener('click', function(e){ e.stopPropagation(); });
        var addTodo = function(e){
          if(e) e.stopPropagation();
          var text = todoInput.value.trim();
          if(!text) return;
          var item = { id: newId(), text: text, done: false, createdAt: firebase.firestore.Timestamp.now() };
          var dueVal = todoDueInput ? todoDueInput.value : '';
          var due = dueVal ? new Date(dueVal) : null;
          if(due && !isNaN(due.getTime())){
            item.due = firebase.firestore.Timestamp.fromDate(due);
            if(due > new Date()) item.reminderId = newId();
          }
          todoAddBtn.disabled = true;
          // Felder sofort leeren, sonst stellt das Live-Update den alten Text wieder her
          todoInput.value = '';
          if(todoDueInput) todoDueInput.value = '';
          var list = (lead.todos || []).slice();
          list.push(item);
          setReminder(item.reminderId, due).then(function(){ return saveTodos(list); }).then(function(){ todoAddBtn.disabled = false; });
        };
        todoAddBtn.addEventListener('click', addTodo);
        todoInput.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); addTodo(e); } });
      }
      Array.prototype.forEach.call(detailTd.querySelectorAll('.todo-item'), function(li){
        var id = li.getAttribute('data-todo-id');
        li.addEventListener('click', function(e){ e.stopPropagation(); });
        var check = li.querySelector('.todo-check');
        var cur = (lead.todos || []).filter(function(t){ return t.id === id; })[0] || {};
        check.addEventListener('change', function(){
          var list = (lead.todos || []).map(function(t){
            if(t.id !== id) return t;
            var copy = {}; Object.keys(t).forEach(function(k){ copy[k] = t[k]; });
            copy.done = check.checked;
            return copy;
          });
          // erledigt: Erinnerung weg; wieder offen: Erinnerung neu setzen, falls noch in der Zukunft
          (check.checked ? deleteReminder(cur.reminderId) : setReminder(cur.reminderId, todoDue(cur))).then(function(){ saveTodos(list); });
        });
        li.querySelector('.todo-del').addEventListener('click', function(){
          deleteReminder(cur.reminderId).then(function(){
            saveTodos((lead.todos || []).filter(function(t){ return t.id !== id; }));
          });
        });
      });

      var callAddBtn = detailTd.querySelector('.call-add-btn');
      if(callAddBtn){
        callAddBtn.addEventListener('click', function(e){
          e.stopPropagation();
          var newCalls = (lead.calls || []).slice();
          newCalls.push({ at: firebase.firestore.Timestamp.now(), note: '', outcome: null });
          justAddedCall = docId;
          setTimeout(function(){ if(justAddedCall === docId) justAddedCall = null; }, 2500);
          var updates = { calls: newCalls };
          if((lead.status || '') === ''){ updates.status = 'kontaktiert'; }
          callAddBtn.disabled = true;
          db.collection('leads').doc(docId).update(updates).then(function(){
            callAddBtn.disabled = false;
          }).catch(function(err){
            callAddBtn.disabled = false;
            console.error('Anruf konnte nicht gespeichert werden:', err);
          });
        });
      }

      var callItems = detailTd.querySelectorAll('.call-item');
      Array.prototype.forEach.call(callItems, function(callItemEl){
        var idx = parseInt(callItemEl.getAttribute('data-call-index'), 10);
        var callTextarea = callItemEl.querySelector('.call-note-textarea');
        if(callTextarea){
          callTextarea.addEventListener('click', function(e){ e.stopPropagation(); });
          // Anruf-Notiz speichert beim Verlassen des Felds
          callTextarea.addEventListener('blur', function(){
            var calls0 = lead.calls || [];
            if(!calls0[idx] || (calls0[idx].note || '') === callTextarea.value) return;
            var newCalls = calls0.slice();
            newCalls[idx] = { at: newCalls[idx].at, note: callTextarea.value, outcome: newCalls[idx].outcome || null };
            db.collection('leads').doc(docId).update({ calls: newCalls }).catch(function(err){
              console.error('Anruf-Notiz konnte nicht gespeichert werden:', err);
            });
          });
        }
        var callDeleteBtn = callItemEl.querySelector('.call-delete-btn');
        if(callDeleteBtn){
          callDeleteBtn.addEventListener('click', function(e){
            e.stopPropagation();
            if(!confirm('Diesen Anruf-Eintrag löschen?')) return;
            var newCalls = (lead.calls || []).slice();
            newCalls.splice(idx, 1);
            callDeleteBtn.disabled = true;
            db.collection('leads').doc(docId).update({ calls: newCalls }).catch(function(err){
              callDeleteBtn.disabled = false;
              console.error('Anruf konnte nicht gelöscht werden:', err);
            });
          });
        }
        var outcomeBtns = callItemEl.querySelectorAll('.outcome-btn');
        Array.prototype.forEach.call(outcomeBtns, function(btn){
          btn.addEventListener('click', function(e){
            e.stopPropagation();
            var outcome = btn.getAttribute('data-outcome');
            var newCalls = (lead.calls || []).slice();
            if(!newCalls[idx]) return;
            newCalls[idx] = { at: newCalls[idx].at, note: newCalls[idx].note, outcome: outcome };

            var updates = { calls: newCalls };
            var currentStatus = lead.status || '';
            if(outcome === 'termin'){
              if(!openAppt(lead)){
                // erst Datum und Uhrzeit abfragen, Status folgt beim Speichern des Termins
                pendingApptId = docId;
                db.collection('leads').doc(docId).update(updates).catch(function(err){
                  console.error('Anruf-Ergebnis konnte nicht gespeichert werden:', err);
                });
                renderTable(allLeadDocs);
                setTimeout(function(){
                  var inp = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"] + tr .appt-new .appt-at');
                  if(inp){ inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(function(){ inp.focus({ preventScroll: true }); }, 350); }
                }, 400);
                return;
              }
              updates.status = 'termin';
            } else if(outcome === 'kein_interesse'){
              if(currentStatus !== 'termin'){ updates.status = 'kein_interesse'; }
            } else if(outcome === 'abgehoben' || outcome === 'nicht_abgehoben'){
              if(currentStatus === ''){ updates.status = 'kontaktiert'; }
            }
            db.collection('leads').doc(docId).update(updates).catch(function(err){
              console.error('Anruf-Ergebnis konnte nicht gespeichert werden:', err);
            });
          });
        });
      });

      var apptBlock = detailTd.querySelector('.appt-block');
      if(apptBlock){
        apptBlock.addEventListener('click', function(e){ e.stopPropagation(); });
        var apptMsg = apptBlock.querySelector('.appt-msg');
        var setBusy = function(on, text){
          Array.prototype.forEach.call(apptBlock.querySelectorAll('button, input, select'), function(b){ b.disabled = on; });
          apptMsg.className = 'appt-msg'; apptMsg.textContent = text || '';
        };
        var showErr = function(err){
          console.error('Termin konnte nicht gespeichert werden:', err);
          setBusy(false);
          apptMsg.className = 'appt-msg err';
          apptMsg.textContent = 'Nicht gespeichert: ' + (err && err.message || err) + '. Bitte nochmal versuchen.';
        };
        var hint = function(text){ apptMsg.className = 'appt-msg err'; apptMsg.textContent = text; };
        wireRemindLinks(apptBlock, docId);
        var readAt = function(input){ var v = input && input.value; var d = v ? new Date(v) : null; return (d && !isNaN(d.getTime())) ? d : null; };
        var run = function(text, list, extra, after){
          setBusy(true, text);
          saveAppointments(docId, lead, list, extra).then(function(){ if(after) after(); }).catch(showErr);
        };

        // neuen Termin anlegen
        var newBox = apptBlock.querySelector('.appt-new');
        if(newBox){
          newBox.querySelector('.appt-add-btn').addEventListener('click', function(){
            var d = readAt(newBox.querySelector('.appt-at'));
            if(!d) return hint('Bitte Datum und Uhrzeit eintragen.');
            var list = apptsOf(lead);
            var nid = newId();
            var withCal = !!(newBox.querySelector('.appt-cal-cb') && newBox.querySelector('.appt-cal-cb').checked);
            list.push({ id: nid, type: newBox.querySelector('.appt-type').value, at: tsFrom(d), result: null, eh: 0, booked: 0, efs: false, resultAt: null });
            run('Wird gespeichert und ins EFS übertragen…', list, (lead.status || '') !== 'termin' ? { status: 'termin' } : {}, function(){
              if(pendingApptId === docId) pendingApptId = null;
              if(withCal) calBook(docId, nid);
            });
          });
        }

        // offenen Termin ändern, löschen, Ergebnis eintragen
        var openBox = apptBlock.querySelector('.appt-open');
        if(openBox){
          var oid = openBox.getAttribute('data-appt');
          var withOpen = function(fn){ var list = apptsOf(lead); list.forEach(function(a){ if(a.id === oid) fn(a); }); return list; };
          var ehRow = openBox.querySelector('.appt-eh-row'), nextRow = openBox.querySelector('.appt-next-row');
          var calBtn = openBox.querySelector('.appt-cal-btn');
          if(calBtn) calBtn.addEventListener('click', function(){ calBtn.disabled = true; calBook(docId, oid); });
          openBox.querySelector('.appt-save-btn').addEventListener('click', function(){
            var d = readAt(openBox.querySelector('.appt-at'));
            if(!d) return hint('Bitte Datum und Uhrzeit eintragen.');
            var type = openBox.querySelector('.appt-type').value;
            var before = apptsOf(lead).filter(function(a){ return a.id === oid; })[0] || {};
            var moved = before.at && tsToDate(before.at).getTime() !== d.getTime();
            var typeChanged = before.type !== type;
            run('Wird gespeichert…', withOpen(function(a){ a.at = tsFrom(d); a.type = type; if(typeChanged){ a.calUid = null; a.meetUrl = null; a.dur = 0; } if(moved || typeChanged){ a.confirmedAt = null; a.remindedAt = null; } }), (lead.status || '') !== 'termin' ? { status: 'termin' } : {}, function(){
              if(!before.calUid) return;
              if(typeChanged) calCancel(docId, before.calUid, 'Terminart geändert').then(function(){ calBook(docId, oid); });
              else if(moved) calReschedule(docId, oid, before.calUid);
            });
          });
          openBox.querySelector('.appt-del').addEventListener('click', function(){
            if(!confirm('Diesen Termin löschen? Er wird auch aus dem EFS entfernt.')) return;
            var gone = apptsOf(lead).filter(function(a){ return a.id === oid; })[0] || {};
            var list = apptsOf(lead).filter(function(a){ return a.id !== oid; });
            var extra = {};
            if((lead.status || '') === 'termin' && !list.some(function(a){ return !a.result; })) extra.status = 'kontaktiert';
            run('Wird gelöscht…', list, extra, function(){ if(gone.calUid) calCancel(docId, gone.calUid, 'Termin gelöscht'); });
          });
          Array.prototype.forEach.call(openBox.querySelectorAll('.appt-res'), function(btn){
            btn.addEventListener('click', function(){
              var res = btn.getAttribute('data-res');
              Array.prototype.forEach.call(openBox.querySelectorAll('.appt-res'), function(b){ b.classList.toggle('active', b === btn); });
              ehRow.hidden = res !== 'abschluss';
              nextRow.hidden = res !== 'beratung';
              if(res === 'abschluss'){ ehRow.querySelector('input').focus(); return; }
              if(res === 'beratung'){ nextRow.querySelector('input').focus(); return; }
              var status = (res === 'kein_interesse' || res === 'kein_abschluss') ? 'kein_interesse' : 'kontaktiert';
              var cur0 = apptsOf(lead).filter(function(a){ return a.id === oid; })[0] || {};
              run('Wird gespeichert…', withOpen(function(a){ a.result = res; a.resultAt = tsNow(); }), { status: status }, function(){
                if(res === 'abgesagt' && cur0.calUid && tsToDate(cur0.at) > new Date()) calCancel(docId, cur0.calUid, 'Vom Kunden abgesagt');
              });
            });
          });
          var ehInput = ehRow.querySelector('.appt-eh');
          var saveEh = function(){
            var v = parseFloat(String(ehInput.value).trim().replace(/\s/g, '').replace(',', '.'));
            if(!(v > 0)) return hint('Bitte die Anzahl EH eintragen (größer als 0).');
            v = Math.round(v * 100) / 100;
            run('EH werden im EFS gebucht…', withOpen(function(a){ a.result = 'abschluss'; a.eh = v; a.resultAt = tsNow(); }), { status: 'abschluss' });
          };
          ehRow.querySelector('.appt-eh-btn').addEventListener('click', saveEh);
          ehInput.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); saveEh(); } });
          nextRow.querySelector('.appt-next-btn').addEventListener('click', function(){
            var d = readAt(nextRow.querySelector('.appt-next-at'));
            if(!d) return hint('Bitte Datum und Uhrzeit für die Folgeberatung eintragen.');
            var list = withOpen(function(a){ a.result = 'beratung'; a.resultAt = tsNow(); });
            var bid = newId();
            var withCal = !!(nextRow.querySelector('.appt-cal-next') && nextRow.querySelector('.appt-cal-next').checked);
            list.push({ id: bid, type: 'beratung', at: tsFrom(d), result: null, eh: 0, booked: 0, efs: false, resultAt: null });
            run('Folgeberatung wird gespeichert und ins EFS übertragen…', list, { status: 'termin' }, function(){ if(withCal) calBook(docId, bid); });
          });
        }

        // letztes Ergebnis zurücksetzen (Termin ist dann wieder offen)
        var resetBtn = apptBlock.querySelector('.appt-reset');
        if(resetBtn){
          resetBtn.addEventListener('click', function(){
            var rid = resetBtn.getAttribute('data-appt');
            var target = apptsOf(lead).filter(function(a){ return a.id === rid; })[0];
            if(!target) return;
            if(target.booked > 0 && !confirm('Die gebuchten ' + fmtEh(target.booked) + ' EH werden im EFS wieder abgezogen. Fortfahren?')) return;
            var list = apptsOf(lead).map(function(a){ if(a.id === rid){ a.result = null; a.eh = 0; a.resultAt = null; } return a; });
            run('Wird zurückgesetzt…', list, { status: 'termin' });
          });
        }
      }

      var deleteLeadBtn = detailTd.querySelector('.delete-lead-btn');
      if(deleteLeadBtn){
        deleteLeadBtn.addEventListener('click', function(e){
          e.stopPropagation();
          if(!confirm('Diesen Lead in den Papierkorb verschieben?')) return;
          deleteLeadBtn.disabled = true;
          var delUpd = { deleted: true, deletedAt: firebase.firestore.Timestamp.now() };
          (apptsOf(lead).length ? saveAppointments(docId, lead, apptsOf(lead), delUpd) : db.collection('leads').doc(docId).update(delUpd)).catch(function(err){
            deleteLeadBtn.disabled = false;
            console.error('Lead konnte nicht gelöscht werden:', err);
          });
        });
      }
      var restoreBtn = detailTd.querySelector('.restore-btn');
      if(restoreBtn){
        restoreBtn.addEventListener('click', function(e){
          e.stopPropagation();
          restoreBtn.disabled = true;
          var resUpd = { deleted: false, deletedAt: null };
          (apptsOf(lead).length ? saveAppointments(docId, lead, apptsOf(lead), resUpd) : db.collection('leads').doc(docId).update(resUpd)).catch(function(err){
            restoreBtn.disabled = false;
            console.error('Lead konnte nicht wiederhergestellt werden:', err);
          });
        });
      }
    });

    syncDetailWidth();
    // Datums-/Uhrzeitfelder gleich auf österreichisches Format umstellen (js/datum-at.js), damit das Merken unten greift
    if(window.flexoDatum) window.flexoDatum.enhance(leadsBody);
    if(keep && keep.id && keep.cls){
      var kRow = leadsBody.querySelector('tr.lead-row[data-id="' + keep.id + '"]');
      var kDet = kRow && kRow.nextElementSibling;
      var kEl = kDet && (keep.idx !== null ? kDet.querySelector('[data-call-index="' + keep.idx + '"] .' + keep.cls) : kDet.querySelector('.' + keep.cls));
      if(kEl){
        var hiddenSub = kEl.closest('.appt-sub[hidden]');
        if(hiddenSub) hiddenSub.hidden = false;
        kEl.value = keep.value;
        kEl.focus({ preventScroll: true });
        if(keep.sel && keep.sel[0] !== null){ try{ kEl.setSelectionRange(keep.sel[0], keep.sel[1]); }catch(_){} }
      }
    }
    renderCallbacks(activeDocs);
    if(scrollToLeadId){ var sid = scrollToLeadId; scrollToLeadId = null; scrollLeadIntoView(sid); }

    if(viewingTrash){
      statusLine.textContent = filtered.length === deletedDocs.length
        ? (filtered.length + (filtered.length === 1 ? ' gelöschter Lead im Papierkorb' : ' gelöschte Leads im Papierkorb'))
        : (filtered.length + ' von ' + deletedDocs.length + ' gelöschten Leads angezeigt');
    } else {
      statusLine.textContent = filtered.length === activeDocs.length
        ? (activeDocs.length + ' Lead' + (activeDocs.length === 1 ? '' : 's') + ' – live aktualisiert')
        : (filtered.length + ' von ' + activeDocs.length + ' Leads angezeigt');
    }
  }

  // Am Handy ist die Tabelle breiter als der Bildschirm: die Detailansicht bekommt die sichtbare Breite
  // und bleibt beim seitlichen Wischen der Tabelle stehen (position: sticky in dashboard.css).
  function syncDetailWidth(){
    var wrap = leadsBody.closest('.table-wrap');
    if(wrap) wrap.style.setProperty('--wrap-w', wrap.clientWidth + 'px');
  }
  window.addEventListener('resize', syncDetailWidth);

  function toggleLead(docId){
    expandedLeadId = (expandedLeadId === docId) ? null : docId;
    if(editingContactId && editingContactId !== expandedLeadId) editingContactId = null;
    // gerade angelegter Lead zugeklappt: Termin-Hervorhebung weg
    if(justCreatedId && justCreatedId !== expandedLeadId){ if(pendingApptId === justCreatedId) pendingApptId = null; justCreatedId = null; }
    if(expandedLeadId) scrollToLeadId = docId;
    renderTable(allLeadDocs);
  }

  // Aufgeklappten Lead so scrollen, dass Zeile + Details möglichst ganz sichtbar sind
  function scrollLeadIntoView(docId){
    var row = leadsBody.querySelector('tr.lead-row[data-id="' + docId + '"]');
    if(!row) return;
    requestAnimationFrame(function(){
      var detail = row.nextElementSibling;
      var hdr = document.querySelector('header');
      var off = (hdr ? hdr.getBoundingClientRect().height : 0) + 12;
      var r1 = row.getBoundingClientRect();
      var r2 = detail ? detail.getBoundingClientRect() : r1;
      var viewTop = off, viewBottom = window.innerHeight - 12;
      if(r1.top >= viewTop && r2.bottom <= viewBottom) return; // schon ganz sichtbar
      var delta;
      if(r2.bottom - r1.top <= viewBottom - viewTop){
        delta = (r1.top < viewTop) ? (r1.top - viewTop) : (r2.bottom - viewBottom);
      } else {
        delta = r1.top - viewTop; // zu hoch: Zeile oben anlegen
      }
      window.scrollTo({ top: window.scrollY + delta, behavior: 'smooth' });
    });
  }

  function openLeadFromList(docId){
    if(viewingTrash){ viewingTrash = false; trashToggleBtn.textContent = 'Papierkorb'; trashToggleBtn.classList.remove('active'); }
    searchInput.value = ''; statusFilter.value = 'alle'; sourceFilter.value = 'alle';
    expandedLeadId = docId; scrollToLeadId = docId;
    renderTable(allLeadDocs);
  }

  // ---- Lead manuell anlegen (ab 9.12.2026) ----
  // Für Kontakte, die nicht über die Website kommen (Empfehlung, Anruf, Cal.com-Link …): Name, Telefon,
  // E-Mail und Thema (Polizzen-Check oder Kapitalanlage). Gespeichert als source 'manuell' + thema,
  // Status „Kontaktiert“. Danach öffnet sich der Lead mit dem Terminfeld (Termin, EFS, Cal.com wie gewohnt).
  var newLeadBtn = document.getElementById('newLeadBtn');
  var newLeadForm = document.getElementById('newLeadForm');
  var nlMsg = document.getElementById('nlMsg');
  var nlDupFor = null;     // Eingabe, für die der Hinweis „gibt es schon“ schon kam (zweiter Klick legt trotzdem an)
  var justCreatedId = null; // gerade angelegter Lead (eigener Hinweis beim Terminfeld)
  function nlVal(id){ var el = document.getElementById(id); return el ? el.value.trim().replace(/\s+/g, ' ') : ''; }
  function nlSetMsg(html, tone){ if(nlMsg){ nlMsg.className = 'nl-msg' + (tone ? ' ' + tone : ''); nlMsg.innerHTML = html || ''; } }
  function nlThema(){ var r = newLeadForm.querySelector('input[name="nlThema"]:checked'); return r ? r.value : ''; }
  function openNewLead(){
    newLeadForm.hidden = false;
    newLeadBtn.setAttribute('aria-expanded', 'true');
    // Polizzen-Check-Schalter an: Thema gleich vorwählen
    if(pcOnly && !nlThema()){ var r = newLeadForm.querySelector('input[name="nlThema"][value="' + SRC_POLIZZEN + '"]'); if(r) r.checked = true; }
    setTimeout(function(){ var f = document.getElementById('nlFirst'); if(f) f.focus(); }, 60);
  }
  function closeNewLead(reset){
    newLeadForm.hidden = true;
    newLeadBtn.setAttribute('aria-expanded', 'false');
    if(reset){ newLeadForm.reset(); nlSetMsg(''); nlDupFor = null; }
  }
  // Telefonnummern vergleichbar machen: letzte 9 Ziffern (egal ob +43, 0043 oder 0 vorne)
  function phoneKey(p){ var d = String(p || '').replace(/\D/g, ''); return d.length >= 6 ? d.slice(-9) : ''; }
  function findExistingLead(phone, email){
    var pk = phoneKey(phone), em = String(email || '').toLowerCase(), hit = null;
    allLeadDocs.some(function(doc){
      var l = doc.data();
      if(l.deleted) return false;
      if((pk && phoneKey(l.phone) === pk) || (em && String(l.email || '').toLowerCase() === em)){ hit = doc; return true; }
      return false;
    });
    return hit;
  }
  if(newLeadBtn && newLeadForm){
    newLeadBtn.addEventListener('click', function(){ if(newLeadForm.hidden) openNewLead(); else closeNewLead(false); });
    document.getElementById('nlCancel').addEventListener('click', function(){ closeNewLead(true); });
    // Escape schließt (auch wenn der Fokus nach dem Speichern-Versuch nicht mehr im Formular ist)
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape' || newLeadForm.hidden) return;
      var ae = document.activeElement;
      if(!ae || ae === document.body || newLeadForm.contains(ae)) closeNewLead(true);
    });
    newLeadForm.addEventListener('change', function(e){ if(e.target && e.target.name === 'nlThema' && /Polizzen-Check oder Kapitalanlage/.test(nlMsg.textContent)) nlSetMsg(''); });
    nlMsg.addEventListener('click', function(e){
      var b = e.target.closest('[data-open]');
      if(!b) return;
      var id = b.getAttribute('data-open');
      closeNewLead(true);
      openLeadFromList(id);
    });
    newLeadForm.addEventListener('submit', function(e){
      e.preventDefault();
      var thema = nlThema();
      var first = nlVal('nlFirst'), last = nlVal('nlLast'), phone = nlVal('nlPhone');
      var email = nlVal('nlEmail').toLowerCase(), note = (document.getElementById('nlNote').value || '').trim();
      var bad = function(msg, id){ nlSetMsg(escapeHtml(msg), 'err'); var f = id && document.getElementById(id); if(f) f.focus(); };
      if(!thema) return bad('Bitte wählen: Polizzen-Check oder Kapitalanlage.');
      if(!first && !last) return bad('Bitte einen Namen eingeben.', 'nlFirst');
      if(!phone && !email) return bad('Bitte Telefon oder E-Mail eingeben.', 'nlPhone');
      if(phone && phone.replace(/\D/g, '').length < 6) return bad('Die Telefonnummer ist zu kurz.', 'nlPhone');
      if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad('Die E-Mail-Adresse sieht nicht gültig aus.', 'nlEmail');
      // Gibt es die Person schon (gleiche Nummer oder E-Mail)? Einmal nachfragen, zweiter Klick legt trotzdem an.
      var key = phoneKey(phone) + '|' + email;
      var dup = findExistingLead(phone, email);
      if(dup && nlDupFor !== key){
        nlDupFor = key;
        var dl = dup.data();
        nlSetMsg('Gibt es schon: <b>' + escapeHtml(dl.name || [dl.vorname, dl.nachname].filter(Boolean).join(' ') || 'ohne Namen') + '</b>' +
          ' (' + escapeHtml(formatDate(dl.createdAt)) + '). <button type="button" class="nl-link" data-open="' + escapeHtml(dup.id) + '">Öffnen</button>' +
          ' oder nochmal „Lead anlegen“ tippen, um trotzdem einen neuen anzulegen.', 'warn');
        return;
      }
      var btn = document.getElementById('nlSave');
      btn.disabled = true;
      nlSetMsg('Wird gespeichert …');
      db.collection('leads').add({
        source: SRC_MANUELL, thema: thema,
        name: (first + ' ' + last).trim(), vorname: first, nachname: last,
        phone: phone, email: email, advisorNote: note,
        status: 'kontaktiert',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      }).then(function(ref){
        btn.disabled = false;
        closeNewLead(true);
        // Neuen Lead sichtbar machen: Filter zurück, ggf. Polizzen-Schalter aus
        if(pcOnly && thema !== SRC_POLIZZEN){
          pcOnly = false;
          try{ localStorage.setItem('fk_pc_only', '0'); }catch(_){}
          applyPcOnly();
        }
        if(dateFilter){ dateFilter.value = 'alle'; dateFrom.value = ''; dateTo.value = ''; refreshDateReset(); }
        pendingApptId = ref.id; justCreatedId = ref.id;
        openLeadFromList(ref.id);
        setTimeout(function(){
          var row = leadsBody.querySelector('tr.lead-row[data-id="' + ref.id + '"]');
          var inp = row && row.nextElementSibling && row.nextElementSibling.querySelector('.appt-new .appt-at');
          if(inp) inp.focus({ preventScroll: true });
        }, 400);
      }).catch(function(err){
        btn.disabled = false;
        console.error('Lead konnte nicht angelegt werden:', err);
        nlSetMsg('Nicht gespeichert: ' + escapeHtml(err && err.message || String(err)), 'err');
      });
    });
  }

  var callbackCard = document.getElementById('callbackCard');
  var callbackList = document.getElementById('callbackList');
  var callbackSub = document.getElementById('callbackSub');
  var callbackUpcoming = document.getElementById('callbackUpcoming');
  var apptSection = document.getElementById('apptSection');
  var apptList = document.getElementById('apptList');
  function renderAppointments(activeDocs){
    var items = [], noDate = [];
    activeDocs.forEach(function(doc){
      var lead = doc.data();
      var o = openAppt(lead);
      if(o) items.push({ id: doc.id, lead: lead, a: o, d: tsToDate(o.at) });
      else if((lead.status || '') === 'termin' && !followUpInfo(lead)) noDate.push({ id: doc.id, lead: lead });
    });
    items.sort(function(a, b){ return a.d - b.d; });
    apptList.innerHTML = '';
    var now = new Date();
    items.concat(noDate).forEach(function(item){
      var b = document.createElement('div');
      b.setAttribute('role', 'button'); b.tabIndex = 0;
      var meta, cls = 'callback-item appt-kind';
      if(!item.d){ meta = 'Datum fehlt'; cls += ' is-due'; }
      else {
        var typ = APPT_TYPES[item.a.type];
        if(item.a.type === 'beratung') cls += ' is-beratung';
        if(item.d <= now){ meta = typ + ' · ' + formatDay(item.d) + ' · ' + hm(item.d) + ' · Ergebnis eintragen'; cls += ' is-due'; }
        else { meta = typ + ' · ' + formatApptWhen(item.d); if(dayStart(item.d).getTime() === dayStart(now).getTime()) cls += ' is-today'; }
      }
      b.className = cls;
      var soon = item.d && canRemind(item.a) && Math.round((dayStart(item.d) - dayStart(now)) / 864e5) <= 1;
      b.innerHTML = '<span class="cb-name">' + leadNameHtml(item.lead) + '</span>' +
        '<span class="cb-meta">' + escapeHtml(meta) + '</span>' +
        (item.lead.phone ? '<span class="cb-phone">' + escapeHtml(item.lead.phone) + '</span>' : '') +
        (soon ? '<span class="cb-actions">' + remindLinkHtml(item.lead, item.a, true) + '</span>' : '');
      b.addEventListener('click', function(){ openLeadFromList(item.id); });
      b.addEventListener('keydown', function(e){ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); openLeadFromList(item.id); } });
      wireRemindLinks(b, item.id);
      apptList.appendChild(b);
    });
    apptSection.hidden = items.length + noDate.length === 0;
    return items.length + noDate.length;
  }
  function renderCallbacks(activeDocs){
    var apptCount = renderAppointments(activeDocs);
    var due = [], upcoming = [];
    activeDocs.forEach(function(doc){
      var lead = doc.data(), cb = callbackInfo(lead);
      if(!cb || cb.maxed) return;
      (cb.isDue ? due : upcoming).push({ id: doc.id, lead: lead, cb: cb });
    });
    var todosDue = [];
    activeDocs.forEach(function(doc){
      var lead = doc.data();
      (lead.todos || []).forEach(function(t){ if(isTodoOverdue(t)) todosDue.push({ id: doc.id, lead: lead, t: t, d: todoDue(t) }); });
    });
    todosDue.sort(function(a, b){ return a.d - b.d; });
    var followUps = [];
    activeDocs.forEach(function(doc){ var fu = followUpInfo(doc.data()); if(fu) followUps.push({ id: doc.id, lead: doc.data(), fu: fu }); });
    followUps.sort(function(a, b){ return (a.fu.since || 0) - (b.fu.since || 0); });
    due.sort(function(a, b){ return a.cb.due - b.cb.due; });
    upcoming.sort(function(a, b){ return a.cb.due - b.cb.due; });
    callbackCard.hidden = due.length === 0 && upcoming.length === 0 && todosDue.length === 0 && apptCount === 0 && followUps.length === 0;
    var subParts = [];
    if(followUps.length) subParts.push(followUps.length + ' Nachfassen');
    if(due.length) subParts.push(due.length + (due.length === 1 ? ' Rückruf' : ' Rückrufe'));
    if(todosDue.length) subParts.push(todosDue.length + (todosDue.length === 1 ? ' To-do' : ' To-dos'));
    callbackSub.textContent = (subParts.length ? subParts.join(' · ') + ' fällig' : 'Heute nichts fällig') +
      (apptCount ? ' · ' + apptCount + (apptCount === 1 ? ' offener Termin' : ' offene Termine') : '');
    callbackList.innerHTML = '';
    followUps.forEach(function(item){
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'callback-item followup-kind';
      var d = tsToDate(item.fu.appt.at);
      b.innerHTML = '<span class="cb-name">' + leadNameHtml(item.lead) + '</span>' +
        '<span class="cb-meta">Nachfassen · ' + APPT_TYPES[item.fu.appt.type] + ' ' + (item.fu.appt.result === 'noshow' ? 'nicht erschienen' : 'abgesagt') + (d ? ' (' + formatDay(d) + ')' : '') + '</span>' +
        (item.lead.phone ? '<span class="cb-phone">' + escapeHtml(item.lead.phone) + '</span>' : '');
      b.addEventListener('click', function(){ openLeadFromList(item.id); });
      callbackList.appendChild(b);
    });
    todosDue.forEach(function(item){
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'callback-item todo-kind';
      b.innerHTML = '<span class="cb-name">' + escapeHtml(item.t.text) + '</span>' +
        '<span class="cb-meta">To-do · fällig ' + formatDueFull(item.d) + '</span>' +
        '<span class="cb-phone">' + leadNameHtml(item.lead) + '</span>';
      b.addEventListener('click', function(){ openLeadFromList(item.id); });
      callbackList.appendChild(b);
    });
    due.forEach(function(item){
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'callback-item';
      var when = item.cb.overdueDays <= 0 ? 'seit heute fällig' : ('seit ' + item.cb.overdueDays + (item.cb.overdueDays === 1 ? ' Tag' : ' Tagen') + ' fällig');
      b.innerHTML = '<span class="cb-name">' + leadNameHtml(item.lead) + '</span>' +
        '<span class="cb-meta">Anruf ' + item.cb.next + ' von ' + MAX_CALLS + ' · ' + when + '</span>' +
        (item.lead.phone ? '<span class="cb-phone">' + escapeHtml(item.lead.phone) + '</span>' : '');
      b.addEventListener('click', function(){ openLeadFromList(item.id); });
      callbackList.appendChild(b);
    });
    callbackUpcoming.textContent = upcoming.length
      ? 'Demnächst: ' + upcoming.slice(0, 4).map(function(i){ return (i.lead.name || '–') + ' (' + formatDay(i.cb.due) + ')'; }).join(', ') + (upcoming.length > 4 ? ' …' : '')
      : '';
  }

  searchInput.addEventListener('input', function(){ renderTable(allLeadDocs); });
  statusFilter.addEventListener('change', function(){ renderTable(allLeadDocs); });
  sourceFilter.addEventListener('change', function(){ renderTable(allLeadDocs); });
  trashToggleBtn.addEventListener('click', function(){
    viewingTrash = !viewingTrash;
    trashToggleBtn.textContent = viewingTrash ? 'Zurück zu Leads' : 'Papierkorb';
    trashToggleBtn.classList.toggle('active', viewingTrash);
    renderTable(allLeadDocs);
  });

  // A/B-Test (ab 29.11.2026), Variante B: Kontaktdaten kommen zuerst und werden sofort als Lead gespeichert.
  // Die Antworten danach kommen als eigenes Dokument (source "funnel_antworten", parentLead = Lead-ID),
  // weil die Website bestehende Leads nicht ändern darf. Hier werden sie unsichtbar an den Lead gehängt.
  function mergeAnswerDocs(docs){
    var byParent = {};
    var leads = docs.filter(function(doc){
      var x = doc.data();
      // Ab 12.12.2026 (Fragebogen v5) kommt nach jeder Antwort ein neues Dokument mit dem Stand bis dahin:
      // alle zusammenführen, pro Feld gewinnt die neueste Antwort (Liste ist neueste zuerst sortiert).
      if(x.source === 'funnel_antworten'){
        if(x.parentLead){
          var prev = byParent[x.parentLead];
          byParent[x.parentLead] = prev ? { answers: Object.assign({}, x.answers || {}, prev.answers || {}), final: prev.final || x.final, v5: prev.v5 || ('final' in x) }
                                        : { answers: x.answers || {}, final: !!x.final, v5: ('final' in x) };
        }
        return false;
      }
      return true;
    });
    return leads.map(function(doc){
      var extra = byParent[doc.id];
      if(!extra || !extra.answers) return doc;
      return { id: doc.id, ref: doc.ref, exists: doc.exists, data: function(){
        var x = doc.data();
        x.answers = Object.assign({}, x.answers || {}, extra.answers);
        x.answersPending = extra.v5 ? !extra.final : false;
        return x;
      } };
    });
  }

  function startLeadsListener(){
    if(unsubscribeLeads) return;
    statusLine.textContent = 'Lädt…';
    unsubscribeLeads = db.collection('leads').orderBy('createdAt', 'desc').onSnapshot(function(snap){
      allLeadDocs = mergeAnswerDocs(snap.docs);
      computeStats(allLeadDocs);
      matchAttribution();
      renderTable(allLeadDocs);
      renderQuality();
    }, function(err){
      console.error('Leads konnten nicht geladen werden:', err);
      statusLine.textContent = 'Fehler beim Laden der Leads.';
    });
  }

  // ---- Fragebogen-Trichter (anonyme funnel_events) ----
  // Fragebogen ab 15.11.2026 (ohne "allein/gemeinsam" und "wann starten", mit Altersfrage).
  // Ereignisse heißen nach der Frage ("f2_…"), nicht nach der Schrittnummer.
  var FUNNEL_STEPS_V2 = [
    {key:'seite', label:'Seite geöffnet'},
    {key:'fragebogen_gesehen', label:'Fragebogen gesehen'},
    {key:'gestartet', label:'Ziel beantwortet', sub:'Frage 1'},
    {key:'f2_art', label:'Einmalig / monatlich beantwortet'},
    {key:'f2_betrag', label:'Betrag beantwortet'},
    {key:'f2_zeithorizont', label:'Zeithorizont beantwortet'},
    {key:'f2_erfahrung_mit_gezeigt', label:'„Womit hast du Erfahrung?“ erreicht', sub:'nur wer schon Erfahrung hat', optional:true},
    {key:'f2_erfahrung', label:'Erfahrung beantwortet'},
    {key:'f2_kontakt', label:'Alter beantwortet', sub:'Kontaktschritt erreicht'},
    {key:'abgeschickt', label:'Abgeschickt', final:true}
  ];
  // Fragebogen ab 25.11.2026: Ja-Einstieg, dann Alter, Anlagedauer, Art, Betrag, Erfahrung ("f3_…")
  var FUNNEL_STEPS_V3 = [
    {key:'seite', label:'Seite geöffnet'},
    {key:'fragebogen_gesehen', label:'Fragebogen gesehen'},
    {key:'gestartet', label:'Einstieg beantwortet', sub:'„Fondsgewinne ohne KESt?“'},
    {key:'f3_alter', label:'Alter beantwortet'},
    {key:'f3_zeithorizont', label:'Anlagedauer beantwortet'},
    {key:'f3_art', label:'Einmalig / monatlich beantwortet'},
    {key:'f3_betrag', label:'Betrag beantwortet'},
    {key:'f3_erfahrung', label:'Erfahrung beantwortet', sub:'Kontaktschritt erreicht'},
    {key:'abgeschickt', label:'Abgeschickt', final:true}
  ];
  // Fragebogen mit Ergebnis im Kontaktschritt (ab 1.12.2026): gleiche Fragen/Ereignisse wie v3,
  // Besuche erkennbar am Marker "f4_version" (wird zusammen mit "fragebogen_gesehen" geloggt)
  // Seit 5.12.2026 zusaetzlich die "Zwischending"-Ereignisse (Optimierungsziel Kampagne 03).
  // Zeilen mit share:true zeigen statt Abbruch den Anteil an der letzten normalen Zeile.
  var FUNNEL_STEPS_V4 = [];
  FUNNEL_STEPS_V3.forEach(function(st){
    if(st.key !== 'f3_erfahrung'){ FUNNEL_STEPS_V4.push(st); return; }
    FUNNEL_STEPS_V4.push({key:st.key, label:st.label, sub:'Kontaktschritt mit Ergebnis erreicht'});
    FUNNEL_STEPS_V4.push({key:'f4_kontakt_15plus', label:'davon 15+ Jahre Zeit', sub:'Meta: CompleteRegistration (neu)', optional:true, share:true});
    FUNNEL_STEPS_V4.push({key:'f4_nummer_start', label:'Nummer angefangen', sub:'mind. 3 Ziffern (neu)', optional:true, share:true});
    FUNNEL_STEPS_V4.push({key:'f4_nummer_15plus', label:'Nummer angefangen + 15+ Jahre', sub:'Meta: Contact (neu)', optional:true, share:true});
  });
  // Fragebogen v5 (ab 12.12.2026): Kontaktdaten zuerst, Anfrage wird nach Seite 2 gespeichert ("abgeschickt"),
  // danach Alter, Vorhaben, Erfahrung. Besuche erkennbar am Marker "f5_version".
  var FUNNEL_STEPS_V5 = [
    {key:'seite', label:'Seite geöffnet'},
    {key:'fragebogen_gesehen', label:'Fragebogen gesehen'},
    {key:'gestartet', label:'Angefangen', sub:'Anrede oder Name eingegeben'},
    {key:'f5_kontakt', label:'Name fertig', sub:'Seite 2 (E-Mail + Telefon) erreicht'},
    {key:'f5_nummer_start', label:'Nummer angefangen', sub:'mind. 3 Ziffern', optional:true, share:true},
    {key:'abgeschickt', label:'Anfrage gespeichert (Lead)', final:true},
    {key:'f5_alter', label:'danach Alter beantwortet', optional:true, share:true},
    {key:'f5_vorhaben', label:'danach Vorhaben beantwortet', optional:true, share:true},
    {key:'f5_fertig', label:'alle Fragen beantwortet', optional:true, share:true}
  ];
  var V5_FLOOR = new Date('2026-12-11T23:00:00Z');
  // Fragebogen bis 15.11.2026 (Ereignisse nach Schrittnummer)
  var FUNNEL_STEPS_V1 = [
    {key:'seite', label:'Seite geöffnet'},
    {key:'fragebogen_gesehen', label:'Fragebogen gesehen'},
    {key:'gestartet', label:'Frage 1 beantwortet', sub:'Ziel'},
    {key:'schritt_3', label:'Frage 2 beantwortet', sub:'Einmalig / monatlich'},
    {key:'schritt_4', label:'Frage 3 beantwortet', sub:'Betrag'},
    {key:'schritt_5', label:'Frage 4 beantwortet', sub:'Zeithorizont'},
    {key:'schritt_6', label:'Frage 6 erreicht', sub:'nur wer schon Erfahrung hat', optional:true},
    {key:'schritt_7', label:'Erfahrungsfragen beantwortet', sub:'Frage 5 bzw. 6'},
    {key:'schritt_8', label:'Frage 7 beantwortet', sub:'Allein / gemeinsam'},
    {key:'schritt_9', label:'Kontaktschritt erreicht', sub:'Frage 8 beantwortet'},
    {key:'abgeschickt', label:'Abgeschickt', final:true}
  ];
  // Polizzen-Check (#polizzen-check, ab 6.12.2026): eigener Fragebogen mit eigenen Ereignissen ("pc_…").
  // Wird gezeigt bei Version "Polizzen-Check" oder automatisch, wenn eine Polizzen-Check-Anzeige(ngruppe) gewählt ist.
  var FUNNEL_STEPS_PC = [
    {key:'pc_seite', label:'Seite geöffnet', sub:'#polizzen-check'},
    {key:'pc_gesehen', label:'Fragebogen gesehen'},
    {key:'pc_gestartet', label:'Anliegen beantwortet', sub:'Frage 1'},
    {key:'pc_vertragsart', label:'Vertragsart beantwortet'},
    {key:'pc_seit', label:'„Seit wann?“ beantwortet'},
    {key:'pc_kontakt', label:'Ablauf beantwortet', sub:'Kontaktschritt erreicht'},
    {key:'pc_nummer_start', label:'Nummer angefangen', sub:'mind. 3 Ziffern', optional:true, share:true},
    {key:'pc_abgeschickt', label:'Abgeschickt', final:true}
  ];
  // Polizzen-Check neu (ab 12.12.2026): Kontaktdaten zuerst, wie Fragebogen v5. Marker "pc2_version".
  var FUNNEL_STEPS_PC2 = [
    {key:'pc_seite', label:'Seite geöffnet', sub:'#polizzen-check'},
    {key:'pc_gesehen', label:'Fragebogen gesehen'},
    {key:'pc_gestartet', label:'Angefangen', sub:'Anrede oder Name eingegeben'},
    {key:'pc_kontakt', label:'Name fertig', sub:'Seite 2 (E-Mail + Telefon) erreicht'},
    {key:'pc_nummer_start', label:'Nummer angefangen', sub:'mind. 3 Ziffern', optional:true, share:true},
    {key:'pc_abgeschickt', label:'Anfrage gespeichert (Lead)', final:true},
    {key:'pc_alter', label:'danach Alter beantwortet', optional:true, share:true},
    {key:'pc_anliegen', label:'danach Anliegen beantwortet', optional:true, share:true},
    {key:'pc_fertig', label:'alle Fragen beantwortet', optional:true, share:true}
  ];
  var PC_FLOOR = new Date('2026-12-05T23:00:00Z');
  function funnelIsPc(filter){
    if(funnelVersion.value === 'pc' || funnelVersion.value === 'pc2') return true;
    return (filter.indexOf('as:') === 0 || filter.indexOf('ad:') === 0) && /Polizzen-Check/i.test(filter);
  }
  var FUNNEL_STEPS = FUNNEL_STEPS_V2;
  var funnelVersion = document.getElementById('funnelVersion');
  // Zeitpunkte der Umstellungen = erstes Ereignis der jeweiligen Version (null = noch keins)
  // Seit 5.12.2026: Umstellungszeitpunkte nur einmal pro Gerät ermitteln und merken (ändern sich nicht mehr).
  // Die Abfragen dafür lesen alle Ereignisse einer Version und haben das Firestore-Tageskontingent aufgebraucht.
  function readSwitch(k){ try{ var v = localStorage.getItem(k); var d = v ? new Date(v) : null; return d && !isNaN(d) ? d : undefined; }catch(e){ return undefined; } }
  function saveSwitch(k, d){ try{ if(d) localStorage.setItem(k, d.toISOString()); }catch(e){} }
  var funnelV2Start = readSwitch('fk_funnel_v2_start');
  var funnelV3Start = readSwitch('fk_funnel_v3_start');
  // Fragebogen mit Ergebnis (v4) läuft seit 1.12.2026: für diese Ansicht erst ab dann laden (spart Lesezugriffe)
  var V4_FLOOR = new Date('2026-11-30T23:00:00Z');
  var funnelLoadedSince = null;
  function funnelSinceFor(days){
    var d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    if(funnelVersion.value === 'v4' && d < V4_FLOOR) d = V4_FLOOR;
    if(funnelVersion.value === 'v5' && d < V5_FLOOR) d = V5_FLOOR;
    if((funnelVersion.value === 'pc' || funnelVersion.value === 'pc2') && d < PC_FLOOR) d = PC_FLOOR;
    return d;
  }
  var funnelRange = document.getElementById('funnelRange');
  var funnelSource = document.getElementById('funnelSource');
  var funnelRows = document.getElementById('funnelRows');
  var funnelFoot = document.getElementById('funnelFoot');
  var funnelDocs = [];

  function funnelMatches(d, filter){
    if(filter === 'alle') return true;
    if(isAdFilter(filter)) return adFilterMatches(filter, d.ad);
    if(filter.indexOf('noad:') === 0) return !campaignOfAd(d.ad) && d.ad !== 'link_in_bio' && (d.src || 'direkt') === filter.slice(5);
    if(filter.indexOf('src:') === 0) return (d.src || '') === filter.slice(4);
    if(filter.indexOf('dev:') === 0) return (d.dev || '') === filter.slice(4);
    return true;
  }

  // Kampagnen mit ihren Anzeigen, dann Besuche ohne (erkennbare) Anzeige nach Herkunft, dann Gerät.
  // Unbekannte Anzeigennamen (Meta-Vorschau "{{ad.name}}", "--sanitized--", IDs) zählen als "Meta, Anzeige unbekannt".
  function fillFunnelSourceOptions(){
    var ads = {}, noAd = {}, bio = false;
    funnelDocs.forEach(function(d){
      if(d.ad === 'link_in_bio'){ bio = true; return; }
      if(d.ad && campaignOfAd(d.ad)){ ads[d.ad] = 1; return; }
      noAd[d.src || 'direkt'] = 1;
    });
    var other = Object.keys(noAd).sort(function(a, b){
      var ia = SRC_ORDER.indexOf(a), ib = SRC_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    }).map(function(k){ return optHtml('noad:' + k, SRC_LABELS[k] || k); });
    if(bio) other.splice(Math.min(2, other.length), 0, optHtml('ad:link_in_bio', 'Instagram-Bio'));
    setSelectOptions(funnelSource, optHtml('alle', 'Alle Quellen') + campaignOptionsHtml(ads)
      + (other.length ? '<optgroup label="Ohne Anzeige">' + other.join('') + '</optgroup>' : '')
      + '<optgroup label="Gerät">' + optHtml('dev:mobil', 'Mobil') + optHtml('dev:desktop', 'Desktop') + '</optgroup>');
  }

  function funnelInVersion(d){
    var v = funnelVersion.value;
    var t = tsToDate(d.t);
    if(!t) return false;
    if(v === 'v4' || v === 'v5' || v === 'pc' || v === 'pc2') return true; // Zuordnung über die Marker "f4_version" bzw. "pc_seite", siehe renderFunnel()
    if(v === 'v3') return !!funnelV3Start && t >= funnelV3Start;
    if(v === 'v2') return !!funnelV2Start && t >= funnelV2Start && (!funnelV3Start || t < funnelV3Start);
    return !funnelV2Start || t < funnelV2Start;
  }

  // A/B-Test Kontaktdaten: Besuche nach Variante (Ereignis ab_A / ab_B) und Abschluss vergleichen
  function renderFunnelAB(filter){
    var byVisit = {};
    var abStart = null;
    funnelDocs.forEach(function(d){
      if(!funnelMatches(d, filter)) return;
      (byVisit[d.v] = byVisit[d.v] || {})[d.e] = 1;
      if(d.e === 'ab_A' || d.e === 'ab_B'){ var t = tsToDate(d.t); if(t && (!abStart || t < abStart)) abStart = t; }
    });
    var rows = {
      A: [ {key:'fragebogen_gesehen', label:'A · Fragebogen gesehen', sub:'Kontaktdaten am Schluss'},
           {key:'gestartet', label:'A · Einstieg beantwortet'},
           {key:'f3_erfahrung', label:'A · Kontaktschritt erreicht'},
           {key:'abgeschickt', label:'A · Abgeschickt (Lead)', final:true} ],
      B: [ {key:'fragebogen_gesehen', label:'B · Fragebogen gesehen', sub:'Kontaktdaten zuerst'},
           {key:'abgeschickt', label:'B · Abgeschickt (Lead)', final:true},
           {key:'gestartet', label:'B · danach Einstieg beantwortet', optional:true},
           {key:'fb_erfahrung', label:'B · danach alle Fragen beantwortet', optional:true} ]
    };
    var counts = {A:{}, B:{}};
    Object.keys(byVisit).forEach(function(v){
      var ev = byVisit[v];
      var variant = ev.ab_B ? 'B' : (ev.ab_A ? 'A' : null);
      if(!variant) return;
      rows[variant].forEach(function(r){ if(ev[r.key]) counts[variant][r.key] = (counts[variant][r.key] || 0) + 1; });
    });
    var max = 1;
    ['A','B'].forEach(function(k){ rows[k].forEach(function(r){ max = Math.max(max, counts[k][r.key] || 0); }); });
    var html = '';
    ['A','B'].forEach(function(k){
      var seen = counts[k].fragebogen_gesehen || 0;
      rows[k].forEach(function(r){
        var c = counts[k][r.key] || 0;
        var pct = seen ? Math.round(c / seen * 1000) / 10 : 0;
        html += '<div class="funnel-row' + (r.optional ? ' is-optional' : '') + (r.final ? ' is-final' : '') + '">'
          + '<div class="lbl">' + escapeHtml(r.label) + (r.sub ? '<small>' + escapeHtml(r.sub) + '</small>' : '') + '</div>'
          + '<div class="bar"><span style="width:' + Math.round(c / max * 100) + '%"></span></div>'
          + '<div class="cnt">' + c + '</div>'
          + '<div class="drop">' + (r.key === 'fragebogen_gesehen' ? '' : pct + ' %') + '</div>'
          + '</div>';
      });
    });
    funnelRows.innerHTML = html;
    var sA = counts.A.fragebogen_gesehen || 0, sB = counts.B.fragebogen_gesehen || 0;
    var qA = sA ? Math.round((counts.A.abgeschickt || 0) / sA * 1000) / 10 : 0;
    var qB = sB ? Math.round((counts.B.abgeschickt || 0) / sB * 1000) / 10 : 0;
    funnelFoot.textContent = abStart
      ? ('Abschlussquote ab „Fragebogen gesehen“: A ' + qA + ' % · B ' + qB + ' %. Prozent rechts = Anteil der Besucher, die den Fragebogen gesehen haben. Test lief ab ' + formatDay(abStart) + ' und wurde am 1.12.2026 beendet (seitdem immer A mit Ergebnis, siehe „Fragebogen mit Ergebnis“).')
      : 'Noch keine Daten zum A/B-Test im gewählten Zeitraum.';
  }

  function renderFunnel(){
    var filter = funnelSource.value || 'alle';
    if(funnelVersion.value === 'ab'){ renderFunnelAB(filter); return; }
    // Besuche aus Variante B (Kontaktdaten zuerst) gehören nicht in den normalen Trichter.
    // Besuche mit Ergebnis-Kontaktschritt (Marker f4_version) zählen nur in v4, nicht in v3.
    var bVisits = {}, f4Visits = {}, f4Start = null, pcVisits = {}, f5Visits = {}, f5Start = null, pc2Visits = {};
    var isPc = funnelIsPc(filter);
    funnelDocs.forEach(function(d){
      if(d.e === 'ab_B') bVisits[d.v] = 1;
      if(d.e === 'pc_seite' || d.e === 'pc_gesehen') pcVisits[d.v] = 1;
      if(d.e === 'pc2_version') pc2Visits[d.v] = 1;
      if(d.e === 'f5_version'){ f5Visits[d.v] = 1; var f5t = tsToDate(d.t); if(f5t && (!f5Start || f5t < f5Start)) f5Start = f5t; }
      if(d.e === 'f4_version'){ f4Visits[d.v] = 1; var ft = tsToDate(d.t); if(ft && (!f4Start || ft < f4Start)) f4Start = ft; }
    });
    var isV4 = !isPc && funnelVersion.value === 'v4';
    var isV5 = !isPc && funnelVersion.value === 'v5';
    var isPc2 = isPc && (funnelVersion.value === 'pc2' || (funnelVersion.value !== 'pc' && Object.keys(pc2Visits).length > 0));
    FUNNEL_STEPS = isPc ? (isPc2 ? FUNNEL_STEPS_PC2 : FUNNEL_STEPS_PC) : isV5 ? FUNNEL_STEPS_V5 : funnelVersion.value === 'v1' ? FUNNEL_STEPS_V1 : (isV4 ? FUNNEL_STEPS_V4 : (funnelVersion.value === 'v3' ? FUNNEL_STEPS_V3 : FUNNEL_STEPS_V2));
    var visitsByStep = {};
    var inVersion = 0;
    FUNNEL_STEPS.forEach(function(st){ visitsByStep[st.key] = {}; });
    funnelDocs.forEach(function(d){
      if(!funnelMatches(d, filter) || !funnelInVersion(d)) return;
      if(isPc){ if(!pcVisits[d.v]) return; if(isPc2 ? !pc2Visits[d.v] : pc2Visits[d.v]) return; }
      else {
        if(funnelVersion.value === 'v3' && (bVisits[d.v] || f4Visits[d.v])) return;
        if(isV4 && !f4Visits[d.v]) return;
        if(isV5 && !f5Visits[d.v]) return;
      }
      inVersion++;
      if(visitsByStep[d.e]) visitsByStep[d.e][d.v] = 1;
    });
    // "schritt_7 erreicht" heißt auch: Frage 5 beantwortet (Einsteiger überspringen Frage 6)
    var counts = FUNNEL_STEPS.map(function(st){ return Object.keys(visitsByStep[st.key]).length; });
    var max = Math.max.apply(null, counts.concat([1]));
    var html = '';
    var prevCount = null;
    FUNNEL_STEPS.forEach(function(st, i){
      var c = counts[i];
      var dropTxt = '', dropBad = false;
      if(st.share && prevCount !== null && prevCount > 0) dropTxt = Math.round(c / prevCount * 100) + ' %';
      if(!st.optional && prevCount !== null && prevCount > 0){
        var drop = Math.round((1 - c / prevCount) * 100);
        dropTxt = drop > 0 ? '−' + drop + ' %' : '±0 %';
        dropBad = drop >= 30 && prevCount >= 5;
      }
      html += '<div class="funnel-row' + (st.optional ? ' is-optional' : '') + (st.final ? ' is-final' : '') + '">'
        + '<div class="lbl">' + escapeHtml(st.label) + (st.sub ? '<small>' + escapeHtml(st.sub) + '</small>' : '') + '</div>'
        + '<div class="bar"><span style="width:' + Math.round(c / max * 100) + '%"></span></div>'
        + '<div class="cnt">' + c + '</div>'
        + '<div class="drop' + (dropBad ? ' bad' : '') + '">' + dropTxt + '</div>'
        + '</div>';
      if(!st.optional) prevCount = c;
    });
    funnelRows.innerHTML = html;
    var seen = counts[1], done = counts[FUNNEL_STEPS.map(function(st){ return !!st.final; }).lastIndexOf(true)];
    if(isPc){
      funnelFoot.textContent = inVersion
        ? ('Polizzen-Check-Fragebogen' + (isPc2 ? ' neu (Kontaktdaten zuerst)' : '') + (funnelVersion.value === 'pc' || funnelVersion.value === 'pc2' ? '' : ' (automatisch, weil eine Polizzen-Check-Anzeige gewählt ist)') + '. Abschlussquote ab „Fragebogen gesehen“: ' + (seen ? Math.round(done / seen * 1000) / 10 : 0) + ' %. Graue Zeilen: Anteil an der Zeile darüber. „Seite geöffnet“ enthält auch Metas Prüfbesuche direkt nach dem Anlegen einer Anzeige.')
        : 'Noch keine Polizzen-Check-Daten im gewählten Zeitraum.';
      return;
    }
    if(isV5){
      funnelFoot.textContent = inVersion
        ? ('Fragebogen neu (Kontaktdaten zuerst). Abschlussquote ab „Fragebogen gesehen“: ' + (seen ? Math.round(done / seen * 1000) / 10 : 0) + ' %. Graue Zeilen: Anteil an der Zeile darüber.' + (f5Start ? ' (Umstellung: ' + formatDay(f5Start) + ')' : ''))
        : 'Noch keine Daten seit der Umstellung auf den neuen Fragebogen.';
      return;
    }
    var sw = isV4 ? f4Start : (funnelVersion.value === 'v3' ? funnelV3Start : funnelV2Start);
    var since = sw ? ' (Umstellung: ' + formatDay(sw) + ')' : '';
    funnelFoot.textContent = inVersion
      ? ('Abschlussquote ab „Fragebogen gesehen“: ' + (seen ? Math.round(done / seen * 1000) / 10 : 0) + ' %. Rote Werte = besonders viele Abbrüche an dieser Stelle.' + (isV4 ? ' Graue Zeilen unter dem Kontaktschritt: Anteil am Kontaktschritt (gezählt seit 5.12.).' : '') + since)
      : ((isV4 && !f4Start) || (funnelVersion.value === 'v3' && !funnelV3Start) || (funnelVersion.value === 'v2' && !funnelV2Start) ? 'Noch keine Daten seit der Umstellung des Fragebogens.' : 'Noch keine Daten im gewählten Zeitraum.' + since);
  }

  function loadFunnel(){
    var days = parseInt(funnelRange.value, 10) || 30;
    var sinceDate = funnelSinceFor(days);
    var since = firebase.firestore.Timestamp.fromDate(sinceDate);
    // Umstellungszeitpunkte braucht nur die Ansicht der älteren Fragebögen
    var needSwitch = ['v1', 'v2', 'v3'].indexOf(funnelVersion.value) !== -1;
    funnelFoot.textContent = 'Lädt…';
    var v2Query = (funnelV2Start !== undefined && funnelV2Start !== null) || !needSwitch ? Promise.resolve(null) :
      db.collection('funnel_events').where('e', '>=', 'f2_').where('e', '<', 'f2`').get().then(function(snap){
        var min = null;
        snap.docs.forEach(function(doc){ var d = doc.data(); if(String(d.e || '').indexOf('f2_') !== 0) return; var t = tsToDate(d.t); if(t && (!min || t < min)) min = t; });
        // erster Besuch mit neuem Fragebogen hat schon "Seite"/"gesehen" kurz davor geloggt
        funnelV2Start = min ? new Date(min.getTime() - 30 * 60 * 1000) : null;
        saveSwitch('fk_funnel_v2_start', funnelV2Start);
      }).catch(function(err){ console.error('Umstellungszeitpunkt nicht ermittelbar:', err); funnelV2Start = null; });
    var v3Query = (funnelV3Start !== undefined && funnelV3Start !== null) || !needSwitch ? Promise.resolve(null) :
      db.collection('funnel_events').where('e', '>=', 'f3_').where('e', '<', 'f3`').get().then(function(snap){
        var min = null;
        snap.docs.forEach(function(doc){ var d = doc.data(); if(String(d.e || '').indexOf('f3_') !== 0) return; var t = tsToDate(d.t); if(t && (!min || t < min)) min = t; });
        funnelV3Start = min ? new Date(min.getTime() - 30 * 60 * 1000) : null;
        saveSwitch('fk_funnel_v3_start', funnelV3Start);
      }).catch(function(err){ console.error('Umstellungszeitpunkt v3 nicht ermittelbar:', err); funnelV3Start = null; });
    Promise.all([v2Query, v3Query]).then(function(){ return db.collection('funnel_events').where('t', '>=', since).get(); }).then(function(snap){
      funnelDocs = snap.docs.map(function(doc){
        var d = doc.data();
        // ältere Einträge: "B+-+Ad+01.10.2026" und "B - Ad 01.10.2026" als dieselbe Anzeige zählen
        if(d.ad) d.ad = adNameAt(d.ad, tsToDate(d.t));
        return d;
      });
      funnelLoadedSince = sinceDate;
      fillFunnelSourceOptions();
      renderFunnel();
    }).catch(function(err){
      console.error('Trichter konnte nicht geladen werden:', err);
      funnelFoot.textContent = 'Trichter konnte nicht geladen werden (Firestore-Regeln für funnel_events schon eingetragen?).';
    });
  }
  funnelRange.addEventListener('change', loadFunnel);
  funnelSource.addEventListener('change', renderFunnel);
  // ältere Fragebögen brauchen ältere Daten: dann nachladen, sonst nur neu zeichnen
  funnelVersion.addEventListener('change', function(){
    var days = parseInt(funnelRange.value, 10) || 7;
    if(!funnelLoadedSince || funnelSinceFor(days) < funnelLoadedSince || ['v1', 'v2', 'v3'].indexOf(funnelVersion.value) !== -1 && (funnelV2Start === undefined || funnelV3Start === undefined)) loadFunnel();
    else renderFunnel();
  });
  document.getElementById('funnelReload').addEventListener('click', loadFunnel);

  // ---- Lead-Qualität: was aus den Leads wird (Anruf → Termin → Abschluss) ----
  // Die Anzeige je Lead kommt aus den anonymen funnel_events: Das Ereignis "abgeschickt" entsteht
  // im selben Moment wie der Lead und trägt Quelle und Anzeige. Zuordnung über den Zeitpunkt
  // (höchstens 2 Minuten Abstand), dadurch auch für alle älteren Leads.
  var qualityRange = document.getElementById('qualityRange');
  var qualitySource = document.getElementById('qualitySource');
  var qualityRows = document.getElementById('qualityRows');
  var qualityKpis = document.getElementById('qualityKpis');
  var qualityFoot = document.getElementById('qualityFoot');
  var submitEvents = null;     // [{t: Date, ad, src}] oder null, solange nicht geladen
  var leadAttribution = {};    // leadId -> {ad, src} | null (nicht zuordenbar)

  function loadLeadAttribution(){
    db.collection('funnel_events').where('e', 'in', ['abgeschickt', 'pc_abgeschickt']).get().then(function(snap){
      submitEvents = snap.docs.map(function(doc){
        var d = doc.data();
        var t = tsToDate(d.t);
        return { t: t, ad: d.ad ? adNameAt(d.ad, t) : '', src: d.src || '', e: d.e };
      }).filter(function(e){ return e.t; });
      matchAttribution();
      if(sourceFilter && isAdFilter(sourceFilter.value)) renderTable(allLeadDocs);
      renderQuality();
    }).catch(function(err){
      console.error('Anzeigen-Zuordnung konnte nicht geladen werden:', err);
      submitEvents = [];
      matchAttribution();
      renderQuality();
    });
  }
  function matchAttribution(){
    leadAttribution = {};
    if(!submitEvents) return;
    var used = {};
    var pairs = [];
    allLeadDocs.forEach(function(doc){
      var lead = doc.data();
      if(lead.source !== 'erstgespraech_funnel' && !isPolizzen(lead)) return;
      var wantEvent = isPolizzen(lead) ? 'pc_abgeschickt' : 'abgeschickt';
      var c = tsToDate(lead.createdAt);
      if(!c) return;
      submitEvents.forEach(function(ev, i){
        if(ev.e !== wantEvent) return;
        var diff = Math.abs(ev.t - c);
        if(diff <= 120000) pairs.push({ id: doc.id, i: i, diff: diff });
      });
    });
    pairs.sort(function(a, b){ return a.diff - b.diff; });
    pairs.forEach(function(p){
      if(used[p.i] || leadAttribution[p.id]) return;
      used[p.i] = true;
      leadAttribution[p.id] = { ad: submitEvents[p.i].ad, src: submitEvents[p.i].src };
    });
    fillLeadSourceOptions();
  }
  function leadAdKey(doc){
    var lead = doc.data();
    if(isPolizzen(lead)) return 'polizzen';
    if(isManual(lead)) return 'manuell';
    if(lead.source !== 'erstgespraech_funnel') return 'kontakt';
    var a = leadAttribution[doc.id];
    if(!a) return '__unknown';
    return a.ad ? 'ad:' + a.ad : '__none';
  }
  function fillQualitySourceOptions(){
    var ads = {};
    allLeadDocs.forEach(function(doc){ var a = leadAttribution[doc.id]; if(a && a.ad && campaignOfAd(a.ad)) ads[a.ad] = 1; });
    setSelectOptions(qualitySource, optHtml('alle', 'Alle Quellen')
      + '<optgroup label="Art der Anfrage">' + optHtml('typ:funnel', 'Erstgespräch-Fragebogen') + optHtml('typ:polizzen', 'Polizzen-Check')
      + optHtml('typ:kontakt', 'Kontaktformular') + optHtml('typ:manuell', 'Manuell angelegt') + '</optgroup>'
      + campaignOptionsHtml(ads)
      + '<optgroup label="Sonstiges">' + optHtml('__none', 'Fragebogen ohne Anzeige') + optHtml('__unknown', 'Fragebogen, Anzeige unbekannt') + '</optgroup>');
  }
  function qualityMatches(doc, filter){
    var lead = doc.data();
    // Manuell angelegte Leads kamen nicht über die Website: nur wenn ausdrücklich gewählt
    if(filter === 'typ:manuell') return isManual(lead);
    if(isManual(lead)) return false;
    if(filter === 'alle') return true;
    if(filter === 'typ:funnel') return lead.source === 'erstgespraech_funnel';
    if(filter === 'typ:kontakt') return lead.source !== 'erstgespraech_funnel' && !isPolizzen(lead);
    if(filter === 'typ:polizzen') return isPolizzen(lead);
    if(isAdFilter(filter)){ var a = leadAttribution[doc.id]; return !!a && adFilterMatches(filter, a.ad); }
    return leadAdKey(doc) === filter;
  }
  function pct(a, b){ return b > 0 ? Math.round(a / b * 100) + ' %' : '–'; }

  function renderQuality(){
    if(!qualityRows) return;
    fillQualitySourceOptions();
    var days = parseInt(qualityRange.value, 10) || 0;
    var since = days ? Date.now() - days * 864e5 : 0;
    var filter = qualitySource.value || 'alle';
    var docs = allLeadDocs.filter(function(doc){
      var lead = doc.data();
      if(lead.deleted) return false;
      var c = tsToDate(lead.createdAt);
      if(since && (!c || c.getTime() < since)) return false;
      return qualityMatches(doc, filter);
    });
    // Seit 14.11.2026: ein Termin = Kennenlerngespräch (intern 'erst'), weitere Termine = Folgeberatung ('beratung').
    // Abschluss kann aus beiden kommen. Ältere Daten (Erstgespräch/Beratung) werden genauso gezählt.
    var HELD = { beratung: 1, kein_interesse: 1, abschluss: 1, kein_abschluss: 1 };
    var n = { leads: 0, called: 0, reached: 0, erstSet: 0, erstHeld: 0, won: 0, erstOpen: 0, berSet: 0, berHeld: 0 };
    var k = { erstOk: 0, erstNo: 0, erstCancel: 0, berOk: 0, berNo: 0, berCancel: 0, kiPhone: 0, kiAfter: 0, unreachable: 0, eh: 0 };
    docs.forEach(function(doc){
      var lead = doc.data();
      var appts = apptsOf(lead);
      var erst = appts.filter(function(a){ return a.type === 'erst'; });
      var ber = appts.filter(function(a){ return a.type === 'beratung'; });
      var calls = lead.calls || [];
      var st = lead.status || '';
      var reached = wasReached(lead) || appts.length > 0 || st === 'termin' || st === 'kein_interesse' || st === 'abschluss';
      var erstSet = appts.length > 0 || (st === 'termin' && !appts.length);
      var erstHeld = erst.some(function(a){ return HELD[a.result]; }) || ber.length > 0;
      var won = appts.some(function(a){ return a.result === 'abschluss'; });
      n.leads++;
      if(calls.length || reached) n.called++;
      if(reached) n.reached++;
      if(erstSet) n.erstSet++;
      if(erstHeld) n.erstHeld++;
      if(won) n.won++;
      if(ber.length) n.berSet++;
      if(ber.some(function(a){ return HELD[a.result]; })) n.berHeld++;
      if(erstSet && !erstHeld && (erst.some(function(a){ return !a.result; }) || (st === 'termin' && !appts.length))) n.erstOpen++;
      appts.forEach(function(a){
        var isErst = a.type === 'erst';
        if(HELD[a.result]){ if(isErst) k.erstOk++; else k.berOk++; }
        else if(a.result === 'noshow'){ if(isErst) k.erstNo++; else k.berNo++; }
        else if(a.result === 'abgesagt'){ if(isErst) k.erstCancel++; else k.berCancel++; }
        if(a.result === 'kein_interesse' || a.result === 'kein_abschluss') k.kiAfter++;
        if(a.result === 'abschluss') k.eh += Number(a.booked) || 0;
      });
      var kiCall = calls.some(function(c){ return c.outcome === 'kein_interesse'; });
      if(!erstSet && (kiCall || st === 'kein_interesse')) k.kiPhone++;
      if(!reached && calls.length >= MAX_CALLS) k.unreachable++;
    });

    var steps = [
      ['leads', 'Leads', 'im Zeitraum eingegangen'],
      ['called', 'Angerufen', 'mindestens ein Anruf'],
      ['reached', 'Erreicht', 'mindestens einmal abgehoben'],
      ['erstSet', 'Kennenlerngespräch vereinbart', n.erstOpen ? 'davon ' + n.erstOpen + ' noch offen' : ''],
      ['erstHeld', 'Kennenlerngespräch stattgefunden', ''],
      ['won', 'Abschluss', fmtEh(k.eh) + ' EH']
    ];
    var max = Math.max(n.leads, 1), prev = null, html = '';
    steps.forEach(function(s, i){
      var c = n[s[0]];
      var conv = prev === null ? '' : pct(c, prev);
      var weak = prev !== null && prev >= 5 && c / prev < 0.5;
      html += '<div class="funnel-row' + (i === steps.length - 1 ? ' is-final' : '') + '">' +
        '<div class="lbl">' + s[1] + (s[2] ? '<small>' + escapeHtml(s[2]) + '</small>' : '') + '</div>' +
        '<div class="bar"><span style="width:' + Math.round(c / max * 100) + '%"></span></div>' +
        '<div class="cnt">' + c + '</div>' +
        '<div class="drop' + (weak ? ' bad' : '') + '">' + conv + '</div></div>';
      prev = c;
    });
    qualityRows.innerHTML = html;

    var erstAll = k.erstOk + k.erstNo + k.erstCancel, berAll = k.berOk + k.berNo + k.berCancel;
    var tiles = [
      ['Show-up Kennenlerngespräch', pct(k.erstOk, erstAll), erstAll ? k.erstOk + ' von ' + erstAll + ' stattgefunden' : 'noch keine Ergebnisse'],
      ['Folgeberatungen', String(n.berSet), n.berSet ? n.berHeld + ' stattgefunden · Show-up ' + pct(k.berOk, berAll) : 'noch keine'],
      ['Ausfälle', String(k.erstNo + k.berNo + k.erstCancel + k.berCancel), (k.erstNo + k.berNo) + ' nicht erschienen · ' + (k.erstCancel + k.berCancel) + ' abgesagt'],
      ['Kein Interesse', String(k.kiPhone + k.kiAfter), k.kiPhone + ' am Telefon · ' + k.kiAfter + ' nach dem Gespräch'],
      ['Nicht erreichbar', String(k.unreachable), MAX_CALLS + ' Anrufe ohne Erfolg'],
      ['EH pro Abschluss', n.won ? fmtEh(k.eh / n.won) : '–', n.won + (n.won === 1 ? ' Abschluss' : ' Abschlüsse')],
      ['EH pro Lead', n.leads ? fmtEh(k.eh / n.leads) : '–', 'Wert eines Leads im Schnitt']
    ];
    qualityKpis.innerHTML = tiles.map(function(t){
      return '<div class="q-kpi"><div class="q-lbl">' + t[0] + '</div><div class="q-num">' + t[1] + '</div><div class="q-sub">' + escapeHtml(t[2]) + '</div></div>';
    }).join('');

    var unknown = allLeadDocs.filter(function(doc){ return !doc.data().deleted && leadAdKey(doc) === '__unknown'; }).length;
    qualityFoot.textContent = (submitEvents === null ? 'Anzeigen werden zugeordnet… ' : '') +
      'Prozent = Anteil der Vorstufe, rot = weniger als die Hälfte kommt weiter. Show-up zählt nur Termine mit eingetragenem Ergebnis.' +
      (unknown ? ' ' + unknown + (unknown === 1 ? ' Fragebogen-Lead ließ' : ' Fragebogen-Leads ließen') + ' sich keiner Anzeige zuordnen (z. B. eigene Tests oder Leads von vor dem Tracking).' : '');
  }
  qualityRange.addEventListener('change', renderQuality);
  qualitySource.addEventListener('change', renderQuality);

  function stopLeadsListener(){
    if(unsubscribeLeads){ unsubscribeLeads(); unsubscribeLeads = null; }
  }

  // ---- Push-Benachrichtigungen bei neuen Leads (Web-App am Homescreen) ----
  var VAPID_PUBLIC_KEY = 'BHl_Jyy4DgvIaQpphE_GkVcx2IcQYnY2MhAEhH1K4f5wh7f_LYxOX_B4pK37rNkTU7i5fvJ3LN0H4o-zo3IevPA';
  var pushBar = document.getElementById('pushBar');
  var pushHint = document.getElementById('pushHint');
  var pushToggleBtn = document.getElementById('pushToggleBtn');
  var pushTestBtn = document.getElementById('pushTestBtn');
  var pushSubsDoc = db.collection('push').doc('subscriptions');
  var pushSupported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isStandalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var pushActive = false;

  if('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')){
    navigator.serviceWorker.register('/sw.js').catch(function(err){ console.warn('Service Worker nicht registriert:', err); });
  }

  function b64uToUint8(s){
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while(s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for(var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function subscriptionId(endpoint){
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)).then(function(buf){
      return Array.prototype.map.call(new Uint8Array(buf).slice(0, 10), function(b){ return ('0' + b.toString(16)).slice(-2); }).join('');
    });
  }
  function deviceLabel(){
    if(isIOS) return 'iPhone/iPad';
    if(/Android/.test(navigator.userAgent)) return 'Android';
    if(/Mac/.test(navigator.platform)) return 'Mac';
    return 'Computer';
  }
  function setPushUI(hint, opts){
    opts = opts || {};
    pushHint.textContent = hint;
    pushActive = !!opts.active;
    pushBar.classList.toggle('is-active', pushActive);
    pushToggleBtn.hidden = !opts.button;
    pushToggleBtn.textContent = pushActive ? 'Deaktivieren' : 'Auf diesem Gerät aktivieren';
    pushToggleBtn.className = pushActive ? 'btn ghost' : 'btn';
    pushToggleBtn.disabled = false;
    pushTestBtn.hidden = !pushActive;
  }
  function currentSubscription(){
    return navigator.serviceWorker.ready.then(function(reg){ return reg.pushManager.getSubscription(); });
  }
  function refreshPushUI(){
    pushBar.hidden = false;
    if(!pushSupported){
      if(isIOS && !isStandalone){
        setPushUI('Am iPhone geht das nur als App: in Safari auf Teilen → „Zum Home-Bildschirm“, dann das Dashboard über das neue Symbol öffnen und hier aktivieren.');
      } else {
        setPushUI('Dieser Browser unterstützt keine Benachrichtigungen.');
      }
      return;
    }
    if(Notification.permission === 'denied'){
      setPushUI('Benachrichtigungen sind für diese Seite blockiert. Am iPhone erlaubst du sie unter Einstellungen → Mitteilungen → flexo.kapital, am Computer in den Website-Einstellungen des Browsers.');
      return;
    }
    currentSubscription().then(function(sub){
      if(sub) setPushUI('Du bekommst auf diesem Gerät eine Mitteilung, sobald ein neuer Lead eingeht.', {button: true, active: true});
      else setPushUI('Lass dich auf diesem Gerät benachrichtigen, sobald ein neuer Lead eingeht.', {button: true});
    }).catch(function(){
      setPushUI('Benachrichtigungen konnten nicht geprüft werden. Bitte Seite neu laden.');
    });
  }
  function enablePush(){
    // requestPermission muss direkt im Klick passieren (sonst blockt iOS)
    return Notification.requestPermission().then(function(perm){
      if(perm !== 'granted') throw new Error('keine Erlaubnis');
      return navigator.serviceWorker.ready;
    }).then(function(reg){
      return reg.pushManager.getSubscription().then(function(existing){
        return existing || reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64uToUint8(VAPID_PUBLIC_KEY)});
      });
    }).then(function(sub){
      var j = sub.toJSON();
      return subscriptionId(j.endpoint).then(function(id){
        var subs = {};
        subs[id] = {endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: deviceLabel(), created: firebase.firestore.FieldValue.serverTimestamp()};
        return pushSubsDoc.set({subs: subs}, {merge: true});
      });
    });
  }
  function disablePush(){
    return currentSubscription().then(function(sub){
      if(!sub) return;
      return subscriptionId(sub.endpoint).then(function(id){
        return pushSubsDoc.update(new firebase.firestore.FieldPath('subs', id), firebase.firestore.FieldValue.delete())
          .catch(function(){ /* Eintrag gab es schon nicht mehr */ })
          .then(function(){ return sub.unsubscribe(); });
      });
    });
  }
  pushToggleBtn.addEventListener('click', function(){
    pushToggleBtn.disabled = true;
    (pushActive ? disablePush() : enablePush()).then(refreshPushUI).catch(function(err){
      console.error('Push-Einstellung fehlgeschlagen:', err);
      refreshPushUI();
      if(Notification.permission !== 'denied') pushHint.textContent = 'Das hat nicht geklappt (' + (err && err.message || err) + '). Bitte nochmal versuchen.';
    });
  });
  pushTestBtn.addEventListener('click', function(){
    pushTestBtn.disabled = true;
    fetch('/api/lead-notify', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({src: 'test'})})
      .then(function(r){ return r.json(); })
      .then(function(res){
        pushHint.textContent = res.sent ? ('Test an ' + res.sent + (res.sent === 1 ? ' Gerät' : ' Geräte') + ' gesendet. Die Mitteilung sollte gleich erscheinen.') : ('Test nicht gesendet' + (res.error ? ': ' + res.error : '.'));
      })
      .catch(function(){ pushHint.textContent = 'Test konnte nicht gesendet werden.'; })
      .then(function(){ pushTestBtn.disabled = false; });
  });

  auth.onAuthStateChanged(function(user){
    if(!user){
      stopLeadsListener();
      setSignedOutLayout();
      userRow.hidden = true;
      showOnly(loginGate);
      return;
    }
    if(user.email !== ALLOWED_EMAIL){
      stopLeadsListener();
      setSignedOutLayout();
      userRow.hidden = true;
      showOnly(deniedGate);
      return;
    }
    userEmail.textContent = user.email;
    userRow.hidden = false;
    showOnly(null);
    signedIn = true;
    viewNav.hidden = false;
    applyView(viewFromHash());
    // eigene Website-Besuche auf diesem Gerät nicht mehr im Trichter zählen
    try{ localStorage.setItem('fk_notrack', '1'); }catch(e){}
    startLeadsListener();
    loadFunnel();
    loadLeadAttribution();
    refreshPushUI();
  });
})();
