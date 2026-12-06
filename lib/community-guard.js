'use strict';

/* NETFORGE — Community access guard.
   Only the community section is closed to anonymising networks; every other
   tool on the site stays available to the same visitor.

   Detection is server-side and uses two maintained sources:
     · Tor Project bulk exit list  https://check.torproject.org/torbulkexitlist
     · ip-api.com free endpoint     http://ip-api.com/json/<ip>?fields=proxy
   ip-api's `proxy` flag covers public VPN, proxy and Tor exit addresses. The
   free tier allows 45 lookups per minute from one server and needs no key, so a
   verdict is cached per address for a day; when the provider errors or is rate
   limited the visitor is NOT treated as a VPN user.

   Privacy: an address is only ever stored as a salted SHA-256 (auth.pseudonym),
   together with the verdict, never the full address. */ 

const auth = require('./auth');
const db = require('./db');
const block = require('./ipblock');

const TOR_KEY = 'tor:exits';
const TOR_URL = 'https://check.torproject.org/torbulkexitlist';
const TOR_TTL_MS = 3 * 3600 * 1000;        // refresh the exit list at most every 3h
const TOR_MIN_RETRY_MS = 5 * 60 * 1000;
const TOR_MEM_MS = 10 * 60 * 1000;

const REP_TTL_MS = 24 * 3600 * 1000;       // one provider lookup per address per day
const REP_RETRY_MS = 10 * 60 * 1000;       // retry after a provider failure
const REP_MEM_MS = 10 * 60 * 1000;

const STATS_KEY = 'community_security';
const COUNT_WINDOW_MS = 10 * 60 * 1000;    // one counted attempt per address per 10 min
const FETCH_TIMEOUT_MS = 4500;

const LOOKUPS_PER_MINUTE = 30;              // stay inside the provider's free quota

const torMem = { at: 0, fetchedAt: null, set: null };
const lookupTimes = [];                     // provider calls in the last minute
const repMem = new Map();                   // pseudonym -> { at, verdict, checkedAt }
const countedMem = new Map();               // pseudonym -> timestamp

/* --------------------------------------------------------------- helpers */

function publicIp(value) {
  const ip = String(value || '').trim();
  if (!ip || ip === 'unknown' || ip.length > 64) return '';
  if (ip === '::1' || ip === '::' || ip === '0.0.0.0') return '';
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(ip)) return '';
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return '';
  if (/^::ffff:(127\.|10\.|192\.168\.)/i.test(ip)) return '';
  if (/^(f[cd]|fe80)/i.test(ip)) return '';
  return ip;
}

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NETFORGE-Community-Guard/1.0 (+https://netforge-iptool.vercel.app)' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function readSetting(key) {
  try {
    const { rows } = await db.select('platform_settings', { select: 'value', where: { key }, limit: 1 });
    return rows[0] && rows[0].value ? rows[0].value : null;
  } catch (_) {
    return null;
  }
}

async function writeSetting(key, value) {
  const updated = await db.update('platform_settings', { key }, { value });
  if (!updated.length) {
    try {
      await db.insert('platform_settings', { key, value });
    } catch (err) {
      if (!(err && err.status === 409)) throw err;
      await db.update('platform_settings', { key }, { value });
    }
  }
}

/* ------------------------------------------------------------ Tor exits */

async function torExits(force) {
  if (!force && torMem.set && Date.now() - torMem.at < TOR_MEM_MS) return torMem.set;

  // The stored copy survives cold starts and keeps the list off the network.
  const stored = await readSetting(TOR_KEY);
  if (stored && Array.isArray(stored.ips) && stored.ips.length
      && Date.now() - Date.parse(stored.fetchedAt || 0) < TOR_TTL_MS) {
    torMem.set = new Set(stored.ips);
    torMem.at = Date.now();
    torMem.fetchedAt = stored.fetchedAt;
    return torMem.set;
  }

  try {
    const text = await fetchText(TOR_URL);
    const ips = String(text).split(/\s+/).filter((line) => block.validIp(line));
    if (!ips.length) throw new Error('empty exit list');
    const fetchedAt = new Date().toISOString();
    await writeSetting(TOR_KEY, { ips, fetchedAt }).catch(() => {});
    torMem.set = new Set(ips);
    torMem.at = Date.now();
    torMem.fetchedAt = fetchedAt;
    return torMem.set;
  } catch (err) {
    // Keep serving the last known good list if there is one.
    if (torMem.set && Date.now() - torMem.at < TOR_MEM_MS + TOR_MIN_RETRY_MS) return torMem.set;
    return torMem.set;
  }
}

/* ------------------------------------------------------- provider lookup */

/** A burst of unknown addresses must not burn the provider quota. */
function takeLookupSlot() {
  const now = Date.now();
  while (lookupTimes.length && now - lookupTimes[0] > 60000) lookupTimes.shift();
  if (lookupTimes.length >= LOOKUPS_PER_MINUTE) return false;
  lookupTimes.push(now);
  return true;
}

async function reputation(ip) {
  const key = 'iprep:' + auth.pseudonym('iprep', ip, false);
  const hash = auth.pseudonym('iprep', ip, false);
  const memo = repMem.get(hash);
  if (memo && Date.now() - memo.at < (memo.ttl || (memo.verdict ? REP_MEM_MS : REP_RETRY_MS))) return memo;

  if (!takeLookupSlot()) {
    const skipped = { at: Date.now(), verdict: null, checkedAt: null, ttl: 60000 };
    repMem.set(hash, skipped);
    return skipped;
  }

  const stored = await readSetting(key);
  if (stored && stored.checkedAt
      && Date.now() - Date.parse(stored.checkedAt) < (typeof stored.proxy === 'boolean' ? REP_TTL_MS : REP_RETRY_MS)) {
    const entry = { at: Date.now(), verdict: stored.proxy === true ? { proxy: true, hosting: Boolean(stored.hosting) } : null, checkedAt: stored.checkedAt };
    repMem.set(hash, entry);
    return entry;
  }

  let entry;
  try {
    const text = await fetchText('http://ip-api.com/json/' + encodeURIComponent(ip) + '?fields=status,message,proxy,hosting');
    const data = JSON.parse(text || '{}');
    if (data.status !== 'success') throw new Error(data.message || 'provider error');
    entry = {
      at: Date.now(),
      verdict: { proxy: data.proxy === true, hosting: data.hosting === true },
      checkedAt: new Date().toISOString(),
    };
  } catch (_) {
    // A provider outage must never turn every visitor into a VPN user.
    entry = { at: Date.now(), verdict: null, checkedAt: null };
  }
  repMem.set(hash, entry);
  if (entry.checkedAt) {
    await writeSetting(key, {
      proxy: entry.verdict.proxy,
      hosting: entry.verdict.hosting,
      checkedAt: entry.checkedAt,
    }).catch(() => {});
  }
  return entry;
}

/* ---------------------------------------------------------- assessment */

/**
 * Classifies one address. Returns { restricted, kind } where kind is 'tor',
 * 'vpn' or 'proxy'; never throws.
 */
async function judge(ip) {
  const address = publicIp(ip);
  if (!address) return { restricted: false, kind: null, reason: 'no-address' };

  const exits = await torExits().catch(() => null);
  if (exits && exits.has(address)) return { restricted: true, kind: 'tor', reason: 'tor-exit' };

  const rep = await reputation(address);
  if (rep && rep.verdict && rep.verdict.proxy) {
    // A VPN server usually sits in a hosting network; other flagged addresses
    // are counted as proxies. Both close the community section.
    return { restricted: true, kind: rep.verdict.hosting ? 'vpn' : 'proxy', reason: 'provider-proxy' };
  }
  return { restricted: false, kind: null, reason: 'clean' };
}

async function check(req) {
  try {
    return await judge(block.ipOf(req));
  } catch (_) {
    return { restricted: false, kind: null, reason: 'guard-error' };
  }
}

/* ------------------------------------------------------------ statistics */

async function logAttempt(kind, ip) {
  const hash = auth.pseudonym('community-block', ip, false);
  const last = countedMem.get(hash) || 0;
  if (Date.now() - last < COUNT_WINDOW_MS) return;
  countedMem.set(hash, Date.now());
  if (countedMem.size > 5000) {
    for (const [key, at] of countedMem) if (Date.now() - at > COUNT_WINDOW_MS) countedMem.delete(key);
  }

  try {
    const stats = (await readSetting(STATS_KEY)) || {};
    const next = Object.assign({ tor: 0, vpn: 0, proxy: 0, blocked: 0 }, stats);
    if (kind === 'tor' || kind === 'vpn' || kind === 'proxy') next[kind] = Number(next[kind] || 0) + 1;
    next.blocked = Number(next.blocked || 0) + 1;
    next.lastAt = new Date().toISOString();
    next.lastKind = kind;
    await writeSetting(STATS_KEY, next);
  } catch (_) { /* statistics must never break the guard */ }
}

/** Admin view: stored counters plus a live check of both sources. */
async function stats(req) {
  const stored = (await readSetting(STATS_KEY)) || {};
  const exits = await torExits().catch(() => null);
  let ipapi = { ok: false, checkedAt: null };
  try {
    const rep = await reputation(block.ipOf(req));
    ipapi = { ok: Boolean(rep && rep.checkedAt), checkedAt: rep ? rep.checkedAt : null };
  } catch (_) { /* reported as unavailable */ }

  return {
    tor: Number(stored.tor || 0),
    vpn: Number(stored.vpn || 0),
    proxy: Number(stored.proxy || 0),
    blocked: Number(stored.blocked || 0),
    lastAt: stored.lastAt || null,
    lastKind: stored.lastKind || null,
    provider: {
      tor: { ok: Boolean(exits), count: exits ? exits.size : 0, fetchedAt: torMem.fetchedAt },
      ipapi: ipapi,
    },
  };
}

/* ---------------------------------------------------------------- page */

function pageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>403 — Access Restricted</title>
<style>
  html,body{height:100%}
  body{margin:0;background:#fff;color:#111;-webkit-font-smoothing:antialiased;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px 20px}
  .code{font-size:64px;line-height:1;font-weight:700;letter-spacing:-0.03em;color:#111}
  h1{margin:20px 0 0;font-size:20px;font-weight:600;letter-spacing:-0.01em;color:#111}
  p{margin:14px 0 0;max-width:32em;font-size:15px;color:#555}
  .brand{margin-top:36px;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.18em;text-transform:uppercase;color:#777}
  @media (max-width:420px){.code{font-size:52px}h1{font-size:18px}p{font-size:14px}}
</style>
</head>
<body>
<main>
  <div class="code">403</div>
  <h1>Access Restricted</h1>
  <p>"Sorry, this page ain't available for VPN and Tor traffic."</p>
  <div class="brand">NETFORGE COMMUNITY SECURITY</div>
</main>
</body>
</html>`;
}

/** Answers the request: a page for a browser, JSON for the app. */
async function deny(req, res, verdict) {
  await logAttempt(verdict && verdict.kind, block.ipOf(req));
  const accept = String((req.headers && req.headers.accept) || '');
  res.statusCode = 403;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (/text\/html/i.test(accept)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(pageHtml());
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({
    ok: false,
    restricted: true,
    kind: (verdict && verdict.kind) || null,
    error: 'The community section is not available for VPN and Tor traffic.',
  }));
}

module.exports = {
  check,
  judge,
  deny,
  stats,
  pageHtml,
  TOR_URL,
};
