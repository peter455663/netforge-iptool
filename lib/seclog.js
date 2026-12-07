'use strict';

/* NETFORGE — security event log.
   One bounded, privacy-conscious ring of the security events the site itself
   produced (spam blocks, bot signals, rate limits, restrictions, threat hits,
   admin sign-ins). It is deliberately small so a serverless deployment does not
   need a new table:

     · only the last 500 events and 14 days are kept;
     · an address is stored as a short salted SHA-256, never in the clear;
     · the user agent is reduced to a coarse class (browser / crawler / ...);
     · passwords, cookies, tokens, request bodies and headers are never stored;
     · a repeated identical event is collapsed for 15 seconds.

   Every write is best-effort: a logging failure must never break a request. */

const crypto = require('node:crypto');
const db = require('./db');

const KEY = 'security:events';
const MAX_EVENTS = 500;
const RETENTION_MS = 14 * 86400000;
const CACHE_MS = 5000;
const DEDUPE_MS = 15000;

const CATEGORIES = ['community', 'bot', 'api', 'database', 'threat', 'auth', 'system'];
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
const ACTIONS = ['allowed', 'monitored', 'flagged', 'rate-limited', 'restricted', 'blocked'];
const CLIENTS = ['browser', 'crawler', 'automation', 'library', 'empty'];

let cache = { at: 0, events: [] };
let writeChain = Promise.resolve();
const recent = new Map();

function salt() {
  return process.env.HUB_RATE_SECRET || 'netforge-sec-salt-v1';
}

function hashIp(ip) {
  const value = String(ip || '').trim();
  if (!value || value === 'unknown' || value.length > 64) return '';
  return crypto.createHash('sha256').update('seclog|' + salt() + '|' + value).digest('hex').slice(0, 12);
}

function ipOf(req) {
  const h = (req && req.headers) || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || '';
}

function text(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function normalize(event, req) {
  const e = event || {};
  const source = req || e.req || null;
  return {
    id: crypto.randomBytes(6).toString('hex'),
    at: new Date().toISOString(),
    category: CATEGORIES.includes(e.category) ? e.category : 'system',
    type: (text(e.type, 48).replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'event'),
    severity: SEVERITIES.includes(e.severity) ? e.severity : 'info',
    action: ACTIONS.includes(e.action) ? e.action : 'monitored',
    ip: source ? hashIp(ipOf(source)) : text(e.ipHash, 12),
    client: CLIENTS.includes(e.client) ? e.client : '',
    path: text(e.path || (source && source.url), 90).split('?')[0],
    detail: text(e.detail, 200),
  };
}

function readStored() {
  return db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 })
    .then(({ rows }) => {
      const value = rows[0] && rows[0].value;
      return value && Array.isArray(value.events) ? value.events.filter((item) => item && item.id) : [];
    });
}

async function writeStored(events) {
  const value = { events };
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (updated && updated.length) return;
  try {
    await db.insert('platform_settings', { key: KEY, value }, { returning: false });
  } catch (err) {
    if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
    else throw err;
  }
}

function fresh(events) {
  const cutoff = Date.now() - RETENTION_MS;
  return events
    .filter((item) => item && item.id && Date.parse(item.at || 0) > cutoff)
    .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
    .slice(0, MAX_EVENTS);
}

async function append(entry) {
  if (!db.configured()) return;
  try {
    const stored = await readStored().catch(() => []);
    const events = fresh([entry].concat(stored.filter((item) => item.id !== entry.id)));
    await writeStored(events);
    cache = { at: Date.now(), events };
  } catch (_) { /* logging must never break a request */ }
}

/**
 * Records one event. Returns a promise that settles after the write attempt but
 * never rejects. Pass the request as the second argument so the address can be
 * hashed and the path captured; never pass headers, cookies or tokens in detail.
 */
function record(event, req) {
  const entry = normalize(event, req);
  const dedupe = [entry.category, entry.type, entry.action, entry.ip].join('|');
  const now = Date.now();
  const seen = recent.get(dedupe) || 0;
  if (seen && now - seen < DEDUPE_MS) return Promise.resolve(null);
  recent.set(dedupe, now);
  if (recent.size > 2000) {
    for (const [key, at] of recent) if (now - at > DEDUPE_MS) recent.delete(key);
  }

  // Show the event immediately in this instance, then persist it in order.
  const merged = fresh([entry].concat(cache.events));
  cache = { at: cache.at || Date.now(), events: merged };
  writeChain = writeChain.then(() => append(entry)).catch(() => {});
  return writeChain;
}

async function all(force) {
  if (!force && cache.at && Date.now() - cache.at < CACHE_MS) return cache.events;
  try {
    const stored = fresh(await readStored());
    const byId = new Map();
    for (const item of cache.events.concat(stored)) {
      if (item && item.id && !byId.has(item.id)) byId.set(item.id, item);
    }
    cache = { at: Date.now(), events: fresh(Array.from(byId.values())) };
  } catch (_) { /* keep the in-memory copy */ }
  return cache.events;
}

function clamp(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

async function list(opts) {
  const o = opts || {};
  const page = clamp(o.page, 1, 200, 1);
  const limit = clamp(o.limit, 5, 100, 25);
  const q = text(o.q, 60).toLowerCase();
  const category = CATEGORIES.includes(o.category) ? o.category : '';
  const severity = SEVERITIES.includes(o.severity) ? o.severity : '';
  const action = ACTIONS.includes(o.action) ? o.action : '';

  const events = await all(false);
  const filtered = events.filter((event) => {
    if (category && event.category !== category) return false;
    if (severity && event.severity !== severity) return false;
    if (action && event.action !== action) return false;
    if (q) {
      const haystack = [event.type, event.detail, event.path, event.category].join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  return {
    events: filtered.slice((page - 1) * limit, page * limit),
    total: filtered.length,
    page,
    limit,
  };
}

async function stats() {
  const events = await all(false);
  const byCategory = {};
  const bySeverity = {};
  for (const category of CATEGORIES) byCategory[category] = 0;
  for (const severity of SEVERITIES) bySeverity[severity] = 0;
  const types = new Map();
  let last24h = 0;
  const cutoff = Date.now() - 86400000;
  for (const event of events) {
    byCategory[event.category] = Number(byCategory[event.category] || 0) + 1;
    bySeverity[event.severity] = Number(bySeverity[event.severity] || 0) + 1;
    types.set(event.type, Number(types.get(event.type) || 0) + 1);
    if (Date.parse(event.at || 0) > cutoff) last24h += 1;
  }
  const topTypes = Array.from(types.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([type, count]) => ({ type, count }));

  return {
    total: events.length,
    last24h,
    byCategory,
    bySeverity,
    topTypes,
    lastAt: events[0] ? events[0].at : null,
    retentionDays: Math.round(RETENTION_MS / 86400000),
  };
}

/** Drops everything past the retention window (called by the daily cron). */
async function prune() {
  try {
    const stored = await readStored();
    const kept = fresh(stored);
    if (kept.length !== stored.length) await writeStored(kept);
    cache = { at: Date.now(), events: kept };
    return { kept: kept.length, removed: stored.length - kept.length };
  } catch (_) {
    return { kept: 0, removed: 0 };
  }
}

module.exports = {
  KEY,
  CATEGORIES,
  SEVERITIES,
  ACTIONS,
  record,
  list,
  stats,
  prune,
  hashIp,
};
