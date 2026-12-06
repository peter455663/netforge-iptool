/* NETFORGE — Routing Middleware.
   A network address the administrator blocked gets a plain white notice page
   instead of the site, with the end of the block ("permanent" when there is no
   expiry). The admin console is excluded so moderation can never lock itself
   out, and /api/* answers JSON so the front-end can show its own message.

   The blocklist is the same platform_settings row the admin console writes
   (blocked:ips). Only a salted SHA-256 of the address is stored, so the hash is
   rebuilt here with the same salt and key that lib/ipblock.js uses. */

export const config = {
  matcher: ['/((?!api/admin|admin|api/health|favicon.ico).*)'],
};

const SETTINGS_KEY = 'blocked:ips';
const CACHE_MS = 10000;

let cache = { at: 0, entries: [] };

function env(name) {
  return (typeof process !== 'undefined' && process.env && process.env[name]) || '';
}

function salt() {
  return env('HUB_RATE_SECRET') || 'netforge-block-salt-v1';
}

function requestIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || '';
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadEntries() {
  if (Date.now() - cache.at < CACHE_MS) return cache.entries;
  const base = env('SUPABASE_URL').replace(/\/+$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return cache.entries;
  const url = base + '/rest/v1/platform_settings?select=value&key=eq.' + encodeURIComponent(SETTINGS_KEY);
  const res = await fetch(url, {
    headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
  });
  if (!res.ok) return cache.entries;
  const rows = await res.json().catch(() => []);
  const value = rows && rows[0] ? rows[0].value : null;
  const entries = value && Array.isArray(value.entries) ? value.entries : [];
  cache = { at: Date.now(), entries };
  return entries;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stamp(iso) {
  return new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function noticePage(entry) {
  const until = entry.expiresAt ? stamp(entry.expiresAt) : '';
  const reason = entry.label ? String(entry.label).slice(0, 80) : '';
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Access closed</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#fff;color:#111;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  main{max-width:520px;width:100%}
  h1{margin:0 0 12px;font-size:22px;font-weight:600;letter-spacing:-0.01em}
  p{margin:0 0 10px}
  .muted{color:#666}
  .box{margin-top:20px;padding:14px 16px;border:1px solid #e5e5e5;border-radius:10px}
  .label{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#777;margin-bottom:4px}
  strong{font-weight:600}
  hr{border:0;border-top:1px solid #eee;margin:20px 0}
  .en{color:#666}
</style>
</head>
<body>
<main>
  <h1>Hozzáférés lezárva</h1>
  <p>Ezt a hálózati címet az oldal adminisztrátora kitiltotta, ezért a NETFORGE funkciói nem érhetők el.</p>

  <div class="box">
    <div class="label">Kitiltás vége</div>
    <p><strong>${until ? escapeHtml(until) : 'Végleges (permanens)'}</strong></p>
    ${reason ? `<p class="muted">Ok: ${escapeHtml(reason)}</p>` : ''}
  </div>

  <hr>
  <p class="en"><strong>Access closed.</strong> This network address has been blocked by the administrator.</p>
  <p class="en">${until ? 'Blocked until ' + escapeHtml(until) + '.' : 'Blocked permanently.'}${reason ? ' Reason: ' + escapeHtml(reason) + '.' : ''}</p>
</main>
</body>
</html>`;
}

export default async function middleware(request) {
  try {
    const ip = requestIp(request);
    if (!ip) return undefined;

    const entries = await loadEntries();
    if (!entries.length) return undefined;

    const hash = await sha256Hex('block|' + salt() + '|' + ip);
    const entry = entries.find((item) => item && item.hash === hash);
    if (!entry) return undefined;

    if (entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now()) return undefined;

    const headers = {
      'cache-control': 'no-store, max-age=0',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
    };

    if (new URL(request.url).pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({
        ok: false,
        blocked: true,
        permanent: !entry.expiresAt,
        blockedUntil: entry.expiresAt || null,
        error: entry.expiresAt
          ? 'Access from this network is closed until ' + stamp(entry.expiresAt) + '.'
          : 'Access from this network has been closed permanently by the administrator.',
      }), { status: 403, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers) });
    }

    return new Response(noticePage(entry), {
      status: 403,
      headers: Object.assign({ 'content-type': 'text/html; charset=utf-8' }, headers),
    });
  } catch (_) {
    // A blocklist outage must never take the site down.
    return undefined;
  }
}
