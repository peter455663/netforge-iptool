'use strict';

/* NETFORGE — admin authentication primitives. No dependencies.
   Passwords and the TOTP secret live in Vercel environment variables; the
   database only stores hashed session tokens and audit records. */

const crypto = require('node:crypto');

const SESSION_COOKIE = 'nf_admin';
const CSRF_COOKIE = 'nf_csrf';
const SESSION_MINUTES = 30;
const MAX_FAILED_LOGINS = 8;
const LOGIN_WINDOW_SECONDS = 900;

/* --------------------------------------------------------------- hashing */

function hashPassword(password, options) {
  const o = options || {};
  const N = o.N || 16384;
  const r = o.r || 8;
  const p = o.p || 1;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', N, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch (_) {
    return false;
  }
  let actual;
  try {
    actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p, maxmem: 128 * 1024 * 1024 });
  } catch (_) {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function randomToken(bytes) {
  return crypto.randomBytes(bytes || 32).toString('base64url');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Pseudonymous key for rate limiting: never a stored address, only a salted hash. */
function pseudonym(kind, value, daily) {
  const secret = process.env.ADMIN_SESSION_SECRET || 'netforge-dev-session-secret';
  const day = daily ? new Date().toISOString().slice(0, 10) : '';
  return sha256([kind, day, secret, String(value || '')].join('|')).slice(0, 40);
}

/* ------------------------------------------------------------------- TOTP */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input) {
  const clean = String(input || '').toUpperCase().replace(/[\s=_-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32 character in TOTP secret');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totp(secret, atMs, digits, stepSeconds) {
  const step = stepSeconds || 30;
  const len = digits || 6;
  const key = base32Decode(secret);
  const counter = Math.floor((atMs === undefined ? Date.now() : atMs) / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 4294967296), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24 |
    hmac[offset + 1] << 16 |
    hmac[offset + 2] << 8 |
    hmac[offset + 3]) % Math.pow(10, len);
  return String(code).padStart(len, '0');
}

/** Accepts the previous, current and next step so clock skew does not lock out. */
function verifyTotp(secret, token, window) {
  const candidate = String(token || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(candidate)) return false;
  const w = window === undefined ? 1 : window;
  const now = Date.now();
  for (let i = -w; i <= w; i += 1) {
    let expected;
    try {
      expected = totp(secret, now + i * 30000);
    } catch (_) {
      return false;
    }
    if (safeEqual(expected, candidate)) return true;
  }
  return false;
}

/* ---------------------------------------------------------------- cookies */

function parseCookies(req) {
  const header = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    out[name] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function serializeCookie(name, value, opts) {
  const o = opts || {};
  const bits = [name + '=' + encodeURIComponent(value)];
  bits.push('Path=' + (o.path || '/'));
  if (o.maxAge !== undefined) bits.push('Max-Age=' + Math.floor(o.maxAge));
  bits.push('SameSite=' + (o.sameSite || 'Strict'));
  if (o.httpOnly !== false) bits.push('HttpOnly');
  if (o.secure !== false) bits.push('Secure');
  return bits.join('; ');
}

function isSecureRequest(req) {
  const proto = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  if (proto) return proto === 'https';
  return Boolean(req && req.socket && req.socket.encrypted);
}

function appendCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev.slice() : [prev]) : [];
  list.push(cookie);
  res.setHeader('Set-Cookie', list);
}

/* --------------------------------------------------------------- sessions */

function sessionTtlSeconds() {
  return SESSION_MINUTES * 60;
}

async function createSession(db, req) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const ttl = sessionTtlSeconds();
  const ip = (req && req.headers && (req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || 'unknown';
  const agent = (req && req.headers && req.headers['user-agent']) || '';
  const rows = await db.insert('admin_sessions', {
    token_hash: sha256(token),
    csrf_hash: sha256(csrf),
    expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
    ip_hash: null,
    agent_hash: null,
  });
  return { token, csrf, session: rows[0], ttl };
}

async function readSession(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const { rows } = await db.select('admin_sessions', {
    where: { token_hash: sha256(token) },
    limit: 1,
  });
  const session = rows[0];
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    await db.remove('admin_sessions', { id: session.id });
    return null;
  }
  return { session, token, csrf: cookies[CSRF_COOKIE] || '' };
}

/** Sliding expiry: refresh the deadline when less than 20 minutes remain. */
async function touchSession(db, session) {
  const left = new Date(session.expires_at).getTime() - Date.now();
  if (left > 20 * 60 * 1000) return session;
  const ttl = sessionTtlSeconds();
  const rows = await db.update('admin_sessions', { id: session.id }, {
    expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
    last_seen_at: new Date().toISOString(),
  });
  return rows[0] || session;
}

async function destroySession(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) await db.remove('admin_sessions', { token_hash: sha256(token) });
}

/* ------------------------------------------------------------- guards */

/**
 * Validates the admin session and, for state-changing requests, the CSRF pair.
 * Returns { ok, session, csrf } and never throws for auth failures.
 */
async function requireAdmin(db, req, options) {
  const o = options || {};
  // IP allowlist enforcement (env or platform setting).
  // Unconfigured => allow all (with a one-time warning). Configured-but-empty => deny all (fail closed).
  try {
    const allowed = await adminAllowedIps(db);
    if (allowed.configured) {
      if (!allowed.ips.length) {
        console.warn('[auth] Admin IP allowlist is configured but empty; denying all admin access.');
        return { ok: false, status: 403, error: 'Admin IP allowlist is configured but empty. Fix ADMIN_ALLOWED_IPS.' };
      }
      const ip = clientIp(req);
      if (!ipAllowed(ip, allowed.ips)) {
        return { ok: false, status: 403, error: 'Access from this IP address is not allowed.' };
      }
    } else {
      if (!global.__nf_ip_allowlist_warned) {
        global.__nf_ip_allowlist_warned = true;
        console.warn('[auth] Admin IP allowlist is NOT configured; admin access is not IP-restricted.');
      }
    }
  } catch (_) {}
  const found = await readSession(db, req);
  if (!found) return { ok: false, status: 401, error: 'Admin session required.' };
  const next = await touchSession(db, found.session);
  if (o.mutating) {
    const header = String((req.headers && (req.headers['x-nf-csrf'] || req.headers['X-NF-CSRF'])) || '');
    const cookie = found.csrf;
    if (!header || !cookie || !safeEqual(header, cookie)) {
      return { ok: false, status: 403, error: 'CSRF token mismatch. Reload the panel and try again.' };
    }
    if (!safeEqual(sha256(header), next.csrf_hash)) {
      return { ok: false, status: 403, error: 'CSRF token is not valid for this session.' };
    }
  }
  return { ok: true, session: next, csrf: found.csrf };
}

function clientIp(req) {
  const h = (req && req.headers) || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

/* ----------------------------------------------------------- IP allowlist */

/** Parse a comma/space/newline separated list of IPs, prefixes or CIDRs. */
function parseIpList(str) {
  return String(str || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}

function ipToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = (n << 8) | v;
  }
  return n >>> 0;
}

/** Does `ip` match a single allowlist entry (exact IP, prefix, or CIDR)? */
function ipMatches(ip, entry) {
  const e = String(entry || '').trim();
  if (!e) return false;
  // Prefix form: "192.168.1." or "10.0.0"
  if (e.endsWith('.')) return String(ip).startsWith(e);
  if (e.includes('/')) {
    const [net, bitsStr] = e.split('/');
    const bits = Number(bitsStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const ipN = ipToInt(ip);
    const netN = ipToInt(net);
    if (ipN === null || netN === null) return false;
    if (bits === 0) return true;
    const mask = (0xFFFFFFFF << (32 - bits)) >>> 0;
    return (ipN & mask) === (netN & mask);
  }
  // Plain prefix without trailing dot, e.g. "192.168" -> treat as prefix.
  if (ipToInt(e) === null && e.indexOf('.') !== -1 && !/\.\d+$/.test(e)) {
    return String(ip).startsWith(e);
  }
  return String(ip) === e;
}

/** Returns true if `ip` is allowed. Empty allowlist => allow all (backward compat). */
function ipAllowed(ip, list) {
  const entries = Array.isArray(list) ? list : parseIpList(list);
  if (!entries.length) return true;
  return entries.some((e) => ipMatches(ip, e));
}

/** Resolve the effective admin IP allowlist (env first, then platform setting).
 *  Returns { ips, configured }. configured=false means no restriction is in place
 *  (backward-compatible default). configured=true with empty ips means a restriction
 *  was attempted but resolved to nothing -> fail closed. */
async function adminAllowedIps(db) {
  const envRaw = process.env.ADMIN_ALLOWED_IPS;
  if (envRaw !== undefined && String(envRaw).trim() !== '') {
    return { ips: parseIpList(envRaw), configured: true };
  }
  if (envRaw !== undefined) {
    // Explicitly set but empty -> configured but empty (fail closed).
    return { ips: [], configured: true };
  }
  try {
    const { rows } = await db.select('platform_settings', { where: { key: 'admin_allowed_ips' }, limit: 1 });
    if (rows && rows[0]) {
      // Row present => configured (even if value empty).
      return { ips: parseIpList((rows[0].value || '')), configured: true };
    }
  } catch (_) {}
  return { ips: [], configured: false };
}

async function consumeLimit(db, bucket, key, windowSeconds, max) {
  try {
    const ok = await db.rpc('consume_rate_limit', {
      p_bucket: bucket,
      p_key: key,
      p_window_seconds: windowSeconds,
      p_max: max,
    });
    return ok === true;
  } catch (err) {
    // A database hiccup must not silently allow an unlimited stream of writes.
    return false;
  }
}

module.exports = {
  SESSION_COOKIE,
  CSRF_COOKIE,
  SESSION_MINUTES,
  MAX_FAILED_LOGINS,
  LOGIN_WINDOW_SECONDS,
  hashPassword,
  verifyPassword,
  sha256,
  randomToken,
  safeEqual,
  pseudonym,
  base32Decode,
  totp,
  verifyTotp,
  parseCookies,
  serializeCookie,
  isSecureRequest,
  appendCookie,
  createSession,
  readSession,
  touchSession,
  destroySession,
  requireAdmin,
  clientIp,
  consumeLimit,
  parseIpList,
  ipMatches,
  ipAllowed,
  adminAllowedIps,
};
