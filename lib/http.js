'use strict';

/* NETFORGE shared server helpers. No dependencies. */

const DEFAULT_UA = 'NETFORGE/2.0 (+https://netforge-iptool.vercel.app; network diagnostics)';

function query(req) {
  const u = new URL(req.url || '/', 'http://netforge.local');
  return u.searchParams;
}

function clientIp(req) {
  const h = req.headers || {};
  const fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return h['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const buckets = new Map();

/** Best-effort per-instance limiter. Not a security boundary; avoids runaway loops. */
function rateLimit(req, bucket, max, windowMs) {
  const key = bucket + ':' + clientIp(req);
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.reset) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.count += 1;
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
  }
  return { ok: b.count <= max, remaining: Math.max(0, max - b.count), reset: b.reset };
}

function json(res, status, payload, opts) {
  const o = opts || {};
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (o.cache) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + o.cache + ', stale-while-revalidate=' + (o.cache * 2));
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.end(body);
}

function fail(res, status, message, extra) {
  json(res, status, Object.assign({ ok: false, error: message }, extra || {}));
}

/*
 * The administrator's IP blocklist closes every public endpoint, not just the
 * community feed. Each API handler calls this right after guard(); the admin
 * console does not, so moderation can never lock itself out.
 */
async function denyBlocked(req, res) {
  try {
    const block = require('./ipblock');
    if (await block.blocked(req)) {
      fail(res, 403, 'Access from this network has been closed by the administrator.');
      return true;
    }
  } catch (_) { /* a blocklist outage must not take the site down */ }
  return false;
}

function guard(req, res, methods) {
  const allowed = methods || ['GET'];
  if (!allowed.includes(req.method)) {
    res.setHeader('Allow', allowed.join(', '));
    fail(res, 405, 'Method ' + req.method + ' not allowed. Use ' + allowed.join(' or ') + '.');
    return false;
  }
  return true;
}

function requireParams(res, params, names) {
  const missing = names.filter((n) => !params.get(n) || !String(params.get(n)).trim());
  if (missing.length) {
    fail(res, 400, 'Missing required parameter: ' + missing.join(', '));
    return false;
  }
  return true;
}

function clip(str, max) {
  const s = String(str == null ? '' : str);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function timebox(ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), ms);
  return { signal: ac.signal, done: () => clearTimeout(timer) };
}

/** Fetch text/JSON with timeout, user agent and response size cap. */
async function httpFetch(url, opts) {
  const o = opts || {};
  const box = timebox(o.timeout || 12000);
  const started = Date.now();
  try {
    const headers = Object.assign({ 'User-Agent': DEFAULT_UA, 'Accept': o.accept || 'application/json, text/plain, */*' }, o.headers || {});
    const r = await fetch(url, {
      method: o.method || 'GET',
      headers,
      body: o.body,
      redirect: o.redirect === 'manual' ? 'manual' : 'follow',
      signal: box.signal,
    });
    const raw = o.raw ? null : await readCapped(r, o.maxBytes || 2 * 1024 * 1024);
    const out = {
      ok: r.ok,
      status: r.status,
      headers: r.headers,
      url: r.url,
      ms: Date.now() - started,
      text: raw == null ? null : raw.text,
      truncated: raw == null ? false : raw.truncated,
    };
    if (o.json) {
      if (!out.text) throw new Error('Empty response from ' + url);
      try { out.json = JSON.parse(out.text); }
      catch (e) { throw new Error('Invalid JSON from ' + new URL(url).hostname + ' (HTTP ' + r.status + ')'); }
    }
    return out;
  } catch (err) {
    const e = new Error(explainNetError(err));
    e.status = 502;
    e.upstream = true;
    throw e;
  } finally {
    box.done();
  }
}

async function readCapped(response, maxBytes) {
  if (!response.body) return { text: '', truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      chunks.push(value.slice(0, Math.max(0, maxBytes - (size - value.length))));
      truncated = true;
      try { await reader.cancel(); } catch (_) {}
      break;
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'), truncated };
}

function explainNetError(err) {
  const msg = (err && err.message) || String(err);
  if (/abort|timeout|timed out/i.test(msg)) return 'Upstream service did not respond in time. Try again shortly.';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) return 'DNS resolution failed for the upstream service.';
  if (/ECONNREFUSED/i.test(msg)) return 'Upstream service refused the connection.';
  if (/certificate|TLS|SSL/i.test(msg)) return 'TLS handshake with the upstream service failed.';
  return 'Upstream request failed: ' + msg;
}

async function readJsonBody(req, maxBytes) {
  const limit = maxBytes || 256 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request body exceeds ' + Math.round(limit / 1024) + ' KB limit.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); }
  catch (e) { throw Object.assign(new Error('Request body is not valid JSON.'), { status: 400 }); }
}

function sendError(res, err) {
  const status = err && err.status ? err.status : 500;
  if (status >= 500) console.error('[netforge]', err && err.stack ? err.stack : err);
  fail(res, status, (err && err.message) || 'Unexpected server error.');
}

module.exports = {
  DEFAULT_UA,
  denyBlocked, query, clientIp, rateLimit, json, fail, guard, requireParams, clip,
  httpFetch, readJsonBody, sendError, timebox,
};
