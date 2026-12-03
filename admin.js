'use strict';

/* NETFORGE — admin console frontend. English / Hungarian, no dependencies. */
(function () {
  if (typeof window === 'undefined') return;

  const root = document.getElementById('admin-root');
  const API = '/api/admin';

  const TEXTS = {
    hu: {
      console: 'Admin konzol',
      signOut: 'Kilépés',
      loginTitle: 'Adminisztrátori bejelentkezés',
      loginSub: 'Add meg a felhasználónevet és a jelszót. A jelszó scrypt hash-ként tárolódik, a munkamenet HttpOnly sütiben fut.',
      username: 'Felhasználónév',
      password: 'Jelszó',
      signIn: 'Belépés',
      working: 'Folyamatban…',
      setupTitle: 'Első beállítás',
      setupSub: 'Hozd létre az adminisztrátori fiókot. Ez az egyetlen fiók, és a jelszót csak te ismered — a jelszó nem kerül a kódba, a naplókba vagy a chatbe.',
      confirm: 'Jelszó újra',
      createAccount: 'Fiók létrehozása',
      passwordRule: 'Legalább 10 karakter, betű és szám.',
      tabOverview: 'Áttekintés',
      tabPosts: 'Posztok',
      tabComments: 'Kommentek',
      tabReports: 'Jelentések',
      tabSettings: 'Beállítások',
      kpiVisitors: 'Egyedi látogató',
      kpiViews: 'Oldalmegtekintés',
      kpiTodayVisitors: 'Mai látogató',
      kpiTodayViews: 'Mai megtekintés',
      kpiPublished: 'Publikus poszt',
      kpiPending: 'Jóváhagyásra vár',
      kpiComments: 'Komment',
      kpiOpenReports: 'Nyitott jelentés',
      traffic: 'Forgalom',
      dailyTraffic: 'Napi forgalom',
      last7: '7 nap',
      last30: '30 nap',
      last90: '90 nap',
      chartLegend: 'Oszlop = oldalmegtekintés, a szám a napi egyedi látogató.',
      noData: 'Nincs adat ebben az időszakban.',
      topPages: 'Legnézettebb oldalak',
      devices: 'Eszközök',
      countries: 'Országok',
      label: 'Megnevezés',
      value: 'Darab',
      recentActivity: 'Legutóbbi műveletek',
      noActivity: 'Még nincs adminisztrátori művelet.',
      consentNote: 'Csak azok a látogatók számítanak bele a statisztikába, akik elfogadták a süti-nyilatkozatot. IP-címet, böngésző-azonosítót és hivatkozót nem tárolunk; a látogató-azonosító egy naponta cserélődő hash.',
      dbNotice: 'A látogatottsági tábla még nem létezik. Futtasd a supabase/migrations/0008_admin_console.sql fájlt a Supabase SQL szerkesztőben, utána töltsd újra ezt az oldalt.',
      all: 'Összes',
      pending: 'Jóváhagyásra vár',
      published: 'Publikus',
      removed: 'Törölt',
      hidden: 'Elrejtett',
      search: 'Keresés cím vagy szerző szerint…',
      refresh: 'Frissítés',
      open: 'Megnyitás',
      publish: 'Publikálás',
      hide: 'Elrejtés',
      delete: 'Törlés',
      deletePostConfirm: 'Biztosan törlöd ezt a posztot a képpel, kommentekkel és szavazatokkal együtt?',
      approve: 'Jóváhagyás',
      deleteCommentConfirm: 'Biztosan törlöd ezt a kommentet?',
      noPosts: 'Nincs poszt ebben a szűrőben.',
      noComments: 'Nincs komment ebben a szűrőben.',
      noReports: 'Nincs jelentés ebben a szűrőben.',
      prev: 'Előző',
      next: 'Következő',
      pageOf: '{page} / {pages} oldal · összesen {total}',
      by: 'Szerző',
      votes: 'szavazat',
      comments: 'komment',
      reportBug: 'Hiba',
      reportIdea: 'Ötlet',
      reportAbuse: 'Visszaélés',
      reportOther: 'Egyéb',
      statusOpen: 'Nyitott',
      statusResolved: 'Megoldva',
      statusDismissed: 'Elutasítva',
      resolve: 'Megoldva',
      dismiss: 'Elutasítás',
      reopen: 'Újranyitás',
      deleteReportConfirm: 'Biztosan törlöd ezt a jelentést a képével együtt?',
      contact: 'Kapcsolat',
      pageLabel: 'Oldal',
      from: 'Feladó',
      image: 'Kép',
      settingsPassword: 'Jelszó módosítása',
      currentPassword: 'Jelenlegi jelszó',
      newPassword: 'Új jelszó',
      save: 'Mentés',
      passwordChanged: 'A jelszó frissítve.',
      settingsSystem: 'Rendszerállapot',
      systemCheck: 'Ellenőrzés',
      systemNote: 'Adatbázis, tárhely és környezeti változók állapota. Értékeket soha nem jelenít meg.',
      settingsSession: 'Munkamenet',
      sessionNote: 'A munkamenet 7 nap után lejár. Kilépéskor a szerveroldali munkamenet azonnal törlődik.',
      saved: 'Mentve.',
      deleted: 'Törölve.',
      done: 'Kész.',
      error: 'Hiba',
      empty: 'Nincs megjeleníthető adat.',
      footer: 'NETFORGE · privát admin konzol',
      logoutConfirm: 'Kilépsz?',
    },
    en: {
      console: 'Admin console',
      signOut: 'Sign out',
      loginTitle: 'Administrator sign in',
      loginSub: 'Enter the username and password. The password is stored as a scrypt hash and the session runs in an HttpOnly cookie.',
      username: 'Username',
      password: 'Password',
      signIn: 'Sign in',
      working: 'Working…',
      setupTitle: 'First-time setup',
      setupSub: 'Create the administrator account. It is the only account, and only you know the password — it never goes into the code, the logs or the chat.',
      confirm: 'Repeat password',
      createAccount: 'Create account',
      passwordRule: 'At least 10 characters, with a letter and a digit.',
      tabOverview: 'Overview',
      tabPosts: 'Posts',
      tabComments: 'Comments',
      tabReports: 'Reports',
      tabSettings: 'Settings',
      kpiVisitors: 'Unique visitors',
      kpiViews: 'Page views',
      kpiTodayVisitors: 'Visitors today',
      kpiTodayViews: 'Views today',
      kpiPublished: 'Public posts',
      kpiPending: 'Awaiting review',
      kpiComments: 'Comments',
      kpiOpenReports: 'Open reports',
      traffic: 'Traffic',
      dailyTraffic: 'Daily traffic',
      last7: '7 days',
      last30: '30 days',
      last90: '90 days',
      chartLegend: 'Bar = page views, the number is that day\'s unique visitors.',
      noData: 'No data in this period.',
      topPages: 'Most viewed pages',
      devices: 'Devices',
      countries: 'Countries',
      label: 'Label',
      value: 'Count',
      recentActivity: 'Recent admin actions',
      noActivity: 'No admin action yet.',
      consentNote: 'Only visitors who accepted the cookie notice are counted. No IP address, browser identifier or referrer is stored; the visitor id is a hash that rotates daily.',
      dbNotice: 'The visitor table does not exist yet. Run supabase/migrations/0008_admin_console.sql in the Supabase SQL editor, then reload this page.',
      all: 'All',
      pending: 'Awaiting review',
      published: 'Public',
      removed: 'Removed',
      hidden: 'Hidden',
      search: 'Search title or author…',
      refresh: 'Refresh',
      open: 'Open',
      publish: 'Publish',
      hide: 'Hide',
      delete: 'Delete',
      deletePostConfirm: 'Delete this post together with its image, comments and votes?',
      approve: 'Approve',
      deleteCommentConfirm: 'Delete this comment?',
      noPosts: 'No posts in this filter.',
      noComments: 'No comments in this filter.',
      noReports: 'No reports in this filter.',
      prev: 'Previous',
      next: 'Next',
      pageOf: 'Page {page} of {pages} · {total} total',
      by: 'By',
      votes: 'votes',
      comments: 'comments',
      reportBug: 'Bug',
      reportIdea: 'Idea',
      reportAbuse: 'Abuse',
      reportOther: 'Other',
      statusOpen: 'Open',
      statusResolved: 'Resolved',
      statusDismissed: 'Dismissed',
      resolve: 'Resolve',
      dismiss: 'Dismiss',
      reopen: 'Reopen',
      deleteReportConfirm: 'Delete this report together with its image?',
      contact: 'Contact',
      pageLabel: 'Page',
      from: 'From',
      image: 'Image',
      settingsPassword: 'Change password',
      currentPassword: 'Current password',
      newPassword: 'New password',
      save: 'Save',
      passwordChanged: 'Password updated.',
      settingsSystem: 'System status',
      systemCheck: 'Check',
      systemNote: 'Database, storage and environment variable status. Values are never shown.',
      settingsSession: 'Session',
      sessionNote: 'The session expires after 7 days. Signing out deletes the server-side session immediately.',
      saved: 'Saved.',
      deleted: 'Deleted.',
      done: 'Done.',
      error: 'Error',
      empty: 'Nothing to show.',
      footer: 'NETFORGE · private admin console',
      logoutConfirm: 'Sign out?',
    },
  };

  const state = {
    session: null,
    lang: localStorage.getItem('nf-admin-lang') === 'en' ? 'en' : 'hu',
    tab: 'overview',
    days: 7,
    stats: null,
    statsError: '',
    posts: { status: 'pending', page: 1, q: '', data: null },
    comments: { status: 'hidden', data: null },
    reports: { status: 'open', data: null },
    counts: { pending: 0, openReports: 0 },
    health: null,
  };

  const t = (key, vars) => {
    const dict = TEXTS[state.lang] || TEXTS.hu;
    let value = dict[key] !== undefined ? dict[key] : (TEXTS.hu[key] !== undefined ? TEXTS.hu[key] : key);
    if (vars) for (const [name, replacement] of Object.entries(vars)) value = value.replace('{' + name + '}', replacement);
    return value;
  };

  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function csrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)nf_admin_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function readJson(response) {
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch (_) { data = { ok: false, error: text.slice(0, 200) }; }
    if (!response.ok) {
      const error = new Error(data.error || ('HTTP ' + response.status));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function get(action, params) {
    const query = new URLSearchParams(Object.assign({ action }, params || {}));
    const response = await fetch(API + '?' + query.toString(), { credentials: 'same-origin', cache: 'no-store' });
    return readJson(response);
  }

  async function post(action, payload) {
    const response = await fetch(API, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken() },
      body: JSON.stringify(Object.assign({ action }, payload || {})),
    });
    return readJson(response);
  }

  function setMsg(text, kind) {
    const el = document.getElementById('admin-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'msg' + (kind ? ' ' + kind : '');
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const text = String(iso);
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
    const date = new Date(dateOnly ? text + 'T00:00:00' : text);
    if (Number.isNaN(date.getTime())) return '—';
    const locale = state.lang === 'hu' ? 'hu-HU' : 'en-GB';
    return dateOnly
      ? date.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
      : date.toLocaleString(locale, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  /* ------------------------------------------------------------------ auth */

  function renderAuth(mode) {
    const isSetup = mode === 'setup';
    root.innerHTML = `
      <div class="auth-wrap">
        <div class="card">
          <h1>${esc(isSetup ? t('setupTitle') : t('loginTitle'))}</h1>
          <p class="sub">${esc(isSetup ? t('setupSub') : t('loginSub'))}</p>
          <form id="auth-form" autocomplete="on">
            <div class="field">
              <label for="auth-user">${esc(t('username'))}</label>
              <input id="auth-user" name="username" required minlength="3" maxlength="32" autocomplete="username" spellcheck="false" />
            </div>
            <div class="field">
              <label for="auth-pass">${esc(t('password'))}</label>
              <input id="auth-pass" name="password" type="password" required minlength="10" maxlength="200" autocomplete="${isSetup ? 'new-password' : 'current-password'}" />
            </div>
            ${isSetup ? `
            <div class="field">
              <label for="auth-confirm">${esc(t('confirm'))}</label>
              <input id="auth-confirm" name="confirm" type="password" required minlength="10" maxlength="200" autocomplete="new-password" />
            </div>` : ''}
            <div class="form-foot">
              <button class="btn btn-primary" type="submit">${esc(isSetup ? t('createAccount') : t('signIn'))}</button>
              <span class="msg" id="auth-msg">${isSetup ? esc(t('passwordRule')) : ''}</span>
            </div>
          </form>
        </div>
        <div class="foot"><a href="/#hub">← Community</a></div>
      </div>`;

    const form = document.getElementById('auth-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const msg = document.getElementById('auth-msg');
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      msg.className = 'msg';
      msg.textContent = t('working');
      try {
        const payload = {
          username: form.username.value.trim(),
          password: form.password.value,
        };
        if (isSetup) payload.confirm = form.confirm.value;
        const result = await post(isSetup ? 'setup' : 'login', payload);
        state.session = result;
        await boot();
      } catch (error) {
        msg.className = 'msg err';
        msg.textContent = error.message;
        button.disabled = false;
      }
    });
  }

  /* -------------------------------------------------------------- dashboard */

  function tabsHtml() {
    const items = [
      ['overview', t('tabOverview'), ''],
      ['posts', t('tabPosts'), state.counts.pending ? '<span class="count">' + state.counts.pending + '</span>' : ''],
      ['comments', t('tabComments'), ''],
      ['reports', t('tabReports'), state.counts.openReports ? '<span class="count">' + state.counts.openReports + '</span>' : ''],
      ['settings', t('tabSettings'), ''],
    ];
    return items.map(([key, label, count]) =>
      `<button type="button" data-tab="${key}" class="${state.tab === key ? 'active' : ''}">${esc(label)}${count}</button>`).join('');
  }

  function renderShell() {
    root.innerHTML = `
      <header class="admin-top">
        <div class="admin-brand">
          <span class="mark">NF</span>
          <span>NETFORGE<small>${esc(t('console'))}</small></span>
        </div>
        <span class="spacer"></span>
        <span class="admin-user">@${esc(state.session && state.session.username)}</span>
        <span class="lang-switch">
          <button type="button" data-lang="hu" class="${state.lang === 'hu' ? 'active' : ''}">HU</button>
          <button type="button" data-lang="en" class="${state.lang === 'en' ? 'active' : ''}">EN</button>
        </span>
        <button class="btn btn-sm" type="button" data-action="logout">${esc(t('signOut'))}</button>
      </header>
      <nav class="tabs">${tabsHtml()}</nav>
      <div class="msg" id="admin-msg"></div>
      <main id="admin-main"></main>
      <div class="foot">${esc(t('footer'))}</div>`;

    root.querySelectorAll('[data-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        state.tab = button.dataset.tab;
        renderShell();
        loadTab();
      });
    });
    root.querySelectorAll('[data-lang]').forEach((button) => {
      button.addEventListener('click', () => {
        state.lang = button.dataset.lang;
        localStorage.setItem('nf-admin-lang', state.lang);
        renderShell();
        loadTab();
      });
    });
    root.querySelector('[data-action="logout"]').addEventListener('click', async () => {
      if (!window.confirm(t('logoutConfirm'))) return;
      try { await post('logout'); } catch (_) { /* ignore */ }
      state.session = null;
      boot();
    });
    bindActions();
  }

  let actionsBound = false;
  function bindActions() {
    if (actionsBound) return;
    actionsBound = true;
    root.addEventListener('click', handleActionClick);
  }

  function main() {
    return document.getElementById('admin-main');
  }

  function loadTab() {
    if (state.tab === 'overview') return loadOverview();
    if (state.tab === 'posts') return loadPosts();
    if (state.tab === 'comments') return loadComments();
    if (state.tab === 'reports') return loadReports();
    return renderSettings();
  }

  async function loadOverview() {
    const box = main();
    if (!box) return;
    box.innerHTML = '<div class="card"><p class="lead">' + esc(t('working')) + '</p></div>';
    try {
      const data = await get('stats', { days: state.days });
      state.stats = data;
      state.statsError = data.metricsError || '';
      state.counts.pending = data.content.postsPending || 0;
      state.counts.openReports = data.content.reportsOpen || 0;
      renderOverview();
      const tabs = root.querySelector('.tabs');
      if (tabs) tabs.innerHTML = tabsHtml();
      tabs && root.querySelectorAll('[data-tab]').forEach((button) => {
        button.addEventListener('click', () => {
          state.tab = button.dataset.tab;
          renderShell();
          loadTab();
        });
      });
    } catch (error) {
      if (error.status === 401) return boot();
      box.innerHTML = '<div class="card"><p class="lead">' + esc(error.message) + '</p></div>';
    }
  }

  function tableHtml(title, rows, empty) {
    const body = rows && rows.length
      ? rows.map((row) => `<tr><td>${esc(row.label || '—')}</td><td class="num">${Number(row.total || 0)}</td></tr>`).join('')
      : `<tr><td colspan="2" class="empty">${esc(empty || t('empty'))}</td></tr>`;
    return `
      <div class="card">
        <div class="card-head"><h2>${esc(title)}</h2></div>
        <table class="mini-table">
          <thead><tr><th>${esc(t('label'))}</th><th style="text-align:right">${esc(t('value'))}</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>`;
  }

  function chartHtml(daily) {
    if (!daily || !daily.length) return '<p class="hint">' + esc(t('noData')) + '</p>';
    const max = Math.max.apply(null, daily.map((day) => Number(day.views) || 0).concat([1]));
    const bars = daily.map((day) => {
      const height = Math.max(2, Math.round(((Number(day.views) || 0) / max) * 100));
      return `<div class="bar-wrap" title="${esc(day.day)}: ${Number(day.views) || 0}">
        <div class="bar" style="height:${height}%"></div>
        <small>${esc(String(day.day).slice(5))}</small>
      </div>`;
    }).join('');
    const visitors = daily.map((day) => Number(day.visitors) || 0);
    const summary = daily.map((day) => `<span>${esc(String(day.day).slice(5))}: ${Number(day.visitors) || 0}</span>`).join(' · ');
    return `<div class="chart">${bars}</div>
      <div class="chart-legend">${esc(t('chartLegend'))}</div>
      <div class="chart-legend" style="color:#7f9187">${visitors.reduce((a, b) => a + b, 0)} · ${summary}</div>`;
  }

  function deviceLabel(label) {
    if (label === 'desktop') return state.lang === 'hu' ? 'Asztali' : 'Desktop';
    if (label === 'mobile') return state.lang === 'hu' ? 'Mobil' : 'Mobile';
    if (label === 'tablet') return state.lang === 'hu' ? 'Tablet' : 'Tablet';
    return state.lang === 'hu' ? 'Ismeretlen' : 'Unknown';
  }

  function renderOverview() {
    const box = main();
    if (!box || !state.stats) return;
    const data = state.stats;
    const metrics = data.metrics;
    const content = data.content;
    const kpi = (label, value, accent) => `<div class="kpi${accent ? ' accent' : ''}"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`;

    const notice = state.statsError
      ? `<div class="card"><div class="notice">${esc(t('dbNotice'))}</div></div>` : '';

    box.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>${esc(t('traffic'))}</h2>
          <span class="range">
            ${[7, 30, 90].map((days) => `<button type="button" class="btn btn-sm ${state.days === days ? 'btn-primary' : ''}" data-days="${days}">${esc(t('last' + days))}</button>`).join('')}
          </span>
        </div>
        <div class="kpis">
          ${kpi(t('kpiVisitors'), metrics ? Number(metrics.visitors || 0) : '—', true)}
          ${kpi(t('kpiViews'), metrics ? Number(metrics.views || 0) : '—')}
          ${kpi(t('kpiTodayVisitors'), Number(data.today.visitors || 0))}
          ${kpi(t('kpiTodayViews'), Number(data.today.views || 0))}
          ${kpi(t('kpiPublished'), Number(content.postsPublished || 0))}
          ${kpi(t('kpiPending'), Number(content.postsPending || 0))}
          ${kpi(t('kpiComments'), Number(content.commentsPublished || 0))}
          ${kpi(t('kpiOpenReports'), Number(content.reportsOpen || 0))}
        </div>
        <p class="hint">${esc(t('consentNote'))}</p>
        <p class="hint">${esc(fmtDate(data.range.from))} — ${esc(fmtDate(data.range.to))}</p>
      </div>
      ${notice}
      <div class="card">
        <div class="card-head"><h2>${esc(t('dailyTraffic'))}</h2></div>
        ${metrics ? chartHtml(metrics.daily) : '<p class="hint">' + esc(t('noData')) + '</p>'}
      </div>
      <div class="split">
        ${tableHtml(t('topPages'), metrics ? metrics.pages : [])}
        ${tableHtml(t('devices'), metrics ? (metrics.devices || []).map((row) => ({ label: deviceLabel(row.label), total: row.total })) : [])}
        ${tableHtml(t('countries'), metrics ? metrics.countries : [])}
      </div>
      <div class="card">
        <div class="card-head"><h2>${esc(t('recentActivity'))}</h2></div>
        ${(data.audit && data.audit.length)
          ? `<table class="mini-table"><tbody>${data.audit.map((row) =>
            `<tr><td>${esc(fmtDate(row.created_at))}</td><td>${esc(row.action)}</td><td>${esc(String(row.target_id || '').slice(0, 8))}</td></tr>`).join('')}</tbody></table>`
          : `<p class="hint">${esc(t('noActivity'))}</p>`}
      </div>`;

    box.querySelectorAll('[data-days]').forEach((button) => {
      button.addEventListener('click', () => {
        state.days = Number(button.dataset.days) || 7;
        loadOverview();
      });
    });
  }

  /* ----------------------------------------------------------------- posts */

  function statusBadge(status) {
    const labels = {
      published: t('published'), pending: t('pending'), removed: t('removed'), rejected: t('removed'), hidden: t('hidden'),
    };
    return `<span class="badge ${esc(status)}">${esc(labels[status] || status)}</span>`;
  }

  async function loadPosts() {
    const box = main();
    if (!box) return;
    if (!state.posts.data) box.innerHTML = '<div class="card"><p class="lead">' + esc(t('working')) + '</p></div>';
    try {
      const data = await get('posts', {
        status: state.posts.status,
        page: state.posts.page,
        q: state.posts.q,
      });
      state.posts.data = data;
      renderPosts();
    } catch (error) {
      if (error.status === 401) return boot();
      box.innerHTML = '<div class="card"><p class="lead">' + esc(error.message) + '</p></div>';
    }
  }

  function renderPosts() {
    const box = main();
    const data = state.posts.data;
    if (!box || !data) return;
    const filters = ['pending', 'published', 'removed', 'all'];
    const pages = Math.max(1, Math.ceil((data.total || 0) / 20));
    box.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="posts-status">
            ${filters.map((value) => `<option value="${value}" ${state.posts.status === value ? 'selected' : ''}>${esc(value === 'all' ? t('all') : t(value))}</option>`).join('')}
          </select>
          <input id="posts-q" type="search" placeholder="${esc(t('search'))}" value="${esc(state.posts.q)}" />
          <button class="btn btn-sm" type="button" id="posts-refresh">${esc(t('refresh'))}</button>
        </div>
        ${(data.posts && data.posts.length) ? data.posts.map((item) => `
          <div class="row-card">
            <div class="row-flex">
              ${item.hasImage ? `<img class="thumb" src="${esc(item.image)}" alt="" loading="lazy" data-open-image="${esc(item.image)}" />` : ''}
              <div class="row-main">
                <h3><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a></h3>
                <div class="row-meta">
                  ${statusBadge(item.status)}
                  <span>${esc(t('by'))}: ${esc(item.author)}</span>
                  <span>▲ ${Number(item.upvotes || 0)} ${esc(t('votes'))}</span>
                  <span>💬 ${Number(item.comments || 0)} ${esc(t('comments'))}</span>
                  <span>${esc(fmtDate(item.createdAt))}</span>
                </div>
                <p class="row-body">${esc(item.excerpt || '')}</p>
                <div class="row-actions">
                  <a class="btn btn-sm btn-ghost" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(t('open'))} ↗</a>
                  ${item.status !== 'published' ? `<button class="btn btn-sm btn-primary" type="button" data-post-op="publish" data-id="${esc(item.id)}">${esc(t('publish'))}</button>` : ''}
                  ${item.status !== 'pending' ? `<button class="btn btn-sm btn-warn" type="button" data-post-op="hide" data-id="${esc(item.id)}">${esc(t('hide'))}</button>` : ''}
                  <button class="btn btn-sm btn-danger" type="button" data-post-op="delete" data-id="${esc(item.id)}">${esc(t('delete'))}</button>
                </div>
              </div>
            </div>
          </div>`).join('')
          : `<div class="empty">${esc(t('noPosts'))}</div>`}
        ${pages > 1 ? `<div class="pager">
          <button class="btn btn-sm" type="button" data-page="${Math.max(1, state.posts.page - 1)}" ${state.posts.page <= 1 ? 'disabled' : ''}>${esc(t('prev'))}</button>
          <span>${esc(t('pageOf', { page: state.posts.page, pages, total: data.total || 0 }))}</span>
          <button class="btn btn-sm" type="button" data-page="${Math.min(pages, state.posts.page + 1)}" ${state.posts.page >= pages ? 'disabled' : ''}>${esc(t('next'))}</button>
        </div>` : ''}
      </div>`;

    document.getElementById('posts-status').addEventListener('change', (event) => {
      state.posts.status = event.target.value;
      state.posts.page = 1;
      state.posts.data = null;
      loadPosts();
    });
    document.getElementById('posts-refresh').addEventListener('click', () => {
      state.posts.data = null;
      loadPosts();
    });
    const search = document.getElementById('posts-q');
    search.addEventListener('input', () => {
      state.posts.q = search.value.trim();
      clearTimeout(search._timer);
      search._timer = setTimeout(() => { state.posts.page = 1; loadPosts(); }, 350);
    });
    box.querySelectorAll('[data-page]').forEach((button) => {
      button.addEventListener('click', () => {
        state.posts.page = Number(button.dataset.page) || 1;
        loadPosts();
      });
    });
  }

  /* -------------------------------------------------------------- comments */

  async function loadComments() {
    const box = main();
    if (!box) return;
    if (!state.comments.data) box.innerHTML = '<div class="card"><p class="lead">' + esc(t('working')) + '</p></div>';
    try {
      const data = await get('comments', { status: state.comments.status });
      state.comments.data = data;
      renderComments();
    } catch (error) {
      if (error.status === 401) return boot();
      box.innerHTML = '<div class="card"><p class="lead">' + esc(error.message) + '</p></div>';
    }
  }

  function renderComments() {
    const box = main();
    const data = state.comments.data;
    if (!box || !data) return;
    box.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="comments-status">
            ${['hidden', 'published', 'all'].map((value) => `<option value="${value}" ${state.comments.status === value ? 'selected' : ''}>${esc(value === 'all' ? t('all') : t(value))}</option>`).join('')}
          </select>
          <button class="btn btn-sm" type="button" id="comments-refresh">${esc(t('refresh'))}</button>
        </div>
        ${(data.comments && data.comments.length) ? data.comments.map((item) => `
          <div class="row-card">
            <div class="row-meta">
              ${statusBadge(item.status)}
              <span>${esc(item.nickname)}</span>
              <span>${esc(fmtDate(item.createdAt))}</span>
              ${item.post ? `<a href="/#post/${esc(item.post.slug)}" target="_blank" rel="noopener noreferrer">${esc(item.post.title)} ↗</a>` : ''}
            </div>
            <p class="row-body">${esc(item.body)}</p>
            <div class="row-actions">
              ${item.status !== 'published' ? `<button class="btn btn-sm btn-primary" type="button" data-comment-op="publish" data-id="${esc(item.id)}">${esc(t('approve'))}</button>` : ''}
              ${item.status !== 'hidden' ? `<button class="btn btn-sm btn-warn" type="button" data-comment-op="hide" data-id="${esc(item.id)}">${esc(t('hide'))}</button>` : ''}
              <button class="btn btn-sm btn-danger" type="button" data-comment-op="delete" data-id="${esc(item.id)}">${esc(t('delete'))}</button>
            </div>
          </div>`).join('')
          : `<div class="empty">${esc(t('noComments'))}</div>`}
      </div>`;

    document.getElementById('comments-status').addEventListener('change', (event) => {
      state.comments.status = event.target.value;
      state.comments.data = null;
      loadComments();
    });
    document.getElementById('comments-refresh').addEventListener('click', () => {
      state.comments.data = null;
      loadComments();
    });
  }

  /* --------------------------------------------------------------- reports */

  async function loadReports() {
    const box = main();
    if (!box) return;
    if (!state.reports.data) box.innerHTML = '<div class="card"><p class="lead">' + esc(t('working')) + '</p></div>';
    try {
      const data = await get('reports', { status: state.reports.status });
      state.reports.data = data;
      renderReports();
    } catch (error) {
      if (error.status === 401) return boot();
      box.innerHTML = '<div class="card"><p class="lead">' + esc(error.message) + '</p></div>';
    }
  }

  function reportKind(kind) {
    const map = { bug: t('reportBug'), idea: t('reportIdea'), abuse: t('reportAbuse'), other: t('reportOther') };
    return `<span class="badge ${esc(kind)}">${esc(map[kind] || kind)}</span>`;
  }

  function reportStatus(status) {
    const map = { open: t('statusOpen'), resolved: t('statusResolved'), dismissed: t('statusDismissed') };
    return `<span class="badge ${esc(status)}">${esc(map[status] || status)}</span>`;
  }

  function renderReports() {
    const box = main();
    const data = state.reports.data;
    if (!box || !data) return;
    box.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="reports-status">
            ${['open', 'resolved', 'dismissed', 'all'].map((value) => `<option value="${value}" ${state.reports.status === value ? 'selected' : ''}>${esc(value === 'all' ? t('all') : value === 'open' ? t('statusOpen') : value === 'resolved' ? t('statusResolved') : t('statusDismissed'))}</option>`).join('')}
          </select>
          <button class="btn btn-sm" type="button" id="reports-refresh">${esc(t('refresh'))}</button>
        </div>
        ${(data.reports && data.reports.length) ? data.reports.map((item) => `
          <div class="row-card">
            <div class="row-flex">
              ${item.hasImage ? `<img class="thumb" src="${esc(item.image)}" alt="" loading="lazy" data-open-image="${esc(item.image)}" />` : ''}
              <div class="row-main">
                <div class="row-meta">
                  ${reportKind(item.kind)} ${reportStatus(item.status)}
                  <span>${esc(t('from'))}: ${esc(item.nickname)}</span>
                  <span>${esc(fmtDate(item.createdAt))}</span>
                </div>
                <p class="row-body">${esc(item.details)}</p>
                <div class="row-meta" style="margin-top:8px">
                  ${item.contact ? `<span>${esc(t('contact'))}: ${esc(item.contact)}</span>` : ''}
                  ${item.page ? `<span>${esc(t('pageLabel'))}: ${esc(item.page)}</span>` : ''}
                </div>
                <div class="row-actions">
                  ${item.status !== 'open' ? `<button class="btn btn-sm btn-ghost" type="button" data-report-op="reopen" data-id="${esc(item.id)}">${esc(t('reopen'))}</button>` : ''}
                  ${item.status !== 'resolved' ? `<button class="btn btn-sm btn-primary" type="button" data-report-op="resolve" data-id="${esc(item.id)}">${esc(t('resolve'))}</button>` : ''}
                  ${item.status === 'open' ? `<button class="btn btn-sm btn-warn" type="button" data-report-op="dismiss" data-id="${esc(item.id)}">${esc(t('dismiss'))}</button>` : ''}
                  <button class="btn btn-sm btn-danger" type="button" data-report-op="delete" data-id="${esc(item.id)}">${esc(t('delete'))}</button>
                </div>
              </div>
            </div>
          </div>`).join('')
          : `<div class="empty">${esc(t('noReports'))}</div>`}
      </div>`;

    document.getElementById('reports-status').addEventListener('change', (event) => {
      state.reports.status = event.target.value;
      state.reports.data = null;
      loadReports();
    });
    document.getElementById('reports-refresh').addEventListener('click', () => {
      state.reports.data = null;
      loadReports();
    });
  }

  /* -------------------------------------------------------------- settings */

  function renderSettings() {
    const box = main();
    if (!box) return;
    box.innerHTML = `
      <div class="card">
        <div class="card-head"><h2>${esc(t('settingsPassword'))}</h2></div>
        <form id="password-form">
          <div class="field"><label for="pw-current">${esc(t('currentPassword'))}</label><input id="pw-current" name="current" type="password" required autocomplete="current-password" /></div>
          <div class="field"><label for="pw-next">${esc(t('newPassword'))}</label><input id="pw-next" name="next" type="password" required minlength="10" autocomplete="new-password" /></div>
          <div class="field"><label for="pw-confirm">${esc(t('confirm'))}</label><input id="pw-confirm" name="confirm" type="password" required minlength="10" autocomplete="new-password" /></div>
          <div class="form-foot"><button class="btn btn-primary" type="submit">${esc(t('save'))}</button></div>
        </form>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>${esc(t('settingsSystem'))}</h2>
          <span class="spacer" style="flex:1"></span>
          <button class="btn btn-sm" type="button" id="health-check">${esc(t('systemCheck'))}</button>
        </div>
        <div id="health-box"><p class="hint">${esc(t('systemNote'))}</p></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>${esc(t('settingsSession'))}</h2></div>
        <p class="hint">${esc(t('sessionNote'))}</p>
        <div class="row-actions"><button class="btn btn-sm btn-danger" type="button" data-action="logout-2">${esc(t('signOut'))}</button></div>
      </div>`;

    document.getElementById('password-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      if (form.next.value !== form.confirm.value) {
        setMsg(state.lang === 'hu' ? 'A két új jelszó nem egyezik.' : 'The two new passwords do not match.', 'err');
        return;
      }
      try {
        await post('password', { current: form.current.value, next: form.next.value });
        form.reset();
        setMsg(t('passwordChanged'), 'ok');
      } catch (error) {
        setMsg(error.message, 'err');
      }
    });

    document.getElementById('health-check').addEventListener('click', async () => {
      const boxEl = document.getElementById('health-box');
      boxEl.innerHTML = '<p class="hint">' + esc(t('working')) + '</p>';
      try {
        const response = await fetch('/api/health', { cache: 'no-store' });
        const report = await response.json();
        const lines = [
          [t('settingsSystem'), report.status || 'unknown'],
          ['SUPABASE_URL', report.env && report.env.SUPABASE_URL ? 'set' : 'missing'],
          ['SUPABASE_SERVICE_ROLE_KEY', report.env && report.env.SUPABASE_SERVICE_ROLE_KEY ? 'set' : 'missing'],
          ['database', (report.database && report.database.message) || '—'],
          ['storage', (report.storage && report.storage.message) || '—'],
        ];
        boxEl.innerHTML = '<div class="status-grid">' + lines.map(([name, value]) =>
          `<div class="status-line"><b>${esc(name)}</b><span>${esc(value)}</span></div>`).join('') + '</div>';
      } catch (error) {
        boxEl.innerHTML = '<p class="hint">' + esc(error.message) + '</p>';
      }
    });

    box.querySelector('[data-action="logout-2"]').addEventListener('click', async () => {
      if (!window.confirm(t('logoutConfirm'))) return;
      try { await post('logout'); } catch (_) { /* ignore */ }
      state.session = null;
      boot();
    });
  }

  /* --------------------------------------------------------------- actions */

  async function handleActionClick(event) {
    if (!event.target || !event.target.closest) return;

    const image = event.target.closest('[data-open-image]');
    if (image) {
      window.open(image.dataset.openImage, '_blank', 'noopener');
      return;
    }

    const postButton = event.target.closest('[data-post-op]');
    if (postButton) {
      const op = postButton.dataset.postOp;
      const id = postButton.dataset.id;
      if (op === 'delete' && !window.confirm(t('deletePostConfirm'))) return;
      postButton.disabled = true;
      try {
        await post('post', { id, op });
        setMsg(t(op === 'delete' ? 'deleted' : 'saved'), 'ok');
        state.posts.data = null;
        loadPosts();
      } catch (error) {
        setMsg(error.message, 'err');
        postButton.disabled = false;
      }
      return;
    }

    const commentButton = event.target.closest('[data-comment-op]');
    if (commentButton) {
      const op = commentButton.dataset.commentOp;
      if (op === 'delete' && !window.confirm(t('deleteCommentConfirm'))) return;
      commentButton.disabled = true;
      try {
        await post('comment', { id: commentButton.dataset.id, op });
        setMsg(t(op === 'delete' ? 'deleted' : 'saved'), 'ok');
        state.comments.data = null;
        loadComments();
      } catch (error) {
        setMsg(error.message, 'err');
        commentButton.disabled = false;
      }
      return;
    }

    const reportButton = event.target.closest('[data-report-op]');
    if (reportButton) {
      const op = reportButton.dataset.reportOp;
      if (op === 'delete' && !window.confirm(t('deleteReportConfirm'))) return;
      reportButton.disabled = true;
      try {
        await post('report', { id: reportButton.dataset.id, op });
        setMsg(t(op === 'delete' ? 'deleted' : 'saved'), 'ok');
        state.reports.data = null;
        loadReports();
      } catch (error) {
        setMsg(error.message, 'err');
        reportButton.disabled = false;
      }
    }
  }

  /* ------------------------------------------------------------------ boot */

  async function boot() {
    try {
      const session = await get('session');
      state.session = session;
      if (session.needsSetup) return renderAuth('setup');
      if (!session.signedIn) return renderAuth('login');
      renderShell();
      loadTab();
    } catch (error) {
      root.innerHTML = '<div class="card"><p class="lead">' + esc(error.message) + '</p></div>';
    }
  }

  boot();
})();
