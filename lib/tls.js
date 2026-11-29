'use strict';

/* TLS inspection: certificate chain, negotiated parameters, version support,
   and certificate fingerprints. Uses Node's built-in TLS stack; no external service. */

const tls = require('node:tls');
const dns = require('node:dns').promises;
const crypto = require('node:crypto');

const ALG = {
  1: 'RSA/MD5', 2: 'RSA/SHA1', 4: 'RSA/MD5', 5: 'RSA/SHA1', 6: 'DSA/SHA1',
  8: 'RSA/SHA256', 10: 'RSA/SHA512', 13: 'ECDSA/P-256/SHA256', 14: 'ECDSA/P-384/SHA384',
  15: 'Ed25519', 16: 'Ed448',
};
const SIG_ALG = {
  '1.2.840.113549.1.1.11': 'RSA-SHA256', '1.2.840.113549.1.1.12': 'RSA-SHA384',
  '1.2.840.113549.1.1.13': 'RSA-SHA512', '1.2.840.113549.1.1.5': 'RSA-SHA1',
  '1.2.840.10045.4.3.2': 'ECDSA-SHA256', '1.2.840.10045.4.3.3': 'ECDSA-SHA384',
  '1.3.101.112': 'Ed25519',
};

function pemFromRaw(raw) {
  const b64 = Buffer.from(raw).toString('base64').replace(/(.{64})/g, '$1\n').trim();
  return '-----BEGIN CERTIFICATE-----\n' + b64 + '\n-----END CERTIFICATE-----\n';
}

function dateToIso(d) {
  if (!d) return null;
  const t = new Date(d);
  return isNaN(t.getTime()) ? null : t.toISOString();
}

function daysUntil(iso) {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

function chainOf(peer) {
  const chain = [];
  const seen = new Set();
  let c = peer;
  while (c && c.raw && !seen.has(c.fingerprint256 || c.serialNumber)) {
    seen.add(c.fingerprint256 || c.serialNumber);
    chain.push({
      subject: c.subject || {},
      issuer: c.issuer || {},
      subjectText: Object.entries(c.subject || {}).map(([k, v]) => k + '=' + v).join(', '),
      issuerText: Object.entries(c.issuer || {}).map(([k, v]) => k + '=' + v).join(', '),
      validFrom: dateToIso(c.valid_from),
      validTo: dateToIso(c.valid_to),
      serial: c.serialNumber || null,
      fingerprintSha1: c.fingerprint || null,
      fingerprintSha256: c.fingerprint256 || null,
      san: c.subjectaltname || null,
      isCA: Boolean(c.ca),
      selfSigned: (c.subject && c.issuer && JSON.stringify(c.subject) === JSON.stringify(c.issuer)) || false,
      pem: pemFromRaw(c.raw),
      der: Buffer.from(c.raw),
    });
    if (!c.issuerCertificate || c.issuerCertificate === c) break;
    c = c.issuerCertificate;
  }
  return chain;
}

function connectOnce(address, family, hostname, port, extra) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const socket = tls.connect(Object.assign({
      host: address, family, port: port || 443, servername: hostname,
      rejectUnauthorized: false, ALPNProtocols: ['h2', 'http/1.1'], timeout: 9000,
    }, extra || {}), () => {
      const peer = socket.getPeerCertificate(true);
      const chain = chainOf(peer);
      const cipher = socket.getCipher();
      const ephemeral = socket.getEphemeralKeyInfo && socket.getEphemeralKeyInfo();
      resolve({
        socket, ms: Date.now() - t0,
        protocol: socket.getProtocol(),
        alpn: socket.alpnProtocol || null,
        cipher: cipher ? { name: cipher.name, version: cipher.version, standardName: cipher.standardName } : null,
        ephemeral: ephemeral || null,
        authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
        chain,
      });
    });
    socket.on('error', (err) => reject(Object.assign(new Error(err.code ? err.code + ': ' + err.message : err.message), { code: err.code })));
    socket.on('timeout', () => { socket.destroy(); reject(new Error('TLS handshake timed out.')); });
  });
}

function hostMatchesCert(hostname, cert) {
  const names = String(cert.san || '').split(/,\s*/).map((s) => s.replace(/^DNS:/, '').trim());
  const cn = (cert.subject && cert.subject.CN) || '';
  const patterns = names.length ? names : [cn];
  return patterns.some((p) => {
    if (!p) return false;
    if (p === hostname) return true;
    if (p.startsWith('*.')) {
      const suffix = p.slice(2);
      const idx = hostname.indexOf('.');
      return idx > 0 && hostname.slice(idx + 1) === suffix;
    }
    return false;
  });
}

async function inspect(hostname, opts) {
  const o = opts || {};
  const port = o.port || 443;
  let address, family;
  try {
    const addrs = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!addrs.length) throw new Error('no addresses');
    address = addrs[0].address;
    family = addrs[0].family;
  } catch (e) {
    throw Object.assign(new Error('DNS lookup failed for ' + hostname + '.'), { status: 502 });
  }

  const info = await connectOnce(address, family, hostname, port);
  const leaf = info.chain[0] || null;
  let trusted = false;
  let trustError = null;
  try {
    const verify = await connectOnce(address, family, hostname, port, { rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
    trusted = true;
    verify.socket.destroy();
  } catch (e) {
    trustError = e.message;
  }
  info.socket.destroy();

  const now = Date.now();
  const expiry = leaf ? new Date(leaf.validTo).getTime() : null;
  const notBefore = leaf ? new Date(leaf.validFrom).getTime() : null;

  return {
    hostname, port, address, family,
    trusted,
    trustError,
    protocol: info.protocol,
    alpn: info.alpn,
    cipher: info.cipher,
    keyExchange: info.ephemeral,
    authorizationError: info.authorizationError,
    hostnameMatch: leaf ? hostMatchesCert(hostname, leaf) : null,
    leaf: leaf ? Object.assign({}, leaf, {
      der: undefined, pem: leaf.pem,
      daysRemaining: expiry ? Math.ceil((expiry - now) / 86400000) : null,
      expired: expiry ? expiry < now : null,
      notYetValid: notBefore ? notBefore > now : null,
      signatureAlgorithm: null,
    }) : null,
    chain: info.chain.map((c) => Object.assign({}, c, { der: undefined })),
    chainComplete: info.chain.length > 1 && info.chain[info.chain.length - 1].selfSigned,
    handshakeMs: info.ms,
    checkedAt: new Date().toISOString(),
    source: 'Direct TLS handshake to ' + hostname + ':' + port,
  };
}

/** Probe which TLS versions the endpoint accepts. */
async function probeVersions(hostname, opts) {
  const o = opts || {};
  const port = o.port || 443;
  const addrs = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addrs.length) throw Object.assign(new Error('DNS lookup failed for ' + hostname + '.'), { status: 502 });
  const address = addrs[0].address;
  const family = addrs[0].family;
  const versions = [
    { id: 'TLSv1', label: 'TLS 1.0', legacy: true },
    { id: 'TLSv1.1', label: 'TLS 1.1', legacy: true },
    { id: 'TLSv1.2', label: 'TLS 1.2', legacy: false },
    { id: 'TLSv1.3', label: 'TLS 1.3', legacy: false },
  ];
  const results = await Promise.all(versions.map(async (v) => {
    return new Promise((resolve) => {
      const opts2 = {
        host: address, family, port, servername: hostname, rejectUnauthorized: false,
        minVersion: v.id, maxVersion: v.id, timeout: 7000,
      };
      if (v.legacy) opts2.ciphers = 'DEFAULT@SECLEVEL=0';
      const started = Date.now();
      let done = false;
      const finish = (val) => { if (!done) { done = true; try { socket.destroy(); } catch (_) {} resolve(Object.assign({ version: v.id, label: v.label }, val)); } };
      const socket = tls.connect(opts2, () => {
        const cipher = socket.getCipher();
        finish({ supported: true, cipher: cipher && cipher.name, ms: Date.now() - started, protocol: socket.getProtocol() });
      });
      socket.on('error', (err) => finish({ supported: false, error: err.code || err.message }));
      socket.on('timeout', () => finish({ supported: false, error: 'TIMEOUT' }));
    });
  }));
  return {
    hostname, port, address, results,
    supported: results.filter((r) => r.supported).map((r) => r.label),
    deprecated: results.filter((r) => r.supported && (r.version === 'TLSv1' || r.version === 'TLSv1.1')).map((r) => r.label),
    note: 'Version support is measured by direct handshakes from the NETFORGE server. TLS 1.0/1.1 probing uses OpenSSL security level 0 locally.',
    checkedAt: new Date().toISOString(),
  };
}

function fingerprint(pem, algo) {
  const body = String(pem || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Buffer.from(body, 'base64');
  const name = (algo || 'sha256').toLowerCase();
  const hash = crypto.createHash(name).update(der).digest('hex').toUpperCase().replace(/(.{2})(?=.)/g, '$1:');
  return { algorithm: name.toUpperCase(), fingerprint: hash, bytes: der.length };
}

module.exports = { inspect, probeVersions, hostMatchesCert, fingerprint, chainOf, connectOnce, pemFromRaw, ALG, SIG_ALG };
