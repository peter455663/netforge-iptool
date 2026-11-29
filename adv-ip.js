/* NETFORGE — Advanced IP & Routing. Public routing data (RIPEstat), RDAP and DNS blocklists. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.ip;

  /* ---------------------------------------------------------- IPv4 maths */

  function ip2int(s) {
    const a = String(s).trim().split('.');
    if (a.length !== 4 || a.some((x) => !/^(0|[1-9]\d{0,2})$/.test(x) || +x > 255)) throw new Error('Enter a valid IPv4 address (four octets, 0–255).');
    return a.reduce((n, x) => ((n << 8) + Number(x)) >>> 0, 0) >>> 0;
  }
  function int2ip(n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }
  function parseCidr(s) {
    const [ip, bitsRaw] = String(s).trim().split('/');
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) throw new Error('Prefix length must be 0–32.');
    const n = ip2int(ip);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    const network = (n & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    return { ip, bits, n, mask, network, broadcast, size: Math.pow(2, 32 - bits) };
  }
  function rangeToCidrs(start, end) {
    const s = ip2int(start), e = ip2int(end);
    if (e < s) throw new Error('End address must not be lower than the start address.');
    const out = [];
    let cur = s;
    let guard = 0;
    while (cur <= e && guard++ < 4096) {
      let bits = 32;
      while (bits > 0) {
        const mask = (0xffffffff << (32 - bits)) >>> 0;
        const blockEnd = (cur | (~mask >>> 0)) >>> 0;
        if (((cur & mask) >>> 0) === cur && blockEnd <= e) break;
        bits--;
      }
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      out.push(int2ip(cur) + '/' + bits);
      const blockEnd = (cur | (~mask >>> 0)) >>> 0;
      if (blockEnd >= 0xffffffff) break;
      cur = blockEnd + 1;
    }
    return out;
  }

  NF.tool({
    slug: 'rpki-validator', name: 'RPKI Validator', cat: CAT,
    desc: 'Validates a prefix against the global RPKI repository through RIPEstat.',
    source: 'RIPEstat rpki-validation (Routinator) + prefix-overview',
    note: 'RPKI validates route origin authorisation (ROA). "unknown" means no ROA covers this prefix — it is not the same as invalid.',
    fields: [{ id: 'resource', label: 'IP address or prefix', value: '1.1.1.1', required: true }],
    submit: 'Validate origin',
    run: (v) => NF.api('ip' + NF.qs({ action: 'rpki', resource: v.resource })),
    render(d) {
      const tone = d.status === 'valid' ? 'ok' : d.status === 'invalid' ? 'err' : 'warn';
      return '<div class="nf-strip">' + ui.badge('RPKI ' + d.status, tone) + ui.pill('prefix ' + d.prefix, 'muted') +
        (d.announcedPrefix && d.announcedPrefix !== d.prefix ? ui.pill('aligned to ' + d.announcedPrefix, 'info') : '') + '</div>' +
        (d.status === 'valid' ? '<p style="font-size:11px;color:var(--muted);line-height:1.7">A ROA authorises the origin AS to announce this prefix. Routers performing RPKI validation will accept the announcement.</p>' :
          d.status === 'invalid' ? '<p style="font-size:11px;color:var(--red);line-height:1.7">The announcement conflicts with a ROA (wrong origin AS, too long prefix, or missing authorisation). RPKI-aware networks may drop it.</p>' :
            '<p style="font-size:11px;color:var(--amber);line-height:1.7">' + NF.esc(d.note) + '</p>') +
        (d.origins && d.origins.length ? ui.sub('Validating ROAs') + d.origins.map((o) => ui.kv({
          origin: o.origin, status: o.status,
          roas: (o.data && o.data.validating_roas || []).map((r) => 'AS' + r.origin + ' ' + r.prefix + ' (max ' + r.max_length + ')').join('; ') || 'none',
          validator: o.data && o.data.validator,
        })).join('') : '');
    },
  });

  NF.tool({
    slug: 'bgp-prefix-lookup', name: 'BGP Prefix Lookup', cat: CAT,
    desc: 'Finds the origin ASN, holder and related prefixes for an IP or CIDR.',
    source: 'RIPEstat prefix-overview (RIS/WHOIS data)',
    fields: [{ id: 'resource', label: 'IP or prefix', value: '8.8.8.8', required: true }],
    submit: 'Look up prefix',
    run: (v) => NF.api('ip' + NF.qs({ action: 'prefix', resource: v.resource })),
    render(d) {
      return ui.kv({ resource: d.resource, announcedPrefix: d.block ? d.block.resource : '—', registryBlock: d.block ? d.block.desc : '—' }) +
        ui.sub('Origin ASNs') + (d.asns.length ? ui.table(d.asns.map((a) => ({ asn: 'AS' + a.asn, holder: a.holder, announced: a.announced === false ? 'not announced' : 'announced' }))) : '<div class="nf-empty">No origin ASN visible for this resource.</div>') +
        (d.relatedPrefixes.length ? ui.sub('Less-specific / related prefixes') + d.relatedPrefixes.map((p) => ui.pill(p, 'muted')).join('') : '') +
        (d.messages && d.messages.length ? ui.note(NF.esc(d.messages.join(' '))) : '') +
        ui.note('BGP data describes routing announcements, not physical location. A prefix can be announced from many locations (anycast).');
    },
  });

  NF.tool({
    slug: 'bgp-asn-explorer', name: 'BGP ASN Explorer', cat: CAT,
    desc: 'Shows an ASN holder, announced prefix count and the announced prefix list.',
    source: 'RIPEstat as-overview + announced-prefixes',
    fields: [{ id: 'asn', label: 'ASN', value: 'AS13335', required: true, placeholder: 'AS15169 or 15169' }],
    submit: 'Explore ASN',
    run: (v) => NF.api('ip' + NF.qs({ action: 'asn', asn: v.asn })),
    render(d) {
      return ui.kv({ asn: d.asn, holder: d.holder, announced: d.announced === null ? 'unknown' : d.announced ? 'yes' : 'no', type: d.type, registryBlock: d.block ? d.block.resource + ' — ' + d.block.desc : '—', prefixCount: d.prefixCount }) +
        (d.prefixes.length ? ui.sub('Announced prefixes', d.truncated ? 'showing first 300' : d.prefixCount + ' total') +
          '<div style="max-height:280px;overflow:auto">' + d.prefixes.map((p) => '<div class="nf-pill">' + NF.esc(p) + '</div>').join('') + '</div>' : '<div class="nf-empty">No announced prefixes returned.</div>') +
        (d.messages && d.messages.length ? ui.note(NF.esc(d.messages.join(' '))) : '');
    },
  });

  NF.tool({
    slug: 'ip-reputation-checker', name: 'IP Reputation Checker', cat: CAT,
    desc: 'Checks an IPv4 address against six public DNS blocklists and shows routing ownership.',
    source: 'DNS blocklists via DNS-over-HTTPS · RIPEstat routing',
    note: 'Not a threat score. Absence from these lists is not proof of a clean reputation, and Spamhaus refuses queries from public resolvers, so it usually reports unavailable here.',
    fields: [{ id: 'ip', label: 'IPv4 address', value: '8.8.8.8', required: true }],
    submit: 'Check reputation',
    run: (v) => NF.api('ip' + NF.qs({ action: 'reputation', ip: v.ip })),
    render(d) {
      const b = d.blocklists;
      return '<div class="nf-strip">' + ui.badge(b.listed ? b.listed + ' list hit' + (b.listed === 1 ? '' : 's') : 'No listings found', b.listed ? 'err' : 'ok') +
        ui.pill(b.checkedable + '/' + b.lists.length + ' lists answered', 'muted') + ui.pill(d.ip, 'info') + '</div>' +
        ui.sub('Blocklists') + ui.table(b.lists.map((l) => ({ list: l.list, status: l.status, response: l.detail || l.error })), { limit: 10 }) +
        ui.sub('Reverse DNS') + (d.reverseDns && d.reverseDns.ptr && d.reverseDns.ptr.length ? d.reverseDns.ptr.map((p) => ui.pill(p, 'info')).join('') : '<span style="color:var(--muted);font-size:10px">No PTR record</span>') +
        (d.routing ? ui.sub('Routing ownership') + ui.kv({
          block: d.routing.block ? d.routing.block.resource : '—',
          origins: (d.routing.announced || []).map((a) => 'AS' + a.asn + ' ' + a.holder).join(' · ') || 'not announced',
        }) : '') +
        ui.note(NF.esc(b.note));
    },
  });

  NF.tool({
    slug: 'ip-range-to-cidr', name: 'IP Range to CIDR Converter', cat: CAT,
    desc: 'Converts an inclusive IPv4 range into the smallest set of CIDR blocks.',
    source: 'Local calculation in your browser',
    fields: [
      { type: 'group', fields: [
        { id: 'start', label: 'Start address', value: '192.168.1.10', required: true },
        { id: 'end', label: 'End address', value: '192.168.1.200', required: true },
      ] },
    ],
    submit: 'Convert to CIDR',
    async run(v) {
      const cidrs = rangeToCidrs(v.start, v.end);
      const start = ip2int(v.start), end = ip2int(v.end);
      return { start: v.start, end: v.end, addressCount: end - start + 1, blockCount: cidrs.length, cidrs };
    },
    render(d) {
      return ui.stats([
        { label: 'Addresses', value: NF.fmt.num(d.addressCount) },
        { label: 'CIDR blocks', value: d.blockCount },
        { label: 'Range', value: d.start + ' – ' + d.end },
        { label: 'Compression', value: d.blockCount === 1 ? 'single block' : 'aggregated' },
      ]) +
        ui.sub('CIDR blocks') + '<div>' + d.cidrs.map((c) => ui.pill(c, 'hl')).join('') + '</div>' +
        ui.table(d.cidrs.map((c) => {
          const p = parseCidr(c);
          return { cidr: c, network: int2ip(p.network), broadcast: int2ip(p.broadcast), addresses: p.size };
        }), { limit: 60 }) +
        ui.note('Ranges that are not aligned to power-of-two boundaries need more than one block; this is the minimal cover.');
    },
  });

  NF.tool({
    slug: 'subnet-overlap-checker', name: 'Subnet Overlap Checker', cat: CAT,
    desc: 'Tests two IPv4 subnets for overlap, containment and usable host ranges.',
    source: 'Local calculation in your browser',
    fields: [
      { type: 'group', fields: [
        { id: 'a', label: 'Subnet A', value: '10.0.0.0/24', required: true },
        { id: 'b', label: 'Subnet B', value: '10.0.0.128/25', required: true },
      ] },
    ],
    submit: 'Check overlap',
    async run(v) {
      const A = parseCidr(v.a), B = parseCidr(v.b);
      const overlap = A.network <= B.broadcast && B.network <= A.broadcast;
      const aInB = A.network >= B.network && A.broadcast <= B.broadcast;
      const bInA = B.network >= A.network && B.broadcast <= A.broadcast;
      const hosts = (p) => ({ first: int2ip(p.bits >= 31 ? p.network : p.network + 1), last: int2ip(p.bits >= 31 ? p.broadcast : p.broadcast - 1), usable: p.bits >= 31 ? p.size : Math.max(0, p.size - 2) });
      return {
        a: v.a, b: v.b, overlap,
        relation: !overlap ? 'disjoint' : aInB && bInA ? 'identical' : aInB ? 'A is inside B' : bInA ? 'B is inside A' : 'partial overlap',
        detailA: { network: int2ip(A.network), broadcast: int2ip(A.broadcast), mask: int2ip(A.mask), prefix: '/' + A.bits, ...hosts(A) },
        detailB: { network: int2ip(B.network), broadcast: int2ip(B.broadcast), mask: int2ip(B.mask), prefix: '/' + B.bits, ...hosts(B) },
      };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.overlap ? 'Overlapping' : 'No overlap', d.overlap ? 'err' : 'ok') + ui.pill(d.relation, d.overlap ? 'warn' : 'info') + '</div>' +
        '<div class="nf-grid-2"><div>' + ui.sub('Subnet A · ' + d.a) + ui.kv(d.detailA) + '</div><div>' + ui.sub('Subnet B · ' + d.b) + ui.kv(d.detailB) + '</div></div>' +
        ui.note(d.overlap
          ? 'Overlapping subnets break routing and firewall policy. If one subnet contains the other, the smaller one can be carved out for a separate VLAN only after re-addressing.'
          : 'The two subnets do not share any address, so they can coexist in the same routing table without ambiguity.');
    },
  });

  NF.tool({
    slug: 'ip-binary-converter', name: 'IP Binary Converter', cat: CAT,
    desc: 'Converts IPv4 between dotted decimal, binary, hexadecimal and 32-bit integer.',
    source: 'Local calculation in your browser',
    fields: [{ id: 'input', label: 'IPv4 address, integer or hex', value: '192.168.1.1', required: true, hint: 'Accepts 192.168.1.1, 3232235777 or 0xC0A80101' }],
    submit: 'Convert',
    async run(v) {
      const raw = String(v.input).trim();
      let n;
      if (/^0x[0-9a-f]+$/i.test(raw)) n = parseInt(raw, 16) >>> 0;
      else if (/^\d+$/.test(raw)) n = Number(raw) >>> 0;
      else n = ip2int(raw);
      if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) throw new Error('Value is outside the 32-bit IPv4 range.');
      const ip = int2ip(n);
      const octets = ip.split('.').map(Number);
      return {
        ip, binary: octets.map((o) => o.toString(2).padStart(8, '0')).join('.'),
        binaryRaw: n.toString(2).padStart(32, '0'),
        hex: '0x' + n.toString(16).toUpperCase().padStart(8, '0'),
        decimal: n, octets: octets.join(' . '),
        reverseDns: octets.slice().reverse().join('.') + '.in-addr.arpa',
        private: /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip),
      };
    },
    render(d) {
      return ui.kv({ ip: d.ip, binaryDotted: d.binary, binary32: d.binaryRaw, hex: d.hex, decimal: d.decimal, octets: d.octets, reverseDns: d.reverseDns, scope: d.private ? 'private / reserved' : 'public' }) +
        '<div style="margin-top:10px">' + ui.sub('Bit view') +
        '<div class="nf-mono" style="font-size:11px;letter-spacing:2px;color:var(--text)">' + d.binary.split('.').map((b, i) => '<span style="color:' + (i % 2 ? '#8fd0cb' : '#7ce0ad') + '">' + b + '</span>').join('.') + '</div></div>';
    },
  });

  NF.tool({
    slug: 'mtu-calculator', name: 'MTU Calculator', cat: CAT,
    desc: 'Calculates effective MTU and TCP MSS across common tunnel and encapsulation stacks.',
    source: 'Local calculation with documented header sizes',
    fields: [
      { id: 'base', label: 'Base MTU', type: 'number', value: 1500, min: 576, max: 9216 },
      { id: 'ipv6', label: 'Inner traffic is IPv6', type: 'checkbox', value: false },
      { id: 'vlan', label: '802.1Q VLAN tag(+4)', type: 'checkbox', value: false },
      { id: 'pppoe', label: 'PPPoE(+8)', type: 'checkbox', value: false },
      { id: 'gre', label: 'GRE(+24)', type: 'checkbox', value: false },
      { id: 'ipsec', label: 'IPsec ESP(+50 to 73)', type: 'checkbox', value: false },
      { id: 'vxlan', label: 'VXLAN(+50)', type: 'checkbox', value: false },
      { id: 'wireguard', label: 'WireGuard(+60)', type: 'checkbox', value: false },
    ],
    submit: 'Calculate MTU',
    async run(v) {
      const base = Number(v.base) || 1500;
      const ipHdr = v.ipv6 ? 40 : 20;
      const overheads = [];
      if (v.vlan) overheads.push(['802.1Q VLAN tag', 4]);
      if (v.pppoe) overheads.push(['PPPoE', 8]);
      if (v.gre) overheads.push(['GRE', 24]);
      if (v.ipsec) overheads.push(['IPsec ESP (AES-GCM typical)', 50]);
      if (v.vxlan) overheads.push(['VXLAN', 50]);
      if (v.wireguard) overheads.push(['WireGuard', 60]);
      const overhead = overheads.reduce((s, [, n]) => s + n, 0);
      const mtu = base - overhead;
      const mss = mtu - ipHdr - 20;
      return {
        baseMtu: base, overhead, effectiveMtu: mtu,
        innerIpHeader: ipHdr, tcpHeader: 20, tcpMss: mss,
        ipv6: Boolean(v.ipv6),
        stack: overheads.length ? overheads.map(([n, x]) => n + ' +' + x).join(' → ') : 'none',
        fragments: mtu < 576,
        recommendations: [
          { path: 'Ethernet', mtu: 1500, mss: 1460 },
          { path: 'PPPoE', mtu: 1492, mss: 1452 },
          { path: 'WireGuard', mtu: 1420, mss: 1380 },
          { path: 'VXLAN', mtu: 1450, mss: 1410 },
          { path: 'IPv6 over Ethernet', mtu: 1500, mss: 1440 },
        ],
      };
    },
    render(d) {
      return ui.stats([
        { label: 'Effective MTU', value: d.effectiveMtu + ' bytes' },
        { label: 'Encapsulation overhead', value: d.overhead + ' bytes' },
        { label: 'TCP MSS', value: d.tcpMss + ' bytes' },
        { label: 'Inner IP', value: d.ipv6 ? 'IPv6 (40)' : 'IPv4 (20)' },
      ]) +
        (d.fragments ? ui.note('<b>Warning:</b> the effective MTU is below the IPv4 minimum of 576 bytes. This stack will fragment or fail; reduce encapsulation layers.') : '') +
        ui.sub('Stack') + ui.kv({ stack: d.stack, baseMtu: d.baseMtu, effectiveMtu: d.effectiveMtu, tcpMss: d.tcpMss }) +
        ui.sub('Common reference values') + ui.table(d.recommendations) +
        ui.note('MSS = MTU − IP header − TCP header. Path MTU Discovery (PMTUD) should discover this automatically, but ICMP filtering often breaks it, which is why MSS clamping exists on routers.');
    },
  });

  NF.tool({
    slug: 'ip-location-comparison', name: 'IP Location Comparison', cat: CAT,
    desc: 'Compares geolocation results from four independent providers for the same IP.',
    source: 'ipwho.is · ipapi.co · IPinfo free · iplocation.net',
    fields: [{ id: 'ip', label: 'Public IP address', value: '1.1.1.1', required: true }],
    submit: 'Compare providers',
    run: (v) => NF.api('ip' + NF.qs({ action: 'geo', ip: v.ip })),
    render(d) {
      const a = d.agreement;
      return '<div class="nf-strip">' + ui.badge(a.countryConsistent ? 'Country agreement' : 'Country disagreement', a.countryConsistent ? 'ok' : 'warn') +
        ui.badge(a.cityConsistent ? 'City agreement' : 'City disagreement', a.cityConsistent ? 'ok' : 'warn') +
        ui.pill(a.responding + '/' + (a.responding + a.failed) + ' providers answered', 'muted') + '</div>' +
        ui.table(d.results.map((r) => ({
          provider: r.provider, country: r.country, city: r.city, region: r.region,
          coordinates: r.lat !== null && r.lat !== undefined ? r.lat + ', ' + r.lon : null,
          org: r.org, asn: r.asn, timezone: r.timezone, ms: r.ms, error: r.error,
        })), { limit: 8 }) +
        (a.countries.length > 1 ? ui.note('Providers disagree on the country: ' + a.countries.join(' vs ') + '. This usually means the address is anycast, newly allocated, or the databases are stale.') : '') +
        ui.note(NF.esc(d.note));
    },
  });

  NF.tool({
    slug: 'asn-organization-lookup', name: 'ASN Organization Lookup', cat: CAT,
    desc: 'Resolves the organization, registry block and contact roles behind an ASN.',
    source: 'RIPEstat as-overview + RDAP autnum',
    fields: [{ id: 'asn', label: 'ASN', value: 'AS15169', required: true }],
    submit: 'Look up organization',
    async run(v) {
      const asn = String(v.asn).replace(/^as/i, '').trim();
      const [overview, rdap] = await Promise.all([
        NF.api('ip' + NF.qs({ action: 'asn', asn })),
        NF.api('ip' + NF.qs({ action: 'rdap', resource: asn, type: 'autnum' })).catch((e) => ({ error: e.message })),
      ]);
      return { asn: 'AS' + asn, overview, rdap };
    },
    render(d) {
      const o = d.overview;
      const r = d.rdap || {};
      return ui.kv({
        asn: d.asn, holder: o.holder, announced: o.announced === null ? 'unknown' : o.announced ? 'yes' : 'no',
        prefixCount: o.prefixCount, registryBlock: o.block ? o.block.resource + ' — ' + o.block.desc : '—',
        rdapHandle: r.handle || '—', registered: r.registered, lastChanged: r.changed,
      }) +
        (r.status && r.status.length ? ui.sub('Registry status') + r.status.map((s) => ui.pill(s, 'info')).join('') : '') +
        (r.entities && r.entities.length ? ui.sub('Contacts') + ui.table(r.entities.map((e) => ({ role: (e.roles || []).join(', '), name: e.name, org: e.org, email: e.email, phone: e.tel })), { limit: 12 }) : '') +
        (o.prefixes && o.prefixes.length ? ui.sub('Announced prefixes', o.truncated ? 'first 300' : o.prefixCount + ' total') + '<div style="max-height:220px;overflow:auto">' + o.prefixes.slice(0, 120).map((p) => ui.pill(p, 'muted')).join('') + '</div>' : '') +
        ui.note('Holder names come from the regional internet registry. RDAP contact data is public registry information; email addresses may be role addresses.');
    },
  });
})();
