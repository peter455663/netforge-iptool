/* NETFORGE — Network Command Center. Configurable widgets over the same live APIs. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const WIDGET_KEY = 'nf-command-widgets-v1';
  const TARGET_KEY = 'nf-command-target-v1';

  const WIDGETS = [
    { id: 'connection', label: 'Connection & public IP' },
    { id: 'routing', label: 'Routing ownership & RPKI' },
    { id: 'dns', label: 'DNS health' },
    { id: 'tls', label: 'TLS & certificate' },
    { id: 'http', label: 'Availability & TTFB' },
    { id: 'latency', label: 'Latency samples' },
    { id: 'monitoring', label: 'Monitors' },
    { id: 'recent', label: 'Recent checks' },
  ];

  function enabled() {
    try { const v = JSON.parse(localStorage.getItem(WIDGET_KEY) || 'null'); return Array.isArray(v) ? v : WIDGETS.map((w) => w.id); }
    catch (_) { return WIDGETS.map((w) => w.id); }
  }
  function setEnabled(ids) { localStorage.setItem(WIDGET_KEY, JSON.stringify(ids)); }
  function target() { return localStorage.getItem(TARGET_KEY) || 'example.com'; }

  let cache = {};

  function pageHTML() {
    const on = enabled();
    return '<section class="panel"><div class="panel-head"><span>COMMAND CENTER</span><span>LIVE MEASUREMENTS</span></div><div class="nf-panel-body">' +
      '<form id="cmd-form"><div class="nf-row"><div class="nf-field" style="flex:2"><label for="cmd-target">Target domain</label><input class="form-control" id="cmd-target" value="' + NF.esc(target()) + '"></div>' +
      '<div class="nf-field" style="display:flex;align-items:flex-end"><button class="btn" type="submit" style="width:100%">Refresh all widgets →</button></div></div></form>' +
      '<div class="nf-strip">' + WIDGETS.map((w) => '<label class="nf-pill" style="cursor:pointer"><input type="checkbox" data-cmd-widget="' + w.id + '"' + (on.includes(w.id) ? ' checked' : '') + ' style="margin-right:5px;accent-color:var(--green)">' + NF.esc(w.label) + '</label>').join('') + '</div>' +
      '</div></section>' +
      '<div id="cmd-grid" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px"></div>';
  }

  function card(id, title, body, extra) {
    return '<section class="nf-card" data-card="' + id + '" style="min-height:120px"><h4><span>' + NF.esc(title) + '</span><span style="font-weight:400;color:var(--muted)">' + NF.esc(extra || '') + '</span></h4><div data-body="' + id + '">' + body + '</div></section>';
  }

  function loadingCard(id, title) { return card(id, title, '<div class="loading"><span class="spinner"></span> Measuring…</div>'); }

  async function widgetConnection() {
    const el = document.querySelector('[data-body="connection"]');
    if (!el) return;
    try {
      const r = await fetch('https://ipwho.is/', { cache: 'no-store' });
      const j = await r.json();
      if (!j.success) throw new Error('ipwho.is did not return data');
      cache.ip = j.ip;
      el.innerHTML = ui.kv({
        publicIp: j.ip, family: j.type || '—', asn: j.connection && j.connection.asn ? 'AS' + j.connection.asn : '—',
        org: j.connection && j.connection.org, isp: j.connection && j.connection.isp,
        city: j.city, country: j.country, timezone: j.timezone && j.timezone.id,
      }) + '<div class="nf-source"><span>ipwho.is · approximate</span><span>' + NF.fmt.date(new Date()) + '</span></div>';
    } catch (e) {
      el.innerHTML = '<div class="nf-empty">Public IP lookup unavailable: ' + NF.esc(e.message) + '</div>';
    }
  }

  async function widgetRouting() {
    const el = document.querySelector('[data-body="routing"]');
    if (!el) return;
    if (!cache.ip) { el.innerHTML = '<div class="nf-empty">Waiting for the public IP widget.</div>'; return; }
    try {
      const [prefix, rpki] = await Promise.all([
        NF.api('ip' + NF.qs({ action: 'prefix', resource: cache.ip })),
        NF.api('ip' + NF.qs({ action: 'rpki', resource: cache.ip })),
      ]);
      el.innerHTML = '<div class="nf-strip">' + ui.badge('RPKI ' + rpki.status, rpki.status === 'valid' ? 'ok' : rpki.status === 'invalid' ? 'err' : 'warn') + '</div>' +
        ui.kv({
          ip: cache.ip, block: prefix.block ? prefix.block.resource : '—',
          origins: prefix.asns.map((a) => 'AS' + a.asn + ' ' + a.holder).join(' · ') || 'not announced',
          roas: (rpki.origins || []).flatMap((o) => (o.data && o.data.validating_roas) || []).map((r) => 'AS' + r.origin + ' ' + r.prefix).join('; ') || 'none',
        }) + '<div class="nf-source"><span>RIPEstat prefix-overview + rpki-validation</span><span>' + NF.fmt.date(rpki.checkedAt) + '</span></div>';
    } catch (e) { el.innerHTML = '<div class="nf-empty">' + NF.esc(e.message) + '</div>'; }
  }

  async function widgetDns() {
    const el = document.querySelector('[data-body="dns"]');
    if (!el) return;
    const host = target();
    try {
      const d = await NF.api('dns' + NF.qs({ action: 'multi', name: host, type: 'A' }));
      el.innerHTML = '<div class="nf-strip">' + ui.badge(d.consistent ? 'Resolvers agree' : 'Resolver disagreement', d.consistent ? 'ok' : 'warn') +
        ui.badge(d.availability.responding + '/' + d.availability.total + ' responding', d.availability.failed ? 'warn' : 'ok') + '</div>' +
        ui.kv(d.results.reduce((acc, r) => { acc[r.resolver] = r.error ? r.error : ((r.records || r.answer).map((a) => a.data).join(', ') || 'no answer'); return acc; }, {})) +
        '<div class="nf-source"><span>Google · Cloudflare · AdGuard (DoH)</span><span>' + NF.fmt.date(new Date()) + '</span></div>';
    } catch (e) { el.innerHTML = '<div class="nf-empty">' + NF.esc(e.message) + '</div>'; }
  }

  async function widgetTls() {
    const el = document.querySelector('[data-body="tls"]');
    if (!el) return;
    try {
      const d = await NF.api('tls' + NF.qs({ host: target() }));
      const leaf = d.tls.leaf || {};
      el.innerHTML = '<div class="nf-strip">' + ui.badge(d.tls.trusted ? 'Trusted' : 'Untrusted', d.tls.trusted ? 'ok' : 'err') +
        ui.badge(leaf.expired ? 'Expired' : leaf.daysRemaining + ' days', leaf.expired ? 'err' : leaf.daysRemaining < 30 ? 'warn' : 'ok') +
        ui.pill(d.tls.protocol, 'info') + '</div>' +
        ui.kv({ issuer: leaf.issuerText, validTo: NF.fmt.day(leaf.validTo), cipher: d.tls.cipher && d.tls.cipher.name, hsts: d.http.hsts && d.http.hsts.present ? 'enabled' : 'missing' }) +
        '<div class="nf-source"><span>Direct TLS handshake</span><span>' + NF.fmt.date(d.checkedAt) + '</span></div>';
    } catch (e) { el.innerHTML = '<div class="nf-empty">' + NF.esc(e.message) + '</div>'; }
  }

  async function widgetHttp() {
    const el = document.querySelector('[data-body="http"]');
    if (!el) return;
    try {
      const d = await NF.api('site' + NF.qs({ url: target(), action: 'monitor' }));
      el.innerHTML = '<div class="nf-strip">' + ui.badge('HTTP ' + d.status, d.ok ? 'ok' : 'err') + ui.pill(NF.fmt.ms(d.ttfbMs) + ' TTFB', 'muted') + ui.pill(NF.fmt.bytes(d.bytes), 'muted') + '</div>' +
        ui.kv({ status: d.status, finalUrl: d.finalUrl, totalMs: d.totalMs, server: d.server, title: d.title }) +
        '<div class="nf-source"><span>Server-side HTTP request</span><span>' + NF.fmt.date(d.checkedAt) + '</span></div>';
    } catch (e) { el.innerHTML = '<div class="nf-empty">' + NF.esc(e.message) + '</div>'; }
  }

  async function widgetLatency() {
    const el = document.querySelector('[data-body="latency"]');
    if (!el) return;
    const samples = [];
    for (let i = 0; i < 4; i++) {
      try {
        const d = await NF.api('site' + NF.qs({ url: target(), action: 'monitor' }));
        samples.push({ y: d.totalMs, label: 'sample ' + (i + 1) });
      } catch (_) {}
    }
    if (!samples.length) { el.innerHTML = '<div class="nf-empty">Latency sampling failed.</div>'; return; }
    const values = samples.map((s) => s.y).sort((a, b) => a - b);
    el.innerHTML = ui.chart(samples, { height: 110, unit: ' ms' }) +
      '<div class="nf-source"><span>median ' + NF.fmt.ms(values[Math.floor(values.length / 2)]) + ' · min ' + NF.fmt.ms(values[0]) + ' · max ' + NF.fmt.ms(values[values.length - 1]) + '</span><span>4 samples</span></div>';
  }

  async function widgetMonitoring() {
    const el = document.querySelector('[data-body="monitoring"]');
    if (!el) return;
    if (!NF.mon) { el.innerHTML = '<div class="nf-empty">Monitoring module not loaded.</div>'; return; }
    const list = NF.mon.all();
    if (!list.length) { el.innerHTML = '<div class="nf-empty">No monitors. <a href="#monitor" style="color:var(--green)">Create one</a> to track uptime and certificates.</div>'; return; }
    const rows = list.slice(0, 6).map((m) => {
      const last = NF.mon.last(m) || {};
      return { monitor: m.label, status: last.ok ? 'up' : last.ok === false ? 'down' : 'pending', uptime: NF.mon.uptime(m) === null ? '—' : NF.mon.uptime(m) + '%', last: NF.fmt.ago(m.lastRun) };
    });
    el.innerHTML = ui.table(rows) + '<div class="nf-source"><span>' + list.length + ' local monitor(s)</span><span><a href="#monitor" style="color:var(--green)">open monitoring</a></span></div>';
  }

  function widgetRecent() {
    const el = document.querySelector('[data-body="recent"]');
    if (!el) return;
    const list = NF.history().slice(0, 6);
    el.innerHTML = list.length ? ui.table(list.map((h) => ({ tool: h.name, result: h.summary, when: NF.fmt.ago(h.ts) }))) + '<div class="nf-source"><span>Local tool history</span><span><a href="#history" style="color:var(--green)">full history</a></span></div>'
      : '<div class="nf-empty">No checks recorded yet. Run any tool and it appears here.</div>';
  }

  function mount(root) {
    const grid = root.querySelector('#cmd-grid');
    const on = enabled();
    const render = () => {
      const active = enabled();
      grid.innerHTML = WIDGETS.filter((w) => active.includes(w.id)).map((w) => loadingCard(w.id, w.label)).join('') || '<div class="nf-empty">All widgets are hidden. Enable at least one above.</div>';
      cache = {};
      (async () => { await widgetConnection(); await widgetRouting(); })();
      widgetDns();
      widgetTls();
      widgetHttp();
      widgetLatency();
      widgetMonitoring();
      widgetRecent();
    };
    root.querySelectorAll('[data-cmd-widget]').forEach((cb) => cb.addEventListener('change', () => {
      const ids = Array.from(root.querySelectorAll('[data-cmd-widget]')).filter((x) => x.checked).map((x) => x.dataset.cmdWidget);
      setEnabled(ids);
      render();
    }));
    root.querySelector('#cmd-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = root.querySelector('#cmd-target').value.trim();
      if (t) localStorage.setItem(TARGET_KEY, t);
      render();
    });
    render();
  }

  NF.page({
    slug: 'command', title: 'Network Command Center', crumb: 'Command Center',
    eyebrow: 'NETFORGE / OPERATIONS',
    desc: 'One dashboard for connection details, routing ownership, DNS health, TLS status, availability, latency and recorded monitors.',
    note: 'Each widget runs a real check when the dashboard loads or refreshes. Widget visibility is stored in this browser; no account required.',
    render: pageHTML,
    mount,
  });
})();
