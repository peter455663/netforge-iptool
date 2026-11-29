/* NETFORGE advanced layer — shared runtime, tool registry, renderers, exports, routing.
   Loaded after app2.js/enhancements.js; extends the existing app without replacing it. */
(function () {
  'use strict';

  const NF = window.NF = window.NF || {};
  const OUT = '#nf-out';

  NF.CATS = {
    dns: 'Advanced DNS Tools',
    web: 'Advanced Website Analyzer',
    ip: 'Advanced IP & Routing',
    ssl: 'SSL & Certificate Intelligence',
    dev: 'Advanced Developer Utilities',
    monitor: 'Network Monitoring',
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  NF.esc = esc;
  NF.$ = (s, r) => (r || document).querySelector(s);
  NF.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /* ---------------------------------------------------------------- HTTP */

  NF.qs = function (params) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v === undefined || v === null || v === '') continue;
      p.set(k, String(v));
    }
    const s = p.toString();
    return s ? '?' + s : '';
  };

  NF.api = async function (path, opts) {
    const o = opts || {};
    const init = Object.assign({ headers: { Accept: 'application/json' } }, o);
    if (o.body && typeof o.body !== 'string') {
      init.body = JSON.stringify(o.body);
      init.headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers);
    }
    let res;
    try {
      res = await fetch('/api/' + path, init);
    } catch (e) {
      throw Object.assign(new Error('Cannot reach the NETFORGE API. Check that the deployment includes the /api functions.'), { hint: e.message });
    }
    let data = null;
    let text = '';
    try { text = await res.text(); data = text ? JSON.parse(text) : null; }
    catch (e) { data = null; }
    if (!res.ok || (data && data.ok === false)) {
      const err = new Error((data && data.error) || 'Request failed with HTTP ' + res.status + '.');
      err.status = res.status;
      err.payload = data;
      if (!data && text) err.hint = text.slice(0, 200);
      throw err;
    }
    return data;
  };

  /* ---------------------------------------------------------- formatting */

  NF.fmt = {
    bytes(n) {
      if (n === null || n === undefined || isNaN(n)) return '—';
      const units = ['B', 'KB', 'MB', 'GB'];
      let v = Number(n);
      let i = 0;
      while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
      return (i === 0 ? v : v.toFixed(v < 10 ? 2 : 1)) + ' ' + units[i];
    },
    ms(n) {
      if (n === null || n === undefined || isNaN(n)) return '—';
      return (n < 10 && n % 1 !== 0 ? Number(n).toFixed(2) : Math.round(n)) + ' ms';
    },
    num(n) { return n === null || n === undefined || isNaN(n) ? '—' : Number(n).toLocaleString(); },
    pct(n) { return n === null || n === undefined || isNaN(n) ? '—' : Number(n).toFixed(n % 1 ? 1 : 0) + '%'; },
    date(v) {
      if (!v) return '—';
      const d = new Date(v);
      if (isNaN(d.getTime())) return String(v);
      return d.toLocaleString((window.nfLocale ? window.nfLocale() : undefined), { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    },
    day(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? String(v) : d.toISOString().slice(0, 10); },
    ago(v) {
      const d = new Date(v).getTime();
      if (!v || isNaN(d)) return '—';
      const s = Math.max(0, Math.round((Date.now() - d) / 1000));
      if (s < 60) return s + 's ago';
      if (s < 3600) return Math.round(s / 60) + 'm ago';
      if (s < 86400) return Math.round(s / 3600) + 'h ago';
      return Math.round(s / 86400) + 'd ago';
    },
    label(k) {
      return String(k).replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\b(ip|dns|tls|ttfb|ttl|asn|caa|srv|soa|csp|cors|hsts|og|url|api|http|https|html|cdn|ocsp)\b/gi, (m) => m.toUpperCase());
    },
  };

  /* ------------------------------------------------------------ UI atoms */

  const ui = NF.ui = {};

  ui.badge = function (text, tone) {
    return '<span class="nf-badge ' + (tone || '') + '">' + esc(text) + '</span>';
  };
  ui.pill = function (text, tone) {
    return '<span class="nf-pill ' + (tone || '') + '">' + esc(text) + '</span>';
  };
  ui.sub = function (title, extra) {
    return '<div class="nf-sub"><span>' + esc(title) + '</span>' + (extra ? '<em>' + esc(extra) + '</em>' : '') + '</div>';
  };
  ui.kv = function (obj, opts) {
    const o = opts || {};
    const rows = Object.entries(obj || {}).filter(([, v]) => v === null || v === undefined || typeof v !== 'object');
    if (!rows.length) return '';
          return '<div class="nf-kv nf-res-grid">' + rows.map(([k, v]) => {
      let show = v === null || v === undefined || v === '' ? '—' : v;
      if (typeof v === 'boolean') show = v ? 'yes' : 'no';
      if (o.format && o.format[k]) show = o.format[k](v);
      if (typeof v === 'string' && v.length > 120 && !(o.format && o.format[k])) show = v.slice(0, 120) + '…';
      return '<div><span>' + esc(NF.fmt.label(k)) + '</span><strong' + (typeof v === 'string' && /^[\w.:/%-]{14,}$/.test(v) ? ' class="mono"' : '') + '>' + esc(show) + '</strong></div>';
    }).join('') + '</div>';
  };
  ui.table = function (rows, opts) {
    const o = opts || {};
    if (!Array.isArray(rows) || !rows.length) return '<div class="nf-empty">' + esc(o.empty || 'No records.') + '</div>';
    if (typeof rows[0] !== 'object' || rows[0] === null) {
      return '<div class="nf-tbl-wrap nf-res-table-wrap"><table class="nf-tbl nf-res-table"><tbody>' + rows.slice(0, 300).map((r) => '<tr><td>' + cell(r) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    const cols = o.columns || (() => {
      const keys = [];
      rows.slice(0, 40).forEach((r) => Object.keys(r || {}).forEach((k) => { if (!keys.includes(k) && keys.length < 9) keys.push(k); }));
      return keys;
    })();
    const limit = o.limit || 120;
    return '<div class="nf-tbl-wrap nf-res-table-wrap"><table class="nf-tbl nf-res-table"><thead><tr>' + cols.map((c) => '<th>' + esc(o.headers && o.headers[c] ? o.headers[c] : NF.fmt.label(c)) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.slice(0, limit).map((r) => '<tr>' + cols.map((c) => '<td>' + cell(r ? r[c] : null, c) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>' + (rows.length > limit ? '<div class="nf-source">Showing first ' + limit + ' of ' + rows.length + ' rows.</div>' : '');
  };

  function cell(v, key) {
    if (v === null || v === undefined || v === '') return '<span class="nf-dim">—</span>';
    if (typeof v === 'boolean') return v ? ui.pill('yes', 'ok') : ui.pill('no', 'warn');
    if (typeof v === 'object') {
      const s = Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : JSON.stringify(v);
      return '<span class="nf-mono">' + esc(s.length > 220 ? s.slice(0, 220) + '…' : s) + '</span>';
    }
    if (key === 'status' || key === 'state' || key === 'result' || key === 'validity') {
      const s = String(v).toLowerCase();
      const tone = /^(ok|good|valid|pass|up|success|active|trusted|noerror|supported|true|yes|listed)$/.test(s) ? 'ok'
        : /^(invalid|fail|down|error|revoked|expired|untrusted|false|no|refused|blocked)$/.test(s) ? 'err'
          : /^(warn|warning|unknown|partial|unavailable|none|missing)$/.test(s) ? 'warn' : '';
      return ui.pill(v, tone);
    }
    const s = String(v);
    return esc(s.length > 300 ? s.slice(0, 300) + '…' : s);
  }

  ui.pre = function (text) {
    return '<pre class="nf-mono-out">' + esc(String(text == null ? '' : text)) + '</pre>';
  };
  ui.stats = function (items) {
    return '<div class="nf-stats">' + items.map((i) => '<div><span>' + esc(i.label) + '</span><strong>' + esc(i.value) + '</strong></div>').join('') + '</div>';
  };
  ui.bars = function (items, opts) {
    const o = opts || {};
    const max = o.max || Math.max(1, ...items.map((i) => Number(i.value) || 0));
    return '<div class="nf-bars">' + items.map((i) => {
      const v = Number(i.value) || 0;
      const w = Math.max(1, Math.round((v / max) * 100));
      return '<div class="nf-bar-row" title="' + esc(i.title || '') + '"><b>' + esc(i.label) + '</b><div class="nf-bar ' + (i.tone || '') + '"><i style="width:' + w + '%"></i></div><em>' + esc(i.text || NF.fmt.num(v)) + '</em></div>';
    }).join('') + '</div>';
  };
  ui.chips = function (items, tone) {
    const arr = Array.isArray(items) ? items : String(items || '').split(/,\s*/);
    if (!arr.length) return '<span style="color:var(--muted)">—</span>';
    return arr.map((x) => ui.pill(x, tone)).join('');
  };
  ui.note = function (html) { return '<div class="nf-note notice">' + html + '</div>'; };
  ui.error = function (err) { return errBox(err); };
  ui.list = function (rows) {
    if (!rows.length) return '<div class="nf-empty">Nothing recorded yet.</div>';
    return '<div class="nf-list">' + rows.join('') + '</div>';
  };

  ui.chart = function (series, opts) {
    const o = opts || {};
    const w = o.width || 640;
    const h = o.height || 150;
    const pad = { l: 34, r: 8, t: 8, b: 18 };
    const pts = series.filter((p) => p && p.y !== null && p.y !== undefined && !isNaN(p.y));
    if (!pts.length) return '<div class="nf-empty">' + esc(o.empty || 'No measurements to plot yet.') + '</div>';
    const ys = pts.map((p) => Number(p.y));
    const min = o.min !== undefined ? o.min : Math.min(...ys);
    const max = o.max !== undefined ? o.max : Math.max(...ys);
    const span = max - min || 1;
    const x = (i) => pad.l + (pts.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (pts.length - 1)) * (w - pad.l - pad.r));
    const y = (v) => pad.t + (1 - (Number(v) - min) / span) * (h - pad.t - pad.b);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.y).toFixed(1)).join(' ');
    const area = line + ' L' + x(pts.length - 1).toFixed(1) + ' ' + (h - pad.b) + ' L' + x(0).toFixed(1) + ' ' + (h - pad.b) + ' Z';
    const grid = [0, 0.5, 1].map((f) => {
      const gy = (pad.t + f * (h - pad.t - pad.b)).toFixed(1);
      const val = max - f * span;
      return '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + gy + '" y2="' + gy + '"/><text x="2" y="' + (+gy + 3) + '">' + (Math.abs(val) >= 1000 ? (val / 1000).toFixed(1) + 'k' : Math.round(val)) + '</text>';
    }).join('');
    const dots = pts.length <= 40 ? pts.map((p, i) => '<circle class="pt" cx="' + x(i).toFixed(1) + '" cy="' + y(p.y).toFixed(1) + '" r="1.8"><title>' + esc((p.label ? p.label + ' · ' : '') + p.y + (o.unit || '')) + '</title></circle>').join('') : '';
    return '<svg class="nf-chart" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="' + esc(o.label || 'measurement chart') + '">' + grid +
      (o.area !== false ? '<path class="area" d="' + area + '"/>' : '') + '<path class="line" d="' + line + '"/>' + dots + '</svg>';
  };

  ui.tabs = function (tabs, activeId) {
    const first = activeId || (tabs[0] && tabs[0].id);
    return '<div class="nf-tabs" data-nf-tabs>' + tabs.map((t) => '<button type="button" data-nf-tab="' + esc(t.id) + '" class="' + (t.id === first ? 'on' : '') + '">' + esc(t.label) + '</button>').join('') + '</div>' +
      tabs.map((t) => '<div data-nf-tabpanel="' + esc(t.id) + '" style="' + (t.id === first ? '' : 'display:none') + '">' + t.html + '</div>').join('');
  };

  ui.check = function (status, label, detail) {
    const tone = status === 'pass' ? 'ok' : status === 'fail' ? 'err' : status === 'warn' ? 'warn' : 'info';
    const icon = status === 'pass' ? '✓' : status === 'fail' ? '✕' : status === 'warn' ? '!' : 'i';
    return '<div class="nf-check"><span class="nf-pill ' + tone + '">' + icon + '</span><div><b>' + esc(label) + '</b>' + (detail ? '<small>' + esc(detail) + '</small>' : '') + '</div></div>';
  };

  /* --------------------------------------------------------- generic value */

  NF.renderValue = function renderValue(data, depth) {
    const d = depth || 0;
    if (data === null || data === undefined) return '<div class="nf-empty">No data returned.</div>';
    if (typeof data !== 'object') return ui.pre(data);
    if (Array.isArray(data)) return ui.table(data);
    if (d > 4) return ui.pre(JSON.stringify(data, null, 2));
    const scalars = {};
    const nested = [];
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'))) nested.push([k, v]);
      else if (Array.isArray(v)) scalars[k] = v.join(', ');
      else scalars[k] = v;
    }
    let html = '';
    if (Object.keys(scalars).length) html += ui.kv(scalars);
    for (const [k, v] of nested) {
      html += ui.sub(NF.fmt.label(k), Array.isArray(v) ? v.length + ' item' + (v.length === 1 ? '' : 's') : '');
      html += renderValue(v, d + 1);
    }
    return html || '<div class="nf-empty">No displayable fields.</div>';
  };

  function errBox(err) {
    const payload = err.payload || {};
    let extra = '';
    if (payload.hint) extra += '<small>' + esc(payload.hint) + '</small>';
    if (payload.setup) {
      const steps = Array.isArray(payload.setup) ? payload.setup : (payload.setup.steps || [payload.setup]);
      extra += '<small>Setup required:</small><ol style="margin:4px 0 0 16px;padding:0;color:var(--red);font-size:10px;line-height:1.7">' + steps.map((s) => '<li>' + esc(typeof s === 'string' ? s : JSON.stringify(s)) + '</li>').join('') + '</ol>';
    }
    if (payload.detail && typeof payload.detail === 'string') extra += '<small>' + esc(payload.detail) + '</small>';
    return '<div class="nf-error"><strong>' + esc(err.message || 'Request failed.') + '</strong>' +
      '<span style="font-size:10px;color:var(--red)">' + esc(err.status ? 'HTTP ' + err.status + ' · ' : '') + 'The measurement was not completed, so no result is shown.</span>' + extra + '</div>';
  }

  /* ----------------------------------------------------------- fav/history */

  const FAV_KEY = 'nf-favorites-v1';
  const HIST_KEY = 'nf-tool-history-v2';

  NF.favorites = function () {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch (_) { return []; }
  };
  NF.isFav = function (slug) { return NF.favorites().includes(slug); };
  NF.toggleFav = function (slug) {
    const list = NF.favorites();
    const i = list.indexOf(slug);
    if (i >= 0) list.splice(i, 1); else list.unshift(slug);
    localStorage.setItem(FAV_KEY, JSON.stringify(list.slice(0, 60)));
    NF.toast(i >= 0 ? 'Removed from favorites' : 'Added to favorites');
    NF.$$('[data-nf-fav="' + slug + '"]').forEach((b) => { b.classList.toggle('on', i < 0); b.textContent = i < 0 ? '★' : '☆'; });
  };
  NF.history = function () {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (_) { return []; }
  };
  NF.log = function (slug, input, ok, summary, data) {
    const name = (NF.tools.get(slug) || {}).name || slug;
    const list = NF.history().filter((h) => !(h.slug === slug && JSON.stringify(h.input) === JSON.stringify(input)));
    let snapshot = null;
    if (data !== undefined) {
      try {
        const json = JSON.stringify(data);
        if (json.length <= 20000) snapshot = data;
      } catch (_) {}
    }
    list.unshift({ slug, name, input, ok, summary: summary || '', ts: new Date().toISOString(), data: snapshot });
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 80))); } catch (_) {}
  };
  NF.clearHistory = function () { localStorage.removeItem(HIST_KEY); NF.toast('History cleared'); };

  /* -------------------------------------------------------------- exports */

  NF.download = function (name, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  };
  NF.copy = async function (text) {
    try { await navigator.clipboard.writeText(text); NF.toast('Copied to clipboard'); }
    catch (_) { NF.toast('Clipboard blocked by the browser'); }
  };
  NF.toast = function (msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(NF._toastT);
    NF._toastT = setTimeout(() => el.classList.remove('show'), 2200);
  };

  function flatten(value, prefix, rows) {
    const out = rows || {};
    const p = prefix || '';
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) flatten(v, p ? p + '.' + k : k, out);
    } else if (Array.isArray(value)) {
      out[p] = value.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' | ');
    } else {
      out[p] = value === null || value === undefined ? '' : String(value);
    }
    return out;
  }

  NF.exportTXT = function (title, data) {
    const rows = flatten(data);
    const lines = [title, 'Generated ' + new Date().toISOString(), ''.padEnd(64, '=')];
    for (const [k, v] of Object.entries(rows)) lines.push((NF.fmt.label(k) + ':').padEnd(30) + v);
    NF.download(safeName(title) + '.txt', lines.join('\n'), 'text/plain;charset=utf-8');
  };

  NF.exportJSON = function (title, data) {
    NF.download(safeName(title) + '.json', JSON.stringify({ tool: title, exportedAt: new Date().toISOString(), data }, null, 2), 'application/json');
  };

  NF.exportCSV = function (title, data) {
    let rows = [];
    if (Array.isArray(data)) rows = data;
    else if (data && typeof data === 'object') {
      const candidate = Object.values(data).find((v) => Array.isArray(v) && v.length && typeof v[0] === 'object');
      if (candidate) rows = candidate;
      else rows = [flatten(data)];
    }
    if (!rows.length || typeof rows[0] !== 'object') {
      NF.toast('This result has no tabular rows; TXT or JSON is a better fit.');
      return;
    }
    const cols = [];
    rows.slice(0, 50).forEach((r) => Object.keys(r || {}).forEach((k) => { if (!cols.includes(k)) cols.push(k); }));
    const q = (v) => {
      const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = [cols.map(q).join(',')].concat(rows.map((r) => cols.map((c) => q(r[c])).join(','))).join('\n');
    NF.download(safeName(title) + '.csv', csv, 'text/csv;charset=utf-8');
  };
  NF.exportPDF = function (title, html) {
    const w = window.open('', '_blank');
    if (!w) { NF.toast('Allow pop-ups to save the PDF report'); return; }
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' +
      'body{font:12px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;color:#17201b;margin:32px;max-width:900px}' +
      'h1{font-size:22px;margin:0 0 2px}h2{font-size:14px;margin:22px 0 6px;border-bottom:1px solid #c9d6ce;padding-bottom:4px}' +
      '.meta{color:var(--muted);font-size:10px;margin-bottom:18px}.kv{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:#d8e2db;border:1px solid #d8e2db}' +
      '.kv>div{background:#fff;padding:6px 8px}.kv span{display:block;font-size:9px;letter-spacing:.5px;text-transform:uppercase;color:var(--muted)}.kv strong{font-size:11px;font-weight:500;word-break:break-word}' +
      'table{width:100%;border-collapse:collapse;font-size:10px;margin:6px 0}th,td{border:1px solid #d5e0d8;padding:4px 6px;text-align:left;vertical-align:top}' +
      'th{background:#eef4ef;font-size:9px;text-transform:uppercase;letter-spacing:.4px}.pill{display:inline-block;border:1px solid #b9c9bf;padding:1px 5px;font-size:9px}' +
      '.sub{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--muted);margin:16px 0 4px;border-bottom:1px solid #dbe5de;padding-bottom:3px}' +
      'pre{background:#f2f6f3;padding:8px;font-size:10px;white-space:pre-wrap;word-break:break-word}.foot{margin-top:26px;font-size:9px;color:var(--muted);border-top:1px solid #d5e0d8;padding-top:8px}' +
      '@media print{body{margin:14mm}}</style></head><body><h1>' + esc(title) + '</h1><div class="meta">NETFORGE · generated ' + esc(new Date().toLocaleString((window.nfLocale ? window.nfLocale() : undefined))) + ' · measurements made by the NETFORGE server at request time</div>' +
      html + '<div class="foot">NETFORGE network workbench. Third-party data is attributed in each section. Re-check time-sensitive values before relying on them.</div></body></html>');
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 400);
  };

  function safeName(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'netforge-result'; }
  NF.safeName = safeName;

  /** Printable HTML built from the generic renderer (for PDF export). */
  NF.reportHTML = function (data) {
    const walk = (v, depth) => {
      if (v === null || v === undefined) return '<p>—</p>';
      if (typeof v !== 'object') return '<p>' + esc(v) + '</p>';
      if (Array.isArray(v)) {
        if (!v.length) return '<p>—</p>';
        if (typeof v[0] !== 'object') return '<p>' + v.map((x) => esc(x)).join(', ') + '</p>';
        const cols = [];
        v.slice(0, 30).forEach((r) => Object.keys(r).forEach((k) => { if (!cols.includes(k) && cols.length < 9) cols.push(k); }));
        return '<table><thead><tr>' + cols.map((c) => '<th>' + esc(NF.fmt.label(c)) + '</th>').join('') + '</tr></thead><tbody>' +
          v.slice(0, 80).map((r) => '<tr>' + cols.map((c) => '<td>' + esc(typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c] == null ? '' : r[c]) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      }
      if (depth > 3) return '<pre>' + esc(JSON.stringify(v, null, 2)) + '</pre>';
      let html = '';
      const scalars = Object.entries(v).filter(([, x]) => x === null || typeof x !== 'object');
      if (scalars.length) html += '<div class="kv">' + scalars.map(([k, x]) => '<div><span>' + esc(NF.fmt.label(k)) + '</span><strong>' + esc(x == null ? '—' : typeof x === 'boolean' ? (x ? 'yes' : 'no') : x) + '</strong></div>').join('') + '</div>';
      for (const [k, x] of Object.entries(v)) {
        if (x && typeof x === 'object') html += '<div class="sub">' + esc(NF.fmt.label(k)) + '</div>' + walk(x, depth + 1);
      }
      return html;
    };
    return walk(data, 0);
  };

  /* --------------------------------------------------------------- registry */

  NF.tools = new Map();
  NF.pages = new Map();

  // References to the classic-script globals declared by app2.js. They are global lexical
  // bindings (not window properties), so read them through distinct local names.
  const gRef = (typeof G !== 'undefined') ? G : null;
  const allRef = (typeof all !== 'undefined') ? all : null;
  const descRef = (typeof desc !== 'undefined') ? desc : null;
  const defsRef = (typeof defs !== 'undefined') ? defs : null;
  NF.allTools = () => allRef || [];

  NF.tool = function (def) {
    if (!def || !def.slug || !def.name) return;
    if (NF.tools.has(def.slug)) { console.warn('[NETFORGE] duplicate tool slug', def.slug); return; }
    NF.tools.set(def.slug, def);
    if (gRef && allRef && descRef && defsRef) {
      const cat = def.cat || 'Advanced Developer Utilities';
      if (!gRef[cat]) gRef[cat] = [];
      if (!gRef[cat].includes(def.name)) gRef[cat].push(def.name);
      if (!allRef.includes(def.name)) allRef.push(def.name);
      const liveBadge = document.querySelector('.primary-nav a[data-page="tools"] b');
      if (liveBadge) liveBadge.textContent = allRef.length;
      descRef[def.name] = def.desc || 'Advanced NETFORGE utility.';
      defsRef[def.name] = def.sample || '';
    }
  };

  NF.page = function (def) {
    if (!def || !def.slug) return;
    NF.pages.set(def.slug, def);
    // Deferred scripts may register a page after the boot mount has already run. A deep
    // link to that page would otherwise keep the generic fallback, so mount it now.
    if (typeof NF.mountPage === 'function' && typeof NF.routePage === 'function' && document.readyState !== 'loading') {
      if (NF.routePage(location.hash) === def.slug) {
        const app = document.getElementById('app');
        if (app && !app.querySelector('.nf-page')) NF.mountPage(def.slug);
      }
    }
  };

  NF.fixCounts = function () {
    const n = allRef ? allRef.length : NF.tools.size;
    // Touch only the count strings. Rewriting #app.innerHTML would recreate every text
    // node and destroy the original-text cache used by the language switcher.
    NF.$$('#app a[href="#tools"]').forEach((a) => {
      if (/^BROWSE/.test(a.textContent.trim())) a.textContent = 'BROWSE ALL ' + n + ' TOOLS ↗';
    });
    NF.$$('#app .page-desc').forEach((p) => {
      if (/^\d+ focused IP, DNS,/.test(p.textContent.trim())) p.textContent = n + ' focused IP, DNS, routing, TLS, website and security utilities.';
    });
  };

  NF.sync = function () {
    try { if (typeof cats === 'function') cats(); } catch (_) {}
    const badge = document.querySelector('.primary-nav a[data-page="tools"] b');
    if (badge && allRef) badge.textContent = allRef.length;
    NF.fixCounts();
    try {
      if (typeof directory === 'function' && !directory.__nfWrapped) {
        const base = directory;
        const count = allRef ? allRef.length : 0;
        const wrapped = function (q, cat) {
          return base(q, cat).replace(/\d+ focused [^<]*utilities\./, count + ' focused IP, DNS, routing, TLS, website and security utilities.');
        };
        wrapped.__nfWrapped = true;
        directory = wrapped;
      }
    } catch (_) {}
  };

  /* --------------------------------------------------------------- routing */

  NF.routePage = function (hash) {
    const raw = decodeURIComponent(String(hash || location.hash || '').replace(/^#/, ''));
    const slug = raw.split('?')[0];
    return NF.pages.has(slug) ? slug : null;
  };

  NF.mountPage = function (slug) {
    const def = NF.pages.get(slug);
    if (!def) return;
    const app = document.getElementById('app');
    if (!app) return;
    if (def.renderShell === false) {
      app.innerHTML = def.render();
    } else {
      app.innerHTML = '<div class="nf-page">' +
        '<div class="eyebrow">' + esc(def.eyebrow || 'NETFORGE / ' + (def.title || slug).toUpperCase()) + '</div>' +
        '<div class="nf-page-head"><div><h1 class="page-title">' + esc(def.title || def.name || slug) + '</h1>' +
        (def.desc ? '<p class="page-desc">' + esc(def.desc) + '</p>' : '') + '</div><div class="nf-head-actions">' + (def.actions || '') + '</div></div>' +
        (def.note ? ui.note(def.note) : '') +
        '<div id="nf-page-root">' + def.render() + '</div></div>';
    }
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.page === slug));
    const crumb = document.getElementById('crumb');
    if (crumb) crumb.textContent = def.crumb || def.title || slug;
    if (typeof def.mount === 'function') {
      const root = document.getElementById('nf-page-root') || app;
      try { def.mount(root); } catch (e) { console.error('[NETFORGE] page mount failed', e); NF.toast('Page script error: ' + e.message); }
    }
    window.scrollTo(0, 0);
  };

  /* ------------------------------------------------------------- tool page */

  function fieldHTML(f) { 
    const id = 'nf-f-' + f.id;
    const common = 'id="' + id + '" name="' + esc(f.id) + '"';
    if (f.type === 'select') {
      return '<div class="nf-field"><label class="form-label" for="' + id + '">' + esc(f.label) + '</label><select class="form-control" ' + common + '>' +
        (f.options || []).map((o) => {
          const val = typeof o === 'object' ? o.value : o;
          const lab = typeof o === 'object' ? o.label : o;
          return '<option value="' + esc(val) + '"' + (String(f.value) === String(val) ? ' selected' : '') + '>' + esc(lab) + '</option>';
        }).join('') + '</select>' + (f.hint ? '<div class="nf-hint">' + esc(f.hint) + '</div>' : '') + '</div>';
    }
    if (f.type === 'textarea') {
      return '<div class="nf-field"><label class="form-label" for="' + id + '">' + esc(f.label) + '</label><textarea class="form-control" style="min-height:' + (f.rows ? f.rows * 18 : 110) + 'px;font:10px/1.6 \'DM Mono\',monospace" ' + common + ' placeholder="' + esc(f.placeholder || '') + '" spellcheck="false">' + esc(f.value || '') + '</textarea>' + (f.hint ? '<div class="nf-hint">' + esc(f.hint) + '</div>' : '') + '</div>';
    }
    if (f.type === 'checkbox') {
      return '<div class="nf-field"><label class="form-label" style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" ' + common + (f.value ? ' checked' : '') + ' style="width:14px;height:14px;accent-color:var(--green)"> ' + esc(f.label) + '</label>' + (f.hint ? '<div class="nf-hint">' + esc(f.hint) + '</div>' : '') + '</div>';
    }
    if (f.type === 'file') {
      return '<div class="nf-field"><label class="form-label">' + esc(f.label) + '</label><div class="nf-file"><input type="file" ' + common + ' accept="' + esc(f.accept || '') + '">' + (f.hint ? '<div class="nf-hint">' + esc(f.hint) + '</div>' : '') + '</div></div>';
    }
    return '<div class="nf-field"><label class="form-label" for="' + id + '">' + esc(f.label) + '</label><input class="form-control" type="' + (f.type || 'text') + '" ' + common +
      ' value="' + esc(f.value || '') + '" placeholder="' + esc(f.placeholder || '') + '" spellcheck="false" autocomplete="off"' +
      (f.min !== undefined ? ' min="' + f.min + '"' : '') + (f.max !== undefined ? ' max="' + f.max + '"' : '') + '>' +
      (f.hint ? '<div class="nf-hint">' + esc(f.hint) + '</div>' : '') + '</div>';
  }

  function fieldsHTML(fields) {
    return (fields || []).map((f) => {
      if (f.type === 'group') return '<div class="nf-row">' + (f.fields || []).map(fieldHTML).join('') + '</div>';
      if (f.type === 'html') return f.html;
      return fieldHTML(f);
    }).join('');
  }
  NF.fieldsHTML = fieldsHTML;

  NF.collect = function (root) {
    const values = {};
    NF.$$('[name]', root).forEach((el) => {
      if (el.type === 'checkbox') values[el.name] = el.checked;
      else if (el.type === 'file') values[el.name] = el.files && el.files[0] ? el.files[0] : null;
      else values[el.name] = el.value;
    });
    return values;
  };

  NF.toolPageHTML = function (slug) {
    const def = NF.tools.get(slug);
    if (!def) return '<div class="result-empty">Unknown tool.</div>';
    const cat = def.cat || 'Tool';
    const fav = NF.isFav(slug);
    return '<div class="eyebrow" style="display:flex;justify-content:space-between;align-items:center;gap:10px">' +
        '<span>' + esc(cat.toUpperCase()) + ' / TOOL</span>' +
        '<button class="nf-star ' + (fav ? 'on' : '') + '" data-nf-fav="' + esc(slug) + '" title="Favorite this tool" aria-label="Favorite">' + (fav ? '★' : '☆') + '</button></div>' +
      '<h1 class="page-title">' + esc(def.name) + '</h1><p class="page-desc">' + esc(def.desc || '') + '</p>' +
      (def.note ? ui.note(def.note) : '') +
      '<div class="tool-layout"' + (def.wide ? ' style="grid-template-columns:1fr"' : '') + '>' +
      (def.wide ? '' : '<section class="panel tool-box"><h3>Input</h3>' +
        '<p>Local calculations stay in your browser. Lookups contact the public service named under the result.</p>' +
        '<form data-nf-form="' + esc(slug) + '">' + fieldsHTML(def.fields) +
        '<div class="button-row"><button class="btn" type="submit" id="nf-run">' + esc(def.submit || 'Run check') + ' →</button>' +
        (def.secondary ? '<button class="btn secondary" type="button" data-nf-secondary="1">' + esc(def.secondary) + '</button>' : '') +
        (def.clear !== false ? '<button class="btn secondary" type="reset">Clear</button>' : '') + '</div>' +
        '<div class="tool-explainer">' + esc(def.hint || 'Values stay in your browser except the fields sent to the public API named in the source line.') + '</div>' +
        '</form></section>') +
      '<section class="panel tool-box"><div class="panel-head" style="padding:0 0 12px;border:0"><span>RESULT</span><span id="nf-state">READY</span></div>' +
      '<div class="result-box" id="nf-out"><div class="result-empty">Results appear here.</div></div>' +
      '<div class="result-actions"><button class="copy-btn" data-nf-export="copy">COPY</button><button class="copy-btn" data-nf-export="txt">TXT</button><button class="copy-btn" data-nf-export="json">JSON</button><button class="copy-btn" data-nf-export="csv">CSV</button><button class="copy-btn" data-nf-export="pdf">PDF</button></div>' +
      '<div class="tool-explainer nf-source"><span>' + esc(def.source || 'NETFORGE') + '</span><span data-nf-time>not run yet</span></div>' +
      '</section></div>';
  };

  NF.mountTool = function (slug) {
    const def = NF.tools.get(slug);
    const form = document.querySelector('[data-nf-form="' + slug + '"]');
    if (!def || !form) return;
    if (def.mount) { try { def.mount(form, { out: document.getElementById('nf-out') }); } catch (e) { console.error(e); } }
  };

  NF.run = async function (slug, form) {
    const def = NF.tools.get(slug);
    if (!def || !def.run) return;
    const out = document.getElementById('nf-out');
    const state = document.getElementById('nf-state');
    const time = document.querySelector('[data-nf-time]');
    const values = NF.collect(form);
    const missing = (def.fields || []).filter((f) => f.required && f.type !== 'group' && !String(values[f.id] || '').trim());
    if (missing.length) {
      out.innerHTML = '<div class="nf-error"><strong>' + esc(missing[0].label) + ' is required.</strong></div>';
      state.textContent = 'ERROR';
      state.className = 'nf-badge err';
      return;
    }
    if (state) { state.textContent = 'RUNNING'; state.className = 'nf-badge warn'; }
    if (out) out.innerHTML = '<div class="loading"><span class="spinner"></span> Working…</div>';
    const started = Date.now();
    try {
      const ctx = { values, out, state, form };
      const result = await def.run(values, ctx);
      const html = typeof result === 'string' ? result : (def.render ? def.render(result, values) : NF.renderValue(result));
      if (out) out.innerHTML = html;
      if (state) { state.textContent = 'COMPLETE'; state.className = 'nf-badge ok'; }
      NF.last = { slug, name: def.name, data: result, values, html, at: new Date().toISOString(), source: def.source };
      if (time) time.textContent = 'checked ' + NF.fmt.date(new Date()) + ' · ' + ((Date.now() - started) / 1000).toFixed(2) + 's';
      NF.log(slug, values, true, summarise(result), result);
    } catch (err) {
      if (out) out.innerHTML = errBox(err);
      if (state) { state.textContent = 'ERROR'; state.className = 'nf-badge err'; }
      if (time) time.textContent = 'failed ' + NF.fmt.date(new Date());
      NF.log(slug, values, false, err.message);
      if (err.status === 501 && err.payload && err.payload.setup) NF.toast('This feature needs server configuration');
    }
  };

  function summarise(result) {
    if (!result || typeof result !== 'object') return String(result || '').slice(0, 70);
    if (Array.isArray(result)) return result.length + ' records';
    const pick = ['status', 'statusText', 'grade', 'host', 'ip', 'domain', 'resource', 'url', 'count', 'total'];
    for (const k of pick) if (result[k] !== undefined && result[k] !== null && typeof result[k] !== 'object') return k + ': ' + result[k];
    return Object.keys(result).slice(0, 3).join(', ');
  }

  /* ------------------------------------------------------------ delegation */

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-nf-form]');
    if (!form) return;
    e.preventDefault();
    NF.run(form.dataset.nfForm, form);
  });

  document.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-nf-tab]');
    if (tab) {
      const wrap = tab.closest('.nf-page, .panel, #app');
      NF.$$('[data-nf-tab]', wrap).forEach((b) => b.classList.toggle('on', b === tab));
      NF.$$('[data-nf-tabpanel]', wrap).forEach((p) => { p.style.display = p.dataset.nfTabpanel === tab.dataset.nfTab ? '' : 'none'; });
      return;
    }
    const fav = e.target.closest('[data-nf-fav]');
    if (fav) { NF.toggleFav(fav.dataset.nfFav); return; }
    const copyText = e.target.closest('[data-copy-text]');
    if (copyText) { e.preventDefault(); NF.copy(decodeURIComponent(copyText.dataset.copyText || '')); return; }
    const exp = e.target.closest('[data-nf-export]');
    if (exp) {
      if (!NF.last) { NF.toast('Run a check first'); return; }
      const title = NF.last.name || 'NETFORGE result';
      const kind = exp.dataset.nfExport;
      if (kind === 'copy') NF.copy(NF.last.data ? JSON.stringify(NF.last.data, null, 2) : (NF.last.html || '').replace(/<[^>]+>/g, ' '));
      else if (kind === 'txt') NF.exportTXT(title, NF.last.data);
      else if (kind === 'json') NF.exportJSON(title, NF.last.data);
      else if (kind === 'csv') NF.exportCSV(title, NF.last.data);
      else if (kind === 'pdf') {
        const vals = NF.last.values || {};
        const target = vals.target || vals.ip || vals.domain || vals.host || vals.url || vals.cidr || '';
        NF.exportPDF(title + ' — NETFORGE report', NF.last.data, {
          tool: title,
          target: String(target).trim() || undefined,
          source: NF.last.source || undefined,
          subtitle: (NF.tools.get(NF.last.slug) || {}).desc || 'Report generated from the latest completed check.',
          panelId: '#nf-out',
        });
      }
      return;
    }
    const sec = e.target.closest('[data-nf-secondary]');
    if (sec) {
      const form = sec.closest('form');
      const slug = form && form.dataset.nfForm;
      const def = slug && NF.tools.get(slug);
      if (def && def.onSecondary) def.onSecondary(form);
      return;
    }
    if (e.target.closest('[data-nf-close]')) {
      const m = e.target.closest('.nf-modal');
      if (m) m.remove();
      return;
    }
  });

  /* --------------------------------------------------------- keyboard help */

  function shortcutsModal() {
    const rows = [
      ['⌘ K / Ctrl K', 'Focus the global tool search'],
      ['?', 'Show this shortcut sheet'],
      ['Esc', 'Close overlays and clear search'],
      ['Alt R', 'Run the current tool'],
      ['Alt H', 'Open tool history'],
      ['Alt F', 'Open favorites'],
    ];
    const el = document.createElement('div');
    el.className = 'nf-modal';
    el.innerHTML = '<div class="nf-modal-card"><div class="nf-modal-head"><strong>NETFORGE shortcuts</strong><button class="nf-mini" data-nf-close>ESC</button></div>' +
      rows.map(([k, d]) => '<div class="nf-check" style="border:0;padding:4px 0"><span class="nf-kbd">' + esc(k) + '</span><span style="margin-left:10px;color:var(--muted)">' + esc(d) + '</span></div>').join('') +
      '<div class="nf-note" style="margin-top:12px">Shortcuts work anywhere except while typing in a field.</div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', (ev) => { if (ev.target === el) el.remove(); });
  }

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
    if (e.key === 'Escape') {
      const m = document.querySelector('.nf-modal');
      if (m) m.remove();
      return;
    }
    if (typing) return;
    if (e.key === '?' || (e.shiftKey && e.key === '/')) { e.preventDefault(); shortcutsModal(); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'r') {
        const form = document.querySelector('[data-nf-form]');
        if (form) { e.preventDefault(); form.requestSubmit(); }
      } else if (k === 'h') { e.preventDefault(); location.hash = '#history'; }
      else if (k === 'f') { e.preventDefault(); location.hash = '#favorites'; }
    }
  });

  /* --------------------------------------------------------------- boot */

  const originalRender = window.render;
  window.render = function () {
    const page = NF.routePage(location.hash);
    if (page) { NF.mountPage(page); return; }
    if (typeof originalRender === 'function') originalRender();
  };

  const originalToolPage = window.toolPage;
  window.toolPage = function (id) {
    if (NF.tools.has(id)) return NF.toolPageHTML(id);
    return typeof originalToolPage === 'function' ? originalToolPage(id) : '<div class="nf-empty">Tool unavailable.</div>';
  };

  function mountTool(slug) {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = NF.toolPageHTML(slug);
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.page === 'tools'));
    const crumb = document.getElementById('crumb');
    if (crumb) crumb.textContent = NF.tools.get(slug).name;
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', function () {
    const raw = decodeURIComponent(String(location.hash || '').replace(/^#/, '')).split('?')[0];
    if (NF.tools.has(raw)) { mountTool(raw); return; }
    const page = NF.routePage(location.hash);
    if (page) NF.mountPage(page);
    NF.fixCounts();
  });

  setTimeout(function () {
    NF.sync();
    const raw = decodeURIComponent(String(location.hash || '').replace(/^#/, '')).split('?')[0];
    const page = NF.routePage(location.hash);
    if (page) NF.mountPage(page);
    else if (NF.tools.has(raw)) mountTool(raw);
  }, 0);

  NF.ready = true;
  window.addEventListener('load', function () { NF.sync(); });
})();
