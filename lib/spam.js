'use strict';

/* NETFORGE — community abuse analysis.
   Runs before anything is published. It returns a score and a list of reasons;
   the caller decides (see api/hub.js):

     · a script/handler or a link on a malicious feed is refused outright;
     · exact duplicate content and a posting burst are refused;
     · a moderately suspicious submission is queued for review instead of being
       published (never auto-deleted, so a false positive is recoverable);
     · everything else is published unchanged.

   Duplicate detection keeps only a 32-character SHA-256 of the normalised text
   in a bounded 24-hour ring (platform_settings `security:content`), so the raw
   content of other people's posts is not copied into a second table. */

const crypto = require('node:crypto');
const db = require('./db');
const threatIntel = require('./threat-intel');

const KEY = 'security:content';
const CACHE_MS = 10000;
const KEEP_MS = 24 * 3600 * 1000;
const MAX_ITEMS = 400;

const SHORTENERS = new Set([
  'bit.ly', 'bit.do', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy',
  'shorturl.at', 'ow.ly', 'buff.ly', 'rebrand.ly', 'tiny.cc', 's.id', 'lnkd.in',
  'wp.me', 't.ly', 'shorte.st', 'adf.ly', 'bc.vc', 'clck.ru', 'u.to', 'v.gd',
]);

const INJECTION = /(<\s*script\b|<\s*\/\s*script\s*>|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|on(error|load|click|mouseover|focus|submit)\s*=|<\s*(iframe|object|embed|svg)\b)/i;

const SPAM_PATTERNS = [
  [/\b(free\s+(crypto|bitcoin|btc|eth|money|gift|v-?bucks)|airdrop|giveaway)\b/i, 25, 'giveaway-spam'],
  [/\b(casino|betting|slot(s)?|jackpot|1xbet|bet365|melbet)\b/i, 25, 'gambling-spam'],
  [/\b(viagra|cialis|pharmacy|replica\s+watch|louis\s+vuitton)\b/i, 30, 'commerce-spam'],
  [/\b(seo\s+services?|backlinks?|guest\s+post|rank\s+#?1|traffic\s+boost)\b/i, 25, 'seo-spam'],
  [/\b(telegram\s*[:@]|t\.me\/|wa\.me\/|whatsapp\s*\+)/i, 25, 'contact-spam'],
  [/\b(hack(ed)?\s+account|carding|cvv|dumps|fullz)\b/i, 60, 'fraud'],
  [/\b(porn|xxx|onlyfans|escort)\b/i, 30, 'adult-spam'],
];

let cache = { at: 0, items: [] };
let writeChain = Promise.resolve();

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch (_) {
    return '';
  }
}

function isIpHost(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || (host.includes(':') && /^[0-9a-f:]+$/i.test(host));
}

function isPunycode(host) {
  return /(^|\.)xn--/.test(host);
}

function isShortener(host) {
  for (const shortener of SHORTENERS) {
    if (host === shortener || host.endsWith('.' + shortener)) return true;
  }
  return false;
}

function normalize(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashOf(parts) {
  return crypto.createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32);
}

async function readItems() {
  const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
  const value = rows[0] && rows[0].value;
  return value && Array.isArray(value.items) ? value.items.filter((item) => item && item.h) : [];
}

async function items(force) {
  if (!force && cache.at && Date.now() - cache.at < CACHE_MS) return cache.items;
  try {
    const stored = await readItems();
    const cutoff = Date.now() - KEEP_MS;
    cache = { at: Date.now(), items: stored.filter((item) => Date.parse(item.at || 0) > cutoff).slice(0, MAX_ITEMS) };
  } catch (_) { /* keep the in-memory copy */ }
  return cache.items;
}

async function writeItems(list) {
  const value = { items: list };
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (updated && updated.length) return;
  try {
    await db.insert('platform_settings', { key: KEY, value }, { returning: false });
  } catch (err) {
    if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
    else throw err;
  }
}

/** Remembers a published submission's fingerprint. Never throws. */
function remember(hash, kind, nickname) {
  if (!hash || !db.configured()) return Promise.resolve(false);
  writeChain = writeChain.then(async () => {
    const stored = await items(true).catch(() => []);
    const cutoff = Date.now() - KEEP_MS;
    const next = [{ h: hash, k: kind === 'comment' ? 'c' : 'p', n: String(nickname || '').slice(0, 24), at: new Date().toISOString() }]
      .concat(stored.filter((item) => Date.parse(item.at || 0) > cutoff && item.h !== hash))
      .slice(0, MAX_ITEMS);
    await writeItems(next);
    cache = { at: Date.now(), items: next };
    return true;
  }).catch(() => false);
  return writeChain;
}

/**
 * Scores one submission. `req` is optional and only used for nothing that is
 * stored; it lets callers reuse the same shape as the other guards.
 */
async function analyze(input) {
  const source = input || {};
  const kind = source.kind === 'comment' ? 'comment' : 'post';
  const title = String(source.title || '');
  const body = String(source.body || '');
  const nickname = String(source.nickname || '');
  const link = String(source.link || '');
  const everything = [title, body, link, nickname].join('\n');

  const reasons = [];
  const seen = new Set();
  let score = 0;

  function add(id, points, detail) {
    if (seen.has(id)) return;
    seen.add(id);
    reasons.push({ id, points, detail: String(detail || '').slice(0, 90) });
    score += points;
  }

  const injection = INJECTION.test(everything);
  if (injection) add('html-injection', 100, 'markup, handler or script in the content');

  const urls = (everything.match(/https?:\/\/[^\s<>"')]+/gi) || []).slice(0, 25);
  const hosts = Array.from(new Set(urls.map(hostOf).filter(Boolean)));
  if (urls.length > 6) add('too-many-links', 45, urls.length + ' links');
  else if (urls.length > 3) add('many-links', 20, urls.length + ' links');

  const malicious = [];
  for (const host of hosts) {
    if (isIpHost(host) || isPunycode(host)) add('suspicious-host', 25, host);
    if (isShortener(host)) add('url-shortener', 20, host);
  }
  try {
    const hits = await threatIntel.checkUrls(urls);
    for (const hit of hits) {
      malicious.push(hit);
      add('malicious-link', 100, hit.host);
    }
  } catch (_) { /* a feed outage must never block a normal post */ }

  for (const [pattern, points, id] of SPAM_PATTERNS) {
    const match = everything.match(pattern);
    if (match) add(id, points, match[0]);
  }

  const letters = body.replace(/[^A-Za-z]/g, '');
  if (body.length > 40 && letters.length > 30) {
    const upper = letters.replace(/[^A-Z]/g, '').length;
    if (upper / letters.length > 0.7) add('excessive-caps', 20, 'mostly capital letters');
  }
  if (/(.)\1{11,}/.test(body)) add('repeated-characters', 20, 'a character repeated 12+ times');
  const invisible = (body.match(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g) || []).length;
  if (invisible > 4) add('invisible-characters', 25, invisible + ' invisible characters');

  const words = normalize(body).split(' ').filter(Boolean);
  if (words.length >= 30) {
    const unique = new Set(words);
    if (unique.size / words.length < 0.35) add('repetitive-text', 30, 'the same words over and over');
  }

  const hash = hashOf([kind === 'post' ? normalize(title) : '', normalize(body)]);
  const normalisedLength = normalize(body).length;
  if (normalisedLength >= 12) {
    const recent = await items(false).catch(() => []);
    const duplicate = recent.find((item) => item.h === hash && Date.now() - Date.parse(item.at || 0) < KEEP_MS);
    if (duplicate) add('duplicate-content', 90, 'the same text was already submitted');
  }

  const cutoff = Date.now() - 10 * 60000;
  const mine = (await items(false).catch(() => []))
    .filter((item) => item.n && item.n.toLowerCase() === nickname.toLowerCase() && Date.parse(item.at || 0) > cutoff);
  // The hourly rate limit is the hard cap; this looks for a burst that starts
  // before it and sends the submission to review instead of the public feed.
  const burstLimit = kind === 'comment' ? 8 : 4;
  if (mine.length >= burstLimit) add('posting-flood', 70, mine.length + ' submissions in 10 minutes');
  else if (mine.length >= Math.max(2, burstLimit - 1)) add('rapid-posting', 25, mine.length + ' submissions in 10 minutes');

  score = Math.min(100, score);
  const duplicate = seen.has('duplicate-content');
  const blocked = injection || malicious.length > 0 || duplicate || score >= 90;
  const review = !blocked && score >= 35;
  const ids = reasons.map((reason) => reason.id);

  let message = '';
  if (injection) message = 'HTML and JavaScript are not allowed in community content.';
  else if (malicious.length) message = 'The link in this submission is on a known malicious list, so it was not posted.';
  else if (duplicate) message = 'You already submitted this exact text. Change it and try again.';
  else if (blocked) message = 'This submission was blocked as spam. Please write a normal message.';

  return {
    kind,
    score,
    reasons,
    ids,
    links: urls,
    hosts,
    malicious,
    injection,
    duplicate,
    blocked,
    review,
    hash,
    primary: ids[0] || (review ? 'suspicious-content' : ''),
    summary: ids.join(', '),
    message,
  };
}

module.exports = {
  KEY,
  analyze,
  remember,
  hashOf,
  normalize,
  SHORTENERS,
};
