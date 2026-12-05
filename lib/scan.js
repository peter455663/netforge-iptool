'use strict';

/* NETFORGE — attachment malware scan.
   Two layers:
     1. Local checks that need no service: the EICAR test signature and an
        executable hidden inside an otherwise valid image (polyglot file).
     2. VirusTotal when VT_API_KEY is configured: the SHA-256 is looked up
        first (repeat uploads cost no quota), unknown files are submitted and
        the analysis is polled briefly because serverless functions are short.
   Every result is one of 'clean', 'infected' or 'unknown'. A caller must never
   publish an infected file, and should send an unknown scan to the review
   queue instead of publishing it. */

const crypto = require('crypto');

const VT_DEFAULT_BASE = 'https://www.virustotal.com';
const LOOKUP_TIMEOUT_MS = 6000;
const UPLOAD_TIMEOUT_MS = 8000;
const POLL_TIMEOUT_MS = 5000;
const POLL_DELAYS_MS = [600, 1400];
const CACHE_LIMIT = 500;

/* The official EICAR antivirus test string — harmless, but every engine and
   every sane upload path treats it as malware. */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const cache = new Map();

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function remember(hash, result) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(hash, result);
}

/* Any MZ header whose e_lfanew really points at a PE signature, or an ELF
   header, that is not at offset 0 of the file. Images are never executable. */
function embeddedExecutable(buffer) {
  if (!buffer || buffer.length < 64) return null;
  const elf = buffer.indexOf(Buffer.from([0x7f, 0x45, 0x4c, 0x46]), 1);
  if (elf > 0) return { kind: 'ELF executable', offset: elf };
  for (let i = buffer.indexOf('MZ', 1); i !== -1 && i + 64 < buffer.length; i = buffer.indexOf('MZ', i + 1)) {
    const eLfanew = buffer.readUInt32LE(i + 0x3c);
    if (eLfanew < 0x40 || i + eLfanew + 4 > buffer.length) continue;
    if (buffer.subarray(i + eLfanew, i + eLfanew + 4).equals(Buffer.from('PE\u0000\u0000', 'latin1'))) {
      return { kind: 'Windows executable', offset: i };
    }
  }
  return null;
}

function localScan(buffer) {
  const text = buffer.toString('latin1');
  if (text.includes(EICAR)) {
    return { verdict: 'infected', engine: 'eicar', detail: 'EICAR antivirus test file' };
  }
  const exe = embeddedExecutable(buffer);
  if (exe) {
    return { verdict: 'infected', engine: 'embedded-binary', detail: exe.kind + ' hidden at byte ' + exe.offset };
  }
  return null;
}

function vtBase() {
  return String(process.env.VT_API_BASE || VT_DEFAULT_BASE).replace(/\/+$/, '');
}

async function vtFetch(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, Object.assign({ signal: controller.signal }, options));
  } finally {
    clearTimeout(timer);
  }
}

function verdictFromStats(stats, extra) {
  const malicious = Number(stats.malicious || 0);
  const suspicious = Number(stats.suspicious || 0);
  const total = malicious + suspicious + Number(stats.harmless || 0) +
    Number(stats.undetected || 0) + Number(stats.timeout || 0);
  if (malicious > 0 || suspicious > 2) {
    return {
      verdict: 'infected',
      engine: 'virustotal',
      detail: malicious + ' engine(s) flagged it' + (extra ? ' — ' + extra : ''),
      stats: { malicious, suspicious, total },
    };
  }
  return {
    verdict: 'clean',
    engine: 'virustotal',
    detail: 'No engine flagged it (' + total + ' checked)',
    stats: { malicious, suspicious, total },
  };
}

function multipartBody(filename, mime, buffer) {
  const boundary = '----netforge' + crypto.randomBytes(12).toString('hex');
  const safe = String(filename || 'image').replace(/["\r\n]/g, '_');
  const head = Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="file"; filename="' + safe + '"\r\n' +
    'Content-Type: ' + (mime || 'application/octet-stream') + '\r\n\r\n',
    'utf8'
  );
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n', 'utf8');
  return { boundary, body: Buffer.concat([head, buffer, tail]) };
}

function vtHeaders() {
  return { 'x-apikey': process.env.VT_API_KEY, 'accept': 'application/json' };
}

async function vtLookup(hash) {
  const res = await vtFetch(vtBase() + '/api/v3/files/' + hash, { headers: vtHeaders() }, LOOKUP_TIMEOUT_MS);
  if (res.status === 404) return { known: false };
  if (!res.ok) throw new Error('VirusTotal lookup failed (HTTP ' + res.status + ')');
  const json = await res.json();
  const stats = (json && json.data && json.data.attributes && json.data.attributes.last_analysis_stats) || null;
  if (!stats) return { known: false };
  return { known: true, result: verdictFromStats(stats) };
}

async function vtSubmit(buffer, filename, mime) {
  const withKey = process.env.VT_API_KEY && process.env.VT_API_KEY.length > 0;
  if (!withKey) return { configured: false };
  const form = multipartBody(filename, mime, buffer);
  const res = await vtFetch(vtBase() + '/api/v3/files', {
    method: 'POST',
    headers: Object.assign(vtHeaders(), { 'content-type': 'multipart/form-data; boundary=' + form.boundary }),
    body: form.body,
  }, UPLOAD_TIMEOUT_MS);
  if (!res.ok) throw new Error('VirusTotal upload failed (HTTP ' + res.status + ')');
  const json = await res.json();
  const id = json && json.data && json.data.id;
  if (!id) throw new Error('VirusTotal did not return an analysis id.');
  return { id };
}

async function vtPoll(analysisId) {
  for (const delay of POLL_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const res = await vtFetch(vtBase() + '/api/v3/analyses/' + analysisId, { headers: vtHeaders() }, POLL_TIMEOUT_MS);
    if (!res.ok) continue;
    const json = await res.json();
    const attrs = (json && json.data && json.data.attributes) || {};
    if (attrs.status === 'completed' && attrs.stats) return verdictFromStats(attrs.stats);
  }
  return null;
}

/**
 * @param {Buffer} buffer
 * @param {string} filename
 * @param {string} [mime]
 * @returns {Promise<{verdict:'clean'|'infected'|'unknown', engine:string, detail:string, configured:boolean, sha256:string, stats?:object}>}
 */
async function scan(buffer, filename, mime) {
  const hash = sha256(buffer || Buffer.alloc(0));
  const local = localScan(buffer || Buffer.alloc(0));
  if (local) return Object.assign({ configured: Boolean(process.env.VT_API_KEY), sha256: hash }, local);

  const cached = cache.get(hash);
  if (cached) return Object.assign({}, cached, { sha256: hash, cached: true });

  const configured = Boolean(process.env.VT_API_KEY);
  if (!configured) {
    return { verdict: 'clean', engine: 'local', detail: 'No VT_API_KEY: only the built-in checks ran.', configured: false, sha256: hash };
  }

  try {
    const lookup = await vtLookup(hash);
    let result = lookup.known ? lookup.result : null;
    if (!result) {
      const submitted = await vtSubmit(buffer, filename, mime);
      result = submitted.id ? await vtPoll(submitted.id) : null;
    }
    if (!result) {
      return { verdict: 'unknown', engine: 'virustotal', detail: 'The scan is still running; the file was not published yet.', configured: true, sha256: hash };
    }
    const out = Object.assign({ configured: true, sha256: hash }, result);
    remember(hash, out);
    return out;
  } catch (err) {
    return {
      verdict: 'unknown',
      engine: 'virustotal',
      detail: String((err && err.message) || 'The virus scan service is unavailable.').slice(0, 160),
      configured: true,
      sha256: hash,
    };
  }
}

module.exports = { scan, localScan, embeddedExecutable, EICAR, sha256 };
