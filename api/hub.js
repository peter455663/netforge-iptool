'use strict';

/* NETFORGE COMMUNITY — Reddit-style feed API. Anonymous by design: no accounts,
   no cookies. A post is a title, some text, an optional https link and an
   optional image. Every write is validated here, rate limited in Postgres and
   stored with the service-role key. */

const { json, fail, guard, query: qs, readJsonBody } = require('../lib/http');
const db = require('../lib/db');
const core = require('../lib/hub-core');
const auth = require('../lib/auth');
const moderation = require('../lib/moderation');
const block = require('../lib/ipblock');
const wordfilter = require('../lib/wordfilter');
const scan = require('../lib/scan');
const communityGuard = require('../lib/community-guard');
const seclog = require('../lib/seclog');
const botGuard = require('../lib/bot-guard');
const spam = require('../lib/spam');
const threatIntel = require('../lib/threat-intel');
const risk = require('../lib/risk');
const lockdown = require('../lib/lockdown');
const securityConfig = require('../lib/security-config');

const MAX_BODY = 6 * 1024 * 1024;          // Vercel caps request bodies around 4.5 MB
const MAX_IMAGE_BYTES = 2_500_000;         // 2.5 MB before base64 encoding
const PAGE_SIZE = 15;

const SORT_ORDER = {
  newest: 'published_at.desc.nullslast,created_at.desc',
  top: 'upvotes.desc,created_at.desc',
  discussed: 'comments.desc,created_at.desc',
};

/* ---------------------------------------------------------------- helpers */

function pageParams(params) {
  const n = Math.max(1, Math.min(200, Number(params.get('page') || 1) || 1));
  const limit = Math.max(1, Math.min(50, Number(params.get('limit') || PAGE_SIZE) || PAGE_SIZE));
  return { limit, offset: (n - 1) * limit, page: n };
}

function searchTerm(raw) {
  return String(raw || '')
    .replace(/[,()*"'\\%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

async function allow(req, kind) {
  const limit = await securityConfig.limitFor(kind);
  const key = auth.pseudonym(kind, auth.clientIp(req) + '|' + String(req.headers['user-agent'] || ''), false);
  return auth.consumeLimit(db, 'hub-' + kind, key, limit.window_seconds, limit.max);
}

/** Absolute-in-app URL of the attached image, or null. */
function imageUrl(row) {
  return row && row.thumbnail_path
    ? '/api/hub?action=image&path=' + encodeURIComponent(row.thumbnail_path)
    : null;
}

function cardOf(row) {
  const body = String(row.description || '');
  return {
    slug: row.slug,
    title: row.title,
    excerpt: body.length > 260 ? body.slice(0, 260).trim() + '…' : body,
    author: row.author_nickname,
    featured: Boolean(row.featured),
    upvotes: Number(row.upvotes || 0),
    comments: Number(row.comments || 0),
    createdAt: row.published_at || row.created_at,
    image: imageUrl(row),
    link: row.repo_url || null,
  };
}

let cachedCategoryId = null;

/** Posts need a category because the table requires one. Reuse the first one. */
async function defaultCategoryId() {
  if (cachedCategoryId) return cachedCategoryId;
  const { rows } = await db.select('community_categories', { select: 'id', order: 'sort_order.asc', limit: 1 });
  if (rows[0]) {
    cachedCategoryId = rows[0].id;
    return cachedCategoryId;
  }
  try {
    const created = await db.insert('community_categories', {
      slug: 'general',
      name: 'General',
      description: 'Community posts',
      sort_order: 100,
    });
    cachedCategoryId = created[0] ? created[0].id : null;
  } catch (_) {
    cachedCategoryId = null;
  }
  if (!cachedCategoryId) {
    const again = await db.select('community_categories', { select: 'id', order: 'sort_order.asc', limit: 1 });
    cachedCategoryId = again.rows[0] ? again.rows[0].id : null;
  }
  if (!cachedCategoryId) throw Object.assign(new Error('The community feed has no category to post into.'), { status: 503 });
  return cachedCategoryId;
}

/* One account per device, and a small cap per network address. The browser
   keeps a random device id in an HttpOnly cookie and the server stores only its
   SHA-256; the IP address is likewise kept only as a salted hash. The device
   cookie alone let a private window start over with a new identity, so one
   address can claim at most MAX_ACCOUNTS_PER_IP nicknames. The cap is a few
   rather than one because homes, offices and mobile carriers share addresses.
   A browser that refuses the cookie is bound by the address instead. */

const DEVICE_COOKIE = 'nf_device';
const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;

function readDeviceId(req) {
  const header = String((req.headers && req.headers.cookie) || '');
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() !== DEVICE_COOKIE) continue;
    let value = '';
    try { value = decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { value = ''; }
    if (DEVICE_ID.test(value)) return value;
  }
  return '';
}

/** Returns the device id, issuing a cookie the first time this browser writes. */
function issueDeviceId(req, res) {
  const existing = readDeviceId(req);
  if (existing) return existing;
  const id = auth.randomToken(24);
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  const secure = proto === 'https' || Boolean(req.socket && req.socket.encrypted);
  res.setHeader('Set-Cookie', DEVICE_COOKIE + '=' + id + '; Path=/; Max-Age=63072000; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : ''));
  return id;
}

async function deviceAccount(deviceId) {
  if (!deviceId) return { key: '', nickname: '' };
  const key = 'device:' + auth.sha256(deviceId);
  const { rows } = await db.select('platform_settings', { select: 'key,value', where: { key }, limit: 1 });
  const value = rows[0] && rows[0].value ? rows[0].value : null;
  return { key, nickname: value ? String(value.nickname || '') : '' };
}

const IP_ACCOUNT_PREFIX = 'ipacct:';
const MAX_ACCOUNTS_PER_IP = 3;

/** Private, loopback and link-local addresses are not identities. */
function usableIp(ip) {
  const value = String(ip || '').trim();
  if (!value || value === 'unknown' || value.length > 64) return '';
  if (value === '::1' || value === '::' || value === '0.0.0.0') return '';
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(value)) return '';
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(value)) return '';
  if (/^::ffff:(127\.|10\.|192\.168\.)/i.test(value)) return '';
  if (/^(f[cd]|fe80)/i.test(value)) return '';
  return value;
}

/**
 * Nicknames already claimed from this address, oldest first. One row per
 * (address, nickname), so two requests cannot overwrite each other's name.
 * The key prefix also matches the single-account row the first version wrote.
 */
async function ipAccounts(req) {
  const ip = usableIp(auth.clientIp(req));
  if (!ip) return { prefix: '', nicknames: [] };
  const prefix = IP_ACCOUNT_PREFIX + auth.pseudonym('ipacct', ip, false);
  const { rows } = await db.select('platform_settings', {
    select: 'key,value',
    where: { key: { op: 'like', value: prefix + '%' } },
    limit: MAX_ACCOUNTS_PER_IP + 5,
  });
  const found = rows
    .map((row) => ({
      nickname: row.value ? String(row.value.nickname || '') : '',
      createdAt: row.value && row.value.createdAt ? String(row.value.createdAt) : '',
    }))
    .filter((entry) => entry.nickname)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  return { prefix, nicknames: found.map((entry) => entry.nickname) };
}

async function claimIp(req, nickname) {
  const found = await ipAccounts(req);
  if (!found.prefix) return { ok: true, registeredAs: nickname, unbound: true };
  const lower = nickname.toLowerCase();
  const has = (list) => list.some((name) => name.toLowerCase() === lower);
  if (has(found.nicknames)) return { ok: true, registeredAs: nickname };
  if (found.nicknames.length >= MAX_ACCOUNTS_PER_IP) {
    return { ok: false, full: true, names: found.nicknames.slice(0, MAX_ACCOUNTS_PER_IP) };
  }

  const key = found.prefix + ':' + auth.sha256(lower).slice(0, 16);
  try {
    await db.insert('platform_settings', {
      key,
      value: { nickname, createdAt: new Date().toISOString() },
    });
  } catch (err) {
    if (!(err && err.status === 409)) throw err;
  }

  // Two requests racing for the last slot must not both win.
  const after = await ipAccounts(req);
  const keep = after.nicknames.slice(0, MAX_ACCOUNTS_PER_IP);
  if (!has(keep)) {
    await db.remove('platform_settings', { key }).catch(() => {});
    return { ok: false, full: true, names: keep };
  }
  return { ok: true, registeredAs: nickname };
}

/**
 * Binds the nickname to this browser and this network address. A device keeps
 * exactly one nickname; an address may hold up to MAX_ACCOUNTS_PER_IP.
 */
async function bindIdentity(req, res, nickname, verb) {
  const deviceId = issueDeviceId(req, res);
  const device = await deviceAccount(deviceId);
  const ip = await ipAccounts(req);
  const verbText = verb || 'Post';
  const suffix = ' ' + verbText + ' with one of those nicknames.';

  if (device.nickname && device.nickname.toLowerCase() !== nickname.toLowerCase()) {
    return { ok: false, message: 'This device is already registered as "' + device.nickname + '". ' + verbText + ' with that nickname — one account per device.' };
  }
  if (ip.nicknames.length >= MAX_ACCOUNTS_PER_IP
      && !ip.nicknames.some((name) => name.toLowerCase() === nickname.toLowerCase())) {
    return {
      ok: false,
      message: 'This network already has ' + MAX_ACCOUNTS_PER_IP + ' accounts (' +
        ip.nicknames.slice(0, MAX_ACCOUNTS_PER_IP).map((name) => '"' + name + '"').join(', ') +
        ').' + suffix,
    };
  }
  if (!device.nickname) {
    const claim = await claimDevice(deviceId, nickname);
    if (!claim.ok) {
      return { ok: false, message: 'This device is already registered as "' + claim.registeredAs + '". ' + verbText + ' with that nickname — one account per device.' };
    }
  }
  const claim = await claimIp(req, nickname);
  if (!claim.ok) {
    const names = (claim.names || []).map((name) => '"' + name + '"').join(', ');
    return {
      ok: false,
      message: 'This network already has ' + MAX_ACCOUNTS_PER_IP + ' accounts (' + names + ').' + suffix,
    };
  }
  return { ok: true };
}

async function claimDevice(deviceId, nickname) {
  const found = await deviceAccount(deviceId);
  if (!found.key) return { ok: true, registeredAs: nickname, unbound: true };
  if (found.nickname) {
    return { ok: found.nickname.toLowerCase() === nickname.toLowerCase(), registeredAs: found.nickname };
  }
  try {
    await db.insert('platform_settings', {
      key: found.key,
      value: { nickname, createdAt: new Date().toISOString() },
    });
    return { ok: true, registeredAs: nickname };
  } catch (err) {
    if (!(err && err.status === 409)) throw err;
    const again = await deviceAccount(deviceId);
    return {
      ok: !again.nickname || again.nickname.toLowerCase() === nickname.toLowerCase(),
      registeredAs: again.nickname,
    };
  }
}

function cleanLink(raw) {
  if (!raw) return null;
  let url;
  try { url = new URL(String(raw).trim()); } catch (_) { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const text = url.toString();
  if (text.length > 500) return null;
  return text;
}

/* -------------------------------------------------------------------- GET */

async function sendImage(req, res, params) {
  const path = String(params.get('path') || '');
  if (!path || path.length > 300 || path.includes('..') || path.includes('\\')) {
    return fail(res, 400, 'Invalid image path.');
  }
  if (!/^(posts|projects)\//.test(path)) return fail(res, 400, 'Invalid image path.');
  if (!(await allow(req, 'view'))) return fail(res, 429, 'Too many requests from this connection. Try again shortly.');

  const { rows } = await db.select('project_files', {
    select: 'id,project_id,kind,mime,storage_path',
    where: { storage_path: path },
    limit: 1,
  });
  const file = rows[0];
  if (!file || file.kind !== 'screenshot') return fail(res, 404, 'Image not found.');

  const { rows: projectRows } = await db.select('community_projects', {
    select: 'id,status',
    where: { id: file.project_id },
    limit: 1,
  });
  const project = projectRows[0];
  if (!project || project.status !== 'published') return fail(res, 404, 'Image not found.');

  const buffer = await db.download(file.storage_path);
  res.statusCode = 200;
  res.setHeader('Content-Type', /^image\//.test(String(file.mime)) ? file.mime : 'application/octet-stream');
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
}

async function handleGet(req, res) {
  const params = qs(req);
  const action = String(params.get('action') || 'feed');

  if (action === 'image') return sendImage(req, res, params);

  if (action === 'post') {
    const slug = String(params.get('slug') || '');
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return fail(res, 400, 'Invalid post id.');
    const { rows } = await db.select('community_projects', {
      where: { slug, status: 'published' },
      limit: 1,
    });
    const row = rows[0];
    if (!row) return fail(res, 404, 'That post was not found.');
    const comments = await db.select('project_comments', {
      select: 'id,nickname,body,created_at',
      where: { project_id: row.id, status: 'published' },
      order: 'created_at.asc',
      limit: 200,
    });
    return json(res, 200, {
      ok: true,
      post: Object.assign(cardOf(row), { body: row.description || '' }),
      comments: comments.rows.map((c) => ({
        id: c.id,
        nickname: c.nickname,
        body: c.body,
        createdAt: c.created_at,
      })),
    }, { cache: 10 });
  }

  if (action === 'stats') {
    const [posts, comments] = await Promise.all([
      db.select('community_projects', { select: 'id', where: { status: 'published' }, limit: 1 }),
      db.select('project_comments', { select: 'id', where: { status: 'published' }, limit: 1 }),
    ]);
    return json(res, 200, {
      ok: true,
      stats: { posts: posts.count || 0, comments: comments.count || 0 },
    }, { cache: 60 });
  }

  // feed (default)
  const p = pageParams(params);
  const sortParam = String(params.get('sort') || 'newest');
  const sort = SORT_ORDER[sortParam] ? sortParam : 'newest';
  const query = {
    select: 'id,slug,title,description,author_nickname,repo_url,thumbnail_path,featured,upvotes,comments,created_at,published_at',
    where: { status: 'published' },
    /* pinned (featured) posts always come first, then the chosen sort */
    order: 'featured.desc.nullslast,' + SORT_ORDER[sort],
    limit: p.limit,
    offset: p.offset,
  };
  const q = searchTerm(params.get('q'));
  if (q) {
    const pattern = '*' + q + '*';
    query.or = '(title.ilike.' + pattern + ',description.ilike.' + pattern + ',author_nickname.ilike.' + pattern + ')';
  }

  const { rows, count } = await db.select('community_projects', query);
  return json(res, 200, {
    ok: true,
    posts: rows.map(cardOf),
    total: count || rows.length,
    page: p.page,
    limit: p.limit,
    sort,
    query: q,
  }, { cache: 15 });
}

/* ------------------------------------------------------------------- POST */

async function createPost(req, res, body) {
  const nickname = core.cleanNickname(body.nickname);
  if (!nickname) return fail(res, 400, 'Choose a display nickname of 2-40 characters (letters, numbers, spaces, . _ -).');
  const title = core.cleanText(body.title, 120);
  if (title.length < 3) return fail(res, 400, 'The title needs at least 3 characters.');
  const text = core.cleanText(body.body, 10000);
  if (text.length < 2) return fail(res, 400, 'Write at least 2 characters.');
  const link = body.link ? cleanLink(body.link) : null;
  if (body.link && !link) return fail(res, 400, 'The link must be a valid https URL.');

  /* Abuse analysis: injection and a link on a malicious feed are refused, an
     exact duplicate or a posting burst is refused, and a moderately suspicious
     submission goes to review instead of the public feed. */
  const bot = botGuard.analyze(req);
  const content = await spam.analyze({ kind: 'post', title, body: text, nickname, link, req });
  if (content.blocked) {
    await seclog.record({
      category: 'community',
      type: content.primary,
      severity: content.injection || content.malicious.length ? 'high' : 'medium',
      action: 'blocked',
      client: bot.client,
      detail: content.summary,
    }, req);
    await risk.strike(req, content.primary, 15);
    res.setHeader('Retry-After', '600');
    return fail(res, content.duplicate ? 409 : 429, content.message, { blocked: true });
  }

  const claim = await bindIdentity(req, res, nickname, 'Post');
  if (!claim.ok) return fail(res, 409, claim.message);

  let image = null;
  if (body.image && body.image.data) {
    const name = String(body.image.name || 'image');
    const buffer = Buffer.from(String(body.image.data), 'base64');
    if (!buffer.length) return fail(res, 400, 'The attached image is empty.');
    const inspected = core.inspectFile(name, buffer, { maxBytes: MAX_IMAGE_BYTES });
    if (!inspected.ok) return fail(res, 400, inspected.error);
    if (!core.IMAGE_EXT.has(inspected.ext)) return fail(res, 400, 'Only PNG, JPEG, WebP or GIF images can be attached.');
    image = {
      name: core.safeFileName(name),
      buffer,
      mime: inspected.mime,
      sha256: core.sha256(buffer),
    };
  }

  if (!(await allow(req, 'upload'))) {
    await seclog.record({ category: 'api', type: 'rate-limit-post', severity: 'low', action: 'rate-limited', client: bot.client }, req);
    await risk.strike(req, 'rate-limit', 10);
    return fail(res, 429, 'Too many posts from this connection. Try again in an hour.', { rateLimited: true });
  }

  let scanResult = null;
  if (image) {
    scanResult = await scan.scan(image.buffer, image.name, image.mime);
    if (scanResult.verdict === 'infected') {
      return fail(res, 400, 'The attached image failed the virus scan (' + scanResult.detail + ') and was not posted. Scan your computer and try again.');
    }
  }

  let flagged = false;
  try {
    const result = await moderation.moderateFields({ title, body: text, nickname });
    flagged = Boolean(result.flagged);
  } catch (err) {
    return fail(res, err.status || 503, 'Moderation service temporarily unavailable. Please retry shortly.');
  }
  let bannedWords = [];
  try { bannedWords = await wordfilter.hits([title, text, nickname, link].join(' ')); } catch (_) { bannedWords = []; }
  if (bannedWords.length) flagged = true;
  if (content.review) flagged = true;
  // A file we could not scan must not be published unseen.
  const unscanned = Boolean(image && scanResult && scanResult.configured && scanResult.verdict === 'unknown');
  if (unscanned) flagged = true;
  const status = flagged ? 'pending' : 'published';
  const now = new Date().toISOString();

  let project = null;
  for (let attempt = 0; attempt < 5 && !project; attempt += 1) {
    const slug = core.slugify(title) + '-' +
      auth.randomToken(3).replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toLowerCase();
    try {
      const rows = await db.insert('community_projects', {
        slug,
        title,
        summary: text.slice(0, 320),
        description: text,
        author_nickname: nickname,
        category_id: await defaultCategoryId(),
        language: 'other',
        license: 'unspecified',
        version: '1.0.0',
        repo_url: link,
        status,
        published_at: status === 'published' ? now : null,
        moderation_note: bannedWords.length
          ? 'Banned word in the post: ' + bannedWords.join(', ').slice(0, 120)
          : (content.review
            ? 'Security review: ' + content.summary.slice(0, 120)
            : (unscanned
              ? 'Attachment not published yet: virus scan incomplete — ' + String(scanResult.detail || '').slice(0, 100)
              : (flagged ? 'Auto-moderation flagged this post.' : null))),
      });
      project = rows[0];
    } catch (err) {
      if (!(err && err.status === 409)) throw err;
    }
  }
  if (!project) return fail(res, 503, 'Could not publish the post. Please try again.');

  let storedPath = null;
  try {
    if (image) {
      const ready = await db.ensureBucket();
      if (!ready) {
        throw Object.assign(new Error('Image storage is not available in the Supabase project (the "' + db.BUCKET + '" bucket could not be created).'), { status: 503 });
      }
      const path = 'posts/' + project.id + '/' + image.sha256.slice(0, 8) + '-' + image.name;
      await db.upload(path, image.buffer, image.mime);
      storedPath = path;
      await db.insert('project_files', {
        project_id: project.id,
        kind: 'screenshot',
        file_name: image.name,
        storage_path: path,
        mime: image.mime,
        size_bytes: image.buffer.length,
        sha256: image.sha256,
      });
      await db.update('community_projects', { id: project.id }, { thumbnail_path: path });
    }
  } catch (err) {
    // Roll back so a failed upload leaves nothing half-posted behind.
    await db.remove('community_projects', { id: project.id }).catch(() => {});
    if (storedPath) await db.removeObjects([storedPath]).catch(() => {});
    throw err;
  }

  await spam.remember(content.hash, 'post', nickname);
  await seclog.record({
    category: 'community',
    type: status === 'published' ? 'post-published' : 'post-flagged',
    severity: content.review ? 'medium' : 'info',
    action: content.review ? 'flagged' : 'allowed',
    client: bot.client,
    detail: content.summary,
  }, req);

  return json(res, 201, {
    ok: true,
    slug: project.slug,
    status,
    message: status === 'published' ? 'Posted.' : 'Posted. It is waiting for review.',
  });
}

async function createComment(req, res, body) {
  const slug = String(body.slug || '');
  const { rows } = await db.select('community_projects', {
    select: 'id,slug,comments',
    where: { slug, status: 'published' },
    limit: 1,
  });
  const post = rows[0];
  if (!post) return fail(res, 404, 'Post not found.');

  const nickname = core.cleanNickname(body.nickname);
  if (!nickname) return fail(res, 400, 'Choose a display nickname of 2-40 characters (letters, numbers, spaces, . _ -).');
  const text = core.cleanText(body.body, 2000);
  if (text.length < 2) return fail(res, 400, 'Write at least 2 characters.');

  const bot = botGuard.analyze(req);
  const content = await spam.analyze({ kind: 'comment', title: '', body: text, nickname, link: '', req });
  if (content.blocked) {
    await seclog.record({
      category: 'community',
      type: content.primary,
      severity: content.injection || content.malicious.length ? 'high' : 'medium',
      action: 'blocked',
      client: bot.client,
      detail: content.summary,
    }, req);
    await risk.strike(req, content.primary, 15);
    res.setHeader('Retry-After', '600');
    return fail(res, content.duplicate ? 409 : 429, content.message, { blocked: true });
  }

  const claim = await bindIdentity(req, res, nickname, 'Comment');
  if (!claim.ok) return fail(res, 409, claim.message);
  if (!(await allow(req, 'comment'))) {
    await seclog.record({ category: 'api', type: 'rate-limit-comment', severity: 'low', action: 'rate-limited', client: bot.client }, req);
    await risk.strike(req, 'rate-limit', 10);
    return fail(res, 429, 'Too many comments from this connection. Try again later.', { rateLimited: true });
  }

  let flagged = false;
  try {
    const result = await moderation.moderateFields({ body: text, nickname });
    flagged = Boolean(result.flagged);
  } catch (err) {
    return fail(res, err.status || 503, 'Moderation service temporarily unavailable. Please retry shortly.');
  }
  try {
    if ((await wordfilter.hits(text + ' ' + nickname)).length) flagged = true;
  } catch (_) { /* the word filter must never block a comment */ }
  if (content.review) flagged = true;
  const status = flagged ? 'hidden' : 'published';
  await db.insert('project_comments', {
    project_id: post.id,
    parent_id: null,
    nickname,
    body: text,
    kind: 'comment',
    status,
  });
  if (status === 'published') {
    await db.rpc('increment_project_counter', { p_project: post.id, p_column: 'comments', p_by: 1 });
  }
  await spam.remember(content.hash, 'comment', nickname);
  await seclog.record({
    category: 'community',
    type: status === 'published' ? 'comment-published' : 'comment-flagged',
    severity: content.review ? 'medium' : 'info',
    action: content.review ? 'flagged' : 'allowed',
    client: bot.client,
    detail: content.summary,
  }, req);
  return json(res, 201, { ok: true, pendingReview: status !== 'published' });
}

async function vote(req, res, body) {
  const slug = String(body.slug || '');
  const { rows } = await db.select('community_projects', {
    select: 'id,slug,upvotes',
    where: { slug, status: 'published' },
    limit: 1,
  });
  const post = rows[0];
  if (!post) return fail(res, 404, 'Post not found.');
  if (!(await allow(req, 'vote'))) return fail(res, 429, 'Too many votes from this connection. Try again later.');

  // Vote dedupe follows the browser, not the network, so a shared IP still gets one vote each.
  const voter = auth.pseudonym('vote', readDeviceId(req) || (auth.clientIp(req) + '|' + String(req.headers['user-agent'] || '')), false);
  try {
    await db.insert('project_votes', { project_id: post.id, voter_hash: voter });
  } catch (err) {
    if (err && err.status === 409) {
      return json(res, 200, { ok: true, alreadyVoted: true, upvotes: Number(post.upvotes || 0) });
    }
    throw err;
  }
  const upvotes = await db.rpc('increment_project_counter', { p_project: post.id, p_column: 'upvotes', p_by: 1 });
  return json(res, 200, { ok: true, upvotes: Number(upvotes || Number(post.upvotes || 0) + 1) });
}

async function handlePost(req, res, body) {
  const action = String(body.action || '');
  if (action === 'post') return createPost(req, res, body);
  if (action === 'comment') return createComment(req, res, body);
  if (action === 'vote') return vote(req, res, body);
  return fail(res, 400, 'Unknown action.');
}

/* ---------------------------------------------------------------- export */

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET', 'POST'])) return;
  if (!db.configured()) {
    return fail(res, 503, 'The community feed is not configured on this deployment yet (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  }
  try {
    if (await block.blocked(req)) {
      return fail(res, 403, 'Access from this network has been closed by the administrator.');
    }
    /* VPN, proxy and Tor visitors keep the rest of the site; only the community
       section (feed, posts, comments, votes, images) is closed to them. */
    const verdict = await communityGuard.check(req);
    if (verdict.restricted) return communityGuard.deny(req, res, verdict);

    const bot = botGuard.analyze(req);
    risk.touch(req);

    // The emergency switches are independent of every other tool on the site.
    const lock = await lockdown.get();
    if (lock.community) {
      await seclog.record({ category: 'community', type: 'lockdown', severity: 'medium', action: 'blocked', client: bot.client, detail: 'community paused by the administrator' }, req);
      return fail(res, 503, 'The community section is temporarily paused by the administrator. Please try again later.', { locked: true });
    }

    /* Threat feed sets are read from the cache only; an empty or stale feed just
       means no listing, never a blocked visitor. */
    await threatIntel.load(false).catch(() => {});
    const addressThreat = threatIntel.ipListed(block.ipOf(req));
    const assessment = await risk.evaluate(req, { botScore: bot.score, threatListed: addressThreat.listed });
    const gate = await risk.gate(req);
    if (gate.blocked) {
      await seclog.record({
        category: 'api',
        type: 'risk-' + gate.level,
        severity: 'high',
        action: 'blocked',
        client: bot.client,
        detail: (gate.reasons || []).join(','),
      }, req);
      res.setHeader('Retry-After', String(gate.retryAfter || 60));
      return fail(res, 429, 'This connection has been temporarily restricted after unusual activity. Try again shortly.', { restricted: true, retryAfter: gate.retryAfter || 60 });
    }
    if (assessment.level === 'monitor' || assessment.level === 'limit' || assessment.level === 'restrict' || assessment.level === 'block') {
      await seclog.record({
        category: bot.automation ? 'bot' : 'api',
        type: 'risk-' + assessment.level,
        severity: assessment.level === 'block' ? 'high' : (assessment.level === 'monitor' ? 'low' : 'medium'),
        action: assessment.level === 'monitor' ? 'monitored' : 'restricted',
        client: bot.client,
        detail: (assessment.reasons || []).join(','),
      }, req);
    }

    if (req.method === 'GET') return await handleGet(req, res);

    const body = await readJsonBody(req, MAX_BODY);
    const action = String(body.action || '');
    if (lock.posts && action === 'post') {
      return fail(res, 503, 'Posting is temporarily disabled by the administrator.', { locked: true });
    }
    if (lock.comments && action === 'comment') {
      return fail(res, 503, 'Comments are temporarily disabled by the administrator.', { locked: true });
    }
    return await handlePost(req, res, body);
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:hub]', err && err.message);
    return fail(res, status, status >= 500 ? 'The community service hit an unexpected error. Please retry.' : err.message);
  }
};
