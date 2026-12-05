'use strict';

/* NETFORGE — banned-word filter.
   The administrator keeps a short list in platform_settings (moderation:words).
   A hit never blocks a submission on its own: it moves the post or comment into
   the review queue with a note, so nothing is auto-deleted by a false positive.
   The list is cached for a minute. */

const db = require('./db');

const KEY = 'moderation:words';
const CACHE_MS = 60000;

let cache = { at: 0, words: [] };

async function words(force) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache.words;
  let list = [];
  try {
    const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
    const value = rows[0] && rows[0].value;
    if (value && Array.isArray(value.words)) {
      list = value.words.map((word) => String(word || '').toLowerCase().trim()).filter(Boolean).slice(0, 200);
    }
  } catch (_) { list = cache.words || []; }
  cache = { at: Date.now(), words: list };
  return cache.words;
}

async function hits(text) {
  const list = await words();
  if (!list.length) return [];
  const haystack = String(text || '').toLowerCase();
  if (!haystack) return [];
  const found = [];
  for (const word of list) {
    if (word.length < 3) continue;
    if (haystack.includes(word) && !found.includes(word)) found.push(word);
  }
  return found;
}

async function save(list) {
  const cleaned = Array.from(new Set((Array.isArray(list) ? list : String(list || '').split(/[\n,]+/))
    .map((word) => String(word || '').toLowerCase().trim())
    .filter((word) => word.length >= 3 && word.length <= 40)))
    .slice(0, 200);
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
