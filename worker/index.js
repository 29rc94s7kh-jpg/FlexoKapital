// Cloudflare Worker: liefert die Website als statische Dateien aus und
// beantwortet nur /api/* selbst (Push-Benachrichtigung bei neuem Lead, Cal.com, Kalender-Datei, Polizzen-Upload,
// Dashboard-Connector für Claude unter /api/mcp + Anmeldung unter /api/oauth/* und /.well-known/oauth-*)
// und verschickt per Cron To-do-Erinnerungen.
import { handleLeadNotify } from './lead-notify.js';
import { runReminders } from './reminders.js';
import { handleCal, handleIcs } from './cal.js';
import { handleMcp } from './mcp.js';
import { handlePolizze } from './polizze.js';
import { protectedResourceMetadata, authServerMetadata, handleRegister, handleAuthorize, handleApprove, handleToken } from './mcp-auth.js';

// Fehler im Connector lesbar zurückgeben statt Cloudflare-Fehlerseite 1101 (ohne geheime Werte)
async function safe(fn) {
  try { return await fn(); } catch (e) {
    return new Response(JSON.stringify({ error: 'server_error', error_description: String(e && e.message || e) }),
      { status: 500, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/lead-notify') return handleLeadNotify(request, env);
    if (url.pathname === '/api/cal') return handleCal(request, env);
    if (url.pathname === '/api/kalender') return handleIcs(request);
    // Polizzen-Upload (ab 9.12.2026): Hochladen nach dem Polizzen-Check, Ansehen im Dashboard
    if (url.pathname.startsWith('/api/polizze/')) return handlePolizze(request, env);
    // Dashboard-Connector für Claude (nur lesen), Anmeldung über Raphaels Google-Login
    if (url.pathname === '/api/mcp') return safe(() => handleMcp(request, env));
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return protectedResourceMetadata(url.origin);
    if (url.pathname === '/.well-known/oauth-authorization-server' || url.pathname === '/.well-known/openid-configuration') return authServerMetadata(url.origin);
    if (url.pathname === '/api/oauth/register') return safe(() => handleRegister(request, env));
    if (url.pathname === '/api/oauth/authorize') return safe(() => handleAuthorize(request, env));
    if (url.pathname === '/api/oauth/approve') return safe(() => handleApprove(request, env));
    if (url.pathname === '/api/oauth/token') return safe(() => handleToken(request, env));
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
  // alle 5 Minuten: fällige To-do-Erinnerungen verschicken
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(event.scheduledTime, env));
  }
};
