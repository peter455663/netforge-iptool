/* NETFORGE — platform pages: history, favorites, comparison, multi lookup, documentation. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const esc = NF.esc;

  /* --------------------------------------------------------------- history */

  NF.page({
    slug: 'history', title: 'Tool History', crumb: 'History',
    eyebrow: 'NETFORGE / ACTIVITY',
    desc: 'Every completed or failed check recorded in this browser, newest first. Nothing is uploaded.',
    render() {
      const list = NF.history();
      if (!list.length) return '<div class="nf-empty">No history yet. Run any tool and it is recorded here automatically.<div style="margin-top:10px"><a href="#tools" style="color:var(--green)">Browse tools →</a></div></div>';
      return '<div class="nf-strip">' + ui.pill(list.length + ' entries', 'info') + ui.pill('newest ' + NF.fmt.ago(list[0].ts), 'muted') +
        '<button class="nf-mini" data-hist-export>EXPORT JSON</button><button class="nf-mini danger" data-hist-clear>CLEAR</button></div>' +
        '<div class="nf-list">' + list.map((h, i) => '<div class="nf-line"><span style="overflow:hidden"><strong>' + esc(h.name) + ' <span class="nf-pill xs ' + (h.ok ? 'ok' : 'err') + '">' + (h.ok ? 'ok' : 'failed') + '</span></strong>' +
          '<small>' + esc(h.summary || '') + ' · ' + NF.fmt.date(h.ts) + '</small></span>' +
          '<span class="nf-line-actions"><button class="nf-mini" data-hist-open="' + i + '">OPEN TOOL</button></span></div>').join('') + '</div>' +
        ui.note('History stores the input values and a small result snapshot (up to 20 KB) per run, capped at 80 entries. Clear it at any time; nothing is sent to a server.');
    },
    mount(root) {
      root.addEventListener('click', (e) => {
        const open = e.target.closest('[data-hist-open]');
        if (open) {
          const h = NF.history()[Number(open.dataset.histOpen)];
          if (h) location.hash = h.slug;
          return;
        }
        if (e.target.closest('[data-hist-clear]')) {
          if (confirm('Clear local tool history?')) { NF.clearHistory(); NF.mountPage('history'); }
          return;
        }
        if (e.target.closest('[data-hist-export]')) NF.exportJSON('netforge-tool-history', NF.history());
      });
    },
  });

  /* ------------------------------------------------------------- favorites */

  NF.page({
    slug: 'favorites', title: 'Favorite Tools', crumb: 'Favorites',
    eyebrow: 'NETFORGE / PINNED',
    desc: 'Tools you marked with the star. Saved in this browser only.',
    render() {
      const favs = NF.favorites().filter((s) => NF.tools.has(s));
      if (!favs.length) return '<div class="nf-empty">No favorites yet. Open any tool and press the star to pin it here.<div style="margin-top:10px"><a href="#tools" style="color:var(--green)">Browse tools →</a></div></div>';
      return '<div class="nf-tool-grid">' + favs.map((s) => {
        const t = NF.tools.get(s);
        return '<button class="nf-tool" data-tool="' + esc(s) + '"><i>⌁</i><span><strong>' + esc(t.name) + '</strong><small>' + esc(t.desc || '') + '</small></span></button>';
      }).join('') + '</div>';
    },
    mount(root) {
      root.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => { location.hash = b.dataset.tool; }));
    },
  });

  /* --------------------------------------------------------------- compare */

  function flatten(v, prefix, out) {
    const res = out || {};
    const p = prefix || '';
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, val] of Object.entries(v)) flatten(val, p ? p + '.' + k : k, res);
    } else if (Array.isArray(v)) res[p] = v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' | ');
    else res[p] = v === null || v === undefined ? '' : String(v);
    return res;
  }

  NF.page({
    slug: 'compare', title: 'Compare Results', crumb: 'Compare Results',
    eyebrow: 'NETFORGE / DIFF',
    desc: 'Compare two JSON results field by field — useful for before/after DNS, TLS or header checks.',
    note: 'The second result can be pasted from an export or from another NETFORGE instance. Nothing is uploaded; comparison runs locally.',
    render() {
      const hist = NF.history().filter((h) => h.data);
      return '<div class="nf-grid-2">' +
        '<section class="panel"><div class="panel-head"><span>RESULT A</span><span>JSON</span></div><div class="nf-panel-body">' +
        (hist.length ? '<div class="nf-field"><label for="cmp-a-src">Load from history</label><select class="form-control" id="cmp-a-src"><option value="">— paste manually —</option>' + hist.map((h, i) => '<option value="' + i + '">' + esc(h.name + ' · ' + NF.fmt.date(h.ts)) + '</option>').join('') + '</select></div>' : '') +
        '<textarea class="form-control" id="cmp-a" rows="10" style="font:10px/1.6 \'DM Mono\',monospace" placeholder="Paste result A JSON"></textarea></div></section>' +
        '<section class="panel"><div class="panel-head"><span>RESULT B</span><span>JSON</span></div><div class="nf-panel-body">' +
        (hist.length ? '<div class="nf-field"><label for="cmp-b-src">Load from history</label><select class="form-control" id="cmp-b-src"><option value="">— paste manually —</option>' + hist.map((h, i) => '<option value="' + i + '">' + esc(h.name + ' · ' + NF.fmt.date(h.ts)) + '</option>').join('') + '</select></div>' : '') +
        '<textarea class="form-control" id="cmp-b" rows="10" style="font:10px/1.6 \'DM Mono\',monospace" placeholder="Paste result B JSON"></textarea></div></section></div>' +
        '<div class="button-row"><button class="btn" id="cmp-run">Compare →</button></div>' +
        '<div id="cmp-out" style="margin-top:12px"><div class="nf-empty">Load or paste two JSON results, then compare.</div></div>';
    },
    mount(root) {
      const hist = NF.history().filter((h) => h.data);
      const load = (idx, el) => {
        const h = hist[Number(idx)];
        if (h && el) el.value = JSON.stringify(h.data, null, 2);
      };
      root.querySelector('#cmp-a-src').addEventListener('change', (e) => load(e.target.value, root.querySelector('#cmp-a')));
      root.querySelector('#cmp-b-src').addEventListener('change', (e) => load(e.target.value, root.querySelector('#cmp-b')));
      root.querySelector('#cmp-run').addEventListener('click', () => {
        const out = root.querySelector('#cmp-out');
        let A, B;
        try { A = JSON.parse(root.querySelector('#cmp-a').value); } catch (e) { out.innerHTML = '<div class="nf-error"><strong>Result A is not valid JSON.</strong><span>' + esc(e.message) + '</span></div>'; return; }
        try { B = JSON.parse(root.querySelector('#cmp-b').value); } catch (e) { out.innerHTML = '<div class="nf-error"><strong>Result B is not valid JSON.</strong><span>' + esc(e.message) + '</span></div>'; return; }
        const fa = flatten(A), fb = flatten(B);
        const keys = Array.from(new Set(Object.keys(fa).concat(Object.keys(fb)))).sort();
        const rows = keys.map((k) => {
          const a = fa[k], b = fb[k];
          const same = JSON.stringify(a) === JSON.stringify(b);
          if (same) return null;
          return { field: k, a: a === undefined ? '(absent)' : a, b: b === undefined ? '(absent)' : b, state: a === undefined ? 'only B' : b === undefined ? 'only A' : 'changed' };
        }).filter(Boolean);
        out.innerHTML = '<div class="nf-strip">' + ui.badge(rows.length ? rows.length + ' differences' : 'Identical', rows.length ? 'warn' : 'ok') +
          ui.pill(keys.length + ' fields compared', 'muted') + '</div>' +
          (rows.length ? ui.table(rows, { limit: 200 }) : '<div class="nf-empty">No field-level differences.</div>');
      });
    },
  });

  /* ---------------------------------------------------------- multi lookup */

  NF.page({
    slug: 'multilookup', title: 'Multi Lookup', crumb: 'Multi Lookup',
    eyebrow: 'NETFORGE / BATCH',
    desc: 'Run DNS, routing and TLS checks for several targets in one pass and compare them in a table.',
    fields: [],
    render() {
      return '<div class="nf-grid-2"><section class="panel"><div class="panel-head"><span>TARGETS</span><span>MAX 8</span></div><div class="nf-panel-body">' +
        '<div class="nf-field"><label for="ml-targets">One domain or IP per line</label><textarea class="form-control" id="ml-targets" rows="8" style="font:10px/1.6 \'DM Mono\',monospace">example.com\ncloudflare.com\n1.1.1.1</textarea></div>' +
        '<div class="nf-strip"><label class="nf-pill"><input type="checkbox" id="ml-dns" checked style="margin-right:5px;accent-color:var(--green)">DNS A/AAAA</label>' +
        '<label class="nf-pill"><input type="checkbox" id="ml-ip" checked style="margin-right:5px;accent-color:var(--green)">Routing / IP info</label>' +
        '<label class="nf-pill"><input type="checkbox" id="ml-tls" checked style="margin-right:5px;accent-color:var(--green)">TLS</label></div>' +
        '<div class="button-row"><button class="btn" id="ml-run">Run lookup →</button></div></div></section>' +
        '<section class="panel"><div class="panel-head"><span>SUMMARY</span><span>AUTOMATIC</span></div><div class="nf-panel-body"><div id="ml-summary"><div class="nf-empty">Results populate as each target completes.</div></div></div></section></div>' +
        '<section class="panel" style="margin-top:12px"><div class="panel-head"><span>RESULTS</span><span id="ml-state">IDLE</span></div><div class="nf-panel-body"><div id="ml-out"><div class="nf-empty">Enter targets and run.</div></div></div></section>';
    },
    mount(root) {
      root.querySelector('#ml-run').addEventListener('click', async () => {
        const targets = root.querySelector('#ml-targets').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
        if (!targets.length) { NF.toast('Enter at least one target'); return; }
        const wantDns = root.querySelector('#ml-dns').checked;
        const wantIp = root.querySelector('#ml-ip').checked;
        const wantTls = root.querySelector('#ml-tls').checked;
        const out = root.querySelector('#ml-out');
        const summary = root.querySelector('#ml-summary');
        const stateEl = root.querySelector('#ml-state');
        stateEl.textContent = 'RUNNING';
        const started = Date.now();
        out.innerHTML = '<div class="loading"><span class="spinner"></span> Checking ' + targets.length + ' targets…</div>';
        const rows = [];
        for (const t of targets) {
          const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(t) || t.includes(':');
          const row = { target: t, ip: isIp ? t : '', ipv6: '', asn: '', country: '', tls: '', certDays: '', status: '' };
          const jobs = [];
          if (wantDns && !isIp) jobs.push(NF.api('dns' + NF.qs({ name: t, type: 'A' })).then((d) => { row.ip = (d.answer[0] || {}).data || ''; row.status = d.statusText; }).catch(() => {}));
          if (wantDns && !isIp) jobs.push(NF.api('dns' + NF.qs({ name: t, type: 'AAAA' })).then((d) => { row.ipv6 = (d.answer[0] || {}).data || ''; }).catch(() => {}));
          if (wantIp) jobs.push(NF.api('ip' + NF.qs({ action: 'lookup', resource: t })).then((d) => {
            const origins = d.routing && d.routing.origins ? d.routing.origins : [];
            row.asn = origins.map((o) => 'AS' + o.asn).join(', ');
            const geo = d.geo && d.geo.results ? d.geo.results.find((g) => !g.error) : null;
            row.country = geo ? (geo.countryCode || geo.country || '') : '';
          }).catch(() => {}));
          if (wantTls && !isIp) jobs.push(NF.api('tls' + NF.qs({ host: t })).then((d) => {
            row.tls = d.tls.trusted ? 'trusted' : 'untrusted';
            row.certDays = d.tls.leaf ? d.tls.leaf.daysRemaining : '';
            if (!row.status) row.status = 'HTTP ' + d.http.status;
          }).catch(() => { row.tls = 'failed'; }));
          await Promise.all(jobs);
          rows.push(row);
          out.innerHTML = ui.table(rows) + '<div class="nf-source"><span>' + rows.length + '/' + targets.length + ' completed</span><span>' + NF.fmt.date(new Date()) + '</span></div>';
        }
        stateEl.textContent = 'COMPLETE';
        const trusted = rows.filter((r) => r.tls === 'trusted').length;
        summary.innerHTML = ui.stats([
          { label: 'Targets', value: rows.length }, { label: 'With A record', value: rows.filter((r) => r.ip).length },
          { label: 'TLS trusted', value: trusted + '/' + rows.filter((r) => r.tls).length },
          { label: 'Elapsed', value: ((Date.now() - started) / 1000).toFixed(1) + 's' },
        ]) + '<div class="nf-hint" style="margin-top:8px">Click a column header? This table is static; export it with the buttons below.</div>' +
          '<div class="button-row"><button class="nf-mini" data-ml-export="json">JSON</button><button class="nf-mini" data-ml-export="csv">CSV</button></div>';
        NF.last = { slug: 'multi-lookup', name: 'Multi Lookup', data: rows, values: { targets }, at: new Date().toISOString(), source: 'DNS + RDAP/RIPEstat + TLS' };
        summary.querySelector('[data-ml-export="json"]').addEventListener('click', () => NF.exportJSON('multi-lookup', rows));
        summary.querySelector('[data-ml-export="csv"]').addEventListener('click', () => NF.exportCSV('multi-lookup', rows));
        out.innerHTML = ui.table(rows);
      });
    },
  });

  /* ----------------------------------------------------------- documentation */

  NF.page({
    slug: 'docs', title: 'Documentation', crumb: 'Documentation',
    eyebrow: 'NETFORGE / MANUAL',
    desc: 'How the tools work, where their data comes from, what they cannot measure, and how to deploy the API.',
    render() {
      const cats = {};
      for (const t of NF.tools.values()) {
        const c = t.cat || 'Tools';
        (cats[c] = cats[c] || []).push(t);
      }
      const catHTML = Object.entries(cats).map(([cat, list]) => ui.sub(cat, list.length + ' tools') +
        ui.table(list.map((t) => ({ tool: t.name, purpose: t.desc, source: t.source })), { limit: 40 })).join('');
      return '<div class="nf-grid-2"><div>' +
        ui.sub('Quick start') +
        '<div class="nf-card" style="font-size:11px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px"><b style="color:var(--text)">1.</b> Use ⌘K / Ctrl+K to search all tools, or the category links in the sidebar.</p>' +
        '<p style="margin:0 0 8px"><b style="color:var(--text)">2.</b> Every tool states its data source under the result. Local tools never send input anywhere.</p>' +
        '<p style="margin:0 0 8px"><b style="color:var(--text)">3.</b> Results can be copied, downloaded as TXT/JSON/CSV, or printed to PDF.</p>' +
        '<p style="margin:0"><b style="color:var(--text)">4.</b> Star a tool to pin it to Favorites; history keeps the last 80 runs in this browser.</p></div>' +
        ui.sub('Data sources') +
        ui.table([
          { source: 'Google Public DNS', used: 'DNS records, DNSSEC AD flag, cache comparison', cost: 'Free, no key' },
          { source: 'Cloudflare 1.1.1.1 DoH', used: 'Second resolver for comparison', cost: 'Free, no key' },
          { source: 'AdGuard DNS DoH', used: 'Third resolver (unfiltered)', cost: 'Free, no key' },
          { source: 'RIPEstat', used: 'Prefixes, ASN holders, neighbours, RPKI validation', cost: 'Free, no key' },
          { source: 'RDAP bootstrap (rdap.org)', used: 'IP/domain/ASN registration data', cost: 'Free, no key' },
          { source: 'CertSpotter CT', used: 'Certificate transparency history', cost: 'Free tier' },
          { source: 'crt.sh', used: 'CT fallback only', cost: 'Free, frequently unavailable' },
          { source: 'Globalping', used: 'Global probe measurements', cost: 'Free quota / optional token' },
          { source: 'hstspreload.org', used: 'Chrome preload list status', cost: 'Free' },
          { source: 'ipwho.is / ipapi.co / IPinfo / iplocation.net', used: 'IP geolocation comparison', cost: 'Free tiers' },
        ], { limit: 15 }) +
        '</div><div>' +
        ui.sub('What NETFORGE cannot measure') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 6px">• ICMP ping and UDP traceroute from the browser. Globalping probes can run these; the local ping tool uses HTTP requests.</p>' +
        '<p style="margin:0 0 6px">• HTTP/3 handshakes. NETFORGE reads the alt-svc advertisement and says so explicitly.</p>' +
        '<p style="margin:0 0 6px">• Other users\' DNS caches. The cache checker compares public resolvers only.</p>' +
        '<p style="margin:0 0 6px">• Nested resources loaded by JavaScript. HTML analysis sees the initial document.</p>' +
        '<p style="margin:0 0 6px">• W3C conformance. HTML checks are structural and labelled as such.</p>' +
        '<p style="margin:0">• A browser\'s own TLS trust store. The server validates with OpenSSL.</p></div>' +
        ui.sub('Architecture') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 6px">Static frontend (<span class="nf-mono">index.html</span> + <span class="nf-mono">adv-*.js</span>) with Vercel Node functions in <span class="nf-mono">/api</span>.</p>' +
        '<p style="margin:0 0 6px">Server-side network access is required for DNS over arbitrary types, TLS chain inspection, OCSP, RPKI, CT and SSRF-guarded website fetching. Browsers cannot do these directly.</p>' +
        '<p style="margin:0">No database, build step or account is required. Monitoring optionally uses a Redis-compatible REST store.</p></div>' +
        ui.sub('Environment variables') +
        ui.table([
          { name: 'GLOBALPING_TOKEN', required: 'Optional', effect: 'Higher Globalping quota' },
          { name: 'UPSTASH_REDIS_REST_URL', required: 'Monitoring', effect: 'Storage endpoint for scheduled checks' },
          { name: 'UPSTASH_REDIS_REST_TOKEN', required: 'Monitoring', effect: 'Storage auth token' },
          { name: 'MONITOR_TOKEN', required: 'Monitoring', effect: 'Authorises monitor writes (X-Monitor-Token)' },
          { name: 'CRON_SECRET', required: 'Monitoring', effect: 'Authorises GET /api/monitor?cron=1' },
        ], { limit: 10 }) +
        ui.sub('Deployment') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 6px">Push the repository to Vercel. Static assets are served directly; <span class="nf-mono">api/*.js</span> becomes Node serverless functions automatically. <span class="nf-mono">vercel.json</span> sets <span class="nf-mono">maxDuration</span> to 30 s for network checks.</p>' +
        '<p style="margin:0 0 6px">Local preview: <span class="nf-mono">npm run dev</span> (no dependencies, Node 20+).</p>' +
        '<p style="margin:0">See <a href="#api-docs" style="color:var(--green)">API documentation</a> for endpoint contracts.</p></div>' +
        '</div></div>' +
        '<div style="margin-top:16px">' + catHTML + '</div>' +
        ui.note('Data attribution is shown on every tool. Public mirrors can be stale or wrong; verify critical routing and certificate facts against the authoritative registry.');
    },
  });

  /* ------------------------------------------------------------- api docs */

  const ENDPOINTS = [
    { path: '/api/dns', method: 'GET', params: 'name, type, action=multi|chain|recset|reverse, resolver=google|cloudflare|adguard', returns: 'RCODE, flags, answer/authority/additional with TTLs, DNSSEC AD flag' },
    { path: '/api/tls', method: 'GET', params: 'host, action=inspect|versions|ocsp|hsts|preload, port=443', returns: 'Chain, negotiated cipher, version support, HSTS, OCSP status' },
    { path: '/api/site', method: 'GET', params: 'url, action=analyze|redirect|waterfall|images|robots|sitemap|favicon|cache|cors|ttfb|compression|html|og|mixed|cookies|csp|http2|http3|monitor', returns: 'Live HTTP measurements, headers, HTML analysis, security checks' },
    { path: '/api/ip', method: 'GET', params: 'resource|ip|domain|asn, action=lookup|geo|rdap|prefix|asn|neighbours|rpki|reputation', returns: 'RDAP, geolocation comparison, RIPEstat routing and RPKI' },
    { path: '/api/ct', method: 'GET', params: 'domain, subdomains=0|1, limit', returns: 'Certificate Transparency issuances and issuer counts' },
    { path: '/api/globalping', method: 'GET / POST', params: 'POST {type,target,locations[],options}; GET ?id=', returns: 'Measurement id, then per-probe results with locations and timings' },
    { path: '/api/playground', method: 'POST', params: '{url, method, headers{}, body, timeout}', returns: 'Status, headers, body, timings for a user-defined request' },
    { path: '/api/monitor', method: 'GET / POST / DELETE', params: 'GET status; POST {action:add|remove|run} with X-Monitor-Token; GET ?cron=1 with Bearer secret', returns: 'Scheduler status or stored monitor history' },
  ];

  NF.page({
    slug: 'api-docs', title: 'API Documentation', crumb: 'API',
    eyebrow: 'NETFORGE / HTTP API',
    desc: 'Serverless endpoints behind the tools. All are same-origin JSON, rate-limited per instance, and SSRF-guarded where a user supplies a URL.',
    render() {
      return ui.sub('Endpoints') + ui.table(ENDPOINTS.map((e) => ({ endpoint: e.path, method: e.method, parameters: e.params, returns: e.returns })), { limit: 20 }) +
        ui.sub('Examples') +
        '<pre class="nf-mono-out">curl -s "/api/dns?name=example.com&amp;type=SOA" | jq .\n' +
        'curl -s "/api/dns?action=multi&amp;name=cloudflare.com&amp;type=A" | jq .\n' +
        'curl -s "/api/tls?host=github.com&amp;action=ocsp" | jq .\n' +
        'curl -s "/api/site?url=https://example.com&amp;action=redirect" | jq .\n' +
        'curl -s "/api/ip?action=rpki&amp;resource=1.1.1.1" | jq .\n' +
        'curl -s -X POST "/api/playground" -H "content-type: application/json" \\\n' +
        '  -d \'{"url":"https://api.github.com/zen","method":"GET"}\' | jq .</pre>' +
        ui.sub('Limits and error shape') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 6px">Errors return a non-2xx status with <span class="nf-mono">{ "ok": false, "error": "message" }</span>. Upstream failures use 502, timeouts 504, blocked targets 400, rate limits 429.</p>' +
        '<p style="margin:0 0 6px">Per-instance rate limits: DNS 90/min, TLS 45/min, site 40/min, IP 60/min, CT 25/min, Globalping 12/min, playground 20/min.</p>' +
        '<p style="margin:0">Response sizes are capped and every outbound request has a timeout. Redirects are re-validated at each hop and pinned to the checked address.</p></div>' +
        ui.sub('Security model') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 6px">User URLs are rejected if they resolve to loopback, private, CGNAT, link-local, multicast, documentation or IPv6 ULA ranges. DNS is resolved once and the connection is pinned to that IP, preventing rebinding.</p>' +
        '<p style="margin:0 0 6px">User-supplied headers cannot set Host, Content-Length, Connection, Transfer-Encoding or proxy headers. Bodies are limited to 100 KB and responses to 1.2 MB.</p>' +
        '<p style="margin:0">No API key or secret is read from the frontend. Optional tokens live only in server environment variables.</p></div>';
    },
  });

  /* --------------------------------------------------------------- privacy */

  NF.page({
    slug: 'privacy', title: 'Privacy', crumb: 'Privacy',
    eyebrow: 'NETFORGE / PRIVACY',
    desc: 'What stays on your device, what a lookup sends to a named public source, and what NETFORGE never collects.',
    render() {
      return '<div class="nf-grid-2"><div>' +
        ui.sub('Summary') +
        '<div class="nf-card" style="font-size:11px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">No account, no sign-in, no advertising and no analytics script. NETFORGE sets no tracking cookies.</p>' +
        "<p style=\"margin:0 0 8px\">Nothing is measured or transmitted until you press a tool's run button.</p>" +
        '<p style="margin:0">History, favorites and monitors are stored in this browser, not on a server.</p></div>' +
        ui.sub('Stored in this browser') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted);margin-bottom:10px">' +
        "<p style=\"margin:0\">These entries live in this site's localStorage. They never reach a NETFORGE server, and clearing site data in the browser removes all of them.</p></div>" +
        ui.table([
          { storage: 'nf-language', contents: 'Interface language (en, hu, de, es)' },
          { storage: 'nf-light', contents: 'Light or dark theme' },
          { storage: 'nf-recent', contents: 'The last six tools you opened' },
          { storage: 'nf-favorites-v1', contents: 'Starred tools' },
          { storage: 'nf-tool-history-v2', contents: 'The last 80 tool runs, including the values you typed and their results' },
          { storage: 'nf-playground-history-v1', contents: 'The last eight API playground requests' },
          { storage: 'nf-monitors-v2', contents: 'Monitors and the samples they recorded' },
          { storage: 'nf-monitor-token', contents: 'The optional monitor write token, if you entered one' },
          { storage: 'nf-command-widgets-v1, nf-command-target-v1', contents: 'Command center layout and target' },
          { storage: 'nf-wi-history-v1, nf-wi-watchlist-v1', contents: 'Website Intelligence history and watchlist' },
        ], { limit: 20 }) +
        ui.sub('What a lookup sends') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">When a tool needs a public source it sends only the value you typed — a hostname, an IP address or a URL — and receives the answer. The source is named under every result.</p>' +
        '<p style="margin:0 0 8px">That provider sees the request and the IP address it comes from. It does not receive your name, an e-mail address or an account, because NETFORGE has none.</p>' +
        '<p style="margin:0">The API playground sends the request you build, headers included. Never paste a credential into it.</p></div>' +
        '</div><div>' +
        ui.sub('Server-side measurements') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">Checks a browser cannot perform — TLS chains, OCSP, DNSSEC validation, RPKI, certificate transparency and fetching arbitrary pages — call the same-origin API functions. They measure and return the result; NETFORGE keeps no query database and writes no request log of its own.</p>' +
        '<p style="margin:0 0 8px">The host that runs the deployment keeps short-lived access logs, as any web server does. On a local run that host is your own machine.</p>' +
        '<p style="margin:0">The value you typed is forwarded to the named upstream only to complete that one measurement.</p></div>' +
        ui.sub('Optional background monitoring') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        "<p style=\"margin:0 0 8px\">Browser monitors are local to this browser. If the operator of a deployment connects a Redis-compatible store and a scheduler, monitor targets and their results are kept there — in the operator's own database, never shared between deployments, with writes protected by a token.</p>" +
        '<p style="margin:0">A monitor contains only what you asked to watch: a URL, hostname or record. No personal data is part of it.</p></div>' +
        ui.sub('Your controls') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">Clear site data in your browser to remove history, favorites, monitors, the saved language and the theme. No deletion request is needed, because no account and no server-side profile exists.</p>' +
        '<p style="margin:0">Any result can be exported as JSON, CSV or TXT and stays on your device.</p></div>' +
        '</div></div>' +
        ui.note('Questions or corrections can be filed as an issue in the public GitHub repository. This page describes the shipped code; if you change the code or the deployment, review it again.') +
        '<p style="margin:12px 0 0;font-size:11px"><a href="#docs" style="color:var(--green)">Documentation</a> · <a href="#api-docs" style="color:var(--green)">API reference</a> · <a href="#about" style="color:var(--green)">About</a> · <a href="https://github.com/peter455663/netforge-iptool" target="_blank" rel="noopener" style="color:var(--green)">GitHub repository</a></p>';
    },
  });

  /* ----------------------------------------------------------------- about */

  NF.page({
    slug: 'about', title: 'About', crumb: 'About',
    eyebrow: 'NETFORGE / ABOUT',
    desc: 'What NETFORGE is, how it is built, who maintains it and what it deliberately does not do.',
    render() {
      return '<div class="nf-grid-2"><div>' +
        ui.sub('The project') +
        '<div class="nf-card" style="font-size:11px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">NETFORGE is an independent network workbench: 131 IP, DNS, routing, TLS, website, developer and monitoring tools on one page. It started as a 62-tool browser toolset; this release adds 69 advanced tools, five integrated modules and a small serverless API for measurements a browser cannot make itself.</p>' +
        '<p style="margin:0">Version 2.0.0 · static HTML, CSS and JavaScript · optional Node functions for the API · a Python standard-library server for local use.</p></div>' +
        ui.sub('Principles') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">Every number is measured, returned by a named public source, or labelled unavailable. There is no sample data and no simulated monitoring.</p>' +
        '<p style="margin:0 0 8px">No account, no user database, no advertising and no analytics. The privacy page lists exactly what is stored and what leaves the device.</p>' +
        '<p style="margin:0 0 8px">The interface speaks English, Hungarian, German and Spanish. Measured values, certificate subjects and header names stay untranslated, because they are data.</p>' +
        '<p style="margin:0">No framework, bundler or build step: the same files run on a static server, on Vercel and from the local Python script.</p></div>' +
        '</div><div>' +
        ui.sub('Maintenance and source') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">The project is maintained in a public GitHub repository. Issues, corrections and data-source suggestions are welcome there.</p>' +
        '<p style="margin:0">The original 62 tools keep their markup, addresses and behaviour; the advanced layer extends them instead of replacing them.</p></div>' +
        ui.sub('Data and credits') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0 0 8px">DNS data comes from Google Public DNS, Cloudflare 1.1.1.1 and AdGuard DNS. Routing and registry facts come from RIPEstat and RDAP. Certificates come from CertSpotter with crt.sh as fallback, HSTS preload status from hstspreload.org, and global probes from Globalping. Geolocation is compared across ipwho.is, ipapi.co, IPinfo and iplocation.net. Map geometry is Natural Earth.</p>' +
        '<p style="margin:0">Each source is attributed under the result that uses it. License: the same as the original repository.</p></div>' +
        ui.sub('What it is not') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0">Not a commercial monitoring service, not affiliated with any data provider, and not a replacement for authoritative registry or certificate validation when a decision depends on it.</p></div>' +
        ui.sub('More') +
        '<div class="nf-card" style="font-size:10.5px;line-height:1.8;color:var(--muted)">' +
        '<p style="margin:0">All 131 tools are listed in the tool directory, grouped by category.</p></div>' +
        '</div></div>' +
        '<p style="margin:12px 0 0;font-size:11px"><a href="#tools" style="color:var(--green)">Tool directory</a> · <a href="#docs" style="color:var(--green)">Documentation</a> · <a href="#api-docs" style="color:var(--green)">API reference</a> · <a href="#privacy" style="color:var(--green)">Privacy</a> · <a href="https://github.com/peter455663/netforge-iptool" target="_blank" rel="noopener" style="color:var(--green)">GitHub repository</a></p>';
    },
  });
})();
