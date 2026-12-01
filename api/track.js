'use strict';

/* NETFORGE — first-party analytics ingestion.
   Stores no IP address, no user agent, no cookie and no visitor identifier.
   Country comes from the CDN's aggregate country header; device is a coarse
   category derived from the UA string in memory and then discarded. */

const db = require('../lib/db');
const auth = require('../lib/auth');

const EVENTS = new Set(['page_view', 'tool_run', 'script_download', 'project_view', 'project_download', 'search', 'doc_view']);

function deviceOf(ua) {
  const s = String(ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(s)) return 'tablet';
  if (/mobi|android|iphone|ipod/.test(s)) return 'mobile';
  if (!s) return 'unknown';
  return 'desktop';
}

function readJson(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { req.destroy(); resolve(null); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch (_) { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  if (req.method !== 'POST') { res.statusCode = 204; res.end(); return; }

  const ping = Object.assign({ ok: true }, {});
  const send = (code, payload) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload === undefined ? ping : payload));
  };

  if (!db.configured()) return send(204, { ok: false, reason: 'analytics-not-configured' });

  const body = await readJson(req, 2048);
  if (!body) return send(204, { ok: false });

  const event = String(body.event || '');
  if (!EVENTS.has(event)) return send(204, { ok: false });

  const allowed = await auth.consumeLimit(
    db, 'track', auth.pseudonym('track', auth.clientIp(req) + '|' + String(req.headers['user-agent'] || ''), true), 60, 120,
  );
  if (!allowed) return send(204, { ok: false });

  const path = String(body.path || '').split('?')[0].split('#')[0].slice(0, 200);
  const tool = String(body.tool || '').slice(0, 60);
  const projectId = /^[0-9a-f-]{36}$/i.test(String(body.projectId || '')) ? String(body.projectId) : null;
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase().slice(0, 2);
  if (country && !/^[A-Z]{2}$/.test(country)) return send(204, { ok: false });

  try {
    await db.insert('analytics_events', {
      event,
      path,
      tool,
      project_id: projectId,
      device: deviceOf(req.headers['user-agent']),
      country: /^[A-Z]{2}$/.test(country) ? country : '',
    }, { returning: false });
  } catch (_) {
    return send(204, { ok: false });
  }
  return send(204, { ok: true });
};
