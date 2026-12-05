// Firestore-Zugriff für den Dashboard-Connector (nur lesen).
// Der Worker liest mit Raphaels eigenem Firebase-Login: Aus dem Firebase-Refresh-Token
// (liegt verschlüsselt im Zugriffs-Token des Connectors) wird bei Bedarf ein ID-Token geholt.
// Damit gelten genau dieselben Firestore-Regeln wie im Dashboard.

export const FIREBASE_API_KEY = 'AIzaSyAAM0T4LjFNpm8K3pohfJVB5w8LA3zHrWQ';
const PROJECT = 'flexokapital';
const DOCS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
const TOKEN_URL = 'https://securetoken.googleapis.com/v1/token?key=' + FIREBASE_API_KEY;

// ---------- ID-Token aus dem Refresh-Token ----------
const idTokenCache = new Map(); // Schlüssel: Hash des Refresh-Tokens -> { token, until, uid }

async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

export async function exchangeRefreshToken(refreshToken) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': 'https://flexokapital.at/' },
    body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refreshToken)
  });
  const data = await res.json().catch(function () { return {}; });
  if (!res.ok || !data.id_token) {
    const msg = data && data.error && (data.error.message || data.error);
    throw new Error('Firebase-Login abgelaufen oder widerrufen (' + (msg || res.status) + '). Connector bitte neu verbinden.');
  }
  return { token: data.id_token, uid: data.user_id, expiresIn: Number(data.expires_in) || 3600 };
}

export async function idTokenFor(refreshToken) {
  const key = await sha256Hex(refreshToken);
  const hit = idTokenCache.get(key);
  if (hit && Date.now() < hit.until) return hit.token;
  const r = await exchangeRefreshToken(refreshToken);
  idTokenCache.set(key, { token: r.token, uid: r.uid, until: Date.now() + (r.expiresIn - 300) * 1000 });
  return r.token;
}

// ---------- Werte umwandeln ----------
const viennaFmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
// "2026-12-05 18:08:22" (Wiener Zeit)
export function viennaTime(d) {
  if (!(d instanceof Date) || isNaN(d)) return null;
  return viennaFmt.format(d);
}

// Firestore-REST-Wert -> normales JS. Zeitstempel werden zu { __t: Date }, damit die
// Auswertung rechnen kann; toPlain() macht daraus am Ende lesbare Wiener Zeit.
export function fromValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return { __t: new Date(v.timestampValue) };
  if ('mapValue' in v) return fromFields((v.mapValue || {}).fields || {});
  if ('arrayValue' in v) return ((v.arrayValue || {}).values || []).map(fromValue);
  if ('referenceValue' in v) return v.referenceValue.split('/documents/')[1] || v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  if ('bytesValue' in v) return '(Binärdaten)';
  return null;
}
export function fromFields(fields) {
  const out = {};
  for (const k in fields) out[k] = fromValue(fields[k]);
  return out;
}
export function toDate(x) {
  return x && x.__t instanceof Date ? x.__t : null;
}
export function toPlain(x) {
  if (x && x.__t instanceof Date) return viennaTime(x.__t);
  if (Array.isArray(x)) return x.map(toPlain);
  if (x && typeof x === 'object') { const o = {}; for (const k in x) o[k] = toPlain(x[k]); return o; }
  return x;
}

// JS -> Firestore-REST-Wert (für Filter)
export function toValue(x, typ) {
  if (typ === 'zeit' || x instanceof Date) {
    const d = x instanceof Date ? x : parseWhen(x);
    if (!d) throw new Error('Ungültige Zeitangabe: ' + x);
    return { timestampValue: d.toISOString() };
  }
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(function (y) { return toValue(y, typ); }) } };
  return { stringValue: String(x) };
}

// "2026-12-05", "2026-12-05 18:00" (Wiener Zeit) oder ISO mit Zeitzone -> Date
export function parseWhen(s) {
  if (s instanceof Date) return s;
  if (s === undefined || s === null || s === '') return null;
  s = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(s)) {
    const p = s.split(/[- T:]/).map(Number);
    // Wiener Zeit in UTC umrechnen (Versatz für genau diesen Zeitpunkt bestimmen)
    const guess = Date.UTC(p[0], p[1] - 1, p[2], p[3] || 0, p[4] || 0, p[5] || 0);
    const local = viennaFmt.format(new Date(guess)).split(/[- :]/).map(Number);
    const asUtc = Date.UTC(local[0], local[1] - 1, local[2], local[3], local[4], local[5]);
    return new Date(guess - (asUtc - guess));
  }
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

// ---------- Abfragen ----------
async function fsFetch(idToken, url, init) {
  const res = await fetch(url, Object.assign({}, init || {}, {
    headers: Object.assign({ 'Authorization': 'Bearer ' + idToken, 'Content-Type': 'application/json' }, (init && init.headers) || {})
  }));
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) {}
  if (!res.ok) {
    const err = Array.isArray(data) ? data[0] && data[0].error : data && data.error;
    throw new Error('Firestore ' + res.status + ': ' + ((err && err.message) || text.slice(0, 300)));
  }
  return data;
}

const OPS = { '==': 'EQUAL', '!=': 'NOT_EQUAL', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL', '>': 'GREATER_THAN',
  '>=': 'GREATER_THAN_OR_EQUAL', 'in': 'IN', 'not-in': 'NOT_IN', 'array-contains': 'ARRAY_CONTAINS', 'array-contains-any': 'ARRAY_CONTAINS_ANY' };

// q = { collection, where: [[feld, op, wert, typ?]], orderBy: [[feld, 'asc'|'desc']], limit, select: [feld] }
export function buildQuery(q) {
  const sq = { from: [{ collectionId: q.collection }] };
  const filters = (q.where || []).map(function (w) {
    const op = OPS[w[1]];
    if (!op) throw new Error('Unbekannter Vergleich: ' + w[1]);
    return { fieldFilter: { field: { fieldPath: w[0] }, op: op, value: toValue(w[2], w[3]) } };
  });
  if (filters.length === 1) sq.where = filters[0];
  else if (filters.length > 1) sq.where = { compositeFilter: { op: 'AND', filters: filters } };
  if (q.orderBy && q.orderBy.length) sq.orderBy = q.orderBy.map(function (o) {
    return { field: { fieldPath: o[0] }, direction: String(o[1] || 'asc').toLowerCase() === 'desc' ? 'DESCENDING' : 'ASCENDING' };
  });
  if (q.select && q.select.length) sq.select = { fields: q.select.map(function (f) { return { fieldPath: f }; }) };
  if (q.limit) sq.limit = q.limit;
  return { structuredQuery: sq };
}

// -> [{ id, data }]
export async function runQuery(idToken, q) {
  const rows = await fsFetch(idToken, DOCS + ':runQuery', { method: 'POST', body: JSON.stringify(buildQuery(q)) });
  const out = [];
  (Array.isArray(rows) ? rows : []).forEach(function (r) {
    if (!r.document) return;
    out.push({ id: r.document.name.split('/').pop(), data: fromFields(r.document.fields || {}) });
  });
  return out;
}

export async function getDoc(idToken, path) {
  const doc = await fsFetch(idToken, DOCS + '/' + path.split('/').map(encodeURIComponent).join('/'));
  return { id: doc.name.split('/').pop(), data: fromFields(doc.fields || {}) };
}

// Unter-Sammlungen eines Dokuments bzw. Sammlungen auf oberster Ebene
export async function listCollections(idToken, path) {
  const url = path ? DOCS + '/' + path.split('/').map(encodeURIComponent).join('/') + ':listCollectionIds' : DOCS + ':listCollectionIds';
  const data = await fsFetch(idToken, url, { method: 'POST', body: JSON.stringify({ pageSize: 100 }) });
  return (data && data.collectionIds) || [];
}
