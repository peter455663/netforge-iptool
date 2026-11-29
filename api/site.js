'use strict';

/* Website analysis API. Every value comes from a real HTTP response made by this
   function; anything that cannot be observed is reported as unavailable rather than guessed. */

const crypto = require('node:crypto');
const { probeChain, requestHop, probeResource, checkHttp2, verifyHttp2Request } = require('../lib/probe');
const { resolvePublicTarget } = require('../lib/ssrf');
const h = require('../lib/html');
const { json, fail, guard, query: qs, rateLimit, sendError, clip } = require('../lib/http');

function headerValue(v) {
  if (v === undefined || v === null) return null;
  return Array.isArray(v) ? v.join(', ') : String(v);
}

function auditSecurity(headers, pageUrl) {
  const head = (name) => headerValue(headers[name]);
  const checks = [];
  const add = (key, label, status, detail) => checks.push({ key, label, status, detail });

  const hsts = head('strict-transport-security');
  const hstsMax = hsts ? Number((/max-age\s*=\s*(\d+)/i.exec(hsts) || [])[1] || 0) : 0;
  if (!hsts) add('hsts', 'Strict-Transport-Security', 'fail', 'Header missing; HTTPS is not enforced for future visits.');
  else if (hstsMax < 15552000) add('hsts', 'Strict-Transport-Security', 'warn', 'Present but max-age is ' + hstsMax + 's (under 180 days).');
  else add('hsts', 'Strict-Transport-Security', 'pass', 'max-age ' + hstsMax + 's' + (/includeSubDomains/i.test(hsts) ? ', includeSubDomains' : ''));

  const csp = head('content-security-policy');
  if (!csp) add('csp', 'Content-Security-Policy', 'fail', 'Header missing.');
  else if (/'unsafe-inline'|'unsafe-eval'/.test(csp)) add('csp', 'Content-Security-Policy', 'warn', 'Present but allows unsafe-inline/unsafe-eval.');
  else add('csp', 'Content-Security-Policy', 'pass', 'Policy present (' + csp.split(';').length + ' directives).');

  const xcto = head('x-content-type-options');
  if (!xcto) add('xcto', 'X-Content-Type-Options', 'fail', 'Missing; MIME sniffing is not disabled.');
  else add('xcto', 'X-Content-Type-Options', /nosniff/i.test(xcto) ? 'pass' : 'warn', xcto);

  const xfo = head('x-frame-options');
  const frameAncestors = csp && /frame-ancestors/i.test(csp);
  if (!xfo && !frameAncestors) add('xfo', 'Clickjacking protection', 'fail', 'Neither X-Frame-Options nor CSP frame-ancestors is set.');
  else add('xfo', 'Clickjacking protection', 'pass', xfo || 'CSP frame-ancestors');

  const ref = head('referrer-policy');
  add('referrer', 'Referrer-Policy', ref ? 'pass' : 'warn', ref || 'Missing; browsers default to strict-origin-when-cross-origin.');

  const perm = head('permissions-policy');
  add('permissions', 'Permissions-Policy', perm ? 'pass' : 'warn', perm || 'Missing; powerful browser features are not restricted.');

  const coop = head('cross-origin-opener-policy');
  add('coop', 'Cross-Origin-Opener-Policy', coop ? 'pass' : 'warn', coop || 'Missing.');

  const corp = head('cross-origin-resource-policy');
  add('corp', 'Cross-Origin-Resource-Policy', corp ? 'pass' : 'warn', corp || 'Missing.');

  const acao = head('access-control-allow-origin');
  const acac = head('access-control-allow-credentials');
  if (acao === '*' && /true/i.test(acac || '')) add('cors', 'CORS policy', 'fail', 'Wildcard origin with credentials is an invalid and risky combination.');
  else add('cors', 'CORS policy', 'pass', acao ? 'Allow-Origin: ' + acao : 'No CORS headers (same-origin only by default).');

  const server = head('server');
  const powered = head('x-powered-by');
  add('server', 'Server banner disclosure', server || powered ? 'warn' : 'pass', [server, powered].filter(Boolean).join(' · ') || 'No server/technology banner.');

  const https = /^https:/i.test(pageUrl);
  add('https', 'HTTPS transport', https ? 'pass' : 'fail', https ? 'TLS-encrypted response.' : 'Page is served over plaintext HTTP.');

  const score = checks.reduce((s, c) => s + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const pct = Math.round((score / checks.length) * 100);
  return {
    score: pct,
    grade: pct >= 90 ? 'A' : pct >= 75 ? 'B' : pct >= 60 ? 'C' : pct >= 40 ? 'D' : 'F',
    passed: checks.filter((c) => c.status === 'pass').length,
    warnings: checks.filter((c) => c.status === 'warn').length,
    failed: checks.filter((c) => c.status === 'fail').length,
    checks,
  };
}

function cacheInfo(headers) {
  const cc = headerValue(headers['cache-control']);
  const directives = {};
  if (cc) for (const part of cc.split(',')) {
    const [k, ...rest] = part.trim().split('=');
    directives[k.toLowerCase()] = rest.length ? rest.join('=') : true;
  }
  return {
    cacheControl: cc,
    directives,
    maxAge: directives['max-age'] !== undefined ? Number(directives['max-age']) : null,
    sMaxAge: directives['s-maxage'] !== undefined ? Number(directives['s-maxage']) : null,
    shared: Boolean(directives.public || directives['s-maxage']),
    etag: headerValue(headers.etag),
    lastModified: headerValue(headers['last-modified']),
    age: headerValue(headers.age),
    expires: headerValue(headers.expires),
    vary: headerValue(headers.vary),
    cdn: {
      cloudflare: headerValue(headers['cf-cache-status']),
      vercel: headerValue(headers['x-vercel-cache']),
      fastly: headerValue(headers['x-served-by']),
      amazon: headerValue(headers['x-cache']),
    },
  };
}

function responseHeaders(headers) {
  const safe = {};
  for (const [k, v] of Object.entries(headers)) {
    if (['set-cookie'].includes(k)) { safe[k] = '[cookie omitted — see Cookie Security Analyzer]'; continue; }
    safe[k] = Array.isArray(v) ? v.join(' | ') : v;
  }
  return safe;
}

async function compressionProbe(url) {
  const modes = [
    { id: 'br', header: 'br' },
    { id: 'gzip', header: 'gzip' },
    { id: 'identity', header: 'identity' },
  ];
  const results = await Promise.all(modes.map(async (m) => {
    try {
      const r = await probeChain(url, {
        headers: { 'Accept-Encoding': m.header },
        maxBytes: 800 * 1024,
        maxBodyChars: 1000,
        readBody: true,
        timeout: 12000,
      });
      return {
        encodingRequested: m.header,
        status: r.final.status,
        contentEncoding: headerValue(r.final.headers['content-encoding']) || 'none',
        wireBytes: r.final.rawBytes,
        decodedBytes: r.final.bodyBytes,
        transferCompressed: Boolean(r.final.headers['content-encoding']),
        vary: headerValue(r.final.headers.vary),
      };
    } catch (e) {
      return { encodingRequested: m.header, error: e.message };
    }
  }));
  const identity = results.find((r) => r.encodingRequested === 'identity');
  const br = results.find((r) => r.encodingRequested === 'br');
  return {
    results,
    best: br && !br.error && br.transferCompressed ? 'br' : (results.find((r) => r.transferCompressed) || {}).encodingRequested || 'none',
    savingsVsIdentity: identity && br && identity.decodedBytes && br.wireBytes
      ? Math.round((1 - br.wireBytes / identity.decodedBytes) * 100)
      : null,
    note: 'Requested each encoding explicitly. Savings compare wire bytes with br against the decoded identity response.',
  };
}

async function ttfbSamples(url, count) {
  const samples = [];
  for (let i = 0; i < count; i++) {
    try {
      const r = await probeChain(url, { method: 'HEAD', maxHops: 6, timeout: 10000, readBody: false });
      samples.push({
        seq: i + 1, status: r.final.status, url: r.finalUrl,
        dnsMs: round(r.final.timings.dnsMs), connectMs: round(r.final.timings.connectMs),
        tlsMs: r.final.timings.tlsMs !== null ? round(r.final.timings.tlsMs - (r.final.timings.connectMs || 0)) : null,
        ttfbMs: round(r.final.timings.ttfbMs), totalMs: round(r.final.timings.totalMs),
      });
    } catch (e) {
      samples.push({ seq: i + 1, error: e.message });
    }
  }
  const ok = samples.filter((s) => typeof s.ttfbMs === 'number').map((s) => s.ttfbMs);
  ok.sort((a, b) => a - b);
  return {
    samples,
    summary: ok.length ? {
      count: ok.length,
      min: ok[0], median: ok[Math.floor(ok.length / 2)], mean: round(ok.reduce((a, b) => a + b, 0) / ok.length),
      max: ok[ok.length - 1],
      spreadMs: round(ok[ok.length - 1] - ok[0]),
    } : null,
    note: 'HEAD requests from the NETFORGE server. TTFB includes DNS, TCP and TLS setup on the first hop.',
  };
}

function round(n) { return typeof n === 'number' ? Math.round(n) : null; }

function redirectReport(chain) {
  return {
    count: Math.max(0, chain.hops.length - 1),
    finalUrl: chain.finalUrl,
    loop: false,
    hops: chain.hops.map((hop, i) => ({
      index: i, url: hop.url, status: hop.status, method: hop.method,
      location: hop.headers.location || null, type: hop.headers['content-type'] || null,
      ttfbMs: round(hop.timings.ttfbMs), totalMs: round(hop.timings.totalMs),
      server: hop.headers.server || null, cached: hop.headers['cf-cache-status'] || hop.headers['x-vercel-cache'] || hop.headers['x-cache'] || null,
      address: hop.address,
    })),
    checks: redirectChecks(chain.hops),
  };
}

function redirectChecks(hops) {
  const out = [];
  if (hops.length > 1) {
    const first = hops[0];
    out.push({ status: first.status < 400 ? 'info' : 'warn', message: 'Entry point answers ' + first.status + (first.status >= 300 ? ' redirect.' : '.') });
  }
  const chainTypes = hops.map((x) => x.url).filter(Boolean);
  if (new Set(chainTypes).size !== chainTypes.length) out.push({ status: 'fail', message: 'Redirect loop detected: the same URL appears twice.' });
  if (hops.length > 5) out.push({ status: 'warn', message: hops.length - 1 + ' redirects add latency; keep chains under 3.' });
  const httpToHttps = hops.length > 1 && /^http:/i.test(hops[0].url) && /^https:/i.test(hops[hops.length - 1].url);
  if (httpToHttps) out.push({ status: 'pass', message: 'HTTP to HTTPS upgrade detected.' });
  const nonGet = hops.filter((x) => x.method !== 'GET' && x.method !== 'HEAD');
  if (nonGet.length) out.push({ status: 'info', message: 'A ' + nonGet[0].method + ' request was redirected; clients may resend the body.' });
  return out;
}

function buildWebResult(url, chain) {
  const final = chain.final;
  const headers = final.headers;
  const analysis = h.analyzeHtml(final.body || '', chain.finalUrl);
  const csp = h.analyzeCsp(headers);
  const cookies = h.parseCookies(final.setCookies);
  return {
    url,
    finalUrl: chain.finalUrl,
    status: final.status,
    statusText: final.statusText,
    ok: final.status >= 200 && final.status < 400,
    ip: final.address,
    server: headers.server || null,
    contentType: headers['content-type'] || null,
    timings: {
      dnsMs: round(final.timings.dnsMs), connectMs: round(final.timings.connectMs),
      tlsMs: final.timings.tlsMs !== null ? round(final.timings.tlsMs - (final.timings.connectMs || 0)) : null,
      ttfbMs: round(final.timings.ttfbMs), totalMs: round(final.timings.totalMs),
    },
    headers,
    headerList: final.headerList,
    html: analysis,
    validation: h.validateHtml(final.body || '', analysis, headers),
    security: auditSecurity(headers, chain.finalUrl),
    csp,
    cookies,
    tech: h.detectTech(headers, final.body || '', chain.finalUrl),
    cache: cacheInfo(headers),
    responseBytes: final.rawBytes,
    truncated: final.truncated,
    hasBody: Boolean(final.body && final.body.length),
    checkedAt: new Date().toISOString(),
    source: 'Direct HTTP request from the NETFORGE server to ' + final.address,
  };
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;
  const limiter = rateLimit(req, 'site', 40, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for website analysis. Please wait a minute.');
  const params = qs(req);
  const rawUrl = params.get('url') || params.get('host');
  if (!rawUrl) return fail(res, 400, 'Enter a website URL, for example https://example.com.');
  const action = (params.get('action') || 'analyze').toLowerCase();

  try {
    const target = await resolvePublicTarget(rawUrl, { defaultScheme: 'https' });
    const base = target.url.href;

    if (action === 'robots') {
      const robotsUrl = new URL('/robots.txt', base).href;
      let r;
      try { r = await probeChain(robotsUrl, { maxHops: 4, timeout: 12000, readBody: true, maxBytes: 512 * 1024 }); }
      catch (e) {
        const sitemapGuess = new URL('/sitemap.xml', base).href;
        return json(res, 200, { url: base, found: false, error: e.message, sitemapGuess, checkedAt: new Date().toISOString() });
      }
      if (r.final.status !== 200 || !/text|xml/i.test(headerValue(r.final.headers['content-type']) || 'text/plain')) {
        return json(res, 200, {
          url: base, robotsUrl, found: false, status: r.final.status,
          note: 'No usable robots.txt at ' + robotsUrl + ' (HTTP ' + r.final.status + ').',
          checkedAt: new Date().toISOString(),
        });
      }
      const parsed = h.parseRobots(r.final.body, base);
      const tests = (params.get('test') || '/,/admin,/?query=1').split(',').slice(0, 8).map((p) => {
        const path = p.trim() || '/';
        return Object.assign({ path }, h.robotsAllows(parsed, path, params.get('agent') || 'netforge'));
      });
      return json(res, 200, {
        url: base, robotsUrl, found: true, status: r.final.status,
        contentType: r.final.headers['content-type'],
        headers: { 'cache-control': headerValue(r.final.headers['cache-control']), 'last-modified': headerValue(r.final.headers['last-modified']) },
        bytes: r.final.rawBytes,
        text: clip(r.final.body || '', 20000),
        parsed, tests,
        sitemaps: parsed.sitemaps,
        note: 'Rules are evaluated with longest-match precedence (RFC 9309) for the tested paths.',
        checkedAt: new Date().toISOString(),
        source: 'Direct fetch of ' + robotsUrl,
      }, { cache: 120 });
    }

    if (action === 'sitemap') {
      let sitemapUrl = params.get('sitemap');
      if (!sitemapUrl) sitemapUrl = new URL('/sitemap.xml', base).href;
      let r;
      try { r = await probeChain(sitemapUrl, { maxHops: 5, timeout: 14000, readBody: true, maxBytes: 3 * 1024 * 1024 }); }
      catch (e) {
        return json(res, 200, { url: base, sitemapUrl, found: false, error: e.message, checkedAt: new Date().toISOString() });
      }
      const looksXml = /<(urlset|sitemapindex)\b/i.test(r.final.body || '');
      if (r.final.status !== 200 || !looksXml) {
        return json(res, 200, {
          url: base, sitemapUrl, found: false, status: r.final.status,
          contentType: r.final.headers['content-type'] || null,
          note: 'No XML sitemap found at ' + sitemapUrl + ' (HTTP ' + r.final.status + ').',
          checkedAt: new Date().toISOString(),
        });
      }
      const parsed = h.parseSitemap(r.final.body || '');
      const children = [];
      if (parsed.isIndex) {
        for (const child of parsed.children.slice(0, 4)) {
          try {
            const cr = await probeChain(child, { maxHops: 4, timeout: 12000, readBody: true, maxBytes: 3 * 1024 * 1024 });
            const cp = h.parseSitemap(cr.final.body || '');
            children.push({ url: child, status: cr.final.status, count: cp.count, sample: cp.urls.slice(0, 3) });
          } catch (e) { children.push({ url: child, error: e.message }); }
        }
      }
      const allUrls = parsed.urls.concat(...children.map((c) => c.sample || []));
      const hosts = {};
      for (const u of parsed.urls) { try { const host = new URL(u.loc).hostname; hosts[host] = (hosts[host] || 0) + 1; } catch (_) {} }
      return json(res, 200, {
        url: base, sitemapUrl, found: true, status: r.final.status,
        bytes: r.final.rawBytes, isIndex: parsed.isIndex,
        count: parsed.count, childSitemaps: children,
        hosts: Object.entries(hosts).map(([host, count]) => ({ host, count })),
        sample: allUrls.slice(0, 50),
        lastmods: parsed.urls.map((u) => u.lastmod).filter(Boolean).sort().reverse().slice(0, 5),
        note: parsed.isIndex ? 'Sitemap index: counts are from the index and the first child sitemaps fetched.' : 'URL set parsed from the XML.',
        checkedAt: new Date().toISOString(),
        source: 'Direct fetch of ' + sitemapUrl,
      }, { cache: 180 });
    }

    if (action === 'favicon') {
      const chain = await probeChain(base, { maxHops: 5, timeout: 12000, readBody: true, maxBytes: 600 * 1024 });
      const links = h.extractLinks(chain.final.body || '', chain.finalUrl).filter((l) => /icon/.test(l.rel));
      const candidates = links.filter((l) => l.url && /^https?:/i.test(l.url)).map((l) => ({ url: l.url, rel: l.rel, sizes: l.sizes, source: 'link tag' }));
      if (links.some((l) => !l.url || !/^https?:/i.test(l.url))) candidates.inlineSkipped = true;
      for (const guess of ['/favicon.ico', '/apple-touch-icon.png', '/favicon-32x32.png']) {
        const abs = new URL(guess, chain.finalUrl).href;
        if (!candidates.some((c) => c.url === abs)) candidates.push({ url: abs, rel: 'guess', sizes: '', source: 'convention' });
      }
      const results = [];
      for (const c of candidates.slice(0, 8)) {
        if (!c.url) continue;
        try {
          const r = await probeChain(c.url, { maxHops: 3, timeout: 9000, readBody: true, maxBytes: 200 * 1024, includeHead: true });
          const buf = r.final.headBase64 ? Buffer.from(r.final.headBase64, 'base64') : Buffer.alloc(0);
          const dim = h.imageDimensions(buf);
          const type = headerValue(r.final.headers['content-type']) || '';
          results.push({
            url: c.url, rel: c.rel, sizes: c.sizes, source: c.source,
            status: r.final.status, contentType: type, bytes: r.final.rawBytes,
            dimensions: dim.width ? dim.width + '×' + dim.height : null, format: dim.format,
            valid: r.final.status === 200 && /image\//i.test(type) || Boolean(dim.format),
          });
        } catch (e) { results.push({ url: c.url, source: c.source, status: null, error: e.message, valid: false }); }
      }
      return json(res, 200, {
        page: base, finalUrl: chain.finalUrl,
        declared: links.map((l) => ({ url: l.url, rel: l.rel, sizes: l.sizes })),
        results,
        found: results.filter((r) => r.valid),
        checks: [
          { status: links.length ? 'pass' : 'warn', message: links.length ? 'Favicon declared in the HTML head.' : 'No <link rel="icon"> declaration; browsers fall back to /favicon.ico.' },
          { status: results.some((r) => r.format === 'SVG') ? 'info' : 'note', message: 'SVG icons scale best; ICO is the legacy fallback.' },
          { status: results.some((r) => (r.bytes || 0) > 100000) ? 'warn' : 'pass', message: 'Large icon files were ' + (results.some((r) => (r.bytes || 0) > 100000) ? 'found' : 'not found') + ' (over 100 KB).' },
        ],
        note: 'Icons are fetched from the live site and inspected from the first 64 KB of each file.',
        checkedAt: new Date().toISOString(),
      }, { cache: 120 });
    }

    if (action === 'cache') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 12000, readBody: false });
      const cache = cacheInfo(chain.final.headers);
      let revalidation = null;
      const conditional = {};
      if (cache.etag) conditional['If-None-Match'] = cache.etag;
      if (cache.lastModified) conditional['If-Modified-Since'] = cache.lastModified;
      if (Object.keys(conditional).length) {
        try {
          const r = await probeChain(chain.finalUrl, { headers: conditional, maxHops: 3, readBody: false, timeout: 10000 });
          revalidation = { status: r.final.status, notModified: r.final.status === 304, ms: round(r.final.timings.totalMs), sent: conditional };
        } catch (e) { revalidation = { error: e.message, sent: conditional }; }
      }
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status,
        cache, revalidation,
        summary: {
          cacheable: Boolean(cache.maxAge || cache.sMaxAge || cache.etag || cache.lastModified) && !cache.directives['no-store'],
          ttl: cache.sMaxAge || cache.maxAge || null,
          validator: cache.etag ? 'ETag' : cache.lastModified ? 'Last-Modified' : 'none',
          note: 'CDN cache status is only reported when the provider exposes it (cf-cache-status, x-vercel-cache, x-cache).',
        },
        checkedAt: new Date().toISOString(),
        source: 'Response headers + conditional revalidation request',
      }, { cache: 60 });
    }

    if (action === 'cors') {
      const origin = params.get('origin') || 'https://probe.netforge.example';
      const headers = { Origin: origin };
      let preflight = null;
      try {
        const r = await probeChain(base, {
          method: 'OPTIONS', headers: Object.assign({}, headers, {
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'content-type',
          }), maxHops: 3, timeout: 10000, readBody: false,
        });
        preflight = {
          status: r.final.status,
          allowOrigin: headerValue(r.final.headers['access-control-allow-origin']),
          allowMethods: headerValue(r.final.headers['access-control-allow-methods']),
          allowHeaders: headerValue(r.final.headers['access-control-allow-headers']),
          allowCredentials: headerValue(r.final.headers['access-control-allow-credentials']),
          maxAge: headerValue(r.final.headers['access-control-max-age']),
        };
      } catch (e) { preflight = { error: e.message }; }
      let simple = null;
      try {
        const r = await probeChain(base, { headers, maxHops: 4, timeout: 10000, readBody: false });
        const allow = headerValue(r.final.headers['access-control-allow-origin']);
        simple = {
          status: r.final.status,
          allowOrigin: allow,
          allowCredentials: headerValue(r.final.headers['access-control-allow-credentials']),
          exposeHeaders: headerValue(r.final.headers['access-control-expose-headers']),
          vary: headerValue(r.final.headers.vary),
          reflectsOrigin: allow === origin,
          wildcard: allow === '*',
          allowed: allow === '*' || allow === origin,
        };
      } catch (e) { simple = { error: e.message }; }
      return json(res, 200, {
        url: base, testOrigin: origin, simple, preflight,
        note: 'CORS is simulated by sending the Origin header from the server. Browsers additionally enforce private-network and mixed-content rules that a server-side test cannot reproduce.',
        checkedAt: new Date().toISOString(),
        source: 'Direct requests with a test Origin header',
      }, { cache: 30 });
    }

    if (action === 'ttfb') {
      const samples = await ttfbSamples(base, Math.min(6, Math.max(1, Number(params.get('samples') || 4))));
      return json(res, 200, Object.assign({ url: base, checkedAt: new Date().toISOString(), source: 'Direct HEAD requests' }, samples), { cache: 0 });
    }

    if (action === 'redirect') {
      const chain = await probeChain(base, { maxHops: 10, timeout: 12000, readBody: false });
      return json(res, 200, Object.assign({ url: base, checkedAt: new Date().toISOString(), source: 'Manual redirect following with per-hop validation' }, redirectReport(chain)), { cache: 30 });
    }

    if (action === 'compression') {
      const compression = await compressionProbe(base);
      return json(res, 200, { url: base, compression, checkedAt: new Date().toISOString(), source: 'Repeated requests with explicit Accept-Encoding values' }, { cache: 30 });
    }

    if (action === 'cookies') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 12000, readBody: false });
      const cookies = h.parseCookies(chain.final.setCookies);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status,
        cookieCount: cookies.length, cookies,
        summary: {
          secure: cookies.filter((c) => c.secure).length,
          httpOnly: cookies.filter((c) => c.httpOnly).length,
          sameSite: cookies.filter((c) => c.sameSite).length,
          withIssues: cookies.filter((c) => c.issues.length).length,
        },
        note: 'Only cookies set on this first response are visible. Cookies set later by JavaScript or on other routes are not observed.',
        checkedAt: new Date().toISOString(),
        source: 'Set-Cookie headers from the response',
      }, { cache: 0 });
    }

    if (action === 'monitor') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 13000, readBody: true, maxBytes: 500 * 1024, maxBodyChars: 400000 });
      const body = chain.final.body || '';
      const analysis = h.analyzeHtml(body, chain.finalUrl);
      const hash = crypto.createHash('sha256').update(body).digest('hex');
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status, ok: chain.final.status < 400,
        ttfbMs: round(chain.final.timings.ttfbMs), totalMs: round(chain.final.timings.totalMs),
        bytes: chain.final.rawBytes, contentHash: hash, title: analysis.title || null,
        server: chain.final.headers.server || null, checkedAt: new Date().toISOString(),
        source: 'Direct HTTP request · body SHA-256 of the served HTML',
      }, { cache: 0 });
    }

    if (action === 'csp') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 12000, readBody: false });
      const csp = h.analyzeCsp(chain.final.headers);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status, csp,
        otherHeaders: {
          'x-frame-options': headerValue(chain.final.headers['x-frame-options']),
          'x-content-type-options': headerValue(chain.final.headers['x-content-type-options']),
          'referrer-policy': headerValue(chain.final.headers['referrer-policy']),
          'permissions-policy': headerValue(chain.final.headers['permissions-policy']),
        },
        checkedAt: new Date().toISOString(),
        source: 'Content-Security-Policy header parsed on the server',
      }, { cache: 30 });
    }

    if (action === 'og') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 13000, readBody: true, maxBytes: 900 * 1024 });
      const analysis = h.analyzeHtml(chain.final.body || '', chain.finalUrl);
      const ogImage = analysis.openGraph['og:image'] || analysis.twitter['twitter:image'] || null;
      let image = null;
      if (ogImage) {
        try {
          const r = await probeChain(new URL(ogImage, chain.finalUrl).href, { maxHops: 3, timeout: 9000, readBody: true, maxBytes: 120 * 1024, includeHead: true });
          const buf = r.final.headBase64 ? Buffer.from(r.final.headBase64, 'base64') : Buffer.alloc(0);
          const dim = h.imageDimensions(buf);
          image = {
            url: ogImage, status: r.final.status, contentType: headerValue(r.final.headers['content-type']),
            bytes: r.final.rawBytes, width: dim.width, height: dim.height, format: dim.format,
          };
        } catch (e) { image = { url: ogImage, error: e.message }; }
      }
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status,
        title: analysis.openGraph['og:title'] || analysis.title || null,
        description: analysis.openGraph['og:description'] || analysis.description || null,
        og: analysis.openGraph, twitter: analysis.twitter, image,
        missing: ['og:title', 'og:description', 'og:image'].filter((k) => !analysis.openGraph[k]),
        fallbackTitle: analysis.title, fallbackDescription: analysis.description,
        note: 'Values are read from meta tags in the HTML. No social platform is contacted.',
        checkedAt: new Date().toISOString(),
        source: 'HTML meta tags (Open Graph / Twitter card)',
      }, { cache: 30 });
    }

    if (action === 'mixed') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 13000, readBody: true, maxBytes: 900 * 1024 });
      const analysis = h.analyzeHtml(chain.final.body || '', chain.finalUrl);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, https: /^https:/i.test(chain.finalUrl),
        mixedContent: analysis.mixedContent, count: analysis.mixedContent.length,
        inspectedResources: analysis.resources.total,
        note: /^https:/i.test(chain.finalUrl)
          ? 'Insecure subresources referenced in the initial HTML. Resources injected by scripts at runtime are not visible to this scan.'
          : 'The page is not served over HTTPS, so mixed-content rules do not apply; the whole page is plaintext.',
        checkedAt: new Date().toISOString(),
        source: 'HTML parsed for http:// subresources',
      }, { cache: 0 });
    }

    if (action === 'http2') {
      const chain = await probeChain(base, { maxHops: 5, timeout: 12000, readBody: false });
      const alpn = await checkHttp2(target.hostname, target.address, target.family, target.port).catch((e) => ({ error: e.message }));
      const request = await verifyHttp2Request(target, new URL(chain.finalUrl).pathname).catch((e) => ({ supported: false, error: e.message }));
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, httpVersion: chain.final.httpVersion,
        alpn, request, supported: Boolean(alpn && alpn.http2),
        note: 'ALPN negotiation plus a real HTTP/2 request. A server can advertise h2 while still serving HTTP/1.1 to some clients.',
        checkedAt: new Date().toISOString(),
        source: 'TLS ALPN + HTTP/2 session from NETFORGE',
      }, { cache: 30 });
    }

    if (action === 'http3') {
      const chain = await probeChain(base, { maxHops: 5, timeout: 12000, readBody: false });
      const altSvc = headerValue(chain.final.headers['alt-svc']);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status, httpVersion: chain.final.httpVersion,
        altSvc, advertised: altSvc ? /h3/i.test(altSvc) : false,
        hsts: headerValue(chain.final.headers['strict-transport-security']),
        note: altSvc && /h3/i.test(altSvc)
          ? 'The server advertises HTTP/3 (QUIC) in alt-svc. NETFORGE does not perform a QUIC handshake, so this is advertised support — not a negotiated HTTP/3 measurement.'
          : 'No h3 advertisement in alt-svc. HTTP/3 may still be enabled for clients that already know the endpoint, but it cannot be verified from this response.',
        checkedAt: new Date().toISOString(),
        source: 'alt-svc response header',
      }, { cache: 30 });
    }

    if (action === 'html') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 14000, readBody: true, maxBytes: 900 * 1024 });
      const analysis = h.analyzeHtml(chain.final.body || '', chain.finalUrl);
      const validation = h.validateHtml(chain.final.body || '', analysis, chain.final.headers);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl, status: chain.final.status,
        contentType: chain.final.headers['content-type'] || null,
        validation, summary: {
          bytes: chain.final.rawBytes, nodes: (chain.final.body || '').split('<').length - 1,
          title: analysis.title, lang: analysis.lang, doctype: analysis.doctype,
          h1: analysis.headings.h1, images: analysis.images.total, forms: analysis.forms,
        },
        checkedAt: new Date().toISOString(),
        source: 'Downloaded HTML document + structural checks',
      }, { cache: 30 });
    }

    if (action === 'waterfall') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 12000, readBody: true, maxBytes: 900 * 1024 });
      const resources = h.extractResources(chain.final.body || '', chain.finalUrl);
      const unique = [];
      const seen = new Set();
      for (const r of resources) { if (!seen.has(r.url)) { seen.add(r.url); unique.push(r); } }
      const subset = unique.slice(0, 12);
      const probed = [];
      for (const r of subset) {
        try {
          const p = await probeResource(r.url, { timeout: 8000, maxBytes: 1024 });
          probed.push({
            url: r.url, kind: r.kind, status: p.status, type: p.type,
            bytes: p.bytes, ttfbMs: round(p.ttfbMs), totalMs: round(p.totalMs),
            timings: p.timings, sameOrigin: (() => { try { return new URL(r.url).hostname === new URL(chain.finalUrl).hostname; } catch (_) { return false; } })(),
          });
        } catch (e) {
          probed.push({ url: r.url, kind: r.kind, error: e.message, sameOrigin: false });
        }
      }
      const slowest = probed.filter((p) => !p.error).sort((a, b) => (b.totalMs || 0) - (a.totalMs || 0)).slice(0, 5);
      return json(res, 200, {
        url: base, finalUrl: chain.finalUrl,
        page: { totalMs: round(chain.final.timings.totalMs), ttfbMs: round(chain.final.timings.ttfbMs), bytes: chain.final.rawBytes, status: chain.final.status },
        resourceCount: unique.length, sampled: probed.length,
        resources: probed, slowest,
        note: 'Resources are fetched in parallel from the NETFORGE server, so bars show per-resource latency rather than browser render order. Only the first ' + subset.length + ' of ' + unique.length + ' resources were sampled.',
        checkedAt: new Date().toISOString(),
        source: 'Server-side fetch of page and subresources',
      }, { cache: 0 });
    }

    if (action === 'images') {
      const chain = await probeChain(base, { maxHops: 6, timeout: 12000, readBody: true, maxBytes: 900 * 1024 });
      const analysis = h.analyzeHtml(chain.final.body || '', chain.finalUrl);
      const images = analysis.images.sample.slice(0, 15);
      const rows = [];
      for (const img of images) {
        if (!img.url) continue;
        try {
          const r = await probeChain(img.url, { maxHops: 3, timeout: 9000, readBody: true, maxBytes: 200 * 1024, includeHead: true });
          const buf = r.final.headBase64 ? Buffer.from(r.final.headBase64, 'base64') : Buffer.alloc(0);
          const dim = h.imageDimensions(buf);
          const bytes = Number(headerValue(r.final.headers['content-length']) || r.final.rawBytes);
          rows.push({
            url: img.url, alt: img.alt === undefined ? null : img.alt, loading: img.loading || null,
            width: img.width || null, height: img.height || null,
            status: r.final.status, contentType: headerValue(r.final.headers['content-type']),
            bytes, dimensions: dim.width ? dim.width + '×' + dim.height : null, format: dim.format,
            modernFormat: /avif|webp/i.test(headerValue(r.final.headers['content-type']) || '') || ['WebP', 'AVIF'].includes(dim.format),
            oversized: bytes > 300 * 1024,
            lazy: img.loading === 'lazy',
          });
        } catch (e) { rows.push({ url: img.url, error: e.message }); }
      }
      const measured = rows.filter((r) => !r.error);
      return json(res, 200, {
        url: base, totalImages: analysis.images.total, measured: measured.length,
        rows,
        summary: {
          totalBytes: measured.reduce((s, r) => s + (r.bytes || 0), 0),
          modern: measured.filter((r) => r.modernFormat).length,
          legacy: measured.filter((r) => !r.modernFormat).length,
          oversized: measured.filter((r) => r.oversized).length,
          missingAlt: analysis.images.missingAlt,
          lazy: analysis.images.lazy,
          note: 'Only the first 15 images are measured; sizes are Content-Length when present, otherwise bytes received (capped at 200 KB per image).',
        },
        checkedAt: new Date().toISOString(),
        source: 'Live image downloads + header parsing',
      }, { cache: 0 });
    }

    // Default: full analysis
    const chain = await probeChain(base, { maxHops: 8, timeout: 14000, readBody: true, maxBytes: 900 * 1024, maxBodyChars: 600000 });
    const result = buildWebResult(base, chain);
    const t0 = target;
    const [compression, ttfb, h2alpn, h2request] = await Promise.all([
      compressionProbe(chain.finalUrl).catch((e) => ({ error: e.message })),
      ttfbSamples(chain.finalUrl, 3).catch((e) => ({ error: e.message })),
      checkHttp2(t0.hostname, t0.address, t0.family, t0.port).catch((e) => ({ error: e.message })),
      verifyHttp2Request(t0, chain.final.url ? new URL(chain.finalUrl).pathname : '/').catch((e) => ({ error: e.message })),
    ]);
    const altSvc = headerValue(result.headers['alt-svc']);
    return json(res, 200, Object.assign({}, result, {
      compression, ttfb,
      http2: { alpn: h2alpn, request: h2request, supported: Boolean(h2alpn && h2alpn.http2) },
      http3: {
        advertised: altSvc ? /h3/i.test(altSvc) : false,
        altSvc: altSvc || null,
        note: altSvc && /h3/i.test(altSvc)
          ? 'The server advertises HTTP/3 over QUIC in alt-svc. A QUIC handshake is not performed by NETFORGE, so this is advertised support, not a negotiated measurement.'
          : 'No h3 alt-svc advertisement. HTTP/3 may still be available but cannot be verified from this response.',
      },
      redirects: redirectReport(chain),
      og: {
        title: result.html.openGraph['og:title'] || result.html.title || null,
        description: result.html.openGraph['og:description'] || result.html.description || null,
        image: result.html.openGraph['og:image'] || result.html.twitter['twitter:image'] || null,
        imageAlt: result.html.openGraph['og:image:alt'] || null,
        type: result.html.openGraph['og:type'] || null,
        siteName: result.html.openGraph['og:site_name'] || null,
        url: result.html.openGraph['og:url'] || null,
        twitterCard: result.html.twitter['twitter:card'] || null,
        twitterSite: result.html.twitter['twitter:site'] || null,
        missing: ['og:title', 'og:description', 'og:image'].filter((k) => !result.html.openGraph[k]),
      },
    }), { cache: 0 });
  } catch (err) {
    sendError(res, err);
  }
};
