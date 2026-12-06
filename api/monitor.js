'use strict';

/* Scheduled (server-side) monitoring. Optional: requires a free Redis-compatible REST store
   (Upstash via Vercel Marketplace, or Vercel KV) plus MONITOR_TOKEN and CRON_SECRET.
   Browser-local monitoring works without any of this — see the Monitoring page. */

const crypto = require('node:crypto');
const { probeChain } = require('../lib/probe');
const { inspect } = require('../lib/tls');
const { query: dnsQuery } = require('../lib/dns');
const { resolvePublicTarget } = require('../lib/ssrf');
const { json, fail, guard, denyBlocked, query: qs, readJsonBody, sendError } = require('../lib/http');

const REST_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const MONITOR_TOKEN = process.env.MONITOR_TOKEN || '';
const CRON_SECRET = process.env.CRON_SECRET || '';
const KEY = 'netforge:monitors:v1';
const MAX_MONITORS = 25;
const MAX_SAMPLES = 300;

function configured() { return Boolean(REST_URL && REST_TOKEN); }

async function kv(path) {
  const r = await fetch(REST_URL + '/' + path, {
    headers: { Authorization: 'Bearer ' + REST_TOKEN },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('Storage responded HTTP ' + r.status);
  return r.json();
}

async function loadMonitors() {
  const raw = await kv('get/' + encodeURIComponent(KEY));
  if (!raw.result) return [];
  try { const parsed = JSON.parse(raw.result); return Array.isArray(parsed) ? parsed : []; }
  catch (_) { return []; }
}

async function saveMonitors(list) {
  await kv('set/' + encodeURIComponent(KEY) + '/' + encodeURIComponent(JSON.stringify(list.slice(0, MAX_MONITORS))));
}

function authorized(req) {
  const header = String(req.headers['x-monitor-token'] || '');
  if (!MONITOR_TOKEN) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(MONITOR_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cronAuthorized(req) {
  const auth = String(req.headers.authorization || '');
  const bearer = auth.replace(/^Bearer\s+/i, '');
  if (CRON_SECRET) {
    const a = Buffer.from(bearer);
    const b = Buffer.from(CRON_SECRET);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return false;
}

async function checkTarget(monitor) {
  const started = Date.now();
  try {
    if (monitor.type === 'dns') {
      const host = String(monitor.url).replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
      const r = await dnsQuery(host, monitor.recordType || 'A', { timeout: 9000 });
      return { ts: new Date().toISOString(), ok: r.status === 0 && r.answerCount > 0, status: r.statusText, ms: Date.now() - started, value: r.answer.map((a) => a.data).join(', ').slice(0, 400), answerCount: r.answerCount };
    }
    if (monitor.type === 'tls') {
      const host = String(monitor.url).replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
      const info = await inspect(host);
      return {
        ts: new Date().toISOString(),
        ok: Boolean(info.trusted) && info.leaf && !info.leaf.expired,
        status: info.trusted ? 'trusted' : 'untrusted', ms: Date.now() - started,
        value: info.leaf ? info.leaf.daysRemaining + ' days remaining' : null,
        daysRemaining: info.leaf ? info.leaf.daysRemaining : null,
        issuer: info.leaf && info.leaf.issuer ? info.leaf.issuer.O || info.leaf.issuer.CN : null,
      };
    }
    const chain = await probeChain(monitor.url, { method: 'GET', maxHops: 6, timeout: 12000, readBody: true, maxBytes: 300 * 1024, maxBodyChars: 300000 });
    const hash = crypto.createHash('sha256').update(chain.final.body || '').digest('hex');
    const ok = chain.final.status < 400;
    const previous = (monitor.samples || []).slice(-1)[0];
    return {
      ts: new Date().toISOString(), ok,
      status: 'HTTP ' + chain.final.status,
      ms: Math.round(chain.final.timings.totalMs || Date.now() - started),
      ttfbMs: Math.round(chain.final.timings.ttfbMs || 0),
      value: chain.final.status + ' · ' + chain.final.rawBytes + ' bytes',
      contentHash: hash,
      changed: previous && previous.contentHash ? previous.contentHash !== hash : null,
      httpStatus: chain.final.status,
    };
  } catch (e) {
    return { ts: new Date().toISOString(), ok: false, status: 'error', ms: Date.now() - started, value: null, error: e.message };
  }
}

async function runDue(force) {
  const monitors = await loadMonitors();
  const now = Date.now();
  const ran = [];
  for (const m of monitors) {
    if (!force && m.nextRunAt && new Date(m.nextRunAt).getTime() > now) continue;
    const sample = await checkTarget(m);
    m.samples = (m.samples || []).concat(sample).slice(-MAX_SAMPLES);
    m.lastChecked = sample.ts;
    m.lastStatus = sample.ok ? 'up' : 'down';
    m.nextRunAt = new Date(now + Math.max(60, m.intervalMinutes || 15) * 60000).toISOString();
    ran.push({ id: m.id, ok: sample.ok, status: sample.status, ms: sample.ms });
  }
  await saveMonitors(monitors);
  return { ran: ran.length, results: ran, monitors: monitors.length };
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST', 'DELETE'])) return;
  if (await denyBlocked(req, res)) return;
  const params = qs(req);
  try {
    if (req.method === 'GET' && params.get('cron') === '1') {
      if (!configured()) return fail(res, 501, 'Scheduled monitoring storage is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.');
      if (!cronAuthorized(req)) return fail(res, 401, 'Cron request is not authorized. Set CRON_SECRET and send it as a Bearer token.');
      const result = await runDue(false);
      return json(res, 200, Object.assign({ ok: true, cron: true }, result));
    }

    if (req.method === 'GET') {
      const status = {
        ok: true,
        storageConfigured: configured(),
        storage: configured() ? (process.env.UPSTASH_REDIS_REST_URL ? 'Upstash Redis REST' : 'Vercel KV REST') : null,
        writeTokenConfigured: Boolean(MONITOR_TOKEN),
        cronSecretConfigured: Boolean(CRON_SECRET),
        setup: configured() ? null : {
          steps: [
            'Create a free Upstash Redis database through the Vercel Marketplace (or use Vercel KV).',
            'Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the Vercel project environment.',
            'Set MONITOR_TOKEN to a long random string; the dashboard sends it as X-Monitor-Token.',
            'Set CRON_SECRET and schedule GET /api/monitor?cron=1 (Vercel Cron on Pro, or any free external scheduler).',
          ],
        },
      };
      if (configured()) {
        status.monitors = (await loadMonitors()).map((m) => ({
          id: m.id, label: m.label, url: m.url, type: m.type, intervalMinutes: m.intervalMinutes,
          lastChecked: m.lastChecked, lastStatus: m.lastStatus, nextRunAt: m.nextRunAt,
          samples: (m.samples || []).length,
          uptime: (() => {
            const s = m.samples || [];
            return s.length ? Math.round((s.filter((x) => x.ok).length / s.length) * 10000) / 100 : null;
          })(),
        }));
      }
      return json(res, 200, status, { cache: 0 });
    }

    if (!configured()) {
      return fail(res, 501, 'Persistent monitoring storage is not configured on this deployment.', {
        setup: 'Create a free Upstash Redis database (Vercel Marketplace), then set UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, MONITOR_TOKEN and CRON_SECRET.',
      });
    }
    if (!MONITOR_TOKEN) return fail(res, 501, 'MONITOR_TOKEN is not set, so writes are disabled.');
    if (!authorized(req)) return fail(res, 401, 'A valid X-Monitor-Token header is required to change server-side monitors.');

    if (req.method === 'DELETE') {
      const id = params.get('id');
      const monitors = await loadMonitors();
      const next = monitors.filter((m) => m.id !== id);
      await saveMonitors(next);
      return json(res, 200, { ok: true, removed: monitors.length - next.length });
    }

    const body = await readJsonBody(req, 32 * 1024);
    const action = String(body.action || 'add');
    const monitors = await loadMonitors();

    if (action === 'add') {
      if (monitors.length >= MAX_MONITORS) return fail(res, 400, 'Monitor limit reached (' + MAX_MONITORS + ').');
      const type = ['http', 'dns', 'tls'].includes(body.type) ? body.type : 'http';
      const raw = String(body.url || '').trim();
      if (!raw) return fail(res, 400, 'A target URL is required.');
      let target = raw;
      if (type === 'http') {
        const validated = await resolvePublicTarget(raw, { defaultScheme: 'https' });
        target = validated.url.href;
      } else {
        const host = raw.replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
        await resolvePublicTarget('https://' + host, { protocols: ['https:'] }).catch(() => {});
        target = host;
      }
      const monitor = {
        id: crypto.randomUUID(),
        label: String(body.label || '').slice(0, 80) || target,
        url: target, type,
        recordType: type === 'dns' ? String(body.recordType || 'A').toUpperCase().slice(0, 8) : null,
        intervalMinutes: Math.min(1440, Math.max(5, Number(body.intervalMinutes) || 15)),
        createdAt: new Date().toISOString(),
        nextRunAt: new Date().toISOString(),
        samples: [],
      };
      monitors.push(monitor);
      await saveMonitors(monitors);
      return json(res, 200, { ok: true, monitor: Object.assign({}, monitor, { samples: [] }) });
    }

    if (action === 'remove') {
      const next = monitors.filter((m) => m.id !== body.id);
      await saveMonitors(next);
      return json(res, 200, { ok: true, removed: monitors.length - next.length });
    }

    if (action === 'run') {
      const result = await runDue(true);
      return json(res, 200, Object.assign({ ok: true }, result));
    }

    return fail(res, 400, 'Unknown action. Use add, remove or run.');
  } catch (err) {
    sendError(res, err);
  }
};
