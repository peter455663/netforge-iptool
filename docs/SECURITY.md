# NETFORGE security

This document describes the security system that runs in production on
`https://netforge-iptool.vercel.app`. It covers what is enforced, where the code
lives, how to configure it, which external services are used (all free) and
which limitations are real.

The VPN/Tor guard for the Community section existed before this work and is
unchanged in behaviour; it is documented in `docs/API.md` and summarised here.

---

## 1. Architecture

| Module | Responsibility |
| --- | --- |
| `lib/community-guard.js` | VPN / proxy / Tor detection for the Community section (existing) |
| `lib/ipblock.js` + `middleware.js` | Administrator IP blocklist and the white "Access closed" page (existing) |
| `lib/seclog.js` | Bounded, privacy-conscious security event log |
| `lib/bot-guard.js` | Weighted bot / automation / scraper signals from HTTP headers |
| `lib/spam.js` | Injection, duplicate, flood, link and content-spam analysis |
| `lib/threat-intel.js` | Free IP and URL blocklists, cached and refreshed by cron |
| `lib/risk.js` | Behaviour score, temporary restrictions and their expiry |
| `lib/lockdown.js` | Emergency switches for the Community section |
| `lib/security-config.js` | Configurable posting / commenting / voting rate limits |
| `lib/dbsecurity.js` | Read-only RLS and storage-permission probe with the public key |
| `lib/admin-api.js` | Admin endpoints, Security Center data, lockdown actions |
| `admin.js` | Security tab: lockdown, Security Center, threat feeds, limits, existing cards |

All server code lives under `api/` + `lib/`; new admin routes are actions of the
existing `/api/admin` endpoint, so the Vercel Hobby 12-function limit is
respected. No new npm dependency was added.

---

## 2. Community abuse protection

`lib/spam.js` runs before a post or comment is written and returns a score with
named reasons. The decision in `api/hub.js`:

| Signal | Points | Effect |
| --- | --- | --- |
| `<script>`, `onerror=` / handlers, `javascript:`, `<iframe>` / `<object>` / `<embed>` / `<svg>` | 100 | refused (`429`) |
| Link host on the cached malicious-host feeds | 100 | refused (`429`) |
| Exact duplicate of a submission from the last 24 h | 90 | refused (`409`) |
| More than 6 links / 3–6 links | 45 / 20 | review / score |
| Shortened URL, punycode host, IP-literal host | 20–25 | score |
| Spam patterns (gambling, crypto giveaway, SEO, pills, fraud, adult, contact spam) | 25–60 | score |
| Mostly capitals, 12+ repeated character, invisible characters, repetitive text | 20–30 | score |
| 4 posts or 8 comments by one nickname in 10 minutes | 70 | review queue |

- Score ≥ 90, injection, a malicious link or a duplicate is **refused**.
- Score 35–89 is **queued for review** (`pending` post / `hidden` comment) with a
  moderation note listing the reasons. It is never auto-deleted, so a false
  positive can be approved by the moderator.
- Everything else is published unchanged.

Deduplication stores only a 32-character SHA-256 of the normalised text in
`platform_settings` `security:content`, capped at 400 entries and 24 hours — the
text of other people's submissions is not copied anywhere.

HTML/JS injection is also neutralised at render time: `hub.js` escapes every
field with `esc()` before it reaches `innerHTML`, and the JSON API stores text as
plain data (`Content-Type: application/json`, `X-Content-Type-Options: nosniff`).

### Rate limits

Limits live in `platform_settings` `security:limits`, editable under
**Security → Community rate limits**. Defaults:

| Bucket | Window | Max |
| --- | --- | --- |
| post (the hub's `upload` bucket) | 1 hour | 5 |
| comment | 1 hour | 12 |
| vote | 1 hour | 60 |
| report | 1 hour | 10 |
| search | 1 minute | 60 |
| view / image | 1 minute | 120 |

They are enforced by the database function `consume_rate_limit` (shared across
serverless instances), keyed by a salted hash of address + user agent. Invalid
values fall back to the defaults.

---

## 3. Bot and automation detection

`lib/bot-guard.js` collects weighted signals and **never blocks on its own**.
The score feeds the risk engine only.

| Signal | Weight |
| --- | --- |
| Known automation frameworks in the UA (HeadlessChrome, Selenium, WebDriver, Puppeteer, Playwright, PhantomJS, HtmlUnit…) | 55 |
| No user agent at all | 40 |
| HTTP library UA (curl, wget, python-requests, axios, Go-http-client, Scrapy…) | 30 |
| Known search-engine crawler (Googlebot, Bingbot…) | 20 (allowed, crawled pages must still be indexable) |
| Unknown non-browser UA | 15 |
| Browser UA without `Accept-Language` / `Accept` / `Sec-Fetch-*` | 5–10 each |
| Chrome/Edge UA without `Sec-CH-UA` | 15 |
| A "browser" UA shorter than 25 characters | 15 |
| No `Origin`/`Referer` on a browser submission | 5 |

Request frequency, repeated refusals and content analysis are added by
`lib/risk.js`. A single signal (for example a library user agent) only reaches
"monitor"; a normal browser scores 0–15.

**What is honestly not detectable server-side:** browser extensions,
`navigator.webdriver` (only page script can read it), and a headless browser
that copies every Chrome header and behaves slowly. The system does not claim
otherwise. No client-side fingerprinting or canvas probing is used.

---

## 4. API and server security

Already present and verified in this codebase:

- **Input validation** in every handler (`lib/ipblock.js` `validIp`,
  `lib/hub-core.js` `cleanNickname` / `cleanText` / `inspectFile`, `safeFilter`,
  `uuid`, numeric clamps). Database queries are built by `lib/db.js` from
  structured objects and percent-encoded, so user input is never concatenated
  into SQL/PostgREST syntax; raw SQL only exists in fixed RPC calls.
- **Request size limits**: hub bodies 6 MB with a 2.5 MB image cap, admin bodies
  1 MB, upstream responses capped by `readCapped`.
- **Output encoding**: JSON responses with `nosniff`, `Referrer-Policy`;
  HTML pages escape dynamic values; the hub client escapes before `innerHTML`.
- **Secure HTTP headers** in `vercel.json` for every path:
  CSP (`script-src 'self'`, `object-src` removed via `default-src`, 
  `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`),
  HSTS (1 year, includeSubDomains, preload), `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  restrictive `Permissions-Policy`.
- **CORS**: no `Access-Control-Allow-Origin` is ever returned; cross-origin
  admin writes are refused by `admin-auth.sameOrigin`, and the CSRF token is
  required as well.
- **Cookies**: admin session and CSRF cookies are `HttpOnly` (session),
  `SameSite=Strict`, `Secure` on HTTPS, and expire after 7 days.
- **Cron**: `/api/cron` accepts the secret only as `Authorization: Bearer …`,
  compared with `crypto.timingSafeEqual`; no query/body secret.
- **Trusted proxy**: client addresses come from the headers Vercel sets
  (`x-forwarded-for` first hop, `x-real-ip`). Vercel overwrites these on the
  edge, so a client cannot spoof its address in production. The address is used
  only for rate-limit keys, blocklist matching and reputation queries.
- **Error handling**: 5xx responses return a generic message; stack traces and
  provider details stay in server logs.
- **SSRF**: existing outbound URL handling validates and pins resolved
  addresses (`lib/ssrf.js`), unchanged.

New in this work: cross-origin checks are unchanged, but every public write now
also passes the risk gate and the lockdown switches before any database write.

---

## 5. Database security

- The browser never receives a Supabase key. `lib/db.js` reads
  `SUPABASE_SERVICE_ROLE_KEY` server-side only; no `NEXT_PUBLIC_`/`VITE_` variable
  contains it.
- All access goes through the service role in serverless functions; the anon key
  is never used by the application itself.
- RLS is expected to be **enabled with no public policies** on every table. The
  Security Center can verify this from the outside when `SUPABASE_ANON_KEY` is
  set: each private table and the storage bucket is probed with the public key.
  `exposed` means the anon key can read rows and must be fixed.
- `docs/sql/security-audit.sql` contains the read-only queries to audit RLS,
  policies, grants and storage objects. It is intentionally not a backup tool.
- Uploaded images are stored in a private bucket; reads go through
  `/api/hub?action=image`, which checks that the file belongs to a published
  post and validates the path (no `..`, prefix `posts/` or `projects/`).
  Signed URLs are limited to 60–900 seconds by `lib/db.js`.
- IDOR: no public endpoint accepts an arbitrary record id. The image endpoint
  resolves the file from its storage path and re-checks the owning post's
  status; admin data is session-gated.
- Privileged operations (moderation, purge, blocklist, lockdown) are only in
  `lib/admin-api.js`, behind a session + CSRF + same-origin check.

No backup functionality was added, as requested.

---

## 6. Admin and session security

Existing, kept intact: scrypt password hashes, optional break-glass credentials
from `ADMIN_*`, one-time recovery codes, per-IP login failure limit
(8 failures / 15 minutes), CSRF double-submit, session list and revocation,
`admin_audit_logs`.

Added:

- Every failed and successful sign-in is written to the security log
  (`auth` category, reason only, never the password).
- A successful sign-in from a network that no open session has used is recorded
  as `login-new-network` (severity high, action monitored). It is not blocked —
  the owner may be travelling — but it is visible in the Security Center.
- Recovery-code use is recorded as `recovery-used` (high).
- Session revocation (`revoke others`) and the password change already audit to
  `admin_audit_logs`; the Security Center shows both logs.
- Sessions expire absolutely after 7 days; each request refreshes
  `last_seen_at`. Expired rows are rejected by the query itself.

No 2FA was added, as requested.

---

## 7. Threat intelligence

`lib/threat-intel.js` uses three free, key-less sources. Nothing is paid.

| Feed | What | URL | Cost |
| --- | --- | --- | --- |
| ipsum | Aggregated IP blocklist (score ≥ 5), ~2.6k addresses on a typical day | `raw.githubusercontent.com/stamparm/ipsum` | free |
| URLhaus filter | URLhaus malicious hosts as a hosts file (~2.4k hosts) | `malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt` | free |
| OpenPhish | Phishing URLs (~250 hosts) | `openphish.com/feed.txt` | free |

- abuse.ch's own anonymous download endpoint now answers `410`, so the
  maintained URLhaus hosts mirror is used instead. If it moves again, edit
  `FEEDS` in `lib/threat-intel.js`.
- Lists are capped at 8,000 IPs and 8,000 hosts each, cached in
  `platform_settings` `threat:feeds` and in memory for 10 minutes.
- Refresh runs in the daily Vercel cron (`/api/cron`, 04:00 UTC) and can be
  forced from the console. Failed refreshes keep the last good list and back off
  for 30 minutes.
- **Fail-open**: the hub only reads cached sets. An empty, stale or unreachable
  feed means "not listed", never "block everyone".
- A visitor address on the IP feed is scored 95 → 60-minute Community
  restriction. A link whose host is on the URL feed blocks that submission.
- The VPN/Tor reputation from `community-guard` is reused; no extra provider is
  called for threat scoring.

Reusing the existing infrastructure: Community VPN/Tor keeps its own two
sources and behaviour, so the newly added feeds cannot break it.

---

## 8. Behaviour analysis

`lib/risk.js` combines request frequency (60-second sliding window per salted
address), repeated refusals, bot signals (35% weight), content score (60% weight)
and a threat-feed listing (95 points). Scores decay by half every 30 minutes and
an existing restriction is never extended by merely visiting.

| Score | Level | Action |
| --- | --- | --- |
| 0–24 | allow | nothing recorded |
| 25–49 | monitor | recorded in the Security Center |
| 50–69 | limit | stricter write behaviour; recorded |
| 70–84 | restrict | 15-minute Community write restriction (`429` + `Retry-After`) |
| 85–100 | block | 60-minute Community write restriction |

State is stored in `platform_settings` `risk:<salted hash>` with an expiry and
is never tied to a stored address. The console lists active restrictions and can
lift all of them without touching the VPN/Tor counters.

False positives: a restriction needs accumulated evidence (≥ 70), affects only
the Community section (other tools keep working), expires automatically, and is
visible and reversible in the console.

---

## 9. Emergency lockdown

`lib/lockdown.js` stores three switches in `platform_settings`
`security:lockdown`, cached 15 seconds:

| Switch | Effect |
| --- | --- |
| `community` | the whole Community section answers `503` |
| `posts` | new posts refused; reading, comments, votes keep working |
| `comments` | new comments refused; reading and posts keep working |

Nothing else is disabled: DNS, IP, TLS, ping, monitors, reports, analytics and
the admin console keep running, so the switches can always be undone.
API: `POST /api/admin?action=lockdown` with
`{community,posts,comments,reason}`. Every change is audited and logged.

---

## 10. Security Center

`GET /api/admin?action=security-center` returns, in one response:

- `events` + `total` + pagination for the security log, filterable by
  `category`, `severity`, `activity` (allowed / monitored / flagged /
  rate-limited / restricted / blocked) and `q` (search).
- `stats`: totals, last 24 h, counts by category and severity, top event types.
- `community`: the existing VPN / Tor / proxy counters — preserved unchanged.
- `lockdown`, `limits`, `risk` (active restrictions), `threats` (feed status),
  `database` (RLS probe result).

Sections shown in the console: Community security, Bot protection, API security,
Database security, Threat monitoring. The Security tab keeps the existing
IP blocklist, Community VPN/Tor card, banned words, sessions, lockout and
recovery cards.

`GET /api/admin?action=database&refresh=1` re-runs the RLS probe.

---

## 11. Logging and privacy

- `platform_settings` `security:events` holds at most **500 events / 14 days**.
- Each event stores: time, category, event type, severity, action, path, a
  coarse client class (browser/crawler/automation/library/empty), a short detail
  string, and the address as a 12-hex salted SHA-256. The full address is never
  stored.
- Never logged: passwords, recovery codes, cookies, CSRF/session tokens, request
  bodies, headers, e-mail addresses or any other personal data.
- Identical events are collapsed for 15 seconds to prevent log flooding.
- Only the authenticated admin API reads the log; there is no public endpoint.
- The daily cron prunes events past 14 days.

---

## 12. Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | server-side database and storage access |
| `SUPABASE_STORAGE_BUCKET` | no | image bucket, default `netforge` |
| `SUPABASE_ANON_KEY` | optional | lets the console verify RLS from the public side |
| `HUB_RATE_SECRET` | recommended | salt for rate-limit, risk, log and reputation hashes |
| `CRON_SECRET` | yes for cron | Bearer token for `/api/cron` (daily threat refresh) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD_SALT`, `ADMIN_PASSWORD_HASH`, `ADMIN_RECOVERY_CODE` | optional | break-glass admin login |
| `OPENAI_API_KEY` | optional | OpenAI moderation; without it the heuristic + word filter are used |

`vercel.json` now declares the daily cron:

```json
"crons": [{ "path": "/api/cron", "schedule": "0 4 * * *" }]
```

Without `CRON_SECRET` the cron answers `401` and the feeds refresh only when
someone presses *Refresh feeds* in the console.

No new environment variable is required for the new features.

---

## 13. Performance

- Memory caches: Tor list 10 min, ip-api verdict 10 min, threat sets 10 min,
  security log 5 s, risk state 5 min, lockdown 15 s, limits 60 s, ip blocklist 15 s.
- Threat feeds are never fetched on a page request; only the daily cron or the
  console refresh does network I/O, with a 6-second timeout and a 30-minute
  back-off.
- The security log uses one bounded settings row instead of a new table or a
  per-request insert; writes are debounced and failures ignored.
- Every external call has a timeout and fails open. A detection-service outage
  cannot block all visitors.
- Compatible with Vercel serverless: no daemons, no local files, no new
  functions, no native modules.

---

## 14. Testing performed

A local harness (`harness.cjs`, outside the repository) runs an in-memory
PostgREST/Storage double and calls the real handlers. It verifies:

- normal feed, post, comment and vote flows;
- duplicate content, injection (post and comment), non-HTTPS link, reserved
  nickname refusal;
- burst posting → review queue, hourly post limit, custom limits;
- duplicate and hostile comments;
- admin setup, Security Center load/filter, CSRF requirement on admin writes;
- posting/community lockdown and lifting it, reading during lockdown;
- risk escalation to block, enforced `429` + `Retry-After`, clearing;
- a library user agent alone does not block;
- threat feeds fetched live (ipsum, URLhaus mirror, OpenPhish) and a listed
  address / malicious URL being refused;
- security log contents contain no raw IP addresses;
- the database probe reports "not configured" honestly without an anon key.

All checks passed. The live feeds returned ~2.6k IPs, ~2.4k hosts and ~250
phishing URLs during the run.

Not verified in the harness: a real VPN/Tor client, a browser running the admin
UI on a real device, and RLS on the production Supabase project (needs
`SUPABASE_ANON_KEY`). `docs/API.md` keeps the VPN/Tor details.

---

## 15. Known limitations

- **Browser extensions cannot be detected** from server-side HTTP; no attempt is
  made. A sophisticated headless browser with copied headers is only caught by
  behaviour (frequency, content) and can stay under the threshold.
- **VPN/Tor detection depends on ip-api + the Tor exit list.** Residential
  proxies that neither source flags are not detected. Provider failure fails
  open by design.
- **The IP threat feed is coarse.** Shared hosting/carrier addresses can appear
  on ipsum; the resulting restriction is Community-only and expires in 60
  minutes. The console can lift it instantly.
- **Rate limiting is per salted address + user agent**; a bot rotating both is
  limited by the database window only per identity. There is no global circuit
  breaker beyond the risk engine.
- **Security events are one bounded settings row**, not a SIEM. It keeps 500
  events for 14 days; long-term forensics is not a goal.
- **RLS verification needs the anon key.** Without it the Security Center says
  so instead of showing green.
- **No 2FA and no database backup**, per the request.
- The daily cron runs once a day on Vercel Hobby; feed data can be up to ~30
  hours old if nobody refreshes it manually.
