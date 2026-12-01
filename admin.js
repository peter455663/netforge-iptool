'use strict';

(function () {
  if (typeof window === 'undefined') return;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  try { if (localStorage.getItem('nf-light') === '1') document.body.classList.add('light'); else document.body.classList.remove('light'); } catch (_) {}
  const tb = document.getElementById('sc-theme');
  if (tb) tb.addEventListener('click', () => { document.body.classList.toggle('light'); try { localStorage.setItem('nf-light', document.body.classList.contains('light') ? '1' : '0'); } catch (_) {} });
  let csrf = '';
  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 0);
  }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (opts.method && opts.method !== 'GET' && csrf) opts.headers['X-NF-CSRF'] = csrf;
    const r = await fetch(path, opts);
    const t = await r.text();
    let j; try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { ok: false, error: t }; }
    if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, body: j });
    return j;
  }

  async function checkSession() {
    try {
      const j = await api('/api/admin?action=session');
      csrf = j.csrf || '';
      $('sc-user').textContent = (j.user && j.user.username) || '';
      $('sc-login').classList.add('hidden');
      $('sc-panel').classList.remove('hidden');
      loadTab('dashboard');
    } catch (_) {
      $('sc-login').classList.remove('hidden');
      $('sc-panel').classList.add('hidden');
    }
  }

  $('sc-signin').addEventListener('click', async () => {
    const err = $('sc-login-err');
    err.textContent = '';
    try {
      const j = await api('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'login',
          username: $('sc-username').value.trim(),
          password: $('sc-password').value,
          code: $('sc-code').value.trim(),
        }),
      });
      csrf = j.csrf || '';
      $('sc-user').textContent = $('sc-username').value.trim();
      $('sc-login').classList.add('hidden');
      $('sc-panel').classList.remove('hidden');
      loadTab('dashboard');
    } catch (e) {
      err.textContent = e.message;
    }
  });

  $('sc-logout').addEventListener('click', async () => {
    try { await api('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'logout' }) }); } catch (_) {}
    location.reload();
  });

  const tabs = document.querySelectorAll('.sc-tab');
  tabs.forEach((t) => t.addEventListener('click', () => {
    tabs.forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    loadTab(t.dataset.tab);
  }));

  async function loadTab(name) {
    const c = $('sc-content');
    c.innerHTML = '<p class="muted">Loading…</p>';
    try {
      if (name === 'dashboard') await renderDashboard(c);
      else if (name === 'projects') await renderProjects(c);
      else if (name === 'comments') await renderComments(c);
      else if (name === 'reports') await renderReports(c);
      else if (name === 'analytics') await renderAnalytics(c);
      else if (name === 'security') await renderSecurity(c);
      else if (name === 'settings') await renderSettings(c);
    } catch (e) {
      c.innerHTML = '<p class="muted">Error: ' + esc(e.message) + '</p>';
    }
  }

  async function renderDashboard(c) {
    const j = await api('/api/admin?action=dashboard');
    const s = j.stats || {};
    c.innerHTML = `
      <div class="sc-grid">
        <div class="sc-stat"><b>${s.published || 0}</b><span>Published</span></div>
        <div class="sc-stat"><b>${s.pending || 0}</b><span>Pending</span></div>
        <div class="sc-stat"><b>${s.comments || 0}</b><span>Comments</span></div>
        <div class="sc-stat"><b>${s.openReports || 0}</b><span>Open reports</span></div>
        <div class="sc-stat"><b>${s.downloads || 0}</b><span>Downloads</span></div>
        <div class="sc-stat"><b>${s.views || 0}</b><span>Project views</span></div>
        <div class="sc-stat"><b>${s.pageViews || 0}</b><span>Page views (visits)</span></div>
      </div>
      <p class="muted" style="margin:8px 0 0">Page views count site-wide visits. NETFORGE does not store IPs, cookies or fingerprints, so unique visitors are not tracked (privacy).</p>
      <div class="sc-row" style="margin-top:10px"><button class="sc-btn secondary" id="sc-dl-stats">Download stats (JSON)</button></div>
      <div class="sc-card">
        <h3>Recent projects</h3>
        <table class="sc-table"><thead><tr><th>Title</th><th>Author</th><th>Status</th><th>Views</th></tr></thead>
        <tbody>${(j.recentProjects || []).map((p) => `<tr><td>${esc(p.title)}</td><td>${esc(p.author)}</td><td>${esc(p.status)}</td><td>${p.views}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="sc-card">
        <h3>Recent comments</h3>
        <table class="sc-table"><thead><tr><th>Nickname</th><th>Body</th><th>When</th></tr></thead>
        <tbody>${(j.activity || []).map((a) => `<tr><td>${esc(a.nickname)}</td><td>${esc((a.body || '').slice(0, 80))}</td><td>${esc(a.createdAt)}</td></tr>`).join('')}</tbody></table>
      </div>`;
    const dlBtn = document.getElementById('sc-dl-stats');
    if (dlBtn) dlBtn.onclick = () => downloadBlob('netforge-dashboard.json', JSON.stringify(j, null, 2), 'application/json');
  }

  async function renderProjects(c) {
    const j = await api('/api/admin?action=projects&limit=50');
    c.innerHTML = `
      <div class="sc-card">
        <div class="sc-row" style="margin-bottom:10px">
          <input class="sc-input" id="sc-pq" placeholder="Search…" />
          <select class="sc-input" id="sc-pstatus"><option value="">All</option><option value="pending">Pending</option><option value="published">Published</option><option value="rejected">Rejected</option><option value="removed">Removed</option></select>
          <button class="sc-btn" id="sc-psearch">Search</button>
        </div>
        <table class="sc-table"><thead><tr><th>Title</th><th>Author</th><th>Status</th><th>Sandbox</th><th>Views</th><th>Downloads</th><th>Actions</th></tr></thead>
        <tbody id="sc-ptbody">${(j.projects || []).map(projectRow).join('')}</tbody></table>
      </div>`;
    document.getElementById('sc-psearch').onclick = async () => {
      const q = document.getElementById('sc-pq').value.trim();
      const status = document.getElementById('sc-pstatus').value;
      const r = await api('/api/admin?action=projects&limit=50&q=' + encodeURIComponent(q) + '&status=' + encodeURIComponent(status));
      document.getElementById('sc-ptbody').innerHTML = (r.projects || []).map(projectRow).join('');
      bindProjectActions();
    };
    bindProjectActions();
  }

  function projectRow(p) {
    return `<tr data-id="${esc(p.id)}">
      <td>${esc(p.title)}</td>
      <td>${esc(p.author)}</td>
      <td>${esc(p.status)}</td>
      <td>${p.runtimeEnabled ? 'runnable' : '—'}</td>
      <td>${p.views}</td>
      <td>${p.downloads}</td>
      <td class="sc-row">
        <button class="sc-btn secondary" data-act="publish" data-id="${esc(p.id)}">Publish</button>
        <button class="sc-btn secondary" data-act="reject" data-id="${esc(p.id)}">Reject</button>
        <button class="sc-btn secondary" data-act="runtime" data-run="${p.runtimeEnabled ? '0' : '1'}" data-id="${esc(p.id)}">${p.runtimeEnabled ? 'Disable sandbox' : 'Enable sandbox'}</button>
        <button class="sc-btn secondary" data-act="remove" data-id="${esc(p.id)}">Remove</button>
      </td>
    </tr>`;
  }

  function bindProjectActions() {
    document.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const act = btn.dataset.act;
        const status = act === 'publish' ? 'published' : act === 'reject' ? 'rejected' : 'removed';
        try {
          const body = act === 'runtime'
            ? { action: 'project.moderate', id, runtime: btn.dataset.run === '1' }
            : { action: 'project.moderate', id, status };
          await api('/api/admin', { method: 'POST', body: JSON.stringify(body) });
          await loadTab('projects');
        } catch (e) { alert(e.message); }
      };
    });
  }

  async function renderComments(c) {
    const j = await api('/api/admin?action=comments&limit=40');
    c.innerHTML = `<div class="sc-card"><table class="sc-table"><thead><tr><th>Nickname</th><th>Body</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${(j.comments || []).map((cm) => `<tr>
        <td>${esc(cm.nickname)}</td><td>${esc((cm.body || '').slice(0, 120))}</td><td>${esc(cm.status)}</td>
        <td class="sc-row">
          <button class="sc-btn secondary" data-cact="published" data-cid="${esc(cm.id)}">Publish</button>
          <button class="sc-btn secondary" data-cact="hidden" data-cid="${esc(cm.id)}">Hide</button>
          <button class="sc-btn secondary" data-cact="removed" data-cid="${esc(cm.id)}">Remove</button>
        </td></tr>`).join('')}</tbody></table></div>`;
    document.querySelectorAll('[data-cact]').forEach((btn) => {
      btn.onclick = async () => {
        try { await api('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'comment.moderate', id: btn.dataset.cid, status: btn.dataset.cact }) }); await loadTab('comments'); } catch (e) { alert(e.message); }
      };
    });
  }

  async function renderReports(c) {
    const j = await api('/api/admin?action=reports');
    c.innerHTML = `
      <div class="sc-card"><h3>Project reports</h3>
        <table class="sc-table"><thead><tr><th>Project</th><th>Reason</th><th>Details</th><th>Actions</th></tr></thead>
        <tbody>${(j.projectReports || []).map((r) => `<tr>
          <td>${esc((r.project && r.project.title) || r.project_id)}</td>
          <td>${esc(r.reason)}</td>
          <td>${esc((r.details || '').slice(0, 80))}</td>
          <td class="sc-row">
            <button class="sc-btn secondary" data-rkind="project" data-rid="${esc(r.id)}" data-rstatus="resolved">Resolve</button>
            <button class="sc-btn secondary" data-rkind="project" data-rid="${esc(r.id)}" data-rstatus="dismissed">Dismiss</button>
          </td></tr>`).join('')}</tbody></table></div>
      <div class="sc-card"><h3>Comment reports</h3>
        <table class="sc-table"><thead><tr><th>Comment</th><th>Reason</th><th>Details</th><th>Actions</th></tr></thead>
        <tbody>${(j.commentReports || []).map((r) => `<tr>
          <td>${esc((r.comment && (r.comment.body || '').slice(0, 60)) || r.comment_id)}</td>
          <td>${esc(r.reason)}</td>
          <td>${esc((r.details || '').slice(0, 80))}</td>
          <td class="sc-row">
            <button class="sc-btn secondary" data-rkind="comment" data-rid="${esc(r.id)}" data-rstatus="resolved">Resolve</button>
            <button class="sc-btn secondary" data-rkind="comment" data-rid="${esc(r.id)}" data-rstatus="dismissed">Dismiss</button>
          </td></tr>`).join('')}</tbody></table></div>
      <div class="sc-card"><h3>Site / bug reports</h3>
        <table class="sc-table"><thead><tr><th>Nickname</th><th>Kind</th><th>Details</th><th>Actions</th></tr></thead>
        <tbody>${(j.siteReports || []).map((r) => `<tr>
          <td>${esc(r.nickname)}</td>
          <td>${esc(r.kind)}</td>
          <td>${esc((r.details || '').slice(0, 120))}</td>
          <td class="sc-row">
            <button class="sc-btn secondary" data-rkind="site" data-rid="${esc(r.id)}" data-rstatus="resolved">Resolve</button>
            <button class="sc-btn secondary" data-rkind="site" data-rid="${esc(r.id)}" data-rstatus="dismissed">Dismiss</button>
          </td></tr>`).join('')}</tbody></table></div>`;
    document.querySelectorAll('[data-rid]').forEach((btn) => {
      btn.onclick = async () => {
        try { await api('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'report.resolve', kind: btn.dataset.rkind, id: btn.dataset.rid, status: btn.dataset.rstatus }) }); await loadTab('reports'); } catch (e) { alert(e.message); }
      };
    });
  }

  async function renderAnalytics(c) {
    const j = await api('/api/admin?action=analytics&range=30d');
    c.innerHTML = `
      <div class="sc-row" style="margin-bottom:10px"><button class="sc-btn secondary" id="sc-dl-analytics">Download analytics (JSON)</button></div>
      <div class="sc-card">
        <h3>Daily totals (30d)</h3>
        <table class="sc-table"><thead><tr><th>Date</th><th>Views</th><th>Events</th></tr></thead>
        <tbody>${(j.daily || []).map((d) => `<tr><td>${esc(d.day || d.date)}</td><td>${d.views || 0}</td><td>${d.events || 0}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="sc-card">
        <h3>Top tools</h3>
        <table class="sc-table"><thead><tr><th>Tool</th><th>Total</th></tr></thead>
        <tbody>${((j.top && j.top.tools) || []).map((t) => `<tr><td>${esc(t.dimension)}</td><td>${t.total}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="sc-card">
        <h3>Top pages</h3>
        <table class="sc-table"><thead><tr><th>Page</th><th>Total</th></tr></thead>
        <tbody>${((j.top && j.top.pages) || []).map((p) => `<tr><td>${esc(p.dimension)}</td><td>${p.total}</td></tr>`).join('')}</tbody></table>
      </div>`;
    const alBtn = document.getElementById('sc-dl-analytics');
    if (alBtn) alBtn.onclick = () => downloadBlob('netforge-analytics.json', JSON.stringify(j, null, 2), 'application/json');
  }

  async function renderSecurity(c) {
    const j = await api('/api/admin?action=security');
    c.innerHTML = `
      <div class="sc-card"><h3>Login attempts</h3>
        <table class="sc-table"><thead><tr><th>When</th><th>OK</th><th>Reason</th></tr></thead>
        <tbody>${(j.attempts || []).map((a) => `<tr><td>${esc(a.created_at)}</td><td>${a.ok ? '✓' : '✗'}</td><td>${esc(a.reason)}</td></tr>`).join('')}</tbody></table></div>
      <div class="sc-card"><h3>Audit log</h3>
        <table class="sc-table"><thead><tr><th>When</th><th>Action</th><th>Target</th></tr></thead>
        <tbody>${(j.audit || []).map((a) => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.action)}</td><td>${esc(a.target_type || '')} ${esc(a.target_id || '')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  async function renderSettings(c) {
    const j = await api('/api/admin?action=settings');
    const settings = j.settings || [];
    c.innerHTML = `
      <div class="sc-card">
        <h3>Platform settings</h3>
        <table class="sc-table"><thead><tr><th>Key</th><th>Value</th></tr></thead>
        <tbody>${settings.map((s) => `<tr><td>${esc(s.key)}</td><td><pre style="margin:0;max-width:600px;overflow:auto">${esc(JSON.stringify(s.value))}</pre></td></tr>`).join('')}</tbody></table>
      </div>
      <div class="sc-card">
        <h3>Update a setting</h3>
        <div class="sc-row">
          <select class="sc-input" id="sc-skey">
            <option value="moderation_mode">moderation_mode</option>
            <option value="comment_moderation">comment_moderation</option>
            <option value="max_upload_bytes">max_upload_bytes</option>
            <option value="max_project_files">max_project_files</option>
          </select>
          <input class="sc-input" id="sc-sval" placeholder="value" />
          <button class="sc-btn" id="sc-sbtn">Save</button>
        </div>
      </div>`;
    document.getElementById('sc-sbtn').onclick = async () => {
      const key = document.getElementById('sc-skey').value;
      let val = document.getElementById('sc-sval').value;
      if (val === 'true') val = true;
      if (val === 'false') val = false;
      if (/^\d+$/.test(val)) val = Number(val);
      if (key.endsWith('_mode')) val = String(val);
      try {
        await api('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'settings.update', settings: { [key]: val } }) });
        alert('Saved.');
        loadTab('settings');
      } catch (e) { alert(e.message); }
    };
  }

  checkSession();
})();
