'use strict';

/* NETFORGE — scheduled maintenance (Vercel Cron).
   Verifies CRON_SECRET via the Authorization header only (Bearer token),
   rolls analytics into the daily aggregate table and deletes data past its
   retention window. The secret is never accepted from the URL or body. */

const crypto = require('node:crypto');
const db = require('../lib/db');
const threatIntel = require('../lib/threat-intel');
const seclog = require('../lib/seclog');

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function authorised(req) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return false;
  const header = String((req.headers && req.headers.authorization) || '');
  if (!header.startsWith('Bearer ')) return false;
  const token = header.slice(7).trim();
  if (!token) return false;
  return safeEqual(token, secret);
}

module.exports = async function handler(req, res) {
  if (!authorised(req)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ok: false, error: 'Cron secret required.' }));
    return;
  }
  if (!db.configured()) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ok: false, error: 'Database is not configured.' }));
    return;
  }
  const out = { ok: false };
  try {
    const rollup = await db.rpc('rollup_analytics', { p_days: 7 });
    const purge = await db.rpc('purge_expired_data', { p_analytics_days: 400 });
    // Refresh the free threat feeds and drop security events past retention.
    // Both are best-effort: a feed outage keeps the last known list.
    out.threats = await threatIntel.refresh(false).catch(() => null);
    out.securityLog = await seclog.prune().catch(() => null);
    out.ok = true;
    out.rollup = rollup;
    out.purged = purge;
  } catch (err) {
    out.error = err && err.message ? err.message : 'maintenance failed';
  }
  res.statusCode = out.ok ? 200 : 500;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out));
};