// Dashboard-Connector für Claude (MCP über HTTP, nur lesen).
// POST /api/mcp  — JSON-RPC 2.0 (initialize, tools/list, tools/call, ping)
// Anmeldung: siehe mcp-auth.js. Gelesen wird mit Raphaels eigenem Firebase-Login.
import { checkAccess, unauthorized } from './mcp-auth.js';
import { idTokenFor, runQuery, getDoc, toDate, toPlain, viennaTime, parseWhen } from './mcp-firestore.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const BLOCKED = ['push']; // Push-Abos der Geräte (technische Schlüssel) bleiben draußen

// ---------- Anzeigengruppen (wie im Dashboard, js/dashboard.js: ADSET_RULES) ----------
// Bei jeder neuen Anzeigengruppe hier UND im Dashboard eine Zeile ergänzen.
const ADSET_RULES = [
  // Kampagne 05 (ab 12.12.2026, Finanz-Kategorie, Ziel Lead): Kapitalanlage (Whiteboard, B-neu, E) + Polizzen-Check
  { name: '05 - Polizzen-Check 12.12.2026', test: /^Polizzen-Check - Ad 12\.12\.2026$/ },
  { name: '05 - Kapitalanlage 12.12.2026', test: /^(Whiteboard|B-neu|E) - Ad 12\.12\.2026$/ },
  // Kampagne 04 (ab 7.12.2026): fairer Test, eine Anzeigengruppe pro Anzeige mit festem Budget
  { name: '04 - Polizzen-Check', test: /^Polizzen-Check - Ad \d/ }, // ab 8.12.2026 statt H (H fliegt raus)
  { name: '04 - Whiteboard 07.12.2026', test: /^Whiteboard - Ad 07\.12\.2026$/ },
  { name: '04 - B-neu 07.12.2026', test: /^B-neu - Ad 07\.12\.2026$/ },
  { name: '03 - Adset Zwischending 05.12.2026', test: /- Ad 05\.12\.2026$/ },
  { name: '02 - Adset Kontaktschritt 28.11.2026', test: /- Ad (28|30)\.11\.2026( \(Kontaktschritt\))?$/ },
  { name: '01 - Adset 01.10.2026', test: /- Ad (01\.10|15\.11|18\.11)\.2026$/ }
];
export function normAdName(ad) {
  let s = String(ad || '');
  if (/%[0-9A-Fa-f]{2}/.test(s)) { try { s = decodeURIComponent(s); } catch (e) {} }
  return s.replace(/\+/g, ' ').replace(/\s+/g, ' ').trim();
}
// Meta übergibt bei der kopierten Whiteboard-Anzeige von Kampagne 04 noch den alten Namen aus Kampagne 03.
// 03 ist seit 8.12.2026 ca. 12:00 pausiert, 04 läuft ab 15:33 -> ab 8.12. 15:00 gehört der Name zu 04.
const AD_RENAMES = [
  { from: 'Whiteboard - Ad 05.12.2026', to: 'Whiteboard - Ad 07.12.2026', ab: new Date('2026-12-08T15:00:00+01:00') }
];
export function adNameAt(ad, t) {
  const s = normAdName(ad);
  if (!s || !t) return s;
  for (const r of AD_RENAMES) if (s === r.from && t >= r.ab) return r.to;
  return s;
}
export function adsetOfAd(ad) {
  ad = normAdName(ad);
  if (!ad) return '';
  for (const r of ADSET_RULES) if (r.test.test(ad)) return r.name;
  return '';
}

// Filter auf Anzeigengruppe: "03" = Nummer am Anfang, sonst Teil des Namens (ohne Groß/Klein)
function adsetMatches(name, filter) {
  if (!name) return false;
  const f = String(filter).trim().toLowerCase();
  if (/^\d+$/.test(f)) return name.split(' ')[0] === f.padStart(2, '0');
  return name.toLowerCase().indexOf(f) !== -1;
}

// ---------- Hilfen ----------
function dayStartVienna(daysAgo) {
  const today = viennaTime(new Date()).slice(0, 10);
  const d = parseWhen(today);
  return new Date(d.getTime() - (daysAgo || 0) * 864e5);
}
function range(args, defaultDays) {
  const since = args.seit ? parseWhen(args.seit) : (defaultDays === null ? null : dayStartVienna(defaultDays));
  const until = args.bis ? parseWhen(args.bis) : null;
  if (args.seit && !since) throw new Error('„seit“ nicht lesbar – Format z. B. 2026-12-01 oder 2026-12-01 18:00');
  if (args.bis && !until) throw new Error('„bis“ nicht lesbar – Format z. B. 2026-12-05');
  return { since: since, until: until };
}
const MAX_CALLS = 4;
function wasReached(l) { return (l.calls || []).some(function (c) { return c && (c.outcome === 'abgehoben' || c.outcome === 'termin' || c.outcome === 'kein_interesse'); }); }
function apptsOf(l) {
  if (Array.isArray(l.appointments)) return l.appointments.filter(Boolean);
  const a = l.appointment;
  if (a && a.at) {
    const res = a.result === 'eh' ? 'abschluss' : a.result === 'none' ? 'kein_abschluss' : null;
    return [{ id: 'legacy', type: a.result ? 'beratung' : 'erst', at: a.at, result: res, booked: Number(a.booked) || 0 }];
  }
  return [];
}

// Leads laden, Antworten (source "funnel_antworten") anhängen, Anzeige zuordnen
async function loadLeads(tok) {
  const [docs, submits] = await Promise.all([
    runQuery(tok, { collection: 'leads' }),
    runQuery(tok, { collection: 'funnel_events', where: [['e', 'in', ['abgeschickt', 'pc_abgeschickt']]], select: ['t', 'ad', 'src', 'e'] })
  ]);
  const byParent = {};
  const leads = [];
  docs.forEach(function (d) {
    // Ab 12.12.2026 (Fragebogen v5) mehrere Antwort-Dokumente je Lead: pro Feld gewinnt die neueste Antwort
    if (d.data.source === 'funnel_antworten') {
      const p = d.data.parentLead; if (!p) return;
      const t = toDate(d.data.createdAt) || new Date(0);
      (byParent[p] = byParent[p] || []).push({ t: t, answers: d.data.answers || {}, final: !!d.data.final, v5: 'final' in d.data });
      return;
    }
    leads.push(d);
  });
  leads.forEach(function (d) {
    const list = byParent[d.id];
    if (!list) return;
    list.sort(function (a, b) { return a.t - b.t; });
    const merged = Object.assign.apply(null, [{}].concat(list.map(function (x) { return x.answers; })));
    const v5 = list.some(function (x) { return x.v5; });
    d.data.answers = Object.assign({}, d.data.answers || {}, merged);
    d.data.answersPending = v5 ? !list.some(function (x) { return x.final; }) : false;
  });
  // Zuordnung Lead -> Anzeige: Ereignis "abgeschickt" höchstens 2 Minuten neben dem Eingang
  const evs = submits.map(function (s) { const t = toDate(s.data.t); return { t: t, ad: adNameAt(s.data.ad, t), src: s.data.src || '', e: s.data.e }; }).filter(function (e) { return e.t; });
  const pairs = [];
  leads.forEach(function (d) {
    // Fragebogen-Leads über "abgeschickt", Polizzen-Check-Leads (ab 6.12.2026) über "pc_abgeschickt"
    if (d.data.source !== 'erstgespraech_funnel' && d.data.source !== 'polizzen_check') return;
    const want = d.data.source === 'polizzen_check' ? 'pc_abgeschickt' : 'abgeschickt';
    const c = toDate(d.data.createdAt);
    if (!c) return;
    evs.forEach(function (e, i) { if (e.e !== want) return; const diff = Math.abs(e.t - c); if (diff <= 120000) pairs.push({ d: d, i: i, diff: diff }); });
  });
  pairs.sort(function (a, b) { return a.diff - b.diff; });
  const used = {};
  pairs.forEach(function (p) {
    if (used[p.i] || p.d.attribution) return;
    used[p.i] = true;
    p.d.attribution = { anzeige: evs[p.i].ad || null, anzeigengruppe: adsetOfAd(evs[p.i].ad) || null, quelle: evs[p.i].src || null };
  });
  leads.sort(function (a, b) { return (toDate(b.data.createdAt) || 0) - (toDate(a.data.createdAt) || 0); });
  return leads;
}
// Manuell im Dashboard angelegt (ab 9.12.2026): source 'manuell', thema 'polizzen_check' | 'kapitalanlage'.
// Kam nicht über die Website, zählt nie als Anzeigen-Lead.
function isManual(l) { return l.source === 'manuell'; }
function isPcTopic(l) { return l.source === 'polizzen_check' || (isManual(l) && l.thema === 'polizzen_check'); }
function quelleOf(l) {
  if (isManual(l)) return 'Manuell angelegt (' + (l.thema === 'polizzen_check' ? 'Polizzen-Check' : 'Kapitalanlage') + ')';
  return l.source === 'erstgespraech_funnel' ? 'Fragebogen' : l.source === 'polizzen_check' ? 'Polizzen-Check' : 'Kontaktformular';
}
function leadOut(d) {
  const l = d.data;
  const c = toDate(l.createdAt);
  return Object.assign({ id: d.id, eingang: viennaTime(c), alter_stunden: c ? Math.round((Date.now() - c) / 36e5) : null,
    quelle: quelleOf(l),
    zuordnung: d.attribution || (isManual(l) ? 'manuell angelegt, keine Anzeige' : l.source === 'erstgespraech_funnel' || l.source === 'polizzen_check' ? 'unbekannt' : 'Kontaktformular') }, toPlain(l));
}
function matchesLead(d, a, r) {
  const l = d.data;
  if (!a.geloeschte && l.deleted) return false;
  if (a.nur_geloeschte && !l.deleted) return false;
  const c = toDate(l.createdAt);
  if (r.since && (!c || c < r.since)) return false;
  if (r.until && (!c || c >= r.until)) return false;
  if (a.status) { const st = l.status || 'neu'; if (st !== a.status) return false; }
  if (a.quelle === 'fragebogen' && l.source !== 'erstgespraech_funnel') return false;
  if (a.quelle === 'polizzen' && l.source !== 'polizzen_check') return false;
  if (a.quelle === 'kontakt' && (l.source === 'erstgespraech_funnel' || l.source === 'polizzen_check' || isManual(l))) return false;
  if (a.quelle === 'manuell' && !isManual(l)) return false;
  if (a.anzeigengruppe && !(d.attribution && adsetMatches(d.attribution.anzeigengruppe, a.anzeigengruppe))) return false;
  if (a.anzeige && !(d.attribution && d.attribution.anzeige === normAdName(a.anzeige))) return false;
  if (a.nicht_angerufen && ((l.calls || []).length || l.status)) return false;
  if (a.suche) {
    const term = String(a.suche).toLowerCase();
    const hay = [l.name, l.vorname, l.nachname, l.email, l.phone].map(function (v) { return String(v || '').toLowerCase(); }).join(' ');
    const digits = term.replace(/\D/g, ''), pd = String(l.phone || '').replace(/\D/g, '');
    if (hay.indexOf(term) === -1 && !(digits.length >= 4 && (pd.indexOf(digits) !== -1 || pd.indexOf(digits.replace(/^0/, '')) !== -1))) return false;
  }
  return true;
}

// ---------- Trichter ----------
async function funnel(tok, a) {
  const r = range(a, 7);
  const where = [];
  if (r.since) where.push(['t', '>=', r.since]);
  if (r.until) where.push(['t', '<', r.until]);
  const rows = await runQuery(tok, { collection: 'funnel_events', where: where, select: ['v', 'e', 'ad', 'src', 'dev', 't'] });
  const gruppe = a.gruppe || 'anzeigengruppe';
  const visits = {};
  rows.forEach(function (row) {
    const d = row.data;
    let v = visits[d.v];
    if (!v) v = visits[d.v] = { ad: '', src: '', dev: '', e: {} };
    v.e[d.e] = 1;
    if (d.ad && !v.ad) v.ad = adNameAt(d.ad, toDate(d.t));
    if (d.src && !v.src) v.src = d.src;
    if (d.dev && !v.dev) v.dev = d.dev;
  });
  const groups = {};
  let total = 0;
  Object.keys(visits).forEach(function (id) {
    const v = visits[id];
    if (a.nur_ergebnis_fragebogen && !v.e.f4_version) return;
    if (a.anzeigengruppe && !adsetMatches(adsetOfAd(v.ad), a.anzeigengruppe)) return;
    if (a.anzeige && v.ad !== normAdName(a.anzeige)) return;
    if (a.quelle && v.src !== a.quelle) return;
    let k = 'alle';
    if (gruppe === 'anzeigengruppe') k = adsetOfAd(v.ad) || (v.ad ? 'andere Anzeige: ' + v.ad : '(ohne Anzeige, ' + (v.src || 'direkt') + ')');
    else if (gruppe === 'anzeige') k = v.ad || '(ohne Anzeige, ' + (v.src || 'direkt') + ')';
    else if (gruppe === 'quelle') k = v.src || '(direkt)';
    else if (gruppe === 'geraet') k = v.dev || '(unbekannt)';
    const g = groups[k] || (groups[k] = { besuche: 0, ereignisse: {} });
    g.besuche++;
    total++;
    Object.keys(v.e).forEach(function (e) { g.ereignisse[e] = (g.ereignisse[e] || 0) + 1; });
  });
  return { zeitraum: { seit: viennaTime(r.since), bis: r.until ? viennaTime(r.until) : 'jetzt' }, gruppiert_nach: gruppe,
    besuche_gesamt: total, ereignisse_gelesen: rows.length, gruppen: groups,
    erklaerung: 'Zahlen = Anzahl Besuche (v), die das Ereignis mindestens einmal hatten. ' + STEP_HELP };
}
const STEP_HELP = 'Ereignisse: seite = Seite geöffnet, fragebogen_gesehen, gestartet = erste Frage beantwortet, f3_alter, f3_zeithorizont, f3_art, f3_betrag, ' +
  'f3_erfahrung = Kontaktschritt erreicht; Fragebogen neu ab 12.12.2026 (Marker f5_version, Kontaktdaten zuerst): gestartet = Anrede/Name angefangen, f5_kontakt = Seite E-Mail+Telefon erreicht, f5_nummer_start, abgeschickt = Lead gespeichert, danach f5_alter, f5_vorhaben, f5_fertig; Polizzen-Check neu ab 12.12.2026 (Marker pc2_version): pc_gestartet = Anrede/Name angefangen, pc_kontakt = Seite E-Mail+Telefon erreicht, pc_nummer_start, pc_abgeschickt = Lead gespeichert, danach pc_alter, pc_anliegen, pc_fertig; f4_version = Besuch mit Ergebnis-Fragebogen (ab Dez. 2026), f4_kontakt_15plus = Kontaktschritt mit 15+ Jahren (Meta CompleteRegistration), ' +
  'f4_nummer_start = Telefonnummer angefangen, f4_nummer_15plus = Nummer + 15+ Jahre (Meta Contact), abgeschickt = Lead; ab_A/ab_B = A/B-Test 29.11.–1.12.; f2_* = Fragebogen 15.–25.11.; schritt_* = bis 15.11. ' +
  'Polizzen-Check (Seite #polizzen-check, ab 6.12.2026): pc_seite = Seite aufgerufen, pc_gesehen = Fragebogen gesehen, pc_gestartet = Frage 1 (Anliegen) beantwortet, pc_vertragsart, pc_seit, pc_kontakt = Kontaktschritt erreicht, pc_nummer_start, pc_abgeschickt = Lead.';

// ---------- Lead-Qualität (wie im Dashboard) ----------
function quality(leads, a) {
  const r = range(a, null);
  const gruppe = a.gruppe || 'keine';
  const HELD = { beratung: 1, kein_interesse: 1, abschluss: 1, kein_abschluss: 1 };
  const groups = {};
  leads.forEach(function (d) {
    const l = d.data;
    if (l.deleted) return;
    const c = toDate(l.createdAt);
    if (r.since && (!c || c < r.since)) return;
    if (r.until && (!c || c >= r.until)) return;
    const at = d.attribution;
    let k = 'alle';
    const pc = l.source === 'polizzen_check';
    // Manuell angelegte Leads nur als eigene Gruppe, nie in "alle" (Lead-Qualität bewertet Website-Leads)
    if (isManual(l) && gruppe === 'keine') return;
    if (isManual(l)) k = 'Manuell angelegt';
    else if (gruppe === 'anzeigengruppe') k = pc ? 'Polizzen-Check' : l.source !== 'erstgespraech_funnel' ? 'Kontaktformular' : at ? (at.anzeigengruppe || (at.anzeige ? 'andere Anzeige: ' + at.anzeige : 'Fragebogen ohne Anzeige')) : 'Fragebogen, Anzeige unbekannt';
    else if (gruppe === 'anzeige') k = pc ? 'Polizzen-Check' : l.source !== 'erstgespraech_funnel' ? 'Kontaktformular' : at ? (at.anzeige || 'Fragebogen ohne Anzeige') : 'Fragebogen, Anzeige unbekannt';
    else if (gruppe === 'quelle') k = l.source === 'erstgespraech_funnel' ? 'Fragebogen' : pc ? 'Polizzen-Check' : 'Kontaktformular';
    const g = groups[k] || (groups[k] = { leads: 0, angerufen: 0, erreicht: 0, kennenlern_vereinbart: 0, kennenlern_offen: 0, kennenlern_stattgefunden: 0,
      folgeberatung_vereinbart: 0, abschluss: 0, eh_summe: 0, nicht_erschienen: 0, abgesagt: 0, kein_interesse_telefon: 0, nicht_erreichbar_max_anrufe: 0 });
    const appts = apptsOf(l), erst = appts.filter(function (x) { return x.type === 'erst'; }), ber = appts.filter(function (x) { return x.type === 'beratung'; });
    const calls = l.calls || [], st = l.status || '';
    const reached = wasReached(l) || appts.length > 0 || st === 'termin' || st === 'kein_interesse' || st === 'abschluss';
    const erstSet = appts.length > 0 || st === 'termin';
    const erstHeld = erst.some(function (x) { return HELD[x.result]; }) || ber.length > 0;
    g.leads++;
    if (calls.length || reached) g.angerufen++;
    if (reached) g.erreicht++;
    if (erstSet) g.kennenlern_vereinbart++;
    if (erstSet && !erstHeld && (erst.some(function (x) { return !x.result; }) || (st === 'termin' && !appts.length))) g.kennenlern_offen++;
    if (erstHeld) g.kennenlern_stattgefunden++;
    if (ber.length) g.folgeberatung_vereinbart++;
    if (appts.some(function (x) { return x.result === 'abschluss'; })) g.abschluss++;
    appts.forEach(function (x) {
      if (x.result === 'abschluss') g.eh_summe += Number(x.booked) || 0;
      if (x.result === 'noshow') g.nicht_erschienen++;
      if (x.result === 'abgesagt') g.abgesagt++;
    });
    if (!erstSet && (calls.some(function (x) { return x && x.outcome === 'kein_interesse'; }) || st === 'kein_interesse')) g.kein_interesse_telefon++;
    if (!reached && calls.length >= MAX_CALLS) g.nicht_erreichbar_max_anrufe++;
  });
  return { zeitraum: { seit: r.since ? viennaTime(r.since) : 'Anfang', bis: r.until ? viennaTime(r.until) : 'jetzt' }, gruppiert_nach: gruppe, gruppen: groups };
}

// ---------- Übersicht ----------
async function overview(tok) {
  const [leads, f7] = await Promise.all([loadLeads(tok), funnel(tok, { gruppe: 'anzeigengruppe' })]);
  const active = leads.filter(function (d) { return !d.data.deleted; });
  const weekAgo = Date.now() - 7 * 864e5;
  const status = {};
  const open = [], upcoming = [];
  let lastLead = null;
  active.forEach(function (d) {
    const l = d.data, c = toDate(l.createdAt);
    const st = l.status || 'neu';
    status[st] = (status[st] || 0) + 1;
    if (c && !isManual(l) && (!lastLead || c > lastLead)) lastLead = c;
    if (!l.status && !(l.calls || []).length) open.push({ id: d.id, name: l.name || [l.vorname, l.nachname].filter(Boolean).join(' '), eingang: viennaTime(c), stunden: c ? Math.round((Date.now() - c) / 36e5) : null, zuordnung: d.attribution || null });
    apptsOf(l).forEach(function (x) {
      const t = toDate(x.at);
      if (t && !x.result && t > new Date(Date.now() - 6 * 36e5)) upcoming.push({ lead_id: d.id, name: l.name || [l.vorname, l.nachname].filter(Boolean).join(' '), art: x.type === 'beratung' ? 'Folgeberatung' : isPcTopic(l) ? 'Polizzen-Check' : 'Kennenlerngespräch', zeit: viennaTime(t) });
    });
  });
  upcoming.sort(function (a, b) { return a.zeit < b.zeit ? -1 : 1; });
  return {
    stand: viennaTime(new Date()),
    leads: { aktiv: active.length,
      letzte_7_tage: active.filter(function (d) { const c = toDate(d.data.createdAt); return c && c > weekAgo && !isManual(d.data); }).length,
      manuell_angelegt_letzte_7_tage: active.filter(function (d) { const c = toDate(d.data.createdAt); return c && c > weekAgo && isManual(d.data); }).length,
      nach_status: status, letzter_eingang: viennaTime(lastLead), noch_nicht_angerufen: open,
      hinweis: 'letzte_7_tage und letzter_eingang zählen nur Website-Anfragen; manuell im Dashboard angelegte Leads (quelle "Manuell angelegt …") separat.' },
    anstehende_termine: upcoming,
    trichter_letzte_7_tage: f7.gruppen,
    hinweis: 'Trichter-Ereignisse siehe Werkzeug "trichter". Für Details zu einem Lead: "lead".'
  };
}

// ---------- Werkzeuge ----------
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const TOOLS = [
  { name: 'uebersicht', title: 'Dashboard-Übersicht',
    description: 'Schneller Überblick über das flexo.kapital-Dashboard: Leads nach Status, noch nicht angerufene Leads, anstehende Termine, Fragebogen-Trichter der letzten 7 Tage pro Anzeigengruppe. Zeiten in Wiener Zeit.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'leads', title: 'Leads suchen',
    description: 'Leads mit allen Daten (Kontakt, Fragebogen-Antworten, Anrufe, Termine, To-dos, Notizen) plus Zuordnung zu Anzeige/Anzeigengruppe. Neueste zuerst. Zeiten in Wiener Zeit.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      seit: { type: 'string', description: 'Eingang ab, z. B. 2026-12-01 oder 2026-12-01 18:00 (Wiener Zeit)' },
      bis: { type: 'string', description: 'Eingang vor (exklusiv)' },
      status: { type: 'string', enum: ['neu', 'kontaktiert', 'termin', 'abschluss', 'kein_interesse'] },
      quelle: { type: 'string', enum: ['fragebogen', 'polizzen', 'kontakt', 'manuell'], description: 'fragebogen = Erstgespräch-Fragebogen, polizzen = Polizzen-Check (ab 6.12.2026), kontakt = Kontaktformular, manuell = im Dashboard von Raphael angelegt (ab 9.12.2026, keine Anzeige)' },
      anzeigengruppe: { type: 'string', description: 'Teil des Namens, z. B. "03" oder "Zwischending"' },
      anzeige: { type: 'string', description: 'Genauer Anzeigenname, z. B. "H - Ad 05.12.2026"' },
      suche: { type: 'string', description: 'Name, E-Mail oder Telefonnummer (auch Ziffernfolge)' },
      nicht_angerufen: { type: 'boolean', description: 'Nur Leads ohne Status und ohne Anruf' },
      geloeschte: { type: 'boolean', description: 'Gelöschte (Papierkorb) mit anzeigen' },
      nur_geloeschte: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Standard 100' } } } },
  { name: 'lead', title: 'Lead im Detail',
    description: 'Ein Lead mit allen gespeicherten Feldern (inkl. Antworten-Dokument und Zuordnung zur Anzeige).',
    inputSchema: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', description: 'Lead-ID aus "leads" oder "uebersicht"' } } } },
  { name: 'trichter', title: 'Fragebogen-Trichter',
    description: 'Besuche pro Trichter-Ereignis (anonyme funnel_events), gruppiert. Standard: letzte 7 Tage, nach Anzeigengruppe. ' + STEP_HELP,
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      seit: { type: 'string', description: 'Standard: vor 7 Tagen 00:00' }, bis: { type: 'string' },
      gruppe: { type: 'string', enum: ['anzeigengruppe', 'anzeige', 'quelle', 'geraet', 'keine'] },
      anzeigengruppe: { type: 'string', description: 'Filter, Teil des Namens' }, anzeige: { type: 'string', description: 'Filter, genauer Name' },
      quelle: { type: 'string', description: 'Filter, z. B. meta, instagram' },
      nur_ergebnis_fragebogen: { type: 'boolean', description: 'Nur Besuche mit dem Fragebogen mit Ergebnis (f4_version, ab Dez. 2026)' } } } },
  { name: 'lead_qualitaet', title: 'Lead-Qualität',
    description: 'Was aus den Leads wird (angerufen → erreicht → Kennenlerngespräch → Abschluss), gleiche Logik wie im Dashboard, optional gruppiert nach Anzeigengruppe/Anzeige/Quelle.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      seit: { type: 'string' }, bis: { type: 'string' }, gruppe: { type: 'string', enum: ['keine', 'anzeigengruppe', 'anzeige', 'quelle'] } } } },
  { name: 'abfrage', title: 'Freie Firestore-Abfrage',
    description: 'Beliebige Abfrage einer Firestore-Sammlung (z. B. funnel_events, leads, reminders, efs) für eigene Auswertungen. Filter mit Feld, Vergleich, Wert; für Zeitfelder (t, createdAt, at) typ "zeit" angeben. Mehrere Filter auf verschiedene Felder brauchen evtl. einen Firestore-Index – dann kommt eine Fehlermeldung. Sammlung "push" ist gesperrt.',
    inputSchema: { type: 'object', required: ['sammlung'], additionalProperties: false, properties: {
      sammlung: { type: 'string' },
      filter: { type: 'array', items: { type: 'object', required: ['feld', 'op', 'wert'], additionalProperties: false, properties: {
        feld: { type: 'string' }, op: { type: 'string', enum: ['==', '!=', '<', '<=', '>', '>=', 'in', 'not-in', 'array-contains', 'array-contains-any'] },
        wert: {}, typ: { type: 'string', enum: ['zeit'] } } } },
      sortierung: { type: 'array', items: { type: 'object', required: ['feld'], additionalProperties: false, properties: { feld: { type: 'string' }, richtung: { type: 'string', enum: ['asc', 'desc'] } } } },
      felder: { type: 'array', items: { type: 'string' }, description: 'Nur diese Felder zurückgeben' },
      limit: { type: 'integer', minimum: 1, maximum: 2000, description: 'Standard 200' } } } },
  { name: 'dokument', title: 'Dokument lesen',
    description: 'Ein einzelnes Firestore-Dokument über seinen Pfad, z. B. "efs/main" (EFS-Dashboard) oder "leads/<id>". Ohne Pfad: Liste der Sammlungen; nur ein Sammlungsname: deren erste 200 Dokumente.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { pfad: { type: 'string' } } } }
].map(function (t) { t.annotations = RO; return t; });

function blocked(name) { return BLOCKED.indexOf(String(name || '').split('/')[0]) !== -1; }

async function callTool(name, a, tok) {
  a = a || {};
  if (name === 'uebersicht') return overview(tok);
  if (name === 'leads') {
    const r = range(a, null);
    const leads = await loadLeads(tok);
    const hits = leads.filter(function (d) { return matchesLead(d, a, r); });
    const limit = Math.min(Number(a.limit) || 100, 500);
    return { treffer: hits.length, angezeigt: Math.min(limit, hits.length), leads: hits.slice(0, limit).map(leadOut) };
  }
  if (name === 'lead') {
    const leads = await loadLeads(tok);
    const d = leads.find(function (x) { return x.id === a.id; });
    if (!d) throw new Error('Lead ' + a.id + ' nicht gefunden');
    return leadOut(d);
  }
  if (name === 'trichter') return funnel(tok, a);
  if (name === 'lead_qualitaet') return quality(await loadLeads(tok), a);
  if (name === 'abfrage') {
    if (blocked(a.sammlung)) throw new Error('Diese Sammlung ist gesperrt');
    const rows = await runQuery(tok, {
      collection: a.sammlung,
      where: (a.filter || []).map(function (f) { return [f.feld, f.op, f.wert, f.typ]; }),
      orderBy: (a.sortierung || []).map(function (s) { return [s.feld, s.richtung]; }),
      select: a.felder, limit: Math.min(Number(a.limit) || 200, 2000)
    });
    return { anzahl: rows.length, dokumente: rows.map(function (r) { return Object.assign({ id: r.id }, toPlain(r.data)); }) };
  }
  if (name === 'dokument') {
    // Sammlungen auflisten darf nur ein Admin – deshalb die bekannten Sammlungen fest
    if (!a.pfad) return { sammlungen: ['leads', 'funnel_events', 'reminders', 'efs'], hinweis: 'efs/main = EFS-Dashboard; Dokumente einer Sammlung: Pfad = Sammlungsname' };
    if (blocked(a.pfad)) throw new Error('Dieses Dokument ist gesperrt');
    const parts = String(a.pfad).split('/').filter(Boolean);
    if (parts.length % 2 === 1) {
      const rows = await runQuery(tok, { collection: parts[parts.length - 1], limit: 200 });
      return { hinweis: 'Pfad ist eine Sammlung – erste 200 Dokumente', anzahl: rows.length, dokumente: rows.map(function (r) { return Object.assign({ id: r.id }, toPlain(r.data)); }) };
    }
    const d = await getDoc(tok, parts.join('/'));
    return Object.assign({ id: d.id }, toPlain(d.data));
  }
  throw new Error('Unbekanntes Werkzeug: ' + name);
}

// ---------- JSON-RPC ----------
function rpcResult(id, result) { return { jsonrpc: '2.0', id: id, result: result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id: id, error: { code: code, message: message } }; }

async function handleOne(msg, auth) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg && msg.id !== undefined ? msg.id : null, -32600, 'Ungültige Anfrage');
  const isNotification = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  try {
    switch (msg.method) {
      case 'initialize': {
        const v = PROTOCOLS.indexOf(p.protocolVersion) !== -1 ? p.protocolVersion : PROTOCOLS[0];
        return rpcResult(msg.id, { protocolVersion: v, capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'flexo-dashboard', title: 'flexo.kapital Dashboard', version: '1.0.0' },
          instructions: 'Nur-Lese-Zugriff auf Raphaels flexo.kapital-Dashboard (Firestore): Leads (Quellen: Erstgespräch-Fragebogen, Polizzen-Check, Kontaktformular), Fragebogen-Trichter, Lead-Qualität, EFS-Dashboard. ' +
            'Für einen schnellen Stand "uebersicht", für Auswertungen "trichter"/"lead_qualitaet", für Rohdaten "abfrage". Zeiten sind Wiener Zeit. ' +
            'Persönliche Daten von Leads nur so weit wiedergeben, wie es für Raphaels Frage nötig ist.' });
      }
      case 'ping': return isNotification ? null : rpcResult(msg.id, {});
      case 'tools/list': return rpcResult(msg.id, { tools: TOOLS });
      case 'tools/call': {
        const tool = TOOLS.find(function (t) { return t.name === p.name; });
        if (!tool) return rpcError(msg.id, -32602, 'Unbekanntes Werkzeug: ' + p.name);
        try {
          const tok = await idTokenFor(auth.rt);
          const data = await callTool(p.name, p.arguments, tok);
          return rpcResult(msg.id, { content: [{ type: 'text', text: JSON.stringify(data) }] });
        } catch (e) {
          return rpcResult(msg.id, { content: [{ type: 'text', text: 'Fehler: ' + (e && e.message || e) }], isError: true });
        }
      }
      default:
        if (msg.method.indexOf('notifications/') === 0) return null;
        return isNotification ? null : rpcError(msg.id, -32601, 'Methode nicht unterstützt: ' + msg.method);
    }
  } catch (e) {
    return rpcError(isNotification ? null : msg.id, -32603, String(e && e.message || e));
  }
}

export async function handleMcp(request, env) {
  const origin = new URL(request.url).origin;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const auth = await checkAccess(request, env);
  if (!auth) return unauthorized(origin);
  if (request.method !== 'POST') return new Response('Nur POST', { status: 405, headers: Object.assign({ 'Allow': 'POST' }, cors) });
  let body;
  try { body = await request.json(); } catch (e) {
    return new Response(JSON.stringify(rpcError(null, -32700, 'Kein gültiges JSON')), { status: 400, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  }
  const batch = Array.isArray(body);
  const results = (await Promise.all((batch ? body : [body]).map(function (m) { return handleOne(m, auth); }))).filter(Boolean);
  if (!results.length) return new Response(null, { status: 202, headers: cors });
  return new Response(JSON.stringify(batch ? results : results[0]), { status: 200, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, cors) });
}
