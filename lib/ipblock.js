'use strict';

/* NETFORGE — IP blocklist for the public site.
   The raw address is never stored: an entry keeps a salted SHA-256 digest, an
   optional label and an optional expiry. The list lives in platform_settings as
   blocked:ips and is cached in memory for a minute so the guard costs nothing.
   Blocking is a convenience, not a security boundary: it stops a noisy visitor,
   it does not stop a determined one (VPN, mobile network). */

const crypto = require('node:crypto');
const db = require('./db');

const KEY = 'blocked:ips';
const CACHE_MS = 15000;
const MAX_ENTRIES = 500;

let cache = { at: 0, entries: [] };

function salt() {
  return process.env.HUB_RATE_SECRET || 'netforge-block-salt-v1';
}

function ipOf(req) {
  const h = (req && req.headers) || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || '';
}

function hash(ip) {
  return crypto.createHash('sha256').update('block|' + salt() + '|' + String(ip || '').trim()).digest('hex');
}

function validIp(ip) {
  const value = String(ip || '').trim();
  if (!value || value.length > 64) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return value.split('.').every((part) => Number(part) <= 255);
  return /^[0-9a-f:]+$/i.test(value) && value.includes(':');
}

async function readEntries() {
  const { rows } = await db.select('platform_settings', { select: 'value', where: { key: KEY }, limit: 1 });
  const value = rows[0] && rows[0].value;
  return value && Array.isArray(value.entries) ? value.entries.filter((e) => e && e.hash) : [];
}

async function writeEntries(entries) {
  // The settings row may not exist yet on a fresh deployment: update would then
  // match nothing and the ban would silently never be stored.
  const updated = await db.update('platform_settings', { key: KEY }, { value: { entries } });
  if (!updated.length) {
    try {
      await db.insert('platform_settings', { key: KEY, value: { entries } });
    } catch (err) {
      if (!(err && err.status === 409)) throw err;
      await db.update('platform_settings', { key: KEY }, { value: { entries } });
    }
  }
  cache = { at: Date.now(), entries };
}

async function active(force) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache.entries;
  let entries = [];
  try { entries = await readEntries(); } catch (_) { entries = cache.entries || []; }
  const now = Date.now();
  const live = entries.filter((entry) => !entry.expiresAt || Date.parse(entry.expiresAt) > now);
  cache = { at: Date.now(), entries: live };
  return live;
}

/** Returns the matching entry when this request comes from a blocked address. */
async function blocked(req) {
  if (!db.configured()) return null;
  const ip = ipOf(req);
  if (!ip) return null;
  const entries = await active();
  if (!entries.length) return null;
  const digest = hash(ip);
  return entries.find((entry) => entry.hash === digest) || null;
}

async function add(ip, label, days) {
  const value = String(ip || '').trim();
  if (!validIp(value)) {
    throw Object.assign(new Error('Enter a valid IPv4 or IPv6 address.'), { status: 400 });
  }
  const entries = await readEntries();
  const digest = hash(value);
  if (entries.some((entry) => entry.hash === digest)) {
    throw Object.assign(new Error('This address is already on the list.'), { status: 409 });
  }
  const span = Math.max(0, Math.min(3650, Number(days) || 0));
  entries.unshift({
    hash: digest,
    label: String(label || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80),
    createdAt: new Date().toISOString(),
    expiresAt: span ? new Date(Date.now() + span * 86400000).toISOString() : null,
  });
  await writeEntries(entries.slice(0, MAX_ENTRIES));
  return entries[0];
}

async function removeByHash(digest) {
  const value = String(digest || '').toLowerCase();
  const entries = await readEntries();
  const next = entries.filter((entry) => entry.hash !== value);
  if (next.length === entries.length) {
    throw Object.assign(new Error('No such entry.'), { status: 404 });
  }
  await writeEntries(next);
  return true;
}

async function list() {
  const entries = await active();
  return entries.map((entry) => ({
    hash: entry.hash.slice(0, 12),
    label: entry.label || '',
    createdAt: entry.createdAt || null,
    expiresAt: entry.expiresAt || null,
    full: entry.hash,
  }));
}

/** Digest of the caller's own address, so the console can warn before blocking itself. */
function ownHash(req) {
  return hash(ipOf(req));
}

function invalidate() {
  cache = { at: 0, entries: [] };
}

module.exports = {
  KEY, MAX_ENTRIES, ipOf, hash, validIp, blocked, add, removeByHash, list, ownHash, invalidate,
};
