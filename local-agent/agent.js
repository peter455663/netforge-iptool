'use strict';

const http = require('node:http');
const { spawn, execSync } = require('node:child_process');
const os = require('node:os');
const net = require('node:net');
const dns = require('node:dns').promises;

const PORT = Number(process.env.NETFORGE_AGENT_PORT || 7733);
const HOST = '127.0.0.1';
const TOKEN = process.env.NETFORGE_AGENT_TOKEN || ('nf_' + require('node:crypto').randomBytes(16).toString('hex'));
const ALLOWED_ORIGINS = (process.env.NETFORGE_ALLOWED_ORIGINS || 'https://netforge-iptool.vercel.app,http://localhost:3000,http://127.0.0.1:3000').split(',').map((s) => s.trim()).filter(Boolean);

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

function originOk(req) {
  const origin = req.headers.origin || '';
  if (!origin) return true; // non-browser / same-origin direct calls
  return ALLOWED_ORIGINS.includes(origin);
}

function authOk(req) {
  const supplied = req.headers['x-netforge-token'] || '';
  return supplied && supplied === TOKEN;
}

function hasBinary(bin) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const p = spawn(cmd, [bin], { stdio: 'ignore' });
    p.on('close', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

// Default install locations, for tools that are installed but not on PATH.
const BIN_FALLBACKS = {
  nmap: process.platform === 'win32'
    ? ['C:\\Program Files (x86)\\Nmap\\nmap.exe', 'C:\\Program Files\\Nmap\\nmap.exe']
    : ['/usr/bin/nmap', '/usr/local/bin/nmap'],
  tshark: process.platform === 'win32'
    ? ['C:\\Program Files\\Wireshark\\tshark.exe', 'C:\\Program Files (x86)\\Wireshark\\tshark.exe']
    : ['/usr/bin/tshark', '/usr/local/bin/tshark'],
};

// Returns the command to use (name on PATH, or a full path), or null when missing.
async function resolveBinary(bin) {
  if (await hasBinary(bin)) return bin;
  for (const candidate of BIN_FALLBACKS[bin] || []) {
    try {
      if (require('node:fs').existsSync(candidate)) return candidate;
    } catch (_) {}
  }
  return null;
}

function runCmd(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = '', stderr = '';
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const t = setTimeout(() => { try { child.kill(); } catch (_) {} }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, stdout, stderr }); });
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, stdout, stderr: e.message }); });
  });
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

async function wifiInfo() {
  const info = { platform: process.platform, ssid: null, encryption: null, channel: null, signal: null, gateway: null, dns: null, raw: '' };
  try {
    if (process.platform === 'win32') {
      const r = await runCmd('netsh', ['wlan', 'show', 'interfaces'], 10000);
      info.raw = r.stdout;
      const m = (k) => { const re = new RegExp('^\\s*' + k + '\\s*:\\s*(.+)', 'im'); const mm = r.stdout.match(re); return mm ? mm[1].trim() : null; };
      info.ssid = m('SSID');
      info.encryption = m('Authentication') || m('Cipher');
      info.channel = m('Channel');
      info.signal = m('Signal');
    } else if (process.platform === 'linux') {
      const r = await runCmd('nmcli', ['-t', '-f', 'ACTIVE,SSID,SECURITY,CHAN,SIGNAL', 'dev', 'wifi'], 10000);
      info.raw = r.stdout;
      const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('yes:'));
      if (line) {
        const parts = line.split(':');
        info.ssid = parts[1] || null;
        info.encryption = parts[2] || null;
        info.channel = parts[3] || null;
        info.signal = parts[4] || null;
      }
    }
  } catch (e) { info.error = e.message; }
  // gateway + dns
  try {
    const gw = (os.networkInterfaces());
    const nets = Object.values(gw).flat().filter((i) => i && !i.internal && i.family === 'IPv4');
    if (nets.length) info.localIp = nets[0].address;
    info.gateway = await defaultGateway();
    info.dns = (await dns.getServers()) || [];
  } catch (e) { info.error = (info.error ? info.error + '; ' : '') + e.message; }
  return info;
}

async function defaultGateway() {
  try {
    if (process.platform === 'win32') {
      const r = await runCmd('route', ['print', '0.0.0.0'], 10000);
      const m = r.stdout.match(/0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)/);
      return m ? m[1] : null;
    }
    const r = await runCmd('ip', ['route'], 10000);
    const m = r.stdout.match(/default via (\d+\.\d+\.\d+\.\d+)/);
    return m ? m[1] : null;
  } catch (_) { return null; }
}

function arpDevices() {
  const devices = [];
  try {
    const out = execSync(process.platform === 'win32' ? 'arp -a' : 'arp -n', { encoding: 'utf8', timeout: 10000 });
    const re = /(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F:-]{11,17})/g;
    let m;
    while ((m = re.exec(out)) !== null) {
      devices.push({ ip: m[1], mac: m[2].toUpperCase().replace(/-/g, ':') });
    }
  } catch (_) {}
  return devices;
}

async function tcpCheck(host, port, timeout) {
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

async function runJob(job) {
  job.status = 'running';
  job.progress = 5;
  const result = { environment: 'local', modules: {}, durationSec: 0, recommendations: [], ok: true };
  const started = Date.now();
  const mods = job.modules;

  try {
    if (mods.includes('wifi')) {
      job.progress = 12;
      const w = await wifiInfo();
      const outdated = w.encryption && /WEP|WPA\b(?!2|3)|TKIP/i.test(w.encryption);
      result.modules.wifi = Object.assign({}, w, {
        outdatedEncryption: Boolean(outdated),
        recommendations: outdated ? ['Upgrade to WPA2 or WPA3. WEP/WPA-TKIP are deprecated.'] : ['Encryption looks acceptable. Keep firmware updated.'],
      });
    }

    if (mods.includes('discovery')) {
      job.progress = 28;
      const devices = arpDevices();
      result.modules.discovery = { devices, count: devices.length, source: 'ARP cache' };
    }

    if (mods.includes('nmap')) {
      job.progress = 45;
      const ports = job.ports.length ? job.ports : [80, 443];
      const nmapPath = await resolveBinary('nmap');
      if (!nmapPath) {
        result.modules.nmap = { available: false, error: 'nmap is not installed. Run the NETFORGE installer again or install Nmap from nmap.org.', ports };
      } else {
        const args = ['-sT', '-Pn', '-n', '--open', '-p', ports.join(','), '-oG', '-', job.target || '127.0.0.1'];
        const r = await runCmd(nmapPath, args, Math.min(job.duration * 1000, 120000));
        // parse grepable
        const parsedPorts = [];
        let host = null;
        for (const line of r.stdout.split(/\r?\n/)) {
          const hm = line.match(/^Host:\s+(\S+)/); if (hm) host = hm[1];
          const pm = line.match(/Ports:\s*(.*)/);
          if (pm) for (const seg of pm[1].split(/,\s*/)) {
            const m = seg.match(/^(\d+)\/(open|closed|filtered)\/([^/]*)/);
            if (m) parsedPorts.push({ port: Number(m[1]), state: m[2], protocol: m[3] });
          }
        }
        result.modules.nmap = { available: true, binary: nmapPath, target: job.target, ports, raw: r.stdout.slice(0, 20000), stderr: r.stderr.slice(0, 4000), parsed: { host, ports: parsedPorts } };
      }
    }

    if (mods.includes('traffic')) {
      job.progress = 65;
      const tsharkPath = await resolveBinary('tshark');
      if (!tsharkPath) {
        result.modules.traffic = { available: false, error: 'tshark is not installed. Run the NETFORGE installer again or install Wireshark from wireshark.org.' };
      } else {
        const iface = process.env.CAPTURE_INTERFACE || '';
        const args = [];
        if (iface) args.push('-i', iface);
        args.push('-a', 'duration:' + Math.min(job.duration, 20), '-q', '-z', 'io,phs');
        const r = await runCmd(tsharkPath, args, (Math.min(job.duration, 20) + 10) * 1000);
        result.modules.traffic = { available: true, binary: tsharkPath, interface: iface || 'default', raw: r.stdout.slice(0, 40000), stderr: r.stderr.slice(0, 4000), exitCode: r.code };
      }
    }

    if (mods.includes('monitor')) {
      job.progress = 80;
      const ports = (job.ports && job.ports.length) ? job.ports.slice(0, 8) : [80, 443];
      const target = job.target || '127.0.0.1';
      const checks = [];
      for (const p of ports) checks.push(await tcpCheck(target, p, 2000));
      result.modules.monitor = { target, checks, lastSeen: new Date().toISOString() };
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

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-NETFORGE-Token');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url || '/', 'http://agent.local');
  const path = url.pathname;

  if (!originOk(req)) { sendJson(res, 403, { ok: false, error: 'Origin not allowed.' }); return; }

  if (path === '/health') {
    const [nmapPath, tsharkPath] = await Promise.all([resolveBinary('nmap'), resolveBinary('tshark')]);
    return sendJson(res, 200, {
      ok: true,
      service: 'netforge-local-agent',
      version: '1.1.0',
      nmap: Boolean(nmapPath),
      tshark: Boolean(tsharkPath),
      paths: { nmap: nmapPath, tshark: tsharkPath },
      platform: process.platform,
      time: new Date().toISOString(),
    });
  }

  // all other endpoints require token
  if (!authOk(req)) { sendJson(res, 401, { ok: false, error: 'Invalid or missing agent token.' }); return; }

  if (path === '/scan' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' }); }
    if (!body.consent) return sendJson(res, 400, { ok: false, error: 'Explicit consent is required.' });
    const modules = Array.isArray(body.modules) ? body.modules.filter((m) => ALLOWED_MODULES.has(m)) : [];
    if (!modules.length) return sendJson(res, 400, { ok: false, error: 'Select at least one module.' });
    const job = {
      id: 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      modules,
      target: String(body.target || '').trim(),
      ports: parsePorts(body.ports),
      duration: Math.min(Math.max(Number(body.duration) || 30, 5), 300),
      intensity: String(body.intensity || 'safe'),
      status: 'queued',
      progress: 0,
      result: null,
      error: null,
      createdAt: new Date().toISOString(),
    };
    jobs.set(job.id, job);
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
  console.log('NETFORGE Local Agent listening on http://' + HOST + ':' + PORT);
  console.log('Token: ' + TOKEN);
  console.log('Allowed origins: ' + ALLOWED_ORIGINS.join(', '));
  console.log('Keep this window open while using NETFORGE.');
});
