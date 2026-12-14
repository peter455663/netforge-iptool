/* NETFORGE — Network Intelligence (Cloud + Local). Unified interface for five inspection modules. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;

  const STORAGE_KEY = 'nf-network-intelligence-v1';
  const LOCAL_AGENT_DEFAULT = 'http://127.0.0.1:7733';

  const MODULES = [
    { id: 'wifi', name: 'Wi-Fi Security Audit', desc: 'SSID, encryption, gateway, DNS and security recommendations.' },
    { id: 'discovery', name: 'Network Discovery', desc: 'Authorized local device discovery with IP, MAC and hostname.' },
    { id: 'nmap', name: 'Nmap Integration', desc: 'Authorized TCP port inspection and service identification.' },
    { id: 'traffic', name: 'Traffic Analyzer', desc: 'Protocol distribution, throughput and time-based charts.' },
    { id: 'monitor', name: 'Device Monitor', desc: 'Availability, last-seen and basic connection statistics.' },
  ];

  function loadState() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch (_) { return {}; }
  }
  function saveState(s) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch (_) {}
  }

  function defaultState() {
    return {
      env: 'cloud',
      modules: { wifi: true, discovery: true, nmap: true, traffic: false, monitor: true },
      target: '',
      ports: '22,80,443,8080',
      duration: 30,
      intensity: 'safe',
      consent: false,
      agentUrl: LOCAL_AGENT_DEFAULT,
      agentToken: '',
      history: [],
    };
  }

  let state = Object.assign(defaultState(), loadState());
  if (!state.modules) state.modules = defaultState().modules;
  MODULES.forEach((m) => { if (state.modules[m.id] === undefined) state.modules[m.id] = m.id !== 'traffic'; });

  let running = false;
  let pollTimer = null;
  let currentJob = null;

  function selectedModules() { return MODULES.filter((m) => state.modules[m.id]).map((m) => m.id); }
  function t(text) { return (NF && typeof NF.t === 'function') ? NF.t(text) : text; }

  function pageHTML() {
    const moduleRows = MODULES.map((m) => `
      <label class="nf-check" style="border:1px solid var(--line);padding:8px 10px;border-radius:8px;margin:0 0 6px">
        <input type="checkbox" data-ni-module="${m.id}" ${state.modules[m.id] ? 'checked' : ''} style="width:14px;height:14px;accent-color:var(--green)">
        <div><b>${NF.esc(m.name)}</b><small>${NF.esc(m.desc)}</small></div>
      </label>`).join('');

    return `
      <div class="nf-layout wide">
        <section class="panel">
          <div class="panel-head"><span>EXECUTION ENVIRONMENT</span><span id="ni-env-state">READY</span></div>
          <div class="nf-panel-body">
            <div class="nf-row">
              <label class="nf-field"><span class="form-label">Environment</span>
                <select class="form-control" id="ni-env">
                  <option value="cloud" ${state.env === 'cloud' ? 'selected' : ''}>Cloud Scanner (remote backend)</option>
                  <option value="local" ${state.env === 'local' ? 'selected' : ''}>Local Network Scanner (Windows agent)</option>
                </select>
              </label>
              <div class="nf-field" style="display:flex;align-items:flex-end">
                <div id="ni-env-note" class="nf-note" style="margin:0;width:100%"></div>
              </div>
            </div>
            <div id="ni-agent-box" style="display:${state.env === 'local' ? 'block' : 'none'}">
              <div class="nf-row">
                <label class="nf-field"><span class="form-label">Local agent URL</span>
                  <input class="form-control" id="ni-agent-url" value="${NF.esc(state.agentUrl)}" placeholder="http://127.0.0.1:7733">
                </label>
                <label class="nf-field"><span class="form-label">Agent token</span>
                  <input class="form-control" id="ni-agent-token" type="password" value="${NF.esc(state.agentToken)}" placeholder="token printed by the agent">
                </label>
              </div>
              <div class="nf-hint">The agent runs on your own machine and binds only to localhost. It never exposes your network publicly.</div>
              <div class="button-row" style="margin-top:8px">
                <button class="btn secondary" type="button" id="ni-agent-test" style="width:auto">Test agent</button>
              </div>
              <div id="ni-agent-health" class="nf-note" style="margin-top:8px"></div>
            </div>
          </div>
        </section>

        <section class="panel" style="margin-top:12px">
          <div class="panel-head"><span>MODULES</span><span id="ni-mod-count">${selectedModules().length} ${t('selected')}</span></div>
          <div class="nf-panel-body">
            <div class="nf-row" style="margin-bottom:8px">
              <button class="btn secondary" type="button" id="ni-select-all" style="width:auto">Select all</button>
              <button class="btn secondary" type="button" id="ni-clear-all" style="width:auto">Clear selection</button>
            </div>
            <div>${moduleRows}</div>
            <div class="nf-hint">Only selected modules execute. No scan starts automatically. Every scan requires explicit consent.</div>
          </div>
        </section>

        <section class="panel" style="margin-top:12px">
          <div class="panel-head"><span>CONFIGURATION</span><span id="ni-cfg-state">IDLE</span></div>
          <div class="nf-panel-body">
            <div class="nf-row">
              <label class="nf-field"><span class="form-label">Authorized target</span>
                <input class="form-control" id="ni-target" value="${NF.esc(state.target)}" placeholder="example.com or 203.0.113.10 (must be yours to test)">
              </label>
              <label class="nf-field"><span class="form-label">TCP ports (Nmap)</span>
                <input class="form-control" id="ni-ports" value="${NF.esc(state.ports)}" placeholder="22,80,443,8080">
              </label>
            </div>
            <div class="nf-row">
              <label class="nf-field"><span class="form-label">Scan duration (s)</span>
                <input class="form-control" id="ni-duration" type="number" min="5" max="300" value="${NF.esc(state.duration)}">
              </label>
              <label class="nf-field"><span class="form-label">Intensity</span>
                <select class="form-control" id="ni-intensity">
                  <option value="safe" ${state.intensity === 'safe' ? 'selected' : ''}>Safe (default)</option>
                  <option value="normal" ${state.intensity === 'normal' ? 'selected' : ''}>Normal</option>
                  <option value="thorough" ${state.intensity === 'thorough' ? 'selected' : ''}>Thorough (slower)</option>
                </select>
              </label>
            </div>
            <label class="nf-check" style="border:1px solid var(--line);padding:8px 10px;border-radius:8px">
              <input type="checkbox" id="ni-consent" ${state.consent ? 'checked' : ''} style="width:14px;height:14px;accent-color:var(--green)">
              <div><b>I am authorized to inspect this target and network.</b><small>Required. Cloud scans are limited to targets you own or are permitted to test.</small></div>
            </label>
          </div>
        </section>

        <section class="panel" style="margin-top:12px">
          <div class="panel-head"><span>EXECUTION</span><span id="ni-run-state">IDLE</span></div>
          <div class="nf-panel-body">
            <div class="button-row">
              <button class="btn" type="button" id="ni-start">Start scan →</button>
              <button class="btn secondary" type="button" id="ni-stop" disabled>Stop</button>
              <button class="btn secondary" type="button" id="ni-clear" style="width:auto">Clear results</button>
            </div>
            <div style="margin-top:10px">
              <div class="nf-bar-row"><b>Progress</b><div class="nf-bar"><i id="ni-progress-bar" style="width:0%"></i></div><em id="ni-progress-text">0%</em></div>
            </div>
            <div id="ni-status" class="nf-note" style="margin-top:10px">Idle. Select modules and press Start scan.</div>
          </div>
        </section>

        <section class="panel" style="margin-top:12px">
          <div class="panel-head"><span>RESULTS</span><span id="ni-result-state">NONE</span></div>
          <div class="nf-panel-body">
            <div class="result-actions" style="margin-bottom:8px">
              <button class="copy-btn" data-ni-export="json">JSON</button>
              <button class="copy-btn" data-ni-export="csv">CSV</button>
              <button class="copy-btn" data-ni-export="txt">TXT</button>
              <button class="copy-btn" data-ni-export="pdf">PDF</button>
            </div>
            <div id="ni-results"><div class="nf-empty">No scan results yet.</div></div>
          </div>
        </section>

        <section class="panel" style="margin-top:12px">
          <div class="panel-head"><span>SCAN HISTORY</span><span>${state.history.length}</span></div>
          <div class="nf-panel-body">
            <div id="ni-history">${renderHistory()}</div>
          </div>
        </section>
      </div>`;
  }

  function renderHistory() {
    if (!state.history.length) return '<div class="nf-empty">No scans recorded yet.</div>';
    return state.history.slice(0, 20).map((h, i) => `
      <div class="nf-check" style="border:1px solid var(--line);padding:6px 8px;border-radius:6px;margin:0 0 6px">
        <span class="nf-pill ${h.ok ? 'ok' : 'err'}">${h.ok ? 'OK' : 'ERR'}</span>
        <div><b>${NF.esc(h.env.toUpperCase())} · ${NF.esc(h.modules.join(', '))}</b>
          <small>${NF.esc(h.target || 'no target')} · ${NF.esc(h.ts)} · ${NF.esc(h.summary || '')}</small></div>
        <button class="nf-mini" data-ni-history="${i}" style="margin-left:auto">View</button>
      </div>`).join('');
  }

  function updateEnvNote() {
    const note = document.getElementById('ni-env-note');
    const box = document.getElementById('ni-agent-box');
    if (!note) return;
    if (state.env === 'cloud') {
      note.innerHTML = 'Runs on the remote scanning backend. Analyzes cloud-side targets and traffic. Does not see your home network.';
      if (box) box.style.display = 'none';
    } else {
      note.innerHTML = 'Uses the Windows Local Agent on 127.0.0.1. Analyzes your authorized local network. Requires the agent to be connected.';
      if (box) box.style.display = 'block';
    }
  }

  function collectState(root) {
    state.env = root.querySelector('#ni-env').value;
    state.target = root.querySelector('#ni-target').value.trim();
    state.ports = root.querySelector('#ni-ports').value.trim();
    state.duration = Number(root.querySelector('#ni-duration').value) || 30;
    state.intensity = root.querySelector('#ni-intensity').value;
    state.consent = root.querySelector('#ni-consent').checked;
    state.agentUrl = root.querySelector('#ni-agent-url') ? root.querySelector('#ni-agent-url').value.trim() : state.agentUrl;
    state.agentToken = root.querySelector('#ni-agent-token') ? root.querySelector('#ni-agent-token').value.trim() : state.agentToken;
    MODULES.forEach((m) => {
      const cb = root.querySelector(`[data-ni-module="${m.id}"]`);
      if (cb) state.modules[m.id] = cb.checked;
    });
    saveState(state);
  }

  function setProgress(pct, text) {
    const bar = document.getElementById('ni-progress-bar');
    const t = document.getElementById('ni-progress-text');
    if (bar) bar.style.width = pct + '%';
    if (t) t.textContent = (text || (pct + '%'));
  }

  function setStatus(msg, tone) {
    const el = document.getElementById('ni-status');
    if (el) el.textContent = msg;
    const rs = document.getElementById('ni-run-state');
    if (rs) { rs.textContent = tone || 'RUNNING'; }
  }

  async function runCloud(payload) {
    const created = await NF.api('network', { method: 'POST', body: payload });
    // The built-in cloud scan answers in a single response; a separate scanner service returns a job id.
    if (created && created.status === 'completed' && created.result) {
      setProgress(100, 'done');
      return created.result;
    }
    if (!created || !created.jobId) throw new Error('No job id returned by cloud scanner.');
    currentJob = created.jobId;
    // poll
    return await new Promise((resolve, reject) => {
      const tick = async () => {
        try {
          const s = await NF.api('network' + NF.qs({ id: currentJob }));
          setProgress(s.progress || 0, (s.status || 'running') + ' ' + (s.progress || 0) + '%');
          if (s.status === 'completed') { resolve(s.result); return; }
          if (s.status === 'failed' || s.status === 'cancelled') { reject(new Error(s.error || 'Scan ' + s.status)); return; }
          pollTimer = setTimeout(tick, 1200);
        } catch (e) { reject(e); }
      };
      tick();
    });
  }

  function agentBase() { return (state.agentUrl || LOCAL_AGENT_DEFAULT).replace(/\/$/, ''); }

  async function agentHealth() {
    const r = await fetch(agentBase() + '/health', { cache: 'no-store' });
    const h = await r.json();
    if (!r.ok) throw new Error(h.error || ('HTTP ' + r.status));
    return h;
  }

  async function checkAgent() {
    const el = document.getElementById('ni-agent-health');
    if (el) el.textContent = 'Checking agent…';
    try {
      const h = await agentHealth();
      const yes = t('installed');
      const no = t('missing');
      if (el) {
        el.innerHTML = '<b>' + NF.esc(t('Agent is running.')) + '</b><br>' +
          'Nmap: ' + (h.nmap ? yes : no) + '<br>' +
          'Wireshark / TShark: ' + (h.tshark ? yes : no) +
          ((h.nmap && h.tshark) ? '' : '<br>' + NF.esc(t('Install Nmap and Wireshark with the Windows installer (local-agent/install.ps1).')));
      }
      return h;
    } catch (e) {
      if (el) el.innerHTML = NF.esc(t('Local agent is not reachable. Install and start it on this PC.')) + '<br><small>' + NF.esc(e.message || String(e)) + '</small>';
      return null;
    }
  }

  async function runLocal(payload) {
    const base = agentBase();
    const token = state.agentToken || '';
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-NETFORGE-Token'] = token;
    let r;
    try {
      r = await fetch(base + '/scan', { method: 'POST', headers, body: JSON.stringify(payload) });
    } catch (_) {
      throw new Error(t('Local agent is not reachable. Install and start it on this PC.'));
    }
    const created = await r.json();
    if (!r.ok || !created.jobId) throw new Error(created.error || 'Local agent did not accept the scan.');
    currentJob = created.jobId;
    return await new Promise((resolve, reject) => {
      const tick = async () => {
        try {
          const rr = await fetch(base + '/jobs/' + encodeURIComponent(currentJob), { headers });
          const s = await rr.json();
          if (!rr.ok) { reject(new Error(s.error || 'Agent error')); return; }
          setProgress(s.progress || 0, (s.status || 'running') + ' ' + (s.progress || 0) + '%');
          if (s.status === 'completed') { resolve(s.result); return; }
          if (s.status === 'failed' || s.status === 'cancelled') { reject(new Error(s.error || 'Scan ' + s.status)); return; }
          pollTimer = setTimeout(tick, 1200);
        } catch (e) { reject(e); }
      };
      tick();
    });
  }

  async function startScan(root) {
    collectState(root);
    if (running) return;
    if (!state.consent) { setStatus('Consent is required before scanning.', 'ERROR'); return; }
    const mods = selectedModules();
    if (!mods.length) { setStatus('Select at least one module.', 'ERROR'); return; }
    if (state.env === 'local' && !state.target && !mods.includes('discovery')) {
      // allow discovery-only without target
    }
    running = true;
    document.getElementById('ni-start').disabled = true;
    document.getElementById('ni-stop').disabled = false;
    document.getElementById('ni-result-state').textContent = 'RUNNING';
    setProgress(5, 'starting');
    setStatus('Starting ' + state.env + ' scan…', 'RUNNING');

    const payload = {
      environment: state.env,
      modules: mods,
      target: state.target,
      ports: state.ports,
      duration: state.duration,
      intensity: state.intensity,
      consent: true,
    };

    try {
      const result = state.env === 'cloud' ? await runCloud(payload) : await runLocal(payload);
      const ok = !!(result && result.ok !== false);
      const summary = (result && result.summary) ? result.summary : (mods.join(', ') + ' complete');
      state.history.unshift({ env: state.env, modules: mods.slice(), target: state.target, ts: new Date().toISOString(), ok, summary, result });
      state.history = state.history.slice(0, 20);
      saveState(state);
      const resEl = document.getElementById('ni-results');
      if (resEl) resEl.innerHTML = renderResult(result);
      document.getElementById('ni-result-state').textContent = ok ? 'COMPLETE' : 'ERROR';
      NF.last = { slug: 'network', name: 'Network Intelligence', data: result, values: payload, html: '', at: new Date().toISOString(), source: state.env + ' scanner' };
      setStatus(ok ? 'Scan completed.' : 'Scan finished with errors.', ok ? 'COMPLETE' : 'ERROR');
      setProgress(100, 'done');
      const histEl = document.getElementById('ni-history');
      if (histEl) histEl.innerHTML = renderHistory();
    } catch (e) {
      setStatus('Scan failed: ' + (e.message || e), 'ERROR');
      document.getElementById('ni-result-state').textContent = 'ERROR';
      const resEl = document.getElementById('ni-results');
      if (resEl) resEl.innerHTML = ui.error(e);
      setProgress(0, 'failed');
    } finally {
      running = false;
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      currentJob = null;
      const s = document.getElementById('ni-start'); if (s) s.disabled = false;
      const st = document.getElementById('ni-stop'); if (st) st.disabled = true;
    }
  }

  function renderResult(result) {
    if (!result) return '<div class="nf-empty">No result data.</div>';
    let html = '';
    if (result.environment) html += '<div class="nf-strip">' + ui.badge(result.environment, 'info') + ui.pill('duration ' + (result.durationSec || '—') + 's', 'muted') + '</div>';
    if (result.modules && typeof result.modules === 'object') {
      for (const [mod, data] of Object.entries(result.modules)) {
        html += ui.sub(mod.toUpperCase(), '');
        html += (typeof data === 'string') ? ui.pre(data) : NF.renderValue(data);
      }
    } else {
      html += NF.renderValue(result);
    }
    if (result.recommendations && Array.isArray(result.recommendations)) {
      html += ui.sub('Recommendations', '');
      html += '<ul style="margin:0 0 0 18px">' + result.recommendations.map((r) => '<li>' + NF.esc(r) + '</li>').join('') + '</ul>';
    }
    if (result.error) html += ui.error({ message: result.error });
    return html || '<div class="nf-empty">No displayable result.</div>';
  }

  function mount(root) {
    // environment
    const envSel = root.querySelector('#ni-env');
    envSel.addEventListener('change', () => { state.env = envSel.value; saveState(state); updateEnvNote(); const b = document.getElementById('ni-agent-box'); if (b) b.style.display = state.env === 'local' ? 'block' : 'none'; });
    updateEnvNote();

    // module checkboxes count
    function refreshCount() {
      const n = selectedModules().length;
      const el = document.getElementById('ni-mod-count');
      if (el) el.textContent = n + ' ' + t('selected');
    }
    root.querySelectorAll('[data-ni-module]').forEach((cb) => cb.addEventListener('change', () => { collectState(root); refreshCount(); }));

    root.querySelector('#ni-select-all').addEventListener('click', () => {
      MODULES.forEach((m) => { state.modules[m.id] = true; });
      root.querySelectorAll('[data-ni-module]').forEach((cb) => cb.checked = true);
      saveState(state); refreshCount();
    });
    root.querySelector('#ni-clear-all').addEventListener('click', () => {
      MODULES.forEach((m) => { state.modules[m.id] = false; });
      root.querySelectorAll('[data-ni-module]').forEach((cb) => cb.checked = false);
      saveState(state); refreshCount();
    });

    const testBtn = root.querySelector('#ni-agent-test');
    if (testBtn) testBtn.addEventListener('click', checkAgent);
    checkAgent().then((h) => {
      if (h && state.env === 'cloud') {
        const note = document.getElementById('ni-env-note');
        if (note) note.innerHTML = 'Local agent detected on this PC. Choose "Local Network Scanner" to run Nmap and TShark here.';
      }
    });

    root.querySelector('#ni-start').addEventListener('click', () => startScan(root));
    root.querySelector('#ni-stop').addEventListener('click', () => {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      running = false;
      setStatus('Stopped by user.', 'IDLE');
      const s = document.getElementById('ni-start'); if (s) s.disabled = false;
      const st = document.getElementById('ni-stop'); if (st) st.disabled = true;
    });
    root.querySelector('#ni-clear').addEventListener('click', () => {
      const resEl = document.getElementById('ni-results');
      if (resEl) resEl.innerHTML = '<div class="nf-empty">No scan results yet.</div>';
      document.getElementById('ni-result-state').textContent = 'NONE';
      setProgress(0, '0%');
    });

    // history view
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ni-history]');
      if (!btn) return;
      const idx = Number(btn.dataset.niHistory);
      const h = state.history[idx];
      if (!h || !h.result) return;
      const resEl = document.getElementById('ni-results');
      if (resEl) resEl.innerHTML = renderResult(h.result);
      document.getElementById('ni-result-state').textContent = 'HISTORY';
      NF.last = { slug: 'network', name: 'Network Intelligence', data: h.result, values: {}, html: '', at: h.ts, source: h.env + ' scanner' };
    });

    // exports
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ni-export]');
      if (!btn || !NF.last || NF.last.slug !== 'network') return;
      const kind = btn.dataset.niExport;
      const title = 'Network Intelligence';
      const data = NF.last.data;
      if (kind === 'json') NF.exportJSON(title, data);
      else if (kind === 'csv') NF.exportCSV(title, data);
      else if (kind === 'txt') NF.exportTXT(title, data);
      else if (kind === 'pdf') NF.exportPDF(title + ' — report', NF.reportHTML(data));
    });
  }

  NF.page({
    slug: 'network',
    title: 'Network Intelligence',
    crumb: 'Network Intelligence',
    eyebrow: 'NETFORGE / NETWORK INTELLIGENCE',
    desc: 'One unified interface for Wi-Fi security audit, network discovery, Nmap, traffic analysis and device monitoring across cloud and local environments.',
    render: pageHTML,
    mount,
  });
})();
