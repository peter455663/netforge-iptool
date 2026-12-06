#!/usr/bin/env node
'use strict';

/* NETFORGE — prints the Vercel environment variables that give the owner a way
   back into /admin when the stored password is forgotten and the recovery code
   does not work.

   Usage:
     node tools/make-admin-env.cjs                     # netforgeadmin2026 + random password
     node tools/make-admin-env.cjs <username> <password>

   Nothing is written to disk. Copy the ADMIN_* lines into
   Vercel → Project → Settings → Environment Variables, then redeploy. */

const crypto = require('node:crypto');

const username = (process.argv[2] || 'netforgeadmin2026').trim();
const password = process.argv[3] || ('Nf' + crypto.randomBytes(9).toString('hex').replace(/[0-9]/g, (d) => String.fromCharCode(97 + (Number(d) % 26))) + crypto.randomInt(10, 100));

function hashPassword(pass, salt) {
  return crypto.scryptSync(String(pass).normalize('NFKC'), Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function normalizeRecovery(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
  console.error('username must be 3-32 chars: letters, digits, dot, dash, underscore');
  process.exit(1);
}
if (password.length < 10 || password.length > 200 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
  console.error('password must be 10-200 chars and contain a letter and a digit');
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
const hash = hashPassword(password, salt);
const recovery = normalizeRecovery(crypto.randomBytes(8).toString('hex')).slice(0, 12);

console.log('ADMIN_USERNAME=' + username);
console.log('ADMIN_PASSWORD_SALT=' + salt);
console.log('ADMIN_PASSWORD_HASH=' + hash);
console.log('ADMIN_RECOVERY_CODE=' + recovery.replace(/(.{4})(?=.)/g, '$1-'));
console.log('ADMIN_PASSWORD=' + password);
