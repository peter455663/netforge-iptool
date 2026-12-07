'use strict';

/* NETFORGE — emergency lockdown.
   Three independent switches, stored in one platform_settings row and read by
   the community API on every request (15-second cache):

     community  the whole community section answers 503
     posts      new posts are refused, reading and comments keep working
     comments   new comments are refused, reading and posting keep working

   Nothing else on the site is touched: the DNS/IP/TLS tools, reports and the
   admin console keep running, so an administrator can always undo this. */

const db = require('./db');

const KEY = 'security:lockdown';
const CACHE_MS = 15000;
const FLAGS = ['community', 'posts', 'comments'];

let cache = { at: 0, state: null };

function blank() {
  return { community: false, posts: false, comments: false, reason: '', updatedAt: null, updatedBy: null };
}

function clean(value) {
  const state = blank();
  if (value && typeof value === 'object') {
    for (const flag of FLAGS) state[flag] = value[flag] === true;
    state.reason = String(value.reason || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
    state.updatedAt = value.updatedAt || null;
    state.updatedBy = value.updatedBy ? String(value.updatedBy).slice(0, 40) : null;
  }
  return state;
}

async function readStored() {
  const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
  return rows[0] && rows[0].value ? rows[0].value : null;
}

async function writeStored(state) {
  const value = state;
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (updated && updated.length) return;
  try {
    await db.insert('platform_settings', { key: KEY, value }, { returning: false });
  } catch (err) {
    if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
    else throw err;
  }
}

async function get(force) {
  if (!force && cache.state && Date.now() - cache.at < CACHE_MS) return cache.state;
  try {
    const state = clean(await readStored());
    cache = { at: Date.now(), state };
    return state;
  } catch (_) {
    return cache.state || blank();
  }
}

async function set(patch, actor, reason) {
  const current = await get(true);
  const next = clean(current);
  const source = patch || {};
  for (const flag of FLAGS) {
    if (source[flag] !== undefined) next[flag] = source[flag] === true;
  }
  if (reason !== undefined) next.reason = String(reason || '').trim().slice(0, 200);
  next.updatedAt = new Date().toISOString();
  next.updatedBy = String(actor || 'admin').slice(0, 40);
  await writeStored(next);
  cache = { at: Date.now(), state: next };
  return next;
}

async function state() {
  const current = await get();
  return Object.assign({}, current, { active: FLAGS.some((flag) => current[flag]) });
}

module.exports = { KEY, FLAGS, get, set, state, blank };
