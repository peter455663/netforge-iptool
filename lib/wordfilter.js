'use strict';

/* NETFORGE — banned-word filter.
   The administrator keeps a short list in platform_settings (moderation:words).
   A hit never blocks a submission on its own: it moves the post or comment into
   the review queue with a note, so nothing is auto-deleted by a false positive.
   The list is cached for a minute. */

const db = require('./db');

const KEY = 'moderation:words';
const CACHE_MS = 60000;
/* A community filter needs room for a few hundred words; the old cap of 200
   silently truncated a longer list on save. */
const MAX_WORDS = 1000;

let cache = { at: 0, words: [] };
const boundaryCache = new Map();

async function words(force) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache.words;
  let list = [];
  try {
    const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
    const value = rows[0] && rows[0].value;
    if (value && Array.isArray(value.words)) {
      list = value.words.map((word) => String(word || '').toLowerCase().trim()).filter(Boolean).slice(0, MAX_WORDS);
    }
  } catch (_) { list = cache.words || []; }
  cache = { at: Date.now(), words: list };
  return cache.words;
}

/* Hungarian is typed with and without accents, so both sides are folded:
   "ciganyozni" has to hit "cigányoz". Stored words keep their spelling for the
   admin list; folding only happens for comparison. */
function fold(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

async function hits(text) {
  const list = await words();
  if (!list.length) return [];
  const haystack = fold(text);
  if (!haystack) return [];
  const found = [];
  for (const word of list) {
    if (word.length < 3) continue;
    const needle = fold(word);
    // A hit must start at a word boundary: "puta" must not fire inside
    // "reputation", and "rape" (deliberately not listed) would not fire in
    // "scrape". Hungarian suffixes still match, because they follow the stem.
    if (boundaryCache.get(needle) === undefined) {
      boundaryCache.set(needle, new RegExp('(^|[^a-z0-9])' + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    if (boundaryCache.get(needle).test(haystack) && !found.includes(word)) found.push(word);
  }
  return found;
}

async function save(list) {
  const cleaned = Array.from(new Set((Array.isArray(list) ? list : String(list || '').split(/[\n,]+/))
    .map((word) => String(word || '').toLowerCase().trim())
    .filter((word) => word.length >= 3 && word.length <= 60)))
    .slice(0, MAX_WORDS);
  const value = { words: cleaned };
  // platform_settings starts without this key, and PostgREST PATCH silently
  // updates zero rows, so the first save has to insert the row.
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (!Array.isArray(updated) || !updated.length) {
    try {
      await db.insert('platform_settings', { key: KEY, value }, { returning: false });
    } catch (err) {
      // Two saves at once: the other request created the row, so update instead.
      if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
      else throw err;
    }
  }
  cache = { at: Date.now(), words: cleaned };
  return cleaned;
}

async function read() {
  return words(true);
}

module.exports = { KEY, hits, save, read, words };
