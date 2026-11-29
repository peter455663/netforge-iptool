'use strict';

/* Pinned HTTP probing with real timing marks. The DNS answer is pinned to the exact
   address that passed the SSRF check, so a rebinding answer cannot redirect the request
   into an internal network. */

const http = require('node:http');
const https = require('node:https');
const http2 = require('node:http2');
const tls = require('node:tls');
const zlib = require('node:zlib');
const { resolvePublicTarget } = require('./ssrf');

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; NETFORGE/2.0; +https://netforge-iptool.vercel.app)',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function decodeBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    if (enc.includes('gzip') || enc.includes('x-gzip')) return zlib.gunzipSync(buf);
    if (enc.includes('deflate')) {
      try { return zlib.inflateSync(buf); } catch (_) { return zlib.inflateRawSync(buf); }
    }
  } catch (_) { return buf; }
  return buf;
}

function headerList(rawHeaders) {
  const out = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) out.push([rawHeaders[i], rawHeaders[i + 1]]);
  return out;
}

function headersObject(rawHeaders) {
  const obj = {};
  for (const [k, v] of headerList(rawHeaders)) {
    const key = k.toLowerCase();
    if (obj[key] === undefined) obj[key] = v;
    else if (Array.isArray(obj[key])) obj[key].push(v);
    else obj[key] = [obj[key], v];
  }
  return obj;
}

function getSetCookies(rawHeaders) {
  const out = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'set-cookie') out.push(rawHeaders[i + 1]);
  }
  return out;
}

/** One HTTP request to an already-validated target. */
function requestHop(target, opts) {
  const o = opts || {};
  const url = target.url;
  const isHttps = url.protocol === 'https:';
  const lib = isHttps ? https : http;
  const headers = Object.assign({}, DEFAULT_HEADERS, o.headers || {}, {
    Host: url.host,
  });
  if (!headers['Accept-Encoding'] && o.acceptEncoding !== false) headers['Accept-Encoding'] = 'gzip, br, deflate';

  return new Promise((resolve, reject) => {
    const marks = {};
    const t0 = process.hrtime.bigint();
    const mark = (name) => { if (marks[name] === undefined) marks[name] = Number(process.hrtime.bigint() - t0) / 1e6; };
    const req = lib.request({
      host: target.address,
      family: target.family,
      port: target.port,
      path: url.pathname + url.search,
      method: o.method || 'GET',
      headers,
      servername: isHttps ? target.hostname : undefined,
      rejectUnauthorized: o.rejectUnauthorized !== false,
      ALPNProtocols: o.alpn || ['http/1.1'],
      agent: false,
      timeout: o.timeout || 15000,
    }, (res) => {
      mark('ttfb');
      let size = 0;
      const chunks = [];
      let truncated = false;
      const max = o.maxBytes || 700 * 1024;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size <= max) chunks.push(chunk);
        else if (!truncated) {
          truncated = true;
          const keep = max - (size - chunk.length);
          if (keep > 0) chunks.push(chunk.slice(0, keep));
        }
      });
      res.on('end', () => {
        mark('end');
        const raw = Buffer.concat(chunks);
        const headersObj = headersObject(res.rawHeaders);
        const body = o.readBody === false ? null : decodeBody(raw, headersObj['content-encoding']);
        let cert = null;
        if (isHttps && res.socket && typeof res.socket.getPeerCertificate === 'function') {
          try {
            const c = res.socket.getPeerCertificate(true);
            cert = {
              subject: c.subject, issuer: c.issuer, validFrom: c.valid_from, validTo: c.valid_to,
              serial: c.serialNumber, fingerprint256: c.fingerprint256, san: c.subjectaltname || '',
              protocol: res.socket.getProtocol ? res.socket.getProtocol() : null,
              cipher: res.socket.getCipher ? res.socket.getCipher() : null,
            };
          } catch (_) {}
        }
        resolve({
          url: url.href,
          status: res.statusCode,
          statusText: res.statusMessage,
          httpVersion: res.httpVersion,
          headers: headersObj,
          headerList: headerList(res.rawHeaders),
          setCookies: getSetCookies(res.rawHeaders),
          body: body ? body.toString('utf8').slice(0, o.maxBodyChars || 400000) : null,
          headBase64: o.includeHead ? raw.slice(0, 65536).toString('base64') : undefined,
          rawBytes: size,
          bodyBytes: body ? body.length : 0,
          truncated,
          address: target.address,
          timings: {
            dnsMs: target.resolveMs || 0,
            connectMs: marks.connect !== undefined ? marks.connect : null,
            tlsMs: marks.tls !== undefined ? marks.tls : null,
            ttfbMs: marks.ttfb !== undefined ? marks.ttfb : null,
            totalMs: marks.end !== undefined ? marks.end : null,
          },
          cert,
        });
      });
      res.on('error', reject);
    });
    req.on('socket', (socket) => {
      mark('socket');
      if (socket.connecting) socket.once('connect', () => mark('connect'));
      else mark('connect');
      if (isHttps) socket.once('secureConnect', () => mark('tls'));
    });
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Request timed out after ' + ((o.timeout || 15000) / 1000).toFixed(0) + 's.'), { status: 504 }));
    });
    req.on('error', (err) => {
      const map = {
        ENOTFOUND: 'DNS lookup failed.',
        ECONNREFUSED: 'Connection refused by the target.',
        ECONNRESET: 'Connection reset by the target.',
        EHOSTUNREACH: 'Target host unreachable.',
        ETIMEDOUT: 'Connection timed out.',
      };
      const code = err.code && map[err.code] ? map[err.code] + ' (' + err.code + ')' : null;
      reject(Object.assign(new Error(code || err.message), { status: err.status || 502, code: err.code }));
    });
    if (o.body) req.write(o.body);
    req.end();
  });
}

/** Follow redirects manually, validating and pinning every hop. */
async function probeChain(rawUrl, opts) {
  const o = opts || {};
  const maxHops = o.maxHops || 8;
  const hops = [];
  let currentRaw = rawUrl;
  let method = o.method || 'GET';
  let body = o.body;
  for (let i = 0; i < maxHops; i++) {
    const t0 = Date.now();
    const target = await resolvePublicTarget(currentRaw, { defaultScheme: o.defaultScheme || 'https' });
    target.resolveMs = Date.now() - t0;
    const hop = await requestHop(target, Object.assign({}, o, { method, body, readBody: false }));
    hop.method = method;
    hop.hopIndex = i;
    hops.push(hop);
    const loc = hop.headers.location;
    if (hop.status >= 300 && hop.status < 400 && loc) {
      const next = new URL(loc, target.url).href;
      hops[hops.length - 1].redirectTo = next;
      currentRaw = next;
      if (hop.status === 303 || ((hop.status === 301 || hop.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; }
      continue;
    }
    // Final hop: re-request with body capture using the same pinned address.
    const final = await requestHop(target, Object.assign({}, o, { method, body }));
    final.method = method;
    final.hopIndex = i;
    final.timings.dnsMs = target.resolveMs;
    hops[hops.length - 1] = final;
    final.redirectTo = undefined;
    return { finalUrl: target.url.href, final: final, hops, request: { method, body: body ? String(body).slice(0, 200) : null } };
  }
  throw Object.assign(new Error('More than ' + maxHops + ' redirects. The chain looks circular.'), { status: 508 });
}

/** HEAD/GET a subresource without following redirects; returns timing and size. */
async function probeResource(rawUrl, opts) {
  const o = opts || {};
  const t0 = Date.now();
  const target = await resolvePublicTarget(rawUrl, { defaultScheme: 'https' });
  target.resolveMs = Date.now() - t0;
  const hop = await requestHop(target, {
    method: o.method || 'GET', timeout: o.timeout || 9000, maxBytes: o.maxBytes || 4096,
    readBody: false, headers: o.headers,
  });
  return {
    url: rawUrl, status: hop.status, type: hop.headers['content-type'] || '',
    bytes: hop.rawBytes, length: hop.headers['content-length'] || null,
    ttfbMs: hop.timings.ttfbMs, totalMs: hop.timings.totalMs,
    timings: hop.timings, cert: hop.cert, headers: hop.headers,
  };
}

/** HTTP/2 negotiation via ALPN. TLS 1.3 already proves ALPN h2 support. */
function checkHttp2(hostname, address, family, port) {
  return new Promise((resolve) => {
    const socket = tls.connect({
      host: address, family, servername: hostname, port: port || 443,
      ALPNProtocols: ['h2', 'http/1.1'], rejectUnauthorized: false, timeout: 8000,
    }, () => {
      const proto = socket.alpnProtocol || null;
      const protocol = socket.getProtocol();
      const cipher = socket.getCipher();
      socket.end();
      resolve({ negotiated: proto, http2: proto === 'h2', tlsVersion: protocol, cipher: cipher && cipher.name, alpn: proto });
    });
    socket.on('error', (err) => resolve({ negotiated: null, http2: false, error: err.message }));
    socket.on('timeout', () => { socket.destroy(); resolve({ negotiated: null, http2: false, error: 'TLS ALPN probe timed out.' }); });
  });
}

/** Send a raw HTTP/2 preface to confirm the server speaks h2. */
async function verifyHttp2Request(target, path) {
  return new Promise((resolve) => {
    const client = http2.connect(target.url.protocol + '//' + target.hostname + ':' + target.port, {
      rejectUnauthorized: false, timeout: 9000,
      createConnection: () => tls.connect({
        host: target.address, family: target.family, port: target.port,
        servername: target.hostname, ALPNProtocols: ['h2'], rejectUnauthorized: false,
      }),
    });
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; try { client.close(); } catch (_) {} resolve(value); } };
    client.on('error', (err) => finish({ supported: false, error: err.message }));
    client.on('connect', () => {
      const req = client.request({ ':path': path || '/', ':method': 'HEAD' });
      let status = null;
      const t0 = Date.now();
      req.on('response', (h) => { status = h[':status']; });
      req.on('end', () => finish({ supported: true, status, ms: Date.now() - t0 }));
      req.on('error', (err) => finish({ supported: false, error: err.message }));
      req.end();
    });
    setTimeout(() => finish({ supported: false, error: 'HTTP/2 probe timed out.' }), 9500);
  });
}

module.exports = { probeChain, requestHop, probeResource, checkHttp2, verifyHttp2Request, decodeBody };
