'use strict';

/* NETFORGE — admin console API.
   One account, created on the first visit, stored as a scrypt hash. Every call
   below (except session / setup / login) needs an admin session plus a CSRF
   token, and all mutations are checked against the request origin. The API never
   returns an environment value, a key or a password. */

const { json, fail, guard, query: qs, readJsonBody } = require('../lib/http');
const db = require('../lib/db');
const auth = require('../lib/admin-auth');
const { removeObjects } = db;

const MAX_BODY = 1024 * 1024;
const PAGE = 20;

const POST_STATUSES = new Set(['pending', 'published', 'rejected', 'removed']);

function uuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '')) ? String(value) : '';
}

/* ----------------------------------------------------------------- session */

async function sessionInfo(req, res) {
  const cred = await auth.credentials();
  let session = null;
  if (cred) {
    try { session = await auth.currentSession(req); } catch (_) { session = null; }
  }
  return json(res, 200, {
    ok: true,
    needsSetup: !cred,
    signedIn: Boolean(session),
    username: cred ? cred.username : null,
    csrf: session ? session.csrfToken : null,
    maxFailures: auth.MAX_LOGIN_FAILURES,
    lockoutMinutes: auth.LOGIN_WINDOW_MINUTES,
  });
}

async function login(req, res, body) {
  const cred = await auth.credentials();
  if (!cred) return fail(res, 409, 'No administrator account exists yet. Create it first.');

  const failures = await auth.recentFailures(req);
  if (failures >= auth.MAX_LOGIN_FAILURES) {
    return fail(res, 429, 'Too many failed sign-ins. Try again in ' + auth.LOGIN_WINDOW_MINUTES + ' minutes.');
  }

  const ok = await auth.verifyLogin(body.username, body.password);
  await auth.recordAttempt(req, ok, ok ? 'ok' : 'bad-credentials');
  if (!ok) return fail(res, 401, 'Wrong username or password.');

  await auth.startSession(req, res);
  await auth.audit('admin.login', 'admin', cred.username);
  return sessionInfo(req, res);
}

async function setup(req, res, body) {
  const existing = await auth.credentials();
  if (existing) return fail(res, 409, 'An administrator account already exists. Sign in instead.');
  if (String(body.password || '') !== String(body.confirm || '')) {
    return fail(res, 400, 'The two passwords do not match.');
  }
  const created = await auth.createCredentials(body.username, body.password);
  if (!created) return fail(res, 409, 'An administrator account already exists. Sign in instead.');
  await auth.startSession(req, res);
  await auth.audit('admin.setup', 'admin', created.username);
  return sessionInfo(req, res);
}

/* ------------------------------------------------------------------- stats */

async function countOf(table, where) {
  const { count } = await db.select(table, { select: 'id', where, limit: 1 });
  return count || 0;
}

async function listReports(status) {
  const { rows } = await db.select('platform_settings', {
    select: 'key,value,updated_at',
    where: { key: { op: 'like', value: 'report:%' } },
    order: 'updated_at.desc',
    limit: 300,
  });
  const reports = rows
    .map((row) => (row && row.value && typeof row.value === 'object' ? Object.assign({ key: row.key }, row.value) : null))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (!status || status === 'all') return reports;
  return reports.filter((report) => report.status === status);
}

async function stats(req, res, params) {
  const days = Math.max(1, Math.min(365, Number(params.get('days') || 7) || 7));
  const now = new Date();
  const from = new Date(now.getTime() - (days - 1) * 86400000);
  const pFrom = from.toISOString().slice(0, 10);
  const pTo = now.toISOString().slice(0, 10);

  let metrics = null;
  let metricsError = null;
  try {
    metrics = await db.rpc('site_metrics', { p_from: pFrom, p_to: pTo });
  } catch (err) {
    metricsError = String((err && err.message) || 'The statistics function is unavailable.');
  }

  const [published, pending, removed, commentsPublished, commentsHidden, reports] = await Promise.all([
    countOf('community_projects', { status: 'published' }),
    countOf('community_projects', { status: 'pending' }),
    countOf('community_projects', { status: 'removed' }),
    countOf('project_comments', { status: 'published' }),
    countOf('project_comments', { status: 'hidden' }),
    listReports('all'),
  ]);

  const openReports = reports.filter((report) => report.status === 'open').length;
  const daily = metrics && Array.isArray(metrics.daily) ? metrics.daily : [];
  const today = daily.length ? daily[daily.length - 1] : { views: 0, visitors: 0 };

  let audit = [];
  try {
    const rows = await db.select('admin_audit_logs', {
      select: 'action,target_type,target_id,detail,created_at',
      order: 'created_at.desc',
      limit: 25,
    });
    audit = rows.rows || [];
  } catch (_) { audit = []; }

  return json(res, 200, {
    ok: true,
    days,
    range: { from: pFrom, to: pTo },
    metrics,
    metricsError,
    today: { views: Number(today.views || 0), visitors: Number(today.visitors || 0) },
    content: {
      postsPublished: published,
      postsPending: pending,
      postsRemoved: removed,
      commentsPublished,
      commentsHidden,
      reportsOpen: openReports,
      reportsTotal: reports.length,
    },
    audit,
  }, { cache: 0 });
}

/* ------------------------------------------------------------------- posts */

async function posts(req, res, params) {
  const status = String(params.get('status') || 'pending');
  const page = Math.max(1, Number(params.get('page') || 1) || 1);
  const q = String(params.get('q') || '').replace(/[,()*"'\\%]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  const where = {};
  if (POST_STATUSES.has(status)) where.status = status;
  const query = {
    select: 'id,slug,title,description,author_nickname,status,upvotes,comments,thumbnail_path,created_at,published_at,moderation_note',
    where,
    order: 'created_at.desc',
    limit: PAGE,
    offset: (page - 1) * PAGE,
  };
  if (q) query.or = '(title.ilike.*' + q + '*,author_nickname.ilike.*' + q + '*)';

  const { rows, count } = await db.select('community_projects', query);

  return json(res, 200, {
    ok: true,
    status,
    page,
    total: count || rows.length,
    posts: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      author: row.author_nickname,
      excerpt: String(row.description || '').slice(0, 300),
      status: row.status,
      upvotes: Number(row.upvotes || 0),
      comments: Number(row.comments || 0),
      createdAt: row.created_at,
      publishedAt: row.published_at,
      note: row.moderation_note || '',
      hasImage: Boolean(row.thumbnail_path),
      image: row.thumbnail_path ? '/api/admin?action=image&kind=post&id=' + encodeURIComponent(row.id) : null,
      url: '/#post/' + encodeURIComponent(row.slug),
    })),
  }, { cache: 0 });
}

async function postAction(res, body, session) {
  const id = uuid(body.id);
  if (!id) return fail(res, 400, 'Invalid post id.');
  const op = String(body.op || '');

  const { rows } = await db.select('community_projects', {
    select: 'id,slug,title,status,thumbnail_path,published_at',
    where: { id },
    limit: 1,
  });
  const post = rows[0];
  if (!post) return fail(res, 404, 'Post not found.');

  if (op === 'publish') {
    await db.update('community_projects', { id }, {
      status: 'published',
      published_at: post.published_at || new Date().toISOString(),
      moderation_note: 'Approved in the admin console.',
    });
  } else if (op === 'hide') {
    await db.update('community_projects', { id }, {
      status: 'pending',
      moderation_note: 'Hidden by the administrator for review.',
    });
  } else if (op === 'delete') {
    const { rows: files } = await db.select('project_files', {
      select: 'storage_path',
      where: { project_id: id },
    });
    const paths = files.map((file) => file.storage_path).filter(Boolean);
    if (post.thumbnail_path && !paths.includes(post.thumbnail_path)) paths.push(post.thumbnail_path);
    await db.remove('community_projects', { id });
    if (paths.length) {
      await removeObjects(paths).catch(() => {});
    }
  } else {
    return fail(res, 400, 'Unknown post action.');
  }

  await auth.audit('post.' + op, 'post', id, { title: post.title, slug: post.slug });
  return json(res, 200, { ok: true, op, id }, { cache: 0 });
}

/* ---------------------------------------------------------------- comments */

async function comments(req, res, params) {
  const status = String(params.get('status') || 'hidden');
  const where = {};
  if (status === 'published' || status === 'hidden') where.status = status;
  const { rows } = await db.select('project_comments', {
    select: 'id,project_id,nickname,body,status,created_at',
    where,
    order: 'created_at.desc',
    limit: 50,
  });

  const ids = Array.from(new Set(rows.map((row) => row.project_id).filter(Boolean)));
  let titles = {};
  if (ids.length) {
    try {
      const projects = await db.select('community_projects', {
        select: 'id,slug,title',
        where: { id: { op: 'in', value: ids } },
        limit: 100,
      });
      titles = (projects.rows || []).reduce((acc, row) => {
        acc[row.id] = { title: row.title, slug: row.slug };
        return acc;
      }, {});
    } catch (_) { titles = {}; }
  }

  return json(res, 200, {
    ok: true,
    status,
    comments: rows.map((row) => ({
      id: row.id,
      nickname: row.nickname,
      body: row.body,
      status: row.status,
      createdAt: row.created_at,
      post: titles[row.project_id] || null,
    })),
  }, { cache: 0 });
}

async function commentAction(res, body) {
  const id = uuid(body.id);
  if (!id) return fail(res, 400, 'Invalid comment id.');
  const op = String(body.op || '');
  const { rows } = await db.select('project_comments', {
    select: 'id,project_id,status,body',
    where: { id },
    limit: 1,
  });
  const comment = rows[0];
  if (!comment) return fail(res, 404, 'Comment not found.');

  if (op === 'publish') {
    await db.update('project_comments', { id }, { status: 'published' });
    if (comment.status !== 'published') {
      await db.rpc('increment_project_counter', { p_project: comment.project_id, p_column: 'comments', p_by: 1 }).catch(() => {});
    }
  } else if (op === 'hide') {
    await db.update('project_comments', { id }, { status: 'hidden' });
    if (comment.status === 'published') {
      await db.rpc('increment_project_counter', { p_project: comment.project_id, p_column: 'comments', p_by: -1 }).catch(() => {});
    }
  } else if (op === 'delete') {
    await db.remove('project_comments', { id });
    if (comment.status === 'published') {
      await db.rpc('increment_project_counter', { p_project: comment.project_id, p_column: 'comments', p_by: -1 }).catch(() => {});
    }
  } else {
    return fail(res, 400, 'Unknown comment action.');
  }

  await auth.audit('comment.' + op, 'comment', id);
  return json(res, 200, { ok: true, op, id }, { cache: 0 });
}

/* ----------------------------------------------------------------- reports */

async function reports(req, res, params) {
  const status = String(params.get('status') || 'open');
  const list = await listReports(status);
  return json(res, 200, {
    ok: true,
    status,
    total: list.length,
    reports: list.map((report) => ({
      id: report.id,
      kind: report.kind,
      details: report.details,
      contact: report.contact || '',
      page: report.page || '',
      nickname: report.nickname || 'anonymous',
      status: report.status,
      createdAt: report.createdAt,
      resolvedAt: report.resolvedAt || null,
      hasImage: Boolean(report.imagePath),
      image: report.imagePath ? '/api/admin?action=image&kind=report&id=' + encodeURIComponent(report.id) : null,
    })),
  }, { cache: 0 });
}

async function reportAction(res, body) {
  const id = uuid(body.id);
  if (!id) return fail(res, 400, 'Invalid report id.');
  const op = String(body.op || '');
  const key = 'report:' + id;

  const { rows } = await db.select('platform_settings', {
    select: 'key,value',
    where: { key },
    limit: 1,
  });
  const row = rows[0];
  if (!row || !row.value) return fail(res, 404, 'Report not found.');
  const value = row.value;

  if (op === 'resolve' || op === 'dismiss' || op === 'reopen') {
    value.status = op === 'resolve' ? 'resolved' : op === 'dismiss' ? 'dismissed' : 'open';
    value.resolvedAt = op === 'reopen' ? null : new Date().toISOString();
    if (typeof body.note === 'string') value.adminNote = String(body.note).slice(0, 1000);
    await db.update('platform_settings', { key }, { value });
  } else if (op === 'delete') {
    await db.remove('platform_settings', { key });
    if (value.imagePath) await removeObjects([value.imagePath]).catch(() => {});
  } else {
    return fail(res, 400, 'Unknown report action.');
  }

  await auth.audit('report.' + op, 'report', id, { kind: value.kind });
  return json(res, 200, { ok: true, op, id }, { cache: 0 });
}

/* ----------------------------------------------------------------- images */

async function sendImage(res, params) {
  const kind = String(params.get('kind') || '');
  const id = uuid(params.get('id'));
  if (!id || (kind !== 'report' && kind !== 'post')) return fail(res, 400, 'Invalid image request.');

  let path = '';
  let mime = '';
  if (kind === 'report') {
    const { rows } = await db.select('platform_settings', {
      select: 'value',
      where: { key: 'report:' + id },
      limit: 1,
    });
    const value = rows[0] && rows[0].value ? rows[0].value : null;
    if (!value || !value.imagePath) return fail(res, 404, 'No image for this report.');
    path = value.imagePath;
    mime = value.imageMime || '';
  } else {
    const { rows } = await db.select('community_projects', {
      select: 'id,thumbnail_path',
      where: { id },
      limit: 1,
    });
    const post = rows[0];
    if (!post) return fail(res, 404, 'Post not found.');
    path = post.thumbnail_path || '';
    if (!path) {
      const files = await db.select('project_files', {
        select: 'storage_path,mime',
        where: { project_id: id, kind: 'screenshot' },
        limit: 1,
      });
      if (files.rows[0]) {
        path = files.rows[0].storage_path;
        mime = files.rows[0].mime || '';
      }
    }
    if (!path) return fail(res, 404, 'No image for this post.');
  }

  const buffer = await db.download(path);
  res.statusCode = 200;
  res.setHeader('Content-Type', /^image\//.test(mime) ? mime : 'application/octet-stream');
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
}

/* ---------------------------------------------------------------- password */

async function password(req, res, body) {
  const cred = await auth.credentials();
  if (!cred) return fail(res, 409, 'No administrator account exists.');
  const ok = await auth.verifyLogin(cred.username, body.current);
  if (!ok) {
    await auth.recordAttempt(req, false, 'password-change');
    return fail(res, 401, 'The current password is wrong.');
  }
  await auth.changePassword(body.next);
  await auth.audit('admin.password', 'admin', cred.username);
  return json(res, 200, { ok: true }, { cache: 0 });
}

/* ------------------------------------------------------------------ export */

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  if (!db.configured()) {
    return fail(res, 503, 'The database is not configured on this deployment.');
  }

  try {
    const params = qs(req);
    if (req.method === 'GET') {
      const action = String(params.get('action') || 'session');
      if (action === 'session') return await sessionInfo(req, res);

      const session = await auth.currentSession(req);
      if (!session) return fail(res, 401, 'Sign in first.');
      if (action === 'image') return await sendImage(res, params);
      if (action === 'stats') return await stats(req, res, params);
      if (action === 'posts') return await posts(req, res, params);
      if (action === 'comments') return await comments(req, res, params);
      if (action === 'reports') return await reports(req, res, params);
      return fail(res, 400, 'Unknown action.');
    }

    const body = await readJsonBody(req, MAX_BODY);
    const action = String(body.action || '');
    if (action === 'login') return await login(req, res, body);
    if (action === 'setup') return await setup(req, res, body);

    const session = await auth.currentSession(req);
    if (!session) return fail(res, 401, 'Sign in first.');
    if (!auth.sameOrigin(req) || !auth.csrfValid(req, session)) {
      return fail(res, 403, 'Invalid or missing CSRF token. Reload the page and try again.');
    }

    if (action === 'logout') {
      await auth.endSession(req, res);
      await auth.audit('admin.logout', 'admin', null);
      return json(res, 200, { ok: true, signedIn: false }, { cache: 0 });
    }
    if (action === 'post') return await postAction(res, body, session);
    if (action === 'comment') return await commentAction(res, body);
    if (action === 'report') return await reportAction(res, body);
    if (action === 'password') return await password(req, res, body);
    return fail(res, 400, 'Unknown action.');
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:admin]', err && err.message);
    return fail(res, status, status >= 500 ? 'The admin console hit an unexpected error. Please retry.' : err.message);
  }
};
