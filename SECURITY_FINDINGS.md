# NETFORGE — Local Source Code Security Audit

**Audit type:** White-hat source review (initial pass audit-only; a later remediation pass changed source).
**Scope:** Current local project in `repo/` (branch `main`, uncommitted working tree). Latest local source used as single source of truth; no GitHub/live-site inspection.
**Date:** 2026-12-01
**Update 2026-12-02:** the admin login was changed to **password-only**; the TOTP code field and server-side TOTP verification were removed. F-09 and the admin-auth statements below reflect the current code.
**Auditor perspective:** Independent senior security engineer + ethical white-hat hacker.

## 1. Executive summary

NETFORGE is a static, serverless (Vercel) network/IP/DNS workbench with a Community HUB and a private admin panel backed by Supabase (PostgREST + Storage). The codebase is large (≈131 tools) but has zero npm dependencies, which removes an entire class of supply-chain risk. Security posture is mixed but generally thoughtful: there is a dedicated SSRF guard with DNS pinning, strict file-upload validation, RLS-enabled Supabase tables accessed only via the service role, and a real (scrypt password-only + CSRF + DB rate limit + per-account lockout) admin auth implementation.

The most serious issues found are operational/configuration-level rather than algorithmic: the Vercel cron secret can be passed in the URL query string (leakage risk), the `media` endpoint signs storage URLs without an ownership/published check, and security headers (CSP, HSTS, X-Frame-Options) are absent. No hardcoded secrets were found in the repository.

## 2. Methodology

- Manual source review of all serverless functions (`api/`), shared libs (`lib/`), frontend modules, migrations (`supabase/migrations/`), and configuration (`vercel.json`, `package.json`).
- Pattern searches for secrets, dangerous sinks (`innerHTML`, `eval`, `Function`, SQL string building), and auth/authorization boundaries.
- No destructive tests, no live network targets, no package installs.

## 3. Findings

### F-01 — Cron secret accepted via URL query string
- **Severity:** HIGH
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/cron.js:9-16` (`authorised`)
- **Technical explanation:** `authorised()` accepts the secret either as `Authorization: Bearer <secret>` or as `?secret=<secret>` in the query string. Query strings are routinely logged by Vercel/CDN edge logs, proxy logs, browser history and the `Referer` header, and can be leaked through error pages.
- **Potential consequences:** Disclosure of `CRON_SECRET`, enabling unauthorized triggering of analytics rollup/purge and any future cron-gated actions.
- **Attack scenario (safe):** An operator or monitoring tool that calls `/api/cron?secret=…` leaves the secret in access logs; anyone with log access recovers it.
- **Recommended remediation:** Remove query-string support; require the `Authorization` header only. Use timing-safe comparison (`crypto.timingSafeEqual`) for the header check.
- **Verification status:** Confirmed by code review.

### F-02 — Cron secret comparison is not timing-safe
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/cron.js:10-16`
- **Technical explanation:** `header.slice(7) === secret` and `url.searchParams.get('secret') === secret` use `===`, which short-circuits on the first differing byte.
- **Potential consequences:** Theoretical timing side channel against the cron endpoint; low practical impact because the endpoint is rate-limited only by Vercel and the secret is high-entropy.
- **Recommended remediation:** Use `crypto.timingSafeEqual` with equal-length buffers.
- **Verification status:** Confirmed.

### F-03 — Storage `media` action signs arbitrary `projects/*` paths without ownership/published check
- **Severity:** MEDIUM
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/hub.js:350-355` (`action === 'media'`)
- **Technical explanation:** The endpoint validates only that `path` starts with `projects/` and contains no `..`, then calls `db.signedUrl(path, 900)`. There is no check that the path corresponds to a real, published project/file. Anyone who guesses or learns a storage path can obtain a 15-minute signed download URL.
- **Potential consequences:** Unauthorized access to stored screenshots/files of unpublished or removed projects if their storage path is known (paths embed the project UUID and a sha256 prefix, which are not secret but are not public either).
- **Attack scenario (safe):** An attacker who previously saw a path (e.g., in a cached response or error message) requests `/api/hub?action=media&path=projects/<uuid>/…` and receives a signed URL.
- **Recommended remediation:** Resolve the path against `project_files` (by `storage_path`) and require the owning project to be `published`; otherwise 404. Or remove the public media endpoint and serve thumbnails through the project feed only.
- **Verification status:** Confirmed by code review.

### F-04 — Signed download URLs live up to 7 days
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/db.js:205-215` (`signedUrl`)
- **Technical explanation:** `signedUrl` clamps `expiresIn` to `[60, 604800]` seconds (7 days). The HUB download action uses 300s, but the function's maximum is exposed to any caller and the helper default is 3600s.
- **Potential consequences:** Long-lived download links that continue to work after a project is removed/rejected, until expiry.
- **Recommended remediation:** Cap the maximum at 1 hour (3600s) for all callers; revoke by deleting the object on project removal (already attempted in `project.remove`).
- **Verification status:** Confirmed.

### F-05 — No Content Security Policy / HSTS / X-Frame-Options
- **Severity:** MEDIUM
- **Confidence:** Confirmed
- **Affected file/line:** `repo/vercel.json` (headers block); no CSP meta in `repo/index.html` or `repo/secure-control.html`
- **Technical explanation:** Only `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` are set for `/api/*`. There is no CSP, HSTS, X-Frame-Options/Frame-Ancestors, or Permissions-Policy anywhere. The HUB renders user-submitted HTML inside a sandboxed iframe (good), but the parent page itself has no framing protection.
- **Potential consequences:** Clickjacking of the admin panel and the main app; reduced mitigation against any future XSS.
- **Recommended remediation:** Add a CSP (`default-src 'self'`, allow listed font/CDN origins), `X-Frame-Options: DENY` (or `frame-ancestors 'none'`), HSTS, and a Permissions-Policy to `vercel.json` headers for all routes.
- **Verification status:** Confirmed.

### F-06 — Admin panel relies on client-side gating only
- **Severity:** MEDIUM
- **Confidence:** Confirmed
- **Affected file/line:** `repo/secure-control.html` (whole page); `repo/api/admin.js` handler
- **Technical explanation:** `/secure-control` is a static page; there is no edge/SSR auth gate. All authorization is enforced by `/api/admin` (which is correctly gated). This is acceptable as long as every data action goes through the API, but it means the HTML shell and any future inline data are public.
- **Potential consequences:** Information disclosure if sensitive data is ever embedded in the page HTML; reliance on a single enforcement point.
- **Recommended remediation:** Keep all data behind `/api/admin`; consider adding an edge middleware or Vercel password protection for the admin route. (No code change made — audit only.)
- **Verification status:** Confirmed.

### F-07 — Moderation fails open on API/network errors
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/moderation.js:38-60` (`moderate`)
- **Technical explanation:** When `OPENAI_API_KEY` is set but the API errors, times out, or returns non-OK, `moderate()` returns `{ flagged: false }`. Combined with `moderation_mode = 'open'` (default), flagged content is published. The heuristic pre-filter still catches a small blocklist, but most content passes.
- **Potential consequences:** Spam/abuse can slip through during OpenAI outages or if the key is invalid.
- **Recommended remediation:** On API failure, fall back to `review` mode (pending) rather than auto-publishing, or at least log the failure and increment a counter. Keep the heuristic as a hard block.
- **Verification status:** Confirmed.

### F-08 — Admin IP allowlist defaults to allow-all
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/auth.js:285-296` (`adminAllowedIps`); `repo/api/admin.js:300-306` (login)
- **Technical explanation:** If neither `ADMIN_ALLOWED_IPS` nor the `admin_allowed_ips` platform setting is configured, `adminAllowedIps()` returns `[]`, and `ipAllowed()` treats an empty list as "allow all". This is intentional backward compatibility but means IP-based restriction is opt-in and easy to forget.
- **Potential consequences:** Deployments that assume IP restriction is active may be exposed.
- **Recommended remediation:** Document that IP restriction is opt-in; optionally make the admin UI surface a warning when no allowlist is set. Consider requiring an explicit `ADMIN_ALLOWED_IPS=*` to disable.
- **Verification status:** Confirmed.

### F-09 — Admin login is password-only; TOTP removed
- **Severity:** INFO (resolved)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/admin.js` (login); `repo/lib/auth.js`; `repo/secure-control.html`
- **Technical explanation:** The admin login no longer uses TOTP. The authenticator-code input and the `verifyTotp` server-side check were removed, so authentication is a single scrypt-hashed password verified server-side. The earlier TOTP-window concern no longer applies. Per-account lockout remains: 5 failed attempts lock the account for 15 minutes (`admin_users.failed_attempts` / `locked_until`), alongside the DB-backed per-IP rate limit.
- **Potential consequences:** A single factor (password) protects the admin panel. This is mitigated by a strong unique password, scrypt hashing, rate limiting, per-account lockout, CSRF protection and HTTP-only session cookies.
- **Recommended remediation:** Keep the password strong and unique; optionally re-introduce a second factor in future if required. No TOTP secret is stored or required.
- **Verification status:** Confirmed by code review and stubbed-DB login tests (correct/wrong password, lockout, rate limit, session, logout).

### F-10 — `help.vote` is non-atomic (read-modify-write)
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/hub.js:498-504` (`help.vote`)
- **Technical explanation:** Votes are implemented as SELECT then UPDATE with an incremented value. Concurrent requests can lose updates or, depending on DB constraints, double-count.
- **Potential consequences:** Vote inflation/deflation; minor integrity issue, not a security boundary.
- **Recommended remediation:** Use an atomic RPC (`increment_help_upvotes`) like `increment_project_counter`.
- **Verification status:** Confirmed.

### F-11 — `action=media` and `action=download` lack explicit rate limiting on some paths
- **Severity:** LOW
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/hub.js:290-355`
- **Technical explanation:** `download` does not call `allow()`; `media` does not either. Both hit the DB/storage. The global Vercel function limit (30s) and DB timeouts provide only coarse protection.
- **Potential consequences:** Abuse via repeated signed-URL generation or storage reads.
- **Recommended remediation:** Add `allow(req, 'view', s)` (or a dedicated `download` bucket) to both actions.
- **Verification status:** Confirmed.

### F-12 — No CSRF protection on GET (by design) but admin GETs are state-changing-adjacent
- **Severity:** INFO
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/auth.js:230-260` (`requireAdmin`)
- **Technical explanation:** GET requests are not CSRF-checked (correct for reads). All admin mutations are POST with double-submit CSRF. No finding of actual vulnerability; documented for completeness.
- **Verification status:** Confirmed (no issue).

### F-13 — XSS sinks reviewed: generally safe, with caveats
- **Severity:** INFO
- **Confidence:** Confirmed
- **Affected files:** `repo/admin.js`, `repo/hub.js`
- **Technical explanation:** Both modules consistently use an `esc()` HTML-escaper for interpolated user content. Numeric fields are interpolated raw but are numbers. The HUB renders user-submitted HTML only inside a sandboxed iframe (`srcdoc`, `sandbox="allow-scripts allow-forms allow-modals"`, `referrerpolicy="no-referrer"`), which is the correct isolation. No `eval`/`Function`/`innerHTML` of unsanitized user data was found.
- **Caveats:** `hub.js` `openReportForm` uses `prompt()` and passes the result through `cleanNickname`/`cleanText` server-side; OK. Any future template change must keep `esc()` discipline.
- **Verification status:** Confirmed.

### F-14 — SSRF guard is robust
- **Severity:** INFO (positive)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/ssrf.js` (whole); `repo/lib/probe.js` (DNS pinning)
- **Technical explanation:** Comprehensive IPv4/IPv6 private/reserved range blocking, hostname blocklist (`.local`, `.internal`, metadata hosts), DNS resolution with pinned address for the actual request, redirect-hop revalidation, and protocol/port validation.
- **Verification status:** Confirmed by code review (no live test).

### F-15 — File upload validation is robust
- **Severity:** INFO (positive)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/lib/hub-core.js:95-160` (`inspectFile`, `BLOCKED_MAGIC`, `SUSPICIOUS_PATTERNS`)
- **Technical explanation:** Extension allowlist, magic-byte rejection of executables/archives, UTF-8 validation, size limits, binary rejection, and a heuristic suspicious-content scan. Uploaded HTML cannot contain inline script loaders.
- **Verification status:** Confirmed.

### F-16 — No npm dependencies
- **Severity:** INFO (positive)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/package.json`
- **Technical explanation:** `dependencies`/`devDependencies` are absent; only Node built-ins are used. Eliminates npm supply-chain vulnerabilities. (Note: `@freebuff/auth` is referenced in docs but not present in this repo.)
- **Verification status:** Confirmed.

### F-17 — Supabase RLS + service-role-only access
- **Severity:** INFO (positive)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/supabase/migrations/0001_init.sql` (RLS); `repo/lib/db.js`
- **Technical explanation:** All tables have RLS enabled with no public policies; the anon key cannot read/write. The backend uses the service-role key, which is read only from `process.env` and never sent to the browser. All mutations are server-validated.
- **Verification status:** Confirmed by code review (migrations not executed against a live DB in this audit).

### F-18 — Privacy: no IP/UA/cookie storage in analytics
- **Severity:** INFO (positive)
- **Confidence:** Confirmed
- **Affected file/line:** `repo/api/track.js`; `repo/lib/auth.js` (`createSession` sets `ip_hash`/`agent_hash` = null)
- **Technical explanation:** Analytics stores no IP, UA, cookie or fingerprint; admin login attempts store `ip_hash = null`. Country comes from the CDN aggregate header. This is a deliberate, well-implemented privacy property.
- **Verification status:** Confirmed.

## 4. Summary by area

### Most dangerous vulnerabilities
1. F-01 — Cron secret in URL query string (HIGH).
2. F-03 — Unauthorized signed-URL generation for storage paths (MEDIUM).
3. F-05 — Missing CSP/HSTS/frame protection (MEDIUM).

### Admin panel security
- Real authentication: scrypt password (password-only, no TOTP) + hashed session tokens + sliding expiry + CSRF double-submit + DB-backed rate limiting + per-account lockout + audit log. Fail-closed when `ADMIN_PASSWORD_HASH` is missing.
- Weaknesses: IP allowlist opt-in (F-08). TOTP was removed by design (F-09 resolved); the panel is now single-factor.

### Database and (Firebase) security
- No Firebase detected; Supabase is used. RLS enabled, service-role-only, no public policies. Migrations 0001–0005 define schema; not executed/verified against a live DB in this audit (area not inspected live).
- Storage buckets accessed via service role; signed URLs (F-04, F-03).

### API security
- Input validation present (zod-like manual checks, `cleanText`, `cleanNickname`, `searchTerm` sanitization).
- Rate limiting via Postgres RPC; fails closed on DB error.
- Missing rate limits on `download`/`media` (F-11).

### Exposed secrets
- No secrets found in the repository or git history. All credentials come from environment variables (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD_HASH`, `CRON_SECRET`, `VT_API_KEY`, `OPENAI_API_KEY`, `ADMIN_ALLOWED_IPS`, optional `ADMIN_USERNAME`). The admin login is password-only; no TOTP secret is required or referenced anywhere in the code.

### Positive security practices
- Dedicated SSRF guard with DNS pinning (F-14).
- Strict file upload validation (F-15).
- Zero npm dependencies (F-16).
- RLS + service-role-only DB access (F-17).
- Privacy-first analytics (F-18).
- Scrypt password-only admin auth with CSRF, DB rate limit, per-account lockout and audit log.
- Sandbox isolation for community apps (srcdoc, opaque origin, opt-in install).

### Areas that could not be inspected
- Live Supabase database state (migrations not applied/verified here).
- Vercel project settings (env vars, cron schedule, domain config) — not accessible from this workspace.
- Runtime behavior of the admin panel in a browser (no live test performed).
- Dependency vulnerabilities (none declared, so N/A).
- The `_ext-demo.html` file (sandbox demo, not part of the repo).

## 5. Conclusion

The codebase shows deliberate, above-average security engineering (SSRF guard, upload validation, real admin auth, RLS, privacy-first analytics). The highest-priority fixes are operational: stop accepting the cron secret in the URL, add CSP/HSTS/frame protection, and gate the storage `media` endpoint on published-project ownership. No critical code-level vulnerability was found; no hardcoded secrets exist. All findings above are based on static review of the current local source.