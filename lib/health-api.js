'use strict';

/* NETFORGE — deployment diagnostics for the community feed.
   Returns booleans and upstream error text only: never an env value, a key or a
   token. No authentication, because it exposes nothing secret and it exists to
   make a broken deployment self-explanatory. Served at /api/health through
   api/console.js. */

const { json, guard } = require('./http');
const db = require('./db');

function present(name) {
  const value = process.env[name];
  return Boolean(value && String(value).trim());
}

function describe(err) {
  const status = (err && err.status) || 0;
  const message = String((err && err.message) || 'Unknown error');
  const out = { state: 'error', message, httpStatus: status || null, hint: '' };
  if (/invalid api key/i.test(message) || status === 401) {
    out.hint = 'The service_role key does not belong to this Supabase project. Copy it again from Supabase → Project Settings → API → service_role.';
  } else if (/jwt|signature/i.test(message)) {
    out.hint = 'The key is malformed. Paste the whole service_role key, without quotes or spaces.';
  } else if (status === 404 || /does not exist|undefined table|relation/i.test(message)) {
    out.hint = 'The tables are missing. Run the SQL files in supabase/migrations in order in the Supabase SQL editor.';
  } else if (/permission|denied|row-level/i.test(message)) {
    out.hint = 'The key is valid but not allowed to read the tables. Use the service_role key, not the anon key.';
  } else if (/fetch failed|ENOTFOUND|getaddrinfo|network/i.test(message)) {
    out.hint = 'SUPABASE_URL is not reachable. It must look like https://<project-ref>.supabase.co with no path and no trailing slash.';
  } else {
    out.hint = 'Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the Vercel project settings.';
  }
  return out;
}

module.exports = async function handler(req, res) {
  if (!guard(req, res, ['GET'])) return;

  const report = {
    ok: true,
    status: 'ok',
    env: {
      SUPABASE_URL: present('SUPABASE_URL'),
      SUPABASE_SERVICE_ROLE_KEY: present('SUPABASE_SERVICE_ROLE_KEY'),
      SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET || 'netforge',
      OPENAI_API_KEY: present('OPENAI_API_KEY'),
    },
    database: { state: 'unknown', message: '', hint: '' },
    storage: { state: 'unknown', message: '', hint: '' },
    checkedAt: new Date().toISOString(),
  };

  if (!report.env.SUPABASE_URL || !report.env.SUPABASE_SERVICE_ROLE_KEY) {
    const missing = [];
    if (!report.env.SUPABASE_URL) missing.push('SUPABASE_URL');
    if (!report.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    report.status = 'missing-env';
    report.database = {
      state: 'missing-env',
      message: 'Not set: ' + missing.join(', '),
      hint: 'Add them in Vercel → Project → Settings → Environment Variables (Production), then redeploy.',
    };
    report.storage = {
      state: 'missing-env',
      message: 'Stored in Supabase Storage; it works once the two variables above are set.',
      hint: '',
    };
    return json(res, 200, report, { cache: 0 });
  }

  try {
    const { count } = await db.select('community_categories', { select: 'id', limit: 1 });
    report.database = {
      state: 'ok',
      message: 'Connected to the Supabase project (categories visible: ' + (count || 0) + ').',
      hint: '',
    };
    try {
      const info = await db.bucketInfo();
      report.storage = info.exists
        ? { state: 'ok', message: 'The "' + info.bucket + '" bucket exists; image uploads will work.', hint: '' }
        : {
          state: 'warn',
          message: 'The "' + info.bucket + '" bucket does not exist yet.',
          hint: 'It is created automatically the first time an image is posted. You can also create it in Supabase → Storage.',
        };
    } catch (err) {
      report.storage = {
        state: 'error',
        message: String((err && err.message) || 'The storage check failed.'),
        hint: 'Storage uses the same Supabase project and key as the database.',
      };
    }
  } catch (err) {
    report.status = 'error';
    report.database = describe(err);
    report.storage = {
      state: 'unknown',
      message: 'Storage is only checked once the database connection works.',
      hint: '',
    };
  }

  return json(res, 200, report, { cache: 0 });
};
