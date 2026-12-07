'use strict';

/* NETFORGE — admin console API.
   One account, created on the first visit, stored as a scrypt hash plus a
   one-time recovery code hash. Every call below (except session / setup / login /
   recover) needs an admin session plus a CSRF token, and all mutations are
   checked against the request origin. The API never returns an environment
   value, a key or a password. */

const { json, fail, guard, query: qs, readJsonBody } = require('./http');
const db = require('./db');
const auth = require('./admin-auth');
const block = require('./ipblock');
const communityGuard = require('./community-guard');
const wordfilter = require('./wordfilter');
const seclog = require('./seclog');
const lockdown = require('./lockdown');
const risk = require('./risk');
const threatIntel = require('./threat-intel');
const dbsecurity = require('./dbsecurity');
const securityConfig = require('./security-config');
const { removeObjects } = db;

const MAX_BODY = 1024 * 1024;
const PAGE = 20;
const TRASH_DAYS = 30;

const POST_STATUSES = new Set(['pending', 'published', 'rejected', 'removed']);

function uuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '')) ? String(value) : '';
}

function cleanText(value) {
  return String(value || '').replace(/[\r\n\t]+/g, ' ').trim();
}

function safeFilter(value) {
  return cleanText(value).replace(/[,()*"'\\%]/g, ' ').replace(/\s+/g, ' ').slice(0, 60).trim();
}

function pct(current, previous) {
  const now = Number(current) || 0;
  const before = Number(previous) || 0;
  if (!before) return now ? 100 : 0;
  return Math.round(((now - before) / before) * 100);
}

/* ----------------------------------------------------------------- session */

async function sessionInfo(req, res) {
  const cred = await auth.credentials();
  let session = null;
  if (cred) {
    try { session = await auth.currentSession(req); } catch (_) { session = null; }
    if (session && !session.csrfToken) {
      // Without its CSRF cookie a session cannot pass the double-submit check,
      // so every save would fail until the browser cookie was cleared by hand.
      try {
        const started = await auth.startSession(req, res);
        session = { id: null, csrfToken: started.csrf };
      } catch (_) { /* fall back to the unauthenticated view */ }
    }
  }
  return json(res, 200, {
    ok: true,
    needsSetup: !cred,
    signedIn: Boolean(session),
    username: cred ? cred.username : null,
    csrf: session ? session.csrfToken : null,
    recoveryConfigured: Boolean(cred && cred.recoveryHash),
    maxFailures: auth.MAX_LOGIN_FAILURES,
    lockoutMinutes: auth.LOGIN_WINDOW_MINUTES,
  });
}

/** The sign-in payload. `session` carries the CSRF token of the session that is
    valid *after* this response; reading it back from the request cookies would
    return the previous (or no) session, which left the browser's token stale. */
function sessionPayload(cred, session, extra) {
  return Object.assign({
    ok: true,
    needsSetup: false,
    signedIn: Boolean(session),
    username: cred ? cred.username : null,
    csrf: session ? session.csrfToken : null,
    recoveryConfigured: Boolean(cred && cred.recoveryHash),
    maxFailures: auth.MAX_LOGIN_FAILURES,
    lockoutMinutes: auth.LOGIN_WINDOW_MINUTES,
  }, extra || {});
}

async function login(req, res, body) {
  const cred = await auth.credentials();
  if (!cred) return fail(res, 409, 'No administrator account exists yet. Create it first.');

  const failures = await auth.recentFailures(req);
  if (failures >= auth.MAX_LOGIN_FAILURES) {
    return fail(res, 429, 'Too many failed sign-ins. Try again in ' + auth.LOGIN_WINDOW_MINUTES + ' minutes.');
  }

  const result = await auth.verifyLoginDetailed(body.username, body.password);
  await auth.recordAttempt(req, result.ok, result.ok ? 'ok' : result.reason);
  if (!result.ok) {
    await seclog.record({ category: 'auth', type: 'login-failed', severity: 'medium', action: 'blocked', detail: result.reason }, req);
    const message = result.reason === 'unknown-user'
      ? 'No administrator account uses this username.'
      : 'The password is wrong.';
    return fail(res, 401, message, { reason: result.reason });
  }

  /* A successful sign-in from a network no open session has used is not blocked
     (the owner may simply be travelling) but it is written to the security log
     so a stolen password is visible in the console. */
  let unseenNetwork = false;
  try {
    const sessions = await auth.listSessions(null);
    const own = auth.sha256('ip|' + auth.clientIp(req)).slice(0, 10);
    unseenNetwork = sessions.length > 0 && !sessions.some((session) => String(session.ip) === own);
  } catch (_) { unseenNetwork = false; }
  await seclog.record({
    category: 'auth',
    type: unseenNetwork ? 'login-new-network' : 'login-success',
    severity: unseenNetwork ? 'high' : 'info',
    action: unseenNetwork ? 'monitored' : 'allowed',
    detail: unseenNetwork ? 'sign-in from a network not seen in the open sessions' : 'administrator signed in',
  }, req);

  // A second tab signing in must not create a second session with a CSRF token
  // the open tab never learns about.
  let session = null;
  try { session = await auth.currentSession(req); } catch (_) { session = null; }
  if (!session || !session.csrfToken) {
    const started = await auth.startSession(req, res);
    session = { id: null, csrfToken: started.csrf };
  }
  await auth.audit('admin.login', 'admin', cred.username);
  return json(res, 200, sessionPayload(cred, session, { reason: 'ok' }), { cache: 0 });
}

async function setup(req, res, body) {
  const existing = await auth.credentials();
  if (existing) return fail(res, 409, 'An administrator account already exists. Sign in instead.');
  if (String(body.password || '') !== String(body.confirm || '')) {
    return fail(res, 400, 'The two passwords do not match.');
  }
  const created = await auth.createCredentials(body.username, body.password);
  if (!created) return fail(res, 409, 'An administrator account already exists. Sign in instead.');
  const recoveryCode = await auth.issueRecovery();
  const started = await auth.startSession(req, res);
  await auth.audit('admin.setup', 'admin', created.username);
  const cred = await auth.credentials();
  return json(res, 200, sessionPayload(cred, { id: null, csrfToken: started.csrf }, {
    recoveryCode,
    recoveryConfigured: true,
  }), { cache: 0 });
}

async function recover(req, res, body) {
  const cred = await auth.credentials();
  if (!cred) return fail(res, 409, 'No administrator account exists yet.');
  const failures = await auth.recentFailures(req);
  if (failures >= auth.MAX_LOGIN_FAILURES) {
    return fail(res, 429, 'Too many failed attempts. Try again in ' + auth.LOGIN_WINDOW_MINUTES + ' minutes.');
  }
  if (!cred.recoveryHash) {
    return fail(res, 409, 'No recovery code has been issued for this account. Sign in and create one under Security.');
  }
  const next = String(body.password || '');
  if (next !== String(body.confirm || '')) return fail(res, 400, 'The two passwords do not match.');

  const ok = await auth.verifyRecovery(body.code);
  await auth.recordAttempt(req, ok, ok ? 'recovery' : 'bad-recovery');
  if (!ok) return fail(res, 401, 'This recovery code is not valid. It may already have been used.', { reason: 'bad-recovery' });

  const newCode = await auth.recoverPassword(body.code, next);
  await auth.revokeAllSessions();
  await auth.audit('admin.recover', 'admin', cred.username);
  await seclog.record({ category: 'auth', type: 'recovery-used', severity: 'high', action: 'monitored', detail: 'password reset with a recovery code' }, req);
  const started = await auth.startSession(req, res);
  const fresh = await auth.credentials();
  return json(res, 200, sessionPayload(fresh, { id: null, csrfToken: started.csrf }, {
    recoveryCode: newCode,
    recoveryConfigured: true,
    reason: 'ok',
  }), { cache: 0 });
}

/* ------------------------------------------------------------------- stats */

async function countOf(table, where) {
  const { count } = await db.select(table, { select: 'id', where, limit: 1 });
  return count || 0;
}

async function countSince(table, iso) {
  const { count } = await db.select(table, {
    select: 'id',
    where: { created_at: { op: 'gte', value: iso } },
    limit: 1,
  });
  return count || 0;
}

async function listReports(status) {
  const { rows } = await db.select('platform_settings', {
    select: 'key,value,updated_at',
    where: { key: { op: 'like', value: 'report:%' } },
    order: 'updated_at.desc',
    limit: 500,
  });
  const reports = rows
    .map((row) => (row && row.value && typeof row.value === 'object' ? Object.assign({ key: row.key }, row.value) : null))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (!status || status === 'all') return reports;
  return reports.filter((report) => report.status === status);
}

function dayString(date) {
  return date.toISOString().slice(0, 10);
}

async function metricsFor(from, to) {
  try {
    return await db.rpc('site_metrics', { p_from: from, p_to: to });
  } catch (err) {
    return { error: String((err && err.message) || 'The statistics function is unavailable.') };
  }
}

function totalsOf(metrics) {
  if (!metrics || metrics.error) return { views: 0, visitors: 0 };
  return { views: Number(metrics.views || 0), visitors: Number(metrics.visitors || 0) };
}

async function stats(req, res, params) {
  const days = Math.max(1, Math.min(365, Number(params.get('days') || 7) || 7));
  const now = new Date();
  const from = new Date(now.getTime() - (days - 1) * 86400000);
  const prevTo = new Date(from.getTime() - 86400000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86400000);
  const pFrom = dayString(from);
  const pTo = dayString(now);
  const qFrom = dayString(prevFrom);
  const qTo = dayString(prevTo);

  const [metrics, previous] = await Promise.all([metricsFor(pFrom, pTo), metricsFor(qFrom, qTo)]);
  const metricsError = metrics && metrics.error ? metrics.error : null;
  const current = totalsOf(metrics);
  const before = totalsOf(previous);

  const fromIso = from.toISOString();
  const prevFromIso = prevFrom.toISOString();
  const [published, pending, removed, commentsPublished, commentsHidden, reports, postsSincePrev, postsSinceNow, commentsSincePrev, commentsSinceNow] = await Promise.all([
    countOf('community_projects', { status: 'published' }),
    countOf('community_projects', { status: 'pending' }),
    countOf('community_projects', { status: 'removed' }),
    countOf('project_comments', { status: 'published' }),
    countOf('project_comments', { status: 'hidden' }),
    listReports('all'),
    countSince('community_projects', prevFromIso),
    countSince('community_projects', fromIso),
    countSince('project_comments', prevFromIso),
    countSince('project_comments', fromIso),
  ]);

  const openReports = reports.filter((report) => report.status === 'open').length;
  const reportsCurrent = reports.filter((report) => String(report.createdAt || '') >= fromIso).length;
  const reportsPrevious = reports.filter((report) => {
    const at = String(report.createdAt || '');
    return at >= prevFromIso && at < fromIso;
  }).length;
  const daily = metrics && Array.isArray(metrics.daily) ? metrics.daily : [];
  const today = daily.length ? daily[daily.length - 1] : { views: 0, visitors: 0 };

  /* Authors, categories, approval time and returning visitors in one pass. */
  let recent = [];
  let categories = [];
  try {
    const [posts, cats] = await Promise.all([
      db.select('community_projects', {
        select: 'author_nickname,category_id,created_at,published_at,upvotes,comments,views,featured',
        where: { status: 'published' },
        order: 'published_at.desc.nullslast',
        limit: 300,
      }),
      db.select('community_categories', { select: 'id,name', limit: 100 }),
    ]);
    recent = posts.rows || [];
    categories = cats.rows || [];
  } catch (_) { recent = []; categories = []; }

  const authorMap = new Map();
  for (const post of recent) {
    const name = String(post.author_nickname || '').trim();
    if (!name) continue;
    const entry = authorMap.get(name) || { label: name, total: 0, upvotes: 0, comments: 0 };
    entry.total += 1;
    entry.upvotes += Number(post.upvotes || 0);
    entry.comments += Number(post.comments || 0);
    authorMap.set(name, entry);
  }
  const topAuthors = Array.from(authorMap.values()).sort((a, b) => b.total - a.total).slice(0, 8);

  const catName = categories.reduce((acc, row) => { acc[row.id] = row.name; return acc; }, {});
  const catMap = new Map();
  for (const post of recent) {
    const key = post.category_id;
    const entry = catMap.get(key) || { label: catName[key] || String(key), total: 0, upvotes: 0, comments: 0 };
    entry.total += 1;
    entry.upvotes += Number(post.upvotes || 0);
    entry.comments += Number(post.comments || 0);
    catMap.set(key, entry);
  }
  const topCategories = Array.from(catMap.values())
    .map((entry) => Object.assign(entry, {
      ratio: entry.upvotes ? Math.round((entry.comments / entry.upvotes) * 100) / 100 : null,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  const waits = recent
    .filter((post) => post.published_at && post.created_at)
    .map((post) => Date.parse(post.published_at) - Date.parse(post.created_at))
    .filter((ms) => Number.isFinite(ms) && ms >= 0)
    .slice(0, 200);
  const approvalHours = waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) / 360000) / 10 : null;

  let returning = null;
  try {
    const { rows } = await db.select('site_visits', {
      select: 'visitor_hash',
      where: { created_at: { op: 'gte', value: from.toISOString() } },
      limit: 5000,
    });
    const unique = new Set(rows.map((row) => row.visitor_hash)).size;
    returning = { views: rows.length, unique, repeat: Math.max(0, rows.length - unique) };
  } catch (_) { returning = null; }

  let audit = [];
  try {
    const rows = await db.select('admin_audit_logs', {
      select: 'action,target_type,target_id,detail,created_at',
      order: 'created_at.desc',
      limit: 25,
    });
    audit = rows.rows || [];
  } catch (_) { audit = []; }

  const featured = recent.filter((post) => post.featured).length;

  return json(res, 200, {
    ok: true,
    days,
    range: { from: pFrom, to: pTo },
    previousRange: { from: qFrom, to: qTo },
    metrics,
    metricsError,
    today: { views: Number(today.views || 0), visitors: Number(today.visitors || 0) },
    compare: {
      views: { current: current.views, previous: before.views, percent: pct(current.views, before.views) },
      visitors: { current: current.visitors, previous: before.visitors, percent: pct(current.visitors, before.visitors) },
      posts: { current: postsSinceNow, previous: Math.max(0, postsSincePrev - postsSinceNow), percent: pct(postsSinceNow, postsSincePrev - postsSinceNow) },
      comments: { current: commentsSinceNow, previous: Math.max(0, commentsSincePrev - commentsSinceNow), percent: pct(commentsSinceNow, commentsSincePrev - commentsSinceNow) },
      reports: { current: reportsCurrent, previous: reportsPrevious, percent: pct(reportsCurrent, reportsPrevious) },
    },
    topAuthors,
    topCategories,
    approvalHours,
    returning,
    content: {
      postsPublished: published,
      postsPending: pending,
      postsRemoved: removed,
      postsFeatured: featured,
      commentsPublished,
      commentsHidden,
      reportsOpen: openReports,
      reportsTotal: reports.length,
    },
    audit,
  }, { cache: 0 });
}

/* ------------------------------------------------------------------- posts */

async function reportsByPage() {
  const map = new Map();
  try {
    const { rows } = await db.select('platform_settings', {
      select: 'value',
      where: { key: { op: 'like', value: 'report:%' } },
      limit: 500,
    });
    for (const row of rows) {
      const value = row && row.value;
      if (!value || value.status !== 'open') continue;
      const match = String(value.page || '').match(/#post\/([A-Za-z0-9._-]+)/);
      if (!match) continue;
      const slug = decodeURIComponent(match[1]);
      map.set(slug, (map.get(slug) || 0) + 1);
    }
  } catch (_) { /* the counters are optional */ }
  return map;
}

async function posts(req, res, params) {
  const status = String(params.get('status') || 'pending');
  const page = Math.max(1, Number(params.get('page') || 1) || 1);
  const q = safeFilter(params.get('q'));
  const language = safeFilter(params.get('language'));
  const license = safeFilter(params.get('license'));
  const flag = String(params.get('flag') || '');

  const where = {};
  if (POST_STATUSES.has(status)) where.status = status;
  if (language) where.language = language;
  if (license) where.license = license;
  if (flag === 'noImage') where.thumbnail_path = { is: 'null' };
  if (flag === 'noRepo') where.repo_url = { is: 'null' };
  const query = {
    select: 'id,slug,title,summary,description,author_nickname,language,license,version,repo_url,status,featured,views,downloads,upvotes,comments,thumbnail_path,created_at,published_at,removed_at,moderation_note',
    where,
    order: 'created_at.desc',
    limit: PAGE,
    offset: (page - 1) * PAGE,
  };
  if (q) query.or = '(title.ilike.*' + q + '*,author_nickname.ilike.*' + q + '*)';

  const [{ rows, count }, reportMap, banned] = await Promise.all([
    db.select('community_projects', query),
    reportsByPage(),
    wordfilter.words(),
  ]);

  const visible = flag === 'shortSummary'
    ? rows.filter((row) => String(row.summary || '').trim().length < 40)
    : rows;

  return json(res, 200, {
    ok: true,
    status,
    page,
    total: flag === 'shortSummary' ? visible.length : (count || rows.length),
    filtered: Boolean(flag || language || license || q),
    posts: visible.map((row) => {
      const text = String(row.title || '') + ' ' + String(row.summary || '') + ' ' + String(row.description || '');
      const hits = banned.filter((word) => word && text.toLowerCase().includes(word)).slice(0, 4);
      const summary = String(row.summary || '');
      return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        author: row.author_nickname,
        excerpt: String(row.description || summary || '').slice(0, 300),
        status: row.status,
        featured: Boolean(row.featured),
        language: row.language || 'other',
        license: row.license || 'unspecified',
        version: row.version || '',
        repo: row.repo_url || '',
        views: Number(row.views || 0),
        downloads: Number(row.downloads || 0),
        upvotes: Number(row.upvotes || 0),
        comments: Number(row.comments || 0),
        createdAt: row.created_at,
        publishedAt: row.published_at,
        removedAt: row.removed_at,
        removedDaysLeft: row.removed_at && row.status === 'removed'
          ? Math.max(0, TRASH_DAYS - Math.floor((Date.now() - Date.parse(row.removed_at)) / 86400000))
          : null,
        note: row.moderation_note || '',
        flags: {
          noImage: !row.thumbnail_path,
          shortSummary: summary.trim().length < 40,
          noRepo: !row.repo_url,
          words: hits,
          reports: reportMap.get(row.slug) || 0,
        },
        hasImage: Boolean(row.thumbnail_path),
        image: row.thumbnail_path ? '/api/admin?action=image&kind=post&id=' + encodeURIComponent(row.id) : null,
        url: '/#post/' + encodeURIComponent(row.slug),
      };
    }),
  }, { cache: 0 });
}

async function postAction(res, body) {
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
      removed_at: null,
      moderation_note: 'Approved in the admin console.',
    });
  } else if (op === 'hide') {
    await db.update('community_projects', { id }, {
      status: 'pending',
      moderation_note: 'Hidden by the administrator for review.',
    });
  } else if (op === 'delete') {
    await db.update('community_projects', { id }, {
      status: 'removed',
      removed_at: new Date().toISOString(),
      moderation_note: 'Moved to the bin by the administrator.',
    });
  } else if (op === 'restore') {
    await db.update('community_projects', { id }, {
      status: 'pending',
      removed_at: null,
      moderation_note: 'Restored from the bin.',
    });
  } else if (op === 'purge') {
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
  } else if (op === 'feature' || op === 'unfeature') {
    await db.update('community_projects', { id }, { featured: op === 'feature' });
  } else if (op === 'note') {
    await db.update('community_projects', { id }, {
      moderation_note: cleanText(body.note).slice(0, 500) || null,
    });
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
      adminNote: report.adminNote || '',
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
    if (typeof body.note === 'string') value.adminNote = cleanText(body.note).slice(0, 1000);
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

/* ------------------------------------------------------------------ search */

async function search(req, res, params) {
  const q = safeFilter(params.get('q'));
  if (q.length < 2) {
    return json(res, 200, { ok: true, q, posts: [], comments: [], reports: [] }, { cache: 0 });
  }

  const [postsOut, commentsOut, allReports] = await Promise.all([
    db.select('community_projects', {
      select: 'id,slug,title,author_nickname,status,created_at',
      or: '(title.ilike.*' + q + '*,summary.ilike.*' + q + '*,author_nickname.ilike.*' + q + '*)',
      order: 'created_at.desc',
      limit: 40,
    }),
    db.select('project_comments', {
      select: 'id,project_id,nickname,body,status,created_at',
      or: '(body.ilike.*' + q + '*,nickname.ilike.*' + q + '*)',
      order: 'created_at.desc',
      limit: 40,
    }),
    listReports('all'),
  ]);

  const needle = q.toLowerCase();
  const reportsOut = allReports
    .filter((report) => [report.details, report.nickname, report.page, report.contact]
      .some((field) => String(field || '').toLowerCase().includes(needle)))
    .slice(0, 40);

  return json(res, 200, {
    ok: true,
    q,
    posts: (postsOut.rows || []).map((row) => ({
      id: row.id,
      title: row.title,
      author: row.author_nickname,
      status: row.status,
      slug: row.slug,
      createdAt: row.created_at,
      url: '/#post/' + encodeURIComponent(row.slug),
    })),
    comments: (commentsOut.rows || []).map((row) => ({
      id: row.id,
      nickname: row.nickname,
      body: String(row.body || '').slice(0, 400),
      status: row.status,
      createdAt: row.created_at,
    })),
    reports: reportsOut.map((report) => ({
      id: report.id,
      kind: report.kind,
      details: String(report.details || '').slice(0, 300),
      status: report.status,
      nickname: report.nickname || 'anonymous',
      createdAt: report.createdAt,
    })),
  }, { cache: 0 });
}

/* ------------------------------------------------------------------- audit */

async function auditList(req, res, params) {
  const days = Math.max(1, Math.min(365, Number(params.get('days') || 30) || 30));
  const page = Math.max(1, Number(params.get('page') || 1) || 1);
  const q = safeFilter(params.get('q'));
  const action = safeFilter(params.get('event'));
  const since = new Date(Date.now() - days * 86400000).toISOString();

  if (String(params.get('view') || '') === 'failed') {
    const query = {
      select: 'id,reason,ip_hash,created_at',
      where: { ok: false, created_at: { op: 'gte', value: since } },
      order: 'created_at.desc',
      limit: 30,
      offset: (page - 1) * 30,
    };
    if (q) query.or = '(reason.ilike.*' + q + '*)';
    const { rows, count } = await db.select('admin_login_attempts', query);
    return json(res, 200, {
      ok: true,
      view: 'failed',
      page,
      total: count || rows.length,
      entries: rows.map((row) => ({
        id: row.id,
        action: 'login.failed',
        targetType: 'sign-in',
        targetId: row.reason || 'bad-credentials',
        detail: { ip: String(row.ip_hash || '').slice(0, 10) },
        createdAt: row.created_at,
      })),
    }, { cache: 0 });
  }

  const where = { created_at: { op: 'gte', value: since } };
  if (action) where.action = { op: 'ilike', value: action + '%' };
  const query = {
    select: 'id,action,target_type,target_id,detail,created_at',
    where,
    order: 'created_at.desc',
    limit: 30,
    offset: (page - 1) * 30,
  };
  if (q) query.or = '(action.ilike.*' + q + '*,target_id.ilike.*' + q + '*)';

  const { rows, count } = await db.select('admin_audit_logs', query);
  return json(res, 200, {
    ok: true,
    page,
    total: count || rows.length,
    entries: rows.map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      detail: row.detail || {},
      createdAt: row.created_at,
    })),
  }, { cache: 0 });
}

/* ------------------------------------------------------------------ system */

async function systemStatus() {
  const started = Date.now();
  const report = {
    ok: true,
    checkedAt: new Date().toISOString(),
    database: { state: 'unknown', latencyMs: null, message: '' },
    storage: { bucket: db.BUCKET, exists: null, files: 0, bytes: 0 },
    tables: {},
  };

  try {
    const t0 = Date.now();
    await db.select('community_categories', { select: 'id', limit: 1 });
    report.database.state = 'ok';
    report.database.latencyMs = Date.now() - t0;
    report.database.message = 'Connected.';
  } catch (err) {
    report.ok = false;
    report.database.state = 'error';
    report.database.message = String((err && err.message) || 'The database is unreachable.');
  }

  report.database.responseMs = Date.now() - started;

  try {
    report.tables.posts = await countOf('community_projects', {});
    report.tables.comments = await countOf('project_comments', {});
    report.tables.reports = (await listReports('all')).length;
  } catch (_) { /* counts are optional */ }

  try {
    const { rows } = await db.select('project_files', { select: 'size_bytes', limit: 5000 });
    report.storage.files = rows.length;
    report.storage.bytes = rows.reduce((sum, row) => sum + Number(row.size_bytes || 0), 0);
  } catch (_) { /* optional */ }

  try {
    const info = await db.bucketInfo();
    report.storage.exists = Boolean(info.exists);
  } catch (_) {
    report.storage.exists = false;
  }

  return report;
}

/* ---------------------------------------------------------------- security */

async function security(req, res) {
  const cred = await auth.credentials();
  let sessions = [];
  let currentId = null;
  try {
    const session = await auth.currentSession(req);
    currentId = session ? session.id : null;
    sessions = await auth.listSessions(currentId);
  } catch (_) { sessions = []; }

  const blocked = await block.list().catch(() => []);
  const own = block.ownHash(req);
  const failures = await auth.recentFailures(req).catch(() => 0);
  const words = await wordfilter.read().catch(() => []);

  return json(res, 200, {
    ok: true,
    username: cred ? cred.username : null,
    recoveryConfigured: Boolean(cred && cred.recoveryHash),
    recoveryIssuedAt: cred ? (cred.recoveryIssuedAt || null) : null,
    ownIpHash: own.slice(0, 12),
    lockout: {
      failures,
      max: auth.MAX_LOGIN_FAILURES,
      windowMinutes: auth.LOGIN_WINDOW_MINUTES,
      blocked: failures >= auth.MAX_LOGIN_FAILURES,
    },
    sessions,
    blocked,
    words,
    community: await communityGuard.stats(req).catch(() => null),
  }, { cache: 0 });
}

/* ---------------------------------------------------------- security center */

async function securityCenter(req, res, params) {
  const category = String(params.get('category') || '').toLowerCase();
  const severity = String(params.get('severity') || '').toLowerCase();
  const activity = String(params.get('activity') || '').toLowerCase();
  const page = Math.max(1, Math.min(200, Number(params.get('page') || 1) || 1));
  const limit = Math.max(5, Math.min(100, Number(params.get('limit') || 25) || 25));
  const q = safeFilter(params.get('q'));

  const [eventPage, statistics, lock, limits, initialThreats, community, restrictions, database] = await Promise.all([
    seclog.list({ category, severity, action: activity, q, page, limit }).catch(() => ({ events: [], total: 0, page, limit })),
    seclog.stats().catch(() => null),
    lockdown.state().catch(() => null),
    securityConfig.read().catch(() => null),
    threatIntel.status().catch(() => null),
    communityGuard.stats(req).catch(() => null),
    risk.summary().catch(() => null),
    dbsecurity.check(false).catch(() => null),
  ]);

  /* First visit after a deploy, or after a long quiet period: fetch the free
     feeds now. Without this the console would show empty lists until the daily
     cron runs, and the cron needs CRON_SECRET to be set. The refresh backs off
     for 30 minutes per failed feed, so a broken provider is not hammered. */
  let threats = initialThreats;
  if (!threats || !(threats.feeds || []).some((feed) => feed.count > 0)) {
    await threatIntel.refresh(false).catch(() => null);
    threats = await threatIntel.status().catch(() => threats);
  }

  return json(res, 200, {
    ok: true,
    events: eventPage.events,
    total: eventPage.total,
    page: eventPage.page,
    limit: eventPage.limit,
    stats: statistics,
    lockdown: lock,
    limits,
    threats,
    community,
    risk: restrictions,
    database,
  }, { cache: 0 });
}

async function lockdownAction(req, res, body) {
  const cred = await auth.credentials().catch(() => null);
  const next = await lockdown.set(
    { community: body.community === true, posts: body.posts === true, comments: body.comments === true },
    cred ? cred.username : 'admin',
    body.reason
  );
  await auth.audit('security.lockdown', 'settings', 'lockdown', { community: next.community, posts: next.posts, comments: next.comments });
  await seclog.record({
    category: 'system',
    type: next.active ? 'lockdown-enabled' : 'lockdown-lifted',
    severity: next.community ? 'high' : 'medium',
    action: 'allowed',
    detail: [next.community ? 'community' : '', next.posts ? 'posts' : '', next.comments ? 'comments' : ''].filter(Boolean).join(', ') || 'all clear',
  }, req);
  return json(res, 200, { ok: true, lockdown: Object.assign({}, next, { active: Boolean(next.community || next.posts || next.comments) }) }, { cache: 0 });
}

async function limitsAction(req, res, body) {
  const saved = await securityConfig.save(body.limits || body);
  await auth.audit('security.limits', 'settings', 'limits', { post: saved.post, comment: saved.comment, vote: saved.vote });
  return json(res, 200, { ok: true, limits: saved }, { cache: 0 });
}

async function riskAction(req, res, body) {
  if (String(body.op || '') !== 'clear') return fail(res, 400, 'Unknown risk operation.');
  const result = await risk.clearAll();
  await auth.audit('security.risk-clear', 'settings', 'risk', result);
  await seclog.record({ category: 'system', type: 'restrictions-lifted', severity: 'low', action: 'allowed', detail: result.cleared + ' stored risk states cleared' }, req);
  return json(res, 200, Object.assign({ ok: true }, result), { cache: 0 });
}

async function threatAction(req, res, body) {
  if (String(body.op || '') !== 'refresh') return fail(res, 400, 'Unknown threat operation.');
  const result = await threatIntel.refresh(true);
  await auth.audit('security.threat-refresh', 'settings', 'threat', { feeds: result.feeds });
  return json(res, 200, { ok: true, threats: result }, { cache: 0 });
}

/* ------------------------------------------------------------------ export */

const CSV_KINDS = {
  posts: {
    columns: ['created_at', 'status', 'featured', 'title', 'author', 'language', 'license', 'views', 'downloads', 'upvotes', 'comments', 'slug'],
    load: async () => (await db.select('community_projects', {
      select: 'created_at,status,featured,title,author_nickname,language,license,views,downloads,upvotes,comments,slug',
      order: 'created_at.desc',
      limit: 5000,
    })).rows.map((row) => [row.created_at, row.status, row.featured ? 'yes' : 'no', row.title, row.author_nickname,
      row.language, row.license, row.views, row.downloads, row.upvotes, row.comments, row.slug]),
  },
  comments: {
    columns: ['created_at', 'status', 'nickname', 'body', 'project_id'],
    load: async () => (await db.select('project_comments', {
      select: 'created_at,status,nickname,body,project_id',
      order: 'created_at.desc',
      limit: 5000,
    })).rows.map((row) => [row.created_at, row.status, row.nickname, row.body, row.project_id]),
  },
  reports: {
    columns: ['created_at', 'status', 'kind', 'nickname', 'contact', 'page', 'details'],
    load: async () => (await listReports('all')).map((report) => [report.createdAt, report.status, report.kind,
      report.nickname || 'anonymous', report.contact || '', report.page || '', report.details]),
  },
  visits: {
    columns: ['created_at', 'path', 'device', 'country', 'event'],
    load: async () => (await db.select('site_visits', {
      select: 'created_at,path,device,country,event',
      order: 'created_at.desc',
      limit: 5000,
    })).rows.map((row) => [row.created_at, row.path, row.device, row.country, row.event]),
  },
  daily: {
    columns: ['date', 'views', 'visitors'],
    load: async () => {
      const to = new Date();
      const from = new Date(to.getTime() - 29 * 86400000);
      const metrics = await metricsFor(dayString(from), dayString(to));
      if (!metrics || metrics.error || !Array.isArray(metrics.daily)) return [];
      return metrics.daily.map((row) => [row.day, row.views, row.visitors]);
    },
  },
  audit: {
    columns: ['created_at', 'action', 'target_type', 'target_id'],
    load: async () => (await db.select('admin_audit_logs', {
      select: 'created_at,action,target_type,target_id',
      order: 'created_at.desc',
      limit: 5000,
    })).rows.map((row) => [row.created_at, row.action, row.target_type, row.target_id]),
  },
};

async function purgeOldTrash(days) {
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const { rows } = await db.select('community_projects', {
    select: 'id,slug,title,thumbnail_path,removed_at',
    where: { status: 'removed', removed_at: { op: 'lt', value: cutoff } },
    limit: 200,
  });
  let purged = 0;
  for (const post of rows) {
    try {
      const { rows: files } = await db.select('project_files', {
        select: 'storage_path',
        where: { project_id: post.id },
      });
      const paths = files.map((file) => file.storage_path).filter(Boolean);
      if (post.thumbnail_path && !paths.includes(post.thumbnail_path)) paths.push(post.thumbnail_path);
      await db.remove('community_projects', { id: post.id });
      if (paths.length) await removeObjects(paths).catch(() => {});
      await auth.audit('post.purge', 'post', post.id, { title: post.title, slug: post.slug, automatic: true });
      purged += 1;
    } catch (_) { /* keep going; the next run retries */ }
  }
  return { purged, days, cutoff, remaining: Math.max(0, rows.length - purged) };
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",;\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

async function exportCsv(req, res, params) {
  const kind = String(params.get('kind') || 'posts');
  const spec = CSV_KINDS[kind];
  if (!spec) return fail(res, 400, 'Unknown export.');

  let rows = [];
  try { rows = await spec.load(); } catch (err) {
    return fail(res, 502, 'The export could not be read: ' + String(err && err.message || ''));
  }

  const lines = [spec.columns.join(',')].concat(rows.map((row) => row.map(csvCell).join(',')));
  const body = '\ufeff' + lines.join('\r\n') + '\r\n';
  const stamp = new Date().toISOString().slice(0, 10);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="netforge-' + kind + '-' + stamp + '.csv"');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(body);
  await auth.audit('export.' + kind, 'export', kind, { rows: rows.length });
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

/* ------------------------------------------------------------------ routes */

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
      if (action === 'search') return await search(req, res, params);
      if (action === 'audit') return await auditList(req, res, params);
      if (action === 'security') return await security(req, res);
      if (action === 'security-center') return await securityCenter(req, res, params);
      if (action === 'database') return await json(res, 200, Object.assign({ ok: true }, await dbsecurity.check(String(params.get('refresh') || '') === '1')), { cache: 0 });
      if (action === 'system') return await json(res, 200, Object.assign({ ok: true }, await systemStatus()), { cache: 0 });
      if (action === 'export') return await exportCsv(req, res, params);
      return fail(res, 400, 'Unknown action.');
    }

    const body = await readJsonBody(req, MAX_BODY);
    const action = String(body.action || params.get('action') || '');
    if (action === 'login' || action === 'setup' || action === 'recover') {
      if (!auth.sameOrigin(req)) return fail(res, 403, 'Cross-origin request refused.');
      if (action === 'login') return await login(req, res, body);
      if (action === 'setup') return await setup(req, res, body);
      return await recover(req, res, body);
    }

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
    if (action === 'post') return await postAction(res, body);
    if (action === 'comment') return await commentAction(res, body);
    if (action === 'report') return await reportAction(res, body);
    if (action === 'password') return await password(req, res, body);
    if (action === 'trash' && String(body.op || '') === 'purge-old') {
      const result = await purgeOldTrash(Math.max(1, Math.min(365, Number(body.days) || TRASH_DAYS)));
      await auth.audit('post.purge-old', 'post', 'trash', result);
      return json(res, 200, Object.assign({ ok: true }, result), { cache: 0 });
    }

    if (action === 'block') {
      if (!block.validIp(body.ip)) return fail(res, 400, 'Enter a valid IPv4 or IPv6 address.');
      const entry = await block.add(body.ip, body.label, body.days);
      await auth.audit('security.block', 'ip', entry.hash.slice(0, 12), { label: entry.label || '' });
      return json(res, 200, { ok: true, hash: entry.hash.slice(0, 12), expiresAt: entry.expiresAt }, { cache: 0 });
    }
    if (action === 'unblock') {
      await block.removeByHash(body.hash);
      await auth.audit('security.unblock', 'ip', String(body.hash || '').slice(0, 12));
      return json(res, 200, { ok: true }, { cache: 0 });
    }
    if (action === 'words') {
      const saved = await wordfilter.save(body.words);
      await auth.audit('security.words', 'settings', 'words', { count: saved.length });
      return json(res, 200, { ok: true, words: saved, count: saved.length }, { cache: 0 });
    }
    if (action === 'sessions' && String(body.op || '') === 'revoke-others') {
      await auth.revokeOtherSessions(session.id);
      await auth.audit('security.revoke', 'session', 'others');
      return json(res, 200, { ok: true }, { cache: 0 });
    }
    if (action === 'unlock') {
      await auth.clearFailures(req);
      await auth.audit('security.unlock', 'admin', null);
      return json(res, 200, { ok: true }, { cache: 0 });
    }
    if (action === 'recovery') {
      const code = await auth.issueRecovery();
      await auth.audit('security.recovery', 'admin', null);
      return json(res, 200, { ok: true, recoveryCode: code }, { cache: 0 });
    }
    if (action === 'lockdown') return await lockdownAction(req, res, body);
    if (action === 'limits') return await limitsAction(req, res, body);
    if (action === 'risk') return await riskAction(req, res, body);
    if (action === 'threats') return await threatAction(req, res, body);

    return fail(res, 400, 'Unknown action.');
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:admin]', err && err.message);
    return fail(res, status, status >= 500 ? 'The admin console hit an unexpected error. Please retry.' : err.message);
  }
};
