# NETFORGE — Network Intelligence Workbench

NETFORGE is a zero-build web workbench for IP, DNS, BGP routing, TLS, website intelligence, developer utilities and network monitoring. The original 62 browser tools are unchanged; this release adds 69 new tools for a total of **131 tools**, plus five integrated modules and a serverless API layer for measurements a browser cannot perform itself.

Live: <https://netforge-iptool.vercel.app/>

Every number shown is either measured by the app, returned by a named public data source, or explicitly labelled unavailable. There is no sample data, no simulated monitoring and no account requirement.

## What is new

### Advanced DNS Tools (8)
DNSSEC Validator · SOA Lookup · SRV Lookup · CAA Lookup · DNS Response Analyzer · DNS Cache Checker · DNSSEC Chain Viewer · DNS Record Diff

All record types (A, AAAA, MX, TXT, NS, CNAME, SOA, SRV, CAA, PTR, DS, DNSKEY, TLSA, HTTPS) over DNS-over-HTTPS, with RCODE, flags, TTLs, AD (DNSSEC validated) status, resolver comparison and per-record interpretation.

### Advanced Website Analyzer (17)
Redirect Chain · Resource Waterfall · Cache Analyzer · Open Graph Preview · Robots.txt · Sitemap.xml · Favicon Checker · HTML Structure Checker · Mixed Content · Image Optimization · GZIP/Brotli · HTTP/2 · HTTP/3 · TTFB · Cookie Security · CSP Analyzer · CORS Checker

Measured server-side so real status lines, headers and bodies are visible. Technology detection uses response headers and document markers. HTTP/3 is reported as *advertised via alt-svc* — a Worker cannot complete a QUIC handshake. The HTML checker is structural and labelled as such, not a W3C conformance validator.

### Advanced IP & Routing (10)
RPKI Validator · BGP Prefix Lookup · BGP ASN Explorer · IP Reputation · IP Range → CIDR · Subnet Overlap · IP Binary Converter · MTU Calculator · IP Location Comparison · ASN Organization Lookup

Routing data comes from RIPEstat (prefix-overview, announced-prefixes, asn-neighbours, rpki-validation) and RDAP. Geolocation is compared across ipwho.is, ipapi.co, IPinfo and iplocation.net, and clearly separated from routing facts.

### SSL & Certificate Intelligence (10)
Certificate Chain · TLS Version Checker · Cipher Information · HSTS · HSTS Preload · CA Lookup · Fingerprints · Certificate Transparency · OCSP · Expiration

Handshakes run in Node with a hand-written DER/OCSP client. CT uses CertSpotter with crt.sh as a fallback. HSTS preload status comes from hstspreload.org.

### Advanced Developer Utilities (16)
JSON→YAML · UUID Generator · Regex Tester · File Checksum · XML Formatter · YAML Validator · Markdown Preview · UUID Validator · JWT Expiration · Cron Parser · URL Query Builder · Punycode · PEM Decoder · MIME Detector · Binary/Hex · Text Diff

All client-side. Files are read with the File API and never uploaded.

### Network Monitoring (8 + `#monitor`)
Uptime · Latency history · Packet loss · DNS · Certificate · Website change · Health report · Scheduled checks

Browser checks run while the page is open and are recorded in local storage — the UI states this explicitly. True background monitoring requires the optional server scheduler described below. Without the environment variables the API returns `501` with setup instructions instead of pretending to run.

### Five integrated modules
- **`#topology` Network Topology Explorer** — ASN → prefix → neighbour graph from RIPEstat, interactive nodes with detail panels.
- **`#globalping` Global Network Test** — official Globalping API (ping, traceroute, mtr, DNS, HTTP) from worldwide probes, plotted on a Natural Earth world map with timestamps.
- **`#audit` Website Audit Report** — one run combining DNS, TLS, HTTP, security, SEO, technology and performance checks into scored findings; exports JSON, CSV, TXT and a print-ready PDF report (browser print → Save as PDF).
- **`#playground` API Playground** — GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS, custom headers, JSON body editor, timing breakdown, response headers/body, local history, copy and export.
- **`#command` Network Command Center** — configurable widgets for public IP, routing/RPKI, DNS health, TLS, availability/TTFB, latency samples, monitors and recent checks.

### Platform (`#history`, `#favorites`, `#multilookup`, `#compare`, `#docs`, `#api-docs`, `#privacy`, `#about`)
Local tool history with result snapshots · favorites · batch lookups · JSON field-level comparison · full documentation and API reference · a privacy page listing exactly what is stored in the browser and what each lookup sends upstream · an about page covering the project, its principles, credits and limits · JSON/CSV/TXT/PDF export · ⌘K/Ctrl+K search · keyboard shortcuts · responsive layout · loading and error states · data-source and last-checked labels.

## Architecture

```
index.html            existing UI shell
app2.js               62 original tools (unchanged)
adv-core.js           tool/page registry, routing, renderers, exports
advanced.css          new-module layout built on the site's own design tokens
adv-i18n.js           HU / DE / ES strings for the new tools and pages
adv-*.js              new tool categories and pages
api/*.js              Vercel Node serverless functions
lib/*.js              DNS, TLS, OCSP, HTTP probe, HTML parser, SSRF guard
dev-server.cjs        zero-dependency local runner for the API
```

The new layer extends the existing globals instead of rewriting `app2.js`. No framework, bundler or runtime dependency was added.

## Interface languages

The language selector in the top bar switches the whole interface between **English, Hungarian, German and Spanish**. The advanced layer loads its strings after `language.js` and extends the same dictionaries (`adv-i18n.js`), covering navigation, tool names, tool descriptions, panel headings, result-field labels and the platform pages.

Measured values, certificate subjects, HTTP header names and API payloads are never translated — they are data, not interface copy.

## Running locally

Requires Node 20+ (tested on Node 24).

```bash
npm run dev          # http://localhost:3000 — static files + /api/*
```

A dependency-free Python alternative serves the same app without Node:

```bash
python netforge_local.py                 # http://localhost:8765 — static files + /api/*
python netforge_local.py --port 9000     # different port
python netforge_local.py --no-open       # do not open a browser tab
python netforge_local.py --root "C:\path\to\netforge-source"   # index.html lives elsewhere
```

If the script is started straight from `netforge-source.zip`, Windows extracts only that one file, so no site files sit next to it. The script then looks for a NETFORGE zip in its own folder, a parent folder, the temp folder, Downloads, Desktop or Documents, unpacks the site there and serves it; otherwise it asks for `--root`.

If 8765 is taken (or reserved by Windows), the script automatically uses the next free port and prints the address it actually bound. It also needs Python 3.10+ and prints a clear message instead of a traceback when something is missing.

`netforge_local.py` implements the whole API surface in the standard library (`dns`, `ip`, `site`, `tls`, `ct`, `globalping`, `playground`, `monitor`, `ping`) with the same JSON shapes as `api/*.js`, real ICMP echo via the system `ping` binary, and the same SSRF guard. Monitor entries are stored in `.netforge-monitors.json` next to the script. Only the browser-only tools work with a plain static server such as `python -m http.server 8096`; they show a clear "API unavailable" error when no API layer is running.

## Deployment (Vercel)

1. Push the repository to GitHub and import it in Vercel. No build command, output directory or framework preset is needed.
2. `api/*.js` becomes Node serverless functions automatically; `vercel.json` sets `maxDuration: 30` and API hardening headers.
3. Optional environment variables (Project → Settings → Environment Variables):

| Variable | Required for | Effect |
| --- | --- | --- |
| `GLOBALPING_TOKEN` | Optional | Higher Globalping quota; anonymous use works with tighter limits |
| `UPSTASH_REDIS_REST_URL` | Server monitoring | Redis-compatible REST endpoint for scheduled checks |
| `UPSTASH_REDIS_REST_TOKEN` | Server monitoring | Auth token for the above |
| `MONITOR_TOKEN` | Server monitoring | Required `X-Monitor-Token` for monitor writes; otherwise anyone could edit targets |
| `CRON_SECRET` | Server monitoring + daily security cron | Bearer secret for `GET /api/monitor?cron=1` and `/api/cron` |
| `SUPABASE_URL` | Community | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Community | Server-side database and storage key (never sent to the browser) |
| `SUPABASE_STORAGE_BUCKET` | Optional | Image bucket, default `netforge` |
| `SUPABASE_ANON_KEY` | Optional | Lets the console verify RLS from the public side |
| `HUB_RATE_SECRET` | Recommended | Salt for rate-limit, risk and security-log hashes |

Also accepted: `KV_REST_API_URL` / `KV_REST_API_TOKEN` (Vercel KV naming).

`vercel.json` ships a daily cron (`/api/cron`, 04:00 UTC) that rolls up
analytics, purges expired data, refreshes the free threat feeds and prunes the
security log. It needs `CRON_SECRET`. Vercel Hobby allows a once-a-day cron;
more frequent schedules need Pro.

### Admin panel

The private admin panel lives at `/admin` and uses **password-only** authentication (no authenticator code), with an optional break-glass account from the environment. Without these variables the administrator account is created on the first visit and stored as a scrypt hash in `platform_settings`.

| Variable | Required for | Effect |
| --- | --- | --- |
| `ADMIN_USERNAME` | Optional | Admin login name (defaults to `netforgeadmin2026`) |
| `ADMIN_PASSWORD_HASH` | Admin login | scrypt hash of the admin password; login fails closed when unset |

Generate the hash locally and paste **only the hash** into the deployment environment:

```bash
node -e "const a=require('./lib/auth'); console.log(a.hashPassword('your-strong-password'))"
```

The password is verified server-side only, using the stored scrypt hash; no credential or secret is sent to the browser or committed to Git. Failed logins are rate limited and the account is temporarily locked after repeated failures. Sessions use HTTP-only, Secure, SameSite=Strict cookies, expire absolutely after 7 days, require a CSRF token for every write and can be revoked from the Security tab. There is no automatic password rotation and no predictable default password.

### Enabling real background monitoring

Browser monitoring is real but only runs while the tab is open. For checks that continue after the tab closes:

1. Create a free Upstash Redis database and set the four variables above.
2. Add a Vercel Cron Job (Pro plan) or an external scheduler (GitHub Actions, cron-job.org) calling:

```
GET https://<your-domain>/api/monitor?cron=1
Authorization: Bearer $CRON_SECRET
```

3. `GET /api/monitor` reports whether storage is configured. The monitoring page shows the same status.

The shipped `crons` entry is a once-a-day job, which a Hobby plan supports; a more frequent monitoring schedule needs Pro or an external scheduler.

## Data sources

Google Public DNS · Cloudflare 1.1.1.1 · AdGuard DNS (all DoH, keyless) · RIPEstat · RDAP bootstrap (rdap.org) · CertSpotter · crt.sh (fallback) · hstspreload.org · Globalping · ipwho.is, ipapi.co, IPinfo, iplocation.net · Natural Earth (map geometry). All are free at the volumes a diagnostic tool generates; none require a key except Globalping's optional token.

## Security

- **SSRF guard**: user-supplied URLs are rejected if they resolve to loopback, private, CGNAT, link-local, multicast, documentation, reserved or IPv6 ULA ranges. DNS is resolved once and the socket pinned to that address to prevent rebinding. Redirects are re-validated at each hop.
- **Header hygiene**: Host, Content-Length, Connection, Transfer-Encoding and proxy headers are stripped from playground requests; bodies are capped at 100 KB, responses at 1.2 MB.
- **Rate limits** per warm instance: DNS 90/min, TLS 45/min, site 40/min, IP 60/min, CT 25/min, Globalping 12/min, playground 20/min.
- **No secrets in the frontend.** Optional tokens live only in server environment variables. The playground warns that credentials typed into it pass through the NETFORGE server.
- Monitoring writes require `MONITOR_TOKEN`; scheduled runs require `CRON_SECRET`.
- **Community abuse protection**: markup/script injection, duplicates, floods, malicious links and spam patterns are refused or queued for review; posting/commenting/voting limits are configurable in the console.
- **Bot and risk analysis**: weighted header signals plus request frequency feed a score that only restricts the Community section, expires automatically and is reversible from the console. A single suspicious header never blocks a visitor.
- **Threat feeds**: free key-less IP/URL blocklists (ipsum, URLhaus hosts mirror, OpenPhish), cached and refreshed by the daily cron, fail-open.
- **Emergency lockdown** for posts, comments or the whole Community section, without touching any other tool.
- **Privacy-conscious logging**: 500 events / 14 days, salted hashes only, no passwords, tokens or full addresses.

The full design, thresholds, configuration, costs and limitations are in
[`docs/SECURITY.md`](docs/SECURITY.md).

## Known limitations

- ICMP ping, UDP traceroute and QUIC handshakes cannot be performed from a browser or a standard serverless function. Globalping probes provide real ping/traceroute; HTTP/3 is reported as advertised, not negotiated.
- `crt.sh` frequently times out; CertSpotter is the primary CT source. CT results can lag issuance.
- HTML analysis covers the initial document, not resources injected by JavaScript.
- The HTML checker is structural, not a W3C validator — the public validator API is rate-limited and unreliable.
- DNS cache checking compares public resolvers; it cannot inspect a specific ISP or OS cache.
- Geolocation is approximate and provider-dependent; routing data is authoritative-ish but mirrors can lag.
- Serverless functions have a 30 s cap, so very slow origins can time out.
- Background monitoring needs the Redis + scheduler setup above; browser monitoring stops when the tab closes.
- Historical uptime percentages only cover measurements actually recorded — there is no backfilled data.

## License

Same as the original repository.
