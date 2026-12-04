/* NETFORGE — Global Network Test (Globalping) with a real lat/lon world map. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;

  const W = 720, H = 360;
  function project(lat, lon) {
    return [((lon + 180) / 360) * W, ((90 - lat) / 180) * H];
  }

  NF.worldMap = function (points, opts) {
    const o = opts || {};
    const markers = (points || []).filter((p) => typeof p.lat === 'number' && typeof p.lon === 'number' && !isNaN(p.lat) && !isNaN(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
    let grat = '';
    for (let lon = -180; lon <= 180; lon += 30) {
      const [x] = project(0, lon);
      grat += '<line class="grat" x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '"/>';
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const [, y] = project(lat, 0);
      grat += '<line class="grat" x1="0" y1="' + y + '" x2="' + W + '" y2="' + y + '"/>';
    }
    // Place each label beside its marker, flip it left near the right edge and
    // nudge it up or down when it would cover an earlier label.
    const placed = [];
    const marks = markers.map((p) => {
      const [x, y] = project(p.lat, p.lon);
      const r = p.size || 3.4;
      let text = '';
      if (p.text) {
        const label = String(p.text);
        const w = label.length * 5.3 + 4;
        const gap = r + 3;
        const left = x + gap + w > W - 4;
        const tx = left ? x - gap : x + gap;
        const box = (ty) => {
          const x1 = left ? tx - w : tx;
          return [x1, ty - 8, x1 + w, ty + 3];
        };
        const overlaps = (b) => placed.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
        let ty = Math.max(10, Math.min(H - 4, y - 4));
        for (const dy of [0, -11, 11, -22, 22, -33, 33]) {
          const candidate = Math.max(10, Math.min(H - 4, ty + dy));
          const b = box(candidate);
          if (!overlaps(b)) { ty = candidate; placed.push(b); break; }
        }
        text = '<text x="' + tx.toFixed(1) + '" y="' + ty.toFixed(1) + '" text-anchor="' + (left ? 'end' : 'start') + '">' + NF.esc(label) + '</text>';
      }
      return '<g><circle class="marker' + (p.bad ? ' bad' : '') + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + r + '"><title>' + NF.esc(p.label || '') + '</title></circle>' + text + '</g>';
    }).join('');
    return '<div class="nf-world-map"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + NF.esc(o.label || 'World map of measurement locations') + '">' +
      '<rect class="sea" width="' + W + '" height="' + H + '"/>' +
      '<path class="land" d="' + (window.NF_WORLD_PATH || '') + '"/>' + grat + marks + '</svg></div>' +
      (o.legend ? '<div class="nf-hint" style="margin-top:5px">' + o.legend + '</div>' : '');
  };

  let state = { id: null, measurement: null, result: null, polling: false, error: null, startedAt: null, finishedAt: null };

  function pageHTML() {
    return '<div class="nf-layout wide">' +
      '<section class="panel"><div class="panel-head"><span>MEASUREMENT</span><span>GLOBALPING API V1</span></div><div class="nf-panel-body">' +
      '<form id="gp-form">' +
      '<div class="nf-row">' +
      '<div class="nf-field"><label for="gp-target">Target host, IP or URL</label><input class="form-control" id="gp-target" value="1.1.1.1" required></div>' +
      '<div class="nf-field"><label for="gp-type">Test</label><select class="form-control" id="gp-type"><option value="ping">ICMP ping</option><option value="http">HTTP request</option><option value="dns">DNS query</option><option value="traceroute">TCP traceroute</option></select></div>' +
      '</div>' +
      '<div class="nf-row">' +
      '<div class="nf-field"><label for="gp-locations">Locations</label><input class="form-control" id="gp-locations" value="Germany, Japan, United States" placeholder="Germany, Japan, New York"><div class="nf-hint">Comma-separated countries, cities or regions. Globalping matches probe locations by name; max 8.</div></div>' +
      '<div class="nf-field"><label for="gp-dnstype">DNS record type (DNS test)</label><select class="form-control" id="gp-dnstype"><option>A</option><option>AAAA</option><option>MX</option><option>TXT</option><option>NS</option><option>CNAME</option></select></div>' +
      '</div>' +
      '<div class="button-row"><button class="btn" type="submit" id="gp-run">Run global measurement →</button>' +
      '<button class="btn secondary" type="button" id="gp-export" disabled>Export JSON</button></div>' +
      '<div class="nf-hint" style="margin-top:9px">Measurements run on Globalping\'s global probe network. The free public quota is limited; NETFORGE sets GLOBALPING_TOKEN server-side if configured.</div>' +
      '</form></div></section>' +
      '<section class="panel" style="margin-top:12px"><div class="panel-head"><span>RESULT</span><span id="gp-state">IDLE</span></div><div class="nf-panel-body"><div id="gp-out"><div class="nf-empty">Choose a target and locations, then run a measurement. Results appear on the map and in the table.</div></div></div></section>' +
      '</div>';
  }

  function mount(root) {
    const form = root.querySelector('#gp-form');
    const out = root.querySelector('#gp-out');
    const stateEl = root.querySelector('#gp-state');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      state = { id: null, measurement: null, result: null, polling: false, error: null, startedAt: new Date().toISOString() };
      const target = root.querySelector('#gp-target').value.trim();
      const type = root.querySelector('#gp-type').value;
      const locations = root.querySelector('#gp-locations').value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
      out.innerHTML = '<div class="loading"><span class="spinner"></span> Creating measurement on ' + locations.length + ' location(s)…</div>';
      stateEl.textContent = 'CREATING';
      try {
        const created = await NF.api('globalping', {
          method: 'POST',
          body: { type, target, locations, options: { packets: 3, queryType: root.querySelector('#gp-dnstype').value, protocol: 'TCP' } },
        });
        state.id = created.id;
        state.measurement = created.measurement;
        stateEl.textContent = 'RUNNING';
        out.innerHTML = '<div class="loading"><span class="spinner"></span> Measurement queued (' + created.probesCount + ' probe(s)). Polling for results…</div>';
        poll();
      } catch (err) {
        out.innerHTML = ui.error(err);
        stateEl.textContent = 'ERROR';
      }
    });
    root.querySelector('#gp-export').addEventListener('click', () => {
      if (!state.result) return;
      NF.exportJSON('globalping-measurement', state);
    });

    async function poll() {
      const started = Date.now();
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, i === 0 ? 800 : 1600));
        try {
          const r = await NF.api('globalping' + NF.qs({ id: state.id }));
          state.result = r;
          if (r.status === 'in-progress') {
            out.innerHTML = '<div class="loading"><span class="spinner"></span> Measurement running on Globalping probes… ' + Math.round((Date.now() - started) / 1000) + 's</div>';
            continue;
          }
          state.finishedAt = new Date().toISOString();
          render();
          return;
        } catch (err) {
          if (i > 2) { out.innerHTML = ui.error(err); stateEl.textContent = 'ERROR'; return; }
        }
      }
      out.innerHTML = '<div class="nf-error"><strong>Globalping is taking too long to respond.</strong><span>The public queue can be slow. Try again in a minute, or add a GLOBALPING_TOKEN for a higher quota.</span></div>';
      stateEl.textContent = 'TIMEOUT';
    }

    function render() {
      const r = state.result;
      const results = r.results || [];
      const points = [];
      const rows = results.map((res) => {
        const probe = res.probe || {};
        const result = res.result || {};
        const stats = result.stats || null;
        const timings = result.timings;
        const isPing = state.measurement && state.measurement.type === 'ping';
        const avg = stats && typeof stats.avg === 'number' ? stats.avg : (Array.isArray(timings) ? Math.round(timings.reduce((s, t) => s + (t.rtt || 0), 0) / Math.max(1, timings.length) * 100) / 100 : (timings && timings.total) || null);
        points.push({
          lat: probe.latitude, lon: probe.longitude,
          label: [probe.city, probe.country, probe.network, avg !== null ? avg + ' ms' : result.status].filter(Boolean).join(' · '),
          text: avg !== null ? avg + 'ms' : '',
          bad: result.status !== 'finished',
          size: avg !== null ? Math.max(3, Math.min(7, 8 - avg / 40)) : 3,
        });
        return {
          location: [probe.city, probe.region, probe.country].filter(Boolean).join(', '),
          network: probe.network, asn: probe.asn ? 'AS' + probe.asn : '',
          status: result.status || 'unknown',
          avg: avg !== null ? avg + ' ms' : '—',
          min: stats && stats.min !== undefined ? stats.min + ' ms' : '—',
          max: stats && stats.max !== undefined ? stats.max + ' ms' : '—',
          loss: stats && stats.loss !== undefined ? stats.loss + '%' : '—',
          resolved: result.resolvedAddress || '—',
          raw: result.rawOutput || '',
          latitude: probe.latitude, longitude: probe.longitude,
        };
      });
      const pings = rows.map((x) => parseFloat(x.avg)).filter((n) => !isNaN(n));
      const fastest = pings.length ? Math.min(...pings) : null;
      const slowest = pings.length ? Math.max(...pings) : null;
      const sorted = pings.slice().sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
      const when = state.finishedAt ? new Date(state.finishedAt).toISOString() : null;
      stateEl.textContent = (r.status || 'unknown').toUpperCase();
      root.querySelector('#gp-export').disabled = false;
      out.innerHTML = '<div class="nf-strip">' + ui.badge(r.status || 'unknown', r.status === 'finished' ? 'ok' : 'warn') +
        ui.pill(state.measurement.type + ' → ' + state.measurement.target, 'info') +
        ui.pill(results.length + ' probe(s)', 'muted') +
        ui.pill(when ? 'fetched ' + NF.fmt.date(when) : '', 'muted') + '</div>' +
        (pings.length ? ui.stats([
          { label: 'Fastest', value: fastest + ' ms' }, { label: 'Median', value: median + ' ms' },
          { label: 'Slowest', value: slowest + ' ms' }, { label: 'Probes reporting', value: results.length },
        ]) : '') +
        (points.length ? NF.worldMap(points, { label: 'Globalping measurement locations', legend: 'Marker size and label show average latency per probe (ICMP or request timing).' }) : '') +
        ui.sub('Probe results') + ui.table(rows.map((x) => ({ location: x.location, network: x.network, asn: x.asn, status: x.status, avg: x.avg, min: x.min, max: x.max, loss: x.loss, resolved: x.resolved })), { limit: 12 }) +
        ui.sub('Raw output') + rows.map((x, i) => '<details style="margin-bottom:6px"><summary style="cursor:pointer;font-size:10px;color:var(--muted)">Probe ' + (i + 1) + ' · ' + NF.esc(x.location || 'unknown') + '</summary><pre class="nf-mono-out" style="margin-top:6px">' + NF.esc(x.raw || 'No raw output') + '</pre></details>').join('') +
        ui.note('Locations and networks come from Globalping probe metadata. Latency is measured by the probes, not by NETFORGE. Globalping results are shared with its public API; do not target hosts you are not authorised to test.');
    }
  }

  NF.page({
    slug: 'globalping', title: 'Global Network Test', crumb: 'Global Network Test',
    eyebrow: 'NETFORGE / GLOBAL MEASUREMENT',
    desc: 'Run ping, HTTP, DNS or traceroute measurements from Globalping probes and compare regions on a world map.',
    note: 'Powered by the official Globalping API. Results are real measurements from volunteer probes; the free quota is limited and queueing can take a few seconds.',
    render: pageHTML,
    mount,
  });
})();
