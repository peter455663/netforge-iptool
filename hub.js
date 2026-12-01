'use strict';

/* NETFORGE HUB — frontend module.
   Community feed, project detail, upload form and management. Uses /api/hub. */
(function () {
  if (typeof window === 'undefined') return;
  window.NF = window.NF || {};
  const NF = window.NF;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const api = (path, opts) => fetch(path, opts).then(async (r) => {
    const t = await r.text();
    let j; try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { ok: false, error: t || 'Network error' }; }
    if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, body: j });
    return j;
  });

  const state = { page: 1, sort: 'newest', category: '', q: '', loading: false };

  function renderShell() {
    return `
      <section class="hub">
        <div class="hub-hero">
          <h1>NETFORGE HUB</h1>
          <p class="muted">Community tools, scripts, extensions and templates. Upload your own, vote, comment, report. Every file is validated on upload — no executables, no archives.</p>
        </div>
        <div class="hub-top-actions">
          <button class="btn btn-primary" id="hub-ask-help">+ Ask for help</button>
          <button class="btn" id="hub-report-site">⚠ Report an issue / bug</button>
        </div>
        <div id="hub-help" class="hub-help"></div>
        <div class="hub-stats" id="hub-stats"></div>
        <div class="hub-toolbar">
          <input type="search" id="hub-q" placeholder="Search projects, authors, tags…" />
          <select id="hub-sort">
            <option value="newest">Newest</option>
            <option value="trending">Trending</option>
            <option value="upvotes">Top voted</option>
            <option value="downloads">Most downloaded</option>
            <option value="discussed">Most discussed</option>
          </select>
          <select id="hub-cat"><option value="">All categories</option></select>
          <button class="btn btn-primary" id="hub-new">+ Submit project</button>
        </div>
        <div id="hub-featured" class="hub-featured"></div>
        <div id="hub-feed" class="hub-feed"></div>
        <div id="hub-pager" class="hub-pager"></div>
      </section>`;
  }

  async function loadStats() {
    try {
      const j = await api('/api/hub?action=stats');
      const s = j.stats || {};
      const el = document.getElementById('hub-stats');
      if (el) el.innerHTML = `
        <div class="stat"><b>${s.published || 0}</b><span>projects</span></div>
        <div class="stat"><b>${s.downloads || 0}</b><span>downloads</span></div>
        <div class="stat"><b>${s.comments || 0}</b><span>comments</span></div>
        <div class="stat"><b>${s.votes || 0}</b><span>votes</span></div>`;
    } catch (_) {}
  }

  async function loadHelp() {
    const el = document.getElementById('hub-help');
    if (!el) return;
    try {
      const j = await api('/api/hub?action=help');
      const reqs = j.requests || [];
      el.innerHTML = `
        <div class="hub-help-head"><h3>Help requests</h3><span class="muted">Reddit-style: ask, vote, get answers.</span></div>
        <div id="hub-help-list" class="hub-help-list">
          ${reqs.length ? reqs.map((r) => `
            <article class="hub-help-item" data-id="${esc(r.id)}">
              <div class="hub-help-vote">
                <button class="btn btn-mini" data-help-vote="${esc(r.id)}">▲ ${r.upvotes || 0}</button>
              </div>
              <div class="hub-help-body">
                <h4>${esc(r.title)}</h4>
                <p class="muted">by ${esc(r.nickname)} · ${esc(r.createdAt)}</p>
                <p>${esc(r.body)}</p>
              </div>
            </article>`).join('') : '<p class="muted">No help requests yet. Be the first to ask.</p>'}
        </div>`;
      el.querySelectorAll('[data-help-vote]').forEach((b) => {
        b.onclick = async (e) => {
          e.stopPropagation();
          const id = b.dataset.helpVote;
          try { const r = await api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'help.vote', id }) }); b.textContent = '▲ ' + r.upvotes; } catch (err) { toast(err.message); }
        };
      });
    } catch (_) { el.innerHTML = ''; }
  }

  function openHelpForm() {
    const el = document.getElementById('hub-help');
    if (!el) return;
    el.innerHTML = `
      <div class="hub-help-form">
        <h3>Ask for help</h3>
        <input id="hh-nick" placeholder="Nickname" maxlength="40" />
        <input id="hh-title" placeholder="Title (what you need help with)" maxlength="160" />
        <textarea id="hh-body" placeholder="Describe the problem…" rows="4"></textarea>
        <div class="hub-run-row">
          <button class="btn btn-primary" id="hh-submit">Post request</button>
          <button class="btn" id="hh-cancel">Cancel</button>
        </div>
      </div>`;
    document.getElementById('hh-cancel').onclick = () => loadHelp();
    document.getElementById('hh-submit').onclick = async () => {
      const nick = document.getElementById('hh-nick').value.trim();
      const title = document.getElementById('hh-title').value.trim();
      const body = document.getElementById('hh-body').value.trim();
      try {
        await api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'help.submit', nickname: nick, title, body }) });
        toast('Help request posted.');
        loadHelp();
      } catch (e) { toast(e.message); }
    };
  }

  function openReportForm() {
    const reason = prompt('What are you reporting? (bug / feature / abuse / other)');
    if (!reason) return;
    const kind = ['bug', 'feature', 'abuse', 'other'].includes(reason.toLowerCase()) ? reason.toLowerCase() : 'bug';
    const details = prompt('Describe the issue (optional):') || 'No details provided.';
    const nickname = prompt('Your nickname (optional):') || 'anonymous';
    api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', target: 'site', kind, details, nickname }) })
      .then(() => toast('Report received. A moderator will review it.'))
      .catch((e) => toast(e.message));
  }

  async function loadCategories() {
    try {
      const j = await api('/api/hub?action=categories');
      const sel = document.getElementById('hub-cat');
      if (!sel) return;
      sel.innerHTML = '<option value="">All categories</option>' +
        (j.categories || []).map((c) => `<option value="${esc(c.slug)}">${esc(c.name)} (${c.count})</option>`).join('');
    } catch (_) {}
  }

  function cardHtml(p) {
    const thumb = p.thumbnail ? `<img class="hub-thumb" src="${esc(p.thumbnail)}" alt="" loading="lazy" />` : `<div class="hub-thumb hub-thumb-empty">${esc((p.title || '?').slice(0, 1).toUpperCase())}</div>`;
    return `<article class="hub-card" data-slug="${esc(p.slug)}">
      ${thumb}
      <div class="hub-card-body">
        <h3>${esc(p.title)} ${p.runtimeEnabled ? '<span class="hub-badge-run" title="Runs in the sandbox after you enable it">RUNNABLE</span>' : ''}</h3>
        <p class="muted">${esc(p.summary || '')}</p>
        <div class="hub-meta">
          <span>by ${esc(p.author)}</span>
          <span>${esc(p.language)}</span>
          <span>v${esc(p.version)}</span>
          ${p.category ? `<span>${esc(p.category.name)}</span>` : ''}
        </div>
        <div class="hub-stats-row">
          <span>▲ ${p.upvotes}</span>
          <span>↓ ${p.downloads}</span>
          <span>💬 ${p.comments}</span>
          <span>👁 ${p.views}</span>
        </div>
      </div>
    </article>`;
  }

  async function loadFeed() {
    const feed = document.getElementById('hub-feed');
    if (!feed) return;
    feed.innerHTML = '<div class="muted">Loading…</div>';
    state.loading = true;
    try {
      const params = new URLSearchParams();
      params.set('page', state.page);
      params.set('sort', state.sort);
      if (state.category) params.set('category', state.category);
      if (state.q) params.set('q', state.q);
      const j = await api('/api/hub?' + params.toString());
      const projects = j.projects || [];
      if (!projects.length) {
        feed.innerHTML = '<div class="muted">No projects found. Be the first to submit one.</div>';
      } else {
        feed.innerHTML = projects.map(cardHtml).join('');
      }
      const pager = document.getElementById('hub-pager');
      if (pager) {
        const total = j.total || projects.length;
        const pages = Math.ceil(total / (j.limit || 12));
        pager.innerHTML = pages > 1
          ? `<button ${state.page <= 1 ? 'disabled' : ''} data-dir="-1">Prev</button><span>Page ${state.page} / ${pages}</span><button ${state.page >= pages ? 'disabled' : ''} data-dir="1">Next</button>`
          : '';
      }
      const featured = document.getElementById('hub-featured');
      if (featured && Array.isArray(j.featured) && j.featured.length) {
        featured.innerHTML = '<h3>Featured</h3><div class="hub-featured-grid">' + j.featured.map(cardHtml).join('') + '</div>';
      } else if (featured) {
        featured.innerHTML = '';
      }
    } catch (e) {
      feed.innerHTML = '<div class="muted">Could not load feed: ' + esc(e.message) + '</div>';
    } finally {
      state.loading = false;
    }
  }

  function bindShellEvents() {
    const q = document.getElementById('hub-q');
    if (q) q.addEventListener('input', () => { state.q = q.value.trim(); state.page = 1; clearTimeout(q._t); q._t = setTimeout(loadFeed, 300); });
    const sort = document.getElementById('hub-sort');
    if (sort) sort.addEventListener('change', () => { state.sort = sort.value; state.page = 1; loadFeed(); });
    const cat = document.getElementById('hub-cat');
    if (cat) cat.addEventListener('change', () => { state.category = cat.value; state.page = 1; loadFeed(); });
    const newBtn = document.getElementById('hub-new');
    if (newBtn) newBtn.addEventListener('click', () => openSubmit());
    const askBtn = document.getElementById('hub-ask-help');
    if (askBtn) askBtn.addEventListener('click', () => openHelpForm());
    const repBtn = document.getElementById('hub-report-site');
    if (repBtn) repBtn.addEventListener('click', () => openReportForm());
    const pager = document.getElementById('hub-pager');
    if (pager) pager.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dir]');
      if (!b) return;
      state.page += Number(b.dataset.dir);
      if (state.page < 1) state.page = 1;
      loadFeed();
    });
    const feed = document.getElementById('hub-feed');
    if (feed) feed.addEventListener('click', (e) => {
      const card = e.target.closest('.hub-card');
      if (card) { openProject(card.dataset.slug); }
    });
    const featured = document.getElementById('hub-featured');
    if (featured) featured.addEventListener('click', (e) => {
      const card = e.target.closest('.hub-card');
      if (card) { openProject(card.dataset.slug); }
    });
  }

  async function openProject(slug) {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = '<div class="muted">Loading project…</div>';
    try {
      const j = await api('/api/hub?action=project&slug=' + encodeURIComponent(slug));
      const p = j.project;
      const files = (p.files || []).map((f) => `<li><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted">(${Math.round(f.size / 1024)} KB)</span></li>`).join('');
      const shots = (p.screenshots || []).map((f) => `<img src="${esc(f.preview)}" alt="${esc(f.name)}" loading="lazy" />`).join('');
      const comments = (p.comments || []).map((c) => `<div class="hub-comment"><b>${esc(c.nickname)}</b> <span class="muted">${esc(c.createdAt)}</span><p>${esc(c.body)}</p></div>`).join('');
      app.innerHTML = `
        <section class="hub-project">
          <button class="btn" id="hub-back">← Back to HUB</button>
          <h1>${esc(p.title)}</h1>
          <p class="muted">by ${esc(p.author)} · v${esc(p.version)} · ${esc(p.language)} · ${esc((p.category && p.category.name) || '')}</p>
          <div class="hub-stats-row">
            <span>▲ ${p.upvotes}</span><span>↓ ${p.downloads}</span><span>💬 ${p.comments}</span><span>👁 ${p.views}</span>
          </div>
          ${p.repo ? `<p><a href="${esc(p.repo)}" target="_blank" rel="noopener">Repository</a></p>` : ''}
          <div class="hub-section"><h3>Description</h3><pre class="hub-desc">${esc(p.description)}</pre></div>
          ${p.runtime && p.runtime.enabled ? `<div class="hub-section hub-run">
            <h3>Run in your browser</h3>
            <p class="muted">This project includes an HTML app. It opens in an isolated sandbox, on this page, and only after you choose to enable it — like a browser extension. It cannot read your NETFORGE data, cookies or saved tools.</p>
            <div class="hub-run-row">
              <button class="btn btn-primary" id="hub-run-app">▶ ${NF.ext && NF.ext.isInstalled(p.slug) ? 'Open app' : 'Enable & run'}</button>
              <button class="btn" id="hub-add-app">${NF.ext && NF.ext.isInstalled(p.slug) ? 'Installed ✓' : '+ Add to my extensions'}</button>
              <span class="muted">${esc(p.runtime.entry.name)} · ${Math.round((p.runtime.entry.size || 0) / 1024)} KB</span>
            </div>
          </div>` : ''}
          ${files ? `<div class="hub-section"><h3>Files</h3><ul class="hub-files">${files}</ul></div>` : ''}
          ${shots ? `<div class="hub-section"><h3>Screenshots</h3><div class="hub-shots">${shots}</div></div>` : ''}
          ${p.tags && p.tags.length ? `<div class="hub-section"><h3>Tags</h3><p>${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}</p></div>` : ''}
          <div class="hub-section">
            <h3>Vote</h3>
            <button class="btn" id="hub-vote">▲ Upvote</button>
            <button class="btn" id="hub-download-first" ${p.files && p.files.length ? '' : 'disabled'}>↓ Download first file</button>
          </div>
          <div class="hub-section">
            <h3>Comments</h3>
            <div id="hub-comments">${comments || '<p class="muted">No comments yet.</p>'}</div>
            <div class="hub-comment-form">
              <input id="hub-c-nick" placeholder="Nickname" maxlength="40" />
              <select id="hub-c-kind"><option value="comment">Comment</option><option value="feedback">Feedback</option><option value="bug">Bug</option><option value="feature">Feature request</option></select>
              <textarea id="hub-c-body" placeholder="Write a comment…" rows="3"></textarea>
              <button class="btn btn-primary" id="hub-c-submit">Post comment</button>
            </div>
          </div>
          <div class="hub-section">
            <button class="btn" id="hub-report">Report this project</button>
          </div>
        </section>`;
      document.getElementById('hub-back').onclick = () => NF.navigate('hub');
      document.getElementById('hub-vote').onclick = async () => {
        try { const r = await api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'vote', slug }) }); toast('Voted. Total: ' + r.upvotes); } catch (e) { toast(e.message); }
      };
      const firstFile = (p.files || [])[0];
      const dlBtn = document.getElementById('hub-download-first');
      if (dlBtn && firstFile) dlBtn.onclick = async () => {
        try {
          const r = await api('/api/hub?action=download&id=' + encodeURIComponent(firstFile.id));
          window.open(r.url, '_blank', 'noopener');
        } catch (e) { toast(e.message); }
      };
      document.getElementById('hub-c-submit').onclick = async () => {
        const nick = document.getElementById('hub-c-nick').value.trim();
        const body = document.getElementById('hub-c-body').value.trim();
        const kind = document.getElementById('hub-c-kind').value;
        try {
          const r = await api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'comment', slug, nickname: nick, body, kind }) });
          toast(r.pendingReview ? 'Comment sent for review.' : 'Comment posted.');
          openProject(slug);
        } catch (e) { toast(e.message); }
      };
      const runBtn = document.getElementById('hub-run-app');
      if (runBtn) runBtn.onclick = () => {
        if (!NF.ext) { toast('The extension runner has not loaded. Reload the page.'); return; }
        NF.ext.open(p);
      };
      const addBtn = document.getElementById('hub-add-app');
      if (addBtn) addBtn.onclick = () => {
        if (!NF.ext) { toast('The extension runner has not loaded. Reload the page.'); return; }
        try {
          if (NF.ext.isInstalled(p.slug)) { NF.ext.remove(p.slug); toast('Removed from your extensions.'); }
          else { NF.ext.install(p); toast('Added. It still only runs when you open it.'); }
          openProject(p.slug);
        } catch (err) { toast(err.message); }
      };
      document.getElementById('hub-report').onclick = async () => {
        const reason = prompt('Reason: malware, stolen, spam, broken, inappropriate, other');
        if (!reason) return;
        try { await api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', target: 'project', slug, reason }) }); toast('Report received.'); } catch (e) { toast(e.message); }
      };
      api('/api/hub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'view', slug }) }).catch(() => {});
    } catch (e) {
      app.innerHTML = '<div class="muted">Could not load project: ' + esc(e.message) + '</div>';
    }
  }

  function openSubmit() {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = `
      <section class="hub-submit">
        <button class="btn" id="hub-back2">← Back to HUB</button>
        <h1>Submit a project</h1>
        <p class="muted">Share a tool, script, extension or template. Files are validated on upload; executables and archives are rejected. Keep your editing token — it is shown only once.</p>
        <div class="notice">Attach a self-contained <b>.html</b> file (up to 512 KB) and the project becomes a <b>runnable community app</b>: visitors can enable it and run it inside an isolated sandbox on this site. Every app is reviewed before it can run.</div>
        <form id="hub-form">
          <label>Nickname<input name="nickname" required minlength="2" maxlength="40" /></label>
          <label>Title<input name="title" required minlength="3" maxlength="120" /></label>
          <label>Summary<input name="summary" maxlength="320" /></label>
          <label>Description<textarea name="description" required minlength="20" rows="6"></textarea></label>
          <label>Version<input name="version" value="1.0.0" /></label>
          <label>Language<select name="language">${['python','powershell','bash','javascript','typescript','html','css','json','markdown','text','yaml','sql','other'].map((l) => `<option>${l}</option>`).join('')}</select></label>
          <label>License<select name="license">${['MIT','Apache-2.0','GPL-3.0','BSD-3-Clause','MPL-2.0','Unlicense','CC-BY-4.0','unspecified'].map((l) => `<option>${l}</option>`).join('')}</select></label>
          <label>Category<select name="category" id="hub-form-cat"></select></label>
          <label>Repository (https, optional)<input name="repo" type="url" /></label>
          <label>Tags (comma separated)<input name="tags" /></label>
          <label>Changelog<textarea name="changelog" rows="3"></textarea></label>
          <label>Files<input name="files" type="file" multiple /></label>
          <div id="hub-form-status" class="muted"></div>
          <button class="btn btn-primary" type="submit">Submit</button>
        </form>
      </section>`;
    document.getElementById('hub-back2').onclick = () => NF.navigate('hub');
    api('/api/hub?action=categories').then((j) => {
      const sel = document.getElementById('hub-form-cat');
      if (sel) sel.innerHTML = (j.categories || []).map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join('');
    }).catch(() => {});
    document.getElementById('hub-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const fd = new FormData(form);
      const files = Array.from(form.querySelector('input[name=files]').files || []);
      const filePayloads = [];
      for (const f of files) {
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1] || '');
          r.onerror = reject;
          r.readAsDataURL(f);
        });
        filePayloads.push({ name: f.name, data: b64, kind: 'file' });
      }
      const status = document.getElementById('hub-form-status');
      status.textContent = 'Submitting…';
      try {
        const r = await api('/api/hub', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'submit',
            nickname: fd.get('nickname'),
            title: fd.get('title'),
            summary: fd.get('summary'),
            description: fd.get('description'),
            version: fd.get('version'),
            language: fd.get('language'),
            license: fd.get('license'),
            category: fd.get('category'),
            repo: fd.get('repo'),
            tags: fd.get('tags'),
            changelog: fd.get('changelog'),
            files: filePayloads,
          }),
        });
        status.textContent = r.message + ' Editing token: ' + r.editToken;
        alert('Keep this editing token safe — it is shown only once:\n\n' + r.editToken);
      } catch (err) {
        status.textContent = 'Error: ' + err.message;
      }
    });
  }

  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove('show'), 3000);
  }

  function renderHub() {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = renderShell();
    bindShellEvents();
    loadStats();
    loadCategories();
    loadHelp();
    loadFeed();
  }

  NF.pages = NF.pages || {};
  NF.pages.hub = renderHub;
  NF.navigate = NF.navigate || function (name) {
    if (NF.pages && NF.pages[name]) { NF.pages[name](); return; }
    if (window.location.hash !== '#' + name) window.location.hash = '#' + name;
  };

  // Auto-render when hash matches
  function onHash() {
    const h = (window.location.hash || '').replace('#', '');
    if (h === 'hub' && NF.pages.hub) NF.pages.hub();
  }
  window.addEventListener('hashchange', onHash);
  if ((window.location.hash || '').replace('#', '') === 'hub') setTimeout(onHash, 0);
})();
