'use strict';

/* NETFORGE — Supabase client (PostgREST + Storage REST). No dependencies.
   Server-side only: this module reads the service-role key, which must never
   reach the browser. Every table has RLS enabled with no public policies, so
   the anon key cannot read or write anything; all access is decided here. */

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'netforge';
const TIMEOUT_MS = 12000;

class DbError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'DbError';
    this.status = status || 502;
    this.body = body || null;
  }
}

function configured() {
  return Boolean(BASE && KEY);
}

function requireConfigured() {
  if (!configured()) {
    throw new DbError('The community database is not configured on this deployment (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).', 503);
  }
}

async function call(path, options) {
  requireConfigured();
  const o = options || {};
  const headers = Object.assign({
    apikey: KEY,
    Authorization: 'Bearer ' + KEY,
    'User-Agent': 'NETFORGE-HUB/2.0',
  }, o.headers || {});

  let body = o.body;
  if (body !== undefined && !(body instanceof Buffer) && typeof body !== 'string') {
    body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(BASE + path, { method: o.method || 'GET', headers, body, signal: ac.signal });
  } catch (err) {
    throw new DbError('Database request failed: ' + (err && err.message ? err.message : 'network error'), 503);
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 204) return { data: null, count: null, headers: res.headers };
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (_) { data = text; }
  }
  if (!res.ok) {
    const detail = data && data.message ? data.message : (typeof data === 'string' ? data : 'database error');
    throw new DbError(detail, res.status === 401 || res.status === 403 ? 500 : res.status, data);
  }
  const range = res.headers.get('content-range') || '';
  const total = range.includes('/') ? Number(range.split('/')[1]) : null;
  return { data, count: Number.isFinite(total) ? total : null, headers: res.headers };
}

/* --------------------------------------------------------------- queries */

function encodeValue(value) {
  if (Array.isArray(value)) return '(' + value.map((v) => encodeURIComponent(String(v))).join(',') + ')';
  return encodeURIComponent(String(value));
}

/** Build a PostgREST filter string from { column: value | { op, value } }. */
function buildQuery(params) {
  const p = params || {};
  const parts = [];
  if (p.select) parts.push('select=' + encodeURIComponent(p.select));
  for (const [col, raw] of Object.entries(p.where || {})) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw === 'object' && !Array.isArray(raw) && raw.op) {
      parts.push(encodeURIComponent(col) + '=' + raw.op + '.' + encodeValue(raw.value));
    } else if (typeof raw === 'object' && !Array.isArray(raw) && raw.is !== undefined) {
      parts.push(encodeURIComponent(col) + '=is.' + encodeValue(raw.is));
    } else {
      parts.push(encodeURIComponent(col) + '=eq.' + encodeValue(raw));
    }
  }
  if (p.or) parts.push('or=' + encodeURIComponent(p.or));
  if (p.order) parts.push('order=' + encodeURIComponent(p.order));
  if (p.limit !== undefined) parts.push('limit=' + p.limit);
  if (p.offset !== undefined) parts.push('offset=' + p.offset);
  return parts.join('&');
}

async function select(table, params) {
  const q = buildQuery(params);
  const res = await call('/rest/v1/' + encodeURIComponent(table) + (q ? '?' + q : ''), {
    headers: { Prefer: 'count=exact' },
  });
  return { rows: Array.isArray(res.data) ? res.data : [], count: res.count };
}

async function insert(table, rows, opts) {
  const o = opts || {};
  const payload = Array.isArray(rows) ? rows : [rows];
  const res = await call('/rest/v1/' + encodeURIComponent(table), {
    method: 'POST',
    body: payload,
    headers: { Prefer: o.returning === false ? 'return=minimal' : 'return=representation' },
  });
  return Array.isArray(res.data) ? res.data : [];
}

async function update(table, where, patch, opts) {
  const o = opts || {};
  const q = buildQuery({ where });
  const res = await call('/rest/v1/' + encodeURIComponent(table) + (q ? '?' + q : ''), {
    method: 'PATCH',
    body: patch,
    headers: { Prefer: o.returning === false ? 'return=minimal' : 'return=representation' },
  });
  return Array.isArray(res.data) ? res.data : [];
}

async function remove(table, where) {
  const q = buildQuery({ where });
  await call('/rest/v1/' + encodeURIComponent(table) + (q ? '?' + q : ''), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  return true;
}

async function rpc(name, args) {
  const res = await call('/rest/v1/rpc/' + encodeURIComponent(name), { method: 'POST', body: args || {} });
  return res.data;
}

/* --------------------------------------------------------------- storage */

function storagePath(parts) {
  return String(parts || '')
    .split('/')
    .map((segment) => segment.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/');
}

async function upload(path, buffer, contentType) {
  requireConfigured();
  const clean = storagePath(path);
  await call('/storage/v1/object/' + encodeURIComponent(BUCKET) + '/' + clean, {
    method: 'POST',
    body: buffer,
    headers: {
      'Content-Type': contentType || 'application/octet-stream',
      'x-upsert': 'true',
    },
  });
  return clean;
}

async function removeObjects(paths) {
  if (!paths || !paths.length) return true;
  await call('/storage/v1/object/' + encodeURIComponent(BUCKET), {
    method: 'DELETE',
    body: { prefixes: paths.map(storagePath) },
  });
  return true;
}

async function signedUrl(path, seconds) {
  const clean = storagePath(path);
  const res = await call('/storage/v1/object/sign/' + encodeURIComponent(BUCKET) + '/' + clean, {
    method: 'POST',
    body: { expiresIn: Math.max(60, Math.min(seconds || 300, 900)) },
  });
  const signed = res.data && res.data.signedURL ? res.data.signedURL : '';
  if (!signed) throw new DbError('Could not sign the download URL.', 502);
  return signed.startsWith('http') ? signed : BASE + '/storage/v1' + signed;
}

/* ------------------------------------------------------------- buckets */

let bucketReady = false;

/** The image bucket. Creates it once (service role) so uploads do not need manual setup. */
async function ensureBucket() {
  if (bucketReady) return true;
  try {
    await call('/storage/v1/bucket/' + encodeURIComponent(BUCKET), { method: 'GET' });
    bucketReady = true;
    return true;
  } catch (err) {
    if (err && err.status !== 404) return false;
  }
  try {
    await call('/storage/v1/bucket', {
      method: 'POST',
      body: { id: BUCKET, name: BUCKET, public: false },
    });
    bucketReady = true;
    return true;
  } catch (err) {
    if (err && /already exists|duplicate/i.test(String(err.message || ''))) {
      bucketReady = true;
      return true;
    }
    return false;
  }
}

/** Whether the configured bucket exists. Used by the setup status page. */
async function bucketInfo() {
  try {
    const res = await call('/storage/v1/bucket/' + encodeURIComponent(BUCKET), { method: 'GET' });
    return { bucket: BUCKET, exists: Boolean(res.data) };
  } catch (err) {
    if (err && err.status === 404) return { bucket: BUCKET, exists: false };
    throw err;
  }
}

async function download(path) {
  requireConfigured();
  const clean = storagePath(path);
  const res = await fetch(BASE + '/storage/v1/object/' + encodeURIComponent(BUCKET) + '/' + clean, {
    headers: { apikey: KEY, Authorization: 'Bearer ' + KEY },
  });
  if (!res.ok) throw new DbError('The stored file could not be read.', 502);
  return Buffer.from(await res.arrayBuffer());
}

module.exports = {
  configured,
  requireConfigured,
  DbError,
  select,
  insert,
  update,
  remove,
  rpc,
  upload,
  ensureBucket,
  bucketInfo,
  removeObjects,
  signedUrl,
  download,
  storagePath,
  BUCKET,
};
