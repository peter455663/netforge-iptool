# NETFORGE API

All endpoints are same-origin JSON, implemented as Node serverless functions in `api/` and mirrored by `dev-server.cjs` locally. No API key is needed. Optional tokens are read only from server environment variables.

Error shape:

```json
{ "ok": false, "error": "human readable message" }
```

Status codes: `400` invalid input or blocked target, `404` unknown route, `429` rate limit, `501` feature needs configuration, `502` upstream failure, `504` timeout.

Every response that depends on a measurement includes `checkedAt` (ISO timestamp) and `source` where applicable. Nothing is cached beyond the short `Cache-Control` window on DNS responses.

---

## GET /api/dns

| Param | Values | Default |
| --- | --- | --- |
| `name` | domain, IP for PTR, `.` for root | required |
| `type` | A, AAAA, MX, TXT, NS, CNAME, SOA, SRV, CAA, PTR, DS, DNSKEY, TLSA, HTTPS | `A` |
| `action` | `query`, `multi`, `chain`, `recset`, `reverse` | `query` |
| `resolver` | `google`, `cloudflare`, `adguard` | `google` |

- `query` returns RCODE, flags, answer/authority/additional with TTLs, DNSSEC AD flag, `records` (answer without RRSIG/NSEC rows), timings.
- `multi` queries all three resolvers and adds `availability`, `consistent` and `ttlSpread`.
- `chain` walks root → TLD → zone with DS and DNSKEY records per level.
- `recset` returns several record types in one call (`A, AAAA, MX, TXT, NS, CNAME, SOA` plus requested extras).
- `reverse` builds and resolves the PTR name for an IP.

```bash
curl -s "/api/dns?name=example.com&type=SOA" | jq .
curl -s "/api/dns?action=multi&name=cloudflare.com&type=A" | jq .
```

## GET /api/tls

| Param | Values | Default |
| --- | --- | --- |
| `host` | hostname or URL | required |
| `port` | 1–65535 | `443` |
| `action` | `inspect`, `versions`, `ocsp`, `hsts`, `preload` | `inspect` |

- `inspect`: chain, leaf subject/issuer/SAN, validity, days remaining, fingerprints, negotiated protocol and cipher, trust result, HTTP status/HSTS.
- `versions`: attempts TLS 1.0 → 1.3 individually and reports which succeed.
- `ocsp`: builds the OCSP request from the chain and parses the response (`good` / `revoked` / `unknown`).
- `hsts` / `preload`: header parsing and hstspreload.org status.

```bash
curl -s "/api/tls?host=github.com" | jq '.tls.leaf.issuerText'
curl -s "/api/tls?host=github.com&action=ocsp" | jq .
```

## GET /api/site

| Param | Values |
| --- | --- |
| `url` | `http(s)://` URL or bare host |
| `action` | `analyze`, `redirect`, `waterfall`, `cache`, `cors`, `favicon`, `images`, `robots`, `sitemap`, `ttfb`, `compression`, `html`, `cookies`, `csp`, `og`, `mixed`, `http2`, `http3`, `monitor` |

`analyze` bundles redirect chain, final response, headers, HTML metadata, technologies, security header scoring, cookies, CSP, validation summary, TTFB samples and compression. Other actions return just their section.

`monitor` is the lightweight variant used by monitoring: status, TTFB, total time, byte count, title and a SHA-256 body hash for change detection.

SSRF rules apply; blocked targets return `400`.

```bash
curl -s "/api/site?url=https://example.com&action=redirect" | jq .
curl -s "/api/site?url=https://example.com&action=ttfb" | jq .
```

## GET /api/ip

| Param | Values |
| --- | --- |
| `resource` / `ip` / `domain` / `asn` | target |
| `action` | `lookup`, `geo`, `rdap`, `prefix`, `asn`, `neighbours`, `rpki`, `reputation` |

- `lookup`: RDAP + reverse DNS + routing + geolocation comparison.
- `prefix`: RIPEstat `prefix-overview` (aligned prefix, origins).
- `asn`: announced prefixes and holder.
- `neighbours`: left/right ASN neighbours for a graph.
- `rpki`: `valid` / `invalid` / `unknown` with validating ROAs (`resource` + aligned prefix required).
- `reputation`: DNSBL checks across public blocklists; `127.255.255.x` is treated as "not listed / unavailable", not "listed".

```bash
curl -s "/api/ip?action=rpki&resource=1.1.1.1" | jq .
curl -s "/api/ip?action=neighbours&asn=13335" | jq .
```

## GET /api/ct

| Param | Default |
| --- | --- |
| `domain` | required |
| `subdomains` | `0` |
| `limit` | `100` (max 500) |

Primary source CertSpotter, fallback crt.sh. Returns certificates with issuer, names, validity and `summary` counts.

## GET|POST /api/globalping

POST body:

```json
{ "type": "ping", "target": "example.com", "locations": [{ "magic": "Europe" }], "options": { "packets": 4 } }
```

Returns `{ id }`. Poll `GET /api/globalping?id=<id>` until `status` is `finished`. Types: `ping`, `traceroute`, `mtr`, `dns`, `http`. `GLOBALPING_TOKEN` raises the quota; anonymous use works.

## POST /api/ping

```json
{ "ip": "example.com", "port": 443 }
```

`ip` accepts a hostname, an IPv4/IPv6 address or a URL; `port` is optional (443 and 80 are tried by default). Returns `{ ip, family, port, reachable, latency_ms, minMs, maxMs, sent, received, attempts, http, mode }`.

The probe is a real TCP handshake plus an optional HTTP `HEAD`, measured from the server — a serverless runtime cannot send raw ICMP, and the response says so in `mode`/`note` instead of pretending otherwise. Private and reserved targets are blocked by the same guard as every other endpoint. Run `netforge_local.py` locally for genuine ICMP echo.

## POST /api/playground

```json
{ "url": "https://api.github.com/zen", "method": "GET", "headers": { "Accept": "text/plain" }, "body": null, "timeout": 20000 }
```

Methods: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS. Returns status, headers array and object, body (truncated at 300 KB), `bodyTruncated`, redirect chain, `remoteAddress`, `httpVersion` and timings (`totalMs`, `ttfbMs`, `dnsMs`).

Blocked: private/reserved destinations, forbidden methods, bodies over 100 KB, and attempts to override Host, Content-Length, Connection, Transfer-Encoding or proxy headers.

## GET|POST|DELETE /api/monitor

| Call | Auth | Purpose |
| --- | --- | --- |
| `GET /api/monitor` | none | Storage configured? number of monitors, last run |
| `POST /api/monitor` `{action:"add"\|"remove"\|"run"}` | `X-Monitor-Token` | Manage and run server-side monitors |
| `GET /api/monitor?cron=1` | `Authorization: Bearer $CRON_SECRET` | Run every due monitor once |

Without `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` the endpoint returns `501` with the setup steps rather than a fake result.

---

## Community access guard (VPN / Tor)

The community section is the only part of the site closed to anonymising networks. Every other tool keeps working for the same visitor.

| Item | Value |
| --- | --- |
| Tor detection | [Tor Project bulk exit list](https://check.torproject.org/torbulkexitlist), refreshed at most every 3 hours and stored in `platform_settings` (`tor:exits`) so cold starts do not refetch it |
| VPN / proxy detection | [ip-api.com](http://ip-api.com) free endpoint, `fields=proxy,hosting` — free tier, no API key, 45 lookups/minute from one server |
| Caching | one provider lookup per address per 24 hours (`platform_settings` `iprep:<hash>`), 10 minutes in memory; the exit list is 10 minutes in memory |
| Provider failure | fails open: an unavailable or rate-limited provider never marks a visitor as a VPN user |
| Quota guard | at most 30 provider lookups per minute per instance, then the verdict is treated as unknown |
| Stored data | only salted SHA-256 hashes (`HUB_RATE_SECRET` salt) of the address plus the verdict. Full addresses are never stored |
| Response | `403` with `{ok:false, restricted:true, kind:"tor"\|"vpn"\|"proxy"}` for JSON clients, and the white `403 Access Restricted` page for `Accept: text/html` |
| Protected | `/api/hub` in every mode: feed, post detail, images, post, comment, vote — checked before the body is read |
| Admin view | `GET /api/admin?action=security` returns `community` with the VPN / Tor / proxy detection counters, blocked attempts and the live state of both sources |

No environment variable is required. `HUB_RATE_SECRET` is optional but recommended: it salts the rate-limit and reputation hashes.

The ip-api free endpoint is HTTP-only and shared across all visitors of the deployment; the 45/minute limit is why verdicts are cached per address and why a burst of unknown addresses is answered as *unknown* instead of being blocked. If higher volume is expected, a paid ip-api or IPQualityScore plan can be plugged into `lib/community-guard.js`; that needs an API key, documented here, and is not configured by default.

---

## Community abuse, risk and lockdown

Full design, thresholds and configuration: [`docs/SECURITY.md`](SECURITY.md).

### Write responses

`POST /api/hub` (`action=post|comment|vote`) can now answer:

| Status | Body | Meaning |
| --- | --- | --- |
| `409` | `{ok:false, error:"…already submitted this exact text…"}` | duplicate content |
| `429` | `{ok:false, error:"HTML and JavaScript are not allowed…"}` | markup/script injection |
| `429` | `{ok:false, error:"The link … known malicious list…"}` | link host on a threat feed |
| `429` | `{ok:false, error:"…blocked as spam…"}` | spam score ≥ 90 |
| `429` | `{ok:false, rateLimited:true}` | hourly/daily limit reached |
| `429` | `{ok:false, restricted:true, retryAfter:<seconds>}` + `Retry-After` | temporary risk restriction |
| `503` | `{ok:false, locked:true}` | emergency lockdown switch |

A submission with a score of 35–89 is stored as `pending` (post) or `hidden`
(comment) for review instead of being refused.

### Admin actions (`/api/admin`)

All of these need a signed-in admin session **and** the `x-csrf-token` header.

| Action | Method | Body | Returns |
| --- | --- | --- | --- |
| `security-center` | GET | query: `category`, `severity`, `activity`, `q`, `page`, `limit` | events + stats + lockdown + limits + threats + risk + community + database |
| `database` | GET | `refresh=1` to bypass the 10-minute cache | RLS / storage probe result |
| `lockdown` | POST | `{community,posts,comments,reason}` | saved switches |
| `limits` | POST | `{limits:{post:{max},comment:{max},vote:{max}}}` | saved limits |
| `risk` | POST | `{op:"clear"}` | number of cleared risk states |
| `threats` | POST | `{op:"refresh"}` | per-feed result (counts, errors) |

Event fields: `at`, `category` (`community`, `bot`, `api`, `database`, `threat`,
`auth`, `system`), `type`, `severity` (`info`…`critical`), `action` (`allowed`,
`monitored`, `flagged`, `rate-limited`, `restricted`, `blocked`), `client`
(coarse UA class), `path`, `detail`, and `ip` (12-hex salted SHA-256 only).

### Threat feeds

| Feed | URL | Refresh |
| --- | --- | --- |
| ipsum | `raw.githubusercontent.com/stamparm/ipsum` | daily cron + manual |
| URLhaus hosts | `malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt` | daily cron + manual |
| OpenPhish | `openphish.com/feed.txt` | daily cron + manual |

Free, no key. `CRON_SECRET` must be set for the daily refresh; the manual button
works without it.

---

## Security notes

- Outbound URLs are resolved once and the connection pinned to that address; redirects are re-validated per hop.
- Blocked ranges: loopback, RFC1918, CGNAT, link-local, multicast, documentation, benchmark, reserved and IPv6 ULA.
- Rate limits are per warm serverless instance and reset each minute; cold starts reset them too.
- No credentials are accepted from or returned to the browser. Optional tokens exist only in the deployment environment.
