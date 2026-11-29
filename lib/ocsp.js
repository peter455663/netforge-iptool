'use strict';

/* Minimal DER reader/writer plus an OCSP (RFC 6960) client.
   Only SHA-1 CertID is generated, which every public responder still accepts. */

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { resolvePublicTarget } = require('./ssrf');
const { connectOnce } = require('./tls');

function tlv(buf, off) {
  if (off + 2 > buf.length) throw new Error('DER: truncated at ' + off);
  const tag = buf[off];
  let len = buf[off + 1];
  let header = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error('DER: unsupported length form');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off + 2 + i];
    header = 2 + n;
  }
  const start = off;
  const valueStart = start + header;
  const end = valueStart + len;
  if (end > buf.length) throw new Error('DER: element overruns buffer');
  return { tag, len, start, headerLen: header, valueStart, end, value: buf.subarray(valueStart, end), raw: buf.subarray(start, end) };
}

function children(buf, node) {
  const out = [];
  let off = node.valueStart;
  while (off < node.end) {
    const child = tlv(buf, off);
    out.push(child);
    off = child.end;
  }
  return out;
}

function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 255); v = Math.floor(v / 256); }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function der(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function seq(items) { return der(0x30, Buffer.concat(items)); }
function octet(buf) { return der(0x04, buf); }
function integerFromHex(hex) {
  let bytes = Buffer.from(String(hex).replace(/[^0-9a-f]/gi, ''), 'hex');
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  bytes = bytes.subarray(i);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return der(0x02, bytes);
}

/** Extract the OCSP responder URL (id-ad-ocsp 1.3.6.1.5.5.7.48.1) from a DER certificate. */
function findOcspUrl(derBuf) {
  const needle = Buffer.from('06082b06010505073001', 'hex');
  const idx = derBuf.indexOf(needle);
  if (idx < 0) return null;
  let off = idx + needle.length;
  try {
    const node = tlv(derBuf, off);
    if (node.tag !== 0x86) return null;
    return node.value.toString('utf8').replace(/\0/g, '').trim();
  } catch (_) { return null; }
}

/** Parse the fields needed for OCSP from an X.509 DER certificate. */
function parseCertificate(derBuf) {
  const root = tlv(derBuf, 0);
  const [tbs, sigAlg, signature] = children(derBuf, root);
  const tbsChildren = children(derBuf, tbs);
  let i = 0;
  if (tbsChildren[0] && tbsChildren[0].tag === 0xa0) i = 1;
  const serial = tbsChildren[i];
  const issuer = tbsChildren[i + 2];
  const validity = tbsChildren[i + 3];
  const subject = tbsChildren[i + 4];
  const spki = tbsChildren[i + 5];
  const serialHex = serial.value.toString('hex');
  return {
    serialHex,
    serialDecimal: BigInt('0x' + (serialHex || '0')).toString(),
    issuerDer: derBuf.subarray(issuer.start, issuer.end),
    subjectDer: derBuf.subarray(subject.start, subject.end),
    spkiDer: derBuf.subarray(spki.start, spki.end),
    sigAlgOid: null,
    tbsDer: derBuf.subarray(tbs.start, tbs.end),
    signature: signature.value,
    validityDer: validity,
  };
}

function buildRequest(cert, issuerDer) {
  const issuerParsed = parseCertificate(issuerDer);
  const nameHash = crypto.createHash('sha1').update(issuerParsed.subjectDer).digest();
  const spkiChildren = children(issuerParsed.spkiDer, tlv(issuerParsed.spkiDer, 0));
  const bitString = spkiChildren[1];
  const keyBytes = bitString.value.subarray(1); // strip unused-bits octet
  const keyHash = crypto.createHash('sha1').update(keyBytes).digest();
  const certId = seq([
    seq([Buffer.from('06052b0e03021a', 'hex'), Buffer.from('0500', 'hex')]), // sha1, NULL
    octet(nameHash),
    octet(keyHash),
    integerFromHex(cert.serialHex),
  ]);
  const request = seq([certId]);
  return seq([seq([seq([request])])]);
}

function generalized(node) {
  const raw = node.value.toString('ascii');
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
  if (!m) return raw;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toISOString();
}

const REASONS = { 0: 'unspecified', 1: 'keyCompromise', 2: 'cACompromise', 3: 'affiliationChanged', 4: 'superseded', 5: 'cessationOfOperation', 6: 'certificateHold', 8: 'removeFromCRL', 9: 'privilegeWithdrawn', 10: 'aACompromise' };

function parseResponse(buf) {
  const root = tlv(buf, 0);
  const top = children(buf, root);
  const statusCode = top[0] ? top[0].value[0] : 255;
  const names = ['successful', 'malformedRequest', 'internalError', 'tryLater', 'signatureRequired', 'unauthorized'];
  if (statusCode !== 0) {
    return { ok: false, statusCode, statusText: names[statusCode] || 'unknown', note: 'The responder returned an OCSP error status.' };
  }
  const responseBytesWrap = top[1];
  if (!responseBytesWrap) throw new Error('OCSP response has no responseBytes.');
  const responseBytes = children(buf, responseBytesWrap)[0];
  const rbChildren = children(buf, responseBytes);
  const basicDer = rbChildren[1].value;
  const basic = tlv(basicDer, 0);
  const basicChildren = children(basicDer, basic);
  const tbs = basicChildren[0];
  const tbsChildren = children(basicDer, tbs);
  let idx = 0;
  if (tbsChildren[idx] && tbsChildren[idx].tag === 0xa0) idx++;
  idx++; // responderID
  const producedAtNode = tbsChildren[idx++];
  const responsesNode = tbsChildren[idx];
  if (!responsesNode) throw new Error('OCSP response contains no SingleResponse.');
  const singles = children(basicDer, responsesNode);
  const parsed = singles.map((single) => {
    const parts = children(basicDer, single);
    const statusNode = parts[1];
    let status = 'unknown';
    if (statusNode.tag === 0x80) status = 'good';
    else if (statusNode.tag === 0xa1) status = 'revoked';
    else if (statusNode.tag === 0x82) status = 'unknown';
    let revokedAt = null;
    let reason = null;
    if (status === 'revoked') {
      const rc = children(basicDer, statusNode);
      if (rc[0]) revokedAt = generalized(rc[0]);
      if (rc[1]) reason = REASONS[rc[1].value[0]] || 'reason ' + rc[1].value[0];
    }
    const thisUpdate = parts[2] ? generalized(parts[2]) : null;
    const nextUpdate = parts[3] && parts[3].tag === 0x18 ? generalized(parts[3]) : null;
    return { status, revokedAt, reason, thisUpdate, nextUpdate };
  });
  const first = parsed[0] || {};
  return {
    ok: true, statusCode, statusText: 'successful',
    status: first.status, revokedAt: first.revokedAt || null, reason: first.reason || null,
    thisUpdate: first.thisUpdate || null, nextUpdate: first.nextUpdate || null,
    producedAt: producedAtNode ? generalized(producedAtNode) : null,
    responses: parsed,
    responseBytes: basicDer.length,
  };
}

function postBinary(target, body, headers, timeout) {
  return new Promise((resolve, reject) => {
    const lib = target.url.protocol === 'https:' ? https : http;
    const req = lib.request({
      host: target.address, family: target.family, port: target.port,
      path: target.url.pathname + target.url.search,
      method: 'POST',
      headers: Object.assign({ Host: target.url.host, 'Content-Type': 'application/ocsp-request', 'Accept': 'application/ocsp-response' }, headers || {}),
      servername: target.url.protocol === 'https:' ? target.hostname : undefined,
      rejectUnauthorized: true,
      timeout: timeout || 9000,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size < 512 * 1024) chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('OCSP responder timed out.')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function check(hostname, opts) {
  const o = opts || {};
  const port = o.port || 443;
  const dns = require('node:dns').promises;
  const addrs = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addrs.length) throw Object.assign(new Error('DNS lookup failed for ' + hostname + '.'), { status: 502 });
  const info = await connectOnce(addrs[0].address, addrs[0].family, hostname, port);
  info.socket.destroy();
  const leaf = info.chain[0];
  const issuer = info.chain[1];
  if (!leaf) throw new Error('No certificate returned by ' + hostname + '.');
  if (!issuer) {
    return { hostname, available: false, reason: 'The server did not send an issuer certificate, so an OCSP CertID cannot be built.', checkedAt: new Date().toISOString() };
  }
  const leafParsed = parseCertificate(leaf.der);
  const issuerParsed = parseCertificate(issuer.der);
  const ocspUrl = findOcspUrl(leaf.der);
  if (!ocspUrl) {
    return { hostname, available: false, reason: 'This certificate has no OCSP responder URL (AIA id-ad-ocsp). The CA may use CRLs or short-lived certificates.', checkedAt: new Date().toISOString() };
  }
  const requestDer = buildRequest(leafParsed, issuer.der);
  let target;
  try { target = await resolvePublicTarget(ocspUrl, { protocols: ['http:', 'https:'] }); }
  catch (e) {
    return { hostname, available: false, ocspUrl, reason: 'Responder URL was rejected by the safety check: ' + e.message, checkedAt: new Date().toISOString() };
  }

  let raw = null;
  let transport = 'POST';
  let transportError = null;
  try {
    raw = await postBinary(target, requestDer, null, 9000);
  } catch (e) { transportError = e.message; }
  if ((!raw || raw.status !== 200) && o.allowGetFallback !== false) {
    try {
      const encoded = requestDer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const getTarget = await resolvePublicTarget(ocspUrl.replace(/\/$/, '') + '/' + encoded, { protocols: ['http:', 'https:'] });
      const res = await new Promise((resolve, reject) => {
        const lib = getTarget.url.protocol === 'https:' ? https : http;
        const req = lib.request({
          host: getTarget.address, family: getTarget.family, port: getTarget.port,
          path: getTarget.url.pathname + getTarget.url.search, method: 'GET',
          headers: { Host: getTarget.url.host, Accept: 'application/ocsp-response' },
          servername: getTarget.url.protocol === 'https:' ? getTarget.url.hostname : undefined,
          timeout: 9000,
        }, (r) => {
          const chunks = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
        });
        req.on('timeout', () => req.destroy(new Error('OCSP GET timed out.')));
        req.on('error', reject);
        req.end();
      });
      if (res.status === 200) { raw = res; transport = 'GET'; }
      else transportError = transportError || 'Responder answered HTTP ' + res.status + ' to POST.';
      if (!raw) raw = res;
    } catch (e) { transportError = transportError || e.message; }
  }
  if (!raw || raw.status !== 200) {
    return {
      hostname, available: false, ocspUrl, transport, requestBytes: requestDer.length,
      reason: 'OCSP responder did not return a usable response' + (transportError ? ': ' + transportError : '.'),
      checkedAt: new Date().toISOString(),
    };
  }
  let parsed;
  try { parsed = parseResponse(raw.body); }
  catch (e) {
    return {
      hostname, available: false, ocspUrl, transport, requestBytes: requestDer.length,
      reason: 'Could not parse the OCSP response: ' + e.message,
      checkedAt: new Date().toISOString(),
    };
  }
  return Object.assign({
    hostname, available: true, ocspUrl, transport,
    responderHost: target.hostname,
    contentType: raw.headers['content-type'] || null,
    requestBytes: requestDer.length,
    signatureNote: 'Status is read from the CA responder response; the responder signature is not independently verified by NETFORGE.',
    checkedAt: new Date().toISOString(),
  }, parsed);
}

module.exports = { tlv, children, parseCertificate, findOcspUrl, buildRequest, parseResponse, check, derLen, seq };
