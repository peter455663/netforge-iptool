'use strict';

const { inspect, probeVersions } = require('../lib/tls');
const ocsp = require('../lib/ocsp');
const { probeChain } = require('../lib/probe');
const { resolvePublicTarget } = require('../lib/ssrf');
const { json, fail, guard, denyBlocked, query: qs, rateLimit, sendError, httpFetch } = require('../lib/http');

function cleanHost(raw) {
  return String(raw || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').toLowerCase();
}

function parseHsts(value) {
  if (!value) return { present: false, value: null, maxAge: null, includeSubDomains: false, preload: false, issues: ['Strict-Transport-Security header is missing.'] };
  const v = Array.isArray(value) ? value.join(', ') : String(value);
  const maxAge = /max-age\s*=\s*(\d+)/i.exec(v);
  const out = {
    present: true, value: v,
    maxAge: maxAge ? Number(maxAge[1]) : null,
    includeSubDomains: /includeSubDomains/i.test(v),
    preload: /preload/i.test(v),
    issues: [],
  };
  if (out.maxAge === null) out.issues.push('max-age is missing or invalid; browsers ignore the policy without it.');
  else if (out.maxAge < 15552000) out.issues.push('max-age is ' + out.maxAge + 's; 15552000s (180 days) is the common minimum for preload.');
  if (!out.includeSubDomains) out.issues.push('includeSubDomains is not set, so subdomains are not covered.');
  return out;
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'tls', 45, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for TLS checks. Please wait a minute.');
  const params = qs(req);
  const host = cleanHost(params.get('host') || params.get('domain') || params.get('url'));
  if (!host) return fail(res, 400, 'Enter a hostname such as example.com.');
  const action = (params.get('action') || 'inspect').toLowerCase();
  const port = Math.min(65535, Math.max(1, Number(params.get('port') || 443)));
  try {
    await resolvePublicTarget('https://' + host + ':' + port, { protocols: ['https:'] });

    if (action === 'versions') {
      const versions = await probeVersions(host, { port });
      return json(res, 200, versions, { cache: 300 });
    }
    if (action === 'ocsp') {
      const result = await ocsp.check(host, { port });
      return json(res, 200, result, { cache: 60 });
    }
    if (action === 'hsts') {
      const chain = await probeChain('https://' + host + ':' + port, { maxHops: 5, readBody: false, maxBodyChars: 2000, timeout: 12000 });
      const hsts = parseHsts(chain.final.headers['strict-transport-security']);
      return json(res, 200, {
        host, finalUrl: chain.finalUrl, status: chain.final.status,
        hsts, redirects: chain.hops.length - 1,
        note: 'Read from the HTTP response of the final hop.',
        checkedAt: new Date().toISOString(),
      }, { cache: 60 });
    }

    if (action === 'preload') {
      const chain = await probeChain('https://' + host + ':' + port, { maxHops: 5, readBody: false, maxBodyChars: 2000, timeout: 12000 });
      const hsts = parseHsts(chain.final.headers['strict-transport-security']);
      let preloadStatus = null;
      try {
        const r = await httpFetch('https://hstspreload.org/api/v2/status?domain=' + encodeURIComponent(host), { timeout: 10000, json: true, maxBytes: 64 * 1024 });
        preloadStatus = r.json;
      } catch (e) { preloadStatus = { error: e.message }; }
      const requirements = [
        { check: 'Valid certificate on the final response', ok: Boolean(chain.final) },
        { check: 'HTTP redirects to HTTPS for all subdomains', ok: /^https:/i.test(chain.finalUrl), detail: chain.finalUrl },
        { check: 'HSTS header present', ok: hsts.present },
        { check: 'max-age at least 31536000s (1 year)', ok: hsts.maxAge !== null && hsts.maxAge >= 31536000, detail: hsts.maxAge !== null ? hsts.maxAge + 's' : 'missing' },
        { check: 'includeSubDomains present', ok: hsts.includeSubDomains },
        { check: 'preload directive present', ok: hsts.preload },
      ];
      return json(res, 200, {
        host, hsts, requirements,
        eligible: requirements.every((r) => r.ok),
        preloadStatus,
        note: 'Preload status comes from hstspreload.org. Removing a domain from the preload list can take months because lists ship inside browsers.',
        checkedAt: new Date().toISOString(),
        source: 'HTTP response + hstspreload.org status API',
      }, { cache: 120 });
    }

    const [tlsInfo, versions, chain] = await Promise.all([
      inspect(host, { port }),
      probeVersions(host, { port }).catch((e) => ({ error: e.message, results: [] })),
      probeChain('https://' + host + ':' + port, {
        maxHops: 6, readBody: false, method: 'HEAD', timeout: 12000, maxBodyChars: 500,
      }).catch((e) => ({ error: e.message, hops: [] })),
    ]);

    const headers = (chain.final && chain.final.headers) || {};
    const hsts = parseHsts(headers['strict-transport-security']);
    const altSvc = headers['alt-svc'] || null;
    return json(res, 200, {
      host, port,
      tls: Object.assign({}, tlsInfo, { chain: tlsInfo.chain }),
      versions,
      http: {
        reachable: Boolean(chain.final),
        error: chain.error || null,
        status: chain.final ? chain.final.status : null,
        httpVersion: chain.final ? chain.final.httpVersion : null,
        redirects: chain.hops ? Math.max(0, chain.hops.length - 1) : null,
        finalUrl: chain.finalUrl || null,
        hsts,
        altSvc,
        http3Advertised: altSvc ? /h3/i.test(altSvc) : false,
        headers: {
          server: headers.server || null,
          'content-type': headers['content-type'] || null,
          'strict-transport-security': headers['strict-transport-security'] || null,
          'content-security-policy': headers['content-security-policy'] || null,
          'alt-svc': altSvc,
        },
      },
      checkedAt: new Date().toISOString(),
      sources: ['Direct TLS handshake', 'Node TLS stack', 'HTTP response headers'],
    }, { cache: 45 });
  } catch (err) {
    sendError(res, err);
  }
};

module.exports.parseHsts = parseHsts;
