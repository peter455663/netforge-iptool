'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');
const { json, fail, guard, readJsonBody, rateLimit, sendError } = require('./http');

const SCANNER_URL = (process.env.NETWORK_SCANNER_URL || process.env.SCANNER_URL || '').replace(/\/$/, '');
const SCANNER_TOKEN = process.env.NETWORK_SCANNER_TOKEN || process.env.SCANNER_TOKEN || '';
const ALLOWED_MODULES = new Set(['wifi', 'discovery', 'nmap', 'traffic', 'monitor']);
const DEFAULT_PORTS = [21, 22, 23, 25, 53, 80, 110, 143, 443, 445, 587, 993, 995, 3306, 3389, 5432, 6379, 8080, 8443];

const jobs = new Map();

function scannerConfigured() {
  return Boolean(SCANNER_URL);
}

function sendJson(res, status, body) {
  return json(res, status, body);
}

/* ------------------------------------------------------- built-in fallback */

function validTarget(raw) {
  const t = String(raw || '').trim();
  if (!t || t.length > 253) return null;
  if (/[\s/\\@]/.test(t)) return null;
  return t;
}

function parsePorts(raw, limit) {
  const out = [];
  const parts = Array.isArray(raw) ? raw : String(raw || '').split(/[,\s]+/);
  for (const part of parts) {
    const s = typeof part === 'object' && part ? part.port : part;
    const n = Number(s);
    if (Number.isInteger(n) && n > 0 && n < 65536 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, limit || 32);
}

function isPrivateAddress(ip) {
  if (!ip) return true;
  const v = String(ip);
  if (net.isIPv4(v)) {
    const p = v.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }
  const low = v.toLowerCase();
  if (low === '::1' || low === '::') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(low) || /^fe80:/.test(low)) return true;
  if (low.startsWith('::ffff:')) return isPrivateAddress(low.slice(7));
  return false;
}

function tcpCheck(host, port, timeout) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (r) => { if (done) return; done = true; resolve(r); };
    socket.setTimeout(timeout);
    socket.once('connect', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      socket.destroy();
      finish({ port, state: 'open', latencyMs: Math.round(ms * 100) / 100 });
    });
    socket.once('timeout', () => { socket.destroy(); finish({ port, state: 'filtered', error: 'timeout' }); });
    socket.once('error', (e) => {
      socket.destroy();
      const code = e.code || e.message;
      finish({ port, state: code === 'ECONNREFUSED' ? 'closed' : 'filtered', error: code });
    });
  });
}

async function scanPorts(host, ports, timeoutMs) {
  const out = [];
  const queue = ports.slice();
  const workers = new Array(Math.min(10, queue.length)).fill(0).map(async () => {
    for (;;) {
      const p = queue.shift();
      if (p === undefined) return;
      out.push(await tcpCheck(host, p, timeoutMs));
    }
  });
  await Promise.all(workers);
  out.sort((a, b) => a.port - b.port);
  return out;
}

const SERVICE_NAMES = {
  21: 'ftp', 22: 'ssh', 23: 'telnet', 25: 'smtp', 53: 'domain', 80: 'http', 110: 'pop3',
  143: 'imap', 443: 'https', 445: 'microsoft-ds', 587: 'submission', 993: 'imaps', 995: 'pop3s',
  3306: 'mysql', 3389: 'ms-wbt-server', 5432: 'postgresql', 6379: 'redis', 8080: 'http-proxy', 8443: 'https-alt',
};

async function builtInScan(body) {
  const modules = Array.isArray(body.modules) ? body.modules.filter((m) => ALLOWED_MODULES.has(m)) : [];
  if (!modules.length) throw Object.assign(new Error('Select at least one module.'), { status: 400 });

  const target = validTarget(body.target);
  const needsTarget = modules.some((m) => ['nmap', 'monitor', 'discovery'].includes(m));
  if (needsTarget && !target) {
    throw Object.assign(new Error('A valid authorized target is required for the selected modules.'), { status: 400 });
  }

  const started = Date.now();
  const result = {
    environment: 'cloud',
    engine: 'built-in (serverless TCP connect scan)',
    modules: {},
    durationSec: 0,
    recommendations: [],
    ok: true,
  };
  const jobId = 'cloud_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const timeoutMs = Math.min(Math.max(Number(body.duration) || 30, 5), 300) > 20 ? 1500 : 1000;
  const ports = parsePorts(body.ports, 32);

  let addresses = [];
  if (target) {
    if (net.isIP(target)) {
      addresses = [target];
    } else {
      const [v4, v6] = await Promise.all([
        dns.resolve4(target).catch(() => []),
        dns.resolve6(target).catch(() => []),
      ]);
      addresses = v4.concat(v6);
    }
    if (!addresses.length) {
      result.ok = false;
      result.error = 'Cannot resolve the target: ' + target;
      result.durationSec = Math.round((Date.now() - started) / 100) / 10;
      return { jobId, result };
    }
    if (addresses.some(isPrivateAddress)) {
      result.ok = false;
      result.error = 'The cloud scanner cannot scan private or loopback addresses. Use the Local Network Scanner for your own network.';
      result.durationSec = Math.round((Date.now() - started) / 100) / 10;
      return { jobId, result };
    }
  }
  const host = addresses.find((a) => net.isIPv4(a)) || addresses[0] || target;

  if (modules.includes('wifi')) {
    result.modules.wifi = {
      note: 'Cloud mode cannot read your local Wi-Fi adapter. Wi-Fi auditing runs in Local mode. This section reports the DNS configuration of the target only.',
      dns: addresses,
    };
    result.recommendations.push('Use the Local Network Scanner for a Wi-Fi security audit of your own network.');
  }

  if (modules.includes('discovery')) {
    result.modules.discovery = {
      target,
      resolvedAddresses: addresses,
      note: 'Cloud discovery resolves the authorized target only. Full LAN discovery needs the Local Agent.',
    };
  }

  if (modules.includes('nmap')) {
    const list = ports.length ? ports : DEFAULT_PORTS;
    const checks = await scanPorts(host, list, timeoutMs);
    const open = checks.filter((c) => c.state === 'open');
    result.modules.nmap = {
      available: true,
      target,
      address: host,
      ports: list,
      scanType: 'TCP connect scan (the server runs no nmap binary)',
      openCount: open.length,
      parsed: {
        host,
        ports: checks.filter((c) => c.state === 'open').map((c) => ({
          port: c.port, state: c.state, protocol: 'tcp', service: SERVICE_NAMES[c.port] || null, latencyMs: c.latencyMs,
        })),
      },
      checks,
    };
  }

  if (modules.includes('traffic')) {
    result.modules.traffic = {
      available: false,
      reason: 'Packet capture needs a network interface and root access. The hosted API cannot capture packets.',
      fix: 'Run the Local Network Scanner (Wireshark/TShark agent) on the PC where you want the capture.',
    };
    result.recommendations.push('Choose Local Network Scanner to capture traffic with Wireshark / TShark.');
  }

  if (modules.includes('monitor')) {
    const list = (ports.length ? ports : [80, 443]).slice(0, 8);
    const checks = await scanPorts(host, list, timeoutMs);
    result.modules.monitor = {
      target,
      address: host,
      checks: checks.map((c) => ({ port: c.port, open: c.state === 'open', latencyMs: c.latencyMs, state: c.state, error: c.error })),
      lastSeen: new Date().toISOString(),
    };
    const up = checks.filter((c) => c.state === 'open').length;
    result.summary = up + '/' + checks.length + ' checked ports are open on ' + target;
  } else if (modules.includes('nmap')) {
    result.summary = result.modules.nmap.openCount + ' open port(s) on ' + target;
  }

  result.durationSec = Math.max(0.1, Math.round((Date.now() - started) / 100) / 10);
  return { jobId, result };
}

/* ---------------------------------------------------------------- handler */

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  const limiter = rateLimit(req, 'network', 20, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for network intelligence. Please wait a minute.');

  if (scannerConfigured()) {
    try {
      if (req.method === 'GET') {
        const url = new URL(req.url || '/', 'http://netforge.local');
        const id = url.searchParams.get('id');
        if (!id) return fail(res, 400, 'Missing job id.');
        const headers = SCANNER_TOKEN ? { 'X-Scanner-Token': SCANNER_TOKEN } : {};
        const upstream = await fetch(SCANNER_URL + '/jobs/' + encodeURIComponent(id), { method: 'GET', headers });
        const data = await upstream.json().catch(() => ({}));
        return json(res, upstream.status, data);
      }

      const body = await readJsonBody(req, 32 * 1024);
      const headers = { 'Content-Type': 'application/json' };
      if (SCANNER_TOKEN) headers['X-Scanner-Token'] = SCANNER_TOKEN;
      const upstream = await fetch(SCANNER_URL + '/scan', {
        method: 'POST',
        headers,
        body: JSON.stringify(body || {}),
      });
      const data = await upstream.json().catch(() => ({}));
      return json(res, upstream.status, data);
    } catch (err) {
      sendError(res, err);
    }
    return;
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://netforge.local');
      const id = url.searchParams.get('id');
      if (!id) return fail(res, 400, 'Missing job id.');
      const job = jobs.get(id);
      if (!job) return fail(res, 404, 'Job not found. Run the scan again; the cloud scan returns its result in the first response.');
      return sendJson(res, 200, { ok: true, jobId: job.id, status: 'completed', progress: 100, result: job.result, error: null });
    }

    const body = await readJsonBody(req, 32 * 1024) || {};
    if (!body.consent) return fail(res, 400, 'Explicit consent is required.');
    const out = await builtInScan(body);
    if (jobs.size >= 8) {
      const first = jobs.keys().next().value;
      if (first) jobs.delete(first);
    }
    jobs.set(out.jobId, { id: out.jobId, result: out.result });
    return sendJson(res, 200, {
      ok: out.result.ok !== false,
      jobId: out.jobId,
      status: 'completed',
      progress: 100,
      result: out.result,
      error: out.result.ok === false ? out.result.error : null,
    });
  } catch (err) {
    sendError(res, err);
  }
};
