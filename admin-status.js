'use strict';

/* NETFORGE — setup status page. Renders /api/health: booleans and upstream
   error text only, never an env value. */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function row(badge, badgeText, title, message, hint) {
    return `
      <div class="status-row">
        <span class="status-badge ${badge}">${esc(badgeText)}</span>
        <div class="status-body">
          <strong>${esc(title)}</strong>
          <p>${esc(message)}</p>
          ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
        </div>
      </div>`;
  }

  function envBadge(present) {
    return present ? ['ok', 'set'] : ['bad', 'missing'];
  }

  function stateBadge(state) {
    if (state === 'ok') return ['ok', 'works'];
    if (state === 'missing-env') return ['bad', 'blocked'];
    if (state === 'unknown') return ['warn', 'n/a'];
    if (state === 'warn') return ['warn', 'check'];
    return ['bad', 'error'];
  }

  function render(report) {
    const summary = $('status-summary');
    if (summary) {
      const good = report.status === 'ok';
      summary.innerHTML = '<span class="status-dot-live' + (good ? '' : ' bad') + '"></span> ' +
        (good ? 'Everything the feed needs is configured.' :
          report.status === 'missing-env' ? 'Some environment variables are missing.' :
            'The configuration is present but not working.');
    }

    const env = report.env || {};
    const db = report.database || {};
    const storage = report.storage || {};
    const urlBadge = envBadge(env.SUPABASE_URL);
    const keyBadge = envBadge(env.SUPABASE_SERVICE_ROLE_KEY);
    const dbBadge = stateBadge(db.state);
    const storageBadge = stateBadge(storage.state);

    const rows = [
      row(urlBadge[0], urlBadge[1], 'SUPABASE_URL',
        env.SUPABASE_URL ? 'The project URL is present in this deployment.' : 'Not set for this environment.',
        env.SUPABASE_URL ? '' : 'Vercel → Settings → Environment Variables, mark Production, then redeploy.'),
      row(keyBadge[0], keyBadge[1], 'SUPABASE_SERVICE_ROLE_KEY',
        env.SUPABASE_SERVICE_ROLE_KEY ? 'A service_role key is present in this deployment.' : 'Not set for this environment.',
        env.SUPABASE_SERVICE_ROLE_KEY ? '' : 'Use the service_role key from Supabase → Project Settings → API.'),
      row(dbBadge[0], dbBadge[1], 'Database connection',
        db.message || 'Not checked.',
        db.hint || ''),
      row(storageBadge[0], storageBadge[1], 'Image storage',
        storage.message || 'Not checked.',
        storage.hint || ''),
      row('warn', 'optional', 'OpenAI moderation',
        env.OPENAI_API_KEY ? 'OPENAI_API_KEY is set, so posts are also screened by the moderation API.' : 'No OPENAI_API_KEY: only the built-in keyword filter runs.',
        ''),
      row('warn', 'optional', 'Storage bucket',
        'Bucket name: ' + (env.SUPABASE_STORAGE_BUCKET || 'netforge') + '.',
        'Create it in Supabase → Storage if image uploads fail.'),
    ];

    const target = $('status-rows');
    if (target) target.innerHTML = '<div class="status-card"><h2>Checks</h2>' + rows.join('') + '</div>';
  }

  async function load() {
    const target = $('status-rows');
    if (target) target.innerHTML = '<div class="status-card"><p class="status-body">Checking…</p></div>';
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const text = await res.text();
      let report;
      try { report = JSON.parse(text); } catch (_) { report = { status: 'error', database: { message: 'Unexpected response: ' + text.slice(0, 200) } }; }
      render(report);
    } catch (err) {
      const summary = $('status-summary');
      if (summary) summary.innerHTML = '<span class="status-dot-live bad"></span> The status endpoint could not be reached.';
      if (target) target.innerHTML = '<div class="status-card"><p class="status-body">' + esc(err.message) + '</p></div>';
    }
  }

  const button = $('status-refresh');
  if (button) button.addEventListener('click', load);
  load();
})();
