'use strict';

/* DNS over HTTPS layer. Resolvers are public, keyless and documented:
   Google Public DNS (dns.google) and Cloudflare 1.1.1.1 (DoH JSON). */

const { httpFetch } = require('./http');

const TYPE_BY_NAME = {
  A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28,
  SRV: 33, DS: 43, RRSIG: 46, NSEC: 47, DNSKEY: 48, TLSA: 52, CAA: 257,
  HTTPS: 65, SVCB: 64, SPF: 99, NAPTR: 35,
};
const NAME_BY_TYPE = Object.fromEntries(Object.entries(TYPE_BY_NAME).map(([k, v]) => [v, k]));

const RCODES = {
  0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED',
  6: 'YXDOMAIN', 7: 'YXRRSET', 8: 'NXRRSET', 9: 'NOTAUTH', 10: 'NOTZONE',
  16: 'BADVERS', 23: 'BADCOOKIE',
};

const RESOLVERS = {
  google: { id: 'google', name: 'Google Public DNS', url: 'https://dns.google/resolve', note: '8.8.8.8 · DoH JSON' },
  cloudflare: { id: 'cloudflare', name: 'Cloudflare 1.1.1.1', url: 'https://cloudflare-dns.com/dns-query', note: '1.1.1.1 · DoH JSON' },
  adguard: { id: 'adguard', name: 'AdGuard DNS', url: 'https://dns.adguard-dns.com/resolve', note: '94.140.14.14 · DoH JSON' },
};

function typeNumber(type) {
  const t = String(type || 'A').toUpperCase();
  return TYPE_BY_NAME[t] || (/^\d+$/.test(t) ? Number(t) : 1);
}

function rcodesText(code) {
  return RCODES[code] || 'RCODE_' + code;
}

function normalizeRecord(rec) {
  return {
    name: rec.name,
    type: NAME_BY_TYPE[rec.type] || String(rec.type),
    typeCode: rec.type,
    ttl: rec.TTL !== undefined ? rec.TTL : null,
    data: rec.data,
  };
}

function parseDnskey(data) {
  const bits = String(data || '').trim().split(/\s+/);
  if (bits.length < 4) return { raw: data };
  const flags = Number(bits[0]);
  const algorithm = Number(bits[2]);
  const pub = bits.slice(3).join('');
  let tag = 0;
  try {
    const header = Buffer.from([(flags >> 8) & 255, flags & 255, Number(bits[1]) & 255, algorithm & 255]);
    const key = Buffer.from(pub.replace(/\s+/g, ''), 'base64');
    const rdata = Buffer.concat([header, key]);
    for (let i = 0; i < rdata.length; i += 2) {
      tag += (rdata[i] << 8) + (i + 1 < rdata.length ? rdata[i + 1] : 0);
      tag += (tag & 0xffff0000) >> 16;
      tag &= 0xffff;
    }
  } catch (_) { tag = null; }
  return {
    flags, keyTag: tag, algorithm,
    algorithmName: { 8: 'RSASHA256', 10: 'RSASHA512', 13: 'ECDSAP256SHA256', 14: 'ECDSAP384SHA384', 15: 'ED25519', 5: 'RSASHA1', 7: 'RSASHA1-NSEC3-SHA1' }[algorithm] || 'algorithm ' + algorithm,
    ksk: (flags & 257) === 257, zsk: (flags & 256) === 256,
  };
}

function parseCaa(data) {
  const m = /^(\d+)\s+(\S+)\s+"?([^"]*)"?$/.exec(String(data || '').trim());
  if (!m) return { raw: data };
  return { flags: Number(m[1]), tag: m[2].toLowerCase(), value: m[3], raw: data };
}

function parseMx(data) {
  const m = /^(\d+)\s+(.+)$/.exec(String(data || '').trim());
  return m ? { preference: Number(m[1]), exchange: m[2].replace(/\.$/, '') } : { raw: data };
}

function parseSrv(data) {
  const m = /^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(String(data || '').trim());
  return m ? { priority: Number(m[1]), weight: Number(m[2]), port: Number(m[3]), target: m[4].replace(/\.$/, '') } : { raw: data };
}

function parseSoa(data) {
  const bits = String(data || '').trim().split(/\s+/);
  if (bits.length < 7) return { raw: data };
  return {
    mname: bits[0].replace(/\.$/, ''), rname: bits[1].replace(/\.$/, ''),
    serial: Number(bits[2]), refresh: Number(bits[3]), retry: Number(bits[4]),
    expire: Number(bits[5]), minimum: Number(bits[6]),
  };
}

function extraFor(type, data) {
  switch (String(type).toUpperCase()) {
    case 'DNSKEY': return parseDnskey(data);
    case 'CAA': return parseCaa(data);
    case 'MX': return parseMx(data);
    case 'SRV': return parseSrv(data);
    case 'SOA': return parseSoa(data);
    case 'DS': {
      const b = String(data || '').trim().split(/\s+/);
      return b.length >= 4 ? { keyTag: Number(b[0]), algorithm: Number(b[1]), digestType: Number(b[2]), digest: b.slice(3).join('') } : { raw: data };
    }
    default: return null;
  }
}

async function query(name, type, opts) {
  const o = opts || {};
  const resolver = RESOLVERS[o.resolver] || RESOLVERS.google;
  const t = String(type || 'A').toUpperCase();
  const url = resolver.url + '?name=' + encodeURIComponent(name) + '&type=' + encodeURIComponent(t) + (o.dnssec ? '&do=1' : '') + (o.nocache ? '&cd=1' : '');
  const started = Date.now();
  const r = await httpFetch(url, {
    timeout: o.timeout || 9000,
    headers: { Accept: 'application/dns-json' },
    json: true,
    maxBytes: 512 * 1024,
  });
  const j = r.json || {};
  const answer = (j.Answer || []).map((x) => Object.assign(normalizeRecord(x), { extra: extraFor(t, x.data) }));
  const authority = (j.Authority || []).map(normalizeRecord);
  const additional = (j.Additional || []).map(normalizeRecord);
  const status = Number(j.Status || 0);
  return {
    resolver: resolver.id,
    resolverName: resolver.name,
    resolverNote: resolver.note,
    query: { name, type: t, typeCode: typeNumber(t) },
    status,
    statusText: rcodesText(status),
    flags: {
      authoritative: Boolean(j.AA), truncated: Boolean(j.TC), recursionDesired: Boolean(j.RD),
      recursionAvailable: Boolean(j.RA), authenticatedData: Boolean(j.AD), checkingDisabled: Boolean(j.CD),
    },
    dnssec: {
      do: Boolean(o.dnssec),
      authenticated: Boolean(j.AD),
      note: j.AD ? 'Resolver validated DNSSEC signatures (AD flag set).' : 'Resolver did not set the AD flag for this answer.',
    },
    answer, authority, additional,
    records: answer.filter((a) => !['RRSIG', 'NSEC', 'NSEC3'].includes(a.type)),
    answerCount: answer.length,
    minTtl: answer.length ? Math.min(...answer.map((a) => a.ttl || 0)) : null,
    maxTtl: answer.length ? Math.max(...answer.map((a) => a.ttl || 0)) : null,
    comment: j.Comment || null,
    ms: r.ms,
    source: 'DNS over HTTPS · ' + resolver.name,
    checkedAt: new Date().toISOString(),
  };
}

function labelsOf(domain) {
  return String(domain || '').replace(/\.$/, '').split('.').filter(Boolean);
}

async function dnssecChain(domain, opts) {
  const labels = labelsOf(domain);
  if (!labels.length) throw Object.assign(new Error('Enter a domain name.'), { status: 400 });
  const levels = [];
  const zones = [];
  for (let i = labels.length; i >= 1; i--) zones.push(labels.slice(i - 1).join('.'));
  // root first
  const rootKey = await query('.', 'DNSKEY', Object.assign({}, opts, { dnssec: true })).catch((e) => ({ error: e.message }));
  levels.push({ zone: '.', role: 'root', dnskey: summarizeKeys(rootKey), ds: null, note: 'Root KSK/ZSK published in the root zone.' });

  for (let i = zones.length - 1; i >= 0; i--) {
    const zone = zones[i];
    const isLeaf = i === 0;
    const ds = await query(zone, 'DS', Object.assign({}, opts, { dnssec: true })).catch((e) => ({ error: e.message }));
    const keys = await query(zone, 'DNSKEY', Object.assign({}, opts, { dnssec: true })).catch((e) => ({ error: e.message }));
    levels.push({
      zone,
      role: isLeaf ? 'leaf' : 'parent',
      ds: ds.error ? { error: ds.error } : {
        status: ds.statusText, count: ds.answerCount,
        records: ds.answer.filter((a) => a.type === 'DS').map((a) => a.extra || { raw: a.data }),
      },
      dnskey: summarizeKeys(keys),
      secure: Boolean(ds.answerCount && keys.answerCount && keys.flags && keys.flags.authenticatedData),
      note: isLeaf ? 'Leaf zone: DS at the parent proves the DNSKEY here.' : 'Delegation point.',
    });
  }
  return {
    domain, levels,
    summary: {
      dnssecSigned: levels.some((l) => l.dnskey && l.dnskey.count > 0),
      dsPresent: levels.some((l) => l.ds && l.ds.count > 0),
      validated: levels.some((l) => l.dnskey && l.dnskey.authenticated),
      note: 'AD flags come from the validating resolver; NETFORGE does not re-implement DNSSEC cryptography.',
    },
  };
}

function summarizeKeys(res) {
  if (!res || res.error) return { count: 0, error: res ? res.error : 'unavailable' };
  const keys = res.answer.filter((a) => a.type === 'DNSKEY').map((a) => a.extra || { raw: a.data });
  return {
    count: keys.length, keys,
    authenticatedData: res.flags.authenticatedData, status: res.statusText,
    algorithms: [...new Set(keys.map((k) => k.algorithmName).filter(Boolean))],
  };
}

async function multiResolver(name, type, opts) {
  const ids = (opts && opts.resolvers) || ['google', 'cloudflare', 'adguard'];
  const results = await Promise.all(ids.map(async (id) => {
    try { return await query(name, type, Object.assign({}, opts, { resolver: id })); }
    catch (e) { return { resolver: id, resolverName: (RESOLVERS[id] || RESOLVERS.google).name, error: e.message, answer: [], records: [], answerCount: 0 }; }
  }));
  for (const r of results) if (!r.error) r.records = r.answer.filter((a) => a.type === String(type || 'A').toUpperCase());
  const signatures = results.map((r) => (r.records || []).map((a) => a.data).sort().join('|'));
  const ok = results.filter((r) => !r.error);
  return {
    name, type: String(type || 'A').toUpperCase(), results,
    availability: { total: results.length, responding: ok.length, failed: results.length - ok.length },
    consistent: new Set(signatures.filter((s, i) => !results[i].error)).size <= 1,
    ttlSpread: (() => {
      const ttls = ok.map((r) => r.minTtl).filter((t) => typeof t === 'number');
      return ttls.length ? { min: Math.min(...ttls), max: Math.max(...ttls), spread: Math.max(...ttls) - Math.min(...ttls) } : null;
    })(),
    note: 'Different TTLs indicate different cache ages between resolvers. This does not measure a specific resolver cache directly.',
    checkedAt: new Date().toISOString(),
  };
}

function reverseName(ip) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
  if (ip.includes(':')) {
    const expanded = require('./ssrf');
    // Build nibble form via a small expansion to avoid an extra dependency.
    const full = expand(ip);
    return full.split('').reverse().join('.') + '.ip6.arpa';
  }
  throw Object.assign(new Error('Enter an IPv4 or IPv6 address for reverse DNS.'), { status: 400 });
}

function expand(ip) {
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = 8 - h.length - t.length;
  const groups = head !== undefined && ip.includes('::') ? h.concat(Array(Math.max(0, fill)).fill('0'), t) : ip.split(':');
  return groups.map((g) => (g || '0').padStart(4, '0')).join('');
}

module.exports = {
  query, multiResolver, dnssecChain, reverseName, typeNumber, rcodesText,
  RESOLVERS, TYPE_BY_NAME, NAME_BY_TYPE, parseDnskey, parseSoa, parseSrv, parseCaa, parseMx,
};
