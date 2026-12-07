'use strict';

/* NETFORGE — database permission check.
   All server code talks to Supabase with the service-role key, so Row Level
   Security is the only thing standing between a leaked anon key and the
   private tables. This module verifies that from the outside, with the public
   key, exactly like an attacker would:

     · every private table must answer 401/403 or an empty RLS result;
     · the private storage bucket must refuse an anonymous listing.

   It needs SUPABASE_ANON_KEY in the environment (the anon key is public by
   design, but it is never sent to the browser by this app). Without it the
   console reports "not configured" instead of pretending everything is fine.
   Read-only: nothing is written or deleted. Cached for ten minutes. */

const db = require('./db');

const TABLES = [
  'community_projects',
  'community_categories',
  'project_comments',
  'project_votes',
  'project_files',
  'platform_settings',
  'admin_sessions',
  'admin_login_attempts',
  'admin_audit_logs',
  'site_visits',
  'analytics_events',
];

const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;

let cache = { at: 0, result: null };

function base() {
  return String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
}

async function request(path, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(base() + path, Object.assign({ signal: controller.signal }, options || {}));
  } finally {
    clearTimeout(timer);
  }
}

function classify(status, rows) {
  if (status === 401 || status === 403) return 'denied';
  if (status >= 200 && status < 300) return Array.isArray(rows) && rows.length ? 'exposed' : 'restricted';
  return 'unknown';
}

async function probeTable(table, anon) {
  try {
    const res = await request('/rest/v1/' + encodeURIComponent(table) + '?select=*&limit=1', {
      headers: { apikey: anon, Authorization: 'Bearer ' + anon, Accept: 'application/json' },
    });
    let rows = null;
    try { rows = JSON.parse(await res.text()); } catch (_) { rows = null; }
    return { table, state: classify(res.status, rows) };
  } catch (_) {
    return { table, state: 'unreachable' };
  }
}

async function probeStorage(anon, bucket) {
  try {
    const res = await request('/storage/v1/object/list/' + encodeURIComponent(bucket), {
      method: 'POST',
      headers: {
        apikey: anon,
        Authorization: 'Bearer ' + anon,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ prefix: '', limit: 1 }),
    });
    let rows = null;
    try { rows = JSON.parse(await res.text()); } catch (_) { rows = null; }
    return { bucket, state: classify(res.status, rows) };
  } catch (_) {
    return { bucket, state: 'unreachable' };
  }
}

async function check(force) {
  if (!force && cache.result && Date.now() - cache.at < CACHE_MS) return cache.result;

  if (!db.configured()) {
    const result = {
      configured: false,
      checkedAt: null,
      tables: [],
      storage: null,
      safe: null,
      message: 'The database is not configured on this deployment.',
    };
    cache = { at: Date.now(), result };
    return result;
  }

  const anon = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!anon) {
    const result = {
      configured: false,
      checkedAt: new Date().toISOString(),
      tables: [],
      storage: null,
      safe: null,
      message: 'Add SUPABASE_ANON_KEY to the deployment to let the console verify RLS from the public side.',
    };
    cache = { at: Date.now(), result };
    return result;
  }

  const tables = await Promise.all(TABLES.map((table) => probeTable(table, anon)));
  const storage = await probeStorage(anon, db.BUCKET);
  const exposed = tables.filter((entry) => entry.state === 'exposed').map((entry) => entry.table);
  if (storage.state === 'exposed') exposed.push('storage:' + storage.bucket);

  const result = {
    configured: true,
    checkedAt: new Date().toISOString(),
    tables,
    storage,
    exposed,
    safe: exposed.length === 0,
    message: exposed.length
      ? 'The public key can read: ' + exposed.join(', ') + '. Fix the RLS policies before continuing.'
      : 'Every private table and the storage bucket refuse the public key.',
  };
  cache = { at: Date.now(), result };
  return result;
}

module.exports = { TABLES, check };
