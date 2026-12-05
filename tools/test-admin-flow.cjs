#!/usr/bin/env node
'use strict';

/* End-to-end check of the admin console API against the local mock database.
   Run: node tools/test-admin-flow.cjs   (dev server + mock must already run) */

const BASE = process.env.ADMIN_BASE || 'http://127.0.0.1:3999';
const MOCK = process.env.MOCK_BASE || 'http://127.0.0.1:54329';
const USER = 'netforgeadmin2026';
const PASS1 = 'AdminTest2026x';
const PASS2 = 'AdminTest2027y';
const PASS3 = 'AdminTest2028z';

const jar = new Map();
let failures = 0;
let passes = 0;

function cookieHeader() {
  return Array.from(jar.entries()).map(([k, v]) => k + '=' + v).join('; ');
}

function storeCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const line of list) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!value) jar.delete(name); else jar.set(name, value);
  }
}

async function call(action, opts) {
  const o = opts || {};
  const url = new URL('/api/admin', BASE);
  if (action) url.searchParams.set('action', action);
  Object.keys(o.params || {}).forEach((key) => url.searchParams.set(key, o.params[key]));
  const headers = { Accept: 'application/json', Origin: BASE };
  if (jar.size) headers.Cookie = cookieHeader();
  const init = { method: o.method || (o.body ? 'POST' : 'GET'), headers, redirect: 'manual' };
  if (o.body) {
    headers['Content-Type'] = 'application/json';
    if (o.csrf) headers['X-CSRF-Token'] = o.csrf;
    init.body = JSON.stringify(o.body);
  }
  const res = await fetch(url.toString(), init);
  storeCookies(res);
  let data = null;
  try { data = await res.json(); } catch (_) { data = null; }
  return { status: res.status, data };
}

function check(name, ok, detail) {
  if (ok) { passes += 1; console.log('PASS  ' + name); }
  else { failures += 1; console.log('FAIL  ' + name + '  ->  ' + JSON.stringify(detail)); }
}

function wordsOf(r) {
  return (r && r.data && Array.isArray(r.data.words)) ? r.data.words : [];
}

(async () => {
  let r;
  try { await fetch(MOCK + '/__reset', { method: 'POST' }); jar.clear(); } catch (_) { /* mock already fresh */ }

  r = await call('session');
  check('fresh session reports setup needed', r.status === 200 && r.data && r.data.needsSetup === true, r);

  r = await call('setup', { body: { username: USER, password: PASS1, confirm: PASS1 } });
  check('setup signs in and shows a recovery code',
    r.status === 200 && r.data.signedIn === true && typeof r.data.csrf === 'string' && r.data.csrf.length > 10
      && /^[A-Z0-9-]{14}$/.test(r.data.recoveryCode || ''), r);

  let csrf = r.data && r.data.csrf;
  r = await call('security', { csrf });
  check('security panel loads with the CSRF token returned by setup', r.status === 200 && Array.isArray(r.data.words), r);

  r = await call('words', { body: { words: ['spamword', 'badword', 'spamword', 'x'] } , csrf });
  check('banned words save with a valid CSRF token',
    r.status === 200 && wordsOf(r).join(',') === 'spamword,badword' && r.data.count === 2, r);

  r = await call('security', { csrf });
  check('saved banned words are read back from the database', wordsOf(r).join(',') === 'spamword,badword', r);

  r = await call('words', { body: { words: ['hackword'] } });
  check('banned words are rejected without a CSRF token', r.status === 403, r);

  r = await call('password', { body: { current: PASS1, next: PASS2 }, csrf });
  check('password change with the correct current password', r.status === 200 && r.data.ok === true, r);

  r = await call('words', { body: { words: ['spamword', 'badword', 'after-password-change'] }, csrf });
  check('banned words still save after a password change', wordsOf(r).includes('after-password-change'), r);

  r = await call('password', { body: { current: 'totally-wrong-pass1', next: PASS3 }, csrf });
  check('password change with a wrong current password is refused', r.status === 401, r);

  r = await call('login', { body: { username: 'nobody-here', password: PASS2 } });
  check('unknown username is reported as such', r.status === 401 && r.data.reason === 'unknown-user', r);

  r = await call('login', { body: { username: USER, password: 'wrong-but-valid-1' } });
  check('a wrong password is reported separately', r.status === 401 && r.data.reason === 'bad-password', r);

  r = await call('logout', { body: {}, csrf });
  check('logout succeeds', r.status === 200 && r.data.signedIn === false, r);

  r = await call('security', { csrf });
  check('a signed-out session cannot read the security panel', r.status === 401, r);

  r = await call('login', { body: { username: USER, password: PASS1 } });
  check('the old password no longer works', r.status === 401 && r.data.reason === 'bad-password', r);

  r = await call('login', { body: { username: USER, password: PASS2 } });
  check('login with the new password signs in and returns the CSRF token',
    r.status === 200 && r.data.signedIn === true && typeof r.data.csrf === 'string' && r.data.csrf.length > 10, r);
  csrf = r.data && r.data.csrf;

  r = await call('words', { body: { words: ['spamword', 'login-session-word'] }, csrf });
  check('banned words save straight after login (no reload needed)', wordsOf(r).includes('login-session-word'), r);

  const before = csrf;
  r = await call('login', { body: { username: USER, password: PASS2 } });
  check('signing in again reuses the open session', r.status === 200 && r.data.signedIn === true, r);
  r = await call('words', { body: { words: ['spamword', 'second-tab-word'] }, csrf: before });
  check('a second sign-in does not invalidate the token the first tab holds', wordsOf(r).includes('second-tab-word'), r);

  r = await call('recovery', { body: {}, csrf });
  check('a fresh recovery code can be issued from the security panel',
    r.status === 200 && /^[A-Z0-9-]{14}$/.test(r.data.recoveryCode || ''), r);
  const recovery = r.data && r.data.recoveryCode;

  r = await call('logout', { body: {}, csrf });
  check('logout before recovery', r.status === 200, r);

  const loose = String(recovery || '').replace(/-/g, '').toLowerCase();
  r = await call('recover', { body: { code: loose, password: PASS3, confirm: PASS3 } });
  check('recovery works with dashes/case removed and without a username',
    r.status === 200 && r.data.signedIn === true && /^[A-Z0-9-]{14}$/.test(r.data.recoveryCode || '')
      && typeof r.data.csrf === 'string' && r.data.csrf.length > 10, r);
  csrf = r.data && r.data.csrf;
  const rotated = r.data && r.data.recoveryCode;

  r = await call('security', { csrf });
  check('recovered session loads the security panel with the new token', r.status === 200 && Array.isArray(r.data.words), r);

  r = await call('words', { body: { words: ['spamword', 'recovered-word'] }, csrf });
  check('banned words save after a recovery reset', wordsOf(r).includes('recovered-word'), r);

  r = await call('recover', { body: { code: recovery, password: PASS1, confirm: PASS1 } });
  check('the used recovery code cannot be reused', r.status === 401, r);

  r = await call('recover', { body: { code: 'AAAA-BBBB-CCCC', password: PASS1, confirm: PASS1 } });
  check('an unknown recovery code is refused', r.status === 401, r);

  r = await call('recover', { body: { code: rotated, password: 'short', confirm: 'short' } });
  check('recovery rejects a weak new password', r.status === 400, r);

  r = await call('login', { body: { username: 'someone-else', password: PASS3 } });
  check('wrong username is still refused', r.status === 401 && r.data.reason === 'unknown-user', r);

  r = await call('login', { body: { username: USER, password: PASS3 } });
  check('the real account still signs in after failed attempts', r.status === 200 && r.data.signedIn === true, r);

  r = await call('session');
  check('session is signed in at the end', r.status === 200 && r.data.signedIn === true, r);
  csrf = r.data && r.data.csrf;

  /* ------------------------------------------------- everything else in the console */

  const dump = await fetch(MOCK + '/__dump').then((x) => x.json()).catch(() => ({}));
  const demo = ((dump.community_projects || [])[0]) || {};
  check('the mock database persisted the banned-word row',
    Boolean(((dump.platform_settings || []).find((row) => row.key === 'moderation:words') || {}).value), dump.platform_settings);

  r = await call('stats', { params: { days: 7 } });
  check('overview statistics load', r.status === 200 && r.data.content && r.data.compare, r.status);

  r = await call('posts', { params: { status: 'published' } });
  check('posts list loads', r.status === 200 && Array.isArray(r.data.posts), r.status);

  r = await call('post', { body: { id: demo.id, op: 'publish' }, csrf });
  check('a post can be approved', r.status === 200, r);

  r = await call('posts', { params: { status: 'published' } });
  check('the approved post shows up as published', (r.data.posts || []).some((p) => p.id === demo.id), r.data.posts);

  r = await call('post', { body: { id: demo.id, op: 'note', note: 'checked by the local test' }, csrf });
  check('a moderator note can be saved', r.status === 200, r);

  r = await call('post', { body: { id: demo.id, op: 'delete' }, csrf });
  check('a post can be moved to the bin', r.status === 200, r);

  r = await call('post', { body: { id: demo.id, op: 'restore' }, csrf });
  check('a post can be restored from the bin', r.status === 200, r);

  r = await call('comments', { params: { status: 'all' } });
  check('comments list loads', r.status === 200 && Array.isArray(r.data.comments), r.status);

  r = await call('reports', { params: { status: 'open' } });
  check('reports list loads', r.status === 200 && Array.isArray(r.data.reports), r.status);

  r = await call('search', { params: { q: 'demo' } });
  check('search returns results', r.status === 200 && Array.isArray(r.data.posts), r.status);

  r = await call('audit', { params: { days: 30 } });
  check('audit log loads', r.status === 200 && Array.isArray(r.data.entries), r.status);

  r = await call('security', { csrf });
  check('security status loads', r.status === 200 && Array.isArray(r.data.sessions), r.status);

  r = await call('system');
  check('system status reaches the database', r.status === 200 && r.data.database && r.data.database.state === 'ok', r);

  for (const kind of ['posts', 'comments', 'reports', 'visits', 'daily', 'audit']) {
    const res = await fetch(new URL('/api/admin?action=export&kind=' + kind, BASE), { headers: { Cookie: cookieHeader() } });
    const text = await res.text();
    check('CSV export: ' + kind, res.status === 200 && /text\/csv/.test(res.headers.get('content-type') || '') && text.split('\r\n').length >= 2, res.status);
  }

  r = await call('unlock', { body: {}, csrf });
  check('the sign-in lockout can be cleared', r.status === 200, r);

  r = await call('sessions', { body: { op: 'revoke-others' }, csrf });
  check('other sessions can be signed out', r.status === 200, r);

  /* A session whose CSRF cookie disappeared must heal itself, not stay stuck. */
  jar.delete('nf_admin_csrf');
  r = await call('session');
  check('a session missing its CSRF cookie is reissued a usable token',
    r.status === 200 && r.data.signedIn === true && typeof r.data.csrf === 'string' && r.data.csrf.length > 10, r);
  r = await call('words', { body: { words: ['spamword', 'recovered-cookie'] }, csrf: r.data.csrf });
  check('saving works again after the token was reissued', wordsOf(r).includes('recovered-cookie'), r);

  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error('TEST CRASH:', err);
  process.exit(2);
});
