// Polizzen-Upload (ab 9.12.2026)
// Wer einen Polizzen-Check angefragt hat, kann danach freiwillig Fotos oder ein PDF seiner Polizze hochladen
// (Danke-Schritt auf #polizzen-check oder Link in der Bestätigungsmail -> /polizze-hochladen.html?id=...).
//
// Speicher: Cloudflare R2, Bindung POLIZZEN (Bucket „flexokapital-polizzen“, EU). Nie öffentlich erreichbar.
// Hochladen  POST /api/polizze/upload?id=<Lead-ID>&name=<Dateiname>   (Datei roh im Body)
//            ohne Login, aber nur in den Ordner eines Leads (Firestore-Dokument-ID, 20 Zeichen, nicht erratbar),
//            nur PDF/JPG/PNG/HEIC/WEBP (am Dateiinhalt geprüft, nicht an der Endung), max. 15 MB pro Datei,
//            max. 20 Dateien pro Lead, nur von flexokapital.at (lokal: localhost).
// Fertig     POST /api/polizze/done?id=<Lead-ID>   -> Push an Raphael „Polizze hochgeladen“ (höchstens alle 10 Min.)
// Dashboard  GET  /api/polizze/summary            -> Anzahl Dateien je Lead
//            GET  /api/polizze/list?id=<Lead-ID>   -> Dateien eines Leads
//            GET  /api/polizze/file?key=<Schlüssel> -> Datei ansehen
//            DELETE /api/polizze/file?key=<Schlüssel> -> Datei löschen
//            alle nur mit Raphaels Login (Firebase-ID-Token im Authorization-Header, wie bei Cal.com).
// Aufräumen: Lebenszyklus-Regel im Bucket löscht alles unter „polizzen/“ nach 90 Tagen.
import { verifyFirebaseToken } from './cal.js';
import { notifyAll } from './lead-notify.js';

const ALLOWED_ORIGINS = ['https://www.flexokapital.at', 'https://flexokapital.at'];
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_FILES = 20;
const ID_RE = /^[A-Za-z0-9]{20}$/;
const KEY_RE = /^polizzen\/[A-Za-z0-9]{20}\/[0-9]{13}-[a-z0-9]{6}\.(pdf|jpg|png|webp|heic|avif)$/;
const NOTIFY_EVERY_MS = 10 * 60 * 1000;

function json(status, data) {
  return new Response(JSON.stringify(data), { status: status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
function isLocal(url) { return url.hostname === 'localhost' || url.hostname === '127.0.0.1'; }
function originOk(request, url) {
  const o = request.headers.get('Origin');
  if (!o) return false;
  if (ALLOWED_ORIGINS.includes(o)) return true;
  if (isLocal(url)) {
    try { const h = new URL(o).hostname; return h === 'localhost' || h === '127.0.0.1'; } catch (e) { return false; }
  }
  return false;
}

// Dateityp am Inhalt erkennen (Endung und Content-Type des Browsers zählen nicht)
function sniff(b) {
  const at = function (i, s) { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
  if (b.length >= 5 && at(0, '%PDF-')) return { ext: 'pdf', type: 'application/pdf' };
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return { ext: 'jpg', type: 'image/jpeg' };
  if (b.length >= 8 && b[0] === 0x89 && at(1, 'PNG')) return { ext: 'png', type: 'image/png' };
  if (b.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return { ext: 'webp', type: 'image/webp' };
  if (b.length >= 12 && at(4, 'ftyp')) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === 'avif' || brand === 'avis') return { ext: 'avif', type: 'image/avif' };
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return { ext: 'heic', type: 'image/heic' };
  }
  return null;
}
function cleanName(s) {
  s = String(s || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 120);
}
function rand6() {
  const a = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(a, function (x) { return 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]; }).join('');
}
async function listLead(env, id) {
  const res = await env.POLIZZEN.list({ prefix: 'polizzen/' + id + '/', limit: 100, include: ['httpMetadata', 'customMetadata'] });
  return res.objects;
}
async function requireLogin(request) {
  await verifyFirebaseToken((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
}

// ---------- öffentlich: hochladen ----------
async function upload(request, env, url) {
  if (request.method !== 'POST') return json(405, { error: 'POST erwartet' });
  if (!originOk(request, url)) return json(403, { error: 'Herkunft nicht erlaubt' });
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json(400, { error: 'Ungültiger Link' });
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BYTES) return json(413, { error: 'Datei zu groß (max. 15 MB)' });
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) return json(400, { error: 'Leere Datei' });
  if (buf.length > MAX_BYTES) return json(413, { error: 'Datei zu groß (max. 15 MB)' });
  const kind = sniff(buf);
  if (!kind) return json(415, { error: 'Bitte nur PDF oder Fotos (JPG, PNG, HEIC)' });
  const existing = await listLead(env, id);
  if (existing.length >= MAX_FILES) return json(429, { error: 'Es sind schon genug Dateien da (max. ' + MAX_FILES + ')' });
  const key = 'polizzen/' + id + '/' + Date.now() + '-' + rand6() + '.' + kind.ext;
  const name = cleanName(url.searchParams.get('name')) || ('Polizze.' + kind.ext);
  await env.POLIZZEN.put(key, buf, {
    httpMetadata: { contentType: kind.type },
    customMetadata: { name: name, uploaded: new Date().toISOString() }
  });
  return json(200, { ok: true, count: existing.length + 1 });
}

// ---------- öffentlich: fertig -> Push an Raphael ----------
async function done(request, env, url) {
  if (request.method !== 'POST') return json(405, { error: 'POST erwartet' });
  if (!originOk(request, url)) return json(403, { error: 'Herkunft nicht erlaubt' });
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json(400, { error: 'Ungültiger Link' });
  const files = await listLead(env, id);
  const recent = files.filter(function (o) { return Date.now() - new Date(o.uploaded).getTime() < 30 * 60 * 1000; });
  if (!recent.length) return json(200, { ok: true, sent: 0 });
  // höchstens alle 10 Minuten eine Mitteilung pro Lead
  const markKey = 'meta/notified/' + id;
  const mark = await env.POLIZZEN.head(markKey);
  if (mark && Date.now() - new Date(mark.uploaded).getTime() < NOTIFY_EVERY_MS) return json(200, { ok: true, sent: 0 });
  await env.POLIZZEN.put(markKey, '1');
  if (!env.VAPID_PRIVATE_KEY || isLocal(url)) return json(200, { ok: true, sent: 0, note: 'lokal: keine Mitteilung' });
  const n = recent.length;
  const res = await notifyAll(env, {
    title: 'Polizze hochgeladen',
    body: n === 1 ? 'Zu einem Polizzen-Check wurde eine Datei hochgeladen.' : 'Zu einem Polizzen-Check wurden ' + n + ' Dateien hochgeladen.',
    tag: 'polizze-' + id
  });
  return json(200, { ok: true, sent: res.sent });
}

// ---------- Dashboard (nur Raphael) ----------
async function summary(request, env) {
  await requireLogin(request);
  const counts = {};
  let cursor;
  do {
    const res = await env.POLIZZEN.list({ prefix: 'polizzen/', limit: 1000, cursor: cursor });
    res.objects.forEach(function (o) { const id = o.key.split('/')[1]; counts[id] = (counts[id] || 0) + 1; });
    cursor = res.truncated ? res.cursor : null;
  } while (cursor);
  return json(200, { counts: counts });
}
async function list(request, env, url) {
  await requireLogin(request);
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json(400, { error: 'Ungültige Lead-ID' });
  const files = (await listLead(env, id)).map(function (o) {
    return {
      key: o.key, size: o.size,
      type: (o.httpMetadata && o.httpMetadata.contentType) || '',
      name: (o.customMetadata && o.customMetadata.name) || o.key.split('/').pop(),
      uploaded: (o.customMetadata && o.customMetadata.uploaded) || new Date(o.uploaded).toISOString()
    };
  }).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
  return json(200, { files: files });
}
async function file(request, env, url) {
  await requireLogin(request);
  const key = url.searchParams.get('key') || '';
  if (!KEY_RE.test(key)) return json(400, { error: 'Ungültige Datei' });
  if (request.method === 'DELETE') {
    await env.POLIZZEN.delete(key);
    return json(200, { ok: true });
  }
  const obj = await env.POLIZZEN.get(key);
  if (!obj) return json(404, { error: 'Datei nicht gefunden' });
  const name = (obj.customMetadata && obj.customMetadata.name) || key.split('/').pop();
  return new Response(obj.body, {
    headers: {
      'Content-Type': (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream',
      'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(name),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function handlePolizze(request, env) {
  const url = new URL(request.url);
  if (!env.POLIZZEN) return json(503, { error: 'Upload ist noch nicht eingerichtet' });
  const action = url.pathname.replace(/^\/api\/polizze\/?/, '');
  try {
    if (action === 'upload') return await upload(request, env, url);
    if (action === 'done') return await done(request, env, url);
    if (action === 'summary') return await summary(request, env);
    if (action === 'list') return await list(request, env, url);
    if (action === 'file') return await file(request, env, url);
    return json(404, { error: 'Nicht gefunden' });
  } catch (e) {
    const msg = String(e && e.message || e);
    const auth = /Login|Zugriff|Schlüssel/.test(msg);
    return json(auth ? 401 : 500, { error: auth ? msg : 'Fehler beim Speichern, bitte nochmal versuchen' });
  }
}
