// Österreichisches Datums- und Zeitformat für alle Datums-/Uhrzeitfelder im Dashboard und im EFS-Bereich (ab 9.12.2026).
//
// Native Felder (datetime-local, date, time) zeigen das Format des Geräts bzw. Browsers – am Mac auf Englisch z. B.
// „12/16/2026, 07:00 PM“. Dieses Skript legt über jedes solche Feld einen Kalender (flatpickr, js/vendor) auf Deutsch
// mit 24 h: Anzeige „16.12.2026, 19:00“, „16.12.2026“ bzw. „19:00“, Woche ab Montag, Jänner statt Januar.
//
// Der eigentliche Feldwert bleibt genau wie bei den nativen Feldern (2026-12-16T19:00 / 2026-12-16 / 19:00).
// dashboard.js und efs.js müssen deshalb nichts davon wissen: .value lesen/setzen, .focus() und das change-Ereignis
// funktionieren wie vorher. Gespeichert wird weiterhin als Zeitpunkt (Firestore-Timestamp/ISO), unabhängig vom Format.
//
// Neue Felder (z. B. nach jedem Neuzeichnen der Lead-Tabelle) werden automatisch erkannt; dashboard.js ruft zusätzlich
// window.flexoDatum.enhance(root) direkt nach dem Zeichnen auf, damit der Fokus/Wert beim Live-Update erhalten bleibt.
(function(){
  if(!window.flatpickr || !window.HTMLInputElement) return;

  var DE_AT = {
    weekdays: {
      shorthand: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
      longhand: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
    },
    months: {
      shorthand: ['Jän', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
      longhand: ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
    },
    firstDayOfWeek: 1,
    weekAbbreviation: 'KW',
    rangeSeparator: ' bis ',
    scrollTitle: 'Zum Ändern scrollen',
    toggleTitle: 'Zum Umschalten klicken',
    time_24hr: true
  };

  var KINDS = {
    'datetime-local': { kind: 'datetime', dateFormat: 'Y-m-d\\TH:i', altFormat: 'd.m.Y, H:i', enableTime: true, ph: 'TT.MM.JJJJ, hh:mm', size: 17 },
    'date':           { kind: 'date', dateFormat: 'Y-m-d', altFormat: 'd.m.Y', ph: 'TT.MM.JJJJ', size: 10 },
    'time':           { kind: 'time', dateFormat: 'H:i', altFormat: 'H:i', enableTime: true, noCalendar: true, ph: 'hh:mm', size: 5 }
  };
  var SELECTOR = 'input[type="datetime-local"], input[type="date"], input[type="time"]';
  var VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  var live = [];

  // Kalender von Feldern, die nicht mehr auf der Seite sind, aufräumen (liegen sonst unsichtbar im <body>)
  function sweep(){
    live = live.filter(function(fp){
      if(fp.input && fp.input.isConnected) return true;
      try{ fp.destroy(); }catch(e){}
      return false;
    });
  }

  function addFooter(fp){
    var foot = document.createElement('div');
    foot.className = 'dt-foot';
    foot.innerHTML = '<button type="button" class="dt-clear">Leeren</button><button type="button" class="dt-done">Fertig</button>';
    foot.querySelector('.dt-clear').addEventListener('click', function(){ fp.clear(); fp.close(); });
    foot.querySelector('.dt-done').addEventListener('click', function(){ fp.close(); });
    fp.calendarContainer.appendChild(foot);
  }

  function enhanceInput(input){
    if(input._dtFp) return;
    var k = KINDS[(input.getAttribute('type') || '').toLowerCase()];
    if(!k) return;
    var cls = (input.className || '').trim();
    var fp;
    try{
      fp = window.flatpickr(input, {
        locale: DE_AT, time_24hr: true, disableMobile: true, allowInput: false,
        altInput: true, altFormat: k.altFormat, dateFormat: k.dateFormat,
        // Anzeige-Feld bekommt dieselben Klassen wie das Original (Styles wie .appt-row input, .todo-due-input greifen weiter)
        altInputClass: 'dt-alt dt-' + k.kind + (cls ? ' ' + cls : ''),
        enableTime: !!k.enableTime, noCalendar: !!k.noCalendar, minuteIncrement: 5,
        monthSelectorType: 'static',
        onReady: function(_, __, inst){ addFooter(inst); }
      });
    }catch(e){ return; }
    if(!fp || !fp.altInput) return;
    var alt = fp.altInput;
    input._dtFp = fp;
    alt._dtFor = input;
    if(!alt.placeholder) alt.placeholder = k.ph;
    if(input.title) alt.title = input.title;
    alt.size = k.size;
    alt.setAttribute('autocomplete', 'off');
    alt.setAttribute('inputmode', 'none');

    // Wert von außen setzen (input.value = '…') → Anzeige mitziehen. flatpickr selbst setzt denselben Wert,
    // den es schon ausgewählt hat; dann passiert nichts weiter.
    var syncing = false;
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: function(){ return VALUE.get.call(this); },
      set: function(v){
        v = (v === undefined || v === null) ? '' : String(v);
        VALUE.set.call(this, v);
        if(syncing) return; // flatpickr schreibt gerade selbst
        var cur = fp.selectedDates.length ? fp.formatDate(fp.selectedDates[0], k.dateFormat) : '';
        if(v === cur) return;
        syncing = true;
        try{ if(v) fp.setDate(v, false, k.dateFormat); else fp.clear(false); }
        finally{ syncing = false; }
      }
    });
    // .focus() auf das Original (z. B. „Termin“-Knopf, neuer Lead) → Anzeige-Feld, öffnet den Kalender
    input.focus = function(opts){ alt.focus(opts); };
    // Entf/Rücktaste im Anzeige-Feld leert es
    alt.addEventListener('keydown', function(e){
      if(e.key === 'Backspace' || e.key === 'Delete'){ e.preventDefault(); fp.clear(); }
      else if(e.key === 'Enter'){ e.preventDefault(); fp.close(); }
    });
    live.push(fp);
  }

  // Nur sichtbare Felder: In der Lead-Tabelle stehen die (zugeklappten) Details aller Leads im HTML –
  // die bekommen ihren Kalender erst, wenn sie sichtbar werden (Aufklappen, „Folgeberatung vereinbart“ …).
  function visible(el){ return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); }
  function enhance(root){
    sweep();
    root = root || document;
    var list = root.querySelectorAll ? root.querySelectorAll(SELECTOR) : [];
    for(var i = 0; i < list.length; i++){ if(visible(list[i])) enhanceInput(list[i]); }
  }

  // Automatisch für alles, was später dazukommt (Lead-Details, EFS-Personen, Formulare)
  var queued = false;
  function schedule(){
    if(queued) return;
    queued = true;
    (window.queueMicrotask || function(f){ Promise.resolve().then(f); })(function(){ queued = false; enhance(document); });
  }
  if(window.MutationObserver){
    new MutationObserver(function(muts){
      for(var i = 0; i < muts.length; i++){
        if(muts[i].type === 'attributes' || muts[i].addedNodes.length || muts[i].removedNodes.length){ schedule(); return; }
      }
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  }
  // Sicherheitsnetz: natives Feld, das trotzdem noch nicht umgestellt ist, beim ersten Antippen umstellen
  function lazy(e){
    var el = e.target;
    if(!el || el.tagName !== 'INPUT' || el._dtFp || !KINDS[(el.getAttribute('type') || '').toLowerCase()]) return;
    e.preventDefault();
    enhanceInput(el);
    if(el._dtFp){ var fp = el._dtFp; setTimeout(function(){ fp.altInput.focus(); fp.open(); }, 0); }
  }
  document.addEventListener('pointerdown', lazy, true);
  document.addEventListener('focusin', lazy, true);

  // Zu welchem Original-Feld gehört ein Element (Anzeige-Feld oder etwas im offenen Kalender)?
  // dashboard.js merkt sich so beim Live-Update das Feld, in dem gerade ein Datum gewählt wird.
  function ownerOf(el){
    if(!el) return null;
    if(el._dtFor) return el._dtFor;
    for(var i = 0; i < live.length; i++){
      if(live[i].calendarContainer && live[i].calendarContainer.contains(el)) return live[i].input;
    }
    return null;
  }

  window.flexoDatum = { enhance: enhance, ownerOf: ownerOf };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ enhance(document); });
  else enhance(document);
})();
