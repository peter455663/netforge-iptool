'use strict';

/* NETFORGE — behaviour analysis and risk scoring.
   A single suspicious signal never blocks anybody: the score combines what the
   request itself looks like (bot headers, content analysis, threat feeds) with
   how the connection behaves (request frequency, repeated failures, earlier
   strikes) and only an accumulated score changes the response:

     < 25  allow        normal traffic, nothing recorded
     25-49 monitor      counted in the Security Center
     50-69 limit        a stricter rate limit applies to writes
     70-84 restrict     15-minute write restriction (429 + Retry-After)
     85+   block        60-minute write restriction

   The state lives in platform_settings under `risk:<salted-hash>` with an
   expiry; the address itself is never stored. Scores decay, so a visitor who
   stops is back to normal within half an hour without any admin action. */

const db = require('./db');
const auth = require('./auth');
const block = require('./ipblock');

const PREFIX = 'risk:';
const MEM_MS = 5 * 60 * 1000;
const FREQ_WINDOW_MS = 60000;
const RESTRICT_MINUTES = 15;
const BLOCK_MINUTES = 60;
const DECAY_MS = 30 * 60 * 1000;
const MAX_WINDOWS = 8000;

const windows = new Map();
const states = new Map();

function keyOf(req) {
  return PREFIX + auth.pseudonym('risk', block.ipOf(req) || 'unknown', false);
}

function pruneWindows(now) {
  if (windows.size <= MAX_WINDOWS) return;
  for (const [key, list] of windows) {
    const last = list.length ? list[list.length - 1] : 0;
    if (now - last > FREQ_WINDOW_MS) windows.delete(key);
    if (windows.size <= MAX_WINDOWS / 2) break;
  }
}

/** Records one request in the per-connection window and returns its frequency. */
function touch(req) {
  const key = keyOf(req);
  const now = Date.now();
  let list = windows.get(key) || [];
  list.push(now);
  if (list.length > 600) list = list.slice(-300);
  windows.set(key, list);
  pruneWindows(now);
  return list.filter((at) => now - at < FREQ_WINDOW_MS).length;
}

function frequency(req) {
  const list = windows.get(keyOf(req)) || [];
  const now = Date.now();
  return list.filter((at) => now - at < FREQ_WINDOW_MS).length;
}

async function read(key) {
  const memo = states.get(key);
  if (memo && Date.now() - memo.at < MEM_MS) return memo.state;
  try {
    const { rows } = await db.select('platform_settings', { select: 'value', where: { key }, limit: 1 });
    const value = rows[0] && rows[0].value && typeof rows[0].value === 'object' ? rows[0].value : null;
    states.set(key, { at: Date.now(), state: value });
    return value;
  } catch (_) {
    return memo ? memo.state : null;
  }
}

async function write(key, state) {
  states.set(key, { at: Date.now(), state });
  try {
    const updated = await db.update('platform_settings', { key }, { value: state });
    if (updated && updated.length) return;
    try {
      await db.insert('platform_settings', { key, value: state }, { returning: false });
    } catch (err) {
      if (err && err.status === 409) await db.update('platform_settings', { key }, { value: state });
      else throw err;
    }
  } catch (_) { /* the guard keeps working in memory */ }
}

function levelFor(score) {
  if (score >= 85) return 'block';
  if (score >= 70) return 'restrict';
  if (score >= 50) return 'limit';
  if (score >= 25) return 'monitor';
  return 'allow';
}

/**
 * Combines the signals of one request into a stored risk state.
 * parts: { botScore, spamScore, threatListed }
 */
async function evaluate(req, parts) {
  const p = parts || {};
  const key = keyOf(req);
  const prior = await read(key).catch(() => null);
  const now = Date.now();
  const reasons = [];
  let score = 0;

  function add(id, points) {
    if (!id) return;
    reasons.push(id);
    score += points;
  }

  if (p.threatListed) add('threat-listing', 95);
  if (p.botScore) {
    const points = Math.round(Number(p.botScore) * 0.35);
    if (points > 0) add('bot-signals', points);
  }
  if (p.spamScore) {
    const points = Math.round(Number(p.spamScore) * 0.6);
    if (points > 0) add('content-signals', points);
  }

  const rpm = frequency(req);
  if (rpm > 240) add('request-flood', 60);
  else if (rpm > 120) add('high-frequency', 30);
  else if (rpm > 60) add('elevated-frequency', 10);

  if (prior && prior.failures) add('repeated-failures', Math.min(25, Number(prior.failures) * 5));
  if (prior && prior.score && now - Date.parse(prior.at || 0) < DECAY_MS) {
    score = Math.max(score, Math.round(Number(prior.score) * 0.5));
    for (const reason of prior.reasons || []) if (!reasons.includes(reason)) reasons.push(reason);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let level = levelFor(score);
  let until = null;
  if (level === 'restrict') until = new Date(now + RESTRICT_MINUTES * 60000).toISOString();
  if (level === 'block') until = new Date(now + BLOCK_MINUTES * 60000).toISOString();

  // An ongoing restriction keeps its original end and level; evaluating a
  // request must neither extend nor shorten an active punishment.
  if (prior && prior.until && Date.parse(prior.until) > now
      && (prior.level === 'restrict' || prior.level === 'block')) {
    until = prior.until;
    level = prior.level;
  }

  const state = {
    score,
    level,
    reasons: Array.from(new Set(reasons)).slice(-10),
    at: new Date(now).toISOString(),
    until,
    failures: 0,
  };

  if (level !== 'allow' || until || (prior && prior.failures)) await write(key, state);
  return state;
}

/** The current state without changing it. */
async function current(req) {
  return read(keyOf(req)).catch(() => null);
}

/** True while an active restriction is in place. */
async function gate(req) {
  const state = await current(req);
  if (!state) return { blocked: false, level: 'allow' };
  const now = Date.now();
  const until = state.until ? Date.parse(state.until) : 0;
  if (until > now && (state.level === 'restrict' || state.level === 'block')) {
    return {
      blocked: true,
      level: state.level,
      until: state.until,
      retryAfter: Math.max(1, Math.ceil((until - now) / 1000)),
      reasons: state.reasons || [],
    };
  }
  if (state.level === 'limit' && now - Date.parse(state.at || 0) < 10 * 60000) {
    return { blocked: false, limited: true, level: 'limit', reasons: state.reasons || [] };
  }
  return { blocked: false, level: levelFor(Number(state.score) || 0) };
}

/** Adds one strike (a refused write, a rate limit, an abusive request). */
async function strike(req, reason, weight) {
  const key = keyOf(req);
  const prior = (await read(key).catch(() => null)) || { score: 0, failures: 0, reasons: [] };
  const score = Math.max(0, Math.min(100, Number(prior.score || 0) + (Number(weight) || 10)));
  const level = levelFor(score);
  const next = {
    score,
    level,
    reasons: Array.from(new Set((prior.reasons || []).concat(String(reason || 'abuse')))).slice(-10),
    at: new Date().toISOString(),
    until: prior.until && Date.parse(prior.until) > Date.now() ? prior.until : null,
    failures: Number(prior.failures || 0) + 1,
  };
  if (!next.until && level === 'restrict') next.until = new Date(Date.now() + RESTRICT_MINUTES * 60000).toISOString();
  if (!next.until && level === 'block') next.until = new Date(Date.now() + BLOCK_MINUTES * 60000).toISOString();
  await write(key, next);
  return next;
}

async function summary() {
  let rows = [];
  try {
    const result = await db.select('platform_settings', {
      select: 'key,value',
      where: { key: { op: 'like', value: PREFIX + '%' } },
      limit: 200,
    });
    rows = result.rows;
  } catch (_) { rows = []; }

  const now = Date.now();
  const entries = [];
  for (const row of rows) {
    const state = row.value;
    if (!state || typeof state !== 'object') continue;
    const until = state.until ? Date.parse(state.until) : 0;
    const active = until > now;
    if (!active && now - Date.parse(state.at || 0) > 6 * 3600000) continue;
    entries.push({
      id: String(row.key || '').slice(PREFIX.length).slice(0, 12),
      level: state.level || 'allow',
      score: Number(state.score || 0),
      reasons: state.reasons || [],
      until: until > now ? state.until : null,
      at: state.at || null,
      active,
    });
  }
  entries.sort((a, b) => (Number(b.active) - Number(a.active)) || b.score - a.score);
  return {
    active: entries.filter((entry) => entry.active).length,
    monitored: entries.filter((entry) => !entry.active).length,
    entries: entries.slice(0, 25),
  };
}

/** Clears every stored risk state (the console's "lift restrictions"). */
async function clearAll() {
  let rows = [];
  try {
    const result = await db.select('platform_settings', {
      select: 'key',
      where: { key: { op: 'like', value: PREFIX + '%' } },
      limit: 500,
    });
    rows = result.rows;
  } catch (_) { rows = []; }
  let cleared = 0;
  for (const row of rows) {
    try {
      await db.remove('platform_settings', { key: row.key });
      cleared += 1;
    } catch (_) { /* keep going */ }
  }
  states.clear();
  return { cleared };
}

module.exports = {
  touch,
  frequency,
  evaluate,
  gate,
  strike,
  current,
  summary,
  clearAll,
  levelFor,
  levelForScore: levelFor,
  RESTRICT_MINUTES,
  BLOCK_MINUTES,
};
