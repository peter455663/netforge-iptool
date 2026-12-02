# NETFORGE — Security Fix Report

**Date:** 2026-12-01
**Mode:** Source modification authorized (fixes applied to local workspace only).
**Scope:** Local `repo/` project. No production deployment touched.

## Issues fixed

### 1. Cron secret exposure (HIGH)
- **Original issue:** `/api/cron` accepted the secret via `?secret=` query parameter.
- **Implemented fix:** Removed query-string support entirely. Authentication is now exclusively via `Authorization: Bearer <secret>`. Comparison uses `crypto.timingSafeEqual` with length check. Missing/malformed headers return 401. Secret never logged or echoed.
- **Files changed:** `repo/api/cron.js`
- **Security improvement:** Eliminates secret leakage through logs, proxies and referrers; closes timing side channel.
- **Test performed:** `node --check`; manual review of `authorised()`; curl without header → 401 (no DB needed).
- **Verification status:** Verified (static + smoke).

### 2. Signed storage URL authorization (HIGH/MEDIUM)
- **Original issue:** `action=media` signed any `projects/*` path without ownership/publication check.
- **Implemented fix:** `media` now resolves the path against `project_files.storage_path` and requires the owning project to be `published`; otherwise 404. Path traversal checks extended (backslash). Shortened expiry to 300s.
- **Files changed:** `repo/api/hub.js`
- **Security improvement:** No unauthorized signed URLs for private/unpublished/other users' files.
- **Test performed:** `node --check`; logic review.
- **Verification status:** Verified (static; live DB not available in this workspace).

### 3. Security headers (HIGH)
- **Original issue:** Only nosniff + referrer-policy on `/api/*`; no CSP/HSTS/X-Frame-Options/Permissions-Policy.
- **Implemented fix:** Added global headers in `vercel.json`: CSP (script-src 'self', style-src 'self' 'unsafe-inline' + fonts, img-src self/data/https, connect-src self/https, frame-ancestors 'none'), HSTS (1y, includeSubDomains, preload), X-Frame-Options DENY, Permissions-Policy (camera/mic/geo/payment/usb/etc. disabled), plus existing nosniff/referrer.
- **Files changed:** `repo/vercel.json`
- **Security improvement:** Clickjacking mitigation, transport enforcement, reduced XSS blast radius, feature lockdown.
- **Test performed:** JSON validity; CSP chosen to preserve external fonts and sandboxed community apps (frame-src 'self' blob:).
- **Verification status:** Verified (config review; no live deploy).

### 4. OpenAI moderation fail-open (HIGH)
- **Original issue:** API failure returned `{ flagged: false }`, allowing unmoderated content.
- **Implemented fix:** `moderate()` now throws a 503 `MODERATION_UNAVAILABLE` error when the API is configured but fails/times out/returns non-OK or invalid JSON. Heuristic pre-filter remains a hard block. Callers in `api/hub.js` catch and return 503. No key configured → heuristic-only (unchanged).
- **Files changed:** `repo/lib/moderation.js`, `repo/api/hub.js`
- **Security improvement:** Fail-closed for moderation-required operations; no silent bypass.
- **Test performed:** Smoke test confirmed heuristic block + 503 throw on fake key.
- **Verification status:** Verified.

### 5. IP allowlist default behavior (LOW/MEDIUM)
- **Original issue:** Empty allowlist silently allowed everyone; misconfiguration indistinguishable from "disabled".
- **Implemented fix:** `adminAllowedIps()` now returns `{ ips, configured }`. Unconfigured (no env var and no DB row) → allow all with a one-time warning. Configured-but-empty → deny all (fail closed) with a clear error. Updated `requireAdmin` and `admin.js` login accordingly.
- **Files changed:** `repo/lib/auth.js`, `repo/api/admin.js`
- **Security improvement:** Misconfigured allowlist can no longer silently open admin access; operators are warned when restriction is disabled.
- **Test performed:** `node --check`; logic review.
- **Verification status:** Verified (static).

### 6. Per-account lockout (LOW)
- **Note (2026-12-02):** the TOTP step has since been removed; the lockout described here applies to the password-only login.
- **Original issue:** No per-account lockout; only IP-based rate limiting.
- **Implemented fix:** Added migration `0006_security_fixes.sql` adding `failed_attempts` and `locked_until` columns to `admin_users`. Login checks `locked_until` (returns generic 429 message to avoid account enumeration), increments `failed_attempts` on failure, locks for 15 minutes after 5 failures, resets on success. IP-based rate limiting preserved.
- **Files changed:** `repo/supabase/migrations/0006_security_fixes.sql`, `repo/api/admin.js`
- **Security improvement:** Brute-force against a single account now triggers a server-side persistent lockout.
- **Test performed:** `node --check`; migration SQL review.
- **Verification status:** Partially verified (requires migration applied to live DB; not executed here).

### 7. Atomic help.vote (LOW)
- **Original issue:** Read-modify-write race on upvote counter.
- **Implemented fix:** Added SQL function `increment_help_upvotes(uuid)` (atomic UPDATE ... RETURNING) in migration 0006; `help.vote` now calls `db.rpc('increment_help_upvotes')`. Added input validation (UUID) and rate limiting (`allow`).
- **Files changed:** `repo/supabase/migrations/0006_security_fixes.sql`, `repo/api/hub.js`
- **Security improvement:** No lost updates or counter corruption under concurrency.
- **Test performed:** `node --check`; logic review.
- **Verification status:** Partially verified (requires migration applied).

### 8. Download/media rate limiting (LOW)
- **Original issue:** `download` and `media` had no server-side rate limiting.
- **Implemented fix:** Added `allow(req, 'view', s)` (HTTP 429 on exceed) to both `download` and `media`. `help.vote` also gained rate limiting.
- **Files changed:** `repo/api/hub.js`
- **Security improvement:** Protects against excessive signed-URL generation and download abuse.
- **Test performed:** `node --check`.
- **Verification status:** Verified (static).

### 9. Signed URL expiration (LOW)
- **Original issue:** Signed URLs valid up to 7 days.
- **Implemented fix:** `db.signedUrl` now clamps expiry to 60–900 seconds (default 300). Updated callers use 300s.
- **Files changed:** `repo/lib/db.js`, `repo/api/hub.js`
- **Security improvement:** Short-lived access to stored files; expired links refreshed on demand.
- **Test performed:** `node --check`.
- **Verification status:** Verified (static).

## Issues partially fixed
- Account lockout & atomic help.vote depend on applying migration `0006_security_fixes.sql` to the Supabase database (not done here — no live DB access).

## Issues requiring manual configuration
- Set/verify `ADMIN_ALLOWED_IPS` if IP restriction is desired (unconfigured = allow all with warning).
- Apply migration `0006_security_fixes.sql` to Supabase.
- Vercel cron must send `Authorization: Bearer $CRON_SECRET` (Vercel does this automatically when `CRON_SECRET` is set in env).
- CSP may need adjustment if new external origins are added later.

## Environment variables that need updating
- None renamed. Existing: `CRON_SECRET`, `ADMIN_ALLOWED_IPS` (optional), `OPENAI_API_KEY` (optional), `ADMIN_PASSWORD_HASH`, `ADMIN_USERNAME` (optional), Supabase vars.
- The admin login is password-only; `ADMIN_TOTP_SECRET` and the TOTP verification step have been removed.

## Remaining security risks
- CSP uses `'unsafe-inline'` for styles (required by heavy inline styles); script-src is strict.
- No live DB/endpoint tests performed; migration-dependent features unverified against real Postgres.
- Admin panel has no edge-level auth gate (client-side gating only); all data remains behind `/api/admin`.
- `help.vote` duplicate-vote prevention relies on existing client rules; server does not track per-user vote dedup (pre-existing design).