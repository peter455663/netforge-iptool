'use strict';

/* API Playground backend. User-supplied requests run server-side (browser CORS would
   block most of them), behind the same SSRF guard and header hygiene as the site analyzer. */

const { probeChain } = require('../lib/probe');
const { resolvePublicTarget } = require('../lib/ssrf');
const { json, fail, guard, denyBlocked, rateLimit, sendError, readJsonBody } = require('../lib/http');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const BLOCKED_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-connection']);

function sanitizeHeaders(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(input)) {
    if (count >= 30) break;
    const key = String(rawKey).trim();
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(key)) continue;
    if (BLOCKED_HEADERS.has(key.toLowerCase())) continue;
    const value = String(rawVal == null ? '' : rawVal).replace(/[\r\n]/g, ' ').slice(0, 1200);
    out[key] = value;
    count++;
  }
  return out;
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['POST'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'playground', 20, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for playground requests. Please wait a minute.');
  try {
    const body = await readJsonBody(req, 256 * 1024);
    const method = String(body.method || 'GET').toUpperCase();
    if (!METHODS.includes(method)) return fail(res, 400, 'Method must be one of ' + METHODS.join(', ') + '.');
    if (!body.url || typeof body.url !== 'string') return fail(res, 400, 'Enter a request URL.');
    const payload = body.body === undefined || body.body === null ? null : String(body.body);
    if (payload && Buffer.byteLength(payload) > 100 * 1024) return fail(res, 413, 'Request body is limited to 100 KB.');
    if (payload && ['GET', 'HEAD'].includes(method)) return fail(res, 400, 'GET and HEAD requests cannot carry a body.');

    const headers = sanitizeHeaders(body.headers);
    if (payload && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    const timeout = Math.min(25000, Math.max(3000, Number(body.timeout) || 15000));
    const started = Date.now();
    const chain = await probeChain(body.url, {
      method, headers, body: payload || undefined, timeout,
      maxHops: 6, readBody: true, maxBytes: 1200 * 1024, maxBodyChars: 300000,
      allowSelfSigned: false,
    });
    const final = chain.final;
    const headerPairs = final.headerList.filter(([k]) => k.toLowerCase() !== 'set-cookie');
    return json(res, 200, {
      ok: true,
      request: { url: body.url, method, headers, bodyBytes: payload ? Buffer.byteLength(payload) : 0 },
      status: final.status,
      statusText: final.statusText,
      httpVersion: final.httpVersion,
      finalUrl: chain.finalUrl,
      redirected: chain.hops.length > 1,
      redirects: chain.hops.slice(0, -1).map((h) => ({ status: h.status, location: h.headers.location, url: h.url })),
      headers: headerPairs,
      headersObject: final.headers,
      setCookieCount: final.setCookies.length,
      body: final.body,
      bodyTruncated: final.truncated,
      bytes: final.rawBytes,
      timings: { totalMs: Date.now() - started, ttfbMs: final.timings.ttfbMs ? Math.round(final.timings.ttfbMs) : null, dnsMs: Math.round(final.timings.dnsMs || 0) },
      server: final.headers.server || null,
      remoteAddress: final.address,
      checkedAt: new Date().toISOString(),
      note: 'Request executed from the NETFORGE server. Private and reserved addresses are blocked.',
    }, { cache: 0 });
  } catch (err) {
    if (err && err.code === 'CERT_HAS_EXPIRED') return fail(res, 502, 'The target presented an expired TLS certificate.');
    sendError(res, err);
  }
};
