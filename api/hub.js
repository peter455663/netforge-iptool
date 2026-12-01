'use strict';

/* NETFORGE HUB — public API. Anonymous by design: no accounts, no cookies.
   Every write is validated here, rate limited in Postgres, and stored with the
   service-role key. Uploaded files are never executed and never served inline. */

const { json, fail, guard, query: qs } = require('../lib/http');
const db = require('../lib/db');
const core = require('../lib/hub-core');
const auth = require('../lib/auth');
const moderation = require('../lib/moderation');

const MAX_BODY = 6 * 1024 * 1024;          // Vercel caps request bodies around 4.5 MB
const MAX_UPLOAD_TOTAL = 3_600_000;        // decoded bytes across all files
const PAGE_SIZE = 12;

/* ---------------------------------------------------------------- helpers */

let settingsCache = { at: 0, value: null };

async function settings() {
  if (settingsCache.value && Date.now() - settingsCache.at < 60000) return settingsCache.value;
  const out = {};
  try {
    const { rows } = await db.select('platform_settings', { select: 'key,value' });
    for (const row of rows) out[row.key] = row.value;
  } catch (_) {
    // Settings are optional for reads; defaults below keep the API usable.
  }
  settingsCache = { at: Date.now(), value: out };
  return out;
}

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
        reject(Object.assign(new Error('The submission is larger than this deployment accepts.'), { status: 413 }));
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

function page(params) {
  const n = Math.max(1, Math.min(200, Number(params.get('page') || 1) || 1));
  const limit = Math.max(1, Math.min(48, Number(params.get('limit') || PAGE_SIZE) || PAGE_SIZE));
  return { limit, offset: (n - 1) * limit, page: n };
}

function searchTerm(raw) {
  return String(raw || '')
    .replace(/[,()*"'\\%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

async function virusTotalCheck(sha256) {
  try {
    const r = await fetch('https://www.virustotal.com/api/v3/files/' + sha256, {
      headers: { 'x-apikey': process.env.VT_API_KEY },
    });
    if (r.status === 404) return { malicious: 0, found: false };
    if (!r.ok) return null;
    const j = await r.json();
    const stats = (j && j.data && j.data.attributes && j.data.attributes.last_analysis_stats) || {};
    return { malicious: Number(stats.malicious || 0), suspicious: Number(stats.suspicious || 0), found: true };
  } catch (_) {
    return null;
  }
}

function clientKey(req, kind) {
  return auth.pseudonym(kind, auth.clientIp(req) + '|' + String(req.headers['user-agent'] || ''), kind === 'view');
}

async function allow(req, kind, settingsValue) {
  const limit = core.limitFor(settingsValue, kind);
  return auth.consumeLimit(db, 'hub-' + kind, clientKey(req, kind), limit.window_seconds, limit.max);
}

async function categoryBySlug(slug) {
  if (!slug) return null;
  const { rows } = await db.select('community_categories', { where: { slug }, limit: 1 });
  return rows[0] || null;
}

const SORT_ORDER = {
  newest: 'published_at.desc.nullslast,created_at.desc',
  upvotes: 'upvotes.desc,created_at.desc',
  downloads: 'downloads.desc,created_at.desc',
  discussed: 'comments.desc,created_at.desc',
  trending: 'score.desc,created_at.desc',
};

async function projectRow(slug, includeUnpublished) {
  const where = includeUnpublished ? { slug } : { slug, status: 'published' };
  const { rows } = await db.select('community_projects', {
    select: '*,community_categories(slug,name)',
    where,
    limit: 1,
  });
  return rows[0] || null;
}

async function projectTags(projectId) {
  const { rows } = await db.select('project_tags', { select: 'tag_id,community_tags(slug,label)', where: { project_id: projectId } });
  return rows.map((r) => (r.community_tags ? r.community_tags.slug : null)).filter(Boolean);
}

async function projectFiles(projectId) {
  const { rows } = await db.select('project_files', {
    select: 'id,kind,file_name,mime,size_bytes,sha256,storage_path',
    where: { project_id: projectId },
    order: 'created_at.asc',
  });
  return rows;
}

/** Marks a project runnable when it contains an HTML entry point.
 *  Silently does nothing when migration 0004 has not been applied yet. */
async function enableRuntimeIfApp(projectId) {
  try {
    const { rows } = await db.select('project_files', {
      select: 'id,kind,mime,size_bytes',
      where: { project_id: projectId },
    });
    const entry = core.appFile(rows);
    if (!entry) return null;
    await db.update('community_projects', { id: projectId }, {
      runtime_enabled: true,
      runtime_file_id: entry.id,
    });
    return entry;
  } catch (_) {
    return null;
  }
}

async function commentTree(projectId, limit) {
  const { rows } = await db.select('project_comments', {
    where: { project_id: projectId, status: 'published' },
    order: 'created_at.desc',
    limit: limit || 40,
  });
  const nodes = rows.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    nickname: row.nickname,
    body: row.body,
    kind: row.kind || 'comment',
    createdAt: row.created_at,
    replies: [],
  }));
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const roots = [];
  for (const node of nodes) {
    const parent = node.parentId && byId[node.parentId];
    if (parent) parent.replies.push(node);
    else roots.push(node);
  }
  return roots;
}

function analyticsRow(event, fields) {
  return Object.assign({
    event,
    path: '',
    tool: '',
    project_id: null,
    device: 'unknown',
    country: '',
  }, fields || {});
}

/* -------------------------------------------------------------------- GET */

async function handleGet(req, res) {
  const params = qs(req);
  const action = String(params.get('action') || 'feed');

  if (action === 'help') {
    const { rows } = await db.select('help_requests', { where: { status: 'published' }, order: 'created_at.desc', limit: 30 });
    return json(res, 200, {
      ok: true,
      requests: rows.map((r) => ({ id: r.id, nickname: r.nickname, title: r.title, body: r.body, upvotes: Number(r.upvotes || 0), createdAt: r.created_at })),
    }, { cache: 30 });
  }

  if (action === 'categories') {
    const { rows } = await db.select('community_categories', { order: 'sort_order.asc' });
    const counts = await db.select('community_projects', {
      select: 'category_id',
      where: { status: 'published' },
    });
    const tally = {};
    for (const row of counts.rows) tally[row.category_id] = (tally[row.category_id] || 0) + 1;
    return json(res, 200, {
      ok: true,
      categories: rows.map((c) => ({ id: c.id, slug: c.slug, name: c.name, description: c.description, count: tally[c.id] || 0 })),
    }, { cache: 120 });
  }

  if (action === 'stats') {
    const [published, pending, comments, votes] = await Promise.all([
      db.select('community_projects', { select: 'id', where: { status: 'published' }, limit: 1 }),
      db.select('community_projects', { select: 'id', where: { status: 'pending' }, limit: 1 }),
      db.select('project_comments', { select: 'id', where: { status: 'published' }, limit: 1 }),
      db.select('project_votes', { select: 'id', limit: 1 }),
    ]);
    const downloads = await db.select('community_projects', { select: 'downloads', where: { status: 'published' } });
    const totalDownloads = downloads.rows.reduce((sum, r) => sum + Number(r.downloads || 0), 0);
    return json(res, 200, {
      ok: true,
      stats: {
        published: published.count || 0,
        pending: pending.count || 0,
        comments: comments.count || 0,
        votes: votes.count || 0,
        downloads: totalDownloads,
      },
    }, { cache: 60 });
  }

  if (action === 'project') {
    const slug = String(params.get('slug') || '');
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return fail(res, 400, 'Invalid project slug.');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'That project was not found or is not published.');
    const [files, tags, versions, comments] = await Promise.all([
      projectFiles(row.id),
      projectTags(row.id),
      db.select('project_versions', { where: { project_id: row.id }, order: 'created_at.desc', limit: 8 }),
      commentTree(row.id),
    ]);
    const described = core.projectDetail(row, {
      files: files.filter((f) => f.kind !== 'screenshot').map(core.fileEntry),
      suggestions: files.filter((f) => f.kind === 'screenshot').map(core.fileEntry),
      versions: versions.rows.map((v) => ({ version: v.version, changelog: v.changelog, createdAt: v.created_at })),
      tags,
    });
    described.screenshots = files.filter((f) => f.kind === 'screenshot').map(core.fileEntry);
    const entry = core.appFile(files);
    described.runtime = {
      enabled: Boolean(row.runtime_enabled) && Boolean(entry)
        && (!row.runtime_file_id || row.runtime_file_id === entry.id),
      entry: entry ? core.fileEntry(entry) : null,
    };
    described.comments = comments;
    return json(res, 200, { ok: true, project: described }, { cache: 30 });
  }

  if (action === 'comments') {
    const slug = String(params.get('slug') || '');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'Project not found.');
    return json(res, 200, { ok: true, comments: await commentTree(row.id, 80) }, { cache: 15 });
  }

  if (action === 'related') {
    const slug = String(params.get('slug') || '');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'Project not found.');
    const { rows } = await db.select('community_projects', {
      select: '*,community_categories(slug,name)',
      where: { status: 'published', category_id: row.category_id, id: { op: 'neq', value: row.id } },
      order: 'score.desc',
      limit: 3,
    });
    return json(res, 200, { ok: true, projects: rows.map(core.projectCard) }, { cache: 60 });
  }

  if (action === 'download') {
    const id = String(params.get('id') || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'Invalid file id.');
    if (!(await allow(req, 'view', s))) return fail(res, 429, 'Too many requests from this connection. Try again shortly.');
    const { rows } = await db.select('project_files', {
      select: 'id,file_name,storage_path,project_id,kind',
      where: { id },
      limit: 1,
    });
    const file = rows[0];
    if (!file) return fail(res, 404, 'File not found.');
    const { rows: projectRows } = await db.select('community_projects', { select: 'id,slug,status', where: { id: file.project_id }, limit: 1 });
    const project = projectRows[0];
    if (!project || project.status !== 'published') return fail(res, 404, 'Project not available.');
    if (file.kind !== 'screenshot') {
      await db.rpc('increment_project_counter', { p_project: project.id, p_column: 'downloads', p_by: 1 });
      await db.insert('analytics_events', analyticsRow('project_download', { path: '/p/' + project.slug, project_id: project.id }));
    }
    const url = await db.signedUrl(file.storage_path, 300);
    return json(res, 200, { ok: true, url, name: file.file_name }, { cache: 0 });
  }

  if (action === 'runtime') {
    const id = String(params.get('id') || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'Invalid file id.');
    const { rows } = await db.select('project_files', {
      select: 'id,project_id,kind,file_name,mime,size_bytes,sha256,storage_path',
      where: { id },
      limit: 1,
    });
    const file = rows[0];
    if (!file || file.kind === 'screenshot') return fail(res, 404, 'Entry point not found.');
    const { rows: projectRows } = await db.select('community_projects', {
      select: 'id,slug,status,runtime_enabled,runtime_file_id',
      where: { id: file.project_id },
      limit: 1,
    });
    const project = projectRows[0];
    if (!project || project.status !== 'published') return fail(res, 404, 'Project not available.');
    if (!project.runtime_enabled) return fail(res, 403, 'In-browser running is not enabled for this project.');
    if (project.runtime_file_id && project.runtime_file_id !== file.id) return fail(res, 403, 'That file is not the entry point of this project.');
    if (!/^text\/html\b/i.test(String(file.mime || '')) || Number(file.size_bytes || 0) > core.RUNTIME_MAX_BYTES) {
      return fail(res, 400, 'Only an HTML entry point up to 512 KB can run in the sandbox.');
    }
    const s = await settings();
    if (!(await allow(req, 'view', s))) return fail(res, 429, 'Too many requests from this connection. Try again shortly.');
    const buffer = await db.download(file.storage_path);
    if (!buffer || buffer.length > core.RUNTIME_MAX_BYTES) return fail(res, 400, 'The entry point is too large to run.');
    await db.insert('analytics_events', analyticsRow('project_run', {
      path: '/p/' + project.slug, project_id: project.id, tool: file.file_name,
    })).catch(() => {});
    return json(res, 200, {
      ok: true,
      id: file.id,
      name: file.file_name,
      sha256: file.sha256,
      bytes: buffer.length,
      html: buffer.toString('utf8'),
    }, { cache: 0 });
  }

  if (action === 'media') {
    const path = String(params.get('path') || '');
    if (!path.startsWith('projects/') || path.includes('..') || path.includes('\\')) return fail(res, 400, 'Invalid media path.');
    if (!(await allow(req, 'view', s))) return fail(res, 429, 'Too many requests from this connection. Try again shortly.');
    // Authorize: the path must belong to a published project's file.
    const { rows } = await db.select('project_files', {
      select: 'id,project_id,storage_path',
      where: { storage_path: path },
      limit: 1,
    });
    const file = rows[0];
    if (!file) return fail(res, 404, 'Media not found.');
    const { rows: projectRows } = await db.select('community_projects', {
      select: 'id,status', where: { id: file.project_id }, limit: 1,
    });
    const project = projectRows[0];
    if (!project || project.status !== 'published') return fail(res, 404, 'Media not available.');
    const url = await db.signedUrl(file.storage_path, 300);
    return json(res, 200, { ok: true, url }, { cache: 60 });
  }

  if (action === 'manage') {
    const slug = String(params.get('slug') || '');
    const token = String(params.get('token') || '');
    const row = await projectRow(slug, true);
    if (!row) return fail(res, 404, 'Project not found.');
    if (!core.verifyEditToken(token, row.edit_token_hash)) return fail(res, 403, 'That editing token does not match this project.');
    const [files, tags] = await Promise.all([projectFiles(row.id), projectTags(row.id)]);
    return json(res, 200, {
      ok: true,
      project: Object.assign(core.projectDetail(row, { tags, files: files.map(core.fileEntry) }), {
        moderationNote: row.moderation_note || '',
      }),
    }, { cache: 0 });
  }

  // feed (default)
  const p = page(params);
  const sortParam = String(params.get('sort') || 'newest');
  const sort = core.SORTS.has(sortParam) ? sortParam : 'newest';
  const where = { status: 'published' };
  if (params.get('featured') === '1') where.featured = true;
  const categorySlug = String(params.get('category') || '');
  if (categorySlug) {
    const category = await categoryBySlug(categorySlug);
    if (!category) return json(res, 200, { ok: true, projects: [], total: 0, page: p.page, sort, category: null });
    where.category_id = category.id;
  }
  const language = String(params.get('language') || '');
  if (language && core.LANGUAGES.includes(language)) where.language = language;

  const q = searchTerm(params.get('q'));
  const query = {
    select: '*,community_categories(slug,name)',
    where,
    order: SORT_ORDER[sort],
    limit: p.limit,
    offset: p.offset,
  };
  if (q) {
    const pattern = '*' + q.replace(/\s+/g, ' ') + '*';
    query.or = '(title.ilike.' + pattern + ',summary.ilike.' + pattern + ',author_nickname.ilike.' + pattern + ')';
  }

  const { rows, count } = await db.select('community_projects', query);
  const featured = sort === 'newest' && !q && !categorySlug && p.page === 1
    ? (await db.select('community_projects', {
      select: '*,community_categories(slug,name)',
      where: { status: 'published', featured: true },
      order: 'published_at.desc',
      limit: 3,
    })).rows.map(core.projectCard)
    : [];

  return json(res, 200, {
    ok: true,
    projects: rows.map(core.projectCard),
    featured,
    total: count || rows.length,
    page: p.page,
    limit: p.limit,
    sort,
    query: q,
  }, { cache: 20 });
}

/* ------------------------------------------------------------------- POST */

async function handlePost(req, res, body) {
  const action = String(body.action || qs(req).get('action') || '');
  const s = await settings();

  if (action === 'view') {
    const slug = String(body.slug || '');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'Project not found.');
    if (await allow(req, 'view', s)) {
      await db.rpc('increment_project_counter', { p_project: row.id, p_column: 'views', p_by: 1 });
      await db.insert('analytics_events', analyticsRow('project_view', { path: '/p/' + slug, project_id: row.id }));
    }
    return json(res, 200, { ok: true });
  }

  if (action === 'vote') {
    const slug = String(body.slug || '');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'Project not found.');
    if (!(await allow(req, 'vote', s))) return fail(res, 429, 'Too many votes from this connection. Try again later.');
    const voter = auth.pseudonym('vote', auth.clientIp(req) + '|' + String(req.headers['user-agent'] || ''), false);
    try {
      await db.insert('project_votes', { project_id: row.id, voter_hash: voter });
    } catch (err) {
      if (err && err.status === 409) return json(res, 200, { ok: true, alreadyVoted: true, upvotes: row.upvotes });
      throw err;
    }
    const upvotes = await db.rpc('increment_project_counter', { p_project: row.id, p_column: 'upvotes', p_by: 1 });
    return json(res, 200, { ok: true, upvotes: Number(upvotes || row.upvotes + 1) });
  }

  if (action === 'comment') {
    const slug = String(body.slug || '');
    const row = await projectRow(slug, false);
    if (!row) return fail(res, 404, 'Project not found.');
    const nickname = core.cleanNickname(body.nickname);
    if (!nickname) return fail(res, 400, 'Choose a display nickname of 2-40 characters (letters, numbers, spaces, . _ -).');
    const message = core.cleanText(body.body, 4000);
    if (message.length < 2) return fail(res, 400, 'Write a comment of at least 2 characters.');
    if ((message.match(/https?:\/\//gi) || []).length > 2) return fail(res, 400, 'Please keep links in a comment to two at most.');
    const kind = ['comment', 'feedback', 'bug', 'feature', 'update'].includes(body.kind) ? body.kind : 'comment';
    if (!(await allow(req, 'comment', s))) return fail(res, 429, 'Too many comments from this connection. Try again later.');
    let parentId = null;
    if (body.parentId) {
      const { rows } = await db.select('project_comments', { select: 'id', where: { id: String(body.parentId), project_id: row.id }, limit: 1 });
      parentId = rows[0] ? rows[0].id : null;
    }
    let modRes;
    try { modRes = await moderation.moderateFields({ body: message, nickname }); }
    catch (err) { return fail(res, err.status || 503, 'Moderation service temporarily unavailable. Please retry shortly.'); }
    const status = (modRes.flagged || s.comment_moderation === 'review') ? 'hidden' : 'published';
    const inserted = await db.insert('project_comments', {
      project_id: row.id, parent_id: parentId, nickname, body: message, kind, status,
    });
    if (status === 'published') await db.rpc('increment_project_counter', { p_project: row.id, p_column: 'comments', p_by: 1 });
    return json(res, 201, {
      ok: true,
      comment: inserted[0] ? { id: inserted[0].id, nickname, body: message, kind, parentId, createdAt: inserted[0].created_at } : null,
      pendingReview: status !== 'published',
    });
  }

  if (action === 'help.submit') {
    const nickname = core.cleanNickname(body.nickname);
    if (!nickname) return fail(res, 400, 'Choose a display nickname of 2-40 characters (letters, numbers, spaces, . _ -).');
    const title = core.cleanText(body.title, 160);
    if (title.length < 3) return fail(res, 400, 'Title must be at least 3 characters.');
    const message = core.cleanText(body.body, 4000);
    if (message.length < 2) return fail(res, 400, 'Write at least 2 characters.');
    if (!(await allow(req, 'comment', s))) return fail(res, 429, 'Too many posts from this connection. Try again later.');
    let modRes;
    try { modRes = await moderation.moderateFields({ title, body: message, nickname }); }
    catch (err) { return fail(res, err.status || 503, 'Moderation service temporarily unavailable. Please retry shortly.'); }
    const helpStatus = modRes.flagged ? 'hidden' : 'published';
    const inserted = await db.insert('help_requests', { nickname, title, body: message, status: helpStatus, upvotes: 0 });
    return json(res, 201, { ok: true, request: inserted[0] ? { id: inserted[0].id, nickname, title, body: message, createdAt: inserted[0].created_at } : null });
  }

  if (action === 'help.vote') {
    const id = String(body.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'Invalid request id.');
    if (!(await allow(req, 'view', s))) return fail(res, 429, 'Too many requests from this connection. Try again shortly.');
    const { rows } = await db.select('help_requests', { select: 'id', where: { id, status: 'published' }, limit: 1 });
    if (!rows[0]) return fail(res, 404, 'Request not found.');
    const next = await db.rpc('increment_help_upvotes', { p_id: id });
    const upvotes = Number(next);
    return json(res, 200, { ok: true, upvotes: Number.isFinite(upvotes) ? upvotes : 0 });
  }

  if (action === 'report') {
    const target = String(body.target || '');
    const reason = String(body.reason || '');
    const details = core.cleanText(body.details, 2000);
    if (!(await allow(req, 'report', s))) return fail(res, 429, 'Too many reports from this connection. Try again later.');
    if (target === 'project') {
      const row = await projectRow(String(body.slug || ''), false);
      if (!row) return fail(res, 404, 'Project not found.');
      if (!['malware', 'stolen', 'spam', 'broken', 'inappropriate', 'other'].includes(reason)) return fail(res, 400, 'Unknown report reason.');
      await db.insert('project_reports', { project_id: row.id, reason, details });
      return json(res, 201, { ok: true, message: 'Report received. A moderator will review it.' });
    }
    if (target === 'comment') {
      const id = String(body.commentId || '');
      const { rows } = await db.select('project_comments', { select: 'id', where: { id }, limit: 1 });
      if (!rows[0]) return fail(res, 404, 'Comment not found.');
      if (!['spam', 'abuse', 'inappropriate', 'other'].includes(reason)) return fail(res, 400, 'Unknown report reason.');
      await db.insert('comment_reports', { comment_id: rows[0].id, reason, details });
      return json(res, 201, { ok: true, message: 'Report received. A moderator will review it.' });
    }
    if (target === 'site') {
      const kind = ['bug', 'feature', 'abuse', 'other'].includes(String(body.kind || 'bug')) ? String(body.kind || 'bug') : 'bug';
      const nickname = core.cleanNickname(body.nickname || 'anonymous') || 'anonymous';
      await db.insert('site_reports', { nickname, kind, details: details || 'No details provided.', status: 'open' });
      return json(res, 201, { ok: true, message: 'Report received. A moderator will review it.' });
    }
    return fail(res, 400, 'Report target must be project, comment or site.');
  }

  if (action === 'submit') return submit(req, res, body, s);
  if (action === 'update') return updateProject(req, res, body, s);
  if (action === 'version') return addVersion(req, res, body, s);
  if (action === 'delete') return removeProject(req, res, body);

  return fail(res, 400, 'Unknown action.');
}

/* --------------------------------------------------------------- writes */

function decodeFiles(input, maxFiles, maxBytes) {
  const list = Array.isArray(input) ? input.slice(0, maxFiles) : [];
  const out = [];
  let total = 0;
  for (const item of list) {
    if (!item || !item.name || !item.data) return { ok: false, error: 'Each attachment needs a name and content.' };
    const buffer = Buffer.from(String(item.data), 'base64');
    const inspected = core.inspectFile(item.name, buffer, { maxBytes });
    if (!inspected.ok) return { ok: false, error: inspected.error };
    total += buffer.length;
    if (total > MAX_UPLOAD_TOTAL) return { ok: false, error: 'The combined upload is larger than this deployment accepts (about 3.6 MB). Publish larger files through a repository link.' };
    out.push({
      name: core.safeFileName(item.name),
      buffer,
      mime: inspected.mime,
      sha256: core.sha256(buffer),
      kind: ['screenshot', 'documentation', 'topology', 'file'].includes(item.kind) ? item.kind : inspected.kind,
      isImage: core.IMAGE_EXT.has(inspected.ext),
    });
  }
  return { ok: true, files: out };
}

async function submit(req, res, body, s) {
  const nickname = core.cleanNickname(body.nickname);
  if (!nickname) return fail(res, 400, 'Choose a display nickname of 2-40 characters (letters, numbers, spaces, . _ -).');
  const title = core.cleanText(body.title, 120);
  if (title.length < 3) return fail(res, 400, 'The project title needs at least 3 characters.');
  const summary = core.cleanText(body.summary, 320);
  const description = core.cleanText(body.description, 40000);
  if (description.length < 20) return fail(res, 400, 'Add a description of at least 20 characters so people know what it does.');
  const version = core.versionString(body.version);
  if (!version) return fail(res, 400, 'Version may only contain letters, numbers, dots, dashes and plus signs.');
  const language = core.LANGUAGES.includes(body.language) ? body.language : 'other';
  const license = core.LICENSES.includes(body.license) ? body.license : 'unspecified';
  const repo = body.repo ? core.validUrl(body.repo) : null;
  if (body.repo && !repo) return fail(res, 400, 'The repository link must be an https URL on GitHub, GitLab, Bitbucket or Codeberg.');

  const categorySlug = String(body.category || '');
  const category = await categoryBySlug(categorySlug);
  if (!category) return fail(res, 400, 'Choose an existing category.');

  if (!(await allow(req, 'upload', s))) return fail(res, 429, 'Too many uploads from this connection. Try again in an hour.');

  const maxFiles = Math.max(1, Math.min(12, Number(s.max_project_files || 8)));
  const maxBytes = Math.max(64 * 1024, Math.min(10 * 1024 * 1024, Number(s.max_upload_bytes || 10 * 1024 * 1024)));
  const decoded = decodeFiles(body.files, maxFiles, maxBytes);
  if (!decoded.ok) return fail(res, 400, decoded.error);
  // Heuristic scan of text payloads for common malware patterns.
  for (const file of decoded.files) {
    if (file.buffer && !file.isImage) {
      const text = file.buffer.toString('utf8');
      const scan = core.scanContent(text);
      if (!scan.ok) {
        return fail(res, 400, 'Upload rejected: the file content triggered a security scan (' + scan.findings[0] + '). If you believe this is a false positive, open an issue on the repository.');
      }
    }
  }
  // Optional VirusTotal hash check (requires VT_API_KEY env var).
  if (process.env.VT_API_KEY) {
    for (const file of decoded.files) {
      const vt = await virusTotalCheck(file.sha256);
      if (vt && vt.malicious > 0) {
        return fail(res, 400, 'Upload rejected: VirusTotal flagged this file (' + vt.malicious + ' engines).');
      }
    }
  }
  if (!decoded.files.length && !repo) {
    return fail(res, 400, 'Attach at least one file, or provide a repository link.');
  }

  const fingerprint = core.contentFingerprint({ title, summary, description, repo_url: repo });
  const existing = await db.select('community_projects', { select: 'slug,status', where: { content_hash: fingerprint }, limit: 1 });
  if (existing.rows[0]) {
    return fail(res, 409, 'This submission already exists. Open the project, or use your editing token to publish a new version.');
  }

  const token = core.generateEditToken();
  let moderationResult;
  try { moderationResult = await moderation.moderateFields({ title, summary, description }); }
  catch (err) { return fail(res, err.status || 503, 'Moderation service temporarily unavailable. Please retry shortly.'); }
  const autoFlagged = Boolean(moderationResult.flagged);
  const initialStatus = (autoFlagged || s.moderation_mode !== 'open') ? 'pending' : 'published';
  const now = new Date().toISOString();
  let slug = '';
  let project = null;
  let runnable = false;

  for (let attempt = 0; attempt < 5 && !project; attempt += 1) {
    slug = core.slugify(title) + '-' + auth.randomToken(4).replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toLowerCase();
    try {
      const rows = await db.insert('community_projects', {
        slug,
        title,
        summary,
        description,
        author_nickname: nickname,
        category_id: category.id,
        language,
        license,
        version,
        repo_url: repo,
        status: initialStatus,
        content_hash: fingerprint,
        edit_token_hash: token.hash,
        published_at: initialStatus === 'published' ? now : null,
        moderation_note: autoFlagged ? ('Auto-moderation flagged: ' + (moderationResult.categories || []).join(', ')) : null,
      });
      project = rows[0];
    } catch (err) {
      if (!(err && err.status === 409)) throw err;
    }
  }
  if (!project) return fail(res, 503, 'Could not allocate a project URL. Please try again.');

  const storedPaths = [];
  try {
    for (const file of decoded.files) {
      const path = 'projects/' + project.id + '/' + file.sha256.slice(0, 8) + '-' + file.name;
      await db.upload(path, file.buffer, file.mime);
      storedPaths.push(path);
      await db.insert('project_files', {
        project_id: project.id,
        kind: file.isImage ? 'screenshot' : file.kind,
        file_name: file.name,
        storage_path: path,
        mime: file.mime,
        size_bytes: file.buffer.length,
        sha256: file.sha256,
      });
    }

    const tags = core.normalizeTags(body.tags);
    for (const tag of tags) {
      await db.insert('community_tags', { slug: tag, label: tag.replace(/-/g, ' ') }, { returning: false }).catch(() => {});
      const { rows } = await db.select('community_tags', { select: 'id', where: { slug: tag }, limit: 1 });
      if (rows[0]) await db.insert('project_tags', { project_id: project.id, tag_id: rows[0].id }, { returning: false }).catch(() => {});
    }

    const thumbnail = decoded.files.find((f) => f.isImage);
    if (thumbnail) {
      const path = storedPaths[decoded.files.indexOf(thumbnail)];
      await db.update('community_projects', { id: project.id }, { thumbnail_path: path });
    }

    await db.insert('project_versions', {
      project_id: project.id,
      version,
      changelog: core.cleanText(body.changelog, 20000) || 'Initial release.',
    }, { returning: false });

    runnable = Boolean(await enableRuntimeIfApp(project.id));

    await db.insert('admin_audit_logs', {
      action: 'hub.submit',
      target_type: 'project',
      target_id: project.id,
      detail: { nickname, files: decoded.files.length, status: initialStatus },
    }, { returning: false }).catch(() => {});
  } catch (err) {
    // Roll back partial writes so a failed submission leaves nothing behind.
    await db.remove('community_projects', { id: project.id }).catch(() => {});
    if (storedPaths.length) await db.removeObjects(storedPaths).catch(() => {});
    throw err;
  }

  return json(res, 201, {
    ok: true,
    slug,
    status: initialStatus,
    runnable,
    editToken: token.token,
    message: initialStatus === 'published'
      ? 'Published. Keep the editing token safe; it is shown only once.'
      : 'Submitted for review. Keep the editing token safe; it is shown only once.',
  });
}

async function ownedProject(slug, token) {
  const row = await projectRow(slug, true);
  if (!row) return { error: [404, 'Project not found.'] };
  if (!core.verifyEditToken(token, row.edit_token_hash)) return { error: [403, 'That editing token does not match this project.'] };
  return { row };
}

async function updateProject(req, res, body, s) {
  const found = await ownedProject(String(body.slug || ''), String(body.token || ''));
  if (found.error) return fail(res, found.error[0], found.error[1]);
  const row = found.row;
  const patch = {};
  if (body.title !== undefined) {
    const title = core.cleanText(body.title, 120);
    if (title.length < 3) return fail(res, 400, 'The title needs at least 3 characters.');
    patch.title = title;
  }
  if (body.summary !== undefined) patch.summary = core.cleanText(body.summary, 320);
  if (body.description !== undefined) {
    const description = core.cleanText(body.description, 40000);
    if (description.length < 20) return fail(res, 400, 'The description needs at least 20 characters.');
    patch.description = description;
  }
  if (body.version !== undefined) {
    const version = core.versionString(body.version);
    if (!version) return fail(res, 400, 'Invalid version string.');
    patch.version = version;
  }
  if (body.language !== undefined && core.LANGUAGES.includes(body.language)) patch.language = body.language;
  if (body.license !== undefined && core.LICENSES.includes(body.license)) patch.license = body.license;
  if (body.repo !== undefined) {
    const repo = body.repo ? core.validUrl(body.repo) : null;
    if (body.repo && !repo) return fail(res, 400, 'Invalid repository link.');
    patch.repo_url = repo;
  }
  if (body.category !== undefined) {
    const category = await categoryBySlug(String(body.category));
    if (!category) return fail(res, 400, 'Unknown category.');
    patch.category_id = category.id;
  }

  const decoded = body.files ? decodeFiles(body.files, 8, Number(s.max_upload_bytes || 10485760)) : { ok: true, files: [] };
  if (!decoded.ok) return fail(res, 400, decoded.error);
  for (const file of decoded.files) {
    if (file.buffer && !file.isImage) {
      const scan = core.scanContent(file.buffer.toString('utf8'));
      if (!scan.ok) return fail(res, 400, 'Upload rejected: ' + scan.findings[0]);
    }
  }

  for (const file of decoded.files) {
    const path = 'projects/' + row.id + '/' + file.sha256.slice(0, 8) + '-' + file.name;
    await db.upload(path, file.buffer, file.mime);
    await db.insert('project_files', {
      project_id: row.id,
      kind: file.isImage ? 'screenshot' : file.kind,
      file_name: file.name,
      storage_path: path,
      mime: file.mime,
      size_bytes: file.buffer.length,
      sha256: file.sha256,
    });
  }

  if (Object.keys(patch).length) await db.update('community_projects', { id: row.id }, patch);
  if (decoded.files.length) await enableRuntimeIfApp(row.id);
  if (body.changelog) {
    await db.insert('project_versions', {
      project_id: row.id,
      version: patch.version || row.version,
      changelog: core.cleanText(body.changelog, 20000),
    }, { returning: false });
  }
  return json(res, 200, { ok: true, slug: row.slug, filesAdded: decoded.files.length });
}

async function addVersion(req, res, body) {
  const found = await ownedProject(String(body.slug || ''), String(body.token || ''));
  if (found.error) return fail(res, found.error[0], found.error[1]);
  const version = core.versionString(body.version);
  if (!version) return fail(res, 400, 'Invalid version string.');
  const changelog = core.cleanText(body.changelog, 20000);
  await db.insert('project_versions', { project_id: found.row.id, version, changelog }, { returning: false });
  await db.update('community_projects', { id: found.row.id }, { version });
  return json(res, 200, { ok: true, version });
}

async function removeProject(req, res, body) {
  const found = await ownedProject(String(body.slug || ''), String(body.token || ''));
  if (found.error) return fail(res, found.error[0], found.error[1]);
  const files = await projectFiles(found.row.id);
  if (files.length) await db.removeObjects(files.map((f) => f.storage_path)).catch(() => {});
  await db.remove('project_files', { project_id: found.row.id });
  await db.update('community_projects', { id: found.row.id }, {
    status: 'removed',
    removed_at: new Date().toISOString(),
    thumbnail_path: null,
  });
  return json(res, 200, { ok: true, removed: true });
}

/* ---------------------------------------------------------------- export */

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  if (!db.configured()) {
    return fail(res, 503, 'The community HUB is not configured on this deployment yet (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  }
  try {
    if (req.method === 'GET') return await handleGet(req, res);
    const body = await readJson(req, MAX_BODY);
    return await handlePost(req, res, body);
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:hub]', err && err.message);
    return fail(res, status, status >= 500 ? 'The community service hit an unexpected error. Please retry.' : err.message);
  }
};
