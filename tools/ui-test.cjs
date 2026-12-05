#!/usr/bin/env node
'use strict';

/* Drives the real admin console UI (admin.html + admin.js) in jsdom against the
   local dev server and mock database. Development check only; not part of the app.
   Usage: node tools/ui-test.cjs   (jsdom installed outside the repo) */

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.JSDOM_PATH || '/tmp/uitest/node_modules/jsdom');

const APP = path.join(__dirname, '..');
const BASE = 'http://127.0.0.1:3000';
const MOCK = 'http://127.0.0.1:54329';
const USER = 'netforgeadmin2026';
const PASS1 = 'UiTestPass2026a';
const PASS2 = 'UiTestPass2027b';

let passes = 0;
let failures = 0;
const jar = new Map();

function check(name, ok, detail) {
  if (ok) { passes += 1; console.log('PASS  ' + name); }
  else { failures += 1; console.log('FAIL  ' + name + '  ->  ' + String(detail || '').slice(0, 400)); }
}

function cookieHeader() {
  return Array.from(jar.entries()).map(([k, v]) => k + '=' + v).join('; ');
}

function makeFetch() {
  return async function uiFetch(input, init) {
    const opts = Object.assign({}, init || {});
    const headers = new Headers(opts.headers || {});
    if (jar.size) headers.set('cookie', cookieHeader());
    if (opts.body) headers.set('content-type', 'application/json');
    const res = await fetch(String(input), Object.assign({}, opts, { headers, redirect: 'manual' }));
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = line.split(';')[0];
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (!value) jar.delete(name); else jar.set(name, value);
    }
    return res;
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout) {
  const until = Date.now() + (timeout || 8000);
  for (;;) {
    let value = null;
    try { value = fn(); } catch (_) { value = null; }
    if (value) return value;
    if (Date.now() > until) throw new Error('timeout waiting for ' + label);
    await sleep(40);
  }
}

function submit(win, form) {
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
}

async function main() {
  await fetch(MOCK + '/__reset', { method: 'POST' });
  jar.clear();

  const html = fs.readFileSync(path.join(APP, 'admin.html'), 'utf8')
    .replace(/<link[^>]*fonts[^>]*>/g, '')
    .replace(/<script[^>]*admin\.js[^>]*><\/script>/, '');
  const dom = new JSDOM(html, { url: BASE + '/admin', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  win.fetch = makeFetch();
  win.scrollTo = () => {};
  win.eval(fs.readFileSync(path.join(APP, 'admin.js'), 'utf8'));

  const doc = () => win.document;
  const $ = (sel) => doc().querySelector(sel);
  const $$ = (sel) => Array.from(doc().querySelectorAll(sel));

  /* 1. setup screen */
  const setupForm = await waitFor(() => $('#setup-form'), 'setup form');
  check('first visit shows the account setup screen', Boolean(setupForm));
  setupForm.querySelector('[name=username]').value = USER;
  setupForm.querySelector('[name=password]').value = PASS1;
  setupForm.querySelector('[name=confirm]').value = PASS1;
  submit(win, setupForm);

  const overlay = await waitFor(() => $('.nf-recovery-code'), 'recovery code overlay');
  check('setup signs in and shows the recovery code', /^[A-Z0-9-]{14}$/.test(overlay.textContent.trim()), overlay.textContent);
  $('#recovery-ok').click();
  await waitFor(() => $('#nav'), 'dashboard navigation');
  check('the dashboard opens after setup', $$('#nav button').length === 8, $$('#nav button').length);

  /* 2. banned words */
  $$('#nav button')[6].click();
  const wordsInput = await waitFor(() => $('#words-input'), 'banned words textarea');
  check('the security panel renders the banned-word list', Boolean(wordsInput));
  wordsInput.value = 'spamword\nbadword, thirdword\nspamword';
  $('#words-save').click();
  const toast = await waitFor(() => $('.nf-toast'), 'save toast');
  check('saving banned words reports how many were stored', /Mentve: 3/.test(toast.textContent), toast.textContent);

  await waitFor(() => $('#words-input') && $('#words-input').value.includes('thirdword'), 'saved words after reload');
  const savedDb = await fetch(MOCK + '/__dump').then((r) => r.json());
  const row = (savedDb.platform_settings || []).find((x) => x.key === 'moderation:words');
  check('the banned-word list is stored in platform_settings',
    Boolean(row) && row.value.words.join(',') === 'spamword,badword,thirdword', JSON.stringify(row && row.value));

  /* 3. password change */
  $$('#nav button')[7].click();
  const pwForm = await waitFor(() => $('#password-form'), 'password form');
  pwForm.querySelector('[name=current]').value = 'not-the-password';
  pwForm.querySelector('[name=next]').value = PASS2;
  submit(win, pwForm);
  let pwToast = await waitFor(() => $$('.nf-toast').pop(), 'password error toast');
  check('a wrong current password is reported in Hungarian', /jelenlegi jelszó nem megfelelő/.test(pwToast.textContent), pwToast.textContent);

  const freshForm = () => $('#password-form');
  let form = freshForm();
  form.querySelector('[name=current]').value = PASS1;
  form.querySelector('[name=next]').value = 'short';
  submit(win, form);
  pwToast = await waitFor(() => {
    const nodes = $$('.nf-toast');
    return nodes.length >= 2 && nodes.pop();
  }, 'weak password toast');
  check('a too-short new password is explained', /legalább 10 karakter/.test(pwToast.textContent), pwToast.textContent);

  form = freshForm();
  form.querySelector('[name=current]').value = PASS1;
  form.querySelector('[name=next]').value = PASS2;
  submit(win, form);
  pwToast = await waitFor(() => {
    const nodes = $$('.nf-toast');
    return nodes.length >= 3 && nodes.pop();
  }, 'password changed toast');
  check('the password change is confirmed', /Jelszó módosítva/.test(pwToast.textContent), pwToast.textContent);

  /* 4. sign out, then the two distinct sign-in errors */
  $('#signout').click();
  await waitFor(() => $('#login-form'), 'login form');
  let loginForm = $('#login-form');
  loginForm.querySelector('[name=username]').value = 'wrong-person';
  loginForm.querySelector('[name=password]').value = PASS2;
  submit(win, loginForm);
  let loginError = await waitFor(() => ($('#login-error') && !$('#login-error').hidden) ? $('#login-error').textContent : '', 'unknown user error');
  check('an unknown username is named as such', /nincs ilyen felhasználónév/.test(loginError), loginError);

  loginForm = $('#login-form');
  loginForm.querySelector('[name=username]').value = USER;
  loginForm.querySelector('[name=password]').value = 'definitely-wrong-1';
  submit(win, loginForm);
  loginError = await waitFor(() => {
    const node = $('#login-error');
    if (!node || node.hidden) return '';
    return /jelszó/.test(node.textContent) && !/nincs ilyen felhasználónév/.test(node.textContent) ? node.textContent : '';
  }, 'wrong password error');
  check('a wrong password is no longer reported as a wrong username', /A felhasználónév jó, de a jelszó nem/.test(loginError), loginError);

  loginForm = $('#login-form');
  loginForm.querySelector('[name=username]').value = USER;
  loginForm.querySelector('[name=password]').value = PASS2;
  submit(win, loginForm);
  await waitFor(() => $('#nav'), 'dashboard after login');
  check('signing in with the new password reaches the dashboard', Boolean($('#nav')));

  /* 5. banned words still save in the login session (CSRF straight from login) */
  $$('#nav button')[6].click();
  const words2 = await waitFor(() => $('#words-input'), 'words textarea after login');
  words2.value = 'spamword\nsecond-session-word';
  $('#words-save').click();
  const toast2 = await waitFor(() => Array.from($$('.nf-toast')).some((n) => /Mentve: 2/.test(n.textContent)), 'second save toast');
  check('banned words save in a session created by the login form', Boolean(toast2));

  /* 6. issue a recovery code, sign out, use it without the username */
  $('#issue-recovery').click();
  const codeNode = await waitFor(() => $('.nf-recovery-code'), 'issued recovery code');
  const code = codeNode.textContent.trim();
  check('the security panel issues a recovery code', /^[A-Z0-9-]{14}$/.test(code), code);
  $('#recovery-ok').click();
  $('#signout').click();
  await waitFor(() => $('#login-form'), 'login form again');

  $('#recover-link').click();
  const recoverForm = await waitFor(() => $('#recover-form'), 'recovery form');
  recoverForm.querySelector('[name=code]').value = code.replace(/-/g, '').toLowerCase();
  recoverForm.querySelector('[name=username]').value = '';
  recoverForm.querySelector('[name=password]').value = PASS1;
  recoverForm.querySelector('[name=confirm]').value = PASS1;
  submit(win, recoverForm);
  const newCode = await waitFor(() => $('.nf-recovery-code'), 'new recovery code after reset');
  check('the recovery code resets the password and returns a new code',
    /^[A-Z0-9-]{14}$/.test(newCode.textContent.trim()) && newCode.textContent.trim() !== code, newCode.textContent);
  $('#recovery-ok').click();
  await waitFor(() => $('#nav'), 'dashboard after recovery');
  check('recovery signs the administrator in', Boolean($('#nav')));

  /* 7. the reused code is refused with a readable message */
  $('#signout').click();
  await waitFor(() => $('#login-form'), 'login form for reuse test');
  $('#recover-link').click();
  const recoverForm2 = await waitFor(() => $('#recover-form'), 'recovery form again');
  recoverForm2.querySelector('[name=code]').value = code;
  recoverForm2.querySelector('[name=password]').value = PASS2;
  recoverForm2.querySelector('[name=confirm]').value = PASS2;
  submit(win, recoverForm2);
  const recoverError = await waitFor(() => ($('#recover-error') && !$('#recover-error').hidden) ? $('#recover-error').textContent : '', 'recovery error');
  check('a used recovery code is refused with a clear message', /nem érvényes, vagy már felhasználtad/.test(recoverError), recoverError);

  /* 8. and the rotated code still works */
  recoverForm2.querySelector('[name=code]').value = newCode.textContent.trim();
  recoverForm2.querySelector('[name=password]').value = PASS2;
  recoverForm2.querySelector('[name=confirm]').value = PASS2;
  submit(win, recoverForm2);
  await waitFor(() => $('#nav'), 'dashboard with the rotated code');
  check('the rotated recovery code also works', Boolean($('#nav')));

  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  win.close();
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error('UI TEST CRASH:', err && err.stack || err);
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(2);
});
