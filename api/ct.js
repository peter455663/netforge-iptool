'use strict';

const { httpFetch, json, fail, guard, denyBlocked, query: qs, rateLimit, sendError } = require('../lib/http');

const DOMAIN = /^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function normalizeCertspotter(list) {
  return (Array.isArray(list) ? list : []).map((i) => ({
    id: i.id,
    sha256: i.cert_sha256 || null,
    commonName: (i.dns_names || [])[0] || null,
    dnsNames: i.dns_names || [],
    issuer: (i.issuer && (i.issuer.friendly_name || i.issuer.name)) || null,
    issuerId: (i.issuer && i.issuer.id) || null,
    notBefore: i.not_before || null,
    notAfter: i.not_after || null,
    revoked: Boolean(i.revoked),
    reason: (i.revocation && i.revocation.reason) || null,
  }));
}

function normalizeCrtSh(list) {
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const key = r.serial_number + '|' + r.common_name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: r.id,
      sha256: null,
      commonName: r.common_name,
      dnsNames: String(r.name_value || '').split('\n').filter(Boolean),
      issuer: r.issuer_name || null,
      notBefore: r.not_before || null,
      notAfter: r.not_after || null,
      revoked: null,
      reason: null,
    });
  }
  return out;
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'ct', 25, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for Certificate Transparency lookups. Please wait a minute.');
  const params = qs(req);
  const domain = String(params.get('domain') || params.get('host') || '').trim().toLowerCase()
    .replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
  if (!domain) return fail(res, 400, 'Enter a domain name.');
  if (!DOMAIN.test(domain)) return fail(res, 400, 'Enter a valid public domain name (wildcards are not accepted).');
  const includeSub = params.get('subdomains') !== '0';
  const limit = Math.min(300, Math.max(1, Number(params.get('limit') || 100)));

  const errors = [];
  try {
    const url = 'https://api.certspotter.com/v1/issuances?domain=' + encodeURIComponent(domain) +
      '&include_subdomains=' + (includeSub ? 'true' : 'false') + '&expand=dns_names&expand=issuer&expand=revocation';
    const r = await httpFetch(url, { timeout: 12000, json: true, maxBytes: 4 * 1024 * 1024 });
    let certs = normalizeCertspotter(r.json);
    certs.sort((a, b) => new Date(b.notBefore || 0) - new Date(a.notBefore || 0));
    const all = certs;
    certs = certs.slice(0, limit);
    const issuers = {};
    for (const c of all) if (c.issuer) issuers[c.issuer] = (issuers[c.issuer] || 0) + 1;
    const now = Date.now();
    return json(res, 200, {
      domain, includeSubdomains: includeSub,
      source: 'CertSpotter CT API',
      total: all.length,
      returned: certs.length,
      certificates: certs,
      issuers: Object.entries(issuers).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      summary: {
        expired: all.filter((c) => c.notAfter && new Date(c.notAfter).getTime() < now).length,
        revoked: all.filter((c) => c.revoked).length,
        uniqueIssuers: Object.keys(issuers).length,
        earliest: all.length ? all.map((c) => c.notBefore).filter(Boolean).sort()[0] : null,
        latest: all.length ? all.map((c) => c.notBefore).filter(Boolean).sort().reverse()[0] : null,
      },
      checkedAt: new Date().toISOString(),
    }, { cache: 300 });
  } catch (e) {
    errors.push('CertSpotter: ' + e.message);
  }

  // Fallback: crt.sh (often slow or unavailable; never invented data)
  try {
    const r = await httpFetch('https://crt.sh/?q=' + encodeURIComponent((includeSub ? '%.' : '') + domain) + '&output=json', {
      timeout: 15000, maxBytes: 8 * 1024 * 1024, accept: 'application/json',
    });
    const certs = normalizeCrtSh(JSON.parse(r.text)).slice(0, limit);
    return json(res, 200, {
      domain, includeSubdomains: includeSub, source: 'crt.sh',
      total: certs.length, returned: certs.length, certificates: certs,
      issuers: [], summary: null,
      partial: true, warnings: errors,
      checkedAt: new Date().toISOString(),
    }, { cache: 120 });
  } catch (e) {
    errors.push('crt.sh: ' + e.message);
    return json(res, 502, {
      ok: false,
      error: 'Certificate Transparency sources are unavailable right now. Both public CT APIs failed.',
      detail: errors,
      hint: 'These are free public services and sometimes rate-limit or time out. Try again in a minute.',
    });
  }
};
