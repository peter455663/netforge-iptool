/* NETFORGE — Advanced Website Analyzer. Every measurement is a real HTTP request made by the API. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.web;
  const SOURCE = 'Server-side HTTP requests to the target (SSRF-guarded, private ranges blocked)';
  const urlField = (value) => ({ id: 'url', label: 'Website URL', value: value || 'https://example.com', required: true, placeholder: 'https://example.com', hint: 'http:// is added if no scheme is given. Localhost and private networks are rejected.' });

  function asset(html) { return html; }

  NF.tool({
    slug: 'redirect-chain-analyzer', name: 'Redirect Chain Analyzer', cat: CAT,
    desc: 'Follows every redirect hop, showing status codes, locations and latency per hop.',
    source: SOURCE + ' · manual redirect following',
    fields: [urlField('http://github.com')],
    submit: 'Trace redirects',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'redirect' })),
    render(d) {
      const hops = d.hops || [];
      return '<div class="nf-strip">' + ui.badge(d.count ? d.count + ' redirect' + (d.count === 1 ? '' : 's') : 'No redirects', d.count ? 'warn' : 'ok') +
        ui.pill(d.finalUrl, 'info') + '</div>' +
        '<div class="nf-timeline">' + hops.map((h) => '<div><i class="' + (h.status >= 400 ? 'bad' : h.status >= 300 ? 'warn' : '') + '"></i>' +
          '<span style="overflow-wrap:anywhere"><b class="nf-mono" style="font-size:9.5px">' + NF.esc(h.url) + '</b><br><span style="color:var(--muted);font-size:9px">' + NF.esc(h.status + ' ' + (h.location ? '→ ' + h.location : (h.type || 'final response'))) + '</span></span>' +
          '<span style="font:9px \'DM Mono\',monospace;color:var(--muted)">' + NF.fmt.ms(h.ttfbMs) + '</span></div>').join('') + '</div>' +
        ui.sub('Hop detail') + ui.table(hops.map((h) => ({ '#': h.index + 1, url: h.url, status: h.status, method: h.method, type: h.type, server: h.server, cached: h.cached, ttfb: h.ttfbMs + ' ms', address: h.address })), { limit: 15, headers: { '#': '#', url: 'URL', status: 'Status', method: 'Method', type: 'Content-Type', server: 'Server', cached: 'Cache', ttfb: 'TTFB', address: 'IP' } }) +
        (d.checks && d.checks.length ? ui.sub('Observations') + d.checks.map((c) => ui.check(c.status, c.message)).join('') : '');
    },
  });

  NF.tool({
    slug: 'resource-waterfall', name: 'Resource Waterfall', cat: CAT,
    desc: 'Measures the page and its main subresources, with per-request latency and transfer size.',
    source: SOURCE + ' · parallel server-side fetches, first 12 resources',
    note: 'This is a server-side measurement of resource latency, not a browser render timeline. Browsers prioritise, reuse connections and execute JavaScript, which changes real waterfall shape.',
    fields: [urlField('https://example.com')],
    submit: 'Measure resources',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'waterfall' })),
    render(d) {
      const rows = (d.resources || []).filter((r) => !r.error);
      const max = Math.max(1, ...rows.map((r) => r.totalMs || 0));
      return ui.stats([
        { label: 'Page TTFB', value: NF.fmt.ms(d.page.ttfbMs) },
        { label: 'Page total', value: NF.fmt.ms(d.page.totalMs) },
        { label: 'HTML size', value: NF.fmt.bytes(d.page.bytes) },
        { label: 'Resources', value: d.resourceCount + ' found / ' + d.sampled + ' sampled' },
      ]) +
        ui.sub('Per-resource latency', 'grey = third-party') +
        ui.bars((d.resources || []).map((r) => ({
          label: (r.kind || 'res') + ' · ' + shortUrl(r.url), value: r.totalMs || 0,
          text: r.error ? 'error' : NF.fmt.ms(r.totalMs), tone: r.sameOrigin === false ? 'gray' : '',
          title: (r.url || '') + (r.error ? ' — ' + r.error : ' — ' + NF.fmt.bytes(r.bytes)),
        })), { max }) +
        ui.table((d.resources || []).map((r) => ({ kind: r.kind, url: r.url, status: r.status, type: r.type, size: r.bytes, ttfb: r.ttfbMs, total: r.totalMs, thirdParty: r.sameOrigin === false ? 'yes' : 'no', error: r.error })), { limit: 15 }) +
        ui.note('Bars are scaled against the slowest sampled resource. Sizes are wire bytes measured by the server (compressed HTML is counted as received).');
    },
  });

  function shortUrl(u) { try { const x = new URL(u); return x.pathname === '/' ? x.hostname : x.pathname.split('/').pop() || x.hostname; } catch (_) { return String(u || '').slice(0, 30); } }

  NF.tool({
    slug: 'cache-analyzer', name: 'Cache Analyzer', cat: CAT,
    desc: 'Reads cache headers, validators and CDN cache status, then tests conditional revalidation.',
    source: SOURCE + ' · conditional GET with ETag / Last-Modified',
    fields: [urlField('https://example.com')],
    submit: 'Analyze caching',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'cache' })),
    render(d) {
      const c = d.cache || {};
      const r = d.revalidation || {};
      return ui.stats([
        { label: 'Max-Age', value: c.maxAge !== null ? c.maxAge + 's' : '—' },
        { label: 's-maxage', value: c.sMaxAge !== null ? c.sMaxAge + 's' : '—' },
        { label: 'Validator', value: c.etag ? 'ETag' : c.lastModified ? 'Last-Modified' : 'none' },
        { label: 'Revalidation', value: r.notModified ? '304 Not Modified' : r.status ? 'HTTP ' + r.status : 'not tested' },
      ]) +
        ui.kv({ cacheControl: c.cacheControl || 'missing', etag: c.etag, lastModified: c.lastModified, age: c.age, expires: c.expires, vary: c.vary }) +
        ui.sub('CDN status') + ui.kv({ cloudflare: c.cdn.cloudflare || 'not reported', vercel: c.cdn.vercel || 'not reported', amazon: c.cdn.amazon || 'not reported', fastly: c.cdn.fastly || 'not reported' }) +
        ui.sub('Summary') + ui.kv({
          cacheable: d.summary.cacheable ? 'yes' : 'no',
          ttl: d.summary.ttl !== null ? d.summary.ttl + 's' : 'not specified',
          validator: d.summary.validator,
          revalidationSent: r.sent ? Object.keys(r.sent).join(', ') : 'none',
        }) +
        ui.note(NF.esc(d.summary.note) + ' A 304 response proves the validator works; without a validator every revisit transfers the whole resource again.');
    },
  });

  NF.tool({
    slug: 'open-graph-preview', name: 'Open Graph Preview', cat: CAT,
    desc: 'Extracts Open Graph and Twitter card metadata and checks the preview image.',
    source: 'HTML meta tags + image fetch · no social platform contacted',
    fields: [urlField('https://github.com')],
    submit: 'Read preview tags',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'og' })),
    render(d) {
      const img = d.image;
      const preview = '<div class="nf-card" style="max-width:520px">' +
        (img && img.url && !img.error ? '<img src="' + NF.esc(img.url) + '" alt="Open Graph preview" style="width:100%;max-height:260px;object-fit:cover;border:1px solid var(--line);border-radius:6px;background:var(--panel2)" loading="lazy">' : '<div class="nf-empty">No preview image</div>') +
        '<div style="padding-top:10px"><div style="font:8.5px \'DM Mono\',monospace;color:var(--muted);text-transform:uppercase">' + NF.esc(new URL(d.finalUrl).hostname) + '</div>' +
        '<strong style="display:block;font-size:12px;margin:5px 0 4px;color:var(--text)">' + NF.esc(d.title || 'No title') + '</strong>' +
        '<div style="font-size:10px;color:var(--muted);line-height:1.6">' + NF.esc(d.description || 'No description') + '</div></div></div>';
      return '<div class="nf-strip">' + ui.badge(d.missing.length ? d.missing.length + ' key tags missing' : 'Complete preview', d.missing.length ? 'warn' : 'ok') + ui.pill('og:type ' + (d.og['og:type'] || '—'), 'muted') + '</div>' +
        '<div class="nf-split"><div>' + preview + '</div><div>' +
        (img ? ui.kv({ imageUrl: img.url, imageStatus: img.status || (img.error ? 'error' : '—'), imageType: img.contentType, imageSize: img.bytes ? NF.fmt.bytes(img.bytes) : '—', dimensions: img.width ? img.width + '×' + img.height : 'unknown' }) : '') +
        (d.missing.length ? ui.note('Missing: ' + d.missing.join(', ') + '. Platforms fall back to page title or description, which often produces a weaker preview.') : '') +
        '</div></div>' +
        ui.sub('Metadata') + ui.table(Object.entries(Object.assign({}, d.og, d.twitter)).map(([k, v]) => ({ tag: k, value: v })), { limit: 30 }) +
        (d.fallbackTitle ? ui.sub('HTML fallback') + ui.kv({ title: d.fallbackTitle, description: d.fallbackDescription }) : '');
    },
  });

  NF.tool({
    slug: 'robots-txt-analyzer', name: 'Robots.txt Analyzer', cat: CAT,
    desc: 'Parses robots.txt, evaluates paths with RFC 9309 precedence and lists sitemap declarations.',
    source: SOURCE + ' · fetched from /robots.txt',
    fields: [urlField('https://www.cloudflare.com'), { id: 'test', label: 'Paths to test (comma separated)', value: '/, /admin, /cdn-cgi/', hint: 'Longest matching rule wins.' }],
    submit: 'Analyze robots.txt',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'robots', test: v.test })),
    render(d) {
      if (!d.found) return '<div class="nf-strip">' + ui.badge('Not found', 'warn') + '</div>' + ui.kv({ robotsUrl: d.robotsUrl, status: d.status || 'request failed', result: d.note || d.error || 'No robots.txt' }) +
        '<div class="nf-empty">Without robots.txt, crawlers may request any path. That is not a security issue by itself — use authentication for private content.</div>';
      const p = d.parsed;
      return '<div class="nf-strip">' + ui.badge('robots.txt found', 'ok') + ui.pill(d.bytes + ' bytes', 'muted') + ui.pill(p.groups.length + ' groups', 'info') +
        (p.disallowAll ? ui.badge('Blocks all crawlers', 'err') : '') + '</div>' +
        ui.stats([
          { label: 'Allow rules', value: p.rules.filter((r) => r.type === 'allow').length },
          { label: 'Disallow rules', value: p.rules.filter((r) => r.type === 'disallow').length },
          { label: 'Sitemaps', value: p.sitemaps.length },
          { label: 'Crawl-delay', value: p.groups.some((g) => g.crawlDelay) ? p.groups.find((g) => g.crawlDelay).crawlDelay : '—' },
        ]) +
        ui.sub('Path tests') + ui.table(d.tests.map((t) => ({ path: t.path, allowed: t.allowed === undefined ? '—' : t.allowed ? 'allowed' : 'blocked', rule: t.rule ? t.rule.type + ' ' + t.rule.path : 'no matching rule' }))) +
        (p.sitemaps.length ? ui.sub('Sitemaps') + p.sitemaps.map((s) => ui.pill(s, 'info')).join('') : '') +
        ui.sub('Rules', p.rules.length + ' total') + ui.table(p.rules.map((r) => ({ type: r.type, path: r.path || '(empty)', agents: (r.agents || []).join(', ') })), { limit: 60 }) +
        (d.text ? ui.sub('Raw robots.txt') + ui.pre(d.text) : '');
    },
  });

  NF.tool({
    slug: 'sitemap-xml-analyzer', name: 'Sitemap.xml Analyzer', cat: CAT,
    desc: 'Fetches sitemap.xml (or a sitemap index), counts URLs and checks host distribution.',
    source: SOURCE + ' · XML parsed on the server',
    fields: [urlField('https://www.cloudflare.com'), { id: 'sitemap', label: 'Sitemap URL (optional)', value: '', placeholder: 'https://example.com/sitemap.xml' }],
    submit: 'Analyze sitemap',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'sitemap', sitemap: v.sitemap })),
    render(d) {
      if (!d.found) return '<div class="nf-strip">' + ui.badge('Not found', 'warn') + '</div>' + ui.kv({ sitemapUrl: d.sitemapUrl, status: d.status || 'unavailable', note: d.note || d.error }) +
        '<div class="nf-empty">Try a known sitemap path, for example /sitemap_index.xml or /sitemap.xml?page=1.</div>';
      return '<div class="nf-strip">' + ui.badge(d.isIndex ? 'Sitemap index' : 'URL set', 'ok') + ui.pill(d.count + ' entries', 'info') + ui.pill(NF.fmt.bytes(d.bytes), 'muted') + '</div>' +
        (d.hosts.length ? ui.sub('Hosts') + ui.bars(d.hosts.map((h) => ({ label: h.host, value: h.count, text: h.count + ' URLs' }))) : '') +
        ui.sub('Sample URLs') + ui.table(d.sample.map((s) => ({ loc: s.loc, lastmod: s.lastmod, changefreq: s.changefreq, priority: s.priority })), { limit: 50 }) +
        (d.childSitemaps && d.childSitemaps.length ? ui.sub('Child sitemaps') + ui.table(d.childSitemaps.map((c) => ({ url: c.url, status: c.status || 'error', urls: c.count || 0, error: c.error }))) : '') +
        (d.lastmods && d.lastmods.length ? ui.sub('Latest lastmod values') + d.lastmods.map((x) => ui.pill(NF.fmt.day(x), 'muted')).join('') : '') +
        ui.note('Only the sitemap itself and the first child sitemaps are fetched. URL counts for an index are not expanded beyond that.');
    },
  });

  NF.tool({
    slug: 'favicon-checker', name: 'Favicon Checker', cat: CAT,
    desc: 'Checks declared icons and conventional favicon paths, with format and dimensions.',
    source: SOURCE + ' · icon files downloaded (first 64 KB)',
    fields: [urlField('https://github.com')],
    submit: 'Check favicons',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'favicon' })),
    render(d) {
      const valid = d.found || [];
      return '<div class="nf-strip">' + ui.badge(valid.length ? valid.length + ' valid icon' + (valid.length === 1 ? '' : 's') : 'No valid icon found', valid.length ? 'ok' : 'warn') +
        ui.pill(d.declared.length + ' declared', 'muted') + '</div>' +
        (valid.length ? '<div class="nf-card" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:11px">' +
          valid.slice(0, 6).map((f) => '<div style="text-align:center"><img src="' + NF.esc(f.url) + '" alt="favicon" style="width:32px;height:32px;object-fit:contain;background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:4px" loading="lazy"><div style="font:8px \'DM Mono\',monospace;color:var(--muted);margin-top:4px">' + NF.esc((f.dimensions || '?') + ' ' + (f.format || '')) + '</div></div>').join('') + '</div>' : '') +
        ui.sub('Candidates') + ui.table(d.results.map((r) => ({ url: r.url, source: r.source, rel: r.rel, status: r.status, type: r.contentType, size: r.bytes, dimensions: r.dimensions, format: r.format, valid: r.valid, error: r.error })), { limit: 12 }) +
        ui.sub('Checks') + (d.checks || []).map((c) => ui.check(c.status === 'note' ? 'info' : c.status, c.message)).join('') +
        ui.note('Browsers request /favicon.ico when no icon is declared. Providing a 32×32 PNG or an SVG covers modern browsers; apple-touch-icon.png (180×180) covers iOS home screens.');
    },
  });

  NF.tool({
    slug: 'html-validator', name: 'HTML Validator', cat: CAT,
    desc: 'Runs structural HTML checks: doctype, landmarks, meta tags, duplicate ids and nesting balance.',
    source: SOURCE + ' · downloaded document analysed on the server',
    note: 'These are NETFORGE structural checks, not a W3C conformance run. The official validator is frequently rate-limited for automated use, so its verdict is not claimed here.',
    fields: [urlField('https://example.com')],
    submit: 'Check HTML',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'html' })),
    render(d) {
      const val = d.validation;
      const order = { error: 0, warning: 1, note: 2 };
      const issues = val.issues.slice().sort((a, b) => order[a.severity] - order[b.severity]);
      return ui.stats([
        { label: 'Errors', value: val.counts.errors },
        { label: 'Warnings', value: val.counts.warnings },
        { label: 'Notes', value: val.counts.notes },
        { label: 'Document', value: NF.fmt.bytes(d.summary.bytes) },
      ]) +
        '<div class="nf-strip">' + ui.badge(val.counts.errors ? 'Issues found' : 'No structural errors', val.counts.errors ? 'err' : 'ok') + ui.pill(d.summary.title || 'untitled', 'muted') + ui.pill('lang=' + (d.summary.lang || 'none'), d.summary.lang ? 'info' : 'warn') + '</div>' +
        ui.sub('Document summary') + ui.kv({
          status: d.status, contentType: d.contentType, title: d.summary.title, titleLength: (d.summary.title || '').length,
          lang: d.summary.lang || 'missing', doctype: d.summary.doctype || 'missing',
          h1Count: d.summary.h1, images: d.summary.images, forms: d.summary.forms, elements: d.summary.nodes,
        }) +
        ui.sub('Findings') + (issues.length ? issues.map((i) => ui.check(i.severity === 'error' ? 'fail' : i.severity === 'warning' ? 'warn' : 'info', i.code, i.message)).join('') : '<div class="nf-empty">No issues from the structural checks.</div>') +
        ui.note('Method: ' + NF.esc(val.method) + '.');
    },
  });

  NF.tool({
    slug: 'mixed-content-checker', name: 'Mixed Content Checker', cat: CAT,
    desc: 'Finds insecure http:// subresources referenced by an HTTPS page.',
    source: SOURCE + ' · initial HTML scan',
    fields: [urlField('https://example.com')],
    submit: 'Scan for mixed content',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'mixed' })),
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.https ? 'HTTPS page' : 'Plain HTTP page', d.https ? 'ok' : 'err') +
        ui.badge(d.count ? d.count + ' insecure reference' + (d.count === 1 ? '' : 's') : 'No mixed content', d.count ? 'err' : 'ok') +
        ui.pill(d.inspectedResources + ' resources scanned', 'muted') + '</div>' +
        (d.count ? ui.sub('Insecure references') + d.mixedContent.map((u) => '<div class="nf-line"><span class="nf-mono" style="overflow-wrap:anywhere">' + NF.esc(u) + '</span></div>').join('') : '<div class="nf-empty">No http:// subresources found in the initial HTML.</div>') +
        ui.note(NF.esc(d.note));
    },
  });

  NF.tool({
    slug: 'image-optimization-analyzer', name: 'Image Optimization Analyzer', cat: CAT,
    desc: 'Measures image weight and format, flags oversized files and missing alt text.',
    source: SOURCE + ' · first 15 images downloaded up to 200 KB each',
    fields: [urlField('https://www.wikipedia.org')],
    submit: 'Analyze images',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'images' })),
    render(d) {
      const s = d.summary;
      return ui.stats([
        { label: 'Images on page', value: d.totalImages },
        { label: 'Measured', value: d.measured },
        { label: 'Total measured weight', value: NF.fmt.bytes(s.totalBytes) },
        { label: 'Modern formats', value: s.modern + ' / ' + (s.modern + s.legacy) },
      ]) +
        '<div class="nf-strip">' +
        (s.oversized ? ui.badge(s.oversized + ' oversized (>300 KB)', 'warn') : ui.badge('No oversized images', 'ok')) +
        (s.missingAlt ? ui.badge(s.missingAlt + ' missing alt', 'warn') : ui.badge('All measured images have alt', 'ok')) +
        (s.lazy ? ui.pill(s.lazy + ' lazy-loaded', 'info') : ui.pill('No lazy loading', 'muted')) + '</div>' +
        (d.rows.length ? ui.table(d.rows.map((r) => ({
          image: shortUrl(r.url), format: r.format, dimensions: r.dimensions, size: r.bytes, modern: r.modernFormat ? 'yes' : 'no',
          oversized: r.oversized ? 'yes' : 'no', lazy: r.lazy ? 'yes' : 'no', alt: r.alt, status: r.error ? 'error' : r.status,
        })), { limit: 20 }) : '<div class="nf-empty">No images found in the page HTML.</div>') +
        ui.note(NF.esc(s.note));
    },
  });

  NF.tool({
    slug: 'compression-checker', name: 'GZIP/Brotli Compression Checker', cat: CAT,
    desc: 'Requests Brotli, gzip and identity encodings and compares wire sizes.',
    source: SOURCE + ' · explicit Accept-Encoding probes',
    fields: [urlField('https://www.cloudflare.com')],
    submit: 'Test compression',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'compression' })),
    render(d) {
      const c = d.compression;
      const rows = c.results.filter((r) => !r.error);
      const max = Math.max(1, ...rows.map((r) => r.wireBytes || 0));
      return '<div class="nf-strip">' + ui.badge(c.best === 'none' ? 'No compression detected' : c.best + ' used', c.best === 'none' ? 'warn' : 'ok') +
        (c.savingsVsIdentity !== null ? ui.badge(c.savingsVsIdentity + '% smaller with br', c.savingsVsIdentity > 20 ? 'ok' : 'warn') : '') + '</div>' +
        ui.bars(c.results.map((r) => ({
          label: r.encodingRequested, value: r.wireBytes || 0,
          text: r.error ? 'error' : NF.fmt.bytes(r.wireBytes),
          tone: r.transferCompressed ? 'ok' : 'gray',
          title: r.error || ('content-encoding: ' + r.contentEncoding),
        })), { max }) +
        ui.table(c.results.map((r) => ({ requested: r.encodingRequested, status: r.status || 'error', contentEncoding: r.contentEncoding || r.error, wireBytes: r.wireBytes, decodedBytes: r.decodedBytes, vary: r.vary }))) +
        ui.note(NF.esc(c.note) + ' Brotli is generally 15–25% smaller than gzip for text assets and is supported by all current browsers.');
    },
  });

  NF.tool({
    slug: 'http2-support-checker', name: 'HTTP/2 Support Checker', cat: CAT,
    desc: 'Negotiates ALPN and makes a real HTTP/2 request to confirm support.',
    source: SOURCE + ' · TLS ALPN + HTTP/2 session',
    fields: [urlField('https://www.cloudflare.com')],
    submit: 'Test HTTP/2',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'http2' })),
    render(d) {
      const a = d.alpn || {};
      const q = d.request || {};
      return '<div class="nf-strip">' + ui.badge(d.supported ? 'HTTP/2 supported' : 'HTTP/2 not available', d.supported ? 'ok' : 'err') +
        ui.pill('ALPN: ' + (a.negotiated || 'none'), a.negotiated ? 'info' : 'warn') +
        ui.pill(d.httpVersion || '—', 'muted') + '</div>' +
        ui.kv({ alpnNegotiated: a.negotiated, tlsVersion: a.tlsVersion, cipher: a.cipher, http1RequestVersion: d.httpVersion, h2RequestStatus: q.status, h2RequestMs: q.ms, error: a.error || q.error }) +
        ui.chart([{ x: 1, y: q.ms || 0 }], { height: 90, empty: 'No HTTP/2 timing available.' }) +
        ui.note(NF.esc(d.note) + ' HTTP/2 removes head-of-line blocking at the HTTP layer and multiplexes streams over one connection.');
    },
  });

  NF.tool({
    slug: 'http3-support-checker', name: 'HTTP/3 Support Checker', cat: CAT,
    desc: 'Reads the alt-svc advertisement to determine whether HTTP/3 over QUIC is offered.',
    source: SOURCE + ' · alt-svc response header',
    note: 'HTTP/3 runs over QUIC (UDP). A browser-based or Node HTTP probe cannot complete a QUIC handshake here, so NETFORGE reports whether the server advertises h3 rather than claiming a negotiated connection.',
    fields: [urlField('https://www.cloudflare.com')],
    submit: 'Check HTTP/3',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'http3' })),
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.advertised ? 'HTTP/3 advertised' : 'No h3 advertisement', d.advertised ? 'ok' : 'warn') +
        ui.pill(d.httpVersion || '—', 'muted') + '</div>' +
        ui.kv({ altSvc: d.altSvc || 'not present', hsts: d.hsts || 'not present', finalUrl: d.finalUrl, status: d.status }) +
        ui.note(NF.esc(d.note));
    },
  });

  NF.tool({
    slug: 'ttfb-analyzer', name: 'TTFB Analyzer', cat: CAT,
    desc: 'Samples time-to-first-byte several times and reports the distribution plus connection breakdown.',
    source: SOURCE + ' · repeated HEAD requests',
    fields: [urlField('https://www.cloudflare.com'), { id: 'samples', label: 'Samples', type: 'number', value: 4, min: 1, max: 6 }],
    submit: 'Measure TTFB',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'ttfb', samples: v.samples })),
    render(d) {
      const s = d.summary;
      if (!s) return '<div class="nf-empty">No successful samples. ' + NF.esc((d.samples[0] || {}).error || '') + '</div>';
      return ui.stats([
        { label: 'Median TTFB', value: NF.fmt.ms(s.median) },
        { label: 'Best', value: NF.fmt.ms(s.min) },
        { label: 'Worst', value: NF.fmt.ms(s.max) },
        { label: 'Spread', value: NF.fmt.ms(s.spreadMs) },
      ]) +
        ui.chart(d.samples.filter((x) => x.ttfbMs).map((x) => ({ x: x.seq, y: x.ttfbMs, label: 'sample ' + x.seq })), { height: 130, unit: ' ms', label: 'TTFB samples' }) +
        ui.sub('Samples') + ui.table(d.samples.map((x) => ({ seq: x.seq, status: x.status || 'error', dns: x.dnsMs, connect: x.connectMs, tls: x.tlsMs, ttfb: x.ttfbMs, total: x.totalMs, error: x.error }))) +
        ui.note(NF.esc(d.note) + ' TTFB above ~800 ms is usually server-side processing or a distant origin. Above ~1.8 s Core Web Vitals LCP becomes hard to pass.');
    },
  });

  NF.tool({
    slug: 'cookie-security-analyzer', name: 'Cookie Security Analyzer', cat: CAT,
    desc: 'Audits Set-Cookie attributes: Secure, HttpOnly, SameSite, prefixes and lifetimes.',
    source: SOURCE + ' · Set-Cookie headers',
    fields: [urlField('https://github.com')],
    submit: 'Analyze cookies',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'cookies' })),
    render(d) {
      if (!d.cookieCount) return '<div class="nf-strip">' + ui.badge('No cookies set', 'ok') + '</div><div class="nf-empty">This response sets no cookies. Cookies set by JavaScript after load are not visible to a server-side header check.</div>';
      return ui.stats([
        { label: 'Cookies', value: d.cookieCount },
        { label: 'Secure', value: d.summary.secure + '/' + d.cookieCount },
        { label: 'HttpOnly', value: d.summary.httpOnly + '/' + d.cookieCount },
        { label: 'With issues', value: d.summary.withIssues },
      ]) +
        ui.sub('Cookies') + ui.table(d.cookies.map((c) => ({
          name: c.name, secure: c.secure ? 'yes' : 'no', httpOnly: c.httpOnly ? 'yes' : 'no',
          sameSite: c.sameSite || 'missing', domain: c.domain, path: c.path, prefix: c.prefix, valueLength: c.valueLength,
          issues: c.issues.length ? c.issues.join(' ') : 'none',
        })), { limit: 30 }) +
        ui.sub('Attribute detail') + d.cookies.slice(0, 6).map((c) => '<div style="margin-bottom:6px">' + ui.kv({
          name: c.name, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite || 'missing',
          maxAge: c.maxAge, expires: c.expires, domain: c.domain || 'host-only', issues: c.issues.join(' ') || 'none',
        }) + '</div>').join('') +
        ui.note('SameSite=None requires Secure. __Host- prefixed cookies must be Secure, host-only and Path=/. Session cookies without HttpOnly are readable by any script on the page.');
    },
  });

  NF.tool({
    slug: 'csp-policy-analyzer', name: 'CSP Policy Analyzer', cat: CAT,
    desc: 'Parses the Content-Security-Policy header, lists directives and flags dangerous sources.',
    source: SOURCE + ' · CSP response header',
    fields: [urlField('https://github.com')],
    submit: 'Analyze CSP',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'csp' })),
    render(d) {
      const c = d.csp;
      const gradeTone = c.grade === 'A' ? 'ok' : c.grade === 'B' ? 'info' : c.grade === 'C' ? 'warn' : 'err';
      return '<div class="nf-strip">' + ui.badge(c.present ? 'CSP present' : 'No CSP', c.present ? gradeTone : 'err') +
        ui.badge('Grade ' + c.grade, gradeTone) + (c.reportOnly ? ui.badge('Report-Only also set', 'info') : '') +
        ui.pill(c.directiveCount + ' directives', 'muted') + '</div>' +
        (c.present ? ui.sub('Raw policy') + ui.pre(c.policy) : '') +
        (c.directives.length ? ui.sub('Directives') + ui.table(c.directives.map((k) => ({ directive: k, sources: (c.directiveSources && c.directiveSources[k]) || '—' })), { limit: 40 }) : '') +
        ui.sub('Findings') + (c.issues.length ? c.issues.map((i) => ui.check(i.severity === 'high' ? 'fail' : i.severity === 'medium' ? 'warn' : 'info', i.severity + ' severity', i.message)).join('') : ui.check('pass', 'No common weaknesses detected', 'The parser found no wildcard or unsafe-* sources.')) +
        (c.reportOnly ? ui.sub('Report-Only policy') + ui.pre(c.reportOnlyPolicy) : '') +
        ui.note('A CSP is only effective for resources the browser loads after the header is received. Inline handlers and eval require nonces or hashes to be removed safely.');
    },
  });

  NF.tool({
    slug: 'cors-configuration-checker', name: 'CORS Configuration Checker', cat: CAT,
    desc: 'Sends a test Origin with a simple request and a preflight, then reports the CORS decision.',
    source: SOURCE + ' · Origin header simulation',
    note: 'CORS is simulated server-side by sending an Origin header. Browsers also enforce Private Network Access and mixed-content rules that this test cannot reproduce.',
    fields: [urlField('https://api.github.com'), { id: 'origin', label: 'Test origin', value: 'https://probe.netforge.example', hint: 'Use the origin of the site that will call the API.' }],
    submit: 'Test CORS',
    run: (v) => NF.api('site' + NF.qs({ url: v.url, action: 'cors', origin: v.origin })),
    render(d) {
      const s = d.simple, p = d.preflight;
      return '<div class="nf-strip">' + ui.badge(s && s.allowed ? 'Origin allowed' : 'Origin blocked', s && s.allowed ? 'ok' : 'warn') +
        ui.pill('origin ' + d.testOrigin, 'muted') +
        (s && s.wildcard ? ui.badge('Wildcard *', 'warn') : '') + '</div>' +
        '<div class="nf-grid-2"><div>' + ui.sub('Simple request') + ui.kv({
          status: s.status || 'error', allowOrigin: s.allowOrigin || 'not sent', reflectsOrigin: s.reflectsOrigin, wildcard: s.wildcard,
          allowCredentials: s.allowCredentials || 'no', exposeHeaders: s.exposeHeaders || 'none', vary: s.vary || '—', error: s.error,
        }) + '</div><div>' + ui.sub('Preflight (OPTIONS)') + ui.kv({
          status: p.status || 'error', allowOrigin: p.allowOrigin || 'not sent', allowMethods: p.allowMethods || 'none',
          allowHeaders: p.allowHeaders || 'none', allowCredentials: p.allowCredentials || 'no', maxAge: p.maxAge || '—', error: p.error,
        }) + '</div></div>' +
        ui.check(s && s.allowed ? 'pass' : 'fail', 'Simple request', s && s.allowed ? 'Access-Control-Allow-Origin covers the test origin.' : 'No Access-Control-Allow-Origin for this origin, so browser JavaScript cannot read the response.') +
        ui.check(p && (p.allowOrigin || p.status === 204) ? 'pass' : 'warn', 'Preflight', p && p.allowOrigin ? 'Preflight returns CORS headers.' : 'No preflight CORS headers. A cross-origin request with custom headers or non-simple methods will fail in browsers.') +
        ui.note(NF.esc(d.note));
    },
  });
})();
