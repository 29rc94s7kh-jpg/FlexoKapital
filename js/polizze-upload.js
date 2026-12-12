// Polizze hochladen (ab 9.12.2026, neue Oberfläche ab 9.12.2026 abends) – Danke-Schritt im Polizzen-Check (#pcUpload)
// und eigene Seite polizze-hochladen.html (Link aus der Bestätigungsmail).
// Server: worker/polizze.js (POST /api/polizze/upload, /api/polizze/done). Gespeichert wird nur mit Zustimmung.
// Ablauf (wie ein Mail-Anhang): Datei/Foto auswählen → wird sofort hochgeladen, die „Upload-Pille“ zeigt das
// (Datei wandert mit einer Ausbuchtung von links nach rechts, dann grün, Häkchen, „Hochgeladen“) → liegt als Entwurf
// (entwurf/<Lead-ID>/, Raphael sieht ihn nicht, nach 1 Tag gelöscht) → Häkchen Zustimmung + „Abschicken“ →
// erst dann geht es an Raphael (Server verschiebt nach polizzen/<Lead-ID>/ und schickt die Push-Nachricht).
// Die Pille ist im Ruhezustand zweigeteilt: „Foto machen“ | „Datei wählen“ (Handy: Handy-Kamera; Computer: Webcam auf der
// Seite, nur wenn eine Kamera da ist – sonst eine ganze Pille „Datei wählen oder hierher ziehen“). Ziehen geht am Computer immer.
// Fotos werden vor dem Hochladen verkleinert (max. 2600 px), PDFs gehen unverändert.
// Vorschau ohne Speichern: Lead-ID „vorschau“ (z. B. polizze-hochladen.html?id=vorschau) oder lokal ohne Worker.
(function(){
  var MAX_BYTES = 15 * 1024 * 1024, MAX_FILES = 20, MAX_EDGE = 2600;
  var mm = function(q){ return !!(window.matchMedia && matchMedia(q).matches); };
  var reduce = mm('(prefers-reduced-motion: reduce)');
  var touch = mm('(pointer: coarse)');
  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var uid = 0;

  var ICON = {
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17.5a4.5 4.5 0 0 1-.4-8.98 6 6 0 0 1 11.32 1.6A4 4 0 0 1 17.5 17.5"/><path d="M12 12.5v7"/><path d="m9 15 3-3 3 3"/></svg>',
    cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.5 12.6 21a5 5 0 0 1-7.1-7.1L14 5.4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 8.4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path class="pu-check-path" d="M5 12.5 10 17.5 19 7"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5"/><path d="M12 16.2h.01"/></svg>',
    retry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };
  // Seite im Vorschaubild, wenn es kein Foto ist (PDF)
  var PAGE = '<span class="pu-pdf" aria-hidden="true"><i></i><i></i><i></i><b>PDF</b></span>';

  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function isPdf(f){ return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); }
  function isImage(f){ return /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|avif)$/i.test(f.name); }
  function canPreview(f){ return isImage(f) && !/heic|heif/i.test(f.type + f.name); }
  function shortName(n){ n = n || 'Foto'; return n.length > 34 ? n.slice(0, 22) + '…' + n.slice(-9) : n; }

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

  // Umriss der Pille mit Ausbuchtung oben (bx = Mitte, bw = Breite, bh = Höhe der Ausbuchtung)
  function pillPath(W, H, bx, bw, bh){
    var r = H / 2, f = function(n){ return Math.round(n * 10) / 10; };
    var right = ' H' + f(W - r) + ' A' + f(r) + ',' + f(r) + ' 0 0 1 ' + f(W - r) + ',' + f(H) + ' H' + f(r) + ' A' + f(r) + ',' + f(r) + ' 0 0 1 ' + f(r) + ',0 Z';
    if(bh < 0.4 || W < bw + H) return 'M' + f(r) + ',0' + right;
    var s = 13, xa = bx - bw / 2, xb = bx + bw / 2;
    return 'M' + f(r) + ',0 H' + f(xa - s) +
      ' C' + f(xa) + ',0 ' + f(xa) + ',' + f(-bh) + ' ' + f(xa + s) + ',' + f(-bh) +
      ' H' + f(xb - s) +
      ' C' + f(xb) + ',' + f(-bh) + ' ' + f(xb) + ',0 ' + f(xb + s) + ',0' + right;
  }

  function create(root, opts){
    opts = opts || {};
    var n = ++uid;
    var leadId = null, demo = false, state = 'wait';
    // items: {file, url, li, key, status: 'queued' | 'up' | 'ready' (hochgeladen, noch nicht abgeschickt) | 'sent' | 'err'}
    var items = [], queue = [], failed = [], busy = false, celebrating = false, sending = false;
    var sentCount = 0, batchOk = 0, batchTotal = 0, batchIndex = 0;
    var datenschutz = opts.datenschutzHref || '/#datenschutz';
    var labelIdle = 'Datei wählen oder hierher ziehen';
    var canSplit = touch;   // Handy: immer (Kamera über das Handy); Computer: sobald eine Webcam gefunden ist
    function seg(kind){
      return '<button type="button" class="pu-seg pu-seg-' + kind + '" tabindex="-1">' + (kind === 'cam' ? ICON.cam : ICON.file) +
        '<span>' + (kind === 'cam' ? 'Foto machen' : 'Datei wählen') + '</span></button>';
    }

    root.classList.add('pu');
    if(touch) root.classList.add('pu-touch');
    root.innerHTML =
      '<div class="pu-head">' +
        '<h3 class="pu-title">' + esc(opts.title || 'Polizze gleich hochladen') + ' <span class="pu-chip">optional</span></h3>' +
        '<p class="pu-sub">' + esc(opts.sub || 'Dann sehen wir uns Ihren Vertrag schon vor dem Anruf an und das Gespräch geht schneller.') + '</p>' +
      '</div>' +
      '<div class="pu-zone">' +
        '<div class="pu-pill" role="button" tabindex="0" aria-describedby="pu-meta-' + n + '">' +
          '<svg class="pu-shape" aria-hidden="true" focusable="false">' +
            '<defs><clipPath id="pu-clip-' + n + '"><path class="pu-p-clip"/></clipPath>' +
            '<linearGradient id="pu-edge-' + n + '" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#16804A" stop-opacity="0"/><stop offset="1" stop-color="#16804A"/></linearGradient></defs>' +
            '<path class="pu-p-rim"/><path class="pu-p-fill"/>' +
            '<g class="pu-p-wipe" clip-path="url(#pu-clip-' + n + ')"><rect class="pu-p-edge" fill="url(#pu-edge-' + n + ')"/><rect class="pu-p-green"/></g>' +
            '<path class="pu-p-dash"/>' +
          '</svg>' +
          '<span class="pu-ico" aria-hidden="true"><span class="pu-ico-main">' + ICON.up + '</span><span class="pu-ico-err">' + ICON.retry + '</span><span class="pu-spin"></span><span class="pu-ico-check">' + ICON.check + '</span></span>' +
          '<span class="pu-div" aria-hidden="true"></span>' +
          '<span class="pu-label"><span class="pu-label-t">' + esc(labelIdle) + '</span></span>' +
          '<span class="pu-doc" aria-hidden="true"></span>' +
          '<span class="pu-pct" aria-hidden="true"></span>' +
          '<span class="pu-bubbles" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
          '<span class="pu-segs">' + (touch ? seg('cam') + seg('file') : seg('file') + seg('cam')) + '</span>' +
        '</div>' +
      '</div>' +
      '<ul class="pu-tiles" aria-label="Ihre Dateien"></ul>' +
      '<ul class="pu-meta" id="pu-meta-' + n + '">' +
        '<li class="pu-msg" hidden>' + ICON.alert + '<span class="pu-msg-t"></span></li>' +
        '<li>' + ICON.doc + '<span>PDF oder Fotos · alle Seiten, gut lesbar<span class="pu-dragnote"> · Dateien auch einfach hierher ziehen</span></span></li>' +
        '<li>' + ICON.lock + '<span>Verschlüsselt übertragen, nur für Ihren Check. Nach 90 Tagen automatisch gelöscht.</span></li>' +
      '</ul>' +
      '<div class="pu-form">' +
        '<label class="pu-consent"><input type="checkbox" class="pu-consent-box">' +
          '<span class="pu-consent-mark" aria-hidden="true">' + ICON.check + '</span>' +
          '<span class="pu-consent-text">Ich bin einverstanden, dass flexo.kapital meine Polizze für den Check speichert und ansieht. ' +
          '<a href="' + esc(datenschutz) + '" target="_blank" rel="noopener">Datenschutz</a></span></label>' +
        '<button type="button" class="pu-send" disabled><span class="pu-spin" aria-hidden="true"></span><span class="pu-send-t">Abschicken</span></button>' +
      '</div>' +
      '<div class="pu-okbox" hidden>' +
        '<span class="pu-okbox-ico" aria-hidden="true">' + ICON.check + '</span>' +
        '<div><strong>Angekommen, danke!</strong> <span class="pu-okbox-count"></span><span class="pu-okbox-sub">Wir sehen uns Ihre Polizze vor dem Anruf an.</span></div>' +
      '</div>' +
      '<p class="pu-off" hidden>Der Upload klappt gerade nicht. Schicken Sie uns Ihr Foto gern an <a href="mailto:office@flexokapital.at">office@flexokapital.at</a>.</p>' +
      '<p class="pu-sr" role="status" aria-live="polite"></p>' +
      '<input type="file" class="pu-input" accept="image/*,application/pdf,.heic,.heif" multiple hidden>' +
      '<input type="file" class="pu-input-cam" accept="image/*" capture="environment" hidden>';

    var q = function(s){ return root.querySelector(s); };
    var consent = q('.pu-consent-box'), consentRow = q('.pu-consent');
    var pill = q('.pu-pill'), label = q('.pu-label-t'), doc = q('.pu-doc'), pct = q('.pu-pct');
    var segs = Array.prototype.slice.call(root.querySelectorAll('.pu-seg'));
    var msg = q('.pu-msg'), msgT = q('.pu-msg-t'), tiles = q('.pu-tiles'), sr = q('.pu-sr');
    var form = q('.pu-form'), send = q('.pu-send'), sendT = q('.pu-send-t'), okbox = q('.pu-okbox');
    var input = q('.pu-input'), inputCam = q('.pu-input-cam');
    var P = {rim: q('.pu-p-rim'), fill: q('.pu-p-fill'), clip: q('.pu-p-clip'), dash: q('.pu-p-dash'), edge: q('.pu-p-edge'), green: q('.pu-p-green')};

    // ---------- Zeichnen (nur solange sich etwas bewegt) ----------
    var A = {bx: 0, bh: 0, wipe: 0}, T = {bx: 0, bh: 0, wipe: 0}, TAU = {bx: 170, bh: 120, wipe: 140};
    var raf = 0, last = 0, until = 0, BW = 50, pctW = 36, BH = 12;
    function kick(ms){
      until = Math.max(until, performance.now() + (ms || 500));
      if(!raf) raf = requestAnimationFrame(frame);
    }
    function frame(now){
      var dt = last ? Math.min(64, now - last) : 16; last = now;
      var moving = false;
      for(var k in A){
        if(reduce){ A[k] = T[k]; continue; }
        var d = T[k] - A[k];
        if(Math.abs(d) < 0.002){ A[k] = T[k]; continue; }
        A[k] += d * (1 - Math.exp(-dt / TAU[k])); moving = true;
      }
      draw();
      if(moving || now < until) raf = requestAnimationFrame(frame); else { raf = 0; last = 0; }
    }
    function draw(){
      var W = pill.clientWidth, H = pill.clientHeight;
      if(!W || !H) return;
      // beim Hochladen ist die Ausbuchtung ein „Reiter“ mit Vorschaubild + Prozent, sonst eine schmale Öffnung (Ziehen)
      var up = pill.classList.contains('is-up'), bw = up ? 6 + 34 + 8 + pctW + 12 : BW;
      var min = H / 2 + bw / 2 + 7, max = Math.max(min, W - min);
      var bx = min + (max - min) * A.bx, bh = A.bh, tabL = bx - bw / 2;
      var d = pillPath(W, H, bx, bw, bh);
      P.rim.setAttribute('d', d); P.fill.setAttribute('d', d); P.clip.setAttribute('d', d); P.dash.setAttribute('d', d);
      var gx = W * (1 - A.wipe);
      P.green.setAttribute('x', gx.toFixed(1)); P.green.setAttribute('y', -40); P.green.setAttribute('width', Math.max(0, W - gx + 2).toFixed(1)); P.green.setAttribute('height', H + 80);
      P.edge.setAttribute('x', (gx - 26).toFixed(1)); P.edge.setAttribute('y', -40); P.edge.setAttribute('width', A.wipe > 0.002 && A.wipe < 0.998 ? 26 : 0); P.edge.setAttribute('height', H + 80);
      doc.style.transform = 'translate(' + (tabL + 6).toFixed(1) + 'px,' + (-bh - 2).toFixed(1) + 'px)';
      pct.style.transform = 'translate(' + (tabL + 48).toFixed(1) + 'px,' + (-bh + 1).toFixed(1) + 'px)';
      if(pill.classList.contains('is-up')){
        var p = Math.round(A.bx * 100);
        pct.textContent = (batchTotal > 1 ? batchIndex + '/' + batchTotal + ' · ' : '') + p + '%';
        pct.setAttribute('data-level', p >= 100 ? 'done' : (p >= 50 ? 'mid' : 'low'));
      }
    }
    if(window.ResizeObserver) new ResizeObserver(function(){ kick(60); }).observe(pill);
    else window.addEventListener('resize', function(){ kick(60); });

    // ---------- Texte ----------
    var labelTimer = 0;
    function setLabel(t, instant){
      clearTimeout(labelTimer);
      if(instant || reduce || label.textContent === t){ label.textContent = t; label.classList.remove('is-swap'); return; }
      label.classList.add('is-swap');
      labelTimer = setTimeout(function(){ label.textContent = t; label.classList.remove('is-swap'); }, 150);
    }
    function say(t){ sr.textContent = ''; setTimeout(function(){ sr.textContent = t; }, 30); }
    function showMsg(t){ msgT.textContent = t; msg.hidden = false; say(t); }
    function hideMsg(){ msg.hidden = true; msgT.textContent = ''; }
    var timers = []; function later(ms, fn){ timers.push(setTimeout(fn, reduce ? Math.min(ms, 1) : ms)); }
    function clearLater(){ timers.forEach(clearTimeout); timers = []; }

    // ---------- Zustand ----------
    function setState(s){
      state = s;
      root.classList.toggle('is-waiting', s === 'wait');
      root.classList.toggle('is-off', s === 'off');
      q('.pu-off').hidden = s !== 'off';
      pill.setAttribute('aria-disabled', s === 'ready' ? 'false' : 'true');
      if(s === 'wait') setLabel('Einen Moment …', true);
      else if(s === 'ready' && !busy && !celebrating) setLabel(labelIdle, true);
      updateFace(); updateForm();
      if(typeof opts.onState === 'function') opts.onState(s);
      kick(60);
    }
    // Zweigeteilt nur in Ruhe; beim Warten, Ziehen, Hochladen und Fertig ist es eine ganze Pille
    function updateFace(){
      var split = canSplit && state === 'ready' && !busy && !celebrating && !pill.classList.contains('is-over') && !pill.classList.contains('is-err');
      root.classList.toggle('can-split', canSplit);
      pill.classList.toggle('show-split', split);
      if(split){ pill.setAttribute('role', 'group'); pill.setAttribute('aria-label', 'Polizze auswählen'); pill.tabIndex = -1; }
      else { pill.setAttribute('role', 'button'); pill.removeAttribute('aria-label'); pill.tabIndex = 0; }
      segs.forEach(function(b){ b.tabIndex = split ? 0 : -1; });
    }
    function ready(){ return items.filter(function(i){ return i.status === 'ready'; }); }
    // Zustimmung + „Abschicken“ unter den Dateien; nach dem Abschicken (nichts Neues da) statt dessen „Angekommen“
    function updateForm(){
      var nReady = ready().length, running = busy || celebrating || queue.length > 0;
      var showForm = running || sending || nReady > 0 || failed.length > 0 || sentCount === 0;
      form.hidden = !showForm;
      okbox.hidden = showForm || !sentCount;
      q('.pu-okbox-count').textContent = sentCount === 1 ? '· 1 Datei' : '· ' + sentCount + ' Dateien';
      send.disabled = running || sending || !nReady || state !== 'ready';
      send.classList.toggle('is-busy', running || sending);
      sendT.textContent = sending ? 'Wird abgeschickt …' : (running ? 'Wird hochgeladen …' :
        (nReady > 1 ? nReady + ' Dateien abschicken' : 'Abschicken'));
    }
    function nudgeConsent(){
      consentRow.classList.remove('nudge'); void consentRow.offsetWidth; consentRow.classList.add('nudge');
      consent.focus({preventScroll: true});
      say('Bitte zuerst das Häkchen bei der Zustimmung setzen.');
    }
    function canPick(){ return state === 'ready' && !busy && !celebrating && !sending; }
    function pickFiles(){ if(canPick()) input.click(); }
    function pickCamera(){ if(canPick()){ if(touch) inputCam.click(); else openCam(); } }

    consent.addEventListener('change', function(){ root.classList.toggle('has-consent', consent.checked); consentRow.classList.remove('nudge'); });
    pill.addEventListener('click', function(e){
      var sg = e.target.closest('.pu-seg');
      if(sg){ if(sg.classList.contains('pu-seg-cam')) pickCamera(); else pickFiles(); return; }
      if(pill.classList.contains('show-split')) return;
      onPill();
    });
    pill.addEventListener('keydown', function(e){
      if(e.target !== pill || pill.classList.contains('show-split')) return;
      if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); onPill(); }
    });
    function onPill(){ if(pill.classList.contains('is-err')){ if(canPick()) retryFailed(); } else pickFiles(); }
    input.addEventListener('change', function(){ add(input.files); input.value = ''; });
    inputCam.addEventListener('change', function(){ add(inputCam.files); inputCam.value = ''; });
    send.addEventListener('click', submit);

    // Ziehen & Ablegen (auf die ganze Zone, damit man nicht genau treffen muss)
    var zone = q('.pu-zone'), dragDepth = 0;
    function dragOn(on){
      if(on === pill.classList.contains('is-over')) return;
      pill.classList.toggle('is-over', on);
      updateFace();
      if(busy || celebrating) return;
      T.bx = 0; A.bx = 0; T.bh = on ? 9 : 0;
      setLabel(on ? 'Loslassen zum Hochladen' : (pill.classList.contains('is-err') ? errText() : labelIdle));
      kick(400);
    }
    zone.addEventListener('dragenter', function(e){ e.preventDefault(); dragDepth++; if(canPick()) dragOn(true); });
    zone.addEventListener('dragover', function(e){ e.preventDefault(); if(e.dataTransfer) e.dataTransfer.dropEffect = canPick() ? 'copy' : 'none'; });
    zone.addEventListener('dragleave', function(e){ e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if(!dragDepth) dragOn(false); });
    zone.addEventListener('drop', function(e){
      e.preventDefault(); dragDepth = 0; dragOn(false);
      if(!e.dataTransfer || !e.dataTransfer.files.length || !canPick()) return;
      add(e.dataTransfer.files);
    });

    // ---------- Auswahl -> sofort hochladen (als Entwurf) ----------
    function add(files){
      var list = Array.prototype.slice.call(files || []);
      if(!list.length) return;
      hideMsg();
      var problems = [];
      list.forEach(function(f){
        if(items.filter(function(i){ return i.status !== 'err'; }).length >= MAX_FILES){ problems.push('Höchstens ' + MAX_FILES + ' Dateien.'); return; }
        if(!isPdf(f) && !isImage(f)){ problems.push('„' + shortName(f.name) + '“: bitte nur PDF oder Fotos.'); return; }
        if(f.size > (isPdf(f) ? MAX_BYTES : MAX_BYTES * 3)){ problems.push('„' + shortName(f.name) + '“ ist zu groß (höchstens 15 MB).'); return; }
        var item = {file: f, url: canPreview(f) ? URL.createObjectURL(f) : null, status: 'queued'};
        item.li = tile(item);
        tiles.appendChild(item.li);
        items.push(item);
        queue.push(item); batchTotal++;
      });
      if(problems.length) showMsg(problems[0] + (problems.length > 1 ? ' (+' + (problems.length - 1) + ')' : ''));
      if(queue.length && pill.classList.contains('is-err')) pill.classList.remove('is-err');
      run();
      updateFace(); updateForm();
    }
    function retryFailed(){
      hideMsg();
      pill.classList.remove('is-err');
      failed.splice(0).forEach(function(it){ setTile(it, 'queued'); queue.push(it); batchTotal++; });
      run();
      updateFace(); updateForm();
    }
    function errText(){ return failed.length === 1 ? 'Nicht hochgeladen · nochmal' : failed.length + ' nicht hochgeladen · nochmal'; }
    function tile(item){
      var li = document.createElement('li'), name = item.file.name || 'Foto';
      li.className = 'pu-tile is-' + item.status + (item.url ? '' : ' is-doc');
      li.title = name;
      li.innerHTML = (item.url ? '<img alt="" src="' + item.url + '">' : PAGE) +
        '<button type="button" class="pu-tile-x" aria-label="' + esc('„' + shortName(name) + '“ entfernen') + '">' + ICON.close + '</button>' +
        '<span class="pu-tile-ok" aria-hidden="true">' + ICON.check + '</span>' +
        '<span class="pu-tile-err" aria-hidden="true">!</span>';
      li.querySelector('.pu-tile-x').addEventListener('click', function(){ removeItem(item); });
      return li;
    }
    function removeItem(item){
      if(item.status !== 'ready' && item.status !== 'err') return;
      // hochgeladener Entwurf: auch am Server löschen (abgeschickte Dateien kann nur Raphael löschen)
      if(item.status === 'ready' && item.key && !demo && leadId){
        fetch('/api/polizze/remove?id=' + encodeURIComponent(leadId) + '&f=' + encodeURIComponent(item.key), {method: 'POST', keepalive: true}).catch(function(){});
      }
      if(failed.indexOf(item) >= 0) failed.splice(failed.indexOf(item), 1);
      if(!failed.length && pill.classList.contains('is-err')){ pill.classList.remove('is-err'); setLabel(labelIdle); updateFace(); }
      items.splice(items.indexOf(item), 1);
      item.li.classList.add('is-out');
      setTimeout(function(){ if(item.li.parentNode) item.li.parentNode.removeChild(item.li); if(item.url) URL.revokeObjectURL(item.url); }, reduce ? 0 : 220);
      if(!failed.length) hideMsg();
      updateForm();
    }
    function setTile(item, status){
      item.status = status;
      item.li.className = 'pu-tile is-' + status + (item.url ? '' : ' is-doc');
    }

    // ---------- Abschicken: hochgeladene Entwürfe gehen an Raphael ----------
    function submit(){
      var list = ready();
      if(!canPick() || !list.length) return;
      if(!consent.checked){ nudgeConsent(); return; }
      hideMsg(); sending = true; updateFace(); updateForm();
      var go = demo ? new Promise(function(r){ setTimeout(function(){ r({ok: true}); }, reduce ? 1 : 700); }) :
        fetch('/api/polizze/send?id=' + encodeURIComponent(leadId), {method: 'POST'})
          .then(function(res){ return res.json().catch(function(){ return {}; }).then(function(d){ return {ok: res.ok && d.ok, msg: d.error}; }); })
          .catch(function(){ return {ok: false, msg: 'Keine Verbindung.'}; });
      go.then(function(r){
        sending = false;
        if(r.ok){
          list.forEach(function(it){ setTile(it, 'sent'); });
          sentCount += list.length;
          say(list.length === 1 ? 'Abgeschickt. Danke!' : list.length + ' Dateien abgeschickt. Danke!');
          if(typeof opts.onUploaded === 'function') opts.onUploaded(list.length);
        } else showMsg('Abschicken hat nicht geklappt' + (r.msg ? ': ' + r.msg : '.') + ' Bitte nochmal.');
        updateFace(); updateForm();
      });
    }

    // ---------- Hochladen ----------
    function docHtml(item){ return item.url ? '<img alt="" src="' + item.url + '">' : PAGE; }
    function startItem(item){
      batchIndex++;
      setTile(item, 'up');
      pill.classList.remove('doc-out');
      pill.classList.add('is-up');
      updateFace();
      doc.innerHTML = docHtml(item);
      setLabel(shortName(item.file.name || 'Foto'));
      // Breite des Prozent-Felds fix pro Datei (kein Wackeln beim Hochzählen)
      pct.style.minWidth = '';
      pct.textContent = (batchTotal > 1 ? batchTotal + '/' + batchTotal + ' · ' : '') + '100%';
      pctW = Math.ceil(pct.getBoundingClientRect().width) || 36;
      pct.style.minWidth = pctW + 'px';
      A.bx = T.bx = 0; T.bh = BH;
      draw(); kick(600);
    }
    function setProgress(p){ T.bx = Math.max(T.bx, Math.min(1, p)); kick(400); }
    function docOut(cb){
      pill.classList.add('doc-out'); T.bh = 0; kick(500);
      later(270, function(){ pill.classList.remove('doc-out'); cb(); });
    }
    function sendFile(item, file){
      return new Promise(function(resolve){
        if(demo){
          var p = 0, t = setInterval(function(){ p += 0.05 + Math.random() * 0.09; setProgress(p); if(p >= 1){ clearInterval(t); resolve({ok: true}); } }, reduce ? 20 : 110);
          return;
        }
        var xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/polizze/upload?id=' + encodeURIComponent(leadId) + '&name=' + encodeURIComponent(item.file.name || 'Foto.jpg'));
        xhr.upload.onprogress = function(e){ if(e.lengthComputable) setProgress(e.loaded / e.total * 0.96); };
        xhr.onload = function(){
          var data = {}; try{ data = JSON.parse(xhr.responseText); }catch(e){}
          // lokal ohne Worker (einfacher Datei-Server): automatisch Vorschau
          if(isLocal && !(xhr.getResponseHeader('Content-Type') || '').match(/json/)){ demo = true; sendFile(item, file).then(resolve); return; }
          if(xhr.status === 503){ setState('off'); }
          resolve(xhr.status === 200 && data.ok ? {ok: true, file: data.file} : {ok: false, msg: data.error || 'Hat nicht geklappt.'});
        };
        xhr.onerror = function(){ resolve({ok: false, msg: 'Keine Verbindung.'}); };
        xhr.send(file);
      });
    }
    function run(){
      if(busy || celebrating) return;
      var item = queue.shift();
      if(!item){ finishBatch(); return; }
      busy = true;
      startItem(item);
      updateForm();
      shrink(item.file).then(function(file){
        if(file.size > MAX_BYTES){
          setTile(item, 'err');
          showMsg('„' + shortName(item.file.name) + '“ ist zu groß (höchstens 15 MB). Bitte entfernen.');
          busy = false; next(); return;
        }
        sendFile(item, file).then(function(r){
          busy = false;
          if(r.ok){ batchOk++; item.key = r.file || null; setProgress(1); setTile(item, 'ready'); }
          else { setTile(item, 'err'); failed.push(item); showMsg('„' + shortName(item.file.name) + '“: ' + r.msg); }
          later(r.ok ? 420 : 120, next);
        });
      });
    }
    function next(){
      if(state === 'off'){ queue.forEach(function(it){ setTile(it, 'err'); failed.push(it); }); queue = []; updateForm(); return; }
      if(queue.length) docOut(run); else run();
    }
    function finishBatch(){
      var nOk = batchOk;
      batchOk = 0; batchTotal = 0; batchIndex = 0;
      if(nOk){
        say((nOk === 1 ? 'Datei hochgeladen.' : nOk + ' Dateien hochgeladen.') + ' Zum Senden auf „Abschicken“ tippen.');
        celebrate(toIdle);
      } else toIdle();
    }
    function toIdle(){
      pill.classList.remove('is-up', 'doc-out');
      T.bh = 0; T.bx = 0; kick(500);
      if(failed.length){ pill.classList.add('is-err'); setLabel(errText()); }
      else setLabel(labelIdle);
      updateFace(); updateForm();
    }

    // ---------- Fertig-Animation (wie im Vorbild: grün von rechts, Symbol in die Mitte, Häkchen, kurz „Hochgeladen“) ----------
    function celebrate(done){
      celebrating = true; clearLater(); updateFace(); updateForm();
      var W = pill.clientWidth, H = pill.clientHeight;
      pill.style.setProperty('--pu-cx', ((W - H) / 2) + 'px');
      pill.classList.add('is-success');
      T.bx = 1; T.bh = 0; T.wipe = 1; kick(3400);
      later(520, function(){ pill.classList.add('is-full'); });
      later(880, function(){ pill.classList.add('is-check'); });
      later(1320, function(){
        setLabel('Hochgeladen', true);
        var tw = label.getBoundingClientRect().width, cw = Math.round(44 + tw + 22);
        pill.style.width = pill.clientWidth + 'px'; void pill.offsetWidth;
        pill.style.setProperty('--pu-cx', (24 - H / 2) + 'px');
        pill.classList.add('is-chip');
        pill.style.width = cw + 'px';
        kick(900);
      });
      later(2650, function(){
        pill.classList.add('is-back');
        pill.style.width = (pill.parentNode.clientWidth - 10) + 'px';
        pill.classList.remove('is-chip', 'is-check', 'is-full', 'is-success', 'is-up', 'doc-out');
        T.bh = 0;
        setLabel(canSplit ? '' : labelIdle);
        kick(900);
        later(460, function(){
          pill.style.width = ''; pill.classList.remove('is-back');
          A.wipe = T.wipe = 0; A.bx = T.bx = 0; draw();
          celebrating = false;
          done();
        });
      });
    }

    // ---------- Kamera am Computer (Webcam auf der Seite) ----------
    var cam = null;
    if(!touch && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && navigator.mediaDevices.enumerateDevices){
      navigator.mediaDevices.enumerateDevices().then(function(list){
        if(list.some(function(d){ return d.kind === 'videoinput'; })){ canSplit = true; updateFace(); }
      }).catch(function(){});
    }
    function openCam(){
      if(!cam) cam = buildCam();
      cam.open();
    }
    function buildCam(){
      var el = document.createElement('div'), stream = null, shots = 0, lastFocus = null;
      el.className = 'pu-cam';
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Polizze fotografieren');
      el.innerHTML =
        '<div class="pu-cam-box">' +
          '<div class="pu-cam-view"><video playsinline muted autoplay></video><div class="pu-cam-frame" aria-hidden="true"></div><div class="pu-cam-flash" aria-hidden="true"></div>' +
            '<p class="pu-cam-hint">Eine Seite gerade und gut beleuchtet ins Bild halten</p>' +
            '<div class="pu-cam-err" hidden><p>Die Kamera lässt sich nicht öffnen. Erlauben Sie den Zugriff im Browser oder wählen Sie eine Datei aus.</p><button type="button" class="pu-cam-file">' + ICON.file + '<span>Datei auswählen</span></button></div>' +
            '<button type="button" class="pu-cam-x" aria-label="Kamera schließen">' + ICON.close + '</button></div>' +
          '<div class="pu-cam-bar">' +
            '<div class="pu-cam-stack" aria-live="polite"></div>' +
            '<button type="button" class="pu-shutter" aria-label="Foto aufnehmen"><i></i></button>' +
            '<button type="button" class="pu-cam-done">Fertig</button>' +
          '</div>' +
        '</div>';
      var v = el.querySelector('video'), stack = el.querySelector('.pu-cam-stack'), err = el.querySelector('.pu-cam-err');
      var shutter = el.querySelector('.pu-shutter'), flash = el.querySelector('.pu-cam-flash');
      function stop(){ if(stream){ stream.getTracks().forEach(function(t){ t.stop(); }); stream = null; } v.srcObject = null; }
      function close(){
        stop(); el.classList.remove('is-open');
        document.removeEventListener('keydown', onKey);
        setTimeout(function(){ if(!el.classList.contains('is-open') && el.parentNode) el.parentNode.removeChild(el); }, 300);
        if(lastFocus && lastFocus.focus) lastFocus.focus({preventScroll: true});
      }
      function onKey(e){ if(e.key === 'Escape') close(); }
      function snap(){
        if(!stream || v.readyState < 2 || !v.videoWidth) return;
        var c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
        shutter.disabled = true;
        c.toBlob(function(b){
          shutter.disabled = false;
          if(!b) return;
          shots++;
          var f = new File([b], 'Kamera-Foto-' + shots + '.jpg', {type: 'image/jpeg'});
          var u = URL.createObjectURL(b);
          stack.innerHTML = '<span class="pu-cam-thumb"><img alt="" src="' + u + '"><b>' + shots + '</b></span>';
          stack.setAttribute('aria-label', shots + (shots === 1 ? ' Foto' : ' Fotos') + ' aufgenommen');
          add([f]);
        }, 'image/jpeg', 0.92);
      }
      shutter.addEventListener('click', snap);
      el.querySelector('.pu-cam-x').addEventListener('click', close);
      el.querySelector('.pu-cam-done').addEventListener('click', close);
      el.querySelector('.pu-cam-file').addEventListener('click', function(){ close(); input.click(); });
      el.addEventListener('click', function(e){ if(e.target === el) close(); });
      return {
        open: function(){
          lastFocus = document.activeElement; shots = 0; stack.innerHTML = ''; err.hidden = true; el.classList.remove('has-err');
          document.body.appendChild(el); void el.offsetWidth; el.classList.add('is-open');
          document.addEventListener('keydown', onKey);
          shutter.focus({preventScroll: true});
          navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 3840}, height: {ideal: 2160}}})
            .then(function(s){ stream = s; v.srcObject = s; var pr = v.play(); if(pr && pr.catch) pr.catch(function(){}); })
            .catch(function(){ err.hidden = false; el.classList.add('has-err'); });
        }
      };
    }

    // ---------- Schnittstelle (unverändert) ----------
    var api = {
      // Lead-ID noch nicht da (Anfrage wird gespeichert)
      wait: function(){ setState('wait'); },
      setLead: function(id){
        leadId = id; demo = id === 'vorschau';
        setState(id ? 'ready' : 'off');
      },
      unavailable: function(){ setState('off'); },
      reset: function(){
        clearLater();
        items.forEach(function(i){ if(i.url) URL.revokeObjectURL(i.url); });
        items = []; queue = []; failed = []; sentCount = 0; batchOk = 0; batchTotal = 0; batchIndex = 0; busy = false; celebrating = false; sending = false;
        leadId = null; demo = false;
        tiles.innerHTML = ''; hideMsg();
        consent.checked = false; root.classList.remove('has-consent');
        pill.className = 'pu-pill'; pill.style.width = '';
        A.bx = T.bx = A.bh = T.bh = A.wipe = T.wipe = 0; draw();
        setState('wait');
      }
    };
    setState('wait');
    draw();
    return api;
  }

  window.flexoPolizzeUpload = { create: create };
})();
