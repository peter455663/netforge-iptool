'use strict';

/* NETFORGE — threat intelligence.
   Free, key-less feeds that are cached in platform_settings and held in memory:

     · ipsum            aggregated IP blocklist (score >= 5), raw.githubusercontent.com
     · URLhaus filter    URLhaus hosts as a hosts file, malware-filter.gitlab.io
                         (abuse.ch's own download endpoint now answers 410 to
                         anonymous clients, so this maintained mirror is used)
     · OpenPhish         phishing URLs                       openphish.com, free

   All three are published for exactly this purpose and cost nothing. The daily
   cron refreshes them; the console can force a refresh. Nothing here is awaited
   on a normal page request: the hub only reads the cached sets, so a feed
   outage, throttling or a slow provider can never block a visitor (fail-open).

   The IP reputation of the visitor is reused from lib/community-guard.js by the
   risk engine; this module only answers "is this address or host on a known
   malicious list". */

const db = require('./db');
const block = require('./ipblock');

const KEY = 'threat:feeds';
const MEM_MS = 10 * 60 * 1000;
const TTL_MS = 6 * 3600 * 1000;
const RETRY_MS = 30 * 60 * 1000;
const MAX_IPS = 8000;
const MAX_HOSTS = 8000;
const FETCH_TIMEOUT_MS = 6000;

const FEEDS = [
  { id: 'ipsum', url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/ipsum.txt', kind: 'ips' },
  { id: 'urlhaus', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt', kind: 'hosts' },
  { id: 'openphish', url: 'https://openphish.com/feed.txt', kind: 'hosts' },
];

let mem = { at: 0, data: null, sets: null };
let refreshing = null;

function hostOf(value) {
  try {
    return new URL(String(value)).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch (_) {
    return '';
  }
}

function validHost(host) {
  if (!host || host.length > 120) return false;
  if (!/^[a-z0-9.-]+$/.test(host)) return false;
  return host.includes('.');
}

function parseIps(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line[0] === '#') continue;
    const [ip, score] = line.trim().split(/\s+/);
    if (!block.validIp(ip) || Number(score) < 5) continue;
    if (seen.has(ip)) continue;
    seen.add(ip);
    out.push(ip);
    if (out.length >= MAX_IPS) break;
  }
  return out;
}

function parseHosts(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value[0] === '#' || value[0] === '!') continue;
    const parts = value.split(/\s+/);
    let candidate = parts[0];
    // A hosts file line is `0.0.0.0 host`; a URL feed line is one URL.
    if (parts[1] && /^(0\.0\.0\.0|127\.0\.0\.1|::1?)$/.test(candidate)) candidate = parts[1];
    if (candidate.startsWith('http')) candidate = hostOf(candidate);
    candidate = candidate.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
    if (!validHost(candidate) || seen.has(candidate)) continue;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate)) continue; // IPs live in the ipsum feed
    seen.add(candidate);
    out.push(candidate);
    if (out.length >= MAX_HOSTS) break;
  }
  return out;
}

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NETFORGE-Threat-Intel/1.0 (+https://netforge-iptool.vercel.app)' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function readStored() {
  const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
  const value = rows[0] && rows[0].value;
  return value && typeof value === 'object' ? value : null;
}

async function writeStored(value) {
  const updated = await db.update('platform_settings', { key: KEY }, { value });
  if (updated && updated.length) return;
  try {
    await db.insert('platform_settings', { key: KEY, value }, { returning: false });
  } catch (err) {
    if (err && err.status === 409) await db.update('platform_settings', { key: KEY }, { value });
    else throw err;
  }
}

function buildSets(data) {
  const ips = new Set();
  const hosts = new Set();
  for (const feed of FEEDS) {
    const entry = data && data[feed.id];
    if (!entry) continue;
    if (feed.kind === 'ips' && Array.isArray(entry.ips)) for (const ip of entry.ips) ips.add(ip);
    if (feed.kind === 'hosts' && Array.isArray(entry.hosts)) for (const host of entry.hosts) hosts.add(host);
  }
  return { ips, hosts };
}

/** The cached feed data; never waits on the network. */
async function load(force) {
  if (!force && mem.data && Date.now() - mem.at < MEM_MS) return mem.data;
  if (!db.configured()) return mem.data || {};
  try {
    const stored = await readStored();
    mem = { at: Date.now(), data: stored || {}, sets: buildSets(stored) };
  } catch (_) { /* keep the last copy */ }
  return mem.data || {};
}

async function refresh(force) {
  if (refreshing) return refreshing;
  const current = (await load(true)) || {};
  const now = Date.now();
  const next = Object.assign({}, current);
  const report = [];

  refreshing = (async () => {
    for (const feed of FEEDS) {
      const previous = current[feed.id] || null;
      const at = previous && previous.at ? Date.parse(previous.at) : 0;
      if (!force && previous && now - at < TTL_MS) {
        report.push({ id: feed.id, ok: true, skipped: true, count: feed.kind === 'ips' ? (previous.ips || []).length : (previous.hosts || []).length, at: previous.at });
        continue;
      }
      if (!force && previous && now - at < TTL_MS + RETRY_MS && previous.failedAt && now - Date.parse(previous.failedAt) < RETRY_MS) {
        report.push({ id: feed.id, ok: false, skipped: true, count: 0, error: 'retry later' });
        continue;
      }
      try {
        const text = await fetchText(feed.url);
        const list = feed.kind === 'ips' ? parseIps(text) : parseHosts(text);
        if (!list.length) throw new Error('empty feed');
        next[feed.id] = feed.kind === 'ips'
          ? { at: new Date().toISOString(), ips: list }
          : { at: new Date().toISOString(), hosts: list };
        report.push({ id: feed.id, ok: true, count: list.length, at: next[feed.id].at });
      } catch (err) {
        report.push({ id: feed.id, ok: false, count: previous ? (feed.kind === 'ips' ? (previous.ips || []).length : (previous.hosts || []).length) : 0, error: String(err && err.message || 'feed error').slice(0, 80) });
        // Keep the last good list and remember the failure so the free feed is
        // not hammered on every admin refresh.
        next[feed.id] = Object.assign({}, previous || {}, { failedAt: new Date().toISOString() });
      }
    }
    next.refreshedAt = new Date().toISOString();
    mem = { at: Date.now(), data: next, sets: buildSets(next) };
    await writeStored(next).catch(() => {});
    return { feeds: report, refreshedAt: next.refreshedAt };
  })();

  try {
    return await refreshing;
  } finally {
    refreshing = null;
  }
}

function sets() {
  if (!mem.sets) mem.sets = buildSets(mem.data || {});
  return mem.sets;
}

function matchHost(list, host) {
  let value = String(host || '').toLowerCase();
  if (!validHost(value)) return false;
  for (let i = 0; i < 4; i += 1) {
    if (list.has(value)) return true;
    const dot = value.indexOf('.');
    if (dot === -1) break;
    value = value.slice(dot + 1);
  }
  return false;
}

/** Synchronous against the in-memory feed sets; call load() first when cold. */
function ipListed(ip) {
  const value = String(ip || '').trim();
  if (!value) return { listed: false, source: null };
  const ipSet = sets().ips;
  return ipSet.has(value) ? { listed: true, source: 'ipsum' } : { listed: false, source: null };
}

function hostListed(host) {
  const value = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!validHost(value)) return { listed: false, source: null };
  const hostSet = sets().hosts;
  if (matchHost(hostSet, value)) return { listed: true, source: 'urlhaus/openphish' };
  return { listed: false, source: null };
}

/** Checks every URL in a submission against the cached malicious-host set. */
async function checkUrls(urls) {
  await load(false);
  const hits = [];
  for (const url of urls || []) {
    const host = hostOf(url);
    if (!host) continue;
    const verdict = hostListed(host);
    if (verdict.listed) hits.push({ host, source: verdict.source });
  }
  return hits;
}

async function status() {
  const data = (await load(false)) || {};
  const now = Date.now();
  const feeds = FEEDS.map((feed) => {
    const entry = data[feed.id] || null;
    const count = entry ? (feed.kind === 'ips' ? (entry.ips || []).length : (entry.hosts || []).length) : 0;
    const at = entry && entry.at ? entry.at : null;
    return {
      id: feed.id,
      url: feed.url,
      count,
      at,
      stale: !at || now - Date.parse(at) > TTL_MS,
      error: entry && entry.failedAt ? 'last refresh failed' : null,
    };
  });
  return {
    feeds,
    ips: feeds.filter((feed) => feed.id === 'ipsum').reduce((sum, feed) => sum + feed.count, 0),
    hosts: feeds.filter((feed) => feed.id !== 'ipsum').reduce((sum, feed) => sum + feed.count, 0),
    refreshedAt: data.refreshedAt || null,
    cached: Boolean(mem.data),
    sources: ['stamparm/ipsum', 'URLhaus filter (malware-filter.gitlab.io)', 'OpenPhish'],
  };
}

module.exports = {
  KEY,
  FEEDS,
  load,
  refresh,
  status,
  ipListed,
  hostListed,
  checkUrls,
  hostOf,
};
