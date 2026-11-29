/* NETFORGE — Advanced DNS tools. All answers come from public DNS-over-HTTPS resolvers. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.dns;
  const TYPES = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'SRV', 'CAA', 'PTR', 'DS', 'DNSKEY', 'TLSA', 'HTTPS'];
  const RESOLVERS = [{ value: 'google', label: 'Google Public DNS (dns.google)' }, { value: 'cloudflare', label: 'Cloudflare 1.1.1.1' }, { value: 'adguard', label: 'AdGuard DNS (no filtering)' }];
  const SOURCE = 'DNS over HTTPS (Google / Cloudflare / AdGuard JSON API)';

  function flagsRow(res) {
    const f = res.flags || {};
    return '<div class="nf-strip">' +
      ui.pill(res.statusText + ' (' + res.status + ')', res.status === 0 ? 'ok' : 'err') +
      (f.authenticatedData ? ui.pill('DNSSEC validated (AD)', 'ok') : ui.pill('AD not set', 'warn')) +
      (f.authoritative ? ui.pill('AA', 'info') : '') +
      (f.truncated ? ui.pill('Truncated', 'warn') : '') +
      (f.recursionAvailable ? ui.pill('RA', 'info') : '') +
      ui.pill(res.answerCount + ' answer' + (res.answerCount === 1 ? '' : 's'), res.answerCount ? 'ok' : 'muted') +
      (res.minTtl !== null ? ui.pill('min TTL ' + res.minTtl + 's', 'muted') : '') +
      ui.pill(res.ms + ' ms', 'muted') + '</div>';
  }

  function answerTable(res, type) {
    const rows = res.records || res.answer || [];
    if (!rows.length) {
      return '<div class="nf-empty">No ' + NF.esc(type || '') + ' records in the answer section.' + (res.comment ? ' ' + NF.esc(res.comment) : '') + '</div>';
    }
    return ui.table(rows.map((a) => ({
      name: a.name, type: a.type, ttl: a.ttl + 's', data: a.data,
      detail: a.extra ? Object.entries(a.extra).filter(([k]) => k !== 'raw').map(([k, v]) => k + '=' + v).join(' ') : '',
    })), { limit: 60 });
  }

  function rawSections(res) {
    let html = '';
    if (res.authority && res.authority.length) {
      html += ui.sub('Authority section', res.authority.length + ' records') + ui.table(res.authority, { limit: 20 });
    }
    if (res.additional && res.additional.length) {
      html += ui.sub('Additional section', res.additional.length + ' records') + ui.table(res.additional, { limit: 20 });
    }
    return html;
  }

  NF.tool({
    slug: 'dnssec-validator', name: 'DNSSEC Validator', cat: CAT,
    desc: 'Checks DS and DNSKEY presence and the resolver AD flag for a domain.',
    source: SOURCE + ' · validation performed by the recursive resolver',
    note: 'NETFORGE does not re-implement DNSSEC cryptography. The AD flag is set by the validating resolver (Google or Cloudflare); the DS/DNSKEY records show whether the zone is signed and delegated securely.',
    fields: [
      { id: 'domain', label: 'Domain', value: 'cloudflare.com', required: true, placeholder: 'example.com' },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Validate DNSSEC',
    async run(v) {
      const [chain, dns] = await Promise.all([
        NF.api('dns' + NF.qs({ action: 'chain', name: v.name_domain || v.domain, resolver: v.resolver })),
        NF.api('dns' + NF.qs({ name: v.domain, type: 'A', resolver: v.resolver })),
      ]);
      return { domain: v.domain, resolver: v.resolver, chain, dns };
    },
    render(d) {
      const leaf = d.chain.levels[d.chain.levels.length - 1] || {};
      const signed = leaf.dnskey && leaf.dnskey.count > 0;
      const ds = leaf.ds && leaf.ds.count > 0;
      const validated = Boolean(d.dns.flags.authenticatedData || (leaf.dnskey && leaf.dnskey.authenticatedData));
      const verdict = validated ? ['Validated', 'ok', 'The resolver validated signatures for this answer (AD flag set).'] :
        signed && !ds ? ['Signed but no DS', 'warn', 'The zone publishes DNSKEY records but the parent has no DS record, so the chain of trust is broken (island of security).'] :
          signed ? ['Signed, validation not confirmed', 'warn', 'DNSKEY records exist, but the resolver did not set the AD flag for this query.'] :
            ['Not signed', 'err', 'No DNSKEY records found for the zone. The domain is not DNSSEC-signed.'];
      return '<div class="nf-strip">' + ui.badge(verdict[0], verdict[1]) + ui.pill('domain ' + d.domain, 'muted') + ui.pill(d.resolver, 'info') + '</div>' +
        '<p style="font-size:11px;color:var(--muted);line-height:1.7;margin:4px 0 10px">' + verdict[2] + '</p>' +
        ui.stats([
          { label: 'DS at parent', value: ds ? 'yes (' + leaf.ds.count + ')' : 'no' },
          { label: 'DNSKEY records', value: signed ? leaf.dnskey.count : 0 },
          { label: 'AD flag', value: d.dns.flags.authenticatedData ? 'set' : 'not set' },
          { label: 'RCODE', value: d.dns.statusText },
        ]) +
        ui.sub('Zone chain') +
        ui.table(d.chain.levels.map((l) => ({
          zone: l.zone, role: l.role,
          ds: l.ds && l.ds.count ? l.ds.count + ' DS' : l.ds && l.ds.error ? 'error' : 'none',
          dnskey: l.dnskey && l.dnskey.count ? l.dnskey.count + ' keys' : 'none',
          algorithms: l.dnskey && l.dnskey.algorithms ? l.dnskey.algorithms.join(', ') : '—',
          validated: l.dnskey && l.dnskey.authenticatedData ? 'yes' : 'no',
        })), { limit: 12 });
    },
  });

  NF.tool({
    slug: 'soa-lookup', name: 'SOA Lookup', cat: CAT,
    desc: 'Reads the Start of Authority record: primary nameserver, serial and refresh timers.',
    source: SOURCE,
    fields: [
      { id: 'domain', label: 'Domain', value: 'example.com', required: true },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Query SOA',
    run: (v) => NF.api('dns' + NF.qs({ name: v.domain, type: 'SOA', resolver: v.resolver })),
    render(res) {
      const soa = res.answer.find((a) => a.extra && a.extra.mname);
      if (!soa) return flagsRow(res) + '<div class="nf-empty">No SOA record returned. The domain may not exist or the resolver refused the query.</div>';
      const e = soa.extra;
      return flagsRow(res) +
        ui.kv({ zone: res.query.name, primaryNameserver: e.mname, responsible: e.rname, serial: e.serial, refresh: e.refresh + 's', retry: e.retry + 's', expire: e.expire + 's', negativeTtl: e.minimum + 's', ttl: soa.ttl + 's' }) +
        ui.sub('Raw record') + ui.pre(soa.name + ' ' + soa.ttl + ' IN SOA ' + soa.data) +
        ui.note('The serial number changes when the zone is updated. Refresh/retry/expire control secondary nameserver behaviour; the minimum field sets the negative-caching TTL (RFC 2308).');
    },
  });

  NF.tool({
    slug: 'srv-lookup', name: 'SRV Lookup', cat: CAT,
    desc: 'Resolves service location records with priority, weight, port and target.',
    source: SOURCE,
    fields: [
      { id: 'name', label: 'Service name', value: '_sip._tcp.sip2sip.info', required: true, hint: 'Format: _service._proto.name (for example _xmpp-server._tcp.example.com)' },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Query SRV',
    run: (v) => NF.api('dns' + NF.qs({ name: v.name, type: 'SRV', resolver: v.resolver })),
    render(res) {
      const rows = res.answer.filter((a) => a.type === 'SRV').map((a) => Object.assign({ name: a.name, ttl: a.ttl + 's' }, a.extra || {}));
      return flagsRow(res) + (rows.length
        ? ui.table(rows) + ui.note('Lower priority is tried first. Weight distributes load among records with the same priority.')
        : '<div class="nf-empty">No SRV records. Check the _service._proto prefix — a missing SRV record often means the service is not advertised over DNS.</div>') + rawSections(res);
    },
  });

  NF.tool({
    slug: 'caa-lookup', name: 'CAA Lookup', cat: CAT,
    desc: 'Checks which certificate authorities may issue certificates for a domain.',
    source: SOURCE,
    fields: [
      { id: 'domain', label: 'Domain', value: 'google.com', required: true },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Query CAA',
    run: (v) => NF.api('dns' + NF.qs({ name: v.domain, type: 'CAA', resolver: v.resolver })),
    render(res) {
      const rows = res.answer.filter((a) => a.type === 'CAA').map((a) => Object.assign({ name: a.name, ttl: a.ttl + 's' }, a.extra || {}));
      const issue = rows.filter((r) => r.tag === 'issue');
      const wild = rows.filter((r) => r.tag === 'issuewild');
      const iodef = rows.filter((r) => r.tag === 'iodef');
      return flagsRow(res) + (rows.length
        ? ui.table(rows) +
          ui.sub('Interpretation') +
          ui.kv({
            issuanceRestricted: issue.length ? 'yes' : 'no (any CA may issue)',
            allowedAuthorities: issue.map((r) => r.value || '(deny all)').join(', ') || '—',
            wildcardPolicy: wild.length ? wild.map((r) => r.value).join(', ') : 'falls back to issue',
            reporting: iodef.map((r) => r.value).join(', ') || 'not configured',
          }) +
          ui.note('CAA records are advisory to certificate authorities. A CA that ignores CAA can still issue; browsers do not enforce CAA directly.')
        : '<div class="nf-empty">No CAA records. Without CAA, any publicly trusted CA may issue a certificate for this domain. Absence is not an error — it is a policy gap.</div>');
    },
  });

  NF.tool({
    slug: 'dns-response-analyzer', name: 'DNS Response Analyzer', cat: CAT,
    desc: 'Full response inspection: RCODE, flags, TTLs, answer, authority and additional sections.',
    source: SOURCE,
    fields: [
      { id: 'name', label: 'Name', value: 'example.com', required: true },
      { id: 'type', label: 'Record type', type: 'select', options: TYPES, value: 'A' },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Analyze response',
    run: (v) => NF.api('dns' + NF.qs({ name: v.name, type: v.type, resolver: v.resolver })),
    render(res) {
      return flagsRow(res) + ui.kv({
        query: res.query.name, type: res.query.type, resolver: res.resolverName,
        status: res.statusText + ' (' + res.status + ')', answerCount: res.answerCount,
        minTtl: res.minTtl + 's', maxTtl: res.maxTtl + 's', latency: res.ms + ' ms',
        authenticatedData: res.flags.authenticatedData, authoritative: res.flags.authoritative,
        truncated: res.flags.truncated, recursionAvailable: res.flags.recursionAvailable,
      }) +
        ui.sub('Answer', res.answerCount + ' records') + answerTable(res, res.query.type) +
        rawSections(res) +
        (res.comment ? ui.note(NF.esc(res.comment)) : '') +
        ui.note('RCODE 3 (NXDOMAIN) means the name does not exist. RCODE 2 (SERVFAIL) often points to DNSSEC validation failure or an unreachable authoritative server. TTLs are what remains in the resolver cache, not necessarily the zone default.');
    },
  });

  NF.tool({
    slug: 'dns-cache-checker', name: 'DNS Cache Checker', cat: CAT,
    desc: 'Compares answers and remaining TTLs across three independent public resolvers.',
    source: 'Google Public DNS · Cloudflare 1.1.1.1 · AdGuard DNS',
    fields: [
      { id: 'name', label: 'Name', value: 'cloudflare.com', required: true },
      { id: 'type', label: 'Record type', type: 'select', options: ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'CAA'], value: 'A' },
    ],
    submit: 'Compare caches',
    run: (v) => NF.api('dns' + NF.qs({ action: 'multi', name: v.name, type: v.type })),
    render(d) {
      return ui.stats([
        { label: 'Responding', value: d.availability.responding + '/' + d.availability.total },
        { label: 'Answers consistent', value: d.consistent ? 'yes' : 'no' },
        { label: 'TTL spread', value: d.ttlSpread ? d.ttlSpread.spread + 's' : '—' },
        { label: 'Type', value: d.type },
      ]) +
        (d.ttlSpread ? '<div style="margin-top:10px">' + ui.bars(d.results.filter((r) => !r.error).map((r) => ({ label: r.resolverName, value: r.minTtl || 0, text: (r.minTtl || 0) + 's TTL' })), { max: Math.max(1, d.ttlSpread.max) }) + '</div>' : '') +
        ui.sub('Per-resolver answers') +
        d.results.map((r) => '<div style="margin-bottom:8px">' + ui.kv({
          resolver: r.resolverName, status: r.error ? 'unavailable' : r.statusText,
          answers: r.error ? r.error : ((r.records || r.answer).map((a) => a.data).join(', ') || 'none'),
          ttl: r.error ? '—' : (r.minTtl !== null ? r.minTtl + 's' : '—'),
          latency: r.ms !== undefined ? r.ms + ' ms' : '—',
        }) + '</div>').join('') +
        ui.note('Different TTLs usually mean one resolver cached the answer more recently. This compares public resolvers; it cannot inspect a specific ISP or operating-system cache. Consistent answers across all three are good evidence that the record set is stable.');
    },
  });

  NF.tool({
    slug: 'dnssec-chain-viewer', name: 'DNSSEC Chain Viewer', cat: CAT,
    desc: 'Walks the delegation chain from the root to the zone, showing DS and DNSKEY records at each level.',
    source: SOURCE,
    fields: [{ id: 'domain', label: 'Domain', value: 'nic.cz', required: true, hint: 'Try a signed zone: nic.cz, cloudflare.com, ietf.org' }],
    submit: 'Walk the chain',
    run: (v) => NF.api('dns' + NF.qs({ action: 'chain', name: v.domain })),
    render(d) {
      const levels = d.levels || [];
      return '<div class="nf-strip">' +
        ui.badge(d.summary.dnssecSigned ? 'Zone signed' : 'Not signed', d.summary.dnssecSigned ? 'ok' : 'err') +
        ui.badge(d.summary.dsPresent ? 'DS delegation found' : 'No DS', d.summary.dsPresent ? 'ok' : 'warn') +
        ui.badge(d.summary.validated ? 'AD validated' : 'AD not set', d.summary.validated ? 'ok' : 'warn') + '</div>' +
        ui.table(levels.map((l) => ({
          zone: l.zone, role: l.role,
          ds: l.ds && l.ds.error ? 'error' : l.ds && l.ds.count ? l.ds.records.map((r) => 'tag ' + r.keyTag + ' · alg ' + r.algorithm).join('; ') : 'none',
          dnskey: l.dnskey && l.dnskey.count ? l.dnskey.count + ' (' + (l.dnskey.algorithms || []).join(', ') + ')' : l.dnskey && l.dnskey.error ? 'error' : 'none',
          status: l.dnskey && l.dnskey.authenticatedData ? 'validated' : 'not validated',
        })), { limit: 10 }) +
        ui.sub('Key detail', 'DNSKEY flags 257 = KSK, 256 = ZSK') +
        levels.filter((l) => l.dnskey && l.dnskey.keys && l.dnskey.keys.length).map((l) => ui.sub(l.zone) +
          ui.table(l.dnskey.keys.map((k) => ({ keyTag: k.keyTag, role: k.ksk ? 'KSK' : 'ZSK', algorithm: k.algorithmName, flags: k.flags })), { limit: 8 })).join('') +
        ui.note('A secure chain needs a DS record at the parent and a matching DNSKEY in the child. An unsigned zone simply has no DNSKEY at the leaf. ' + NF.esc(d.summary.note));
    },
  });

  NF.tool({
    slug: 'dns-record-diff', name: 'DNS Record Diff', cat: CAT,
    desc: 'Compares the record set of two names (or two times) and lists added, removed and unchanged values.',
    source: SOURCE,
    fields: [
      { type: 'group', fields: [
        { id: 'a', label: 'Name A', value: 'example.com', required: true },
        { id: 'b', label: 'Name B', value: 'www.example.com', required: true },
      ] },
      { id: 'type', label: 'Record type', type: 'select', options: TYPES, value: 'A' },
      { id: 'resolver', label: 'Resolver', type: 'select', options: RESOLVERS, value: 'google' },
    ],
    submit: 'Compare records',
    async run(v) {
      const [a, b] = await Promise.all([
        NF.api('dns' + NF.qs({ name: v.a, type: v.type, resolver: v.resolver })),
        NF.api('dns' + NF.qs({ name: v.b, type: v.type, resolver: v.resolver })),
      ]);
      return { a: v.a, b: v.b, type: v.type, left: a, right: b };
    },
    render(d) {
      const norm = (r) => (r.records || r.answer || []).map((x) => x.data.trim().replace(/\.$/, ''));
      const A = norm(d.left), B = norm(d.right);
      const onlyA = A.filter((x) => !B.includes(x));
      const onlyB = B.filter((x) => !A.includes(x));
      const same = A.filter((x) => B.includes(x));
      const col = (title, arr, tone) => '<div class="nf-card"><h4>' + NF.esc(title) + ' ' + ui.pill(arr.length, tone) + '</h4>' +
        (arr.length ? arr.map((x) => '<div class="nf-pill ' + tone + '" style="display:block;margin-bottom:3px">' + NF.esc(x) + '</div>').join('') : '<div class="nf-empty">none</div>') + '</div>';
      return '<div class="nf-strip">' + ui.badge(onlyA.length || onlyB.length ? 'Different' : 'Identical', onlyA.length || onlyB.length ? 'warn' : 'ok') +
        ui.pill(d.a + ' vs ' + d.b, 'muted') + ui.pill(d.type, 'info') + '</div>' +
        '<div class="nf-grid-3">' + col('Only in ' + d.a, onlyA, 'err') + col('Only in ' + d.b, onlyB, 'ok') + col('In both', same, 'muted') + '</div>' +
        ui.sub('Responses') + ui.kv({
          leftStatus: d.left.statusText, rightStatus: d.right.statusText,
          leftTtl: d.left.minTtl !== null ? d.left.minTtl + 's' : '—', rightTtl: d.right.minTtl !== null ? d.right.minTtl + 's' : '—',
          leftCount: d.left.answerCount, rightCount: d.right.answerCount,
        }) +
        ui.note('Comparison is on record data with trailing dots removed. TTL differences are not treated as record differences; use the Cache Checker for TTL analysis.');
    },
  });
})();
