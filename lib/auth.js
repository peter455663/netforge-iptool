'use strict';

/* NETFORGE — anonymous community helpers. No dependencies.
   There are no accounts, sessions or cookies anymore: the only stateful
   primitive is a salted pseudonym used as a rate-limit key. */

const crypto = require('node:crypto');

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
  const secret = process.env.HUB_RATE_SECRET || 'netforge-local-rate-salt';
  const day = daily ? new Date().toISOString().slice(0, 10) : '';
  return sha256([kind, day, secret, String(value || '')].join('|')).slice(0, 40);
}

function clientIp(req) {
  const h = (req && req.headers) || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || 'unknown';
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
  sha256,
  randomToken,
  safeEqual,
  pseudonym,
  clientIp,
  consumeLimit,
};
