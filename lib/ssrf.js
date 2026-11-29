'use strict';

/* SSRF guard. Every user-supplied URL passes through resolvePublicTarget().
   Private, loopback, link-local, CGNAT, multicast and documentation ranges are refused,
   and the resolved address is pinned for the actual connection so DNS rebinding cannot
   swap in an internal address between the check and the request. */

const dns = require('node:dns').promises;
const net = require('node:net');

const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
];

const BAD_HOSTS = [
  'localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback',
  'metadata.google.internal', 'metadata.google', 'instance-data',
];

function v4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc * 256) + Number(part), 0) >>> 0;
}

function v4Blocked(ip) {
  if (!net.isIPv4(ip)) return true;
  const n = v4ToInt(ip);
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (v4ToInt(base) & mask) >>> 0;
  });
}

/** Expand an IPv6 address into eight 16-bit groups. */
function expandV6(ip) {
  let addr = ip.toLowerCase().split('%')[0];
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':');
    const v4 = addr.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const n = v4ToInt(v4);
    addr = addr.slice(0, lastColon + 1) + ((n >>> 16).toString(16)) + ':' + ((n & 0xffff).toString(16));
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  const groups = halves.length === 2 ? head.concat(Array(fill).fill('0'), tail) : head;
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g || '0', 16));
}

function v6Blocked(ip) {
  if (!net.isIPv6(ip)) return true;
  const g = expandV6(ip);
  if (!g) return true;
  const allZeroPrefix = (count) => g.slice(0, count).every((x) => x === 0);
  // ::/128, ::1/128, IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96
  if (allZeroPrefix(8)) return true;
  if (allZeroPrefix(7) && g[7] === 1) return true;
  if (allZeroPrefix(5) && g[5] === 0xffff) {
    const v4 = [(g[6] >> 8) & 255, g[6] & 255, (g[7] >> 8) & 255, g[7] & 255].join('.');
    return v4Blocked(v4);
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b) { // 64:ff9b::/96 NAT64
    const v4 = [(g[6] >> 8) & 255, g[6] & 255, (g[7] >> 8) & 255, g[7] & 255].join('.');
    return v4Blocked(v4);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 docs
  if (g[0] === 0x2001 && g[1] === 0x0000) return true; // Teredo
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard
  return false;
}

function ipBlocked(ip) {
  if (net.isIPv4(ip)) return v4Blocked(ip);
  if (net.isIPv6(ip)) return v6Blocked(ip);
  return true;
}

function hostLooksLocal(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (BAD_HOSTS.includes(h)) return true;
  if (h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') ||
      h.endsWith('.intranet') || h.endsWith('.home.arpa') || h.endsWith('.lan') ||
      h.endsWith('.test') || h.endsWith('.example') || h.endsWith('.invalid')) return true;
  if (!h.includes('.')) return true; // bare single-label hostnames are internal by convention
  return false;
}

class SsrfError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = 'SSRF_BLOCKED';
  }
}

/**
 * Validate a user-supplied URL.
 * @returns {{url: URL, hostname: string, port: number, address: string, family: 4|6, addrs: Array}}
 */
async function resolvePublicTarget(raw, opts) {
  const o = opts || {};
  if (typeof raw !== 'string' || !raw.trim()) throw new SsrfError('Enter a URL or hostname.');
  let candidate = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = (o.defaultScheme || 'https') + '://' + candidate;
  let url;
  try { url = new URL(candidate); }
  catch (e) { throw new SsrfError('That is not a valid URL. Include a hostname such as example.com.'); }

  const allowedProtocols = o.protocols || ['http:', 'https:'];
  if (!allowedProtocols.includes(url.protocol)) {
    throw new SsrfError('Only ' + allowedProtocols.map((p) => p.replace(':', '')).join(' and ') + ' URLs are supported.');
  }
  if (url.username || url.password) throw new SsrfError('URLs containing credentials are not accepted.');
  if (url.port && !/^\d+$/.test(url.port)) throw new SsrfError('Invalid port.');
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (!(port > 0 && port < 65536)) throw new SsrfError('Port out of range.');

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (hostLooksLocal(hostname)) {
    throw new SsrfError('Local, private and internal hostnames are blocked. Use a public hostname.');
  }

  let addrs;
  if (net.isIP(hostname)) {
    if (ipBlocked(hostname)) throw new SsrfError('Private, loopback and reserved IP addresses are blocked.');
    addrs = [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
  } else {
    try {
      addrs = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch (e) {
      throw Object.assign(new SsrfError('Could not resolve ' + hostname + '. Check the hostname or DNS.'), { status: 502 });
    }
    if (!addrs || !addrs.length) throw Object.assign(new SsrfError('No DNS records found for ' + hostname + '.'), { status: 502 });
    const bad = addrs.find((a) => ipBlocked(a.address));
    if (bad) throw new SsrfError(hostname + ' resolves to a private or reserved address (' + bad.address + ') and was blocked.');
  }

  return { url, hostname, port, address: addrs[0].address, family: addrs[0].family, addrs };
}

/** Validate a plain IP / CIDR / ASN style resource for RDAP lookups. */
function validateResource(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 120) throw new SsrfError('Enter an IP address, CIDR block, ASN or domain.');
  if (net.isIP(value)) {
    if (ipBlocked(value)) throw new SsrfError('Private and reserved IP addresses are blocked.');
    return value;
  }
  if (/^(as)?\d{1,10}$/i.test(value)) return value.replace(/^as/i, '').trim();
  if (/^[0-9a-f:.]+(\/\d{1,3})$/i.test(value)) {
    const base = value.split('/')[0];
    if (!net.isIP(base)) throw new SsrfError('Invalid CIDR block.');
    if (ipBlocked(base)) throw new SsrfError('Private and reserved ranges are blocked.');
    return value;
  }
  if (/^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value)) return value.toLowerCase();
  throw new SsrfError('Unrecognised resource. Use an IP address, CIDR block, domain or ASN number.');
}

module.exports = { resolvePublicTarget, validateResource, ipBlocked, hostLooksLocal, SsrfError };
