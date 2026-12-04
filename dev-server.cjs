#!/usr/bin/env node
'use strict';

/* Local runner that mirrors the Vercel layout: static files + /api/<name> Node handlers.
   Usage: node dev-server.cjs [port]   (defaults to 3000) */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.py': 'text/x-python; charset=utf-8', '.ps1': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

const REWRITES = {
  '/api/admin': '/api/console?__nf_route=admin',
  '/api/reports': '/api/console?__nf_route=reports',
  '/api/analytics': '/api/console?__nf_route=analytics',
  '/api/health': '/api/console?__nf_route=health',
  '/api/site': '/api/globalping?__nf_route=site',
};

const server = http.createServer(async (req, res) => {
  // Mirror the Vercel rewrites in vercel.json so the admin/report/health/site
  // routes resolve during local development.
  const original = new URL(req.url, 'http://localhost');
  if (Object.prototype.hasOwnProperty.call(REWRITES, original.pathname)) {
    const target = new URL(REWRITES[original.pathname], 'http://localhost');
    for (const [key, value] of original.searchParams) target.searchParams.set(key, value);
    req.url = target.pathname + target.search;
  }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5).replace(/[^a-z0-9_-]/gi, '');
    const file = path.join(ROOT, 'api', name + '.js');
    if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'No such API route: ' + name })); return; }
    try {
      for (const key of Object.keys(require.cache)) if (key.startsWith(ROOT) && !key.includes('node_modules')) delete require.cache[key];
      const handler = require(file);
      if (typeof handler !== 'function') throw new Error('Handler is not a function');
      await handler(req, res);
    } catch (err) {
      console.error('[api:' + name + ']', err);
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: err.message })); }
      else res.end();
    }
    return;
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  // Mirror Vercel's cleanUrls for the pages that have a static .html file.
  if (!path.extname(p) && fs.existsSync(path.join(ROOT, p + '.html'))) p += '.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file);
  if (p.endsWith('/')) return sendFile(res, path.join(ROOT, p, 'index.html'));
  return sendFile(res, path.join(ROOT, 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('NETFORGE dev server on http://0.0.0.0:' + PORT);
});
