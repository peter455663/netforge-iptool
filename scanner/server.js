'use strict';

const http = require('node:http');
const { spawn } = require('node:child_process');
const net = require('node:net');
const dns = require('node:dns').promises;

const PORT = Number(process.env.PORT || 7744);
const HOST = process.env.HOST || '0.0.0.0';
const SCANNER_TOKEN = process.env.SCANNER_TOKEN || '';
const MAX_JOBS = 8;
const MAX_DURATION = 300;

const jobs = new Map();

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 64 * 1024) { reject(new Error('Body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function hasBinary(bin) {
  return new Promise((resolve) => {
    const p = spawn(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' });
    p.on('close', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

function runBinary(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let killed = false;
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { killed = true; try { child.kill('SIGKILL'); } catch (_) {} }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; if (stdout.length > 2 * 1024 * 1024) { stdout = stdout.slice(0, 2 * 1024 * 1024); } });
    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > 256 * 1024) stderr = stderr.slice(0, 256 * 1024); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, killed, available: true }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: err.message, killed, available: false }); });
  });
}

function validateTarget(raw) {
  const t = String(raw || '').trim();
  if (!t) return null;
  if (t.length > 253) return null;
  // allow hostname or IP; no schemes, no spaces
  if (/[\/\s]/.test(t)) return null;
  return t;
}

function parsePorts(str) {
  const out = [];
  for (const part of String(str || '').split(/[,\s]+/)) {
    if (!part) continue;
    const n = Number(part);
    if (Number.isInteger(n) && n > 0 && n < 65536) out.push(n);
  }
  return Array.from(new Set(out)).slice(0, 64);
}

const ALLOWED_MODULES = new Set(['wifi', 'discovery', 'nmap', 'traffic', 'monitor']);

async function runJob(job) {
  job.status = 'running';
  job.progress = 5;
  const result = { environment: 'cloud', modules: {}, durationSec: 0, recommendations: [], ok: true };
  const started = Date.now();
  const mods = job.modules;

  try {
    if (mods.includes('wifi')) {
      job.progress = 12;
      result.modules.wifi = {
        note: 'Cloud scanner cannot read the user\'s local Wi-Fi adapter. Wi-Fi audit runs in Local mode. Cloud mode reports DNS configuration only.',
        dns: await dns.resolve4(job.target).catch((e) => ({ error: e.message })),
      };
    }

    if (mods.includes('discovery')) {
      job.progress = 24;
      // Cloud discovery is limited to DNS resolution of the authorized target.
      let addresses = [];
      try { addresses = await dns.resolve4(job.target); } catch (e) { addresses = []; }
      result.modules.discovery = {
        target: job.target,
        resolvedAddresses: addresses,
        note: 'Cloud discovery resolves the authorized target only. Full LAN discovery requires the Local Agent.',
      };
    }

    if (mods.includes('nmap')) {
      job.progress = 40;
      const ports = job.ports.length ? job.ports : [80, 443];
      const nmapAvailable = await hasBinary('nmap');
      if (!nmapAvailable) {
        result.modules.nmap = {
          available: false,
          target: job.target,
          ports,
          error: 'nmap is not installed on the Cloud Scanner backend.',
          setup: ['Install nmap on the backend host (apt-get install nmap / apk add nmap).', 'Restart the scanner service.'],
        };
      } else {
        const args = ['-sT', '-Pn', '-n', '--open', '-p', ports.join(','), '-oG', '-', job.target];
        const out = await runBinary('nmap', args, Math.min(job.duration * 1000, 120000));
        const parsed = parseNmapGrepable(out.stdout);
        result.modules.nmap = {
          available: true,
          target: job.target,
          ports,
          raw: out.stdout.slice(0, 20000),
          stderr: out.stderr.slice(0, 4000),
          exitCode: out.code,
          killed: out.killed,
          parsed,
        };
      }
    }

    if (mods.includes('traffic')) {
      job.progress = 62;
      const tsharkAvailable = await hasBinary('tshark');
      if (!tsharkAvailable) {
        result.modules.traffic = {
          available: false,
          error: 'tshark is not installed on the Cloud Scanner backend.',
          setup: ['Install tshark (apt-get install tshark).', 'Grant capture permissions or run with required privileges.'],
        };
      } else {
        // Short capture on the default interface; may require privileges.
        const iface = process.env.CAPTURE_INTERFACE || '';
        const args = [];
        if (iface) args.push('-i', iface);
        args.push('-a', 'duration:' + Math.min(job.duration, 30), '-q', '-z', 'io,phs');
        const out = await runBinary('tshark', args, (Math.min(job.duration, 30) + 10) * 1000);
        result.modules.traffic = {
          available: true,
          interface: iface || 'default',
          durationSec: Math.min(job.duration, 30),
          raw: out.stdout.slice(0, 40000),
          stderr: out.stderr.slice(0, 4000),
          exitCode: out.code,
          killed: out.killed,
        };
      }
    }

    if (mods.includes('monitor')) {
      job.progress = 78;
      // Basic availability check of the target host.
      const ports = job.ports.length ? job.ports.slice(0, 8) : [80, 443];
      const checks = [];
      for (const p of ports) {
        checks.push(await tcpCheck(job.target, p, 3000));
      }
      result.modules.monitor = {
        target: job.target,
        checks,
        lastSeen: new Date().toISOString(),
      };
    }

    // recommendations
    if (result.modules.nmap && result.modules.nmap.available === false) {
      result.recommendations.push('Install nmap on the Cloud Scanner backend to enable port inspection.');
    }
    if (result.modules.traffic && result.modules.traffic.available === false) {
      result.recommendations.push('Install tshark on the Cloud Scanner backend to enable traffic analysis.');
    }
    if (mods.includes('wifi')) {
      result.recommendations.push('Use Local Network Scanner for Wi-Fi security audit of your own network.');
    }

    result.durationSec = Math.round((Date.now() - started) / 1000);
    result.ok = true;
  } catch (e) {
    result.ok = false;
    result.error = e.message;
  }

  job.result = result;
  job.status = result.ok ? 'completed' : 'failed';
  job.progress = 100;
  job.finishedAt = new Date().toISOString();
}

function parseNmapGrepable(text) {
  const ports = [];
  let host = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const hm = line.match(/^Host:\s+(\S+)/);
    if (hm) host = hm[1];
    const pm = line.match(/Ports:\s*(.*)/);
    if (pm) {
      for (const seg of pm[1].split(/,\s*/)) {
        const m = seg.match(/^(\d+)\/(open|closed|filtered)\/([^/]*)(?:\/\/([^/]*))?/);
        if (m) ports.push({ port: Number(m[1]), state: m[2], protocol: m[3], service: m[4] || null });
      }
    }
  }
  return { host, ports };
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
      finish({ port, open: true, latencyMs: Math.round(ms * 100) / 100 });
    });
    socket.once('timeout', () => { socket.destroy(); finish({ port, open: false, error: 'timeout' }); });
    socket.once('error', (e) => { socket.destroy(); finish({ port, open: false, error: e.code || e.message }); });
  });
}

function authOk(req) {
  if (!SCANNER_TOKEN) return true;
  return (req.headers['x-scanner-token'] || '') === SCANNER_TOKEN;
}

const server = http.createServer(async (req, res) => {
  // CORS for browser direct calls (local dev). Production should proxy via Vercel.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Scanner-Token');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url || '/', 'http://scanner.local');
  const path = url.pathname;

  if (path === '/health') {
    const [nmap, tshark] = await Promise.all([hasBinary('nmap'), hasBinary('tshark')]);
    return sendJson(res, 200, { ok: true, service: 'netforge-cloud-scanner', nmap, tshark, time: new Date().toISOString() });
  }

  if (!authOk(req)) return sendJson(res, 401, { ok: false, error: 'Invalid scanner token.' });

  if (path === '/scan' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' }); }
    if (!body.consent) return sendJson(res, 400, { ok: false, error: 'Explicit consent is required.' });
    const modules = Array.isArray(body.modules) ? body.modules.filter((m) => ALLOWED_MODULES.has(m)) : [];
    if (!modules.length) return sendJson(res, 400, { ok: false, error: 'Select at least one module.' });
    const target = validateTarget(body.target);
    if (modules.some((m) => ['nmap', 'monitor', 'discovery'].includes(m)) && !target) {
      return sendJson(res, 400, { ok: false, error: 'A valid authorized target is required for the selected modules.' });
    }
    const duration = Math.min(Math.max(Number(body.duration) || 30, 5), MAX_DURATION);
    const ports = parsePorts(body.ports);
    const job = {
      id: 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      modules,
      target: target || '',
      ports,
      duration,
      intensity: String(body.intensity || 'safe'),
      status: 'queued',
      progress: 0,
      result: null,
      error: null,
      createdAt: new Date().toISOString(),
    };
    if (jobs.size >= MAX_JOBS) {
      // remove oldest finished
      for (const [k, v] of jobs) { if (v.status === 'completed' || v.status === 'failed') { jobs.delete(k); break; } }
    }
    jobs.set(job.id, job);
    // run async
    setImmediate(() => runJob(job).catch((e) => { job.status = 'failed'; job.error = e.message; job.progress = 100; }));
    return sendJson(res, 202, { ok: true, jobId: job.id, status: job.status });
  }

  const jobMatch = path.match(/^\/jobs\/([^/]+)$/);
  if (jobMatch && req.method === 'GET') {
    const job = jobs.get(jobMatch[1]);
    if (!job) return sendJson(res, 404, { ok: false, error: 'Job not found.' });
    return sendJson(res, 200, { ok: true, jobId: job.id, status: job.status, progress: job.progress, result: job.result, error: job.error });
  }

  const cancelMatch = path.match(/^\/jobs\/([^/]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const job = jobs.get(cancelMatch[1]);
    if (!job) return sendJson(res, 404, { ok: false, error: 'Job not found.' });
    job.status = 'cancelled';
    job.progress = 100;
    return sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
  }

  sendJson(res, 404, { ok: false, error: 'Not found.' });
});

server.listen(PORT, HOST, () => {
  console.log('NETFORGE Cloud Scanner listening on http://' + HOST + ':' + PORT);
  console.log('nmap/tshark availability checked per job.');
});
