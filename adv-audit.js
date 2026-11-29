/* NETFORGE — Website Audit Report. Aggregates live DNS, TLS, HTTP and HTML measurements. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  let last = null;
  let busy = false;

  function score(checks) {
    const weight = checks.reduce((s, c) => s + (c.weight || 1), 0);
    const got = checks.reduce((s, c) => s + (c.pass ? (c.weight || 1) : c.warn ? (c.weight || 1) * 0.5 : 0), 0);
    return Math.round((got / Math.max(1, weight)) * 100);
  }
  function grade(pct) {
    return pct >= 90 ? 'A' : pct >= 75 ? 'B' : pct >= 60 ? 'C' : pct >= 40 ? 'D' : 'F';
  }
  const tone = (pct) => (pct >= 85 ? 'ok' : pct >= 60 ? 'warn' : 'err');

  function seoChecks(site) {
    const h = site.html;
    return [
      { label: 'Title tag', pass: Boolean(h.title), warn: h.title && (h.titleLength < 15 || h.titleLength > 65), detail: h.title ? h.title + ' (' + h.titleLength + ' chars)' : 'missing' },
      { label: 'Meta description', pass: Boolean(h.description), warn: h.description && (h.descriptionLength < 50 || h.descriptionLength > 160), detail: h.description ? h.descriptionLength + ' characters' : 'missing' },
      { label: 'Canonical URL', pass: Boolean(h.canonical), detail: h.canonical || 'missing' },
      { label: 'Open Graph title + image', pass: Boolean(h.openGraph['og:title'] && h.openGraph['og:image']), warn: Boolean(h.openGraph['og:title'] || h.openGraph['og:image']), detail: Object.keys(h.openGraph).join(', ') || 'none' },
      { label: 'Single H1', pass: h.headings.h1 === 1, warn: h.headings.h1 > 1, detail: h.headings.h1 + ' h1 elements' },
      { label: 'Language declared', pass: Boolean(h.lang), detail: h.lang || 'missing lang attribute' },
      { label: 'Indexable', pass: !/noindex/i.test(h.robotsMeta || ''), detail: h.robotsMeta || 'no robots meta (indexable)' },
      { label: 'Mobile viewport', pass: Boolean(h.viewport), detail: h.viewport || 'missing' },
      { label: 'Structured data', pass: h.structuredData.blocks > 0, warn: false, detail: h.structuredData.types.join(', ') || 'no JSON-LD' },
      { label: 'Image alt coverage', pass: h.images.total === 0 || h.images.missingAlt / Math.max(1, h.images.total) < 0.2, warn: h.images.missingAlt > 0, detail: h.images.missingAlt + ' of ' + h.images.total + ' images lack alt' },
      { label: 'HTTPS', pass: /^https:/i.test(site.finalUrl), detail: site.finalUrl },
    ];
  }

  function perfChecks(site) {
    const ttfb = site.ttfb && site.ttfb.summary ? site.ttfb.summary.median : site.timings.ttfbMs;
    return [
      { label: 'TTFB under 500 ms', pass: ttfb !== null && ttfb < 500, warn: ttfb !== null && ttfb < 1000, detail: ttfb + ' ms median' },
      { label: 'Compression enabled', pass: site.compression && site.compression.best && site.compression.best !== 'none', detail: site.compression && site.compression.best ? site.compression.best + ' used' : 'none detected' },
      { label: 'HTTP/2', pass: Boolean(site.http2 && site.http2.supported), detail: site.http2 && site.http2.alpn ? 'ALPN ' + (site.http2.alpn.negotiated || 'none') : 'not negotiated' },
      { label: 'HTTP/3 advertised', pass: Boolean(site.http3 && site.http3.advertised), warn: !(site.http3 && site.http3.advertised), detail: site.http3 && site.http3.advertised ? 'alt-svc h3' : 'no h3 advertisement' },
      { label: 'HTML under 500 KB', pass: site.responseBytes < 500 * 1024, warn: site.responseBytes < 1024 * 1024, detail: NF.fmt.bytes(site.responseBytes) },
      { label: 'Short redirect chain', pass: (site.redirects ? site.redirects.count : 0) <= 2, warn: (site.redirects ? site.redirects.count : 0) <= 4, detail: (site.redirects ? site.redirects.count : 0) + ' redirects' },
      { label: 'Lazy-loaded images', pass: site.html.images.total === 0 || site.html.images.lazy > 0, warn: site.html.images.total > 0, detail: site.html.images.lazy + ' of ' + site.html.images.total + ' lazy' },
    ];
  }

  function tlsChecks(tls) {
    const t = tls.tls;
    const leaf = t.leaf || {};
    const deprecated = (tls.versions.results || []).filter((v) => v.supported && (v.version === 'TLSv1' || v.version === 'TLSv1.1'));
    return [
      { label: 'Certificate chain trusted', pass: Boolean(t.trusted), detail: t.trusted ? 'verified by OpenSSL trust store' : t.trustError || 'not trusted' },
      { label: 'Hostname matches certificate', pass: Boolean(t.hostnameMatch), detail: t.hostnameMatch ? 'SAN matches' : 'mismatch' },
      { label: 'Not expiring within 30 days', pass: leaf.daysRemaining !== null && leaf.daysRemaining > 30, warn: leaf.daysRemaining !== null && leaf.daysRemaining > 7, detail: leaf.daysRemaining !== null ? leaf.daysRemaining + ' days remaining' : 'unknown' },
      { label: 'TLS 1.2 or newer only', pass: deprecated.length === 0, detail: deprecated.length ? 'accepts ' + deprecated.map((d) => d.label).join(', ') : 'no deprecated versions' },
      { label: 'HSTS enabled', pass: tls.http.hsts && tls.http.hsts.present, warn: tls.http.hsts && tls.http.hsts.maxAge !== null, detail: tls.http.hsts && tls.http.hsts.value || 'missing' },
    ];
  }

  function dnsChecks(dns, dmarc) {
    const recs = dns.records || {};
    const txt = (recs.TXT && recs.TXT.answer) || [];
    const spf = txt.some((a) => /v=spf1/i.test(a.data));
    const dmarcFound = (dmarc.answer || []).some((a) => /v=DMARC1/i.test(a.data));
    return [
      { label: 'A record present', pass: (recs.A && recs.A.answerCount > 0) || (recs.AAAA && recs.AAAA.answerCount > 0), detail: ((recs.A && recs.A.answer) || []).map((a) => a.data).join(', ') || 'no address record' },
      { label: 'SOA present', pass: recs.SOA && recs.SOA.answerCount > 0, detail: recs.SOA && recs.SOA.answerCount ? 'authoritative data available' : 'missing' },
      { label: 'DNSSEC validated (AD)', pass: Boolean(recs.A && recs.A.flags && recs.A.flags.authenticatedData), warn: false, detail: recs.A && recs.A.flags && recs.A.flags.authenticatedData ? 'AD flag set by resolver' : 'resolver did not set AD' },
      { label: 'SPF record', pass: spf, detail: spf ? 'v=spf1 present' : 'no SPF TXT record' },
      { label: 'DMARC record', pass: dmarcFound, detail: dmarcFound ? 'v=DMARC1 present' : 'no _dmarc TXT record' },
      { label: 'MX records', pass: (recs.MX && recs.MX.answerCount > 0), warn: true, detail: ((recs.MX && recs.MX.answer) || []).map((a) => a.data).join(', ') || 'no MX' },
    ];
  }

  function renderChecks(checks) {
    return checks.map((c) => ui.check(c.pass ? 'pass' : c.warn ? 'warn' : 'fail', c.label, c.detail)).join('');
  }

  function scoreTable(scores) {
    return ui.table(Object.entries(scores).map(([k, v]) => ({ area: k, score: v + '%', grade: grade(v) })), { limit: 10 });
  }

  function pageHTML() {
    return '<section class="panel"><div class="panel-head"><span>AUDIT TARGET</span><span>REAL MEASUREMENTS ONLY</span></div><div class="nf-panel-body">' +
      '<form id="audit-form"><div class="nf-row"><div class="nf-field" style="flex:2"><label for="audit-url">Website URL</label><input class="form-control" id="audit-url" value="https://example.com" placeholder="https://example.com" required></div>' +
      '<div class="nf-field"><label for="audit-ct">Include CT issuance history</label><select class="form-control" id="audit-ct"><option value="1">Yes (slower)</option><option value="0">No</option></select></div>' +
      '<div class="nf-field" style="display:flex;align-items:flex-end"><button class="btn" type="submit" style="width:100%">Run full audit →</button></div></div></form>' +
      '<div class="nf-hint">Collects DNS records, DNSSEC status, TLS chain and versions, HTTP headers, security posture, compression, protocol support, metadata and redirects. Nothing is simulated.</div>' +
      '<div id="audit-out" style="margin-top:12px"><div class="nf-empty">Run an audit to generate a report. Exports become available afterwards.</div></div>' +
      '</div></section>';
  }

  function auditHTML(a) {
    const tabs = [
      { id: 'summary', label: 'Summary', html: summaryPanel(a) },
      { id: 'security', label: 'Security', html: securityPanel(a) },
      { id: 'seo', label: 'SEO & metadata', html: '<div class="nf-card">' + renderChecks(a.checks.seo) + '</div>' + ui.sub('Meta tags') + ui.table(Object.entries(Object.assign({ title: a.site.html.title, description: a.site.html.description }, a.site.html.openGraph, a.site.html.twitter)).map(([k, v]) => ({ tag: k, value: v })), { limit: 30 }) },
      { id: 'perf', label: 'Performance', html: perfPanel(a) },
      { id: 'tls', label: 'TLS', html: tlsPanel(a) },
      { id: 'dns', label: 'DNS', html: dnsPanel(a) },
      { id: 'tech', label: 'Technology', html: '<div class="nf-card">' + (a.site.tech.length ? a.site.tech.map((t) => ui.check('info', t.name, t.category + ' · ' + t.evidence)).join('') : '<div class="nf-empty">No technology markers detected from headers or HTML.</div>') + '</div>' },
      { id: 'redirects', label: 'Redirects', html: '<div class="nf-card">' + (a.site.redirects.hops || []).map((h) => '<div class="nf-line"><span class="nf-mono" style="font-size:9px;word-break:break-all">' + NF.esc(h.url) + '</span><span>' + ui.pill(h.status, h.status < 400 ? 'ok' : 'info') + '</span></div>').join('') + '</div>' + ui.note('Redirect chain followed by the NETFORGE server; up to 8 hops.') },
    ];
    return '<div class="nf-strip">' + ui.badge('Overall ' + grade(a.overall) + ' · ' + a.overall + '%', tone(a.overall)) +
      ui.pill(a.site.finalUrl, 'info') + ui.pill('audited ' + NF.fmt.date(a.generatedAt), 'muted') +
      (a.site.status !== 200 ? ui.badge('HTTP ' + a.site.status, 'warn') : ui.badge('HTTP 200', 'ok')) + '</div>' +
      '<div class="button-row" style="margin:4px 0 10px"><button class="nf-mini" data-audit-export="json">DOWNLOAD JSON</button>' +
      '<button class="nf-mini" data-audit-export="txt">DOWNLOAD TXT</button>' +
      '<button class="nf-mini" data-audit-export="csv">DOWNLOAD CSV</button>' +
      '<button class="nf-mini" data-audit-export="pdf">SAVE PDF REPORT</button>' +
      '<button class="nf-mini" data-audit-export="copy">COPY SUMMARY</button></div>' +
      ui.tabs(tabs, 'summary');
  }

  function summaryPanel(a) {
    const findings = [];
    for (const [area, list] of Object.entries(a.checks)) {
      for (const c of list) if (!c.pass && !c.warn) findings.push({ area, label: c.label, detail: c.detail });
    }
    return ui.stats([
      { label: 'Overall', value: a.overall + '%' }, { label: 'Security', value: a.scores.security + '%' },
      { label: 'SEO', value: a.scores.seo + '%' }, { label: 'Performance', value: a.scores.performance + '%' },
      { label: 'TLS', value: a.scores.tls + '%' }, { label: 'DNS', value: a.scores.dns + '%' },
    ]) +
      ui.sub('Score breakdown') + scoreTable(a.scores) +
      ui.sub('Top issues', findings.length + ' failed checks') +
      (findings.length ? ui.table(findings.map((f) => ({ area: f.area, check: f.label, detail: f.detail })), { limit: 30 }) : '<div class="nf-empty">No failed checks. Review the warnings section for hardening opportunities.</div>') +
      ui.sub('Host facts') + ui.kv({
        finalUrl: a.site.finalUrl, ip: a.site.ip, server: a.site.server, contentType: a.site.contentType,
        ttfb: a.site.timings.ttfbMs + ' ms', total: a.site.timings.totalMs + ' ms',
        htmlBytes: NF.fmt.bytes(a.site.responseBytes), title: a.site.html.title,
        certIssuer: a.tls.tls.leaf ? a.tls.tls.leaf.issuerText : '—', certDays: a.tls.tls.leaf ? a.tls.tls.leaf.daysRemaining : '—',
        nameservers: (a.dns.records.NS && a.dns.records.NS.answer || []).map((x) => x.data).join(', ') || '—',
      });
  }

  function securityPanel(a) {
    return '<div class="nf-card" style="margin-bottom:10px">' + (a.site.security.checks || []).map((c) => ui.check(c.status, c.label, c.detail)).join('') + '</div>' +
      ui.sub('Headers') + ui.table(Object.entries(a.site.headers).map(([k, v]) => ({ header: k, value: Array.isArray(v) ? v.join(' | ') : v })), { limit: 40 }) +
      ui.sub('CSP') + ui.kv({ present: a.site.csp.present, grade: a.site.csp.grade, directives: a.site.csp.directiveCount }) +
      (a.site.csp.issues.length ? a.site.csp.issues.map((i) => ui.check(i.severity === 'high' ? 'fail' : 'warn', i.severity, i.message)).join('') : '') +
      ui.sub('Cookies') + (a.site.cookies.length ? ui.table(a.site.cookies.map((c) => ({ name: c.name, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite || 'missing', issues: c.issues.join(' ') || 'none' }))) : '<div class="nf-empty">No cookies set on the audited response.</div>');
  }

  function perfPanel(a) {
    return '<div class="nf-card">' + renderChecks(a.checks.performance) + '</div>' +
      ui.sub('TTFB samples') + ui.table((a.site.ttfb.samples || []).map((s) => ({ sample: s.seq, status: s.status, dns: s.dnsMs, connect: s.connectMs, ttfb: s.ttfbMs, total: s.totalMs }))) +
      ui.sub('Compression') + ui.table((a.site.compression.results || []).map((r) => ({ requested: r.encodingRequested, encoding: r.contentEncoding, wire: r.wireBytes, decoded: r.decodedBytes })));
  }

  function tlsPanel(a) {
    const t = a.tls.tls;
    return '<div class="nf-card">' + renderChecks(a.checks.tls) + '</div>' +
      ui.kv({
        trusted: t.trusted, protocol: t.protocol, cipher: t.cipher ? t.cipher.name : '—',
        subject: t.leaf ? t.leaf.subjectText : '—', issuer: t.leaf ? t.leaf.issuerText : '—',
        validFrom: t.leaf ? NF.fmt.day(t.leaf.validFrom) : '—', validTo: t.leaf ? NF.fmt.day(t.leaf.validTo) : '—',
        daysRemaining: t.leaf ? t.leaf.daysRemaining : '—', serial: t.leaf ? t.leaf.serial : '—',
        sha256: t.leaf ? t.leaf.fingerprintSha256 : '—',
      }) +
      ui.sub('TLS versions') + ui.table((a.tls.versions.results || []).map((v) => ({ version: v.label, supported: v.supported, cipher: v.cipher, error: v.error }))) +
      ui.sub('Chain') + ui.table((t.chain || []).map((c) => ({ subject: c.subjectText, issuer: c.issuerText, validTo: NF.fmt.day(c.validTo), ca: c.isCA ? 'CA' : 'leaf' }))) +
      (a.ct && a.ct.certificates ? ui.sub('CT issuance') + ui.kv({ total: a.ct.total, source: a.ct.source, uniqueIssuers: a.ct.summary ? a.ct.summary.uniqueIssuers : '—', expired: a.ct.summary ? a.ct.summary.expired : '—' }) : '');
  }

  function dnsPanel(a) {
    return '<div class="nf-card">' + renderChecks(a.checks.dns) + '</div>' +
      ui.sub('Records') + ui.table(Object.entries(a.dns.records).map(([type, r]) => ({
        type, status: r.statusText || (r.error ? 'error' : '—'), count: (r.answer || []).length,
        answers: (r.answer || []).map((x) => x.data).join(', ').slice(0, 260),
      })), { limit: 20 }) +
      ui.note('DNS was queried over HTTPS from the NETFORGE server. TTLs are shown in the raw record view of the DNS tools.');
  }

  function buildExport(a) {
    return {
      tool: 'NETFORGE Website Audit', generatedAt: a.generatedAt,
      target: a.site.finalUrl, overall: a.overall, scores: a.scores,
      summary: {
        status: a.site.status, ip: a.site.ip, server: a.site.server, title: a.site.html.title,
        description: a.site.html.description, htmlBytes: a.site.responseBytes, ttfbMs: a.site.timings.ttfbMs,
        securityGrade: a.site.security.grade, redirects: a.site.redirects.count,
        tlsIssuer: a.tls.tls.leaf ? a.tls.tls.leaf.issuerText : null, certDays: a.tls.tls.leaf ? a.tls.tls.leaf.daysRemaining : null,
        dnssec: a.dns.records.A && a.dns.records.A.flags ? a.dns.records.A.flags.authenticatedData : null,
      },
      checks: a.checks,
      technologies: a.site.tech,
      headers: a.site.headers,
      tls: { trusted: a.tls.tls.trusted, protocol: a.tls.tls.protocol, cipher: a.tls.tls.cipher, versions: a.tls.versions, chain: (a.tls.tls.chain || []).map((c) => ({ subject: c.subjectText, issuer: c.issuerText, validTo: c.validTo })) },
      dns: a.dns,
      redirects: a.site.redirects,
      measurements: {
        timings: a.site.timings, ttfbSamples: a.site.ttfb, compression: a.site.compression,
        http2: a.site.http2, http3: a.site.http3, validation: a.site.validation,
      },
      ct: a.ct ? { total: a.ct.total, issuers: a.ct.issuers, source: a.ct.source } : null,
      sources: ['Direct HTTP request', 'TLS handshake (Node)', 'Google Public DNS DoH', 'CertSpotter CT'],
    };
  }

  function mount(root) {
    const form = root.querySelector('#audit-form');
    const out = root.querySelector('#audit-out');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      const url = root.querySelector('#audit-url').value.trim();
      const withCt = root.querySelector('#audit-ct').value === '1';
      out.innerHTML = '<div class="loading"><span class="spinner"></span> Collecting live measurements (DNS, TLS, HTTP, headers)…</div>';
      try {
        const site = await NF.api('site' + NF.qs({ url }));
        const host = new URL(site.finalUrl).hostname;
        const [tls, dns, dmarc, ct] = await Promise.all([
          NF.api('tls' + NF.qs({ host })).catch((err) => ({ error: err.message })),
          NF.api('dns' + NF.qs({ action: 'recset', name: host })).catch((err) => ({ records: {}, error: err.message })),
          NF.api('dns' + NF.qs({ name: '_dmarc.' + host, type: 'TXT' })).catch(() => ({ answer: [] })),
          withCt ? NF.api('ct' + NF.qs({ domain: host, limit: 50 })).catch((err) => ({ error: err.message })) : Promise.resolve(null),
        ]);
        if (tls.error) throw new Error('TLS inspection failed: ' + tls.error + '. The site may not serve HTTPS.');
        const checks = { seo: seoChecks(site), performance: perfChecks(site), tls: tlsChecks(tls), dns: dnsChecks(dns, dmarc) };
        const scores = {
          security: site.security.score,
          seo: score(checks.seo),
          performance: score(checks.performance),
          tls: score(checks.tls),
          dns: score(checks.dns),
          validation: site.validation.counts.errors === 0 ? 100 : Math.max(0, 100 - site.validation.counts.errors * 15),
        };
        const overall = Math.round((scores.security * 0.25) + (scores.seo * 0.2) + (scores.performance * 0.2) + (scores.tls * 0.2) + (scores.dns * 0.1) + (scores.validation * 0.05));
        last = { generatedAt: new Date().toISOString(), site, tls, dns, ct, checks, scores, overall, host };
        out.innerHTML = auditHTML(last);
        NF.last = { slug: 'website-audit', name: 'Website Audit — ' + host, data: buildExport(last), html: '', at: last.generatedAt, source: 'Live DNS, TLS and HTTP' };
        NF.log('website-audit', { url: site.finalUrl }, true, 'Overall ' + last.overall + '% · ' + host);
        bindTabs(out);
      } catch (err) {
        out.innerHTML = ui.error(err);
      } finally { busy = false; }
    });

    function bindTabs(scope) {
      scope.querySelectorAll('[data-nf-tab]').forEach((btn) => btn.addEventListener('click', () => {
        scope.querySelectorAll('[data-nf-tab]').forEach((b) => b.classList.toggle('on', b === btn));
        scope.querySelectorAll('[data-nf-tabpanel]').forEach((p) => { p.style.display = p.dataset.nfTabpanel === btn.dataset.nfTab ? '' : 'none'; });
      }));
    }

    out.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-audit-export]');
      if (!btn || !last) return;
      const kind = btn.dataset.auditExport;
      const data = buildExport(last);
      if (kind === 'json') NF.exportJSON('website-audit-' + last.host, data);
      else if (kind === 'txt') NF.exportTXT('website-audit-' + last.host, data);
      else if (kind === 'csv') NF.exportCSV('website-audit-checks', Object.entries(last.checks).flatMap(([area, list]) => list.map((c) => ({ area, check: c.label, status: c.pass ? 'pass' : c.warn ? 'warn' : 'fail', detail: c.detail }))));
      else if (kind === 'pdf') NF.exportPDF('Website audit — ' + last.site.finalUrl, data, {
        tool: 'Website Audit', target: last.host, source: 'Live DNS, TLS and HTTP',
        subtitle: 'Area scores, individual checks, host facts, TLS, DNS and technologies for the audited site.',
        hero: { label: 'Overall score', value: data.overall + '% (' + grade(data.overall) + ')', note: last.site.finalUrl },
      });
      else if (kind === 'copy') NF.copy(JSON.stringify(data.summary, null, 2));
    });
  }

  function auditReportHTML(d) {
    const rows = Object.values(d.checks).flat().map((c) => ({ check: c.label, status: c.pass ? 'pass' : c.warn ? 'warn' : 'fail', detail: c.detail }));
    return '<h2>Overall score</h2><p><strong>' + d.overall + '% (' + grade(d.overall) + ')</strong> · ' + NF.esc(d.target) + ' · audited ' + NF.esc(NF.fmt.date(d.generatedAt)) + '</p>' +
      '<h2>Area scores</h2><table><thead><tr><th>Area</th><th>Score</th></tr></thead><tbody>' + Object.entries(d.scores).map(([k, v]) => '<tr><td>' + NF.esc(k) + '</td><td>' + v + '%</td></tr>').join('') + '</tbody></table>' +
      '<h2>Checks</h2><table><thead><tr><th>Check</th><th>Status</th><th>Detail</th></tr></thead><tbody>' + rows.map((r) => '<tr><td>' + NF.esc(r.check) + '</td><td>' + r.status + '</td><td>' + NF.esc(r.detail || '') + '</td></tr>').join('') + '</tbody></table>' +
      '<h2>Host facts</h2>' + NF.reportHTML(d.summary) +
      '<h2>TLS</h2>' + NF.reportHTML(d.tls) +
      '<h2>DNS records</h2>' + NF.reportHTML(d.dns.records) +
      '<h2>Technologies</h2><p>' + (d.technologies.map((t) => NF.esc(t.name + ' (' + t.category + ')')).join(', ') || 'none detected') + '</p>' +
      '<h2>Sources</h2><p>' + d.sources.map(NF.esc).join(' · ') + '</p>';
  }

  NF.page({
    slug: 'audit', title: 'Website Audit Report', crumb: 'Website Audit',
    eyebrow: 'NETFORGE / COMPREHENSIVE AUDIT',
    desc: 'One run combines DNS, DNSSEC, TLS, HTTP headers, security, SEO metadata, technology detection, performance and redirects — exportable as PDF, JSON, CSV or TXT.',
    render: pageHTML,
    mount,
  });
})();
