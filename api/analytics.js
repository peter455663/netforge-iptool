'use strict';

/* NETFORGE — consent-based visit counting.
   Nothing is stored unless the visitor accepted the cookie notice, in which case
   the browser receives a random first-party id (HttpOnly) and the server keeps
   only its SHA-256 next to the page path, a coarse device class and the CDN
   country code. No IP, no user agent, no referrer, no query string. */

const { guard, readJsonBody, clientIp } = require('../lib/http');
const db = require('../lib/db');
const auth = require('../lib/auth');

const CONSENT_COOKIE = 'nf_consent';
const VISITOR_COOKIE = 'nf_visitor';
const MAX_BODY = 4 * 1024;

function deviceOf(ua) {
  const s = String(ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(s)) return 'tablet';
  if (/mobi|android|iphone|ipod/.test(s)) return 'mobile';
  if (!s) return 'unknown';
  return 'desktop';
}

function readCookie(req, name) {
  const header = String((req.headers && req.headers.cookie) || '');
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { return ''; }
  }
  return '';
}

function cookieLine(req, name, value, maxAge) {
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  const secure = proto === 'https' || Boolean(req.socket && req.socket.encrypted);
  return name + '=' + value + '; Path=/; Max-Age=' + maxAge + '; SameSite=Lax; HttpOnly' + (secure ? '; Secure' : '');
}

function visitorHash(visitorId) {
  const salt = process.env.HUB_RATE_SECRET || 'netforge-visit-salt';
  const day = new Date().toISOString().slice(0, 10);
  return auth.sha256(['visit', day, salt, visitorId].join('|')).slice(0, 40);
}

function cleanPath(raw) {
  const value = String(raw || '/').split('?')[0].split('#')[0].trim() || '/';
  if (value.length > 200) return value.slice(0, 200);
  return value;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  if (req.method !== 'POST') {
    if (!guard(req, res, ['POST'])) return;
  }

  // Silent endpoint: always 204, so a failed write is never visible to the page.
  const done = () => { res.statusCode = 204; res.end(); };

  if (!db.configured()) return done();
  if (readCookie(req, CONSENT_COOKIE) !== 'granted') return done();

  let body;
  try { body = await readJsonBody(req, MAX_BODY); } catch (_) { return done(); }
  if (!body || typeof body !== 'object') return done();

  let visitorId = readCookie(req, VISITOR_COOKIE);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(visitorId)) {
    visitorId = auth.randomToken(24);
    res.setHeader('Set-Cookie', cookieLine(req, VISITOR_COOKIE, visitorId, 31536000));
  }

  const event = String(body.event || 'page_view').slice(0, 32);
  if (event !== 'page_view') return done();

  const allowed = await auth.consumeLimit(
    db,
    'site-visit',
    auth.pseudonym('site-visit', clientIp(req) + '|' + String(req.headers['user-agent'] || ''), true),
    600,
    200,
  );
  if (!allowed) return done();

  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase().slice(0, 2);
  try {
    await db.insert('site_visits', {
      visitor_hash: visitorHash(visitorId),
      path: cleanPath(body.path),
      event,
      device: deviceOf(req.headers['user-agent']),
      country: /^[A-Z]{2}$/.test(country) ? country : '',
    }, { returning: false });
  } catch (_) {
    // The migration may not have been run yet; the page must never notice.
  }
  return done();
};
