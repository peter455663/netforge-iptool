'use strict';

const { json, fail, guard, readJsonBody, rateLimit, sendError } = require('../lib/http');

const SCANNER_URL = (process.env.NETWORK_SCANNER_URL || process.env.SCANNER_URL || '').replace(/\/$/, '');

function scannerConfigured() {
  return Boolean(SCANNER_URL);
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  const limiter = rateLimit(req, 'network', 20, 60000);
  if (!limiter.ok) return fail(res, 429, 'Rate limit reached for network intelligence. Please wait a minute.');

  if (!scannerConfigured()) {
    return fail(res, 501, 'Cloud Scanner backend is not configured.', {
      setup: [
        'Deploy the separate scanner service from the scanner/ directory.',
        'Set NETWORK_SCANNER_URL in the Vercel project environment variables to its HTTPS URL.',
        'For local testing, run the scanner service and point NETWORK_SCANNER_URL at http://127.0.0.1:7744.',
      ],
    });
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://netforge.local');
      const id = url.searchParams.get('id');
      if (!id) return fail(res, 400, 'Missing job id.');
      const upstream = await fetch(SCANNER_URL + '/jobs/' + encodeURIComponent(id), { method: 'GET' });
      const data = await upstream.json().catch(() => ({}));
      return json(res, upstream.status, data);
    }

    const body = await readJsonBody(req, 32 * 1024);
    const upstream = await fetch(SCANNER_URL + '/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await upstream.json().catch(() => ({}));
    return json(res, upstream.status, data);
  } catch (err) {
    sendError(res, err);
  }
};
