'use strict';

const { query, multiResolver, dnssecChain, reverseName, typeNumber } = require('../lib/dns');
const { json, fail, guard, denyBlocked, query: qs, rateLimit, sendError } = require('../lib/http');

const VALID = /^[a-zA-Z0-9_.:\-*]{1,253}$/;

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;
  if (await denyBlocked(req, res)) return;
  const limiter = rateLimit(req, 'dns', 90, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for DNS lookups. Please wait a minute.');
  const params = qs(req);
  const action = (params.get('action') || 'query').toLowerCase();
  try {
    if (action === 'multi') {
      const name = (params.get('name') || '').trim();
      if (!name || !VALID.test(name)) return fail(res, 400, 'Enter a valid domain name.');
      const type = (params.get('type') || 'A').toUpperCase();
      return json(res, 200, await multiResolver(name, type, { dnssec: true }), { cache: 20 });
    }
    if (action === 'chain') {
      const name = (params.get('name') || '').trim();
      if (!name || !VALID.test(name)) return fail(res, 400, 'Enter a valid domain name.');
      return json(res, 200, await dnssecChain(name, { resolver: params.get('resolver') || 'google' }), { cache: 120 });
    }
    if (action === 'reverse') {
      const ip = (params.get('ip') || '').trim();
      if (!ip) return fail(res, 400, 'Enter an IP address.');
      return json(res, 200, await query(reverseName(ip), 'PTR', { dnssec: true }), { cache: 60 });
    }
    if (action === 'recset') {
      const name = (params.get('name') || '').trim();
      if (!name || !VALID.test(name)) return fail(res, 400, 'Enter a valid domain name.');
      const types = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'SOA', 'CAA', 'SRV'];
      const entries = await Promise.all(types.map(async (t) => {
        try { const r = await query(name, t, { dnssec: true }); return [t, r]; }
        catch (e) { return [t, { error: e.message, answer: [], statusText: 'UNAVAILABLE' }]; }
      }));
      return json(res, 200, { name, records: Object.fromEntries(entries), checkedAt: new Date().toISOString() }, { cache: 60 });
    }

    const name = (params.get('name') || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!name) return fail(res, 400, 'Missing required parameter: name');
    if (!VALID.test(name)) return fail(res, 400, 'Invalid DNS name. Use a hostname such as example.com (no spaces or slashes).');
    const type = String(params.get('type') || 'A').toUpperCase();
    if (!typeNumber(type) || typeNumber(type) === 1 && type !== 'A' && type !== '1') return fail(res, 400, 'Unsupported record type. Supported: A, AAAA, MX, TXT, NS, CNAME, SOA, SRV, CAA, PTR, DS, DNSKEY, HTTPS, TLSA, NAPTR.');
    const result = await query(name, type, {
      resolver: params.get('resolver') || 'google',
      dnssec: params.get('dnssec') !== '0',
    });
    return json(res, 200, result, { cache: 30 });
  } catch (err) {
    sendError(res, err);
  }
};
