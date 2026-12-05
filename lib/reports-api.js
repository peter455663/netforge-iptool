'use strict';

/* NETFORGE — public issue / idea reports.
   Anyone can send a bug report or a feature idea, optionally with a screenshot.
   A report is stored as a platform_settings row (key report:<uuid>) so it needs
   no extra table and stays private: only the admin console can read it. The
   attached image goes into the private storage bucket and is served exclusively
   through the authenticated admin API. */

const { json, fail, guard, readJsonBody } = require('./http');
const db = require('./db');
const core = require('./hub-core');
const auth = require('./auth');
const scan = require('./scan');

const MAX_BODY = 6 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2_500_000;
const KINDS = new Set(['bug', 'idea', 'abuse', 'other']);

function cleanLine(value, max) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

async function allow(req, kind) {
  const key = auth.pseudonym('site-report', auth.clientIp(req) + '|' + String(req.headers['user-agent'] || ''), true);
  return auth.consumeLimit(db, 'site-report', key, 3600, 5);
}

const AUTO_HIDE_REPORTS = 3;

/** Enough open reports against the same post pulls it back into the review queue. */
async function applyThreshold(page) {
  const match = String(page || '').match(/#post\/([A-Za-z0-9._-]+)/);
  if (!match) return false;
  const slug = decodeURIComponent(match[1]).slice(0, 120);
  const { rows } = await db.select('platform_settings', {
    select: 'key,value',
    where: { key: { op: 'like', value: 'report:%' } },
    limit: 500,
  });
  const open = rows.filter((row) => row.value && row.value.status === 'open' &&
    String(row.value.page || '').includes('#post/' + slug)).length;
  if (open < AUTO_HIDE_REPORTS) return false;
  const { rows: posts } = await db.select('community_projects', {
    select: 'id,slug,status',
    where: { slug },
    limit: 1,
  });
  const post = posts[0];
  if (!post || post.status === 'removed') return false;
  await db.update('community_projects', { id: post.id }, {
    status: 'pending',
    moderation_note: open + ' visitor reports: pulled from the feed for review.',
  });
  return true;
}

async function handlePost(req, res) {
  const body = await readJsonBody(req, MAX_BODY);

  const kind = String(body.kind || 'bug').toLowerCase();
  if (!KINDS.has(kind)) return fail(res, 400, 'Unknown report type.');
  const details = core.cleanText(body.details, 2000);
  if (details.length < 6) return fail(res, 400, 'Please describe the issue in at least 6 characters.');
  const contact = cleanLine(body.contact, 120);
  if (contact && !/^[^@\s]{1,64}@[^@\s]{1,120}\.[A-Za-z]{2,}$/.test(contact) && !/^[@+][A-Za-z0-9_.@+-]{2,60}$/.test(contact)) {
    return fail(res, 400, 'The contact must be an email address or a social handle (for example @name).');
  }
  const page = cleanLine(body.page, 200);
  const nickname = core.cleanNickname(body.nickname) || 'anonymous';

  if (!(await allow(req, 'report'))) {
    return fail(res, 429, 'Too many reports from this connection. Try again in an hour.');
  }

  const id = require('node:crypto').randomUUID();
  const createdAt = new Date().toISOString();
  const value = {
    id,
    kind,
    details,
    contact,
    page,
    nickname,
    status: 'open',
    createdAt,
    imagePath: '',
    imageName: '',
    imageMime: '',
  };

  let imageSaved = false;
  if (body.image && body.image.data) {
    const name = String(body.image.name || 'screenshot');
    const buffer = Buffer.from(String(body.image.data), 'base64');
    if (!buffer.length) return fail(res, 400, 'The attached image is empty.');
    const inspected = core.inspectFile(name, buffer, { maxBytes: MAX_IMAGE_BYTES });
    if (!inspected.ok) return fail(res, 400, inspected.error);
    if (!core.IMAGE_EXT.has(inspected.ext)) return fail(res, 400, 'Only PNG, JPEG, WebP or GIF images can be attached.');
    const scanned = await scan.scan(buffer, name, inspected.mime);
    if (scanned.verdict === 'infected') {
      return fail(res, 400, 'The attached image failed the virus scan (' + scanned.detail + '). Send the report again without the screenshot.');
    }
    // Not stored while the scan is still running: an unchecked file stays out.
    const unscanned = scanned.configured && scanned.verdict === 'unknown';
    if (!unscanned) {
      try {
        const ready = await db.ensureBucket();
        if (!ready) throw Object.assign(new Error('Image storage is not available.'), { status: 503 });
        const safe = core.safeFileName(name);
        const path = 'reports/' + id + '/' + core.sha256(buffer).slice(0, 8) + '-' + safe;
        await db.upload(path, buffer, inspected.mime);
        value.imagePath = path;
        value.imageName = safe;
        value.imageMime = inspected.mime;
        imageSaved = true;
      } catch (err) {
        // Keep the written report; tell the sender the screenshot did not survive.
        imageSaved = false;
      }
    }
  }

  await db.insert('platform_settings', { key: 'report:' + id, value });

  let autoHidden = false;
  if (page) {
    try { autoHidden = await applyThreshold(page); } catch (_) { autoHidden = false; }
  }

  return json(res, 201, {
    ok: true,
    id,
    imageSaved,
    autoHidden,
    message: imageSaved || !body.image
      ? 'Thank you. The report was sent to the administrator.'
      : 'Thank you. The report was sent, but the screenshot could not be stored.',
  });
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['POST'])) return;
  if (!db.configured()) {
    return fail(res, 503, 'The report form is not configured on this deployment yet.');
  }
  try {
    return await handlePost(req, res);
  } catch (err) {
    const status = (err && err.status) || 500;
    if (status >= 500) console.error('[api:reports]', err && err.message);
    return fail(res, status, status >= 500 ? 'The report could not be saved. Please try again.' : err.message);
  }
};
