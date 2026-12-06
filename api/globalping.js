'use strict';

/* Globalping proxy. Official API: https://api.globalping.io/v1
   Unauthenticated use is rate limited by Globalping; set GLOBALPING_TOKEN for a higher quota. */

const net = require('node:net');
const { httpFetch, json, fail, guard, denyBlocked, query: qs, rateLimit, sendError, readJsonBody } = require('../lib/http');
const { resolvePublicTarget, ipBlocked } = require('../lib/ssrf');
const siteHandler = require('../lib/site-api');

const API = 'https://api.globalping.io/v1';
const TYPES = ['ping', 'traceroute', 'dns', 'http', 'mtr'];

function headers() {
  const h = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (process.env.GLOBALPING_TOKEN) h.Authorization = 'Bearer ' + process.env.GLOBALPING_TOKEN;
  return h;
}

async function validateTarget(target, type) {
  const value = String(target || '').trim();
  if (!value || value.length > 253) throw Object.assign(new Error('Enter a target host, IP or URL.'), { status: 400 });
  const host = value.replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
  if (net.isIP(host)) {
    if (ipBlocked(host)) throw Object.assign(new Error('Private, loopback and reserved targets are not allowed.'), { status: 400 });
    return host;
  }
  if (!/^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) {
    throw Object.assign(new Error('Enter a valid public hostname.'), { status: 400 });
  }
  await resolvePublicTarget('https://' + host, { protocols: ['https:'] });
  return host;
}

module.exports = async function handler(req, res) {
  // The site inspector shares this function, so the blocklist has to run before
  // the route split or /api/site would stay open to a blocked address.
  if (await denyBlocked(req, res)) return;
  const routed = new URL(req.url || '/', 'http://netforge.local').searchParams.get('__nf_route');
  if (routed === 'site') return siteHandler(req, res);
  if (!guard(req, res, ['GET', 'POST'])) return;
  const limiter = rateLimit(req, 'globalping', 12, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for Globalping measurements. Wait a minute or add a GLOBALPING_TOKEN.');
  try {
    if (req.method === 'GET') {
      const params = qs(req);
      const id = params.get('id');
      if (!id) {
        return json(res, 200, {
          ok: true,
          configured: Boolean(process.env.GLOBALPING_TOKEN),
          types: TYPES,
          note: process.env.GLOBALPING_TOKEN
            ? 'GLOBALPING_TOKEN is configured; higher quota available.'
            : 'Using Globalping without a token: small measurements work, but the public quota is limited.',
          limits: 'https://globalping.io/docs/limits',
        });
      }
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) return fail(res, 400, 'Invalid measurement id.');
      const r = await httpFetch(API + '/measurements/' + encodeURIComponent(id), { timeout: 12000, json: true, headers: headers() });
      return json(res, 200, r.json, { cache: 0 });
    }

    const body = await readJsonBody(req, 64 * 1024);
    const type = String(body.type || 'ping').toLowerCase();
    if (!TYPES.includes(type)) return fail(res, 400, 'Measurement type must be one of: ' + TYPES.join(', ') + '.');
    const target = await validateTarget(body.target, type);
    const requested = Array.isArray(body.locations) && body.locations.length ? body.locations.slice(0, 8) : ['World'];
    const locations = requested.map((loc) => {
      if (loc && typeof loc === 'object') return loc;
      return { magic: String(loc).slice(0, 120) };
    });
    if (locations.length > 8) return fail(res, 400, 'At most 8 locations per measurement.');
    const opts = body.options && typeof body.options === 'object' ? body.options : {};
    const payload = { type, target, locations, measurementOptions: {} };
    if (type === 'ping') {
      payload.measurementOptions = { packets: clampInt(opts.packets, 1, 16, 3) };
    } else if (type === 'http') {
      payload.measurementOptions = { protocol: opts.protocol === 'http' ? 'HTTP' : 'HTTPS', request: { method: opts.method === 'HEAD' ? 'HEAD' : 'GET' } };
      if (opts.path && /^\/[\w\-./?=&%]*$/.test(opts.path)) payload.measurementOptions.request.path = opts.path;
    } else if (type === 'dns') {
      const rtype = String(opts.queryType || 'A').toUpperCase();
      if (!/^(A|AAAA|CNAME|MX|NS|SOA|TXT|SRV|CAA|PTR|DNSKEY|DS)$/.test(rtype)) return fail(res, 400, 'Unsupported DNS query type.');
      payload.measurementOptions = { query: { type: rtype } };
      if (opts.resolver && /^[\w.:-]{3,80}$/.test(opts.resolver)) payload.measurementOptions.resolver = opts.resolver;
    } else if (type === 'traceroute') {
      payload.measurementOptions = { protocol: opts.protocol === 'ICMP' ? 'ICMP' : 'TCP', port: clampInt(opts.port, 1, 65535, 80) };
    }
    if (type !== 'http' && opts.protocol && type === 'ping') payload.measurementOptions.protocol = opts.protocol === 'TCP' ? 'TCP' : 'ICMP';

    const r = await httpFetch(API + '/measurements', {
      method: 'POST', timeout: 15000, json: true, headers: headers(), body: JSON.stringify(payload),
    });
    const created = r.json || {};
    if (!r.ok || !created.id) {
      const msg = created.error && created.error.message ? created.error.message : 'Globalping rejected the measurement (HTTP ' + r.status + ').';
      return fail(res, r.status === 429 ? 429 : 502, msg, {
        detail: created.error ? created.error.params || created.error : null,
        hint: r.status === 429 ? 'The public Globalping quota is exhausted. Add GLOBALPING_TOKEN for a higher limit.' : 'Check the target and location. Locations accept a country, city or region name.',
      });
    }
    return json(res, 200, {
      ok: true, id: created.id, probesCount: created.probesCount,
      measurement: { type, target, locations, options: payload.measurementOptions },
      created: created.createdAt || null,
      source: 'Globalping API v1',
      note: 'Measurement is running on Globalping probes. Poll GET /api/globalping?id=… for results.',
    });
  } catch (err) {
    sendError(res, err);
  }
};

function clampInt(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n)));
}
