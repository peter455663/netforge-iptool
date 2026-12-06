'use strict';

/* Reachability probe used by the Ping tool and the IP dashboard.
   Cloud/Node runtimes cannot send raw ICMP without elevated privileges, so this endpoint
   measures a real TCP handshake (and optionally the HTTP response time) to a public
   target. It is labelled honestly as TCP/HTTP, never presented as ICMP. */

const net = require('node:net');
const { resolvePublicTarget } = require('../lib/ssrf');
const { probeChain } = require('../lib/probe');
const { json, fail, guard, denyBlocked, readJsonBody, rateLimit, sendError } = require('../lib/http');

const DEFAULT_PORTS = [443, 80];
const TIMEOUT = 3000;

function tcpProbe(address, family, port, timeout) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const socket = net.connect({ host: address, family, port });
    socket.setTimeout(timeout);
    socket.once('connect', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      socket.destroy();
      finish({ reachable: true, port, latency_ms: Math.round(ms * 100) / 100 });
    });
    socket.once('timeout', () => {
      socket.destroy();
      finish({ reachable: false, port, latency_ms: null, message: 'TCP handshake timed out after ' + timeout + 'ms' });
    });
    socket.once('error', (err) => {
      const map = {
        ECONNREFUSED: 'Connection refused (host reachable, port closed)',
        EHOSTUNREACH: 'Host unreachable',
        ENETUNREACH: 'Network unreachable',
        ECONNRESET: 'Connection reset by target',
      };
      finish({ reachable: false, port, latency_ms: null, message: map[err.code] || err.message, code: err.code || null });
    });
  });
}

function normalizeTarget(body) {
  const raw = String(body.ip || body.host || body.target || body.url || '').trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
  const port = Number(body.port) || null;
  return 'https://' + raw + (port ? ':' + port : '');
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['POST', 'GET'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'ping', 40, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for reachability checks. Please wait a minute.');

  try {
    const body = req.method === 'GET'
      ? Object.fromEntries(new URL(req.url || '/', 'http://netforge.local').searchParams)
      : await readJsonBody(req, 8 * 1024);
    const target = normalizeTarget(body);
    if (!target) return fail(res, 400, 'Enter a hostname or IP address to check.');
    if (target.length > 2048) return fail(res, 400, 'Target is too long.');

    const explicitPort = Number(body.port) || null;
    if (explicitPort && !(explicitPort > 0 && explicitPort < 65536)) return fail(res, 400, 'Port must be between 1 and 65535.');

    // Validates the URL, refuses private/reserved targets and pins the resolved address.
    const resolved = await resolvePublicTarget(target, { defaultScheme: 'https' });
    const ports = explicitPort ? [explicitPort] : (resolved.url.port ? [Number(resolved.url.port)] : DEFAULT_PORTS);

    let best = null;
    const attempts = [];
    for (const port of ports) {
      const r = await tcpProbe(resolved.address, resolved.family, port, TIMEOUT);
      attempts.push(r);
      if (r.reachable && (!best || r.latency_ms < best.latency_ms)) best = r;
      if (r.reachable) break;
    }

    // Optional end-to-end HTTP timing on top of the TCP result.
    let http = null;
    if (best) {
      try {
        const chain = await probeChain(target, { method: 'HEAD', maxHops: 4, timeout: 8000, readBody: false });
        http = {
          status: chain.final.status,
          statusText: chain.final.statusText,
          httpVersion: chain.final.httpVersion,
          ttfbMs: chain.final.timings.ttfbMs !== null ? Math.round(chain.final.timings.ttfbMs) : null,
          totalMs: chain.final.timings.totalMs !== null ? Math.round(chain.final.timings.totalMs) : null,
          finalUrl: chain.finalUrl,
        };
      } catch (e) {
        http = { error: e.message };
      }
    }

    const results = attempts.filter((a) => a.reachable);
    return json(res, 200, {
      ok: true,
      target: body.ip || body.host || body.target || body.url,
      ip: resolved.address,
      family: resolved.family,
      port: best ? best.port : ports[0],
      reachable: Boolean(best),
      latency_ms: best ? best.latency_ms : null,
      minMs: results.length ? Math.min(...results.map((a) => a.latency_ms)) : null,
      maxMs: results.length ? Math.max(...results.map((a) => a.latency_ms)) : null,
      sent: attempts.length,
      received: results.length,
      attempts,
      http,
      mode: 'TCP handshake' + (http && !http.error ? ' + HTTP HEAD' : ''),
      note: 'Measured from the NETFORGE server with a TCP handshake' + (http && !http.error ? ' and an HTTP HEAD request' : '') +
        '. Raw ICMP is not available in a serverless runtime; run netforge_local.py for real ICMP ping.',
      checkedAt: new Date().toISOString(),
    }, { cache: 0 });
  } catch (err) {
    sendError(res, err);
  }
};
