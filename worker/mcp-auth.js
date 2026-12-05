// Anmeldung für den Dashboard-Connector (OAuth 2.1 mit PKCE, so wie Claude es erwartet).
//
// Ablauf: Claude registriert sich (/api/oauth/register), schickt Raphael auf
// /api/oauth/authorize. Dort meldet er sich mit demselben Google-Login wie im Dashboard an
// und klickt "Zugriff erlauben". Der Worker prüft den Login (nur Raphaels Konto) und gibt
// Claude einen Code, den Claude gegen ein Zugriffs-Token tauscht (/api/oauth/token).
//
// Alle Tokens sind mit dem Secret MCP_SECRET verschlüsselt (AES-GCM) und enthalten den
// Firebase-Refresh-Token. Es wird nichts gespeichert. Alle Zugriffe sperren: MCP_SECRET ändern.
import { verifyFirebaseToken } from './cal.js';
import { exchangeRefreshToken, FIREBASE_API_KEY } from './mcp-firestore.js';

const ACCESS_TTL = 60 * 60;            // 1 Stunde
const REFRESH_TTL = 60 * 24 * 60 * 60; // 60 Tage, wird bei jeder Nutzung verlängert
const CODE_TTL = 5 * 60;
const REQ_TTL = 15 * 60;

// Erlaubte Rücksprung-Adressen (Claude im Browser / in der App, lokale Clients)
function redirectAllowed(uri) {
  let u;
  try { u = new URL(uri); } catch (e) { return false; }
  if (u.protocol === 'https:' && (u.hostname === 'claude.ai' || u.hostname === 'claude.com') && u.pathname === '/api/mcp/auth_callback') return true;
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  return false;
}

// ---------- Verschlüsselte Tokens ----------
let keyCache = { secret: null, key: null };
async function aesKey(env) {
  if (!env.MCP_SECRET || String(env.MCP_SECRET).length < 32) throw new Error('MCP_SECRET fehlt in Cloudflare (mind. 32 Zeichen)');
  if (keyCache.secret === env.MCP_SECRET) return keyCache.key;
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('flexo-mcp|' + env.MCP_SECRET));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  keyCache = { secret: env.MCP_SECRET, key: key };
  return key;
}
function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export async function seal(env, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await aesKey(env), new TextEncoder().encode(JSON.stringify(payload))));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv, 0); all.set(ct, iv.length);
  return 'fk' + payload.typ[0] + '_' + b64url(all);
}
export async function unseal(env, token, typ) {
  try {
    const raw = unb64url(String(token || '').replace(/^fk[a-z]_/, ''));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aesKey(env), raw.slice(12));
    const p = JSON.parse(new TextDecoder().decode(pt));
    if (p.typ !== typ) return null;
    if (p.exp && p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch (e) {
    return null;
  }
}
async function s256(verifier) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}
const now = function () { return Math.floor(Date.now() / 1000); };

// ---------- Antworten ----------
function json(status, data, extra) {
  return new Response(JSON.stringify(data), { status: status, headers: Object.assign({
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }, extra || {}) });
}
function preflight() {
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
}
function oauthError(status, error, desc) { return json(status, { error: error, error_description: desc }); }
function html(status, body) {
  return new Response(body, { status: status, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' } });
}
function redirectWith(uri, params) {
  const u = new URL(uri);
  for (const k in params) if (params[k] !== undefined && params[k] !== null && params[k] !== '') u.searchParams.set(k, params[k]);
  return new Response(null, { status: 303, headers: { 'Location': u.toString(), 'Cache-Control': 'no-store' } });
}
async function readParams(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (ct.indexOf('application/json') !== -1) { try { return await request.json(); } catch (e) { return {}; } }
  const text = await request.text();
  const p = {};
  new URLSearchParams(text).forEach(function (v, k) { p[k] = v; });
  return p;
}

// ---------- Metadaten ----------
export function protectedResourceMetadata(origin) {
  return json(200, { resource: origin + '/api/mcp', authorization_servers: [origin], scopes_supported: ['dashboard'],
    bearer_methods_supported: ['header'], resource_name: 'flexo.kapital Dashboard' });
}
export function authServerMetadata(origin) {
  return json(200, {
    issuer: origin,
    authorization_endpoint: origin + '/api/oauth/authorize',
    token_endpoint: origin + '/api/oauth/token',
    registration_endpoint: origin + '/api/oauth/register',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['dashboard']
  });
}

// ---------- Registrierung (Dynamic Client Registration) ----------
export async function handleRegister(request, env) {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return oauthError(405, 'invalid_request', 'POST erwartet');
  const body = await readParams(request);
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || !uris.every(redirectAllowed)) return oauthError(400, 'invalid_redirect_uri', 'Rücksprung-Adresse nicht erlaubt');
  const name = String(body.client_name || 'Claude').slice(0, 80);
  const clientId = await seal(env, { typ: 'client', uris: uris, name: name, iat: now() });
  return json(201, { client_id: clientId, client_id_issued_at: now(), client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
}

// ---------- Anmeldeseite ----------
export async function handleAuthorize(request, env) {
  const url = new URL(request.url);
  const q = Object.fromEntries(url.searchParams.entries());
  const client = await unseal(env, q.client_id, 'client');
  if (!client) return html(400, page('Unbekannte Anwendung', '<p>Diese Anfrage kommt nicht von einer registrierten Anwendung.</p>'));
  if (!q.redirect_uri || client.uris.indexOf(q.redirect_uri) === -1) return html(400, page('Ungültige Anfrage', '<p>Die Rücksprung-Adresse passt nicht.</p>'));
  if (q.response_type !== 'code') return redirectWith(q.redirect_uri, { error: 'unsupported_response_type', state: q.state });
  if (!q.code_challenge || (q.code_challenge_method || 'plain') !== 'S256') return redirectWith(q.redirect_uri, { error: 'invalid_request', error_description: 'PKCE (S256) erforderlich', state: q.state });
  const req = await seal(env, { typ: 'req', cid: q.client_id, ru: q.redirect_uri, st: q.state || '', cc: q.code_challenge, exp: now() + REQ_TTL });
  const host = new URL(q.redirect_uri).host;
  return html(200, authorizePage(req, client.name, host, url.origin));
}

export async function handleApprove(request, env) {
  if (request.method !== 'POST') return html(405, page('Fehler', '<p>POST erwartet.</p>'));
  const p = await readParams(request);
  const req = await unseal(env, p.req, 'req');
  if (!req) return html(400, page('Anfrage abgelaufen', '<p>Bitte das Verbinden in Claude noch einmal starten.</p>'));
  if (p.decision !== 'allow') return redirectWith(req.ru, { error: 'access_denied', state: req.st });
  let login;
  try {
    login = await verifyFirebaseToken(p.idToken); // prüft auch: nur Raphaels Google-Konto
  } catch (e) {
    return html(403, page('Kein Zugriff', '<p>' + escapeHtml(e.message) + '</p>'));
  }
  try {
    const r = await exchangeRefreshToken(p.refreshToken || '');
    if (r.uid !== login.user_id) throw new Error('Login passt nicht zusammen');
  } catch (e) {
    return html(403, page('Kein Zugriff', '<p>' + escapeHtml(e.message) + '</p>'));
  }
  const code = await seal(env, { typ: 'code', cid: req.cid, ru: req.ru, cc: req.cc, rt: p.refreshToken, em: login.email, exp: now() + CODE_TTL });
  return redirectWith(req.ru, { code: code, state: req.st });
}

// ---------- Token-Tausch ----------
async function issueTokens(env, rt, em, cid) {
  const access = await seal(env, { typ: 'access', rt: rt, em: em, exp: now() + ACCESS_TTL });
  const refresh = await seal(env, { typ: 'refresh', rt: rt, em: em, cid: cid, exp: now() + REFRESH_TTL });
  return json(200, { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: 'dashboard' });
}
export async function handleToken(request, env) {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return oauthError(405, 'invalid_request', 'POST erwartet');
  const p = await readParams(request);
  if (p.grant_type === 'authorization_code') {
    const c = await unseal(env, p.code, 'code');
    if (!c) return oauthError(400, 'invalid_grant', 'Code ungültig oder abgelaufen');
    if (p.client_id && p.client_id !== c.cid) return oauthError(400, 'invalid_grant', 'Code gehört zu einer anderen Anwendung');
    if (p.redirect_uri && p.redirect_uri !== c.ru) return oauthError(400, 'invalid_grant', 'Rücksprung-Adresse passt nicht');
    if (!p.code_verifier || (await s256(p.code_verifier)) !== c.cc) return oauthError(400, 'invalid_grant', 'PKCE-Prüfung fehlgeschlagen');
    return issueTokens(env, c.rt, c.em, c.cid);
  }
  if (p.grant_type === 'refresh_token') {
    const r = await unseal(env, p.refresh_token, 'refresh');
    if (!r) return oauthError(400, 'invalid_grant', 'Refresh-Token ungültig oder abgelaufen');
    if (p.client_id && p.client_id !== r.cid) return oauthError(400, 'invalid_grant', 'Token gehört zu einer anderen Anwendung');
    return issueTokens(env, r.rt, r.em, r.cid);
  }
  return oauthError(400, 'unsupported_grant_type', 'Nur authorization_code und refresh_token');
}

// Prüft das Zugriffs-Token einer MCP-Anfrage -> { rt, em } oder null
export async function checkAccess(request, env) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  return unseal(env, m[1].trim(), 'access');
}
export function unauthorized(origin, desc) {
  return new Response(JSON.stringify({ error: 'invalid_token', error_description: desc || 'Anmeldung erforderlich' }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'WWW-Authenticate',
      'WWW-Authenticate': 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource", error="invalid_token"'
    }
  });
}

// ---------- Seiten ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
function page(title, inner) {
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + escapeHtml(title) + ' · flexo.kapital</title><style>' + CSS + '</style></head><body><main class="card"><div class="brand">flexo.kapital</div>' +
    '<h1>' + escapeHtml(title) + '</h1>' + inner + '</main></body></html>';
}
const CSS = ':root{--bg:#0C1116;--surface:#12191F;--border:#26313B;--text:#F3F6F5;--muted:#8FA0A6;--accent:#4C7EFF}' +
  '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);' +
  'font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:16px}' +
  '.card{width:100%;max-width:440px;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:28px}' +
  '.brand{font-weight:800;color:var(--accent);letter-spacing:.02em;margin-bottom:14px}h1{font-size:20px;margin:0 0 10px}' +
  'p,li{color:var(--muted)}ul{padding-left:18px;margin:10px 0 18px}strong{color:var(--text)}' +
  '.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}button{font:inherit;font-weight:700;border-radius:9px;padding:11px 16px;cursor:pointer;border:1px solid var(--border)}' +
  '.primary{background:var(--accent);border-color:var(--accent);color:#fff}.ghost{background:transparent;color:var(--text)}' +
  'button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button[disabled]{opacity:.5;cursor:default}#who{color:var(--text)}#err{color:#E0654C}';

function authorizePage(req, clientName, host, origin) {
  const inner =
    '<p><strong>' + escapeHtml(clientName) + '</strong> (' + escapeHtml(host) + ') möchte <strong>Lesezugriff</strong> auf dein flexo-Dashboard:</p>' +
    '<ul><li>Leads mit Kontaktdaten, Antworten, Anrufen, Terminen und Notizen</li><li>Fragebogen-Trichter und Lead-Qualität</li><li>EFS-Dashboard</li></ul>' +
    '<p>Ändern, löschen oder verschicken kann Claude damit nichts.</p>' +
    '<p id="who">Anmeldung wird geprüft …</p><p id="err" hidden></p>' +
    '<form id="f" method="post" action="' + origin + '/api/oauth/approve">' +
    '<input type="hidden" name="req" value="' + escapeHtml(req) + '"><input type="hidden" name="idToken"><input type="hidden" name="refreshToken">' +
    '<input type="hidden" name="decision" value="deny">' +
    '<div class="row"><button type="button" class="primary" id="login" hidden>Mit Google anmelden</button>' +
    '<button type="button" class="primary" id="allow" hidden>Zugriff erlauben</button>' +
    '<button type="button" class="ghost" id="deny">Ablehnen</button></div></form>' +
    '<script src="https://cdn.jsdelivr.net/npm/firebase@10.13.0/firebase-app-compat.js"></script>' +
    '<script src="https://cdn.jsdelivr.net/npm/firebase@10.13.0/firebase-auth-compat.js"></script>' +
    '<script>' + PAGE_JS.replace('__API_KEY__', FIREBASE_API_KEY) + '</script>';
  return page('Claude mit dem Dashboard verbinden', inner);
}
const PAGE_JS = '(function(){' +
  'firebase.initializeApp({apiKey:"__API_KEY__",authDomain:"flexokapital.firebaseapp.com",projectId:"flexokapital"});' +
  'var auth=firebase.auth(),f=document.getElementById("f"),who=document.getElementById("who"),err=document.getElementById("err");' +
  'var bLogin=document.getElementById("login"),bAllow=document.getElementById("allow"),bDeny=document.getElementById("deny");' +
  'function fail(m){err.textContent=m;err.hidden=false;bAllow.disabled=false;}' +
  'function show(u){if(u){who.textContent="Angemeldet als "+u.email;bLogin.hidden=true;bAllow.hidden=false;}' +
  'else{who.textContent="Bitte mit deinem Google-Konto anmelden (wie im Dashboard).";bLogin.hidden=false;bAllow.hidden=true;}}' +
  'auth.onAuthStateChanged(show);' +
  'bLogin.onclick=function(){auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).then(function(){show(auth.currentUser);})' +
  '.catch(function(e){fail("Anmeldung fehlgeschlagen: "+(e.code||e.message));});};' +
  'bAllow.onclick=function(){var u=auth.currentUser;if(!u)return;bAllow.disabled=true;' +
  'u.getIdToken(true).then(function(t){f.idToken.value=t;f.refreshToken.value=u.refreshToken;f.decision.value="allow";f.submit();})' +
  '.catch(function(e){fail("Login konnte nicht bestätigt werden: "+(e.code||e.message));});};' +
  'bDeny.onclick=function(){f.decision.value="deny";f.submit();};' +
  '})();';
