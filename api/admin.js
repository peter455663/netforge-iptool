'use strict';

/* NETFORGE — private administration API.
   Real server-side authentication: scrypt password + TOTP, opaque session
   tokens hashed in Postgres, sliding expiry, CSRF double submit, per-IP login
   rate limiting and an audit trail. Nothing here is reachable from the public
   navigation, and the URL is not treated as a secret. */

const { json, fail, guard, query: qs } = require('../lib/http');
const db = require('../lib/db');
const auth = require('../lib/auth');
const core = require('../lib/hub-core');

const MAX_BODY = 512 * 1024;

function readJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        reject(Object.assign(new Error('Request too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch (_) { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
    });
    req.on('error', (err) => { if (!done) { done = true; reject(err); } });
  });
}

function adminConfig() {
  return {
    username: process.env.ADMIN_USERNAME || 'admin',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    totpSecret: process.env.ADMIN_TOTP_SECRET || '',
  };
}

async function audit(action, targetType, targetId, detail) {
  try {
    await db.insert('admin_audit_logs', {
      action,
      target_type: targetType || null,
      target_id: targetId ? String(targetId) : null,
      detail: detail || {},
    }, { returning: false });
  } catch (_) {
    // Auditing must never break a moderation action.
  }
}

function range(params) {
  const preset = String(params.get('range') || '7d');
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const days = { today: 0, '7d': 6, '30d': 29, '90d': 89 };
  if (preset === 'custom') {
    const from = String(params.get('from') || '');
    const to = String(params.get('to') || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return { error: 'Custom range needs from=YYYY-MM-DD and to=YYYY-MM-DD.' };
    }
    return { from, to, preset };
  }
  const back = days[preset] !== undefined ? days[preset] : 6;
  const from = new Date(today.getTime() - back * 86400000);
  return { from: iso(from), to: iso(today), preset };
}

/* -------------------------------------------------------------------- GET */

async function handleGet(req, res, session) {
  const params = qs(req);
  const action = String(params.get('action') || 'dashboard');

  if (action === 'session') {
    return json(res, 200, {
      ok: true,
      csrf: session.csrf,
      expiresAt: session.session.expires_at,
      user: { username: adminConfig().username, role: 'administrator' },
    }, { cache: 0 });
  }

  if (action === 'dashboard') {
    const [published, pending, comments, reports, siteReports, projectReports, commentReports, downloads, pageViews] = await Promise.all([
      db.select('community_projects', { select: 'id', where: { status: 'published' }, limit: 1 }),
      db.select('community_projects', { select: 'id', where: { status: 'pending' }, limit: 1 }),
      db.select('project_comments', { select: 'id', where: { status: 'published' }, limit: 1 }),
      db.select('project_reports', { select: 'id', where: { status: 'open' }, limit: 1 }),
      db.select('site_reports', { select: 'id', where: { status: 'open' }, limit: 1 }),
      db.select('project_reports', { select: 'id,project_id,reason,details,created_at', where: { status: 'open' }, order: 'created_at.desc', limit: 5 }),
      db.select('comment_reports', { select: 'id,comment_id,reason,details,created_at', where: { status: 'open' }, order: 'created_at.desc', limit: 5 }),
      db.select('community_projects', { select: 'downloads,views', where: { status: 'published' } }),
      db.select('analytics_events', { select: 'id', where: { event: 'page_view' }, limit: 1 }),
    ]);
    const recent = await db.select('community_projects', {
      select: '*,community_categories(slug,name)',
      order: 'created_at.desc',
      limit: 6,
    });
    const activity = await db.select('project_comments', { order: 'created_at.desc', limit: 6 });
    const security = await db.select('admin_login_attempts', { order: 'created_at.desc', limit: 6 });
    const sevenDaysAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const series = await db.rpc('analytics_daily', { p_from: sevenDaysAgo, p_to: today }).catch(() => []);
    const totals = { downloads: 0, views: 0 };
    for (const row of downloads.rows) {
      totals.downloads += Number(row.downloads || 0);
      totals.views += Number(row.views || 0);
    }
    return json(res, 200, {
      ok: true,
      stats: {
        published: published.count || 0,
        pending: pending.count || 0,
        comments: comments.count || 0,
        openReports: (reports.count || 0) + (siteReports.count || 0),
        downloads: totals.downloads,
        views: totals.views,
        pageViews: pageViews.count || 0,
      },
      openReports: {
        projects: projectReports.rows,
        comments: commentReports.rows,
      },
      recentProjects: recent.rows.map(core.projectCard),
      activity: activity.rows.map((c) => ({ id: c.id, nickname: c.nickname, body: c.body, projectId: c.project_id, createdAt: c.created_at })),
      security: security.rows.map((s) => ({ ok: s.ok, reason: s.reason, createdAt: s.created_at })),
      traffic: Array.isArray(series) ? series : [],
    }, { cache: 0 });
  }

  if (action === 'projects') {
    const status = String(params.get('status') || '');
    const where = status && ['pending', 'published', 'rejected', 'removed'].includes(status) ? { status } : {};
    const q = String(params.get('q') || '').replace(/[,()*"'\\%]/g, ' ').trim().slice(0, 60);
    const limit = Math.max(1, Math.min(100, Number(params.get('limit') || 25) || 25));
    const offset = Math.max(0, Number(params.get('offset') || 0) || 0);
    const query = { select: '*,community_categories(slug,name)', where, order: 'created_at.desc', limit, offset };
    if (q) query.or = '(title.ilike.*' + q + '*,author_nickname.ilike.*' + q + '*,slug.ilike.*' + q + '*)';
    const { rows, count } = await db.select('community_projects', query);
    return json(res, 200, {
      ok: true,
      projects: rows.map((row) => Object.assign(core.projectCard(row), {
        moderationNote: row.moderation_note || '',
        description: row.description,
        repo: row.repo_url,
      })),
      total: count || rows.length,
    }, { cache: 0 });
  }

  if (action === 'project') {
    const id = String(params.get('id') || '');
    const { rows } = await db.select('community_projects', { select: '*,community_categories(slug,name)', where: { id }, limit: 1 });
    const row = rows[0];
    if (!row) return fail(res, 404, 'Project not found.');
    const [files, comments, reports, versions] = await Promise.all([
      db.select('project_files', { where: { project_id: id }, order: 'created_at.asc' }),
      db.select('project_comments', { where: { project_id: id }, order: 'created_at.desc', limit: 50 }),
      db.select('project_reports', { where: { project_id: id }, order: 'created_at.desc', limit: 20 }),
      db.select('project_versions', { where: { project_id: id }, order: 'created_at.desc', limit: 20 }),
    ]);
    return json(res, 200, {
      ok: true,
      project: Object.assign(core.projectDetail(row, {
        files: files.rows.map(core.fileEntry),
        versions: versions.rows.map((v) => ({ version: v.version, changelog: v.changelog, createdAt: v.created_at })),
      }), { moderationNote: row.moderation_note || '' }),
      comments: comments.rows,
      reports: reports.rows,
    }, { cache: 0 });
  }

  if (action === 'comments') {
    const q = String(params.get('q') || '').replace(/[,()*"'\\%]/g, ' ').trim().slice(0, 60);
    const where = {};
    const status = String(params.get('status') || '');
    if (['published', 'hidden', 'removed'].includes(status)) where.status = status;
    const query = { where, order: 'created_at.desc', limit: 40 };
    if (q) query.or = '(body.ilike.*' + q + '*,nickname.ilike.*' + q + '*)';
    const { rows, count } = await db.select('project_comments', query);
    const projectIds = [...new Set(rows.map((r) => r.project_id))];
    const projects = projectIds.length
      ? (await db.select('community_projects', { select: 'id,slug,title', where: { id: { op: 'in', value: projectIds } } })).rows
      : [];
    const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
    return json(res, 200, {
      ok: true,
      total: count || rows.length,
      comments: rows.map((c) => Object.assign({}, c, { project: byId[c.project_id] || null })),
    }, { cache: 0 });
  }

  if (action === 'reports') {
    const status = String(params.get('status') || 'open');
    const where = ['open', 'resolved', 'dismissed'].includes(status) ? { status } : {};
    const [projects, comments, site] = await Promise.all([
      db.select('project_reports', { where, order: 'created_at.desc', limit: 50 }),
      db.select('comment_reports', { where, order: 'created_at.desc', limit: 50 }),
      db.select('site_reports', { where, order: 'created_at.desc', limit: 50 }),
    ]);
    const projectIds = [...new Set(projects.rows.map((r) => r.project_id))];
    const commentIds = [...new Set(comments.rows.map((r) => r.comment_id))];
    const [pRows, cRows] = await Promise.all([
      projectIds.length ? db.select('community_projects', { select: 'id,slug,title,status', where: { id: { op: 'in', value: projectIds } } }) : { rows: [] },
      commentIds.length ? db.select('project_comments', { select: 'id,project_id,nickname,body,status', where: { id: { op: 'in', value: commentIds } } }) : { rows: [] },
    ]);
    const pById = Object.fromEntries(pRows.rows.map((p) => [p.id, p]));
    const cById = Object.fromEntries(cRows.rows.map((c) => [c.id, c]));
    return json(res, 200, {
      ok: true,
      projectReports: projects.rows.map((r) => Object.assign({}, r, { project: pById[r.project_id] || null })),
      commentReports: comments.rows.map((r) => Object.assign({}, r, { comment: cById[r.comment_id] || null })),
      siteReports: site.rows,
    }, { cache: 0 });
  }

  if (action === 'security') {
    const [attempts, logs, sessions] = await Promise.all([
      db.select('admin_login_attempts', { order: 'created_at.desc', limit: 40 }),
      db.select('admin_audit_logs', { order: 'created_at.desc', limit: 40 }),
      db.select('admin_sessions', { select: 'id,created_at,last_seen_at,expires_at', order: 'created_at.desc', limit: 10 }),
    ]);
    return json(res, 200, {
      ok: true,
      attempts: attempts.rows,
      audit: logs.rows,
      sessions: sessions.rows,
    }, { cache: 0 });
  }

  if (action === 'settings') {
    const { rows } = await db.select('platform_settings', { order: 'key.asc' });
    return json(res, 200, { ok: true, settings: rows }, { cache: 0 });
  }

  if (action === 'analytics') {
    const r = range(params);
    if (r.error) return fail(res, 400, r.error);
    const [totals, daily, pages, tools, projects, devices, countries] = await Promise.all([
      db.rpc('analytics_totals', { p_from: r.from, p_to: r.to }),
      db.rpc('analytics_daily', { p_from: r.from, p_to: r.to }),
      db.rpc('analytics_top', { p_metric: 'path', p_from: r.from, p_to: r.to, p_limit: 10 }),
      db.rpc('analytics_top', { p_metric: 'tool', p_from: r.from, p_to: r.to, p_limit: 10 }),
      db.rpc('analytics_top', { p_metric: 'project', p_from: r.from, p_to: r.to, p_limit: 10 }),
      db.rpc('analytics_top', { p_metric: 'device', p_from: r.from, p_to: r.to, p_limit: 6 }),
      db.rpc('analytics_top', { p_metric: 'country', p_from: r.from, p_to: r.to, p_limit: 12 }),
    ]);
    const slugs = (projects || []).map((p) => p.dimension);
    const titles = slugs.length
      ? (await db.select('community_projects', { select: 'id,slug,title', where: { id: { op: 'in', value: slugs } } })).rows
      : [];
    const byId = Object.fromEntries(titles.map((p) => [p.id, p]));
    return json(res, 200, {
      ok: true,
      range: { from: r.from, to: r.to, preset: r.preset },
      totals: totals || {},
      daily: daily || [],
      top: {
        pages: pages || [],
        tools: tools || [],
        projects: (projects || []).map((p) => ({ dimension: p.dimension, total: p.total, title: (byId[p.dimension] || {}).title || null, slug: (byId[p.dimension] || {}).slug || null })),
        devices: devices || [],
        countries: countries || [],
      },
      note: 'NETFORGE stores no visitor IP address, cookie id or fingerprint, so unique visitors cannot be counted. The numbers above are page views and events.',
    }, { cache: 0 });
  }

  return fail(res, 400, 'Unknown action.');
}

/* ------------------------------------------------------------------- POST */

async function handlePost(req, res, body) {
  const action = String(body.action || '');

  if (action === 'login') {
    const cfg = adminConfig();
    // IP allowlist (env ADMIN_ALLOWED_IPS or platform setting admin_allowed_ips).
    const allowedIps = await auth.adminAllowedIps(db);
    if (allowedIps.configured) {
      if (!allowedIps.ips.length) {
        return fail(res, 403, 'Admin IP allowlist is configured but empty. Fix ADMIN_ALLOWED_IPS.');
      }
      const ip = auth.clientIp(req);
      if (!auth.ipAllowed(ip, allowedIps.ips)) {
        await audit('admin.login.blocked-ip', 'admin', cfg.username, { ip });
        return fail(res, 403, 'Access from this IP address is not allowed.');
      }
    }
    if (!cfg.passwordHash || !cfg.totpSecret) {
      return fail(res, 503, 'Administrator login is not configured. Set ADMIN_PASSWORD_HASH and ADMIN_TOTP_SECRET in the deployment environment.');
    }
    // Per-account lockout check (server-side, persistent).
    const MAX_ACCOUNT_FAILURES = 5;
    const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;
    let userRow = null;
    try {
      const { rows } = await db.select('admin_users', { where: { username: cfg.username }, limit: 1 });
      userRow = rows && rows[0] ? rows[0] : null;
    } catch (_) { userRow = null; }
    if (userRow && userRow.locked_until && new Date(userRow.locked_until).getTime() > Date.now()) {
      // Do not reveal lockout specifics; generic message.
      return fail(res, 429, 'Invalid credentials or code.');
    }
    const ip = auth.clientIp(req);
    const allowed = await auth.consumeLimit(db, 'admin-login', auth.pseudonym('login-ip', ip, true), auth.LOGIN_WINDOW_SECONDS, auth.MAX_FAILED_LOGINS);
    if (!allowed) {
      await db.insert('admin_login_attempts', { ip_hash: null, ok: false, reason: 'rate-limited' }, { returning: false }).catch(() => {});
      return fail(res, 429, 'Too many login attempts. Wait 15 minutes and try again.');
    }
    const username = String(body.username || cfg.username);
    const passwordOk = auth.verifyPassword(String(body.password || ''), cfg.passwordHash);
    const totpOk = auth.verifyTotp(cfg.totpSecret, String(body.code || ''));
    const usernameOk = username === cfg.username;
    if (!passwordOk || !totpOk || !usernameOk) {
      await Promise.all([
        db.insert('admin_login_attempts', {
          ip_hash: null,
          ok: false,
          reason: !passwordOk ? 'bad-password' : !totpOk ? 'bad-totp' : 'bad-username',
        }, { returning: false }).catch(() => {}),
        audit('admin.login.failed', 'admin', cfg.username, { reason: !passwordOk ? 'bad-password' : !totpOk ? 'bad-totp' : 'bad-username' }),
      ]);
      // Per-account failure tracking + lockout.
      try {
        if (!userRow) {
          const inserted = await db.insert('admin_users', { username: cfg.username, failed_attempts: 1 }, { returning: true }).catch(() => null);
          userRow = inserted && inserted[0] ? inserted[0] : null;
        } else {
          const nextCount = Number(userRow.failed_attempts || 0) + 1;
          const patch = { failed_attempts: nextCount };
          if (nextCount >= MAX_ACCOUNT_FAILURES) {
            patch.locked_until = new Date(Date.now() + ACCOUNT_LOCKOUT_MS).toISOString();
          }
          await db.update('admin_users', { id: userRow.id }, patch).catch(() => {});
        }
      } catch (_) {}
      return fail(res, 401, 'Invalid credentials or code.');
    }

    const created = await auth.createSession(db, req);
    await db.insert('admin_login_attempts', { ip_hash: null, ok: true, reason: 'success' }, { returning: false }).catch(() => {});
    const secure = auth.isSecureRequest(req);
    auth.appendCookie(res, auth.serializeCookie(auth.SESSION_COOKIE, created.token, { maxAge: created.ttl, secure, httpOnly: true, sameSite: 'Strict' }));
    auth.appendCookie(res, auth.serializeCookie(auth.CSRF_COOKIE, created.csrf, { maxAge: created.ttl, secure, httpOnly: false, sameSite: 'Strict' }));
    const { rows } = await db.select('admin_users', { where: { username: cfg.username }, limit: 1 });
    if (!rows[0]) {
      await db.insert('admin_users', { username: cfg.username, failed_attempts: 0, last_login_at: new Date().toISOString() }, { returning: false }).catch(() => {});
    } else {
      await db.update('admin_users', { id: rows[0].id }, { failed_attempts: 0, locked_until: null, last_login_at: new Date().toISOString() }).catch(() => {});
    }
    await audit('admin.login', 'admin', cfg.username, {});
    return json(res, 200, { ok: true, csrf: created.csrf, expiresAt: created.session ? created.session.expires_at : null });
  }

  const session = await auth.requireAdmin(db, req, { mutating: true });
  if (!session.ok) return fail(res, session.status || 401, session.error);

  if (action === 'logout') {
    await auth.destroySession(db, req);
    const secure = auth.isSecureRequest(req);
    auth.appendCookie(res, auth.serializeCookie(auth.SESSION_COOKIE, '', { maxAge: 0, secure }));
    auth.appendCookie(res, auth.serializeCookie(auth.CSRF_COOKIE, '', { maxAge: 0, secure, httpOnly: false }));
    await audit('admin.logout', 'admin', adminConfig().username, {});
    return json(res, 200, { ok: true });
  }

  if (action === 'project.moderate') {
    const id = String(body.id || '');
    const patch = {};
    const allowedStatus = ['pending', 'published', 'rejected', 'removed'];
    if (body.status && !allowedStatus.includes(body.status)) return fail(res, 400, 'Unknown moderation status.');
    if (body.status) {
      patch.status = body.status;
      patch.published_at = body.status === 'published' ? new Date().toISOString() : null;
      patch.removed_at = body.status === 'removed' ? new Date().toISOString() : null;
    }
    if (body.featured !== undefined) patch.featured = Boolean(body.featured);
    if (body.runtime !== undefined) patch.runtime_enabled = Boolean(body.runtime);
    if (body.moderationNote !== undefined) patch.moderation_note = core.cleanText(body.moderationNote, 2000);
    if (body.title !== undefined) patch.title = core.cleanText(body.title, 120);
    if (body.summary !== undefined) patch.summary = core.cleanText(body.summary, 320);
    if (body.description !== undefined) patch.description = core.cleanText(body.description, 40000);
    if (body.category !== undefined) {
      const { rows } = await db.select('community_categories', { where: { slug: String(body.category) }, limit: 1 });
      if (!rows[0]) return fail(res, 400, 'Unknown category.');
      patch.category_id = rows[0].id;
    }
    if (!Object.keys(patch).length) return fail(res, 400, 'Nothing to change.');
    const rows = await db.update('community_projects', { id }, patch);
    if (!rows[0]) return fail(res, 404, 'Project not found.');
    await audit('project.moderate', 'project', id, { fields: Object.keys(patch), status: patch.status, runtime: patch.runtime_enabled });
    return json(res, 200, { ok: true, project: core.projectCard(rows[0]) });
  }

  if (action === 'project.remove') {
    const id = String(body.id || '');
    const { rows } = await db.select('project_files', { select: 'storage_path', where: { project_id: id } });
    if (rows.length) await db.removeObjects(rows.map((r) => r.storage_path)).catch(() => {});
    await db.remove('project_files', { project_id: id }).catch(() => {});
    const updated = await db.update('community_projects', { id }, { status: 'removed', removed_at: new Date().toISOString(), thumbnail_path: null });
    if (!updated[0]) return fail(res, 404, 'Project not found.');
    await audit('project.remove', 'project', id, {});
    return json(res, 200, { ok: true });
  }

  if (action === 'comment.moderate') {
    const id = String(body.id || '');
    const status = String(body.status || '');
    if (!['published', 'hidden', 'removed'].includes(status)) return fail(res, 400, 'Unknown comment status.');
    const rows = await db.update('project_comments', { id }, { status });
    if (!rows[0]) return fail(res, 404, 'Comment not found.');
    if (status !== 'published' && rows[0].status === 'published') {
      await db.rpc('increment_project_counter', { p_project: rows[0].project_id, p_column: 'comments', p_by: -1 }).catch(() => {});
    }
    await audit('comment.moderate', 'comment', id, { status });
    return json(res, 200, { ok: true });
  }

  if (action === 'report.resolve') {
    const kind = String(body.kind || 'project');
    const id = String(body.id || '');
    const status = ['resolved', 'dismissed'].includes(String(body.status)) ? String(body.status) : 'resolved';
    const table = kind === 'comment' ? 'comment_reports' : kind === 'site' ? 'site_reports' : 'project_reports';
    const rows = await db.update(table, { id }, { status, resolved_at: new Date().toISOString() });
    if (!rows[0]) return fail(res, 404, 'Report not found.');
    await audit('report.' + status, kind === 'comment' ? 'comment_report' : kind === 'site' ? 'site_report' : 'project_report', id, {});
    return json(res, 200, { ok: true });
  }

  if (action === 'settings.update') {
    const patch = body.settings && typeof body.settings === 'object' ? body.settings : null;
    if (!patch) return fail(res, 400, 'settings object expected.');
    const allowed = new Set(['moderation_mode', 'max_upload_bytes', 'max_project_files', 'comment_moderation',
      'upload_rate_limit', 'vote_rate_limit', 'comment_rate_limit', 'analytics_retention_days', 'community_rules', 'admin_allowed_ips']);
    const changed = [];
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.has(key)) continue;
      if (key === 'moderation_mode' && !['open', 'review'].includes(value)) return fail(res, 400, 'moderation_mode must be open or review.');
      if (key === 'comment_moderation' && !['open', 'review'].includes(value)) return fail(res, 400, 'comment_moderation must be open or review.');
      await db.insert('platform_settings', { key, value }, { returning: false }).catch(async () => {
        await db.update('platform_settings', { key }, { value, updated_at: new Date().toISOString() });
      });
      changed.push(key);
    }
    await audit('settings.update', 'platform', null, { changed });
    return json(res, 200, { ok: true, changed });
  }

  if (action === 'maintenance') {
    const what = String(body.what || '');
    if (what === 'purge') {
      const result = await db.rpc('purge_expired_data', { p_analytics_days: 400 });
      await audit('maintenance.purge', 'platform', null, result || {});
      return json(res, 200, { ok: true, result });
    }
    if (what === 'rollup') {
      const result = await db.rpc('rollup_analytics', { p_days: 7 });
      return json(res, 200, { ok: true, result });
    }
    return fail(res, 400, 'Unknown maintenance action.');
  }

  return fail(res, 400, 'Unknown action.');
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  try {
    if (req.method === 'GET') {
      const session = await auth.requireAdmin(db, req, { mutating: false });
      if (!session.ok) return fail(res, session.status || 401, session.error);
      return await handleGet(req, res, session);
    }
    const body = await readJson(req, MAX_BODY);
    return await handlePost(req, res, body);
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:admin]', err && err.message);
    return fail(res, status, status >= 500 ? 'The admin service hit an unexpected error.' : err.message);
  }
};
