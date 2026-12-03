'use strict';

/* NETFORGE admin console. Vanilla JS, no dependencies. */
(function () {
  const style = document.createElement('style');
  style.textContent = `
    .nf-auth{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
    .nf-auth-card{max-width:420px;width:100%;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:28px;display:flex;flex-direction:column;gap:12px}
    .nf-shell{min-height:100vh;display:flex;flex-direction:column}
    .nf-header{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);background:var(--panel)}
    .nf-nav{display:flex;gap:6px;padding:10px 20px;border-bottom:1px solid var(--line);flex-wrap:wrap}
    .nf-tab{background:transparent;border:1px solid var(--line);color:var(--text);padding:6px 12px;border-radius:8px;cursor:pointer}
    .nf-tab.active{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-main{padding:20px;max-width:1200px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:16px}
    .nf-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .nf-filters{display:flex;gap:6px;flex-wrap:wrap}
    .nf-chip{background:transparent;border:1px solid var(--line);color:var(--text);padding:4px 10px;border-radius:999px;cursor:pointer;font-size:13px}
    .nf-chip.active{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-btn{background:var(--panel-2);border:1px solid var(--line);color:var(--text);padding:6px 12px;border-radius:8px;cursor:pointer}
    .nf-btn-primary{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-btn-danger{background:#3a1a1a;color:#ffb4b4;border-color:#5a2a2a}
    .nf-btn:disabled{opacity:.5;cursor:not-allowed}
    .nf-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px}
    .nf-card h3{margin:0;font-size:15px}
    .nf-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
    .nf-kpi{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:4px}
    .nf-kpi-label{font-size:12px;color:var(--hint,#9aa9a0)}
    .nf-kpi-value{font-size:22px}
    .nf-kpi-delta{font-size:12px;color:var(--accent)}
    .nf-grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .nf-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
    .nf-list li{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line-soft)}
    .nf-muted,.nf-hint{color:#9aa9a0;font-size:13px}
    .nf-error,.nf-err{color:#ffb4b4}
    .nf-chart{display:flex;align-items:flex-end;gap:3px;height:90px;padding-top:6px}
    .nf-bar{flex:1;min-width:4px;background:var(--accent);border-radius:3px 3px 0 0;opacity:.85}
    .nf-chart-labels{display:flex;gap:3px;font-size:10px;color:#9aa9a0}
    .nf-chart-labels span{flex:1;text-align:center}
    .nf-post,.nf-comment,.nf-report{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
    .nf-excerpt{margin:0;color:#c9d6cf;font-size:14px}
    .nf-flags{display:flex;gap:6px;flex-wrap:wrap}
    .nf-flag{background:#2a2412;color:#f0d98a;font-size:11px;padding:2px 8px;border-radius:999px}
    .nf-note{color:#9aa9a0;font-size:13px;font-style:italic;margin:0}
    .nf-note-input{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:8px;font-family:inherit;resize:vertical;min-height:48px}
    .nf-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
    .nf-link{color:var(--accent);font-size:12px}
    .nf-thumb{max-width:160px;border-radius:8px;border:1px solid var(--line)}
    .nf-pager{display:flex;gap:10px;align-items:center;justify-content:center}
    .nf-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    .nf-form-col{flex-direction:column;align-items:stretch}
    .nf-form input,.nf-form textarea{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:8px}
    .nf-mono{font-family:'DM Mono',monospace;font-size:13px;word-break:break-all}
    .nf-recovery-code{font-family:'DM Mono',monospace;font-size:20px;letter-spacing:2px;padding:12px;background:var(--bg);border:1px dashed var(--line);border-radius:8px;text-align:center}
    .nf-toast{position:fixed;bottom:20px;right:20px;background:var(--panel);border:1px solid var(--line);padding:10px 16px;border-radius:10px;z-index:9999;max-width:360px}
    .nf-toast-error{border-color:#5a2a2a;color:#ffb4b4}
    @media (max-width:720px){.nf-grid2{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    lang: localStorage.getItem('nf-language') || 'hu',
    tab: 'overview',
    csrf: '',
    user: null,
    overviewDays: 7,
    postsStatus: 'pending',
    postsPage: 1,
    commentsStatus: 'hidden',
    reportsStatus: 'open',
    auditDays: 30,
    auditPage: 1,
    auditQuery: '',
    auditEvent: '',
    searchQuery: '',
    security: null,
    words: [],
    bannedWords: [],
  };

  const T = {
    hu: {
      title: 'Netforge admin',
      login: 'Bejelentkezés',
      username: 'Felhasználónév',
      password: 'Jelszó',
      signIn: 'Belépés',
      setupTitle: 'Első belépés — fiók létrehozása',
      setupHint: 'Az első látogatáskor hozod létre az egyetlen admin fiókot. A jelszót nem tároljuk visszafejthető formában.',
      confirm: 'Jelszó újra',
      create: 'Fiók létrehozása',
      signOut: 'Kijelentkezés',
      overview: 'Áttekintés',
      posts: 'Posztok',
      comments: 'Kommentek',
      reports: 'Jelentések',
      search: 'Keresés',
      audit: 'Napló',
      security: 'Biztonság',
      settings: 'Beállítások',
      visitors: 'Látogatók',
      views: 'Megtekintések',
      postsPublished: 'Publikált posztok',
      postsPending: 'Jóváhagyásra vár',
      postsRemoved: 'Törölt posztok',
      commentsPublished: 'Kommentek',
      commentsHidden: 'Rejtett kommentek',
      reportsOpen: 'Nyitott jelentések',
      reportsTotal: 'Összes jelentés',
      daily: 'Napi forgalom',
      topPosts: 'Legnézettebb posztok',
      topPaths: 'Legnézettebb oldalak',
      topCountries: 'Országok',
      topDevices: 'Eszközök',
      topAuthors: 'Szerzők',
      topCategories: 'Kategóriák',
      approvalHours: 'Átl. jóváhagyási idő',
      returning: 'Visszatérő látogatók',
      compare: 'Előző időszakhoz képest',
      approve: 'Jóváhagyás',
      hide: 'Visszavonás',
      feature: 'Kiemelés',
      unfeature: 'Kiemelés le',
      delete: 'Törlés',
      restore: 'Visszaállítás',
      purge: 'Végleges törlés',
      saveNote: 'Jegyzet mentése',
      notePlaceholder: 'Moderátori jegyzet…',
      trash: 'Törölt',
      published: 'Publikált',
      pending: 'Függőben',
      hidden: 'Rejtett',
      all: 'Mind',
      noImage: 'nincs kép',
      shortSummary: 'rövid leírás',
      noRepo: 'nincs repo link',
      banned: 'tiltott szó',
      reported: 'jelentés',
      searchPlaceholder: 'Keresés posztokban, kommentekben, jelentésekben…',
      searchButton: 'Keresés',
      noResults: 'Nincs találat.',
      export: 'Exportálás CSV-be',
      exportPosts: 'Posztok exportálása',
      exportComments: 'Kommentek exportálása',
      exportReports: 'Jelentések exportálása',
      exportVisits: 'Látogatások exportálása',
      ipHash: 'Saját IP-hash',
      blockIp: 'IP blokkolása',
      blockLabel: 'Címke (opcionális)',
      blockDays: 'Lejárat napokban (0 = végleges)',
      blockedList: 'Blokkolt címek',
      unblock: 'Feloldás',
      bannedWords: 'Tiltott szavak',
      bannedWordsHint: 'Soronként vagy vesszővel. Egy poszt vagy komment, amely tartalmazza őket, automatikusan a jóváhagyásra váró listára kerül.',
      saveWords: 'Mentés',
      sessions: 'Aktív munkamenetek',
      revokeOthers: 'Minden más eszköz kijelentkeztetése',
      unlock: 'Belépési zárolás feloldása',
      recovery: 'Visszaállítási kód',
      issueRecovery: 'Új kód kérése',
      recoveryHint: 'A kód egyszer jelenik meg. Tartsd biztonságos helyen — jelszó-visszaállításhoz kell.',
      newPassword: 'Új jelszó',
      currentPassword: 'Jelenlegi jelszó',
      changePassword: 'Jelszó módosítása',
      system: 'Rendszerállapot',
      recoveryCodeTitle: 'Visszaállítási kód — mentsd el most',
      health: 'Adatbázis',
      bucket: 'Tároló',
      lockout: 'Zárolás',
      healthOk: 'működik',
      minutes: 'perc',
      days: 'nap',
      hours: 'óra',
      auditFilter: 'Szűrés műveletre',
      auditQueryPlaceholder: 'Szűrés műveletre vagy azonosítóra…',
      noData: 'Nincs adat.',
      loading: 'Betöltés…',
      error: 'Hiba',
      recoveryCode: 'Visszaállítási kód',
    },
    en: {
      title: 'Netforge admin',
      login: 'Sign in',
      username: 'Username',
      password: 'Password',
      signIn: 'Sign in',
      setupTitle: 'First visit — create the account',
      setupHint: 'On the first visit you create the only administrator account. The password is stored as a one-way hash.',
      confirm: 'Password again',
      create: 'Create account',
      signOut: 'Sign out',
      overview: 'Overview',
      posts: 'Posts',
      comments: 'Comments',
      reports: 'Reports',
      search: 'Search',
      audit: 'Audit log',
      security: 'Security',
      settings: 'Settings',
      visitors: 'Visitors',
      views: 'Views',
      postsPublished: 'Published posts',
      postsPending: 'Pending review',
      postsRemoved: 'Removed posts',
      commentsPublished: 'Comments',
      commentsHidden: 'Hidden comments',
      reportsOpen: 'Open reports',
      reportsTotal: 'All reports',
      daily: 'Daily traffic',
      topPosts: 'Top posts',
      topPaths: 'Top pages',
      topCountries: 'Countries',
      topDevices: 'Devices',
      topAuthors: 'Authors',
      topCategories: 'Categories',
      approvalHours: 'Avg. approval time',
      returning: 'Returning visitors',
      compare: 'vs. previous period',
      approve: 'Approve',
      hide: 'Hide',
      feature: 'Feature',
      unfeature: 'Unfeature',
      delete: 'Move to bin',
      restore: 'Restore',
      purge: 'Delete forever',
      saveNote: 'Save note',
      notePlaceholder: 'Moderator note…',
      trash: 'Bin',
      published: 'Published',
      pending: 'Pending',
      hidden: 'Hidden',
      all: 'All',
      noImage: 'no image',
      shortSummary: 'short summary',
      noRepo: 'no repo link',
      banned: 'banned word',
      reported: 'reports',
      searchPlaceholder: 'Search posts, comments and reports…',
      searchButton: 'Search',
      noResults: 'No results.',
      export: 'Export to CSV',
      exportPosts: 'Export posts',
      exportComments: 'Export comments',
      exportReports: 'Export reports',
      exportVisits: 'Export visits',
      ipHash: 'Your IP hash',
      blockIp: 'Block IP address',
      blockLabel: 'Label (optional)',
      blockDays: 'Expires in days (0 = permanent)',
      blockedList: 'Blocked addresses',
      unblock: 'Unblock',
      bannedWords: 'Banned words',
      bannedWordsHint: 'One per line or comma-separated. A post or comment containing any of them goes to the review queue instead of being published.',
      saveWords: 'Save',
      sessions: 'Active sessions',
      revokeOthers: 'Sign out every other device',
      unlock: 'Clear sign-in lockout',
      recovery: 'Recovery code',
      issueRecovery: 'Issue a new code',
      recoveryHint: 'Shown only once. Store it somewhere safe — it is needed to reset the password.',
      newPassword: 'New password',
      currentPassword: 'Current password',
      changePassword: 'Change password',
      system: 'System status',
      recoveryCodeTitle: 'Recovery code — save it now',
      health: 'Database',
      bucket: 'Storage',
      lockout: 'Lockout',
      healthOk: 'ok',
      minutes: 'min',
      days: 'days',
      hours: 'h',
      auditFilter: 'Filter by action',
      auditQueryPlaceholder: 'Filter by action or target id…',
      noData: 'No data.',
      loading: 'Loading…',
      error: 'Error',
      recoveryCode: 'Recovery code',
    },
  };
  const t = (key) => (T[state.lang] && T[state.lang][key]) || key;

  function api(action, params, body, method) {
    const url = new URL('/api/admin', window.location.origin);
    if (action) url.searchParams.set('action', action);
    Object.keys(params || {}).forEach((k) => url.searchParams.set(k, params[k]));
    const opts = { method: method || (body ? 'POST' : 'GET'), credentials: 'same-origin', headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      if (state.csrf) opts.headers['X-CSRF-Token'] = state.csrf;
      opts.body = JSON.stringify(body);
    }
    return fetch(url.toString(), opts).then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { status: r.status, data });
      if (data.csrf) state.csrf = data.csrf;
      return data;
    });
  }

  function setLang(lang) {
    state.lang = lang;
    localStorage.setItem('nf-language', lang);
    const select = $('#language-select');
    if (select) select.value = lang;
    render();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(value) {
    if (!value) return '—';
    const raw = String(value);
    const d = raw.length <= 10 ? new Date(raw + 'T00:00:00') : new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleString(state.lang === 'hu' ? 'hu-HU' : 'en-US', { dateStyle: 'short', timeStyle: raw.length > 10 ? 'short' : undefined });
  }

  function fmtNum(value) { return Number(value || 0).toLocaleString(state.lang === 'hu' ? 'hu-HU' : 'en-US'); }

  function notify(message, kind) {
    const node = document.createElement('div');
    node.className = 'nf-toast nf-toast-' + (kind || 'info');
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 4000);
  }

  async function boot() {
    const info = await api('session');
    state.user = info.signedIn ? info.username : null;
    state.csrf = info.csrf || '';
    if (info.needsSetup) {
      renderSetup();
      return;
    }
    if (!info.signedIn) {
      renderLogin();
      return;
    }
    render();
  }

  function renderLogin() {
    document.body.innerHTML = `
      <div class="nf-auth">
        <div class="nf-auth-card">
          <h1>${escapeHtml(t('login'))}</h1>
          <p class="nf-muted">Sign in first</p>
          <form id="login-form">
            <label>${escapeHtml(t('username'))}<input name="username" autocomplete="username" required></label>
            <label>${escapeHtml(t('password'))}<input name="password" type="password" autocomplete="current-password" required></label>
            <button type="submit" class="nf-btn nf-btn-primary">${escapeHtml(t('signIn'))}</button>
          </form>
          <p class="nf-muted"><a href="#" id="recover-link">${state.lang === 'hu' ? 'Elfelejtetted a jelszót? Visszaállítási kód' : 'Forgot password? Use recovery code'}</a></p>
          <div id="recover-box" hidden>
            <form id="recover-form">
              <label>${escapeHtml(t('username'))}<input name="username" required></label>
              <label>${escapeHtml(t('recoveryCode'))}<input name="code" required></label>
              <label>${escapeHtml(t('newPassword'))}<input name="password" type="password" required></label>
              <label>${escapeHtml(t('confirm'))}<input name="confirm" type="password" required></label>
              <button type="submit" class="nf-btn nf-btn-primary">${state.lang === 'hu' ? 'Visszaállítás' : 'Reset'}</button>
            </form>
          </div>
        </div>
      </div>`;
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('login', null, { username: fd.get('username'), password: fd.get('password') }, 'POST');
        await boot();
      } catch (err) { notify(err.message, 'error'); }
    });
    $('#recover-link').addEventListener('click', (e) => {
      e.preventDefault();
      $('#recover-box').hidden = !$('#recover-box').hidden;
    });
    $('#recover-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const data = await api('recover', null, {
          username: fd.get('username'),
          code: fd.get('code'),
          password: fd.get('password'),
          confirm: fd.get('confirm'),
        }, 'POST');
        if (data.recoveryCode) showRecoveryCode(data.recoveryCode);
        await boot();
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  function renderSetup() {
    document.body.innerHTML = `
      <div class="nf-auth">
        <div class="nf-auth-card">
          <h1>${escapeHtml(t('setupTitle'))}</h1>
          <p class="nf-muted">${escapeHtml(t('setupHint'))}</p>
          <form id="setup-form">
            <label>${escapeHtml(t('username'))}<input name="username" autocomplete="username" required></label>
            <label>${escapeHtml(t('password'))}<input name="password" type="password" autocomplete="new-password" required></label>
            <label>${escapeHtml(t('confirm'))}<input name="confirm" type="password" autocomplete="new-password" required></label>
            <button type="submit" class="nf-btn nf-btn-primary">${escapeHtml(t('create'))}</button>
          </form>
        </div>
      </div>`;
    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const data = await api('setup', null, {
          username: fd.get('username'),
          password: fd.get('password'),
          confirm: fd.get('confirm'),
        }, 'POST');
        if (data.recoveryCode) showRecoveryCode(data.recoveryCode);
        await boot();
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  function showRecoveryCode(code) {
    const overlay = document.createElement('div');
    overlay.className = 'nf-auth';
    overlay.innerHTML = `
      <div class="nf-auth-card">
        <h1>${escapeHtml(t('recoveryCodeTitle'))}</h1>
        <p class="nf-recovery-code">${escapeHtml(code)}</p>
        <p class="nf-muted">${escapeHtml(t('recoveryHint'))}</p>
        <button class="nf-btn nf-btn-primary" id="recovery-ok">OK</button>
      </div>`;
    document.body.appendChild(overlay);
    $('#recovery-ok').addEventListener('click', () => overlay.remove());
  }

  function render() {
    document.body.innerHTML = `
      <div class="nf-shell">
        <header class="nf-header">
          <strong>${escapeHtml(t('title'))}</strong>
          <span class="nf-muted">${escapeHtml(state.user || '')}</span>
          <select id="language-select">
            <option value="hu">HU</option>
            <option value="en">EN</option>
          </select>
          <button id="signout" class="nf-btn">${escapeHtml(t('signOut'))}</button>
        </header>
        <nav class="nf-nav" id="nav"></nav>
        <main class="nf-main" id="main"><p>${escapeHtml(t('loading'))}</p></main>
      </div>`;
    const select = $('#language-select');
    select.value = state.lang;
    select.addEventListener('change', () => setLang(select.value));
    $('#signout').addEventListener('click', async () => {
      try { await api('logout', null, {}, 'POST'); } catch (_) {}
      state.user = null; state.csrf = '';
      renderLogin();
    });

    const tabs = ['overview', 'posts', 'comments', 'reports', 'search', 'audit', 'security', 'settings'];
    const labels = { overview: 'overview', posts: 'posts', comments: 'comments', reports: 'reports', search: 'search', audit: 'audit', security: 'security', settings: 'settings' };
    const nav = $('#nav');
    tabs.forEach((tab) => {
      const btn = document.createElement('button');
      btn.className = 'nf-tab' + (state.tab === tab ? ' active' : '');
      btn.textContent = t(labels[tab]);
      btn.addEventListener('click', () => { state.tab = tab; render(); });
      nav.appendChild(btn);
    });

    renderTab();
  }

  async function renderTab() {
    const main = $('#main');
    main.innerHTML = `<p>${escapeHtml(t('loading'))}</p>`;
    try {
      if (state.tab === 'overview') await renderOverview(main);
      else if (state.tab === 'posts') await renderPosts(main);
      else if (state.tab === 'comments') await renderComments(main);
      else if (state.tab === 'reports') await renderReports(main);
      else if (state.tab === 'search') await renderSearch(main);
      else if (state.tab === 'audit') await renderAudit(main);
      else if (state.tab === 'security') await renderSecurity(main);
      else if (state.tab === 'settings') await renderSettings(main);
    } catch (err) {
      main.innerHTML = `<p class="nf-error">${escapeHtml(err.message || t('error'))}</p>`;
    }
  }

  async function renderOverview(main) {
    const data = await api('stats', { days: state.overviewDays });
    const c = data.content || {};
    const compare = data.compare || {};
    const authors = data.topAuthors || [];
    const categories = data.topCategories || [];

    const kpi = (label, value, key) => `
      <div class="nf-kpi">
        <span class="nf-kpi-label">${escapeHtml(label)}</span>
        <strong class="nf-kpi-value">${escapeHtml(fmtNum(value))}</strong>
        ${compare[key] ? `<span class="nf-kpi-delta">${compare[key].percent >= 0 ? '+' : ''}${compare[key].percent}%</span>` : ''}
      </div>`;

    const list = (title, rows, renderRow) => `
      <section class="nf-card">
        <h3>${escapeHtml(title)}</h3>
        ${rows.length ? '<ul class="nf-list">' + rows.map(renderRow).join('') + '</ul>' : '<p class="nf-muted">' + escapeHtml(t('noData')) + '</p>'}
      </section>`;

    const daily = data.metrics && Array.isArray(data.metrics.daily) ? data.metrics.daily : [];
    const maxViews = Math.max(1, ...daily.map((d) => Number(d.views || 0)));

    main.innerHTML = `
      <div class="nf-toolbar">
        <label>${escapeHtml(t('days'))}<select id="days-select">
          ${[7, 14, 30, 90].map((d) => `<option value="${d}" ${d === state.overviewDays ? 'selected' : ''}>${d}</option>`).join('')}
        </select></label>
      </div>
      <div class="nf-kpis">
        ${kpi(t('visitors'), data.metrics ? data.metrics.visitors : 0, 'visitors')}
        ${kpi(t('views'), data.metrics ? data.metrics.views : 0, 'views')}
        ${kpi(t('postsPublished'), c.postsPublished, null)}
        ${kpi(t('postsPending'), c.postsPending, null)}
        ${kpi(t('postsRemoved'), c.postsRemoved, null)}
        ${kpi(t('commentsPublished'), c.commentsPublished, null)}
        ${kpi(t('reportsOpen'), c.reportsOpen, null)}
      </div>
      <section class="nf-card">
        <h3>${escapeHtml(t('daily'))}</h3>
        <div class="nf-chart">${daily.map((d) => {
          const h = Math.round((Number(d.views || 0) / maxViews) * 100);
          return `<div class="nf-bar" style="height:${h}%" title="${escapeHtml(d.date)}: ${fmtNum(d.views)}"></div>`;
        }).join('')}</div>
        <div class="nf-chart-labels">${daily.map((d) => `<span>${escapeHtml(String(d.date || '').slice(5))}</span>`).join('')}</div>
      </section>
      <div class="nf-grid2">
        ${list(t('topAuthors'), authors, (a) => `<li><span>${escapeHtml(a.label)}</span><span class="nf-muted">${a.total} · ${fmtNum(a.upvotes)}▲</span></li>`)}
        ${list(t('topCategories'), categories, (c) => `<li><span>${escapeHtml(c.label)}</span><span class="nf-muted">${c.total}</span></li>`)}
      </div>
      <div class="nf-grid2">
        ${list(t('topPaths'), (data.metrics && data.metrics.topPaths) || [], (p) => `<li><span>${escapeHtml(p.path)}</span><span class="nf-muted">${fmtNum(p.views)}</span></li>`)}
        ${list(t('topDevices'), (data.metrics && data.metrics.topDevices) || [], (p) => `<li><span>${escapeHtml(p.device)}</span><span class="nf-muted">${fmtNum(p.views)}</span></li>`)}
      </div>
      <section class="nf-card">
        <p class="nf-muted">
          ${t('approvalHours')}: <strong>${data.approvalHours == null ? '—' : data.approvalHours + ' ' + t('hours')}</strong>
          · ${t('returning')}: <strong>${data.returning ? fmtNum(data.returning.repeat) + ' / ' + fmtNum(data.returning.views) : '—'}</strong>
          · ${t('postsPublished')}: ${fmtNum(c.postsFeatured)} ${t('feature').toLowerCase()}
        </p>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('audit'))}</h3>
        <ul class="nf-list">${(data.audit || []).slice(0, 8).map((a) => `<li><span>${escapeHtml(a.action)}</span><span class="nf-muted">${escapeHtml(a.target_type || '')} ${escapeHtml(a.target_id || '')} · ${fmtDate(a.created_at)}</span></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}</ul>
      </section>`;

    $('#days-select').addEventListener('change', (e) => { state.overviewDays = Number(e.target.value); renderTab(); });
  }

  async function renderPosts(main) {
    const data = await api('posts', { status: state.postsStatus, page: state.postsPage });
    const posts = data.posts || [];
    const filters = ['pending', 'published', 'removed', 'rejected'];
    const filterLabels = { pending: 'pending', published: 'published', removed: 'trash', rejected: 'rejected' };

    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${filters.map((s) => `<button class="nf-chip ${state.postsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(filterLabels[s]))}</button>`).join('')}
        </div>
        <input id="posts-q" placeholder="${escapeHtml(t('searchPlaceholder'))}" value="">
        <button class="nf-btn" id="posts-search">${escapeHtml(t('searchButton'))}</button>
        <button class="nf-btn" id="posts-export">${escapeHtml(t('exportPosts'))}</button>
      </div>
      <div id="posts-list"></div>
      <div class="nf-pager">
        <button class="nf-btn" id="posts-prev" ${state.postsPage <= 1 ? 'disabled' : ''}>‹</button>
        <span>${state.postsPage} / ${Math.max(1, Math.ceil((data.total || 0) / 20))}</span>
        <button class="nf-btn" id="posts-next" ${state.postsPage * 20 >= (data.total || 0) ? 'disabled' : ''}>›</button>
      </div>`;

    const list = $('#posts-list');
    if (!posts.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else posts.forEach((post) => {
      const flags = [];
      if (post.flags.noImage) flags.push(t('noImage'));
      if (post.flags.shortSummary) flags.push(t('shortSummary'));
      if (post.flags.noRepo) flags.push(t('noRepo'));
      if (post.flags.words && post.flags.words.length) flags.push(t('banned') + ': ' + post.flags.words.join(', '));
      if (post.flags.reports) flags.push(post.flags.reports + ' ' + t('reported'));
      const card = document.createElement('article');
      card.className = 'nf-post';
      card.innerHTML = `
        <header>
          <h3>${escapeHtml(post.title)}</h3>
          <span class="nf-muted">${escapeHtml(post.author)} · ${fmtDate(post.createdAt)} · ${escapeHtml(post.language)}</span>
        </header>
        <p class="nf-excerpt">${escapeHtml(post.excerpt)}</p>
        ${flags.length ? `<div class="nf-flags">${flags.map((f) => `<span class="nf-flag">${escapeHtml(f)}</span>`).join('')}</div>` : ''}
        ${post.note ? `<p class="nf-note">${escapeHtml(post.note)}</p>` : ''}
        <textarea class="nf-note-input" placeholder="${escapeHtml(t('notePlaceholder'))}">${escapeHtml(post.note || '')}</textarea>
        <div class="nf-actions">
          ${post.status !== 'published' ? `<button class="nf-btn nf-btn-primary" data-op="publish">${escapeHtml(t('approve'))}</button>` : ''}
          ${post.status === 'published' ? `<button class="nf-btn" data-op="hide">${escapeHtml(t('hide'))}</button>` : ''}
          ${post.status !== 'removed' ? `<button class="nf-btn" data-op="delete">${escapeHtml(t('delete'))}</button>` : ''}
          ${post.status === 'removed' ? `<button class="nf-btn nf-btn-primary" data-op="restore">${escapeHtml(t('restore'))}</button><button class="nf-btn nf-btn-danger" data-op="purge">${escapeHtml(t('purge'))}</button>` : ''}
          <button class="nf-btn" data-op="${post.featured ? 'unfeature' : 'feature'}">${escapeHtml(post.featured ? t('unfeature') : t('feature'))}</button>
          <button class="nf-btn" data-op="note">${escapeHtml(t('saveNote'))}</button>
          <a class="nf-link" href="${escapeHtml(post.url)}" target="_blank" rel="noopener">${escapeHtml(post.slug)}</a>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const op = btn.getAttribute('data-op');
          const note = card.querySelector('.nf-note-input').value;
          try {
            await api('post', null, { id: post.id, op, note }, 'POST');
            await renderTab();
          } catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });

    $$('.nf-chip', main).forEach((btn) => {
      btn.addEventListener('click', () => { state.postsStatus = btn.getAttribute('data-status'); state.postsPage = 1; renderTab(); });
    });
    $('#posts-search').addEventListener('click', async () => {
      const q = $('#posts-q').value.trim();
      if (!q) return;
      state.searchQuery = q; state.tab = 'search'; render();
    });
    $('#posts-prev').addEventListener('click', () => { if (state.postsPage > 1) { state.postsPage -= 1; renderTab(); } });
    $('#posts-next').addEventListener('click', () => { state.postsPage += 1; renderTab(); });
    $('#posts-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=posts'; });
  }

  async function renderComments(main) {
    const data = await api('comments', { status: state.commentsStatus });
    const comments = data.comments || [];
    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${['published', 'hidden'].map((s) => `<button class="nf-chip ${state.commentsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(s))}</button>`).join('')}
        </div>
        <button class="nf-btn" id="comments-export">${escapeHtml(t('exportComments'))}</button>
      </div>
      <div id="comments-list"></div>`;
    const list = $('#comments-list');
    if (!comments.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else comments.forEach((comment) => {
      const card = document.createElement('article');
      card.className = 'nf-comment';
      card.innerHTML = `
        <header><strong>${escapeHtml(comment.nickname)}</strong> <span class="nf-muted">${fmtDate(comment.createdAt)}</span>${comment.post ? ' · ' + escapeHtml(comment.post.title) : ''}</header>
        <p>${escapeHtml(comment.body)}</p>
        <div class="nf-actions">
          ${comment.status !== 'published' ? `<button class="nf-btn nf-btn-primary" data-op="publish">${escapeHtml(t('approve'))}</button>` : ''}
          ${comment.status === 'published' ? `<button class="nf-btn" data-op="hide">${escapeHtml(t('hide'))}</button>` : ''}
          <button class="nf-btn nf-btn-danger" data-op="delete">${escapeHtml(t('delete'))}</button>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try { await api('comment', null, { id: comment.id, op: btn.getAttribute('data-op') }, 'POST'); await renderTab(); }
          catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });
    $$('.nf-chip', main).forEach((btn) => btn.addEventListener('click', () => { state.commentsStatus = btn.getAttribute('data-status'); renderTab(); }));
    $('#comments-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=comments'; });
  }

  async function renderReports(main) {
    const data = await api('reports', { status: state.reportsStatus });
    const reports = data.reports || [];
    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${['open', 'resolved', 'dismissed', 'all'].map((s) => `<button class="nf-chip ${state.reportsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(s))}</button>`).join('')}
        </div>
        <button class="nf-btn" id="reports-export">${escapeHtml(t('exportReports'))}</button>
      </div>
      <div id="reports-list"></div>`;
    const list = $('#reports-list');
    if (!reports.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else reports.forEach((report) => {
      const card = document.createElement('article');
      card.className = 'nf-report';
      card.innerHTML = `
        <header><strong>${escapeHtml(report.kind)}</strong> <span class="nf-muted">${escapeHtml(report.nickname)} · ${fmtDate(report.createdAt)}</span></header>
        <p>${escapeHtml(report.details)}</p>
        ${report.contact ? `<p class="nf-muted">${escapeHtml(report.contact)}</p>` : ''}
        ${report.page ? `<p class="nf-muted">${escapeHtml(report.page)}</p>` : ''}
        ${report.adminNote ? `<p class="nf-note">${escapeHtml(report.adminNote)}</p>` : ''}
        ${report.hasImage ? `<img class="nf-thumb" src="/api/admin?action=image&kind=report&id=${encodeURIComponent(report.id)}" alt="">` : ''}
        <textarea class="nf-note-input" placeholder="${escapeHtml(t('notePlaceholder'))}">${escapeHtml(report.adminNote || '')}</textarea>
        <div class="nf-actions">
          <button class="nf-btn nf-btn-primary" data-op="resolve">${escapeHtml(t('approve'))}</button>
          <button class="nf-btn" data-op="dismiss">${escapeHtml(t('hide'))}</button>
          <button class="nf-btn" data-op="reopen">${state.lang === 'hu' ? 'Újranyitás' : 'Reopen'}</button>
          <button class="nf-btn nf-btn-danger" data-op="delete">${escapeHtml(t('delete'))}</button>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const op = btn.getAttribute('data-op');
          const note = card.querySelector('.nf-note-input').value;
          try { await api('report', null, { id: report.id, op, note }, 'POST'); await renderTab(); }
          catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });
    $$('.nf-chip', main).forEach((btn) => btn.addEventListener('click', () => { state.reportsStatus = btn.getAttribute('data-status'); renderTab(); }));
    $('#reports-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=reports'; });
  }

  async function renderSearch(main) {
    main.innerHTML = `
      <div class="nf-toolbar">
        <input id="search-q" placeholder="${escapeHtml(t('searchPlaceholder'))}" value="${escapeHtml(state.searchQuery)}">
        <button class="nf-btn nf-btn-primary" id="search-run">${escapeHtml(t('searchButton'))}</button>
      </div>
      <div id="search-results"></div>`;
    const run = async () => {
      const q = $('#search-q').value.trim();
      state.searchQuery = q;
      if (q.length < 2) return;
      const data = await api('search', { q });
      const box = $('#search-results');
      const section = (title, rows, render) => `
        <section class="nf-card"><h3>${escapeHtml(title)} (${rows.length})</h3>
          ${rows.length ? '<ul class="nf-list">' + rows.map(render).join('') + '</ul>' : '<p class="nf-muted">' + escapeHtml(t('noResults')) + '</p>'}
        </section>`;
      box.innerHTML =
        section('Posts', data.posts || [], (p) => `<li><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${escapeHtml(p.title)}</a> <span class="nf-muted">${escapeHtml(p.author)} · ${escapeHtml(p.status)}</span></li>`) +
        section('Comments', data.comments || [], (c) => `<li>${escapeHtml(c.body)} <span class="nf-muted">${escapeHtml(c.nickname)} · ${escapeHtml(c.status)}</span></li>`) +
        section('Reports', data.reports || [], (r) => `<li>${escapeHtml(r.details)} <span class="nf-muted">${escapeHtml(r.kind)} · ${escapeHtml(r.status)}</span></li>`);
    };
    $('#search-run').addEventListener('click', run);
    $('#search-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    if (state.searchQuery) run();
  }

  async function renderAudit(main) {
    const data = await api('audit', { days: state.auditDays, page: state.auditPage, q: state.auditQuery, event: state.auditEvent });
    const entries = data.entries || [];
    main.innerHTML = `
      <div class="nf-toolbar">
        <label>${escapeHtml(t('days'))}<select id="audit-days">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === state.auditDays ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <input id="audit-q" placeholder="${escapeHtml(t('auditQueryPlaceholder'))}" value="${escapeHtml(state.auditQuery)}">
        <input id="audit-event" placeholder="${escapeHtml(t('auditFilter'))}" value="${escapeHtml(state.auditEvent)}">
        <button class="nf-btn" id="audit-run">${escapeHtml(t('searchButton'))}</button>
        <button class="nf-btn" id="audit-export">${escapeHtml(t('export'))}</button>
      </div>
      <div id="audit-list"></div>
      <div class="nf-pager">
        <button class="nf-btn" id="audit-prev" ${state.auditPage <= 1 ? 'disabled' : ''}>‹</button>
        <span>${state.auditPage} / ${Math.max(1, Math.ceil((data.total || 0) / 30))}</span>
        <button class="nf-btn" id="audit-next" ${state.auditPage * 30 >= (data.total || 0) ? 'disabled' : ''}>›</button>
      </div>`;
    const list = $('#audit-list');
    if (!entries.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else {
      const ul = document.createElement('ul');
      ul.className = 'nf-list';
      entries.forEach((e) => {
        const li = document.createElement('li');
        li.innerHTML = `<span>${escapeHtml(e.action)}</span><span class="nf-muted">${escapeHtml(e.targetType || '')} ${escapeHtml(e.targetId || '')} · ${fmtDate(e.created_at)}</span>`;
        ul.appendChild(li);
      });
      list.appendChild(ul);
    }
    $('#audit-days').addEventListener('change', (e) => { state.auditDays = Number(e.target.value); state.auditPage = 1; renderTab(); });
    $('#audit-run').addEventListener('click', () => { state.auditQuery = $('#audit-q').value.trim(); state.auditEvent = $('#audit-event').value.trim(); state.auditPage = 1; renderTab(); });
    $('#audit-prev').addEventListener('click', () => { if (state.auditPage > 1) { state.auditPage -= 1; renderTab(); } });
    $('#audit-next').addEventListener('click', () => { state.auditPage += 1; renderTab(); });
  }

  async function renderSecurity(main) {
    const data = await api('security');
    state.security = data;
    const words = (data.words || []).join('\n');
    main.innerHTML = `
      <section class="nf-card">
        <h3>${escapeHtml(t('ipHash'))}</h3>
        <p class="nf-mono">${escapeHtml(data.ownIpHash)}…</p>
        <form id="block-form" class="nf-form">
          <input name="ip" placeholder="203.0.113.7" required>
          <input name="label" placeholder="${escapeHtml(t('blockLabel'))}">
          <input name="days" type="number" min="0" value="0" placeholder="${escapeHtml(t('blockDays'))}">
          <button class="nf-btn nf-btn-danger" type="submit">${escapeHtml(t('blockIp'))}</button>
        </form>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('blockedList'))}</h3>
        <ul class="nf-list" id="blocked-list">
          ${(data.blocked || []).map((b) => `<li><span class="nf-mono">${escapeHtml(b.hash)}…</span> <span class="nf-muted">${escapeHtml(b.label || '')}${b.expiresAt ? ' · ' + fmtDate(b.expiresAt) : ' · permanent'}</span> <button class="nf-btn nf-btn-danger" data-hash="${escapeHtml(b.full)}">${escapeHtml(t('unblock'))}</button></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}
        </ul>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('bannedWords'))}</h3>
        <p class="nf-muted">${escapeHtml(t('bannedWordsHint'))}</p>
        <textarea id="words-input" rows="6">${escapeHtml(words)}</textarea>
        <button class="nf-btn nf-btn-primary" id="words-save">${escapeHtml(t('saveWords'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('sessions'))}</h3>
        <ul class="nf-list">
          ${(data.sessions || []).map((s) => `<li><span class="nf-mono">${escapeHtml(s.ip)}… ${escapeHtml(s.agent)}…</span> <span class="nf-muted">${fmtDate(s.createdAt)}${s.current ? ' · you' : ''}</span></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}
        </ul>
        <button class="nf-btn" id="revoke-others">${escapeHtml(t('revokeOthers'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('lockout'))}</h3>
        <p>${escapeHtml(t('lockout'))}: ${data.lockout.blocked ? 'BLOCKED' : fmtNum(data.lockout.failures) + ' / ' + data.lockout.max}</p>
        <button class="nf-btn" id="unlock">${escapeHtml(t('unlock'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('recovery'))}</h3>
        <p class="nf-muted">${escapeHtml(t('recoveryHint'))}</p>
        <p class="nf-muted">${t('recoveryCode')}: ${data.recoveryConfigured ? '✓' : '—'}</p>
        <button class="nf-btn" id="issue-recovery">${escapeHtml(t('issueRecovery'))}</button>
      </section>`;

    $('#block-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('block', null, { ip: fd.get('ip'), label: fd.get('label'), days: Number(fd.get('days') || 0) }, 'POST');
        notify('OK', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
    $$('#blocked-list button[data-hash]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try { await api('unblock', null, { hash: btn.getAttribute('data-hash') }, 'POST'); await renderTab(); }
        catch (err) { notify(err.message, 'error'); }
      });
    });
    $('#words-save').addEventListener('click', async () => {
      const words = $('#words-input').value.split(/[\n,]+/).map((w) => w.trim()).filter(Boolean);
      try { await api('words', null, { words }, 'POST'); notify('OK', 'info'); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#revoke-others').addEventListener('click', async () => {
      try { await api('sessions', null, { op: 'revoke-others' }, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#unlock').addEventListener('click', async () => {
      try { await api('unlock', null, {}, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#issue-recovery').addEventListener('click', async () => {
      try {
        const data = await api('recovery', null, {}, 'POST');
        if (data.recoveryCode) showRecoveryCode(data.recoveryCode);
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  async function renderSettings(main) {
    let health = null;
    try { const r = await fetch('/api/health', { cache: 'no-store' }); health = await r.json(); } catch (_) { health = null; }
    main.innerHTML = `
      <section class="nf-card">
        <h3>${escapeHtml(t('changePassword'))}</h3>
        <form id="password-form" class="nf-form nf-form-col">
          <input name="current" type="password" placeholder="${escapeHtml(t('currentPassword'))}" required>
          <input name="next" type="password" placeholder="${escapeHtml(t('newPassword'))}" required>
          <button class="nf-btn nf-btn-primary" type="submit">${escapeHtml(t('changePassword'))}</button>
        </form>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('system'))}</h3>
        <ul class="nf-list">
          <li><span>${escapeHtml(t('health'))}</span><span class="nf-muted">${health ? escapeHtml(health.status || 'ok') : '—'}</span></li>
          <li><span>${escapeHtml(t('bucket'))}</span><span class="nf-muted">${health && health.bucket ? escapeHtml(JSON.stringify(health.bucket)) : '—'}</span></li>
        </ul>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('export'))}</h3>
        <div class="nf-actions">
          <button class="nf-btn" id="ex-posts">${escapeHtml(t('exportPosts'))}</button>
          <button class="nf-btn" id="ex-comments">${escapeHtml(t('exportComments'))}</button>
          <button class="nf-btn" id="ex-reports">${escapeHtml(t('exportReports'))}</button>
          <button class="nf-btn" id="ex-visits">${escapeHtml(t('exportVisits'))}</button>
        </div>
      </section>`;
    $('#password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try { await api('password', null, { current: fd.get('current'), next: fd.get('next') }, 'POST'); notify('OK', 'info'); e.target.reset(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#ex-posts').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=posts'; });
    $('#ex-comments').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=comments'; });
    $('#ex-reports').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=reports'; });
    $('#ex-visits').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=visits'; });
  }

  boot().catch((err) => {
    document.body.innerHTML = `<p class="nf-error">${escapeHtml(err.message || 'Boot failed')}</p>`;
  });
})();
