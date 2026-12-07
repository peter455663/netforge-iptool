'use strict';

/* NETFORGE — configurable community rate limits.
   The defaults used to be fixed constants. They now live in one
   platform_settings row (`security:limits`) so the administrator can tighten or
   relax them without a deploy, while an invalid or missing value always falls
   back to a safe default. Values are cached for a minute so the feed does not
   pay a database round trip on every request. */

const db = require('./db');

const KEY = 'security:limits';
const CACHE_MS = 60000;

const DEFAULTS = {
  post: { window_seconds: 3600, max: 5 },
  comment: { window_seconds: 3600, max: 12 },
  vote: { window_seconds: 3600, max: 60 },
  report: { window_seconds: 3600, max: 10 },
  search: { window_seconds: 60, max: 60 },
  view: { window_seconds: 60, max: 120 },
};

let cache = { at: 0, limits: null };

function sanitize(input, base) {
  const source = input && typeof input === 'object' ? input : {};
  const seed = base && typeof base === 'object' ? base : DEFAULTS;
  const out = {};
  for (const kind of Object.keys(DEFAULTS)) {
    out[kind] = Object.assign({}, seed[kind] || DEFAULTS[kind]);
  }
  for (const [kind, spec] of Object.entries(source)) {
    if (!DEFAULTS[kind] || !spec || typeof spec !== 'object') continue;
    const max = Math.round(Number(spec.max));
    const rawWindow = spec.window_seconds !== undefined ? spec.window_seconds : spec.windowSeconds;
    const windowSeconds = Math.round(Number(rawWindow));
    out[kind] = {
      window_seconds: Number.isFinite(windowSeconds)
        ? Math.max(10, Math.min(86400, windowSeconds))
        : DEFAULTS[kind].window_seconds,
      max: Number.isFinite(max)
        ? Math.max(1, Math.min(1000, max))
        : DEFAULTS[kind].max,
    };
  }
  return out;
}

async function read(force) {
  if (!force && cache.limits && Date.now() - cache.at < CACHE_MS) return cache.limits;
  try {
    const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
    const limits = sanitize(rows[0] && rows[0].value, DEFAULTS);
    cache = { at: Date.now(), limits };
    return limits;
  } catch (_) {
    return cache.limits || sanitize(null, DEFAULTS);
  }
}

async function persist(limits) {
  const value = limits;
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (updated && updated.length) return;
  try {
    await db.insert('platform_settings', { key: KEY, value }, { returning: false });
  } catch (err) {
    if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
    else throw err;
  }
}

async function save(input) {
  const limits = sanitize(input, await read(true));
  await persist(limits);
  cache = { at: Date.now(), limits };
  return limits;
}

async function limitFor(kind) {
  const limits = await read(false);
  // The hub has always called the post bucket "upload"; the console labels it
  // "posts". They are the same limit.
  const name = kind === 'upload' ? 'post' : kind;
  return limits[name] || DEFAULTS[name] || { window_seconds: 3600, max: 20 };
}

module.exports = { KEY, DEFAULTS, read, save, limitFor };
