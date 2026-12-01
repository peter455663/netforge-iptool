'use strict';

/* NETFORGE HUB — validation, limits and serialisation shared by the public API
   and the admin panel. Pure functions plus thin database helpers. */

const crypto = require('node:crypto');

const LANGUAGES = [
  'python', 'powershell', 'bash', 'javascript', 'typescript', 'html', 'css',
  'json', 'markdown', 'text', 'yaml', 'sql', 'other',
];

const LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0', 'BSD-3-Clause', 'MPL-2.0', 'Unlicense', 'CC-BY-4.0', 'unspecified'];

const SORTS = new Set(['newest', 'upvotes', 'downloads', 'discussed', 'trending']);

const EXTENSIONS = new Set([
  'py', 'ps1', 'psm1', 'sh', 'bash', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'html', 'htm', 'css', 'json', 'md', 'markdown', 'txt', 'yml', 'yaml', 'toml',
  'conf', 'cfg', 'ini', 'xml', 'csv', 'sql', 'env.example', 'pcap.txt',
  'png', 'jpg', 'jpeg', 'webp', 'gif',
]);

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

/* Community apps: a self-contained HTML file that can run inside the site's
   sandbox. Kept small so it is a tool, not a bundled website. */
const RUNTIME_MAX_BYTES = 512 * 1024;
const APP_MIME = /^text\/html\b/i;

const MIME_BY_EXT = {
  py: 'text/x-python', ps1: 'text/plain', psm1: 'text/plain', sh: 'text/x-shellscript',
  bash: 'text/x-shellscript', js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript',
  ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', html: 'text/html', htm: 'text/html',
  css: 'text/css', json: 'application/json', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/plain', conf: 'text/plain',
  cfg: 'text/plain', ini: 'text/plain', xml: 'application/xml', csv: 'text/csv', sql: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
};

const BLOCKED_MAGIC = [
  { sig: Buffer.from([0x4d, 0x5a]), why: 'Windows executable (MZ)' },
  { sig: Buffer.from([0x7f, 0x45, 0x4c, 0x46]), why: 'ELF executable' },
  { sig: Buffer.from([0x50, 0x4b, 0x03, 0x04]), why: 'ZIP archive' },
  { sig: Buffer.from([0x37, 0x7a, 0xbc, 0xaf]), why: '7-Zip archive' },
  { sig: Buffer.from([0x52, 0x61, 0x72, 0x21]), why: 'RAR archive' },
  { sig: Buffer.from([0x1f, 0x8b]), why: 'gzip stream' },
  { sig: Buffer.from([0xca, 0xfe, 0xba, 0xbe]), why: 'Mach-O or Java class' },
  { sig: Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), why: 'Mach-O (big endian)' },
  { sig: Buffer.from([0x25, 0x50, 0x44, 0x46]), why: 'PDF (not accepted here)' },
];

const IMAGE_MAGIC = {
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  jpg: Buffer.from([0xff, 0xd8, 0xff]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff]),
  gif: Buffer.from([0x47, 0x49, 0x46, 0x38]),
  webp: Buffer.from([0x52, 0x49, 0x46, 0x46]),
};

/* Heuristic patterns that are common in malware payloads. Not a substitute for
   a real antivirus engine, but catches obvious download cradles and obfuscation
   tricks that slip past the file-type checks. */
const SUSPICIOUS_PATTERNS = [
  /powershell[^\n]*-enc(odedcommand)?\b/i,
  /IEX\s*\(\s*\(New-Object\s+Net\.WebClient\)/i,
  /Invoke-Expression\s*\(\s*\(New-Object/i,
  /DownloadString\s*\(\s*['"]https?:\/\//i,
  /FromBase64String\s*\(/i,
  /eval\s*\(\s*atob\s*\(/i,
  /document\.write\s*\(\s*unescape\s*\(/i,
  /<script[^>]*src\s*=\s*['"][^'"]*\.(exe|dll|scr|bat|cmd|ps1)['"]/i,
  /cmd\.exe\s*\/c/i,
  /regsvr32\s*\/s\s*\/n\s*\/u\s*\/i:/i,
];

function scanContent(text) {
  if (!text) return { ok: true, findings: [] };
  const findings = [];
  for (const re of SUSPICIOUS_PATTERNS) {
    if (re.test(text)) findings.push(re.source.slice(0, 60));
  }
  return { ok: findings.length === 0, findings };
}

/* ----------------------------------------------------------------- helpers */

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function cleanText(value, max) {
  const s = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  return s.length > max ? s.slice(0, max) : s;
}

function cleanNickname(value) {
  const s = cleanText(value, 40).replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 40) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(s)) return null;
  if (/(.)\1{6,}/.test(s)) return null;                 // aaaaaaa
  if (/\b(admin|administrator|netforge|moderator|mod|system|root|staff)\b/i.test(s)) return null;
  return s;
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'project';
}

function normalizeTags(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(',');
  const out = [];
  for (const raw of list) {
    const slug = slugify(raw).slice(0, 24);
    if (slug.length < 2) continue;
    if (!out.includes(slug)) out.push(slug);
    if (out.length >= 8) break;
  }
  return out;
}

function validUrl(value) {
  if (!value) return null;
  let url;
  try { url = new URL(String(value)); } catch (_) { return null; }
  if (url.protocol !== 'https:') return null;
  if (!['github.com', 'www.github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'].includes(url.hostname)) return null;
  if (url.username || url.password) return null;
  return url.toString().replace(/\/+$/, '');
}

function versionString(value) {
  const s = cleanText(value, 32);
  if (!s) return '1.0.0';
  return /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/.test(s) ? s : null;
}

function extensionOf(name) {
  const clean = String(name || '').toLowerCase().replace(/\\/g, '/').split('/').pop();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return '';
  return clean.slice(dot + 1);
}

function safeFileName(name) {
  const base = String(name || '').replace(/\\/g, '/').split('/').pop() || 'file';
  const cleaned = base
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 90);
  return cleaned || 'file';
}

/**
 * Validates one uploaded file: extension allow-list, magic bytes, size, and
 * text decoding. Nothing is executed; binaries are rejected outright.
 */
function inspectFile(name, buffer, limits) {
  const lim = limits || {};
  const maxBytes = lim.maxBytes || 10 * 1024 * 1024;
  const ext = extensionOf(name);
  if (!EXTENSIONS.has(ext)) return { ok: false, error: 'File type .' + (ext || '?') + ' is not accepted.' };
  if (!buffer || !buffer.length) return { ok: false, error: 'The file is empty.' };
  if (buffer.length > maxBytes) return { ok: false, error: 'Each file must be 10 MB or smaller.' };

  for (const sig of BLOCKED_MAGIC) {
    if (buffer.length >= sig.sig.length && buffer.subarray(0, sig.sig.length).equals(sig.sig)) {
      return { ok: false, error: 'Rejected: ' + sig.why + ' cannot be published. Share a repository link instead.' };
    }
  }

  if (IMAGE_EXT.has(ext)) {
    const magic = IMAGE_MAGIC[ext];
    if (magic && !(buffer.length >= magic.length && buffer.subarray(0, magic.length).equals(magic))) {
      return { ok: false, error: 'The image content does not match its .' + ext + ' extension.' };
    }
    return { ok: true, ext, mime: MIME_BY_EXT[ext] || 'application/octet-stream', kind: 'screenshot' };
  }

  if (buffer.includes(0)) return { ok: false, error: 'Binary content is not accepted in a text file.' };
  const text = buffer.toString('utf8');
  if (text.includes('\uFFFD')) return { ok: false, error: 'The file is not valid UTF-8 text.' };
  if (/(<script[^>]*src=["']?[^"'>]*["']?[^>]*>\s*<\/script>|\beval\s*\(\s*atob\s*\()/i.test(text) && ['html', 'htm'].includes(ext)) {
    return { ok: false, error: 'Inline script loaders are not allowed in HTML uploads.' };
  }

  return { ok: true, ext, mime: MIME_BY_EXT[ext] || 'text/plain', kind: 'file', text };
}

/* ------------------------------------------------------------ rate limits */

const DEFAULT_LIMITS = {
  upload: { window_seconds: 3600, max: 5 },
  comment: { window_seconds: 3600, max: 12 },
  vote: { window_seconds: 3600, max: 60 },
  report: { window_seconds: 3600, max: 10 },
  search: { window_seconds: 60, max: 60 },
  view: { window_seconds: 60, max: 120 },
};

function limitFor(settings, action) {
  const key = action + '_rate_limit';
  const stored = settings && settings[key];
  if (stored && typeof stored === 'object' && stored.max) return stored;
  return DEFAULT_LIMITS[action] || { window_seconds: 3600, max: 20 };
}

/* --------------------------------------------------------- project payload */

function projectCard(row) {
  if (!row) return null;
  const category = row.community_categories || null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    author: row.author_nickname,
    language: row.language,
    license: row.license,
    version: row.version,
    category: category ? { slug: category.slug, name: category.name } : null,
    status: row.status,
    featured: Boolean(row.featured),
    views: Number(row.views || 0),
    downloads: Number(row.downloads || 0),
    upvotes: Number(row.upvotes || 0),
    comments: Number(row.comments || 0),
    thumbnail: row.thumbnail_path ? '/api/hub?action=media&path=' + encodeURIComponent(row.thumbnail_path) : null,
    repo: row.repo_url || null,
    runtimeEnabled: Boolean(row.runtime_enabled),
    createdAt: row.created_at,
    publishedAt: row.published_at,
  };
}

function projectDetail(row, extra) {
  const card = projectCard(row);
  if (!card) return null;
  const e = extra || {};
  return Object.assign(card, {
    description: row.description,
    files: e.files || [],
    suggestions: e.suggestions || [],
    versions: e.versions || [],
    tags: e.tags || [],
    changelog: e.changelog || null,
  });
}

/** The single HTML entry point of a community app, if it can run in the sandbox. */
function appFile(rows) {
  if (!Array.isArray(rows)) return null;
  return rows.find((row) => row
    && row.kind !== 'screenshot'
    && APP_MIME.test(String(row.mime || ''))
    && Number(row.size_bytes || 0) > 0
    && Number(row.size_bytes || 0) <= RUNTIME_MAX_BYTES) || null;
}

function fileEntry(row) {
  return {
    id: row.id,
    name: row.file_name,
    kind: row.kind,
    mime: row.mime,
    size: Number(row.size_bytes || 0),
    url: '/api/hub?action=download&id=' + row.id,
    isImage: row.kind === 'screenshot',
    preview: row.kind === 'screenshot' ? '/api/hub?action=media&path=' + encodeURIComponent(row.storage_path) : null,
  };
}

/* ------------------------------------------------------------- edit token */

function generateEditToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

function verifyEditToken(token, storedHash) {
  if (!token || !storedHash) return false;
  const hash = sha256(String(token));
  const a = Buffer.from(hash);
  const b = Buffer.from(String(storedHash));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Duplicate detection: the same author pushing the same project twice (double
 * submit, retry, copy) should collide even if the attached files differ a little.
 * The file list is deliberately not part of the fingerprint.
 */
function contentFingerprint(payload) {
  const norm = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return sha256([
    norm(payload.title),
    norm(payload.summary),
    norm(payload.description),
    norm(payload.repo_url),
  ].join('|'));
}

module.exports = {
  LANGUAGES,
  LICENSES,
  SORTS,
  EXTENSIONS,
  IMAGE_EXT,
  RUNTIME_MAX_BYTES,
  DEFAULT_LIMITS,
  sha256,
  cleanText,
  cleanNickname,
  slugify,
  normalizeTags,
  validUrl,
  versionString,
  extensionOf,
  safeFileName,
  inspectFile,
  appFile,
  scanContent,
  SUSPICIOUS_PATTERNS,
  limitFor,
  projectCard,
  projectDetail,
  fileEntry,
  generateEditToken,
  verifyEditToken,
  contentFingerprint,
};
