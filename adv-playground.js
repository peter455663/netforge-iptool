/* NETFORGE — API Playground. Requests are executed by the server-side proxy with SSRF guards. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const HIST = 'nf-playground-history-v1';
  let response = null;

  function history() { try { const v = JSON.parse(localStorage.getItem(HIST) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } }
  function pushHistory(item) {
    const list = history().filter((h) => !(h.method === item.method && h.url === item.url));
    list.unshift(item);
    localStorage.setItem(HIST, JSON.stringify(list.slice(0, 25)));
  }

  function pageHTML() {
    const h = history();
    return '<div class="nf-layout wide">' +
      '<section class="panel"><div class="panel-head"><span>REQUEST</span><span>SERVER-SIDE · SSRF PROTECTED</span></div><div class="nf-panel-body">' +
      '<form id="pg-form">' +
      '<div class="nf-row"><div class="nf-field" style="flex:0 0 120px"><label for="pg-method">Method</label><select class="form-control" id="pg-method"><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option><option>HEAD</option><option>OPTIONS</option></select></div>' +
      '<div class="nf-field" style="flex:3"><label for="pg-url">URL</label><input class="form-control" id="pg-url" value="https://api.github.com/repos/vercel/next.js" placeholder="https://api.example.com/v1/resource" required></div></div>' +
      '<div class="nf-field"><label for="pg-headers">Headers (one per line, or JSON)</label><textarea class="form-control" id="pg-headers" rows="4" style="font:10px/1.6 \'DM Mono\',monospace" placeholder="Accept: application/json\nAuthorization: Bearer &lt;token&gt;" spellcheck="false"></textarea><div class="nf-hint">Host, Content-Length, Connection and proxy headers are stripped. Credentials typed here are sent to the target through the NETFORGE server — never embed production secrets in a shared request.</div></div>' +
      '<div class="nf-field"><label for="pg-body">Request body (JSON or text)</label><textarea class="form-control" id="pg-body" rows="5" style="font:10px/1.6 \'DM Mono\',monospace" placeholder="{\n  \"key\": \"value\"\n}" spellcheck="false"></textarea></div>' +
      '<div class="button-row"><button class="btn" type="submit">Send request →</button><button class="btn secondary" type="button" id="pg-clear">Clear</button></div>' +
      '</form></div></section>' +
      '<section class="panel" style="margin-top:12px"><div class="panel-head"><span>RESPONSE</span><span id="pg-state">IDLE</span></div><div class="nf-panel-body">' +
      '<div id="pg-response"><div class="nf-empty">Send a request to see the status, timing, headers and body. Private and reserved destinations are rejected before any connection is made.</div></div>' +
      '</div></section>' +
      '<section class="panel" style="margin-top:12px"><div class="panel-head"><span>HISTORY</span><span>' + h.length + ' SAVED</span></div><div class="nf-panel-body">' +
      '<div id="pg-history">' + (h.length ? h.map((x, i) => '<div class="nf-line"><span style="overflow:hidden"><strong class="nf-mono" style="font-size:9.5px">' + NF.esc(x.method) + ' ' + NF.esc(x.url) + '</strong><small>' + NF.fmt.date(x.at) + ' · ' + (x.status || 'failed') + ' · ' + (x.ms || 0) + ' ms</small></span>' +
        '<span class="nf-line-actions"><button class="nf-mini" data-pg-load="' + i + '">LOAD</button><button class="nf-mini danger" data-pg-del="' + i + '">×</button></span></div>').join('') : '<div class="nf-empty">No requests yet.</div>') + '</div>' +
      '</div></section></div>';
  }

  function parseHeaders(text) {
    const t = String(text || '').trim();
    if (!t) return {};
    if (t.startsWith('{')) {
      try { return JSON.parse(t); } catch (e) { throw new Error('Header JSON is invalid: ' + e.message); }
    }
    const out = {};
    for (const line of t.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const idx = line.indexOf(':');
      if (idx < 1) throw new Error('Header line "' + line.slice(0, 30) + '" must be "Name: value".');
      out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    return out;
  }

  function mount(root) {
    const form = root.querySelector('#pg-form');
    const out = root.querySelector('#pg-response');
    const stateEl = root.querySelector('#pg-state');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const method = root.querySelector('#pg-method').value;
      const url = root.querySelector('#pg-url').value.trim();
      let headers;
      try { headers = parseHeaders(root.querySelector('#pg-headers').value); }
      catch (err) { out.innerHTML = '<div class="nf-error"><strong>' + NF.esc(err.message) + '</strong></div>'; return; }
      const body = root.querySelector('#pg-body').value;
      out.innerHTML = '<div class="loading"><span class="spinner"></span> Sending request…</div>';
      stateEl.textContent = 'SENDING';
      const t0 = performance.now();
      try {
        const r = await NF.api('playground', { method: 'POST', body: { url, method, headers, body: ['GET', 'HEAD'].includes(method) ? null : body || null, timeout: 20000 } });
        response = r;
        stateEl.textContent = r.status + ' ' + (r.statusText || '');
        const ct = (r.headersObject || {})['content-type'] || '';
        const isJson = /json/i.test(ct);
        let bodyText = r.body || '';
        let pretty = bodyText;
        if (isJson) { try { pretty = JSON.stringify(JSON.parse(bodyText), null, 2); } catch (_) {} }
        out.innerHTML = '<div class="nf-strip">' + ui.badge('HTTP ' + r.status + ' ' + (r.statusText || ''), r.status < 300 ? 'ok' : r.status < 400 ? 'info' : r.status < 500 ? 'warn' : 'err') +
          ui.pill(r.timings.totalMs + ' ms total', 'muted') + ui.pill('TTFB ' + (r.timings.ttfbMs || '—') + ' ms', 'muted') +
          ui.pill(NF.fmt.bytes(r.bytes), 'muted') + ui.pill(r.httpVersion, 'info') +
          (r.redirected ? ui.pill(r.redirects.length + ' redirects', 'warn') : '') + '</div>' +
          '<div class="nf-grid-2"><div>' + ui.sub('Request') + ui.kv({ method: r.request.method, url: r.request.url, bodyBytes: r.request.bodyBytes, remote: r.remoteAddress, server: r.server }) + '</div>' +
          '<div>' + ui.sub('Timing') + ui.kv({ total: r.timings.totalMs + ' ms', ttfb: r.timings.ttfbMs + ' ms', dns: r.timings.dnsMs + ' ms', finalUrl: r.finalUrl }) + '</div></div>' +
          (r.redirects.length ? ui.sub('Redirects') + ui.table(r.redirects.map((x) => ({ status: x.status, url: x.url, location: x.location }))) : '') +
          '<div class="button-row" style="margin:10px 0"><button class="nf-mini" data-pg-copy>COPY BODY</button><button class="nf-mini" data-pg-download>DOWNLOAD JSON</button><button class="nf-mini" data-pg-headers>TOGGLE HEADERS</button></div>' +
          '<div id="pg-headers-view" style="display:none">' + ui.table(r.headers.map(([k, v]) => ({ header: k, value: v }))) + '</div>' +
          ui.sub('Body', ct || 'unknown content type') +
          '<pre class="nf-mono-out" style="max-height:420px">' + NF.esc(r.bodyTruncated ? pretty + '\n\n[truncated at 300 KB]' : pretty || '(empty body)') + '</pre>' +
          '<div class="nf-source"><span>Request executed by the NETFORGE server</span><span>' + NF.fmt.date(new Date()) + '</span></div>';
        pushHistory({ method, url: r.finalUrl, requestUrl: url, status: r.status, ms: r.timings.totalMs, at: new Date().toISOString(), headers, body });
        refreshHistory(root);
      } catch (err) {
        out.innerHTML = ui.error(err);
        stateEl.textContent = 'ERROR';
        pushHistory({ method, url, status: null, ms: Math.round(performance.now() - t0), at: new Date().toISOString(), headers, body, error: err.message });
        refreshHistory(root);
      }
    });

    root.querySelector('#pg-clear').addEventListener('click', () => {
      root.querySelector('#pg-body').value = '';
      root.querySelector('#pg-headers').value = '';
      out.innerHTML = '<div class="nf-empty">Request cleared.</div>';
      stateEl.textContent = 'IDLE';
    });

    out.addEventListener('click', (e) => {
      if (!response) return;
      if (e.target.closest('[data-pg-copy]')) NF.copy(response.body || '');
      else if (e.target.closest('[data-pg-download]')) NF.download('api-response.json', JSON.stringify({ status: response.status, headers: response.headers, body: response.body, timings: response.timings }, null, 2), 'application/json');
      else if (e.target.closest('[data-pg-headers]')) {
        const el = root.querySelector('#pg-headers-view');
        el.style.display = el.style.display === 'none' ? '' : 'none';
      }
    });

    root.querySelector('#pg-history').addEventListener('click', (e) => {
      const load = e.target.closest('[data-pg-load]');
      if (load) {
        const item = history()[Number(load.dataset.pgLoad)];
        if (!item) return;
        root.querySelector('#pg-method').value = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(item.method) ? item.method : 'GET';
        root.querySelector('#pg-url').value = item.requestUrl || item.url;
        root.querySelector('#pg-headers').value = Object.entries(item.headers || {}).map(([k, v]) => k + ': ' + v).join('\n');
        root.querySelector('#pg-body').value = item.body || '';
        NF.toast('Request loaded');
        return;
      }
      const del = e.target.closest('[data-pg-del]');
      if (del) {
        const list = history();
        list.splice(Number(del.dataset.pgDel), 1);
        localStorage.setItem(HIST, JSON.stringify(list));
        refreshHistory(root);
      }
    });
  }

  function refreshHistory(root) {
    const list = history();
    const el = root.querySelector('#pg-history');
    if (!el) return;
    el.innerHTML = list.length ? list.map((x, i) => '<div class="nf-line"><span style="overflow:hidden"><strong class="nf-mono" style="font-size:9.5px">' + NF.esc(x.method) + ' ' + NF.esc(x.url) + '</strong><small>' + NF.fmt.date(x.at) + ' · ' + (x.status || 'failed') + ' · ' + (x.ms || 0) + ' ms</small></span>' +
      '<span class="nf-line-actions"><button class="nf-mini" data-pg-load="' + i + '">LOAD</button><button class="nf-mini danger" data-pg-del="' + i + '">×</button></span></div>').join('') : '<div class="nf-empty">No requests yet.</div>';
  }

  NF.page({
    slug: 'playground', title: 'API Playground', crumb: 'API Playground',
    eyebrow: 'NETFORGE / HTTP CLIENT',
    desc: 'Send GET, POST, PUT, PATCH and DELETE requests with custom headers and bodies, and inspect the real response, timings and headers.',
    note: 'The browser cannot read most cross-origin responses, so requests run through the NETFORGE API with the same SSRF guard as the website analyzer. Private and reserved addresses are blocked.',
    render: pageHTML,
    mount,
  });
})();
