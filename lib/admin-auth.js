'use strict';

/* NETFORGE — admin console authentication. No dependencies.
   The administrator account is created on the first visit (setup screen) and
   stored in platform_settings as a scrypt hash; the password never leaves the
   server and is never written to logs, the repo or the chat. Sessions are random
   tokens in an HttpOnly cookie, stored hashed in admin_sessions, with a
   double-submit CSRF token and a per-IP login lockout. */

const crypto = require('node:crypto');
const db = require('./db');

const CREDENTIALS_KEY = 'admin:credentials';
const SESSION_COOKIE = 'nf_admin';
const CSRF_COOKIE = 'nf_admin_csrf';
const SESSION_TTL_SECONDS = 7 * 24 * 3600;
const MAX_LOGIN_FAILURES = 8;
const LOGIN_WINDOW_MINUTES = 15;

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

function hashPassword(password, salt) {
  const normalized = String(password || '').normalize('NFKC');
  return crypto.scryptSync(normalized, Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

/* ------------------------------------------------------------------ cookies */

function parseCookies(req) {
  const out = {};
  const header = String((req && req.headers && req.headers.cookie) || '');
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const name = part.slice(0, i).trim();
    if (!name) continue;
    let value = part.slice(i + 1).trim();
    try { value = decodeURIComponent(value); } catch (_) { /* keep raw */ }
    out[name] = value;
  }
  return out;
}

function isSecure(req) {
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  return proto === 'https' || Boolean(req.socket && req.socket.encrypted);
}

function cookie(name, value, req, maxAge, httpOnly) {
  let out = name + '=' + value + '; Path=/; Max-Age=' + maxAge + '; SameSite=Strict';
  if (httpOnly) out += '; HttpOnly';
  if (isSecure(req)) out += '; Secure';
  return out;
}

function clearCookies(res, req) {
  res.setHeader('Set-Cookie', [
    cookie(SESSION_COOKIE, '', req, 0, true),
    cookie(CSRF_COOKIE, '', req, 0, false),
  ]);
}

/* -------------------------------------------------------------- credentials */

async function dbCredentials() {
  const { rows } = await db.select('platform_settings', {
    select: 'key,value',
    where: { key: CREDENTIALS_KEY },
    limit: 1,
  });
  const value = rows[0] && rows[0].value ? rows[0].value : null;
  if (!value || !value.username || !value.hash || !value.salt) return null;
  return value;
}

/** Break-glass administrator credentials from the Vercel environment.
    A forgotten password and an unusable recovery code used to lock the owner out
    with no way back in, because the only account lived in platform_settings.
    These are checked *next to* the stored account, so either password signs in:
    set ADMIN_USERNAME, ADMIN_PASSWORD_SALT, ADMIN_PASSWORD_HASH and optionally
    ADMIN_RECOVERY_CODE, redeploy, and the console is reachable again. */
function envCredential() {
  const username = validUsername(process.env.ADMIN_USERNAME);
  const salt = String(process.env.ADMIN_PASSWORD_SALT || '').trim().toLowerCase();
  const hash = String(process.env.ADMIN_PASSWORD_HASH || '').trim().toLowerCase();
  if (!username || !/^[0-9a-f]{16,64}$/.test(salt) || !/^[0-9a-f]{128}$/.test(hash)) return null;
  const cred = { username, salt, hash, source: 'env' };
  const code = normalizeRecovery(process.env.ADMIN_RECOVERY_CODE);
  if (code.length === 12) {
    cred.recoveryHash = sha256('recovery|' + code);
    cred.recoveryIssuedAt = 'env';
  }
  return cred;
}

async function credentials() {
  return envCredential() || (await dbCredentials());
}

/** Writes the credential row even when the account only existed in the env, so
    that removing the env variables later does not drop back to no account. */
async function saveCredential(value) {
  const updated = await db.update('platform_settings', { key: CREDENTIALS_KEY }, { value });
  if (updated && updated.length) return true;
  try {
    await db.insert('platform_settings', { key: CREDENTIALS_KEY, value });
  } catch (err) {
    if (err && err.status === 409) return true; // another request wrote it first
    throw err;
  }
  return true;
}

function validUsername(raw) {
  const name = String(raw || '').trim();
  if (name.length < 3 || name.length > 32) return null;
  return /^[A-Za-z0-9._-]+$/.test(name) ? name : null;
}

function validPassword(raw) {
  const password = String(raw || '');
  if (password.length < 10 || password.length > 200) return null;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return null;
  return password;
}

/** Creates the only administrator account. Returns null when one already exists. */
async function createCredentials(username, password) {
  const name = validUsername(username);
  if (!name) throw Object.assign(new Error('A felhasználónév 3-32 karakter lehet: betű, szám, pont, kötőjel, aláhúzás.'), { status: 400 });
  const pass = validPassword(password);
  if (!pass) throw Object.assign(new Error('A jelszó legalább 10 karakter, és tartalmaz betűt és számot.'), { status: 400 });

  if (await credentials()) return null;
  const salt = crypto.randomBytes(16).toString('hex');
  const value = {
    username: name,
    salt,
    hash: hashPassword(pass, salt),
    createdAt: new Date().toISOString(),
  };
  try {
    await db.insert('platform_settings', { key: CREDENTIALS_KEY, value });
  } catch (err) {
    // 409 means another request created the account first.
    if (err && err.status === 409) return null;
    throw err;
  }
  return value;
}

/** Tells the caller *why* a sign-in failed, so the console can stop reporting
    every failure as a wrong username. */
async function verifyLoginDetailed(username, password) {
  const candidates = [];
  const env = envCredential();
  if (env) candidates.push(env);
  let stored = null;
  try { stored = await dbCredentials(); } catch (_) { stored = null; }
  if (stored) candidates.push(stored);
  if (!candidates.length) return { ok: false, reason: 'no-account' };

  const name = String(username || '').trim().toLowerCase();
  let nameMatched = false;
  for (const cred of candidates) {
    if (!safeEqual(name, String(cred.username).toLowerCase())) continue;
    nameMatched = true;
    if (safeEqual(hashPassword(password || '', cred.salt), cred.hash)) return { ok: true, reason: 'ok' };
  }
  if (nameMatched) return { ok: false, reason: 'bad-password' };
  // Still spend the scrypt time so a wrong username is not faster than a wrong password.
  hashPassword(password || '', candidates[0].salt);
  return { ok: false, reason: 'unknown-user' };
}

async function verifyLogin(username, password) {
  return (await verifyLoginDetailed(username, password)).ok;
}

async function changePassword(password) {
  const cred = (await dbCredentials().catch(() => null)) || envCredential();
  if (!cred) return false;
  const pass = validPassword(password);
  if (!pass) throw Object.assign(new Error('A jelszó legalább 10 karakter, és tartalmaz betűt és számot.'), { status: 400 });
  const salt = crypto.randomBytes(16).toString('hex');
  const next = Object.assign({}, cred, { salt, hash: hashPassword(pass, salt), updatedAt: new Date().toISOString() });
  delete next.source;
  await saveCredential(next);
  return true;
}

/* ---------------------------------------------------------------- recovery */

function normalizeRecovery(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function formatRecovery(code) {
  return String(code).replace(/(.{4})(?=.)/g, '$1-');
}

/** Creates a fresh one-time recovery code. The plain code is returned once, never stored. */
async function issueRecovery() {
  const cred = (await dbCredentials().catch(() => null)) || envCredential();
  if (!cred) return null;
  const raw = crypto.randomBytes(9).toString('hex').toUpperCase().slice(0, 12);
  const next = Object.assign({}, cred, {
    recoveryHash: sha256('recovery|' + normalizeRecovery(raw)),
    recoveryIssuedAt: new Date().toISOString(),
  });
  delete next.source;
  await saveCredential(next);
  return formatRecovery(raw);
}

/** The code alone identifies the account: there is only one administrator, and
    its username is already public on the sign-in screen, so an extra username
    match only locked people out of their own console after a typo. */
async function verifyRecovery(code) {
  const normalized = normalizeRecovery(code);
  if (normalized.length !== 12) return false;
  const digest = sha256('recovery|' + normalized);
  const env = envCredential();
  if (env && env.recoveryHash && safeEqual(digest, env.recoveryHash)) return true;
  const cred = await dbCredentials().catch(() => null);
  if (!cred || !cred.recoveryHash) return false;
  return safeEqual(digest, String(cred.recoveryHash));
}

/** Turns a valid recovery code into a new password and rotates the code. */
async function recoverPassword(code, password) {
  if (!(await verifyRecovery(code))) return null;
  await changePassword(password);
  return issueRecovery();
}

/* ----------------------------------------------------------------- sessions */

async function startSession(req, res) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await db.insert('admin_sessions', {
    token_hash: sha256(token),
    csrf_hash: sha256(csrf),
    expires_at: expires.toISOString(),
    ip_hash: sha256('ip|' + clientIp(req)),
    agent_hash: sha256('ua|' + String((req.headers && req.headers['user-agent']) || '')),
  });
  res.setHeader('Set-Cookie', [
    cookie(SESSION_COOKIE, token, req, SESSION_TTL_SECONDS, true),
    cookie(CSRF_COOKIE, csrf, req, SESSION_TTL_SECONDS, false),
  ]);
  return { token, csrf };
}

async function currentSession(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token || token.length < 20 || token.length > 128) return null;
  const { rows } = await db.select('admin_sessions', {
    select: 'id,csrf_hash,expires_at',
    where: {
      token_hash: sha256(token),
      expires_at: { op: 'gt', value: new Date().toISOString() },
    },
    limit: 1,
  });
  const session = rows[0];
  if (!session) return null;
  db.update('admin_sessions', { id: session.id }, { last_seen_at: new Date().toISOString() }).catch(() => {});
  return { id: session.id, csrfHash: session.csrf_hash, csrfToken: cookies[CSRF_COOKIE] || '' };
}

function csrfValid(req, session) {
  if (!session || !session.csrfToken) return false;
  const header = String((req.headers && req.headers['x-csrf-token']) || '');
  if (!header) return false;
  if (header !== session.csrfToken) return false;
  return safeEqual(sha256(header), session.csrfHash);
}

async function listSessions(currentId) {
  const { rows } = await db.select('admin_sessions', {
    select: 'id,created_at,last_seen_at,expires_at,ip_hash,agent_hash',
    order: 'created_at.desc',
    limit: 50,
  });
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    ip: String(row.ip_hash || '').slice(0, 10),
    agent: String(row.agent_hash || '').slice(0, 10),
    current: row.id === currentId,
  }));
}

/** Signs out every other device. The current session is always kept. */
async function revokeOtherSessions(currentId) {
  if (!currentId) return 0;
  await db.remove('admin_sessions', { id: { op: 'neq', value: currentId } });
  return true;
}

/** Signs out every session, including the current one. Used after a password reset. */
async function revokeAllSessions() {
  await db.remove('admin_sessions', {});
  return true;
}

async function clearFailures(req) {
  await db.remove('admin_login_attempts', { ip_hash: sha256('ip|' + clientIp(req)) });
  return true;
}

async function endSession(req, res) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) {
    try { await db.remove('admin_sessions', { token_hash: sha256(token) }); } catch (_) { /* ignore */ }
  }
  clearCookies(res, req);
}

/* ------------------------------------------------------------ login limits */

function clientIp(req) {
  const h = (req && req.headers) || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

async function recentFailures(req) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MINUTES * 60000).toISOString();
  try {
    const { count } = await db.select('admin_login_attempts', {
      select: 'id',
      where: {
        ip_hash: sha256('ip|' + clientIp(req)),
        ok: false,
        created_at: { op: 'gte', value: since },
      },
      limit: 1,
    });
    return count || 0;
  } catch (_) {
    return 0;
  }
}

async function recordAttempt(req, ok, reason) {
  try {
    await db.insert('admin_login_attempts', {
      ip_hash: sha256('ip|' + clientIp(req)),
      ok: Boolean(ok),
      reason: reason ? String(reason).slice(0, 60) : null,
    }, { returning: false });
  } catch (_) { /* auditing must never break a login */ }
}

async function audit(action, targetType, targetId, detail) {
  try {
    await db.insert('admin_audit_logs', {
      action,
      target_type: targetType || null,
      target_id: targetId ? String(targetId) : null,
      detail: detail || {},
    }, { returning: false });
  } catch (_) { /* ignore */ }
}

/** Same-origin check for state-changing requests (defence in depth next to CSRF). */
function sameOrigin(req) {
  const origin = String((req.headers && req.headers.origin) || '');
  if (!origin) return true; // same-origin fetch without Origin is allowed; CSRF token still required.
  const host = String((req.headers && req.headers.host) || '');
  try {
    return new URL(origin).host === host;
  } catch (_) {
    return false;
  }
}

module.exports = {
  CREDENTIALS_KEY,
  MAX_LOGIN_FAILURES,
  LOGIN_WINDOW_MINUTES,
  sha256,
  randomToken,
  safeEqual,
  parseCookies,
  credentials,
  dbCredentials,
  envCredential,
  createCredentials,
  issueRecovery,
  verifyRecovery,
  recoverPassword,
  listSessions,
  revokeOtherSessions,
  revokeAllSessions,
  clearFailures,
  verifyLogin,
  verifyLoginDetailed,
  changePassword,
  startSession,
  currentSession,
  csrfValid,
  endSession,
  recentFailures,
  recordAttempt,
  audit,
  sameOrigin,
  clientIp,
  clearCookies,
};
