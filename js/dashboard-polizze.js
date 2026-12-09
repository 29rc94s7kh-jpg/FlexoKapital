// Dashboard: hochgeladene Polizzen beim Lead (ab 9.12.2026). Greift nicht in js/dashboard.js ein.
// - In der Lead-Tabelle bekommt ein Lead mit Upload ein Büroklammer-Zeichen mit Anzahl.
// - Im aufgeklappten Polizzen-Check-Lead erscheint rechts die Karte „Polizze“ mit Vorschaubildern:
//   antippen = Datei öffnen, × = Datei löschen. Dateien kommen nur mit deinem Login vom Worker (worker/polizze.js).
// dashboard.js zeichnet die Tabelle bei jedem Live-Update neu; die Karte wird dann aus dem Zwischenspeicher
// sofort wieder eingesetzt (kein neues Laden, kein Flackern).
(function(){
  if(!window.firebase || !firebase.auth) return;
  var body = document.getElementById('leadsBody');
  if(!body) return;

  var counts = null, countsAt = 0, countsLoading = false, apiOff = false;
  var files = {};      // leadId -> {list, at} | 'loading'
  var blobs = {};      // key -> objectURL

  var CLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.5 12.6 21a5 5 0 0 1-7.1-7.1L14 5.4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 8.4"/></svg>';
  var DOC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function token(){ var u = firebase.auth().currentUser; return u ? u.getIdToken() : Promise.reject(new Error('nicht angemeldet')); }
  function api(path, opts){
    return token().then(function(t){
      opts = opts || {};
      opts.headers = {'Authorization': 'Bearer ' + t};
      return fetch('/api/polizze/' + path, opts);
    }).then(function(r){
      var json = /json/.test(r.headers.get('Content-Type') || '');
      if(r.status === 503 || r.status === 404 || !json){ apiOff = true; throw new Error('off'); }
      return r.json().then(function(d){ if(!r.ok) throw new Error(d.error || ('HTTP ' + r.status)); return d; });
    });
  }
  function when(iso){
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('de-AT', {day: '2-digit', month: '2-digit'}) + ', ' + d.toLocaleTimeString('de-AT', {hour: '2-digit', minute: '2-digit'});
  }

  // ---- Zähler für die Tabelle ----
  function loadCounts(force){
    if(apiOff || countsLoading || (!force && counts && Date.now() - countsAt < 60000)) return;
    countsLoading = true;
    api('summary').then(function(d){ counts = d.counts || {}; countsAt = Date.now(); decorate(); })
      .catch(function(){}).then(function(){ countsLoading = false; });
  }

  // ---- Karte im aufgeklappten Lead ----
  function loadFiles(id, force){
    if(apiOff) return;
    if(files[id] === 'loading' || (!force && files[id] && Date.now() - files[id].at < 60000)) return;
    files[id] = 'loading';
    api('list?id=' + encodeURIComponent(id)).then(function(d){
      files[id] = {list: d.files || [], at: Date.now()};
      if(counts){ counts[id] = files[id].list.length; }
    }).catch(function(e){ files[id] = {list: [], at: Date.now(), error: e.message === 'off' ? null : e.message}; })
      .then(decorate);
  }
  function thumb(f){
    var isImg = /^image\/(jpeg|png|webp)$/.test(f.type);
    var url = blobs[f.key];
    if(isImg && !url && url !== null){
      blobs[f.key] = null; // lädt
      token().then(function(t){ return fetch('/api/polizze/file?key=' + encodeURIComponent(f.key), {headers: {'Authorization': 'Bearer ' + t}}); })
        .then(function(r){ return r.ok ? r.blob() : null; })
        .then(function(b){ if(b){ blobs[f.key] = URL.createObjectURL(b); decorate(); } })
        .catch(function(){});
    }
    return '<button type="button" class="pz-tile' + (isImg ? '' : ' is-doc') + '" data-key="' + esc(f.key) + '" title="' + esc(f.name) + ' öffnen">' +
      (isImg && url ? '<img alt="" src="' + url + '">' : '<span class="pz-doc">' + DOC + '<b>' + (f.type === 'application/pdf' ? 'PDF' : 'FOTO') + '</b></span>') +
      '<span class="pz-name">' + esc(f.name) + '</span></button>' +
      '<button type="button" class="pz-del" data-key="' + esc(f.key) + '" aria-label="' + esc(f.name) + ' löschen" title="Löschen">&times;</button>';
  }
  function cardHtml(id){
    var st = files[id];
    var head = '<div class="label-sm">Polizze' + (st && st.list && st.list.length ? ' (' + st.list.length + ')' : '') +
      '<button type="button" class="pz-reload" title="Neu laden" aria-label="Neu laden">&#x21bb;</button></div>';
    if(!st || st === 'loading') return head + '<p class="pz-empty">Lädt …</p>';
    if(st.error) return head + '<p class="pz-empty">Konnte nicht geladen werden: ' + esc(st.error) + '</p>';
    if(!st.list.length) return head + '<p class="pz-empty">Noch nichts hochgeladen.</p>';
    var last = st.list[st.list.length - 1];
    return head + '<div class="pz-grid">' + st.list.map(function(f){ return '<div class="pz-item">' + thumb(f) + '</div>'; }).join('') + '</div>' +
      '<p class="pz-when">Zuletzt hochgeladen am ' + esc(when(last.uploaded)) + '</p>';
  }

  // ---- in die (neu gezeichnete) Tabelle einsetzen ----
  var applying = false;
  function decorate(){
    if(applying) return;
    applying = true;
    try{
      Array.prototype.forEach.call(body.querySelectorAll('tr.lead-row'), function(row){
        var id = row.getAttribute('data-id'), n = counts && counts[id];
        var cell = row.querySelector('.cell-name'), badge = cell && cell.querySelector('.pz-badge');
        if(n && cell && !badge){ cell.insertAdjacentHTML('beforeend', '<span class="pz-badge" title="Polizze hochgeladen">' + CLIP + n + '</span>'); }
        else if(badge && !n){ badge.remove(); }
        else if(badge && n && badge.textContent !== String(n)){ badge.innerHTML = CLIP + n; }
      });
      var open = body.querySelector('tr.lead-row.is-open');
      if(!open || !open.querySelector('.badge.polizzen')) return;
      var id = open.getAttribute('data-id');
      var side = open.nextElementSibling && open.nextElementSibling.querySelector('.ld-side');
      if(!side) return;
      if(!files[id]) loadFiles(id);
      var card = side.querySelector('.pz-card');
      if(!card){
        card = document.createElement('section');
        card.className = 'ld-card pz-card';
        card.setAttribute('data-lead', id);
        side.insertBefore(card, side.firstChild);
      }
      var html = cardHtml(id);
      if(card._html !== html){ card.innerHTML = html; card._html = html; }
    } finally { applying = false; }
  }

  // Klicks in der Karte (öffnen, löschen, neu laden)
  body.addEventListener('click', function(e){
    var t = e.target.closest && e.target.closest('.pz-card button');
    if(!t) return;
    e.stopPropagation();
    var card = t.closest('.pz-card'), id = card.getAttribute('data-lead');
    if(t.classList.contains('pz-reload')){ loadFiles(id, true); loadCounts(true); decorate(); return; }
    var key = t.getAttribute('data-key');
    if(t.classList.contains('pz-tile')){
      var win = window.open('', '_blank');
      token().then(function(tk){ return fetch('/api/polizze/file?key=' + encodeURIComponent(key), {headers: {'Authorization': 'Bearer ' + tk}}); })
        .then(function(r){ if(!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
        .then(function(b){ var u = URL.createObjectURL(b); if(win) win.location.href = u; else window.open(u, '_blank'); })
        .catch(function(err){ if(win) win.close(); alert('Datei konnte nicht geöffnet werden (' + err.message + ').'); });
      return;
    }
    if(t.classList.contains('pz-del')){
      var name = (t.getAttribute('aria-label') || '').replace(/ löschen$/, '');
      if(!confirm('„' + name + '“ endgültig löschen? Das lässt sich nicht rückgängig machen.')) return;
      api('file?key=' + encodeURIComponent(key), {method: 'DELETE'}).then(function(){
        if(blobs[key]){ URL.revokeObjectURL(blobs[key]); delete blobs[key]; }
        loadFiles(id, true); loadCounts(true);
      }).catch(function(err){ alert('Löschen hat nicht geklappt (' + err.message + ').'); });
    }
  }, true);

  new MutationObserver(function(){ decorate(); }).observe(body, {childList: true});
  firebase.auth().onAuthStateChanged(function(u){ if(u){ loadCounts(true); } });
  // alle 2 Minuten nachsehen, solange das Dashboard offen ist
  setInterval(function(){ if(!document.hidden) loadCounts(true); }, 120000);
})();
