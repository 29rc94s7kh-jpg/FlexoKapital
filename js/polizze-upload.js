// Polizze hochladen (ab 9.12.2026) – Oberfläche für den Danke-Schritt im Polizzen-Check (#pcUpload)
// und die eigene Seite polizze-hochladen.html (Link aus der Bestätigungsmail).
// Server: worker/polizze.js (POST /api/polizze/upload, /api/polizze/done). Gespeichert wird nur mit Zustimmung.
// Fotos werden vor dem Hochladen verkleinert (max. 2600 px, gut lesbar), PDFs gehen unverändert.
// Vorschau ohne Speichern: Lead-ID „vorschau“ (z. B. polizze-hochladen.html?id=vorschau) oder lokal ohne Worker.
(function(){
  var MAX_BYTES = 15 * 1024 * 1024, MAX_FILES = 20, MAX_EDGE = 2600;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

  var ICON = {
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/></svg>',
    cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.5 12.6 21a5 5 0 0 1-7.1-7.1L14 5.4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 8.4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path class="pu-check-path" d="M5 12.5 10 17.5 19 7"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>'
  };

  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function fmtSize(b){ return b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function isPdf(f){ return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); }
  function isImage(f){ return /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|avif)$/i.test(f.name); }

  // Foto verkleinern (nur wenn groß); klappt es nicht (z. B. HEIC außerhalb von Safari), geht das Original
  function shrink(file){
    if(!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return Promise.resolve(file);
    return new Promise(function(resolve){
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function(){
        var w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, MAX_EDGE / Math.max(w, h));
        if(s === 1 && file.size < 2.5 * 1048576 && file.type !== 'image/heic' && file.type !== 'image/heif'){ URL.revokeObjectURL(url); resolve(file); return; }
        var c = document.createElement('canvas');
        c.width = Math.round(w * s); c.height = Math.round(h * s);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function(b){
          if(!b || b.size >= file.size){ resolve(file); return; }
          resolve(new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', {type: 'image/jpeg'}));
        }, 'image/jpeg', 0.86);
      };
      img.onerror = function(){ URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function create(root, opts){
    opts = opts || {};
    var leadId = null, demo = false, state = 'wait', queue = [], busy = false, okCount = 0, batchOk = 0;
    var datenschutz = opts.datenschutzHref || '/#datenschutz';

    root.classList.add('pu');
    root.innerHTML =
      '<div class="pu-head">' +
        '<div class="pu-icon" aria-hidden="true">' + ICON.doc + '</div>' +
        '<div class="pu-head-text">' +
          '<h3 class="pu-title">' + esc(opts.title || 'Polizze gleich hochladen') + ' <span class="pu-chip">optional</span></h3>' +
          '<p class="pu-sub">' + esc(opts.sub || 'Dann schauen wir uns deinen Vertrag schon vor dem Anruf an und das Gespräch geht schneller.') + '</p>' +
        '</div>' +
      '</div>' +
      '<label class="pu-consent"><input type="checkbox" class="pu-consent-box">' +
        '<span class="pu-consent-mark" aria-hidden="true">' + ICON.check + '</span>' +
        '<span class="pu-consent-text">Ich bin einverstanden, dass flexo.kapital meine Polizze für den Check speichert und ansieht. ' +
        '<a href="' + esc(datenschutz) + '" target="_blank" rel="noopener">Datenschutz</a></span></label>' +
      '<div class="pu-drop" role="group" aria-label="Polizze hochladen">' +
        '<div class="pu-drop-icon" aria-hidden="true">' + ICON.up + '</div>' +
        '<div class="pu-drop-title">' + (touch ? 'Fotografiere deine Polizze' : 'Fotos oder PDF hierher ziehen') + '</div>' +
        '<div class="pu-drop-hint">Alle Seiten, gut lesbar · PDF oder Fotos</div>' +
        '<div class="pu-actions">' +
          (touch ? '<button type="button" class="pu-btn pu-cam">' + ICON.cam + '<span>Foto machen</span></button>' : '') +
          '<button type="button" class="pu-btn ' + (touch ? 'ghost ' : '') + 'pu-pick">' + ICON.file + '<span>' + (touch ? 'Datei wählen' : 'Dateien auswählen') + '</span></button>' +
        '</div>' +
        '<div class="pu-wait" aria-hidden="true"><span class="pu-spin"></span>Einen Moment …</div>' +
      '</div>' +
      '<input type="file" class="pu-input" accept="image/*,application/pdf,.heic,.heif" multiple hidden>' +
      '<input type="file" class="pu-input-cam" accept="image/*" capture="environment" hidden>' +
      '<ul class="pu-files" aria-live="polite"></ul>' +
      '<div class="pu-done" hidden>' +
        '<div class="pu-done-icon" aria-hidden="true">' + ICON.check + '</div>' +
        '<div class="pu-done-text"><strong>Angekommen, danke!</strong><span>Wir sehen uns deine Polizze vor dem Anruf an.</span></div>' +
        '<button type="button" class="pu-more">+ Weitere Seite</button>' +
      '</div>' +
      '<p class="pu-foot">' + ICON.lock + '<span>Verschlüsselt übertragen, nur für deinen Check. Nach 90 Tagen automatisch gelöscht.</span></p>' +
      '<p class="pu-off" hidden>Der Upload klappt gerade nicht. Schick uns dein Foto gern an <a href="mailto:office@flexokapital.at">office@flexokapital.at</a>.</p>' +
      '<p class="pu-demo" hidden>Vorschau: Es wird nichts hochgeladen oder gespeichert.</p>';

    var q = function(s){ return root.querySelector(s); };
    var consent = q('.pu-consent-box'), consentRow = q('.pu-consent'), drop = q('.pu-drop'), list = q('.pu-files');
    var input = q('.pu-input'), inputCam = q('.pu-input-cam'), doneBox = q('.pu-done');

    function setState(s){
      state = s;
      root.classList.toggle('is-waiting', s === 'wait');
      root.classList.toggle('is-off', s === 'off');
      q('.pu-off').hidden = s !== 'off';
      q('.pu-demo').hidden = !demo;
      if(typeof opts.onState === 'function') opts.onState(s);
    }
    function nudgeConsent(){
      consentRow.classList.remove('nudge'); void consentRow.offsetWidth; consentRow.classList.add('nudge');
      consent.focus({preventScroll: true});
    }
    function canPick(){
      if(state !== 'ready') return false;
      if(!consent.checked){ nudgeConsent(); return false; }
      return true;
    }
    function pick(cam){ if(canPick()) (cam ? inputCam : input).click(); }

    consent.addEventListener('change', function(){ root.classList.toggle('has-consent', consent.checked); consentRow.classList.remove('nudge'); });
    drop.addEventListener('click', function(e){
      var b = e.target.closest('.pu-btn');
      if(b){ pick(b.classList.contains('pu-cam')); return; }
      if(!touch) pick(false);
    });
    q('.pu-more').addEventListener('click', function(){ pick(false); });
    input.addEventListener('change', function(){ add(input.files); input.value = ''; });
    inputCam.addEventListener('change', function(){ add(inputCam.files); inputCam.value = ''; });
    ['dragenter', 'dragover'].forEach(function(t){ drop.addEventListener(t, function(e){ e.preventDefault(); if(state === 'ready') drop.classList.add('is-over'); }); });
    ['dragleave', 'dragend', 'drop'].forEach(function(t){ drop.addEventListener(t, function(e){ e.preventDefault(); drop.classList.remove('is-over'); }); });
    drop.addEventListener('drop', function(e){
      if(!e.dataTransfer || !e.dataTransfer.files.length) return;
      if(!canPick()) return;
      add(e.dataTransfer.files);
    });

    function add(files){
      Array.prototype.forEach.call(files || [], function(f){
        var item = {file: f, li: document.createElement('li'), url: null};
        item.li.className = 'pu-file is-queued';
        var thumb = isImage(f) && !/heic|heif/i.test(f.type + f.name) ? (item.url = URL.createObjectURL(f)) : null;
        item.li.innerHTML =
          '<div class="pu-thumb' + (thumb ? '' : ' is-doc') + '">' + (thumb ? '<img alt="" src="' + thumb + '">' : ICON.doc + '<b>' + (isPdf(f) ? 'PDF' : (isImage(f) ? 'FOTO' : 'DATEI')) + '</b>') + '</div>' +
          '<div class="pu-meta"><span class="pu-name">' + esc(f.name || 'Foto') + '</span>' +
            '<span class="pu-info">' + fmtSize(f.size) + '</span>' +
            '<span class="pu-bar"><i></i></span></div>' +
          '<div class="pu-status" aria-hidden="true"><span class="pu-spin"></span></div>';
        list.appendChild(item.li);
        if(okCount + queue.length >= MAX_FILES) return fail(item, 'Es sind schon genug Dateien da.', true);
        if(!isPdf(f) && !isImage(f)) return fail(item, 'Bitte nur PDF oder Fotos.', true);
        queue.push(item);
      });
      run();
    }
    function setProgress(item, p){ item.li.querySelector('.pu-bar i').style.width = Math.round(p * 100) + '%'; }
    // final = nochmal versuchen bringt nichts (falscher Typ, zu groß) -> nur „Entfernen“
    function fail(item, msg, final){
      item.li.className = 'pu-file is-error';
      item.li.querySelector('.pu-info').textContent = msg;
      if(final){
        item.li.querySelector('.pu-status').innerHTML = '<button type="button" class="pu-remove" aria-label="Entfernen">&times;</button>';
        item.li.querySelector('.pu-remove').addEventListener('click', function(){ item.li.remove(); if(item.url) URL.revokeObjectURL(item.url); });
        return;
      }
      item.li.querySelector('.pu-status').innerHTML = '<button type="button" class="pu-retry" aria-label="Nochmal versuchen">Nochmal</button>';
      item.li.querySelector('.pu-retry').addEventListener('click', function(){
        item.li.className = 'pu-file is-queued';
        item.li.querySelector('.pu-info').textContent = fmtSize(item.file.size);
        item.li.querySelector('.pu-status').innerHTML = '<span class="pu-spin"></span>';
        queue.push(item); run();
      });
    }
    function succeed(item){
      okCount++; batchOk++;
      setProgress(item, 1);
      item.li.className = 'pu-file is-ok';
      item.li.querySelector('.pu-status').innerHTML = '<span class="pu-ok">' + ICON.check + '</span>';
    }
    function send(item, file){
      return new Promise(function(resolve){
        if(demo){
          var p = 0, t = setInterval(function(){ p += 0.08 + Math.random() * 0.12; setProgress(item, Math.min(p, 1)); if(p >= 1){ clearInterval(t); resolve({ok: true}); } }, reduce ? 20 : 90);
          return;
        }
        var xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/polizze/upload?id=' + encodeURIComponent(leadId) + '&name=' + encodeURIComponent(item.file.name || 'Foto.jpg'));
        xhr.upload.onprogress = function(e){ if(e.lengthComputable) setProgress(item, e.loaded / e.total * 0.96); };
        xhr.onload = function(){
          var data = {}; try{ data = JSON.parse(xhr.responseText); }catch(e){}
          // lokal ohne Worker (einfacher Datei-Server): automatisch Vorschau
          if(isLocal && !(xhr.getResponseHeader('Content-Type') || '').match(/json/)){ demo = true; q('.pu-demo').hidden = false; send(item, file).then(resolve); return; }
          if(xhr.status === 503){ setState('off'); }
          resolve(xhr.status === 200 && data.ok ? {ok: true} : {ok: false, msg: data.error || 'Hat nicht geklappt, bitte nochmal.'});
        };
        xhr.onerror = function(){ resolve({ok: false, msg: 'Keine Verbindung, bitte nochmal.'}); };
        xhr.send(file);
      });
    }
    function run(){
      if(busy) return;
      var item = queue.shift();
      if(!item){ finishBatch(); return; }
      busy = true;
      item.li.className = 'pu-file is-up';
      shrink(item.file).then(function(file){
        if(file.size > MAX_BYTES){ busy = false; fail(item, 'Zu groß (max. 15 MB).', true); run(); return; }
        if(file !== item.file) item.li.querySelector('.pu-info').textContent = fmtSize(file.size);
        send(item, file).then(function(r){
          busy = false;
          if(r.ok) succeed(item); else fail(item, r.msg);
          run();
        });
      });
    }
    function finishBatch(){
      if(!batchOk) return;
      var n = batchOk; batchOk = 0;
      root.classList.add('is-done');
      doneBox.hidden = false;
      doneBox.classList.remove('pop'); void doneBox.offsetWidth; doneBox.classList.add('pop');
      if(!demo && leadId) fetch('/api/polizze/done?id=' + encodeURIComponent(leadId), {method: 'POST', keepalive: true}).catch(function(){});
      if(typeof opts.onUploaded === 'function') opts.onUploaded(n);
    }

    var api = {
      // Lead-ID noch nicht da (Anfrage wird gespeichert)
      wait: function(){ setState('wait'); },
      setLead: function(id){
        leadId = id; demo = id === 'vorschau';
        setState(id ? 'ready' : 'off');
      },
      unavailable: function(){ setState('off'); },
      reset: function(){
        queue = []; okCount = 0; batchOk = 0; leadId = null; demo = false;
        list.innerHTML = ''; consent.checked = false; root.classList.remove('has-consent', 'is-done');
        doneBox.hidden = true; setState('wait');
      }
    };
    setState('wait');
    return api;
  }

  window.flexoPolizzeUpload = { create: create };
})();
