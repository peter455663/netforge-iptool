'use strict';

/* IP, ASN, routing and RDAP API. Sources: RDAP bootstrap (rdap.org), RIPEstat,
   and independent geolocation providers for comparison. */

const dns = require('node:dns').promises;
const net = require('node:net');
const { httpFetch, json, fail, guard, denyBlocked, query: qs, rateLimit, sendError } = require('../lib/http');
const { validateResource, ipBlocked, resolvePublicTarget } = require('../lib/ssrf');
const { query: dnsQuery } = require('../lib/dns');

const GEO_PROVIDERS = [
  {
    id: 'ipwho.is', name: 'ipwho.is',
    url: (ip) => 'https://ipwho.is/' + encodeURIComponent(ip),
    map: (j) => ({
      city: j.city, region: j.region, country: j.country, countryCode: j.country_code,
      lat: j.latitude, lon: j.longitude, org: j.connection && j.connection.org,
      isp: j.connection && j.connection.isp, asn: j.connection && j.connection.asn ? 'AS' + j.connection.asn : null,
      timezone: j.timezone && j.timezone.id, postal: j.postal,
    }),
  },
  {
    id: 'ipapi.co', name: 'ipapi.co',
    url: (ip) => 'https://ipapi.co/' + encodeURIComponent(ip) + '/json/',
    map: (j) => ({
      city: j.city, region: j.region, country: j.country_name, countryCode: j.country_code,
      lat: j.latitude, lon: j.longitude, org: j.org, isp: j.org,
      asn: j.asn, timezone: j.timezone, postal: j.postal,
    }),
  },
  {
    id: 'ipinfo.io', name: 'IPinfo (free tier)',
    url: (ip) => 'https://ipinfo.io/' + encodeURIComponent(ip) + '/json',
    map: (j) => {
      const loc = String(j.loc || '').split(',');
      return {
        city: j.city, region: j.region, country: j.country, countryCode: j.country,
        lat: loc[0] ? Number(loc[0]) : null, lon: loc[1] ? Number(loc[1]) : null,
        org: j.org, isp: j.org, asn: (String(j.org || '').match(/^AS\d+/) || [])[0] || null,
        timezone: j.timezone, postal: j.postal,
      };
    },
  },
  {
    id: 'iplocation.net', name: 'iplocation.net',
    url: (ip) => 'https://api.iplocation.net/?ip=' + encodeURIComponent(ip),
    map: (j) => ({
      city: null, region: null, country: j.country_name, countryCode: j.country_code2,
      lat: null, lon: null, org: j.isp, isp: j.isp, asn: null, timezone: null, postal: null,
    }),
  },
];

async function ripe(source, resource, extra) {
  const url = 'https://stat.ripe.net/data/' + source + '/data.json?resource=' + encodeURIComponent(resource) + (extra || '');
  const r = await httpFetch(url, { timeout: 14000, json: true, maxBytes: 8 * 1024 * 1024 });
  const payload = r.json || {};
  if (payload.status && payload.status !== 'ok' && !payload.data) {
    throw Object.assign(new Error('RIPEstat ' + source + ' returned status ' + payload.status), { status: 502 });
  }
  return { data: payload.data || {}, messages: (payload.messages || []).map((m) => m[1]), cached: payload.cached, source: 'RIPEstat ' + source };
}

async function rdap(resource, type) {
  const kind = type || (net.isIP(resource) ? 'ip' : /^(as)?\d+$/i.test(resource) ? 'autnum' : 'domain');
  const normalized = kind === 'autnum' ? String(resource).replace(/^as/i, '') : resource;
  const url = 'https://rdap.org/' + kind + '/' + encodeURIComponent(normalized);
  const r = await httpFetch(url, { timeout: 14000, json: true, maxBytes: 4 * 1024 * 1024, accept: 'application/rdap+json' });
  const j = r.json || {};
  const events = {};
  for (const e of j.events || []) events[e.eventAction] = e.eventDate;
  const entities = (j.entities || []).map((e) => {
    const vcard = (e.vcardArray && e.vcardArray[1]) || [];
    const pick = (name) => {
      const item = vcard.find((v) => v[0] === name);
      if (!item) return null;
      const val = item[3];
      return Array.isArray(val) ? val.filter((x) => typeof x === 'string').join(' ') : val;
    };
    return {
      handle: e.handle, roles: e.roles || [], name: pick('fn') || pick('org') || e.handle,
      org: pick('org') || null, email: pick('email') || pick('email') || null,
      tel: pick('tel') ? String(pick('tel')).replace(/^tel:/, '') : null,
    };
  });
  const vcard = (j.vcardArray && j.vcardArray[1]) || [];
  const pickRoot = (name) => { const i = vcard.find((v) => v[0] === name); return i ? i[3] : null; };
  return {
    resource, type: kind, handle: j.handle || null,
    name: j.ldhName || j.name || j.unicodeName || (j.startAddress ? j.startAddress + ' – ' + j.endAddress : null),
    status: j.status || [], events,
    registered: events.registration || null, changed: events.lastChanged || null,
    expires: events.expiration || null,
    nameservers: (j.nameservers || []).map((n) => n.ldhName || n.unicodeName).filter(Boolean),
    entities,
    secureDns: j.secureDNS ? { delegationSigned: Boolean(j.secureDNS.delegationSigned), dsData: j.secureDNS.dsData || [], keyData: j.secureDNS.keyData || [] } : null,
    range: j.startAddress ? { start: j.startAddress, end: j.endAddress, ipVersion: j.ipVersion } : null,
    asnRange: j.startAutnum !== undefined ? { start: j.startAutnum, end: j.endAutnum } : null,
    notices: (j.notices || []).map((n) => ({ title: n.title, description: (n.description || []).join(' ') })),
    source: 'RDAP bootstrap (rdap.org) · ' + url,
    checkedAt: new Date().toISOString(),
  };
}

async function geoCompare(ip) {
  const results = await Promise.all(GEO_PROVIDERS.map(async (p) => {
    const t0 = Date.now();
    try {
      const r = await httpFetch(p.url(ip), { timeout: 9000, json: true, maxBytes: 512 * 1024 });
      const mapped = p.map(r.json || {});
      return Object.assign({ provider: p.id, ms: Date.now() - t0 }, mapped);
    } catch (e) {
      return { provider: p.id, error: e.message, ms: Date.now() - t0 };
    }
  }));
  const ok = results.filter((r) => !r.error);
  const countries = [...new Set(ok.map((r) => r.countryCode).filter(Boolean))];
  const cities = [...new Set(ok.map((r) => r.city).filter(Boolean))];
  const asns = [...new Set(ok.map((r) => r.asn).filter(Boolean))];
  return {
    ip, results,
    agreement: {
      responding: ok.length, failed: results.length - ok.length,
      countries, cities, asns,
      countryConsistent: countries.length <= 1,
      cityConsistent: cities.length <= 1,
      asnConsistent: asns.length <= 1,
    },
    note: 'IP geolocation is approximate. Providers use different databases and can disagree by city or region; country-level agreement is the realistic expectation.',
    checkedAt: new Date().toISOString(),
  };
}

const DNSBL = [
  { zone: 'zen.spamhaus.org', name: 'Spamhaus ZEN' },
  { zone: 'bl.spamcop.net', name: 'SpamCop' },
  { zone: 'dnsbl.sorbs.net', name: 'SORBS' },
  { zone: 'b.barracudacentral.org', name: 'Barracuda' },
  { zone: 'dnsbl-1.uceprotect.net', name: 'UCEPROTECT L1' },
  { zone: 'all.s5h.net', name: 's5h.net' },
];

async function dnsblCheck(ip) {
  if (!net.isIPv4(ip)) return { available: false, reason: 'DNSBL checks are IPv4-only here.', lists: [] };
  const rev = ip.split('.').reverse().join('.');
  const lists = await Promise.all(DNSBL.map(async (l) => {
    try {
      const r = await dnsQuery(rev + '.' + l.zone, 'A', { resolver: 'cloudflare', timeout: 7000 });
      if (r.status === 3) return { list: l.name, zone: l.zone, status: 'not-listed', detail: 'NXDOMAIN' };
      if (r.status === 0 && r.answer.length) {
        const codes = r.answer.map((a) => a.data);
        // 127.255.255.x is the DNSBL "query refused / blocked" range, not a listing.
        const blocked = codes.every((c) => /^127\.255\.255\./.test(c));
        if (blocked) return { list: l.name, zone: l.zone, status: 'unavailable', detail: 'Resolver blocked (' + codes.join(', ') + ')' };
        return { list: l.name, zone: l.zone, status: 'listed', detail: codes.join(', ') };
      }
      if (r.status === 0) return { list: l.name, zone: l.zone, status: 'not-listed', detail: 'NOERROR with no answer' };
      return { list: l.name, zone: l.zone, status: 'unavailable', detail: r.statusText };
    } catch (e) {
      return { list: l.name, zone: l.zone, status: 'unavailable', error: e.message };
    }
  }));
  return {
    available: true,
    lists,
    listed: lists.filter((l) => l.status === 'listed').length,
    checkedable: lists.filter((l) => l.status !== 'unavailable').length,
    note: 'Absence from these lists is not a clean reputation guarantee. Spamhaus blocks queries from public resolvers, so it may report unavailable.',
  };
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'ip', 60, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for IP intelligence. Please wait a minute.');
  const params = qs(req);
  const action = (params.get('action') || 'lookup').toLowerCase();
  try {
    if (action === 'geo') {
      const ip = String(params.get('ip') || params.get('resource') || '').trim();
      if (!net.isIP(ip)) return fail(res, 400, 'Enter a valid IPv4 or IPv6 address.');
      if (ipBlocked(ip)) return fail(res, 400, 'Private and reserved IP addresses are not sent to third-party geolocation providers.');
      return json(res, 200, await geoCompare(ip), { cache: 120 });
    }

    if (action === 'rdap') {
      const resource = validateResource(params.get('resource') || params.get('ip') || params.get('domain'));
      return json(res, 200, await rdap(resource, params.get('type') || undefined), { cache: 600 });
    }

    if (action === 'prefix') {
      const resource = validateResource(params.get('resource') || params.get('ip') || '');
      const data = await ripe('prefix-overview', resource);
      const asns = (data.data.asns || []).map((a) => ({ asn: a.asn, holder: a.holder, announced: a.announced }));
      return json(res, 200, {
        resource, block: data.data.block || null,
        asns,
        relatedPrefixes: (data.data.related_prefixes || []).slice(0, 30),
        queryTime: data.data.query_time || null,
        messages: data.messages,
        source: data.source,
        checkedAt: new Date().toISOString(),
        note: 'Routing data from RIS/WHOIS collected by RIPEstat. Announcements are not proof of physical location.',
      }, { cache: 300 });
    }

    if (action === 'asn') {
      const asn = String(params.get('asn') || params.get('resource') || '').replace(/^as/i, '').trim();
      if (!/^\d{1,10}$/.test(asn)) return fail(res, 400, 'Enter an ASN number such as 15169 or AS15169.');
      const [overview, prefixes] = await Promise.all([
        ripe('as-overview', 'AS' + asn),
        ripe('announced-prefixes', 'AS' + asn).catch((e) => ({ data: { prefixes: [] }, error: e.message, messages: [] })),
      ]);
      const list = (prefixes.data.prefixes || []).map((p) => p.prefix).filter(Boolean).sort();
      return json(res, 200, {
        asn: 'AS' + asn,
        holder: overview.data.holder || null,
        announced: overview.data.announced !== undefined ? overview.data.announced : null,
        type: overview.data.type || null,
        block: overview.data.block || null,
        prefixCount: list.length,
        prefixes: list.slice(0, 300),
        truncated: list.length > 300,
        sources: [overview.source, prefixes.source].filter(Boolean),
        messages: (overview.messages || []).concat(prefixes.messages || []).slice(0, 6),
        checkedAt: new Date().toISOString(),
      }, { cache: 300 });
    }

    if (action === 'neighbours') {
      const asn = String(params.get('asn') || params.get('resource') || '').replace(/^as/i, '').trim();
      if (!/^\d{1,10}$/.test(asn)) return fail(res, 400, 'Enter an ASN number such as 15169.');
      const data = await ripe('asn-neighbours', 'AS' + asn);
      const neighbours = (data.data.neighbours || []).map((n) => ({ asn: n.asn, direction: n.type, power: n.power, relativePower: n.power !== undefined ? Number(n.power) : null }));
      const by = { left: [], right: [], uncertain: [] };
      for (const n of neighbours) {
        if (by[n.direction]) by[n.direction].push(n);
        if (n.power !== undefined) n.relativePower = Number(n.power);
      }
      return json(res, 200, {
        asn: 'AS' + asn, total: neighbours.length,
        neighbours: neighbours.slice(0, 400), groups: { left: by.left.length, right: by.right.length, uncertain: by.uncertain.length },
        queryTime: data.data.query_time || null,
        source: data.source,
        note: 'Upstream/downstream direction comes from BGP AS-path analysis (RIS). "Uncertain" means no consistent direction was observed.',
        checkedAt: new Date().toISOString(),
      }, { cache: 600 });
    }

    if (action === 'rpki') {
      const resource = String(params.get('resource') || params.get('ip') || '').trim();
      if (!resource) return fail(res, 400, 'Enter an IP address or prefix.');
      const validated = validateResource(resource);
      const overview = await ripe('prefix-overview', validated);
      const resolvedPrefix = overview.data.resource || (validated.includes('/') ? validated : net.isIPv4(validated) ? validated.split('.').slice(0, 3).join('.') + '.0/24' : validated);
      const prefix = resolvedPrefix;
      const asns = (overview.data.asns || []).map((a) => a.asn).filter((a) => a !== undefined && a !== null).slice(0, 3);
      if (!asns.length) {
        return json(res, 200, {
          resource: validated, prefix, status: 'unknown', origins: [],
          note: 'No origin ASN is visible for this prefix in RIPEstat, so RPKI validation cannot be tied to an announcement.',
          source: overview.source, checkedAt: new Date().toISOString(),
        }, { cache: 120 });
      }
      const results = await Promise.all(asns.map(async (asn) => {
        const r = await ripe('rpki-validation', 'AS' + asn, '&prefix=' + encodeURIComponent(prefix));
        return { origin: 'AS' + asn, prefix, status: r.data.status || 'unknown', data: r.data, source: r.source };
      }));
      const overall = results.some((r) => r.status === 'invalid') ? 'invalid' : results.some((r) => r.status === 'valid') ? 'valid' : 'unknown';
      return json(res, 200, {
        resource: validated, prefix, announcedPrefix: overview.data.resource || null, status: overall, origins: results,
        note: 'RPKI validity is evaluated by RIPEstat against the global RPKI repository. "unknown" means no ROA covers the prefix.',
        checkedAt: new Date().toISOString(),
      }, { cache: 300 });
    }

    if (action === 'reputation') {
      const ip = String(params.get('ip') || params.get('resource') || '').trim();
      if (!net.isIP(ip)) return fail(res, 400, 'Enter a valid IP address.');
      if (ipBlocked(ip)) return fail(res, 400, 'Private and reserved IP addresses have no public reputation data.');
      const [blocklists, ptr, prefix] = await Promise.all([
        dnsblCheck(ip),
        (async () => { try { const r = await dnsQuery(require('../lib/dns').reverseName(ip), 'PTR', { timeout: 7000 }); return { ptr: r.answer.map((a) => a.data.replace(/\.$/, '')), status: r.statusText }; } catch (e) { return { error: e.message }; } })(),
        ripe('prefix-overview', ip).catch((e) => ({ data: {}, error: e.message })),
      ]);
      return json(res, 200, {
        ip, blocklists, reverseDns: ptr,
        routing: {
          block: prefix.data.block || null,
          announced: (prefix.data.asns || []).map((a) => ({ asn: a.asn, holder: a.holder, announced: a.announced })),
        },
        note: 'This combines DNS blocklists with routing ownership. It is not a threat-intelligence score and no proprietary reputation feed is used.',
        checkedAt: new Date().toISOString(),
      }, { cache: 300 });
    }

    // Default: full IP / domain lookup
    const resource = String(params.get('resource') || params.get('ip') || params.get('domain') || '').trim();
    if (!resource) return fail(res, 400, 'Enter an IP address or domain name.');
    let ip = null;
    let domain = null;
    if (net.isIP(resource)) {
      ip = resource;
      if (ipBlocked(ip)) return fail(res, 400, 'Private and reserved IP addresses are not looked up.');
    } else {
      domain = resource.toLowerCase();
      try { await resolvePublicTarget('https://' + domain, { protocols: ['https:'] }); }
      catch (e) { if (!/valid|hostname/i.test(e.message)) return fail(res, 400, e.message); }
      try { const addrs = await dns.lookup(domain, { all: true, verbatim: true }); ip = addrs[0] ? addrs[0].address : null; } catch (e) { ip = null; }
    }
    const [rdapData, geo, prefixData, dnsData] = await Promise.all([
      rdap(domain || ip).catch((e) => ({ error: e.message })),
      ip ? geoCompare(ip).catch((e) => ({ error: e.message })) : Promise.resolve(null),
      ip ? ripe('prefix-overview', ip).catch((e) => ({ error: e.message, data: {} })) : Promise.resolve(null),
      domain ? Promise.all(['A', 'AAAA', 'MX', 'NS', 'TXT'].map(async (t) => [t, await dnsQuery(domain, t, { dnssec: true }).catch((e) => ({ error: e.message }))])).then(Object.fromEntries) : Promise.resolve(null),
    ]);
    return json(res, 200, {
      resource,
      query: { domain, ip },
      rdap: rdapData,
      geo,
      routing: prefixData ? {
        block: prefixData.data.block || null,
        origins: (prefixData.data.asns || []).map((a) => ({ asn: a.asn, holder: a.holder, announced: a.announced })),
        source: prefixData.source || null, error: prefixData.error || null,
      } : null,
      dns: dnsData,
      note: 'Geolocation is approximate and provider-specific; routing ownership comes from BGP data and is separate from physical location.',
      checkedAt: new Date().toISOString(),
    }, { cache: 120 });
  } catch (err) {
    sendError(res, err);
  }
};
