'use strict';

/* NETFORGE — automatic moderation.
   Heuristic pre-filter is a hard block. When OPENAI_API_KEY is configured,
   the OpenAI Moderation API is consulted; if it is unavailable or errors,
   we fail CLOSED (throw) so unmoderated content is never silently published. */

const OPENAI_MODERATION_URL = 'https://api.openai.com/v1/moderations';
const TIMEOUT_MS = 8000;

const BLOCKED_PATTERNS = [
  /\b(kill|murder|assassinate)\s+(everyone|all|people)\b/i,
  /\b(bomb|explosive)\s+(making|instructions|how\s+to)\b/i,
  /\b(how\s+to\s+(make|build)\s+(a\s+)?(bomb|explosive))\b/i,
  /\b(child\s+(porn|sexual))\b/i,
  /\b(csam)\b/i,
];

function heuristic(text) {
  const t = String(text || '');
  for (const re of BLOCKED_PATTERNS) {
    if (re.test(t)) return { flagged: true, reason: 'heuristic:blocked-keyword' };
  }
  return { flagged: false };
}

async function callOpenAI(text) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null; // no key → heuristic only
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(OPENAI_MODERATION_URL, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const e = new Error('Moderation service temporarily unavailable.');
    e.status = 503;
    e.code = 'MODERATION_UNAVAILABLE';
    throw e;
  }
  clearTimeout(timer);
  if (!res.ok) {
    const e = new Error('Moderation service temporarily unavailable.');
    e.status = 503;
    e.code = 'MODERATION_UNAVAILABLE';
    throw e;
  }
  let j;
  try { j = await res.json(); } catch (_) {
    const e = new Error('Moderation service temporarily unavailable.');
    e.status = 503;
    e.code = 'MODERATION_UNAVAILABLE';
    throw e;
  }
  const r = (j && j.results && j.results[0]) || {};
  if (r.flagged) {
    const cats = Object.keys(r.categories || {}).filter((k) => r.categories[k]);
    return { flagged: true, reason: 'openai:' + (cats.join(',') || 'flagged') };
  }
  return { flagged: false };
}

async function moderate(text) {
  const h = heuristic(text);
  if (h.flagged) return h;
  const ai = await callOpenAI(text);
  if (ai && ai.flagged) return ai;
  return { flagged: false };
}

async function moderateFields(fields) {
  const parts = Object.values(fields || {}).map((v) => String(v || ''));
  const text = parts.join('\n');
  return moderate(text);
}

module.exports = { moderate, moderateFields, heuristic };