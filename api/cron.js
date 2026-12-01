'use strict';

/* NETFORGE — scheduled maintenance (Vercel Cron).
   Verifies CRON_SECRET, rolls analytics into the daily aggregate table and
   deletes data past its retention window. */

const db = require('../lib/db');

function authorised(req) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return false;
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer ') && header.slice(7) === secret) return true;
  const url = new URL(req.url || '/', 'http://netforge.local');
  return url.searchParams.get('secret') === secret;
}

module.exports = async function handler(req, res) {
  const out = { ok: false };
  if (!authorised(req)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Cron secret required.' }));
    return;
  }
  if (!db.configured()) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Database is not configured.' }));
    return;
  }
  try {
    const rollup = await db.rpc('rollup_analytics', { p_days: 7 });
    const purge = await db.rpc('purge_expired_data', { p_analytics_days: 400 });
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
