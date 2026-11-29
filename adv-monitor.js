/* NETFORGE — Network Monitoring. Browser-local monitors run while this page is open;
   optional server-side scheduling is documented and implemented in /api/monitor. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.monitor;
  const KEY = 'nf-monitors-v2';

  /* -------------------------------------------------------------- storage */

  function load() {
    try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; }
    catch (_) { return []; }
  }
  function save(list) { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 40))); }

  const mon = NF.mon = {
    all: load,
    get(id) { return load().find((m) => m.id === id); },
    add(cfg) {
      const list = load();
      const existing = list.find((m) => m.type === cfg.type && m.url === cfg.url && (m.recordType || '') === (cfg.recordType || ''));
      if (existing) return existing;
      const m = {
        id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
        label: cfg.label || cfg.url,
        type: cfg.type || 'http',
        url: cfg.url,
        recordType: cfg.recordType || null,
        intervalMinutes: Math.max(5, Number(cfg.intervalMinutes) || 15),
        createdAt: new Date().toISOString(),
        nextRun: new Date().toISOString(),
        samples: [],
      };
      list.push(m);
      save(list);
      return m;
    },
    remove(id) { save(load().filter((m) => m.id !== id)); },
    update(id, patch) {
      const list = load();
      const i = list.findIndex((m) => m.id === id);
      if (i >= 0) { list[i] = Object.assign(list[i], patch); save(list); }
      return list[i];
    },
    uptime(m) {
      const s = (m.samples || []);
      if (!s.length) return null;
      return Math.round((s.filter((x) => x.ok).length / s.length) * 1000) / 10;
    },
    last(m) { return (m.samples || [])[(m.samples || []).length - 1] || null; },
  };

  /* --------------------------------------------------------------- checks */

  async function checkHttp(url) {
    const d = await NF.api('site' + NF.qs({ url, action: 'monitor' }));
    return {
      ts: d.checkedAt, ok: Boolean(d.ok), status: 'HTTP ' + d.status,
      ms: d.totalMs, ttfbMs: d.ttfbMs, httpStatus: d.status, bytes: d.bytes,
      contentHash: d.contentHash, title: d.title,
      value: d.status + ' · ' + NF.fmt.bytes(d.bytes) + ' · ' + NF.fmt.ms(d.totalMs),
    };
  }
  async function checkDns(domain, type) {
    const d = await NF.api('dns' + NF.qs({ name: domain, type: type || 'A' }));
    return {
      ts: d.checkedAt, ok: d.status === 0 && d.answerCount > 0, status: d.statusText,
      ms: d.ms, value: (d.records || d.answer).map((a) => a.data).join(', ').slice(0, 300) || 'no answer',
      answerCount: d.answerCount, ttl: d.minTtl,
    };
  }
  async function checkTls(host) {
    const d = await NF.api('tls' + NF.qs({ host }));
    const leaf = d.tls.leaf || {};
    return {
      ts: d.checkedAt, ok: Boolean(d.tls.trusted) && !leaf.expired, status: d.tls.trusted ? 'trusted' : 'untrusted',
      ms: d.tls.handshakeMs, value: (leaf.daysRemaining !== null ? leaf.daysRemaining + ' days left · ' : '') + (leaf.issuerText || 'issuer unknown'),
      daysRemaining: leaf.daysRemaining, issuer: leaf.issuerText, validTo: leaf.validTo,
    };
  }

  mon.check = async function (m) {
    try {
      if (m.type === 'dns') return await checkDns(m.url, m.recordType);
      if (m.type === 'tls') return await checkTls(m.url);
      return await checkHttp(m.url);
    } catch (e) {
      return { ts: new Date().toISOString(), ok: false, status: 'error', ms: null, error: e.message, value: null };
    }
  };

  mon.run = async function (id) {
    const m = mon.get(id);
    if (!m) return null;
    const sample = await mon.check(m);
    m.samples = (m.samples || []).concat(sample).slice(-300);
    m.lastRun = sample.ts;
    m.nextRun = new Date(Date.now() + m.intervalMinutes * 60000).toISOString();
    mon.update(id, { samples: m.samples, lastRun: m.lastRun, nextRun: m.nextRun });
    return sample;
  };

  mon.runAll = async function (onlyDue) {
    const list = load();
    const results = [];
    for (const m of list) {
      if (onlyDue && m.nextRun && new Date(m.nextRun).getTime() > Date.now()) continue;
      results.push(await mon.run(m.id));
      refresh();
    }
    return results;
  };

  let timer = null;
  mon.start = function () {
    if (timer) return;
    timer = setInterval(async () => {
      if (document.hidden) return;
      const due = load().filter((m) => !m.nextRun || new Date(m.nextRun).getTime() <= Date.now());
      if (!due.length) return;
      for (const m of due) await mon.run(m.id);
      refresh();
    }, 30000);
  };
  mon.stop = function () { if (timer) clearInterval(timer); timer = null; };

  /* ------------------------------------------------------------ rendering */

  function statusOf(m) {
    const last = mon.last(m);
    if (!last) return { text: 'pending', tone: 'muted' };
    return last.ok ? { text: 'up', tone: 'ok' } : { text: 'down', tone: 'err' };
  }

  function sparkline(m) {
    const s = (m.samples || []).slice(-40).filter((x) => typeof x.ms === 'number');
    if (s.length < 2) return '<div class="nf-empty" style="padding:12px">Not enough samples yet — run the monitor at least twice for a latency chart.</div>';
    return ui.chart(s.map((x) => ({ y: x.ms, label: NF.fmt.date(x.ts) })), { height: 110, unit: ' ms', label: m.label + ' latency' });
  }

  function upBars(m) {
    const s = (m.samples || []).slice(-30);
    if (!s.length) return '';
    return '<div style="display:flex;gap:2px;margin:6px 0">' + s.map((x) => '<i title="' + NF.esc(x.ts + ' · ' + x.status) + '" style="flex:1;height:14px;background:' + (x.ok ? '#3f7a5c' : '#8c4a43') + '"></i>').join('') + '</div>';
  }

  function monitorCard(m) {
    const st = statusOf(m);
    const last = mon.last(m);
    const up = mon.uptime(m);
    return '<div class="nf-card" style="margin-bottom:9px">' +
      '<h4><span>' + NF.esc(m.label) + ' ' + ui.pill(st.text, st.tone) + '</span><span style="font-weight:400;color:var(--muted)">' + NF.esc(m.type.toUpperCase()) + '</span></h4>' +
      '<div class="nf-mono" style="font-size:9px;color:var(--muted);word-break:break-all">' + NF.esc(m.url) + (m.recordType ? ' · ' + NF.esc(m.recordType) : '') + '</div>' +
      '<div class="nf-strip" style="margin:8px 0 4px">' +
      ui.pill(up === null ? 'no uptime yet' : up + '% uptime', up === null ? 'muted' : up >= 99 ? 'ok' : up >= 95 ? 'warn' : 'err') +
      ui.pill((m.samples || []).length + ' samples', 'muted') +
      ui.pill('every ' + m.intervalMinutes + 'm', 'info') +
      (last && last.ms ? ui.pill(NF.fmt.ms(last.ms), 'muted') : '') +
      (last && last.daysRemaining !== undefined && last.daysRemaining !== null ? ui.pill(last.daysRemaining + ' days cert', last.daysRemaining < 30 ? 'warn' : 'ok') : '') + '</div>' +
      upBars(m) + sparkline(m) +
      '<div style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap"><button class="nf-mini" data-mon-run="' + m.id + '">RUN NOW</button>' +
      '<button class="nf-mini danger" data-mon-remove="' + m.id + '">REMOVE</button>' +
      '<span class="nf-hint" style="margin-left:auto">' + (m.lastRun ? 'last ' + NF.fmt.ago(m.lastRun) : 'never checked') + '</span></div></div>';
  }

  function summary() {
    const list = load();
    const ups = list.filter((m) => (mon.last(m) || {}).ok).length;
    const withSamples = list.filter((m) => (m.samples || []).length);
    const avg = withSamples.length ? Math.round(withSamples.reduce((s, m) => s + (mon.uptime(m) || 0), 0) / withSamples.length * 10) / 10 : null;
    return { total: list.length, up: ups, down: list.filter((m) => (mon.last(m) || {}).ok === false).length, avgUptime: avg, samples: list.reduce((s, m) => s + (m.samples || []).length, 0) };
  }

  function renderList() {
    const el = document.getElementById('nf-mon-list');
    if (!el) return;
    const list = load();
    el.innerHTML = list.length ? list.map(monitorCard).join('') : '<div class="nf-empty">No monitors yet. Add a target above — checks run from this browser while the page is open and are stored locally.</div>';
    const s = summary();
    const stats = document.getElementById('nf-mon-stats');
    if (stats) {
      stats.innerHTML = ui.stats([
        { label: 'Monitors', value: s.total },
        { label: 'Up now', value: s.up },
        { label: 'Down', value: s.down },
        { label: 'Average uptime', value: s.avgUptime === null ? '—' : s.avgUptime + '%' },
      ]);
    }
    const sub = document.getElementById('nf-mon-sub');
    if (sub) sub.textContent = s.total + ' targets · ' + s.samples + ' recorded samples';
  }

  function refresh() { renderList(); }

  function pageHTML() {
    const s = summary();
    return '<div id="nf-mon-stats">' + ui.stats([
      { label: 'Monitors', value: s.total }, { label: 'Up now', value: s.up }, { label: 'Down', value: s.down },
      { label: 'Average uptime', value: s.avgUptime === null ? '—' : s.avgUptime + '%' },
    ]) + '</div>' +
      '<div class="nf-grid-2" style="margin-top:12px">' +
      '<section class="panel"><div class="panel-head"><span>ADD MONITOR</span><span>LOCAL · THIS BROWSER</span></div><div class="nf-panel-body">' +
      '<form id="nf-mon-form">' +
      '<div class="nf-field"><label for="m-label">Label</label><input class="form-control" id="m-label" name="label" placeholder="Production API"></div>' +
      '<div class="nf-field"><label for="m-type">Check type</label><select class="form-control" id="m-type" name="type"><option value="http">HTTPS availability + latency</option><option value="dns">DNS answer present</option><option value="tls">TLS certificate validity</option></select></div>' +
      '<div class="nf-field"><label for="m-url">Target</label><input class="form-control" id="m-url" name="url" placeholder="https://example.com" required></div>' +
      '<div class="nf-field"><label for="m-rec">DNS record type (DNS checks only)</label><select class="form-control" id="m-rec" name="recordType"><option>A</option><option>AAAA</option><option>MX</option><option>TXT</option><option>NS</option></select></div>' +
      '<div class="nf-field"><label for="m-int">Interval (minutes)</label><input class="form-control" id="m-int" name="interval" type="number" min="5" max="1440" value="15"></div>' +
      '<div class="button-row"><button class="btn" type="submit">Add monitor</button><button class="btn secondary" type="button" data-mon-runall>Run all due now</button></div>' +
      '<div class="nf-hint" style="margin-top:9px">Checks are made from this browser through the NETFORGE API and recorded in local storage. They stop when the page is closed — see the scheduler panel.</div>' +
      '</form></div></section>' +
      '<section class="panel"><div class="panel-head"><span>SERVER-SIDE SCHEDULER</span><span>OPTIONAL</span></div><div class="nf-panel-body" id="nf-server-panel">' +
      '<div class="loading"><span class="spinner"></span> Reading scheduler status…</div></div></section></div>' +
      '<div class="section-head" style="margin-top:18px"><h2>Targets</h2><span class="nf-hint" id="nf-mon-sub">' + s.total + ' targets · ' + s.samples + ' recorded samples</span></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:9px">' +
      '<button class="nf-mini" data-mon-export="json">EXPORT JSON</button><button class="nf-mini" data-mon-export="csv">EXPORT CSV</button>' +
      '<button class="nf-mini" data-mon-export="pdf">HEALTH REPORT PDF</button><button class="nf-mini danger" data-mon-clear>REMOVE ALL</button></div>' +
      '<div id="nf-mon-list"></div>';
  }

  async function serverPanel() {
    const el = document.getElementById('nf-server-panel');
    if (!el) return;
    let status;
    try { status = await NF.api('monitor'); }
    catch (e) {
      el.innerHTML = '<div class="nf-error"><strong>Scheduler status unavailable</strong>' + NF.esc(e.message) + '</div>';
      return;
    }
    const token = localStorage.getItem('nf-monitor-token') || '';
    let html = '<div class="nf-strip">' + (status.storageConfigured ? ui.badge('Storage configured', 'ok') : ui.badge('Not configured', 'warn')) +
      ui.pill(status.storage || 'no storage', 'muted') +
      (status.writeTokenConfigured ? ui.pill('write token set', 'ok') : ui.pill('MONITOR_TOKEN missing', 'warn')) +
      (status.cronSecretConfigured ? ui.pill('cron secret set', 'ok') : ui.pill('CRON_SECRET missing', 'warn')) + '</div>';
    if (!status.storageConfigured) {
      html += '<div class="nf-note"><b>Server-side monitoring is not enabled.</b> Browser monitors above are real but only run while this tab is open. For checks that continue without you, add a free Redis-compatible store:</div>' +
        '<ol style="font-size:10px;line-height:1.8;color:var(--muted);padding-left:16px;margin:8px 0">' +
        (status.setup ? status.setup.steps : []).map((s) => '<li>' + NF.esc(s) + '</li>').join('') + '</ol>' +
        '<div class="nf-hint">Vercel Cron on the Hobby plan is limited to daily jobs; for 5–15 minute intervals use an external free scheduler. The endpoint to call is <span class="nf-mono">GET /api/monitor?cron=1</span> with the cron secret.</div>';
    } else {
      html += ui.sub('Server monitors') + (status.monitors && status.monitors.length ? ui.table(status.monitors.map((m) => ({
        label: m.label, type: m.type, uptime: m.uptime === null ? '—' : m.uptime + '%', last: NF.fmt.ago(m.lastChecked), samples: m.samples, next: m.nextRunAt ? NF.fmt.date(m.nextRunAt) : '—',
      }))) : '<div class="nf-empty">No server monitors registered.</div>');
      html += '<div class="nf-field" style="margin-top:10px"><label for="nf-token">Monitor write token</label><input class="form-control" id="nf-token" type="password" value="' + NF.esc(token) + '" placeholder="MONITOR_TOKEN value"><div class="nf-hint">Stored in this browser only. Sent as the X-Monitor-Token header.</div></div>' +
        '<div class="button-row"><button class="nf-mini" data-mon-push>Push local monitors to server</button><button class="nf-mini" data-mon-trigger>Tick scheduler now</button></div>';
    }
    el.innerHTML = html;
  }

  function page() {
    NF.page({
      slug: 'monitor', title: 'Network Monitoring', crumb: 'Network Monitoring',
      eyebrow: 'NETFORGE / MONITORING',
      desc: 'Availability, latency and certificate checks with real recorded samples. Browser monitors persist locally; server scheduling is optional.',
      render: pageHTML,
      actions: '<span class="nf-badge">' + (load().length) + ' targets</span>',
      mount() {
        renderList();
        serverPanel();
        mon.start();
      },
    });
  }

  /* ---------------------------------------------------------- tool helpers */

  async function ensureMonitor(cfg, checkNow) {
    const m = mon.add(cfg);
    if (checkNow) await mon.run(m.id);
    return mon.get(m.id);
  }

  function monitorSummary(m) {
    const up = mon.uptime(m);
    const last = mon.last(m) || {};
    return ui.stats([
      { label: 'Status', value: last.ok ? 'UP' : last.ok === false ? 'DOWN' : 'PENDING' },
      { label: 'Uptime', value: up === null ? '—' : up + '%' },
      { label: 'Samples', value: (m.samples || []).length },
      { label: 'Last latency', value: last.ms ? NF.fmt.ms(last.ms) : '—' },
    ]) + (last.error ? '<div class="nf-error" style="margin-top:8px"><strong>Check failed</strong>' + NF.esc(last.error) + '</div>' : '') +
      upBars(m) + (last.value ? ui.kv({ lastResult: last.value, lastStatus: last.status, checkedAt: NF.fmt.date(last.ts), interval: m.intervalMinutes + ' minutes' }) : '');
  }

  /* ---------------------------------------------------------------- tools */

  NF.tool({
    slug: 'uptime-monitor', name: 'Uptime Monitor', cat: CAT,
    desc: 'Creates a local availability monitor, checks it immediately and tracks uptime from real samples.',
    source: 'Browser-local scheduler → NETFORGE HTTP check (page must stay open)',
    note: 'No simulated uptime. Percentages are computed only from checks this browser recorded. Closing the tab stops local monitoring; use the Monitoring page for the optional server scheduler.',
    fields: [
      { id: 'url', label: 'URL to monitor', value: 'https://example.com', required: true },
      { id: 'interval', label: 'Interval (minutes)', type: 'number', value: 15, min: 5, max: 1440 },
    ],
    submit: 'Start monitoring',
    async run(v) {
      const m = await ensureMonitor({ type: 'http', url: v.url, label: v.url, intervalMinutes: v.interval }, true);
      return { monitor: { id: m.id, label: m.label, url: m.url, type: m.type, intervalMinutes: m.intervalMinutes, createdAt: m.createdAt }, samples: m.samples };
    },
    render(d) {
      const m = Object.assign({}, d.monitor, { samples: d.samples });
      return monitorSummary(m) + ui.sub('Recent checks') + ui.table(d.samples.slice(-12).reverse().map((s) => ({
        time: NF.fmt.date(s.ts), ok: s.ok, status: s.status, latency: s.ms, value: s.value, error: s.error,
      })), { limit: 12 }) +
        '<div class="nf-hint" style="margin-top:9px">Monitor saved locally. Open <a href="#monitor" style="color:var(--green)">Network Monitoring</a> to manage targets, charts and exports.</div>';
    },
  });

  NF.tool({
    slug: 'latency-history', name: 'Latency History', cat: CAT,
    desc: 'Records repeated latency measurements and plots the distribution over time.',
    source: 'Repeated live HTTP requests via the NETFORGE API',
    fields: [
      { id: 'url', label: 'URL or host', value: 'https://1.1.1.1', required: true },
      { id: 'runs', label: 'Measurements', type: 'select', options: ['3', '5', '8', '10'], value: '5' },
    ],
    submit: 'Measure latency',
    async run(v) {
      const n = Number(v.runs) || 5;
      const samples = [];
      for (let i = 0; i < n; i++) {
        try {
          const d = await NF.api('site' + NF.qs({ url: v.url, action: 'monitor' }));
          samples.push({ ts: d.checkedAt, ms: d.totalMs, ttfb: d.ttfbMs, status: d.status, ok: d.ok });
        } catch (e) {
          samples.push({ ts: new Date().toISOString(), ms: null, ok: false, error: e.message });
        }
      }
      const ok = samples.filter((s) => typeof s.ms === 'number');
      const lat = ok.map((s) => s.ms).sort((a, b) => a - b);
      const m = await ensureMonitor({ type: 'http', url: v.url, label: v.url, intervalMinutes: 15 }, false);
      const stored = mon.get(m.id);
      stored.samples = (stored.samples || []).concat(samples.map((s) => ({
        ts: s.ts, ok: Boolean(s.ok), status: s.status ? 'HTTP ' + s.status : 'error', ms: s.ms, error: s.error, value: s.ms ? NF.fmt.ms(s.ms) : null,
      }))).slice(-300);
      mon.update(m.id, { samples: stored.samples, lastRun: samples[samples.length - 1].ts });
      return {
        url: v.url, samples, storedIn: m.id,
        summary: lat.length ? { min: lat[0], median: lat[Math.floor(lat.length / 2)], max: lat[lat.length - 1], mean: Math.round(lat.reduce((a, b) => a + b, 0) / lat.length), failures: samples.length - lat.length } : null,
      };
    },
    render(d) {
      const s = d.summary;
      return (s ? ui.stats([
        { label: 'Median', value: NF.fmt.ms(s.median) }, { label: 'Minimum', value: NF.fmt.ms(s.min) },
        { label: 'Maximum', value: NF.fmt.ms(s.max) }, { label: 'Failed', value: s.failures + '/' + d.samples.length },
      ]) : '') +
        ui.chart(d.samples.map((x, i) => ({ y: x.ms, label: 'sample ' + (i + 1) })), { height: 150, unit: ' ms', empty: 'All attempts failed.' }) +
        ui.table(d.samples.map((x, i) => ({ sample: i + 1, time: NF.fmt.date(x.ts), latency: x.ms, ttfb: x.ttfb, ok: x.ok, error: x.error }))) +
        ui.note('These are full request durations from the NETFORGE server, not ICMP ping. Latency includes TCP/TLS setup on each new connection, so it is typically higher than a raw ping RTT.');
    },
  });

  NF.tool({
    slug: 'packet-loss-monitor', name: 'Packet Loss Monitor', cat: CAT,
    desc: 'Measures request failure rate over repeated HTTPS attempts (HTTP loss, not ICMP).',
    source: 'Repeated live HTTP requests · failure counting',
    note: 'Browsers and serverless functions cannot send ICMP echo requests. This measures failed HTTP attempts, which reflects reachability but is not the same as ICMP packet loss.',
    fields: [{ id: 'url', label: 'URL or host', value: 'https://example.com' }, { id: 'attempts', label: 'Attempts', type: 'select', options: ['4', '6', '10'], value: '6' }],
    submit: 'Measure loss',
    async run(v) {
      const n = Number(v.attempts) || 6;
      const results = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        try {
          const d = await NF.api('site' + NF.qs({ url: v.url, action: 'monitor' }));
          results.push({ attempt: i + 1, ok: true, status: d.status, ms: d.totalMs });
        } catch (e) {
          results.push({ attempt: i + 1, ok: false, error: e.message, ms: Math.round(performance.now() - t0) });
        }
      }
      const ok = results.filter((r) => r.ok);
      return { url: v.url, attempts: n, received: ok.length, lost: n - ok.length, lossPercent: Math.round(((n - ok.length) / n) * 1000) / 10, results };
    },
    render(d) {
      const tone = d.lossPercent === 0 ? 'ok' : d.lossPercent < 20 ? 'warn' : 'err';
      return '<div class="nf-strip">' + ui.badge(d.lossPercent + '% request loss', tone) + ui.pill(d.received + '/' + d.attempts + ' succeeded', 'muted') + '</div>' +
        ui.stats([{ label: 'Sent', value: d.attempts }, { label: 'Received', value: d.received }, { label: 'Lost', value: d.lost }, { label: 'Loss', value: d.lossPercent + '%' }]) +
        ui.table(d.results) +
        ui.note('A single sample is not a trend. Repeated failures usually mean DNS problems, TLS handshake timeouts or an origin refusing connections — check the other analyzers to separate those causes.');
    },
  });

  NF.tool({
    slug: 'dns-monitoring', name: 'DNS Monitoring', cat: CAT,
    desc: 'Tracks whether a DNS record keeps resolving and what it returns.',
    source: 'Google Public DNS over HTTPS · recorded locally',
    fields: [
      { id: 'domain', label: 'Domain', value: 'example.com', required: true },
      { id: 'type', label: 'Record type', type: 'select', options: ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME'], value: 'A' },
      { id: 'interval', label: 'Interval (minutes)', type: 'number', value: 15, min: 5, max: 1440 },
    ],
    submit: 'Start DNS monitor',
    async run(v) {
      const sample = await checkDns(v.domain, v.type);
      const m = await ensureMonitor({ type: 'dns', url: v.domain, recordType: v.type, label: v.domain + ' ' + v.type, intervalMinutes: v.interval }, false);
      const stored = mon.get(m.id);
      stored.samples = (stored.samples || []).concat(sample).slice(-300);
      mon.update(m.id, { samples: stored.samples, lastRun: sample.ts });
      return { monitor: mon.get(m.id), sample };
    },
    render(d) {
      const m = Object.assign({}, d.monitor, { samples: d.monitor.samples });
      return ui.kv({ target: m.url, recordType: m.recordType, status: d.sample.status, answer: d.sample.value, answerCount: d.sample.answerCount, ttl: d.sample.ttl, interval: m.intervalMinutes + ' minutes' }) +
        '<div class="nf-strip">' + ui.badge(d.sample.ok ? 'Resolving' : 'Resolution problem', d.sample.ok ? 'ok' : 'err') + ui.pill(mon.uptime(m) + '% uptime', 'muted') + '</div>' +
        upBars(m) + ui.table((m.samples || []).slice(-10).reverse().map((s) => ({ time: NF.fmt.date(s.ts), status: s.status, answers: s.answerCount, ttl: s.ttl, value: s.value }))) +
        ui.note('Monitors resolution, not DNS propagation. If a record changes, the sample history shows when the new answer first appeared at this resolver.');
    },
  });

  NF.tool({
    slug: 'certificate-monitor', name: 'Certificate Monitor', cat: CAT,
    desc: 'Records certificate expiry and trust over time and warns before renewal is due.',
    source: 'Live TLS handshake · recorded locally',
    fields: [{ id: 'host', label: 'Hostname', value: 'github.com', required: true }, { id: 'interval', label: 'Interval (minutes)', type: 'number', value: 720, min: 5, max: 1440 }],
    submit: 'Start certificate monitor',
    async run(v) {
      const sample = await checkTls(v.host);
      const m = await ensureMonitor({ type: 'tls', url: v.host, label: v.host + ' certificate', intervalMinutes: v.interval }, false);
      const stored = mon.get(m.id);
      stored.samples = (stored.samples || []).concat(sample).slice(-300);
      mon.update(m.id, { samples: stored.samples, lastRun: sample.ts });
      return { monitor: mon.get(m.id), sample };
    },
    render(d) {
      const s = d.sample;
      const tone = s.ok ? (s.daysRemaining < 30 ? 'warn' : 'ok') : 'err';
      return '<div class="nf-strip">' + ui.badge(s.ok ? 'Certificate valid' : 'Certificate problem', tone) +
        (s.daysRemaining !== undefined ? ui.badge(s.daysRemaining + ' days remaining', tone) : '') + ui.pill(d.monitor.url, 'muted') + '</div>' +
        ui.kv({ issuer: s.issuer, validTo: NF.fmt.date(s.validTo), daysRemaining: s.daysRemaining, status: s.status, lastChecked: NF.fmt.date(s.ts) }) +
        (d.monitor.samples.length > 1 ? ui.chart(d.monitor.samples.map((x) => ({ y: x.daysRemaining, label: NF.fmt.date(x.ts) })), { height: 120, label: 'days remaining', unit: ' days', area: false }) : '') +
        ui.note('Renewal windows are set by the CA, not by this tool. Start renewal at least 30 days before expiry for public certificates; short-lived 90-day certificates need automation.');
    },
  });

  NF.tool({
    slug: 'website-change-monitor', name: 'Website Change Monitor', cat: CAT,
    desc: 'Hashes the served HTML and compares it with the previous measurement to detect changes.',
    source: 'HTTP body SHA-256 from the NETFORGE server',
    note: 'Detects any byte change in the served HTML, including timestamps and nonce tokens. Pages with per-request markup will always report a change — use it for stable content or compare a specific API endpoint.',
    fields: [{ id: 'url', label: 'URL', value: 'https://example.com', required: true }],
    submit: 'Check for changes',
    async run(v) {
      const d = await NF.api('site' + NF.qs({ url: v.url, action: 'monitor' }));
      const key = 'nf-change-' + NF.safeName(d.finalUrl);
      const previous = JSON.parse(localStorage.getItem(key) || 'null');
      const changed = previous ? previous.hash !== d.contentHash : null;
      return { url: d.finalUrl, status: d.status, bytes: d.bytes, hash: d.contentHash, title: d.title, checkedAt: d.checkedAt, changed, previous, key, ttfb: d.ttfbMs };
    },
    render(d) {
      return '<div class="nf-strip">' + ui.badge(d.changed === null ? 'Baseline recorded' : d.changed ? 'Content changed' : 'No change', d.changed === null ? 'info' : d.changed ? 'warn' : 'ok') +
        ui.pill('HTTP ' + d.status, 'muted') + ui.pill(NF.fmt.bytes(d.bytes), 'muted') + '</div>' +
        ui.kv({ url: d.url, title: d.title, status: d.status, bytes: d.bytes, contentHash: d.hash, ttfb: d.ttfb + ' ms', checkedAt: NF.fmt.date(d.checkedAt), baselineAt: d.previous ? NF.fmt.date(d.previous.at) : 'just created' }) +
        (d.previous ? ui.kv({ previousHash: d.previous.hash, hashesMatch: d.previous.hash === d.hash }) : '') +
        '<div class="button-row"><button class="nf-mini" data-nf-mon-baseline="' + encodeURIComponent(d.key) + '">RESET BASELINE</button></div>' +
        ui.note('The baseline is stored in this browser. Running the check again compares against the stored hash; reset the baseline after an intended change.');
    },
  });

  NF.tool({
    slug: 'network-health-report', name: 'Network Health Report', cat: CAT,
    desc: 'Runs every saved monitor now and produces an aggregated health report with exports.',
    source: 'All local monitors · live checks at report time',
    fields: [{ id: 'note', label: 'Report label (optional)', value: 'Network health snapshot' }],
    submit: 'Generate report',
    async run(v) {
      const list = mon.all();
      if (!list.length) throw new Error('No monitors yet. Add targets from the Monitoring page or the uptime, DNS or certificate monitors first.');
      const rows = [];
      for (const m of list) {
        const sample = await mon.run(m.id);
        const updated = mon.get(m.id);
        rows.push({
          label: m.label, type: m.type, target: m.url,
          status: sample && sample.ok ? 'up' : 'down',
          uptime: mon.uptime(updated), samples: (updated.samples || []).length,
          latency: sample && sample.ms, lastChecked: sample && sample.ts, detail: sample && sample.value, error: sample && sample.error,
        });
      }
      const xs = rows.filter((r) => r.uptime !== null);
      return {
        label: v.note || 'Network health snapshot', generatedAt: new Date().toISOString(),
        totals: {
          monitors: rows.length, up: rows.filter((r) => r.status === 'up').length,
          down: rows.filter((r) => r.status === 'down').length,
          averageUptime: xs.length ? Math.round(xs.reduce((s, r) => s + r.uptime, 0) / xs.length * 10) / 10 : null,
        },
        rows,
      };
    },
    render(d) {
      const t = d.totals;
      return '<div class="nf-strip">' + ui.badge(d.label, 'info') + ui.pill(NF.fmt.date(d.generatedAt), 'muted') +
        ui.badge(t.down ? t.down + ' down' : 'All targets up', t.down ? 'err' : 'ok') + '</div>' +
        ui.stats([{ label: 'Monitors', value: t.monitors }, { label: 'Up', value: t.up }, { label: 'Down', value: t.down }, { label: 'Average uptime', value: t.averageUptime === null ? '—' : t.averageUptime + '%' }]) +
        ui.table(d.rows.map((r) => ({ monitor: r.label, type: r.type, target: r.target, status: r.status, uptime: r.uptime === null ? '—' : r.uptime + '%', samples: r.samples, latency: r.latency, lastChecked: NF.fmt.date(r.lastChecked), detail: r.detail, error: r.error }))) +
        ui.note('Uptime is the share of recorded samples that succeeded. A monitor with few samples cannot produce a meaningful percentage — history builds only while checks run.');
    },
  });

  NF.tool({
    slug: 'scheduled-checks', name: 'Scheduled Checks', cat: CAT,
    desc: 'Explains and configures the optional server-side scheduler for checks that run without the page open.',
    source: 'NETFORGE /api/monitor (Upstash/Vercel KV REST + cron secret)',
    note: 'There is no fake background worker here. The server scheduler only runs when a Redis-compatible store and cron secret are configured on the deployment; until then, only browser-local monitors run.',
    fields: [{ id: 'info', label: 'Status', type: 'html', html: '<div class="nf-note">Browser monitors run while this page is open. Server-side scheduling requires environment configuration — check the live status below.</div>' }],
    submit: 'Read scheduler status',
    async run() { return await NF.api('monitor'); },
    render(d) {
      return '<div class="nf-strip">' + (d.storageConfigured ? ui.badge('Storage configured', 'ok') : ui.badge('Storage not configured', 'warn')) +
        (d.writeTokenConfigured ? ui.pill('MONITOR_TOKEN set', 'ok') : ui.pill('MONITOR_TOKEN missing', 'warn')) +
        (d.cronSecretConfigured ? ui.pill('CRON_SECRET set', 'ok') : ui.pill('CRON_SECRET missing', 'warn')) + '</div>' +
        (d.storageConfigured
          ? ui.kv({ storage: d.storage, monitors: (d.monitors || []).length }) + ((d.monitors || []).length ? ui.table(d.monitors.map((m) => ({ label: m.label, type: m.type, target: m.url, uptime: m.uptime === null ? '—' : m.uptime + '%', lastChecked: NF.fmt.ago(m.lastChecked), nextRun: NF.fmt.date(m.nextRunAt) }))) : '<div class="nf-empty">No server monitors registered.</div>')
          : '<ol style="font-size:10.5px;line-height:1.9;color:var(--muted);padding-left:16px">' + ((d.setup && d.setup.steps) || []).map((s) => '<li>' + NF.esc(s) + '</li>').join('') + '</ol>' +
            '<div class="nf-note"><b>Why this is empty:</b> server-side history needs a persistent store, and NETFORGE will not pretend a scheduler exists. Create a free Upstash Redis database through the Vercel Marketplace, add the environment variables, then redeploy.</div>') +
        ui.note('Endpoint contract: <span class="nf-mono">GET /api/monitor?cron=1</span> with <span class="nf-mono">Authorization: Bearer $CRON_SECRET</span> runs due checks. <span class="nf-mono">GET /api/monitor</span> is the public status endpoint. Writes require <span class="nf-mono">X-Monitor-Token</span>.');
    },
  });

  /* ------------------------------------------------------------- page + UI */

  page();

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('#nf-mon-form');
    if (!form) return;
    e.preventDefault();
    const fd = new FormData(form);
    const url = String(fd.get('url') || '').trim();
    if (!url) { NF.toast('Enter a target'); return; }
    mon.add({
      label: String(fd.get('label') || '').trim() || url,
      type: String(fd.get('type') || 'http'),
      url,
      recordType: String(fd.get('recordType') || 'A'),
      intervalMinutes: Number(fd.get('interval') || 15),
    });
    form.reset();
    NF.toast('Monitor added');
    refresh();
    const list = load();
    const m = list[list.length - 1];
    if (m) { await mon.run(m.id); refresh(); }
  });

  document.addEventListener('click', async (e) => {
    const run = e.target.closest('[data-mon-run]');
    if (run) {
      run.textContent = 'RUNNING…';
      await mon.run(run.dataset.monRun);
      refresh();
      NF.toast('Check complete');
      return;
    }
    const remove = e.target.closest('[data-mon-remove]');
    if (remove) { mon.remove(remove.dataset.monRemove); refresh(); NF.toast('Monitor removed'); return; }
    if (e.target.closest('[data-mon-runall]')) {
      NF.toast('Running due checks…');
      await mon.runAll(true);
      refresh();
      return;
    }
    if (e.target.closest('[data-mon-clear]')) {
      if (confirm('Remove all local monitors and their samples?')) { save([]); refresh(); NF.toast('All monitors removed'); }
      return;
    }
    const exp = e.target.closest('[data-mon-export]');
    if (exp) {
      const list = load();
      if (!list.length) { NF.toast('No monitors to export'); return; }
      const kind = exp.dataset.monExport;
      if (kind === 'json') NF.download('netforge-monitors.json', JSON.stringify({ exportedAt: new Date().toISOString(), monitors: list }, null, 2), 'application/json');
      else if (kind === 'csv') {
        const rows = ['monitor,type,target,time,ok,status,latency_ms,value'];
        for (const m of list) for (const s of m.samples || []) rows.push([m.label, m.type, m.url, s.ts, s.ok ? 'up' : 'down', s.status || '', s.ms || '', s.value || ''].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','));
        NF.download('netforge-monitors.csv', rows.join('\n'), 'text/csv');
      } else {
        NF.exportPDF('NETFORGE monitoring report', {
          monitors: list.map((m) => ({
            monitor: m.label,
            target: m.url,
            type: m.type,
            interval_minutes: m.intervalMinutes,
            uptime_percent: mon.uptime(m),
            samples: (m.samples || []).length,
            last_status: (m.samples || []).length ? ((m.samples[m.samples.length - 1].ok) ? 'up' : 'down') : '—',
          })),
          samples: list.flatMap((m) => (m.samples || []).slice(-20).map((s) => ({
            monitor: m.label,
            time: s.ts,
            result: s.ok ? 'up' : 'down',
            status: s.status || '',
            latency_ms: s.ms || '',
            value: s.value || '',
          }))),
        }, {
          tool: 'Network monitoring',
          source: 'Local browser monitors (localStorage)',
          subtitle: 'Uptime per monitor and the most recent samples recorded in this browser.',
          footnote: 'Uptime is calculated from the samples stored in this browser only; it is not a server-side history.',
        });
      }
      return;
    }
    if (e.target.closest('[data-mon-push]')) {
      const tokenEl = document.getElementById('nf-token');
      const token = tokenEl ? tokenEl.value.trim() : '';
      if (!token) { NF.toast('Enter the monitor write token'); return; }
      localStorage.setItem('nf-monitor-token', token);
      const list = load();
      let pushed = 0;
      for (const m of list) {
        try {
          await NF.api('monitor', { method: 'POST', headers: { 'X-Monitor-Token': token }, body: { action: 'add', label: m.label, type: m.type, url: m.url, recordType: m.recordType, intervalMinutes: m.intervalMinutes } });
          pushed++;
        } catch (err) { NF.toast('Push failed: ' + err.message); break; }
      }
      if (pushed) NF.toast('Pushed ' + pushed + ' monitor(s) to the server');
      serverPanel();
      return;
    }
    if (e.target.closest('[data-mon-trigger]')) {
      const token = localStorage.getItem('nf-monitor-token') || '';
      try {
        await NF.api('monitor', { method: 'POST', headers: { 'X-Monitor-Token': token }, body: { action: 'run' } });
        NF.toast('Scheduler tick requested');
        serverPanel();
      } catch (err) { NF.toast(err.message); }
      return;
    }
    const saveBtn = e.target.closest('[data-mon-save]');
    if (saveBtn) {
      try {
        const cfg = JSON.parse(saveBtn.dataset.monSave);
        if (cfg.type === 'tls' || cfg.type === 'dns') {
          mon.add({ type: cfg.type, url: cfg.url, label: cfg.label || cfg.url, recordType: cfg.recordType, intervalMinutes: 720 });
        } else {
          mon.add({ type: 'http', url: cfg.url, label: cfg.label || cfg.url, intervalMinutes: 15 });
        }
        NF.toast('Saved to Network Monitoring');
      } catch (err) { NF.toast('Could not save monitor'); }
      return;
    }
    const baseline = e.target.closest('[data-nf-mon-baseline]');
    if (baseline) {
      localStorage.removeItem(decodeURIComponent(baseline.dataset.nfMonBaseline));
      NF.toast('Baseline cleared — run the check again');
    }
  });
})();
