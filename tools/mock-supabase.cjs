#!/usr/bin/env node
'use strict';

/* Local, in-memory stand-in for the tiny slice of PostgREST + Storage that the
   admin console uses. Development/testing only: never deployed. It lets the real
   lib/*.js code run without touching the production Supabase project.
   Usage: node tools/mock-supabase.cjs [port] */

const http = require('node:http');
const crypto = require('node:crypto');

const PORT = Number(process.argv[2] || process.env.MOCK_DB_PORT || 54329);

const tables = new Map();
function tbl(name) {
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name);
}
['platform_settings', 'admin_sessions', 'admin_login_attempts', 'admin_audit_logs',
  'community_projects', 'project_comments', 'community_categories', 'project_files',
  'site_visits'].forEach(tbl);

/* A couple of rows so the dashboard has something to draw. */
function seed() {
  tbl('community_categories').push({ id: 'c1', name: 'Tools' });
  tbl('community_projects').push({
    id: crypto.randomUUID(), slug: 'demo-post', title: 'Demo post', summary: 'A demo summary that is long enough to pass the short-summary check.',
    description: 'Demo description', author_nickname: 'demo', language: 'javascript', license: 'MIT',
    status: 'pending', featured: false, views: 3, downloads: 0, upvotes: 1, comments: 0,
    thumbnail_path: null, repo_url: null, created_at: new Date().toISOString(),
    published_at: null, removed_at: null, moderation_note: null,
  });
}
seed();

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'on_conflict', 'columns']);

function likeToRegex(pattern) {
  const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace(/%/g, '.*').replace(/\*/g, '.*') + '$', 'i');
}

function compare(rowValue, op, raw) {
  const value = raw == null ? '' : String(raw);
  const actual = rowValue == null ? null : String(rowValue);
  switch (op) {
    case 'eq': return actual === value;
    case 'neq': return actual !== value;
    case 'gt': return actual != null && actual > value;
    case 'gte': return actual != null && actual >= value;
    case 'lt': return actual != null && actual < value;
    case 'lte': return actual != null && actual <= value;
    case 'like':
    case 'ilike': return actual != null && likeToRegex(value.replace(/^\*|\*$/g, '%')).test(actual);
    case 'is': return value === 'null' ? rowValue == null : value === 'true' ? rowValue === true : value === 'false' ? rowValue === false : String(rowValue) === value;
    case 'in': {
      const list = value.replace(/^\(|\)$/g, '').split(',').map((v) => decodeURIComponent(v.replace(/^"|"$/g, '')));
      return list.includes(actual);
    }
    default: return true;
  }
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(current); current = ''; continue; }
    current += ch;
  }
  if (current) out.push(current);
  return out;
}

function applyFilters(rows, params) {
  let out = rows.slice();
  for (const [key, value] of params) {
    if (RESERVED.has(key)) continue;
    const dot = value.indexOf('.');
    if (dot === -1) continue;
    const op = value.slice(0, dot);
    const raw = safeDecode(value.slice(dot + 1));
    out = out.filter((row) => compare(row[key], op, raw));
  }
  const or = params.get('or');
  if (or) {
    const clauses = splitTopLevel(or.replace(/^\(|\)$/g, ''));
    out = out.filter((row) => clauses.some((clause) => {
      const dot = clause.indexOf('.');
      if (dot === -1) return false;
      const col = clause.slice(0, dot);
      const rest = clause.slice(dot + 1);
      const opDot = rest.indexOf('.');
      const op = rest.slice(0, opDot);
      const raw = safeDecode(rest.slice(opDot + 1));
      return compare(row[col], op, raw);
    }));
  }
  const order = params.get('order');
  if (order) {
    const [col, dir] = order.split('.');
    const sign = dir && dir.startsWith('desc') ? -1 : 1;
    out.sort((a, b) => {
      const av = a[col] == null ? '' : String(a[col]);
      const bv = b[col] == null ? '' : String(b[col]);
      return av < bv ? -sign : av > bv ? sign : 0;
    });
  }
  return out;
}

function send(res, status, payload, headers) {
  const body = payload === null || payload === undefined ? '' : JSON.stringify(payload);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve(null);
      try { resolve(JSON.parse(text)); } catch (_) { resolve(text); }
    });
  });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!res.headersSent) send(res, 400, { message: String(err && err.message || err) });
    else res.end();
  });
});

async function handle(req, res) {
  const url = new URL(req.url, 'http://mock.local');
  const params = url.searchParams;
  const body = await readBody(req);
  const path = url.pathname;

  if (path === '/__reset') {
    tables.forEach((rows) => { rows.length = 0; });
    seed();
    return send(res, 200, { ok: true });
  }
  if (path === '/__dump') {
    const out = {};
    tables.forEach((rows, name) => { out[name] = rows; });
    return send(res, 200, out);
  }

  if (path.startsWith('/storage/v1/bucket')) {
    if (req.method === 'GET') return send(res, 200, { id: 'netforge', name: 'netforge', public: false });
    return send(res, 200, {});
  }
  if (path.startsWith('/storage/v1/object')) return send(res, 200, {});

  const rpc = path.match(/^\/rest\/v1\/rpc\/(.+)$/);
  if (rpc) {
    if (rpc[1] === 'site_metrics') {
      return send(res, 200, { views: 12, visitors: 7, daily: [], topPaths: [], topDevices: [] });
    }
    if (rpc[1] === 'increment_project_counter') return send(res, 200, {});
    return send(res, 200, null);
  }

  const m = path.match(/^\/rest\/v1\/([^/]+)$/);
  if (!m) return send(res, 404, { message: 'no route' });
  const name = m[1];
  const rows = tbl(name);
  const prefer = String(req.headers.prefer || '');

  if (req.method === 'GET') {
    const filtered = applyFilters(rows, params);
    const offset = Number(params.get('offset') || 0) || 0;
    const limit = params.get('limit') == null ? filtered.length : Number(params.get('limit')) || 0;
    const page = filtered.slice(offset, offset + limit);
    return send(res, 200, page, {
      'Content-Range': (page.length ? offset + '-' + (offset + page.length - 1) : '0-0') + '/' + filtered.length,
    });
  }

  if (req.method === 'POST') {
    const payload = Array.isArray(body) ? body : [body || {}];
    const inserted = payload.map((row) => {
      const next = Object.assign({ id: crypto.randomUUID(), created_at: new Date().toISOString() }, row);
      rows.push(next);
      return next;
    });
    if (/return=minimal/.test(prefer)) return send(res, 201, null);
    return send(res, 201, inserted);
  }

  if (req.method === 'PATCH') {
    const filtered = applyFilters(rows, params);
    filtered.forEach((row) => Object.assign(row, body || {}, { updated_at: new Date().toISOString() }));
    if (/return=minimal/.test(prefer)) return send(res, 204, null);
    return send(res, 200, filtered);
  }

  if (req.method === 'DELETE') {
    const filtered = applyFilters(rows, params);
    for (const row of filtered) {
      const i = rows.indexOf(row);
      if (i !== -1) rows.splice(i, 1);
    }
    return send(res, 204, null);
  }

  return send(res, 405, { message: 'method not allowed' });
}

server.listen(PORT, '127.0.0.1', () => console.log('mock supabase on http://127.0.0.1:' + PORT));
