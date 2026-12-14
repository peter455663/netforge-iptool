'use strict';

/* NETFORGE community apps — the extension runtime.
   A project that ships a single HTML file can run inside the site, but only for
   a visitor who explicitly enables it. Installed apps live in localStorage and
   nothing is downloaded or executed until the app is opened. Every app runs in
   a sandboxed iframe with no same-origin access, so it cannot read NETFORGE
   data, cookies, storage of this site, or the surrounding page. */
(function () {
  if (typeof window === 'undefined') return;
  window.NF = window.NF || {};
  const NF = window.NF;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const api = (path, opts) => fetch(path, opts).then(async (r) => {
    const t = await r.text();
    let j;
    try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { ok: false, error: t || 'Network error' }; }
    if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, body: j });
    return j;
  });

  const STORE = 'nf-ext-installed';
  const MAX_INSTALLED = 40;
  const ranOnce = new Set();
  const SANDBOX = 'allow-scripts allow-forms allow-modals';

  /* ------------------------------------------------------------- registry */

  function read() {
    try {
      const list = JSON.parse(localStorage.getItem(STORE) || '[]');
      return Array.isArray(list) ? list.filter((e) => e && typeof e.slug === 'string') : [];
    } catch (_) {
      return [];
    }
  }

  function write(list) {
    try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, MAX_INSTALLED))); } catch (_) { /* private mode */ }
    syncCount();
  }

  function isInstalled(slug) {
    return Boolean(slug) && read().some((e) => e.slug === slug);
  }

  function install(project) {
    if (!project || !project.runtime || !project.runtime.enabled || !project.runtime.entry) {
      throw new Error('This project has no runnable app.');
    }
    const entry = project.runtime.entry;
    const record = {
      slug: project.slug,
      title: project.title,
      author: project.author,
      version: project.version,
      fileId: entry.id,
      file: entry.name,
      size: entry.size || 0,
      installedAt: new Date().toISOString(),
    };
    write([record].concat(read().filter((e) => e.slug !== project.slug)));
    return record;
  }

  function remove(slug) {
    write(read().filter((e) => e.slug !== slug));
  }

  function syncCount() {
    const badge = document.getElementById('ext-count');
    if (badge) {
      const n = read().length;
      badge.textContent = n ? String(n) : '';
      badge.hidden = n === 0;
    }
  }

  /* --------------------------------------------------------------- helpers */

  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove('show'), 3200);
  }

  function go(hash) {
    if (window.location.hash === '#' + hash) route();
    else window.location.hash = hash;
  }

  async function sha256Hex(text) {
    if (!window.crypto || !window.crypto.subtle) return null;
    try {
      const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {
      return null;
    }
  }

  function metaLine(p) {
    return [p.author, 'v' + p.version, (p.category && p.category.name) || null].filter(Boolean).map(esc).join(' · ');
  }

  /* ------------------------------------------------------------- apps page */

  function renderExtensions() {
    const app = document.getElementById('app');
    if (!app) return;
    const list = read();
    app.innerHTML = `
      <section class="ext-page">
        <div class="eyebrow">NETFORGE / COMMUNITY APPS</div>
        <h1 class="page-title">My extensions</h1>
        <p class="page-desc">Apps you chose to add from the Community HUB. Nothing here loads by itself: an app runs only when you open it, and always inside an isolated sandbox.</p>
        <div class="ext-toolbar">
          <button class="btn" id="ext-browse">Browse the HUB →</button>
          <span class="muted">${list.length ? list.length + ' installed in this browser' : 'No apps installed yet'}</span>
        </div>
        ${list.length ? `<div class="ext-grid">${list.map(extCard).join('')}</div>` : `
          <div class="ext-empty">
            <strong>No community apps installed.</strong>
            <p class="muted">Open a project in the HUB and choose <b>Add to my extensions</b>. It stays inert until you run it.</p>
            <button class="btn btn-primary" id="ext-browse2">Open the Community HUB</button>
          </div>`}
        <div class="ext-note">
          <h3>How isolation works</h3>
          <p>A community app runs in an iframe with a sandboxed opaque origin. It cannot read this site's cookies, local storage, DOM or your saved tools, cannot navigate your tab or open popups, and loses everything it keeps in memory when you stop it. It can run its own HTML, CSS and JavaScript, and it can contact servers written into its code — the same as any web page you visit. A sandbox is isolation, not a safety guarantee: only enable apps you trust.</p>
        </div>
      </section>`;
    const browse = () => go('hub');
    const b1 = document.getElementById('ext-browse');
    const b2 = document.getElementById('ext-browse2');
    if (b1) b1.onclick = browse;
    if (b2) b2.onclick = browse;
    app.querySelectorAll('[data-ext-open]').forEach((btn) => {
      btn.onclick = () => go('ext?slug=' + encodeURIComponent(btn.dataset.extOpen));
    });
    app.querySelectorAll('[data-ext-remove]').forEach((btn) => {
      btn.onclick = () => {
        const slug = btn.dataset.extRemove;
        if (!window.confirm('Remove this app from your extensions? You can add it again from the HUB.')) return;
        remove(slug);
        toast('Removed.');
        renderExtensions();
      };
    });
  }

  function extCard(e) {
    return `<article class="ext-card">
      <div class="ext-card-head">
        <span class="ext-mark">◫</span>
        <div>
          <h3>${esc(e.title)}</h3>
          <small>${esc(e.author)} · v${esc(e.version)}</small>
        </div>
      </div>
      <p class="muted">${esc(e.file || 'index.html')} · ${Math.round(Number(e.size || 0) / 1024)} KB</p>
      <div class="ext-card-actions">
        <button class="btn btn-primary" data-ext-open="${esc(e.slug)}">▶ Open</button>
        <button class="btn secondary" data-ext-remove="${esc(e.slug)}">Remove</button>
      </div>
    </article>`;
  }

  /* --------------------------------------------------------------- runner */

  async function renderRunner(slug) {
    const app = document.getElementById('app');
    if (!app) return;
    if (!slug) { renderExtensions(); return; }
    app.innerHTML = '<div class="muted">Loading community app…</div>';
    let project;
    try {
      const j = await api('/api/hub?action=project&slug=' + encodeURIComponent(slug));
      project = j.project;
    } catch (e) {
      app.innerHTML = `<section class="ext-page"><div class="eyebrow">NETFORGE / COMMUNITY APP</div>
        <h1 class="page-title">App unavailable</h1>
        <p class="page-desc">${esc(e.message)}</p>
        <div class="ext-toolbar"><button class="btn" id="ext-back">← Back to HUB</button></div></section>`;
      document.getElementById('ext-back').onclick = () => go('hub');
      return;
    }
    if (!project || !project.runtime || !project.runtime.enabled) {
      app.innerHTML = `<section class="ext-page"><div class="eyebrow">NETFORGE / COMMUNITY APP</div>
        <h1 class="page-title">${esc(project ? project.title : 'App')}</h1>
        <p class="page-desc">This project has no runnable HTML entry point, so it cannot open in the sandbox. You can still download its files from the HUB.</p>
        <div class="ext-toolbar"><button class="btn" id="ext-back">← Back to HUB</button></div></section>`;
      document.getElementById('ext-back').onclick = () => go('hub');
      return;
    }

    const entry = project.runtime.entry;
    const installed = isInstalled(project.slug);
    const runAllowed = installed || ranOnce.has(project.slug);

    app.innerHTML = `
      <section class="ext-run">
        <div class="ext-run-head">
          <div>
            <div class="eyebrow">COMMUNITY APP / SANDBOX</div>
            <h1 class="page-title">${esc(project.title)}</h1>
            <p class="page-desc">${metaLine(project)} · ${esc(entry.name)} · ${Math.round((entry.size || 0) / 1024)} KB</p>
          </div>
          <div class="ext-run-actions">
            <button class="btn secondary" id="ext-back">← HUB</button>
            <button class="btn secondary" id="ext-mine">My extensions</button>
          </div>
        </div>
        ${runAllowed ? '' : gateHtml(project, entry)}
        <div class="ext-stage" id="ext-stage" ${runAllowed ? '' : 'hidden'}>
          <div class="ext-stage-bar">
            <span class="ext-state" id="ext-status">Sandboxed</span>
            <span class="ext-chips">
              <span class="ext-chip">no site access</span>
              <span class="ext-chip">no cookies</span>
              <span class="ext-chip">no popups</span>
            </span>
            <span class="ext-stage-buttons">
              <button class="btn secondary" id="ext-reload">Reload</button>
              <button class="btn secondary" id="ext-stop">Stop</button>
            </span>
          </div>
          <div class="ext-frame-wrap" id="ext-frame-wrap"></div>
        </div>
      </section>`;

    document.getElementById('ext-back').onclick = () => go('hub');
    document.getElementById('ext-mine').onclick = () => go('extensions');

    const stage = document.getElementById('ext-stage');
    const wrap = document.getElementById('ext-frame-wrap');

    async function boot() {
      if (!wrap) return;
      stage.hidden = false;
      await mountFrame(project, entry, wrap);
    }

    const enableBtn = document.getElementById('ext-enable');
    if (enableBtn) enableBtn.onclick = async () => {
      try {
        install(project);
        document.getElementById('ext-gate')?.remove();
        toast('Enabled. It runs only while this page is open.');
        await boot();
      } catch (err) { toast(err.message); }
    };
    const onceBtn = document.getElementById('ext-run-once');
    if (onceBtn) onceBtn.onclick = async () => {
      ranOnce.add(project.slug);
      document.getElementById('ext-gate')?.remove();
      await boot();
    };
    const reloadBtn = document.getElementById('ext-reload');
    if (reloadBtn) reloadBtn.onclick = async () => { wrap.innerHTML = ''; await mountFrame(project, entry, wrap); };
    const stopBtn = document.getElementById('ext-stop');
    if (stopBtn) stopBtn.onclick = () => {
      wrap.innerHTML = '<div class="ext-stopped"><strong>App stopped.</strong><p class="muted">Its sandbox and everything it held in memory are gone.</p><button class="btn" id="ext-restart">Run again</button></div>';
      const restart = document.getElementById('ext-restart');
      if (restart) restart.onclick = async () => { wrap.innerHTML = ''; await mountFrame(project, entry, wrap); };
      const status = document.getElementById('ext-status');
      if (status) status.textContent = 'Stopped';
    };

    if (runAllowed) await boot();
  }

  function gateHtml(project, entry) {
    return `<div class="ext-gate" id="ext-gate">
      <div class="ext-gate-head">
        <span class="ext-mark big">◫</span>
        <div>
          <h2>Enable this community app?</h2>
          <p class="muted">${esc(entry.name)} · ${Math.round((entry.size || 0) / 1024)} KB · v${esc(project.version)} by ${esc(project.author)}</p>
        </div>
      </div>
      <div class="ext-perms">
        <div>
          <h3>What it can do</h3>
          <ul>
            <li>Run its own HTML, CSS and JavaScript</li>
            <li>Contact servers written into its code, like any web page</li>
            <li>Keep temporary state while this page is open</li>
          </ul>
        </div>
        <div>
          <h3>What it cannot do</h3>
          <ul>
            <li>Read NETFORGE data, cookies or your saved tools</li>
            <li>Change this page, open popups or navigate your tab</li>
            <li>Reach files on your device</li>
          </ul>
        </div>
      </div>
      <p class="ext-warn">Moderators review every uploaded app, but a sandbox is isolation, not a safety guarantee. Only enable apps you trust — the same rule as installing a browser extension.</p>
      <div class="ext-gate-actions">
        <button class="btn btn-primary" id="ext-enable">Enable & run</button>
        <button class="btn secondary" id="ext-run-once">Run once without saving</button>
      </div>
    </div>`;
  }

  async function mountFrame(project, entry, wrap) {
    const status = document.getElementById('ext-status');
    if (status) status.textContent = 'Loading entry point…';
    wrap.innerHTML = '<div class="ext-loading"><span class="spinner"></span> Fetching the app from the HUB…</div>';
    let payload;
    try {
      payload = await api('/api/hub?action=runtime&id=' + encodeURIComponent(entry.id));
    } catch (e) {
      wrap.innerHTML = `<div class="ext-error"><strong>The app could not be loaded.</strong><p class="muted">${esc(e.message)}</p><span class="muted">If you are the author, open the project in the HUB and make sure the HTML entry point is published.</span></div>`;
      if (status) status.textContent = 'Failed';
      return;
    }
    const html = String(payload.html || '');
    const digest = await sha256Hex(html);
    const verified = Boolean(digest && payload.sha256 && digest.toLowerCase() === String(payload.sha256).toLowerCase());

    const frame = document.createElement('iframe');
    frame.className = 'ext-frame';
    frame.title = project.title + ' — community app (sandboxed)';
    frame.setAttribute('sandbox', SANDBOX);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('loading', 'eager');
    frame.srcdoc = html;
    wrap.innerHTML = '';
    wrap.appendChild(frame);
    if (status) {
      status.textContent = verified ? 'Sandboxed · integrity verified' : 'Sandboxed · integrity not verified';
      status.classList.toggle('warn', !verified);
    }
  }

  /* ---------------------------------------------------------------- router */

  function route() {
    let raw;
    try { raw = decodeURIComponent((window.location.hash || '').slice(1)); } catch (_) { return false; }
    if (raw === 'extensions') { renderExtensions(); return true; }
    if (raw.indexOf('ext?') === 0 || raw.indexOf('ext/') === 0) {
      const query = raw.indexOf('ext?') === 0 ? new URLSearchParams(raw.slice(4)) : new URLSearchParams('slug=' + raw.slice(4));
      renderRunner(String(query.get('slug') || '').trim());
      return true;
    }
    return false;
  }

  NF.ext = {
    open(project) {
      if (!project || !project.slug) return;
      go('ext?slug=' + encodeURIComponent(project.slug));
    },
    install,
    remove,
    isInstalled,
    list: read,
  };

  window.addEventListener('hashchange', () => { route(); syncCount(); });
  window.addEventListener('storage', (e) => { if (e.key === STORE) syncCount(); });

  setTimeout(() => {
    syncCount();
    if (!route()) return;
  }, 0);
})();
