'use strict';

/* NETFORGE — one serverless entry point for the admin console, the public report
   form, consent-based analytics and the health check.
   The Vercel Hobby plan allows at most 12 functions per deployment, so these
   four routes share this handler and are mapped to it in vercel.json:
     /api/admin      -> /api/console?__nf_route=admin
     /api/reports    -> /api/console?__nf_route=reports
     /api/analytics  -> /api/console?__nf_route=analytics
     /api/health     -> /api/console?__nf_route=health
   The handler implementations live in lib/ and keep their own method checks. */

const { query, fail } = require('../lib/http');

const HANDLERS = {
  admin: require('../lib/admin-api'),
  reports: require('../lib/reports-api'),
  analytics: require('../lib/analytics-api'),
  health: require('../lib/health-api'),
};

module.exports = async function handler(req, res) {
  const route = String(query(req).get('__nf_route') || '').toLowerCase();
  const target = HANDLERS[route];
  if (!target) return fail(res, 404, 'Unknown console route.');
  return target(req, res);
};
