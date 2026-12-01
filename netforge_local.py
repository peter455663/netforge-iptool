#!/usr/bin/env python3
"""NETFORGE — self-hosted local server.

Serves the static website and the core JSON API (DNS, IP, site, TLS, CT,
Globalping, playground, monitor, ping) locally, with no third-party Python
packages. The Community HUB, admin panel and cron/track endpoints need the
hosted Supabase backend and are not available in this local build:

  * static files straight from this directory (all 131 tools),
  * /api/dns, /api/ip, /api/site, /api/tls, /api/ct, /api/globalping,
    /api/playground, /api/monitor and /api/ping,
  * a real ICMP echo for /api/ping when the platform has the ping command,
    with a TCP-handshake fallback and an honest `mode` field either way.

Run:  python3 netforge_local.py            (http://127.0.0.1:8765)
      python3 netforge_local.py --port 9000 --no-open

Requires Python 3.10+ and only the standard library. `openssl` on PATH adds
certificate-chain and OCSP detail; without it those fields say so instead of
inventing data. Every user-supplied URL passes the same SSRF guard as the
hosted build: private, loopback, link-local and reserved targets are refused.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import http.client
import ipaddress
import json
import mimetypes
import os
import re
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
import zipfile
import zlib
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

ROOT = Path(__file__).resolve().parent
SITE_FILES = ("index.html", "app2.js", "adv-core.js")
UA = "Mozilla/5.0 (compatible; NETFORGE/2.0; +https://netforge-iptool.vercel.app)"
JSON_UA = "NETFORGE/2.0 (+https://netforge-iptool.vercel.app; network diagnostics)"


# --------------------------------------------------------------------------- helpers

def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def clip(text, limit: int) -> str:
    s = "" if text is None else str(text)
    return s[:limit] + "…" if len(s) > limit else s


def header_value(v):
    if v is None:
        return None
    if isinstance(v, list):
        return ", ".join(str(x) for x in v)
    return str(v)


def round_ms(v):
    return None if v is None else int(round(v))


def first(*values):
    for v in values:
        if v not in (None, ""):
            return v
    return None


class ApiError(Exception):
    def __init__(self, message, status=400, **extra):
        super().__init__(message)
        self.status = status
        self.extra = extra


# --------------------------------------------------------------------------- SSRF guard

V4_BLOCKED = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
    "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.168.0.0/16",
    "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4",
    "240.0.0.0/4", "255.255.255.255/32",
)]
BAD_HOSTS = {
    "localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback",
    "metadata.google.internal", "metadata.google", "instance-data",
}
BAD_SUFFIXES = (".localhost", ".local", ".internal", ".intranet", ".home.arpa",
                ".lan", ".test", ".example", ".invalid")


def ip_blocked(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return True
    if ip.version == 4:
        return any(ip in net for net in V4_BLOCKED)
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        return True
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        return any(mapped in net for net in V4_BLOCKED)
    return False


def host_looks_local(hostname: str) -> bool:
    h = str(hostname or "").lower().rstrip(".")
    if not h:
        return True
    if h in BAD_HOSTS:
        return True
    if any(h.endswith(s) for s in BAD_SUFFIXES):
        return True
    return "." not in h  # bare single-label hostnames are internal by convention


def resolve_target(raw, protocols=("http:", "https:"), default_scheme="https"):
    """Validate a user-supplied URL and pin the address that passed the check."""
    if not isinstance(raw, str) or not raw.strip():
        raise ApiError("Enter a URL or hostname.")
    candidate = raw.strip()
    if not re.match(r"^[a-z][a-z0-9+.-]*://", candidate, re.I):
        candidate = default_scheme + "://" + candidate
    try:
        url = urlsplit(candidate)
    except ValueError:
        raise ApiError("That is not a valid URL. Include a hostname such as example.com.")
    scheme = (url.scheme + ":").lower()
    if scheme not in protocols:
        raise ApiError("Only " + " and ".join(p[:-1] for p in protocols) + " URLs are supported.")
    if url.username or url.password:
        raise ApiError("URLs containing credentials are not accepted.")
    hostname = (url.hostname or "").strip("[]")
    if not hostname:
        raise ApiError("That is not a valid URL. Include a hostname such as example.com.")
    try:
        port = url.port or (443 if scheme == "https:" else 80)
    except ValueError:
        raise ApiError("Invalid port.")
    if not (0 < port < 65536):
        raise ApiError("Port out of range.")
    if host_looks_local(hostname):
        raise ApiError("Local, private and internal hostnames are blocked. Use a public hostname.")

    addresses = []
    literal = None
    try:
        literal = ipaddress.ip_address(hostname)
    except ValueError:
        literal = None
    if literal is not None:
        if ip_blocked(str(literal)):
            raise ApiError("Private, loopback and reserved IP addresses are blocked.")
        addresses = [(str(literal), 6 if literal.version == 6 else 4)]
    else:
        try:
            infos = socket.getaddrinfo(hostname, port, proto=socket.IPPROTO_TCP)
        except (socket.gaierror, UnicodeError):
            raise ApiError("Could not resolve " + hostname + ". Check the hostname or DNS.", 502)
        seen = set()
        for info in infos:
            addr = info[4][0]
            if addr in seen:
                continue
            seen.add(addr)
            addresses.append((addr, 6 if ":" in addr else 4))
        if not addresses:
            raise ApiError("No DNS records found for " + hostname + ".", 502)
        for addr, _family in addresses:
            if ip_blocked(addr):
                raise ApiError(hostname + " resolves to a private or reserved address (" + addr + ") and was blocked.")

    normalized = url._replace(path=url.path or "/", fragment="").geturl()
    return {"url": url, "href": normalized, "hostname": hostname, "port": port,
            "address": addresses[0][0], "family": addresses[0][1], "addrs": addresses}


def validate_resource(raw) -> str:
    value = str(raw or "").strip()
    if not value or len(value) > 120:
        raise ApiError("Enter an IP address, CIDR block, ASN or domain.")
    try:
        ip = ipaddress.ip_address(value)
        if ip_blocked(str(ip)):
            raise ApiError("Private and reserved IP addresses are blocked.")
        return value
    except ValueError:
        pass
    if re.match(r"^(as)?\d{1,10}$", value, re.I):
        return re.sub(r"^as", "", value, flags=re.I)
    if re.match(r"^[0-9a-f:.]+/\d{1,3}$", value, re.I):
        base = value.split("/")[0]
        try:
            ip = ipaddress.ip_address(base)
        except ValueError:
            raise ApiError("Invalid CIDR block.")
        if ip_blocked(str(ip)):
            raise ApiError("Private and reserved ranges are blocked.")
        return value
    if re.match(r"^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$", value, re.I):
        return value.lower()
    raise ApiError("Unrecognised resource. Use an IP address, CIDR block, domain or ASN number.")


# --------------------------------------------------------------------------- HTTP client

class PinnedHTTPConnection(http.client.HTTPConnection):
    def __init__(self, host, port, pinned, timeout):
        super().__init__(host, port, timeout=timeout)
        self._pinned = pinned

    def connect(self):
        self.sock = socket.create_connection((self._pinned, self.port), self.timeout)


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, port, pinned, server_hostname, context, timeout):
        super().__init__(host, port, timeout=timeout, context=context)
        self._pinned = pinned
        self._server_hostname = server_hostname

    def connect(self):
        sock = socket.create_connection((self._pinned, self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(sock, server_hostname=self._server_hostname)
        except Exception:
            sock.close()
            raise


def decode_body(raw: bytes, encoding: str) -> bytes:
    enc = str(encoding or "").lower()
    try:
        if "gzip" in enc or "x-gzip" in enc:
            return gzip.decompress(raw)
        if "deflate" in enc:
            try:
                return zlib.decompress(raw)
            except zlib.error:
                return zlib.decompress(raw, -zlib.MAX_WBITS)
    except Exception:
        return raw
    return raw


def http_request(target, method="GET", headers=None, body=None, timeout=12,
                 max_bytes=900 * 1024, read_body=True, include_head=False,
                 verify=True, decode=True):
    """One request to an already-validated target, pinned to its checked address."""
    url = target["url"]
    https = (url.scheme or "https").lower() == "https"
    path = (url.path or "/")
    if url.query:
        path += "?" + url.query

    hdrs = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate",
        "Connection": "close",
        "Host": url.netloc,
    }
    for key, value in (headers or {}).items():
        hdrs[key] = value

    if https:
        context = ssl.create_default_context()
        if not verify:
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
        context.set_alpn_protocols(["http/1.1"])
        conn = PinnedHTTPSConnection(url.hostname, target["port"], target["address"],
                                     url.hostname, context, timeout)
    else:
        conn = PinnedHTTPConnection(url.hostname, target["port"], target["address"], timeout)

    payload = body.encode("utf-8") if isinstance(body, str) else body
    marks = {}
    started = time.perf_counter()
    cert_der = None
    try:
        conn.connect()
        marks["connect"] = (time.perf_counter() - started) * 1000
        if https:
            try:
                cert_der = conn.sock.getpeercert(binary_form=True)
                marks["tls"] = (time.perf_counter() - started) * 1000
            except Exception:
                cert_der = None
        try:
            conn.request(method, path, body=payload, headers=hdrs)
        except (BrokenPipeError, ConnectionResetError) as exc:
            raise ApiError("Connection reset by the target (" + type(exc).__name__ + ").", 502)
        resp = conn.getresponse()
        marks["ttfb"] = (time.perf_counter() - started) * 1000
        chunks, size, truncated = [], 0, False
        if read_body:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                size += len(chunk)
                if size <= max_bytes:
                    chunks.append(chunk)
                else:
                    truncated = True
                    keep = max_bytes - (size - len(chunk))
                    if keep > 0:
                        chunks.append(chunk[:keep])
                    break
        else:
            peek = resp.read(8192)
            size = len(peek or b"")
        marks["total"] = (time.perf_counter() - started) * 1000
    finally:
        try:
            conn.close()
        except Exception:
            pass

    raw = b"".join(chunks)
    header_list = list(resp.getheaders())
    headers_out = {}
    for key, value in header_list:
        k = key.lower()
        if k in headers_out:
            if isinstance(headers_out[k], list):
                headers_out[k].append(value)
            else:
                headers_out[k] = [headers_out[k], value]
        else:
            headers_out[k] = value
    cookies = [v for k, v in header_list if k.lower() == "set-cookie"]
    decoded = decode_body(raw, header_value(headers_out.get("content-encoding"))) if (read_body and decode) else raw
    text = decoded.decode("utf-8", "replace") if read_body else None

    return {
        "url": target["href"],
        "status": resp.status,
        "statusText": resp.reason,
        "httpVersion": "1.1",
        "headers": headers_out,
        "headerList": header_list,
        "setCookies": cookies,
        "body": text,
        "headBase64": base64.b64encode(raw[:65536]).decode("ascii") if include_head else None,
        "rawBytes": size,
        "bodyBytes": len(decoded) if read_body else 0,
        "truncated": truncated,
        "address": target["address"],
        "certDer": cert_der,
        "timings": {
            "dnsMs": 0,
            "connectMs": round_ms(marks.get("connect")),
            "tlsMs": round_ms(marks.get("tls")),
            "ttfbMs": round_ms(marks.get("ttfb")),
            "totalMs": round_ms(marks.get("total")),
        },
    }


def network_error(exc):
    """Map socket/SSL failures to the same human messages the hosted API returns."""
    if isinstance(exc, ApiError):
        return exc
    text = str(exc)
    if isinstance(exc, socket.gaierror):
        return ApiError("DNS lookup failed. (" + text + ")", 502)
    if isinstance(exc, ConnectionRefusedError):
        return ApiError("Connection refused by the target.", 502)
    if isinstance(exc, ConnectionResetError):
        return ApiError("Connection reset by the target.", 502)
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return ApiError("Request timed out.", 504)
    if isinstance(exc, ssl.SSLError):
        reason = getattr(exc, "reason", None) or text
        return ApiError("TLS handshake with the target failed: " + str(reason), 502)
    return ApiError("Request failed: " + text, 502)


def probe_chain(raw, method="GET", headers=None, body=None, timeout=12, max_hops=8,
                read_body=True, max_bytes=900 * 1024, max_body_chars=600000,
                default_scheme="https", include_head=False, verify=True):
    """Follow redirects by hand, re-validating and re-pinning every hop."""
    hops = []
    current = raw
    method = (method or "GET").upper()
    for index in range(max_hops):
        started = time.perf_counter()
        try:
            target = resolve_target(current, default_scheme=default_scheme)
            dns_ms = (time.perf_counter() - started) * 1000
            hop = http_request(target, method=method, headers=headers, body=body, timeout=timeout,
                               max_bytes=max_bytes, read_body=False, include_head=include_head,
                               verify=verify)
        except Exception as exc:
            raise network_error(exc)
        hop["method"] = method
        hop["hopIndex"] = index
        hop["timings"]["dnsMs"] = round_ms(dns_ms)
        hops.append(hop)
        location = header_value(hop["headers"].get("location"))
        if 300 <= hop["status"] < 400 and location:
            nxt = urllib.parse.urljoin(target["href"], location)
            hop["redirectTo"] = nxt
            current = nxt
            if hop["status"] == 303 or (hop["status"] in (301, 302) and method == "POST"):
                method, body = "GET", None
            continue
        try:
            final = http_request(target, method=method, headers=headers, body=body, timeout=timeout,
                                 max_bytes=max_bytes, read_body=read_body,
                                 include_head=include_head, verify=verify)
        except Exception as exc:
            raise network_error(exc)
        final["method"] = method
        final["hopIndex"] = index
        final["timings"]["dnsMs"] = round_ms(dns_ms)
        if isinstance(final.get("body"), str):
            final["body"] = final["body"][:max_body_chars]
        hops[-1] = final
        return {"finalUrl": target["href"], "final": final, "hops": hops,
                "request": {"method": method, "body": (str(body)[:200] if body else None)}}
    raise ApiError("More than " + str(max_hops) + " redirects. The chain looks circular.", 508)


def probe_resource(raw, method="GET", timeout=9, max_bytes=4096):
    started = time.perf_counter()
    try:
        target = resolve_target(raw, default_scheme="https")
        hop = http_request(target, method=method, timeout=timeout, max_bytes=max_bytes, read_body=False)
    except Exception as exc:
        raise network_error(exc)
    hop["timings"]["dnsMs"] = round_ms((time.perf_counter() - started) * 1000)
    return {"url": raw, "status": hop["status"], "type": header_value(hop["headers"].get("content-type")) or "",
            "bytes": hop["rawBytes"], "length": header_value(hop["headers"].get("content-length")),
            "ttfbMs": hop["timings"]["ttfbMs"], "totalMs": hop["timings"]["totalMs"],
            "timings": hop["timings"], "headers": hop["headers"]}


def http_fetch_json(url, timeout=12, max_bytes=8 * 1024 * 1024, headers=None, method="GET", body=None):
    """Fetch a public third-party JSON document (never a user-supplied target)."""
    current_url = url
    current_method = method
    current_body = body
    redirects_left = 5
    while True:
        parts = urlsplit(current_url)
        hdrs = {"User-Agent": JSON_UA, "Accept": "application/json, text/plain, */*"}
        for key, value in (headers or {}).items():
            hdrs[key] = value
        path = parts.path or "/"
        if parts.query:
            path += "?" + parts.query
        payload = current_body.encode("utf-8") if isinstance(current_body, str) else current_body
        context = ssl.create_default_context()
        conn = http.client.HTTPSConnection(parts.hostname, timeout=timeout, context=context) if parts.scheme == "https" else http.client.HTTPConnection(parts.hostname, timeout=timeout)
        started = time.perf_counter()
        try:
            conn.request(current_method, path, body=payload, headers=hdrs)
            resp = conn.getresponse()
            raw = resp.read(max_bytes)
            status = resp.status
            if status in (301, 302, 303, 307, 308) and redirects_left > 0:
                location = resp.getheader("Location")
                redirects_left -= 1
                if location:
                    current_url = urljoin(current_url, location)
                    if status in (301, 302, 303):
                        current_method = "GET"
                        current_body = None
                    continue
            if status >= 400:
                raise ApiError("Upstream service answered HTTP " + str(status) + " for " + parts.hostname + ".", 502)
            text = raw.decode("utf-8", "replace")
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                raise ApiError("Invalid JSON from " + parts.hostname + " (HTTP " + str(status) + ").", 502)
            return {"status": status, "json": data, "text": text,
                    "ms": round_ms((time.perf_counter() - started) * 1000)}
        except ApiError:
            raise
        except Exception as exc:
            raise network_error(exc)
        finally:
            try:
                conn.close()
            except Exception:
                pass
    raise ApiError("Too many redirects.", 502)

# =========================================================================== DNS layer

TYPE_BY_NAME = {
    "A": 1, "NS": 2, "CNAME": 5, "SOA": 6, "PTR": 12, "MX": 15, "TXT": 16, "AAAA": 28,
    "SRV": 33, "DS": 43, "RRSIG": 46, "NSEC": 47, "DNSKEY": 48, "TLSA": 52, "CAA": 257,
    "HTTPS": 65, "SVCB": 64, "SPF": 99, "NAPTR": 35,
}
NAME_BY_TYPE = {v: k for k, v in TYPE_BY_NAME.items()}
RCODES = {0: "NOERROR", 1: "FORMERR", 2: "SERVFAIL", 3: "NXDOMAIN", 4: "NOTIMP",
          5: "REFUSED", 6: "YXDOMAIN", 7: "YXRRSET", 8: "NXRRSET", 9: "NOTAUTH",
          10: "NOTZONE", 16: "BADVERS", 23: "BADCOOKIE"}
RESOLVERS = {
    "google": {"id": "google", "name": "Google Public DNS", "url": "https://dns.google/resolve",
               "note": "8.8.8.8 · DoH JSON"},
    "cloudflare": {"id": "cloudflare", "name": "Cloudflare 1.1.1.1",
                   "url": "https://cloudflare-dns.com/dns-query", "note": "1.1.1.1 · DoH JSON"},
    "adguard": {"id": "adguard", "name": "AdGuard DNS",
                "url": "https://dns.adguard-dns.com/resolve", "note": "94.140.14.14 · DoH JSON"},
}
ALG_NAMES = {8: "RSASHA256", 10: "RSASHA512", 13: "ECDSAP256SHA256", 14: "ECDSAP384SHA384",
             15: "ED25519", 5: "RSASHA1", 7: "RSASHA1-NSEC3-SHA1"}


def type_number(value) -> int:
    t = str(value or "A").upper()
    return TYPE_BY_NAME.get(t) or (int(t) if t.isdigit() else 1)


def rcodes_text(code: int) -> str:
    return RCODES.get(code, "RCODE_" + str(code))


def normalize_record(rec):
    return {"name": rec.get("name"), "type": NAME_BY_TYPE.get(rec.get("type"), str(rec.get("type"))),
            "typeCode": rec.get("type"), "ttl": rec.get("TTL"), "data": rec.get("data")}


def parse_dnskey(data):
    bits = str(data or "").split()
    if len(bits) < 4:
        return {"raw": data}
    try:
        flags = int(bits[0])
        algorithm = int(bits[2])
    except ValueError:
        return {"raw": data}
    pub = "".join(bits[3:])
    tag = 0
    try:
        key = base64.b64decode(re.sub(r"\s+", "", pub) + "=" * (-len(pub) % 4))
        rdata = bytes([(flags >> 8) & 255, flags & 255, int(bits[1]) & 255, algorithm & 255]) + key
        for i in range(0, len(rdata) - 1, 2):
            tag += (rdata[i] << 8) + (rdata[i + 1] if i + 1 < len(rdata) else 0)
            tag += (tag & 0xFFFF0000) >> 16
            tag &= 0xFFFF
    except Exception:
        tag = None
    return {"flags": flags, "keyTag": tag, "algorithm": algorithm,
            "algorithmName": ALG_NAMES.get(algorithm, "algorithm " + str(algorithm)),
            "ksk": (flags & 257) == 257, "zsk": (flags & 256) == 256}


def parse_caa(data):
    m = re.match(r'^(\d+)\s+(\S+)\s+"?([^"]*)"?$', str(data or "").strip())
    if not m:
        return {"raw": data}
    return {"flags": int(m.group(1)), "tag": m.group(2).lower(), "value": m.group(3), "raw": data}


def parse_mx(data):
    m = re.match(r"^(\d+)\s+(.+)$", str(data or "").strip())
    return {"preference": int(m.group(1)), "exchange": m.group(2).rstrip(".")} if m else {"raw": data}


def parse_srv(data):
    m = re.match(r"^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$", str(data or "").strip())
    if not m:
        return {"raw": data}
    return {"priority": int(m.group(1)), "weight": int(m.group(2)), "port": int(m.group(3)),
            "target": m.group(4).rstrip(".")}


def parse_soa(data):
    bits = str(data or "").split()
    if len(bits) < 7:
        return {"raw": data}
    try:
        return {"mname": bits[0].rstrip("."), "rname": bits[1].rstrip("."), "serial": int(bits[2]),
                "refresh": int(bits[3]), "retry": int(bits[4]), "expire": int(bits[5]),
                "minimum": int(bits[6])}
    except ValueError:
        return {"raw": data}


def extra_for(rtype, data):
    t = str(rtype).upper()
    if t == "DNSKEY":
        return parse_dnskey(data)
    if t == "CAA":
        return parse_caa(data)
    if t == "MX":
        return parse_mx(data)
    if t == "SRV":
        return parse_srv(data)
    if t == "SOA":
        return parse_soa(data)
    if t == "DS":
        bits = str(data or "").split()
        if len(bits) >= 4:
            try:
                return {"keyTag": int(bits[0]), "algorithm": int(bits[1]),
                        "digestType": int(bits[2]), "digest": "".join(bits[3:])}
            except ValueError:
                return {"raw": data}
        return {"raw": data}
    return None


def dns_query(name, rtype="A", resolver="google", dnssec=True, timeout=9):
    res = RESOLVERS.get(str(resolver).lower(), RESOLVERS["google"])
    t = str(rtype or "A").upper()
    url = (res["url"] + "?name=" + urllib.parse.quote(name, safe="") + "&type=" +
           urllib.parse.quote(t) + ("&do=1" if dnssec else ""))
    started = time.perf_counter()
    payload = http_fetch_json(url, timeout=timeout, max_bytes=512 * 1024,
                              headers={"Accept": "application/dns-json"})
    j = payload.get("json") or {}
    answer = []
    for rec in j.get("Answer") or []:
        item = normalize_record(rec)
        item["extra"] = extra_for(t, rec.get("data"))
        answer.append(item)
    authority = [normalize_record(r) for r in j.get("Authority") or []]
    additional = [normalize_record(r) for r in j.get("Additional") or []]
    status = int(j.get("Status") or 0)
    ttl_values = [a["ttl"] for a in answer if isinstance(a.get("ttl"), (int, float))]
    authenticated = bool(j.get("AD"))
    return {
        "resolver": res["id"], "resolverName": res["name"], "resolverNote": res["note"],
        "query": {"name": name, "type": t, "typeCode": type_number(t)},
        "status": status, "statusText": rcodes_text(status),
        "flags": {
            "authoritative": bool(j.get("AA")), "truncated": bool(j.get("TC")),
            "recursionDesired": bool(j.get("RD")), "recursionAvailable": bool(j.get("RA")),
            "authenticatedData": authenticated, "checkingDisabled": bool(j.get("CD")),
        },
        "dnssec": {"do": bool(dnssec), "authenticated": authenticated,
                   "note": "Resolver validated DNSSEC signatures (AD flag set)." if authenticated
                   else "Resolver did not set the AD flag for this answer."},
        "answer": answer, "authority": authority, "additional": additional,
        "records": [a for a in answer if a["type"] not in ("RRSIG", "NSEC", "NSEC3")],
        "answerCount": len(answer),
        "minTtl": min(ttl_values) if ttl_values else None,
        "maxTtl": max(ttl_values) if ttl_values else None,
        "comment": j.get("Comment"),
        "ms": round_ms((time.perf_counter() - started) * 1000),
        "source": "DNS over HTTPS · " + res["name"],
        "checkedAt": now_iso(),
    }


def summarize_keys(result):
    if not result or result.get("error"):
        return {"count": 0, "error": (result or {}).get("error", "unavailable")}
    keys = [a.get("extra") or {"raw": a.get("data")} for a in result.get("answer", [])
            if a.get("type") == "DNSKEY"]
    return {"count": len(keys), "keys": keys,
            "authenticatedData": bool(result.get("flags", {}).get("authenticatedData")),
            "status": result.get("statusText"),
            "algorithms": sorted({k.get("algorithmName") for k in keys if k.get("algorithmName")})}


def dnssec_chain(domain, resolver="google"):
    labels = [p for p in str(domain or "").rstrip(".").split(".") if p]
    if not labels:
        raise ApiError("Enter a domain name.")
    zones = [".".join(labels[i - 1:]) for i in range(len(labels), 0, -1)]
    levels = []
    try:
        root_key = dns_query(".", "DNSKEY", resolver=resolver, dnssec=True)
    except ApiError as exc:
        root_key = {"error": str(exc)}
    levels.append({"zone": ".", "role": "root", "dnskey": summarize_keys(root_key), "ds": None,
                   "note": "Root KSK/ZSK published in the root zone."})
    for i in range(len(zones) - 1, -1, -1):
        zone = zones[i]
        is_leaf = i == 0
        try:
            ds = dns_query(zone, "DS", resolver=resolver, dnssec=True)
        except ApiError as exc:
            ds = {"error": str(exc)}
        try:
            keys = dns_query(zone, "DNSKEY", resolver=resolver, dnssec=True)
        except ApiError as exc:
            keys = {"error": str(exc)}
        ds_info = {"error": ds["error"]} if ds.get("error") else {
            "status": ds.get("statusText"), "count": ds.get("answerCount", 0),
            "records": [a.get("extra") or {"raw": a.get("data")} for a in ds.get("answer", [])
                        if a.get("type") == "DS"]}
        levels.append({
            "zone": zone, "role": "leaf" if is_leaf else "parent",
            "ds": ds_info, "dnskey": summarize_keys(keys),
            "secure": bool(ds.get("answerCount") and keys.get("answerCount")
                           and keys.get("flags", {}).get("authenticatedData")),
            "note": "Leaf zone: DS at the parent proves the DNSKEY here." if is_leaf else "Delegation point.",
        })
    return {
        "domain": domain, "levels": levels,
        "summary": {
            "dnssecSigned": any((l["dnskey"] or {}).get("count", 0) > 0 for l in levels),
            "dsPresent": any((l.get("ds") or {}).get("count", 0) > 0 for l in levels),
            "validated": any((l["dnskey"] or {}).get("authenticatedData") for l in levels),
            "note": "AD flags come from the validating resolver; NETFORGE does not re-implement DNSSEC cryptography.",
        },
    }


def multi_resolver(name, rtype="A", dnssec=True):
    results = []
    for rid in ("google", "cloudflare", "adguard"):
        try:
            results.append(dns_query(name, rtype, resolver=rid, dnssec=dnssec))
        except ApiError as exc:
            results.append({"resolver": rid, "resolverName": RESOLVERS[rid]["name"],
                            "error": str(exc), "answer": [], "records": [], "answerCount": 0})
    for r in results:
        if not r.get("error"):
            r["records"] = [a for a in r.get("answer", []) if a.get("type") == str(rtype or "A").upper()]
    signatures = ["|".join(sorted(a.get("data") or "" for a in (r.get("records") or [])))
                  for r in results if not r.get("error")]
    ok = [r for r in results if not r.get("error")]
    ttls = [r["minTtl"] for r in ok if isinstance(r.get("minTtl"), (int, float))]
    return {
        "name": name, "type": str(rtype or "A").upper(), "results": results,
        "availability": {"total": len(results), "responding": len(ok), "failed": len(results) - len(ok)},
        "consistent": len(set(signatures)) <= 1,
        "ttlSpread": ({"min": min(ttls), "max": max(ttls), "spread": max(ttls) - min(ttls)} if ttls else None),
        "note": "Different TTLs indicate different cache ages between resolvers. This does not measure a specific resolver cache directly.",
        "checkedAt": now_iso(),
    }


def reverse_name(ip: str) -> str:
    value = str(ip or "").strip()
    if re.match(r"^\d{1,3}(\.\d{1,3}){3}$", value):
        return ".".join(reversed(value.split("."))) + ".in-addr.arpa"
    if ":" in value:
        try:
            expanded = ipaddress.ip_address(value).exploded.replace(":", "")
        except ValueError:
            raise ApiError("Enter an IPv4 or IPv6 address for reverse DNS.")
        return ".".join(reversed(expanded)) + ".ip6.arpa"
    raise ApiError("Enter an IPv4 or IPv6 address for reverse DNS.")


# =========================================================================== TLS layer

def _decode_cert(pem_text):
    """Decode a PEM certificate with the standard library."""
    handle = tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False)
    try:
        handle.write(pem_text)
        handle.close()
        return ssl._ssl._test_decode_cert(handle.name)  # noqa: SLF001 - stable CPython helper
    finally:
        try:
            os.unlink(handle.name)
        except OSError:
            pass


def _name_dict(name) -> dict:
    out = {}
    for rdn in name or ():
        for key, value in rdn:
            out.setdefault(key, value)
    return out


def _iso_date(value):
    if not value:
        return None
    text = " ".join(str(value).split())
    try:
        return datetime.strptime(text, "%b %d %H:%M:%S %Y GMT").replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")
    except ValueError:
        return None


def _cert_info(pem_text, der=None):
    try:
        info = _decode_cert(pem_text)
    except Exception:
        return None
    subject = _name_dict(info.get("subject"))
    issuer = _name_dict(info.get("issuer"))
    san = ", ".join(v for k, v in info.get("subjectAltName", ()) if k == "DNS")
    data = der if der is not None else ssl.PEM_cert_to_DER_cert(pem_text)
    sha1 = hashlib.sha1(data).hexdigest().upper()
    sha256 = hashlib.sha256(data).hexdigest().upper()
    return {
        "subject": subject,
        "issuer": issuer,
        "subjectText": ", ".join(subject.get(k, "")
                                 for k in ("commonName",) if subject.get(k)) or ", ".join(
                                     subject.get(k, "") for k in ("organizationName",) if subject.get(k)),
        "issuerText": ", ".join(issuer.get(k, "") for k in ("commonName",) if issuer.get(k)),
        "validFrom": _iso_date(info.get("notBefore")),
        "validTo": _iso_date(info.get("notAfter")),
        "serial": info.get("serialNumber"),
        "fingerprintSha1": ":".join(sha1[i:i + 2] for i in range(0, len(sha1), 2)),
        "fingerprintSha256": ":".join(sha256[i:i + 2] for i in range(0, len(sha256), 2)),
        "san": san or None,
        "isCA": None,
        "selfSigned": bool(subject and issuer and subject == issuer),
        "pem": pem_text,
    }


def _openssl_available() -> bool:
    try:
        subprocess.run(["openssl", "version"], capture_output=True, timeout=4, check=True)
        return True
    except Exception:
        return False


def openssl_chain(hostname, port=443, timeout=12):
    """Full served chain via `openssl s_client -showcerts` (empty list if unavailable)."""
    if not _openssl_available():
        return []
    try:
        proc = subprocess.run(
            ["openssl", "s_client", "-connect", hostname + ":" + str(port), "-servername", hostname,
             "-showcerts", "-verify_return_error" if False else "-verify_quiet"],
            input=b"", capture_output=True, timeout=timeout,
        )
        text = proc.stdout.decode("utf-8", "replace")
    except Exception:
        return []
    blocks = re.findall(r"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", text, re.S)
    chain = []
    for block in blocks:
        info = _cert_info(block + "\n")
        if info:
            chain.append(info)
    return chain


def handshake(hostname, address=None, family=4, port=443, min_version=None, max_version=None,
              verify=True, alpn=("h2", "http/1.1"), ciphers=None, timeout=9):
    if address is None:
        try:
            infos = socket.getaddrinfo(hostname, port, proto=socket.IPPROTO_TCP)
        except socket.gaierror:
            raise ApiError("DNS lookup failed for " + hostname + ".", 502)
        if not infos:
            raise ApiError("DNS lookup failed for " + hostname + ".", 502)
        address = infos[0][4][0]
        family = 6 if ":" in address else 4
    context = ssl.create_default_context()
    if not verify:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    try:
        context.set_alpn_protocols(list(alpn))
    except NotImplementedError:
        pass
    if min_version is not None:
        context.minimum_version = min_version
    if max_version is not None:
        context.maximum_version = max_version
    if ciphers:
        try:
            context.set_ciphers(ciphers)
        except ssl.SSLError:
            pass
    started = time.perf_counter()
    sock = socket.create_connection((address, port), timeout)
    try:
        tls_sock = context.wrap_socket(sock, server_hostname=hostname)
    except Exception:
        sock.close()
        raise
    try:
        cert_der = tls_sock.getpeercert(binary_form=True)
        cipher = tls_sock.cipher()
        result = {
            "address": address, "family": family,
            "ms": round_ms((time.perf_counter() - started) * 1000),
            "protocol": tls_sock.version(),
            "alpn": tls_sock.selected_alpn_protocol(),
            "cipher": {"name": cipher[0], "version": cipher[1], "bits": cipher[2]} if cipher else None,
            "certDer": cert_der,
            "certPem": ssl.DER_cert_to_PEM_cert(cert_der) if cert_der else None,
        }
        return result
    finally:
        try:
            tls_sock.close()
        except Exception:
            pass


def host_matches_cert(hostname, info) -> bool:
    patterns = []
    if info.get("san"):
        patterns.extend(s.strip() for s in info["san"].split(",") if s.strip())
    cn = (info.get("subject") or {}).get("commonName")
    if not patterns and cn:
        patterns = [cn]
    for pattern in patterns:
        if pattern == hostname:
            return True
        if pattern.startswith("*."):
            suffix = pattern[2:]
            if "." in hostname and hostname.split(".", 1)[1] == suffix:
                return True
    return False


def tls_inspect(hostname, port=443):
    try:
        target = resolve_target("https://" + hostname + ":" + str(port), protocols=("https:",))
    except ApiError:
        raise
    leaf = None
    trusted = False
    trust_error = None
    try:
        base = handshake(hostname, target["address"], target["family"], port, verify=False)
    except Exception as exc:
        raise network_error(exc)
    if base.get("certPem"):
        leaf = _cert_info(base["certPem"], base.get("certDer"))
    chain = openssl_chain(hostname, port)
    if not chain and leaf:
        chain = [leaf]
    if chain:
        chain[-1]["isCA"] = True if chain[-1].get("selfSigned") else chain[-1].get("isCA")
        leaf = leaf or chain[0]

    try:
        handshake(hostname, target["address"], target["family"], port, verify=True)
        trusted = True
    except Exception as exc:
        trust_error = str(getattr(exc, "reason", None) or exc)

    now = datetime.now(timezone.utc).timestamp()
    if leaf and leaf.get("validTo"):
        try:
            expiry = datetime.fromisoformat(leaf["validTo"].replace("Z", "+00:00")).timestamp()
            leaf["daysRemaining"] = int(-(-(expiry - now) // 86400))
            leaf["expired"] = expiry < now
        except ValueError:
            leaf["daysRemaining"] = None
            leaf["expired"] = None
        try:
            start = datetime.fromisoformat(leaf["validFrom"].replace("Z", "+00:00")).timestamp()
            leaf["notYetValid"] = start > now
        except (ValueError, TypeError):
            leaf["notYetValid"] = None

    return {
        "hostname": hostname, "port": port, "address": target["address"], "family": target["family"],
        "trusted": trusted, "trustError": trust_error,
        "protocol": base.get("protocol"), "alpn": base.get("alpn"), "cipher": base.get("cipher"),
        "keyExchange": None, "authorizationError": trust_error,
        "hostnameMatch": host_matches_cert(hostname, leaf) if leaf else None,
        "leaf": leaf, "chain": chain,
        "chainComplete": len(chain) > 1 and bool(chain[-1].get("selfSigned")),
        "handshakeMs": base.get("ms"),
        "checkedAt": now_iso(),
        "source": "Direct TLS handshake to " + hostname + ":" + str(port),
    }


def tls_versions(hostname, port=443):
    target = resolve_target("https://" + hostname + ":" + str(port), protocols=("https:",))
    versions = [
        ("TLSv1", "TLS 1.0", True, ssl.TLSVersion.TLSv1),
        ("TLSv1.1", "TLS 1.1", True, ssl.TLSVersion.TLSv1_1),
        ("TLSv1.2", "TLS 1.2", False, ssl.TLSVersion.TLSv1_2),
        ("TLSv1.3", "TLS 1.3", False, ssl.TLSVersion.TLSv1_3),
    ]
    results = []
    for version_id, label, legacy, enum in versions:
        try:
            info = handshake(hostname, target["address"], target["family"], port,
                             min_version=enum, max_version=enum,
                             ciphers="DEFAULT@SECLEVEL=0" if legacy else None, verify=False)
            results.append({"version": version_id, "label": label, "supported": True,
                            "cipher": (info.get("cipher") or {}).get("name"),
                            "ms": info.get("ms"), "protocol": info.get("protocol")})
        except ssl.SSLError as exc:
            reason = getattr(exc, "reason", None) or str(exc)
            results.append({"version": version_id, "label": label, "supported": False,
                            "error": str(reason).replace(" ", "_").upper()[:80]})
        except Exception as exc:
            results.append({"version": version_id, "label": label, "supported": False,
                            "error": type(exc).__name__.upper()})
    return {
        "hostname": hostname, "port": port, "address": target["address"], "results": results,
        "supported": [r["label"] for r in results if r["supported"]],
        "deprecated": [r["label"] for r in results if r["supported"] and r["version"] in ("TLSv1", "TLSv1.1")],
        "note": "Version support is measured by direct handshakes from this machine. TLS 1.0/1.1 probing lowers the OpenSSL security level locally.",
        "checkedAt": now_iso(),
    }


def ocsp_check(hostname, port=443):
    if not _openssl_available():
        return {"hostname": hostname, "available": False,
                "reason": "openssl is not installed, so the OCSP response cannot be requested or parsed.",
                "checkedAt": now_iso()}
    chain = openssl_chain(hostname, port)
    if len(chain) < 2:
        return {"hostname": hostname, "available": False,
                "reason": "The server did not send an issuer certificate, so an OCSP CertID cannot be built.",
                "checkedAt": now_iso()}
    leaf_pem, issuer_pem = chain[0]["pem"], chain[1]["pem"]
    proc = subprocess.run(["openssl", "x509", "-noout", "-ocsp_uri"], input=leaf_pem.encode(),
                          capture_output=True, timeout=10)
    url = proc.stdout.decode().strip().splitlines()[0] if proc.stdout.strip() else ""
    if not url:
        return {"hostname": hostname, "available": False,
                "reason": "This certificate has no OCSP responder URL (AIA id-ad-ocsp).",
                "checkedAt": now_iso()}
    try:
        resolve_target(url, protocols=("http:", "https:"))
    except ApiError as exc:
        return {"hostname": hostname, "available": False, "ocspUrl": url,
                "reason": "Responder URL was rejected by the safety check: " + str(exc),
                "checkedAt": now_iso()}
    leaf_file = tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False)
    issuer_file = tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False)
    try:
        leaf_file.write(leaf_pem)
        issuer_file.write(issuer_pem)
        leaf_file.close()
        issuer_file.close()
        proc = subprocess.run(
            ["openssl", "ocsp", "-issuer", issuer_file.name, "-cert", leaf_file.name,
             "-url", url, "-resp_text", "-noverify", "-timeout", "10"],
            capture_output=True, timeout=20,
        )
        out = (proc.stdout + proc.stderr).decode("utf-8", "replace")
    except Exception as exc:
        return {"hostname": hostname, "available": False, "ocspUrl": url,
                "reason": "OCSP request failed: " + str(exc), "checkedAt": now_iso()}
    finally:
        for handle in (leaf_file, issuer_file):
            try:
                os.unlink(handle.name)
            except OSError:
                pass

    status_match = re.search(r"Cert Status:\s*(\w+)", out)
    if not status_match:
        return {"hostname": hostname, "available": False, "ocspUrl": url,
                "reason": "OCSP responder did not return a usable response.",
                "checkedAt": now_iso()}
    def grab(label):
        m = re.search(label + r":\s*(.+)", out)
        return m.group(1).strip() if m else None
    return {
        "hostname": hostname, "available": True, "ocspUrl": url, "transport": "POST",
        "responderHost": urlsplit(url).hostname,
        "status": status_match.group(1).lower(),
        "responder": grab("Responder Id"),
        "producedAt": grab("Produced At"),
        "thisUpdate": grab("This Update"),
        "nextUpdate": grab("Next Update"),
        "revocationTime": grab("Revocation Time"),
        "revocationReason": grab("Revocation Reason"),
        "signatureNote": "Status is read from the CA responder response via openssl; the responder signature is not independently re-verified by NETFORGE.",
        "checkedAt": now_iso(),
    }


def parse_hsts(value):
    if not value:
        return {"present": False, "value": None, "maxAge": None, "includeSubDomains": False,
                "preload": False, "issues": ["Strict-Transport-Security header is missing."]}
    v = header_value(value)
    m = re.search(r"max-age\s*=\s*(\d+)", v, re.I)
    out = {"present": True, "value": v, "maxAge": int(m.group(1)) if m else None,
           "includeSubDomains": bool(re.search(r"includeSubDomains", v, re.I)),
           "preload": bool(re.search(r"preload", v, re.I)), "issues": []}
    if out["maxAge"] is None:
        out["issues"].append("max-age is missing or invalid; browsers ignore the policy without it.")
    elif out["maxAge"] < 15552000:
        out["issues"].append("max-age is " + str(out["maxAge"]) + "s; 15552000s (180 days) is the common minimum for preload.")
    if not out["includeSubDomains"]:
        out["issues"].append("includeSubDomains is not set, so subdomains are not covered.")
    return out

# =========================================================================== HTML analysis

TRACKERS = [
    ("Google Analytics", r"(?:googletagmanager\.com/gtag|google-analytics\.com|gtag\()"),
    ("Google Tag Manager", r"googletagmanager\.com/gtm\.js|GTM-[A-Z0-9]+"),
    ("Facebook Pixel", r"connect\.facebook\.net|fbq\("),
    ("Hotjar", r"static\.hotjar\.com|hj\("),
    ("Segment", r"cdn\.segment\.com/analytics"),
    ("Plausible", r"plausible\.io/js"),
    ("Matomo", r"matomo\.js|piwik\.js"),
    ("Cloudflare", r"cdnjs\.cloudflare\.com|cloudflareinsights"),
    ("Sentry", r"sentry-cdn|@sentry/"),
    ("Intercom", r"widget\.intercom\.io"),
    ("HubSpot", r"js\.hs-scripts\.com"),
    ("TikTok Pixel", r"analytics\.tiktok\.com"),
    ("LinkedIn Insight", r"snap\.licdn\.com"),
    ("Clarity", r"clarity\.ms"),
]


def decode_entities(value) -> str:
    text = str(value or "")
    text = re.sub(r"&amp;", "&", text, flags=re.I)
    text = re.sub(r"&lt;", "<", text, flags=re.I)
    text = re.sub(r"&gt;", ">", text, flags=re.I)
    text = re.sub(r"&quot;", '"', text, flags=re.I)
    text = re.sub(r"&#39;|&apos;", "'", text, flags=re.I)
    text = re.sub(r"&nbsp;", " ", text, flags=re.I)
    text = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), text)
    text = re.sub(r"&#x([0-9a-f]+);", lambda m: chr(int(m.group(1), 16)), text, flags=re.I)
    return text


def strip_tags(value) -> str:
    text = str(value or "")
    text = re.sub(r"<script[\s\S]*?</script>", " ", text, flags=re.I)
    text = re.sub(r"<style[\s\S]*?</style>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", decode_entities(text)).strip()


ATTR_RE = re.compile(r"""([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>`]+))""")


def attrs(tag) -> dict:
    out = {}
    for m in ATTR_RE.finditer(tag):
        value = m.group(3) if m.group(3) is not None else (m.group(4) if m.group(4) is not None else m.group(5) or "")
        out[m.group(1).lower()] = decode_entities(value)
    return out


def all_tags(source, name):
    return [{"tag": m.group(0), "attrs": attrs(m.group(0))}
            for m in re.finditer(r"<" + name + r"\b[^>]*>", source or "", flags=re.I)]


def extract_meta(source):
    metas = [t["attrs"] for t in all_tags(source, "meta") if "content" in t["attrs"]]
    by_key = {}
    for a in metas:
        key = str(a.get("property") or a.get("name") or a.get("http-equiv") or a.get("itemprop") or "").lower()
        if key:
            by_key[key] = a.get("content")
    return {"list": metas, "byKey": by_key}


def extract_title(source) -> str:
    m = re.search(r"<title[^>]*>([\s\S]*?)</title>", source or "", flags=re.I)
    return re.sub(r"\s+", " ", decode_entities(m.group(1))).strip() if m else ""


def absolute_url(href, base):
    try:
        return urllib.parse.urljoin(base, href)
    except Exception:
        return None


def extract_links(source, base):
    out = []
    for t in all_tags(source, "link"):
        a = t["attrs"]
        if not a.get("href"):
            continue
        out.append({"rel": str(a.get("rel") or "").lower(), "href": a.get("href") or "",
                    "type": a.get("type") or "", "sizes": a.get("sizes") or "",
                    "url": absolute_url(a["href"], base)})
    return out


def extract_resources(source, base):
    out = []

    def push(url, kind, extra=None):
        if not url or re.match(r"^(data:|javascript:|about:)", url, re.I):
            return
        absolute = absolute_url(url, base)
        if not absolute:
            return
        item = {"url": absolute, "kind": kind}
        item.update(extra or {})
        out.append(item)

    for s in all_tags(source, "script"):
        push(s["attrs"].get("src"), "script",
             {"async": "async" in s["attrs"], "defer": "defer" in s["attrs"],
              "module": s["attrs"].get("type") == "module"})
    for l in all_tags(source, "link"):
        rel = str(l["attrs"].get("rel") or "").lower()
        href = l["attrs"].get("href")
        if "stylesheet" in rel:
            push(href, "style")
        elif "preload" in rel:
            push(href, "preload:" + str(l["attrs"].get("as") or "other"))
        elif "icon" in rel:
            push(href, "icon")
        elif "font" in rel:
            push(href, "font")
    for i in all_tags(source, "img"):
        push(i["attrs"].get("src") or i["attrs"].get("data-src"), "image",
             {"alt": i["attrs"].get("alt"), "width": i["attrs"].get("width"),
              "height": i["attrs"].get("height"), "loading": i["attrs"].get("loading")})
    for f in all_tags(source, "iframe"):
        push(f["attrs"].get("src"), "iframe")
    for v in all_tags(source, "video"):
        push(v["attrs"].get("src") or v["attrs"].get("poster"), "media")
    for a in all_tags(source, "audio"):
        push(a["attrs"].get("src"), "media")
    return out


def analyze_html(source, page_url):
    source = source or ""
    meta = extract_meta(source)
    title = extract_title(source)
    resources = extract_resources(source, page_url)
    links = extract_links(source, page_url)
    anchors = all_tags(source, "a")
    images = [r for r in resources if r["kind"] == "image"]
    headings = {("h" + str(n)): len(re.findall(r"<h" + str(n) + r"\b", source, flags=re.I))
                for n in range(1, 7)}

    ids = [m.group(2) if m.group(2) is not None else m.group(3)
           for m in re.finditer(r"""\sid\s*=\s*("([^"]*)"|'([^']*)')""", source, flags=re.I)]
    seen, duplicate_ids = set(), []
    for ident in ids:
        if ident in seen and ident not in duplicate_ids:
            duplicate_ids.append(ident)
        seen.add(ident)

    scripts = all_tags(source, "script")
    external_scripts = [s for s in scripts if s["attrs"].get("src")]
    inline_script_count = len(re.findall(r"<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?</script>", source, flags=re.I))

    mixed = []
    if re.match(r"^https:", page_url or "", re.I):
        for m in re.finditer(r"""<(?:script|img|iframe|video|audio|source|link|form)\b[^>]*(?:src|href|action)\s*=\s*["'](http://[^"']+)""",
                             source, flags=re.I):
            mixed.append(m.group(1))
        for m in re.finditer(r"""srcset\s*=\s*["']([^"']+)["']""", source, flags=re.I):
            mixed.extend(re.findall(r"http://[^\s,'\"]+", m.group(1)))

    page_host = urlsplit(page_url or "").hostname
    third_party = [r for r in resources if urlsplit(r["url"]).hostname != page_host]
    trackers = [name for name, pattern in TRACKERS if re.search(pattern, source, flags=re.I)]

    lang = (re.search(r"""<html\b[^>]*\blang\s*=\s*["']([^"']+)""", source, flags=re.I) or [None, ""])[1] if re.search(
        r"""<html\b[^>]*\blang\s*=\s*["']([^"']+)""", source, flags=re.I) else ""
    doctype_m = re.search(r"<!doctype\s+([^>]+)>", source, flags=re.I)
    doctype = doctype_m.group(1) if doctype_m else ""
    charset = meta["byKey"].get("charset") or ""
    if not charset:
        cm = re.search(r"charset=([\w-]+)", str(meta["byKey"].get("content-type") or ""), flags=re.I)
        charset = cm.group(1) if cm else ""
    canonical = next((l for l in links if "canonical" in l["rel"]), None)

    ld_json = []
    for m in re.finditer(r"""<script[^>]+type\s*=\s*["']application/ld\+json["'][^>]*>([\s\S]*?)</script>""",
                         source, flags=re.I):
        try:
            ld_json.append(json.loads(m.group(1).strip()))
        except Exception:
            ld_json.append({"parseError": True, "sample": m.group(1).strip()[:120]})

    schema_types = []
    for item in ld_json:
        if isinstance(item, dict):
            value = item.get("@type")
            if isinstance(value, list):
                schema_types.extend(value)
            elif value:
                schema_types.append(value)

    h1_texts = [strip_tags(h) for h in re.findall(r"<h1\b[^>]*>([\s\S]*?)</h1>", source, flags=re.I)]
    third_hosts = []
    for r in third_party:
        host = urlsplit(r["url"]).hostname
        if host and host not in third_hosts:
            third_hosts.append(host)

    return {
        "title": title, "titleLength": len(title),
        "description": meta["byKey"].get("description") or "",
        "descriptionLength": len(meta["byKey"].get("description") or ""),
        "canonical": canonical["url"] if canonical else None,
        "robotsMeta": meta["byKey"].get("robots") or "",
        "viewport": meta["byKey"].get("viewport") or "",
        "charset": charset, "lang": lang, "doctype": doctype.strip(),
        "openGraph": {k: v for k, v in meta["byKey"].items() if k.startswith("og:")},
        "twitter": {k: v for k, v in meta["byKey"].items() if k.startswith("twitter:")},
        "headings": headings, "h1": [t for t in h1_texts if t],
        "images": {
            "total": len(images),
            "missingAlt": len([i for i in images if i.get("alt") is None]),
            "lazy": len([i for i in images if i.get("loading") == "lazy"]),
            "sample": images[:40],
        },
        "scripts": {
            "total": len(scripts), "external": len(external_scripts), "inline": inline_script_count,
            "async": len([s for s in external_scripts if "async" in s["attrs"]]),
            "defer": len([s for s in external_scripts if "defer" in s["attrs"]]),
        },
        "stylesheets": len([l for l in links if "stylesheet" in l["rel"]]),
        "inlineStyleBlocks": len(re.findall(r"<style\b[^>]*>[\s\S]*?</style>", source, flags=re.I)),
        "iframes": len(all_tags(source, "iframe")),
        "forms": len(all_tags(source, "form")),
        "resources": {"total": len(resources), "thirdParty": len(third_party), "list": resources[:80]},
        "thirdPartyHosts": third_hosts,
        "trackers": trackers,
        "mixedContent": list(dict.fromkeys(mixed)),
        "duplicateIds": duplicate_ids,
        "idCount": len(ids),
        "anchors": {
            "total": len(anchors),
            "empty": len([a for a in anchors
                          if not a["attrs"].get("href") or a["attrs"].get("href") == "#"
                          or re.match(r"^javascript:", a["attrs"].get("href") or "", re.I)]),
        },
        "structuredData": {"blocks": len(ld_json), "types": schema_types},
        "wordCount": len([w for w in strip_tags(source).split() if w]),
        "htmlBytes": len(source.encode("utf-8")),
        "relNext": [{"rel": l["rel"], "url": l["url"]} for l in links if l["rel"] in ("next", "prev")],
        "hreflang": [l["href"] for l in links if l["rel"] == "alternate" and l["href"]],
    }


def validate_html(source, analysis, headers):
    issues = []

    def add(severity, code, message):
        issues.append({"severity": severity, "code": code, "message": message})

    source = source or ""
    if not analysis["doctype"]:
        add("error", "doctype", "Missing <!doctype html> declaration.")
    elif not re.match(r"^html\b", analysis["doctype"], re.I):
        add("error", "doctype", "Doctype is not html: " + analysis["doctype"])
    if not analysis["lang"]:
        add("warning", "lang", "The <html> element has no lang attribute.")
    if not analysis["title"]:
        add("error", "title", "No <title> element found.")
    elif analysis["titleLength"] > 70:
        add("warning", "title-length", "Title is " + str(analysis["titleLength"]) + " characters (commonly 50–60 recommended).")
    if not analysis["description"]:
        add("warning", "description", "No meta description.")
    if analysis["headings"]["h1"] == 0:
        add("warning", "h1", "No <h1> heading found.")
    if analysis["headings"]["h1"] > 1:
        add("note", "h1-multiple", str(analysis["headings"]["h1"]) + " <h1> elements found.")
    if analysis["duplicateIds"]:
        add("error", "duplicate-id", "Duplicate id attributes: " + ", ".join(analysis["duplicateIds"][:6]))
    if analysis["images"]["missingAlt"]:
        add("warning", "img-alt", str(analysis["images"]["missingAlt"]) + " image(s) without an alt attribute.")
    if not analysis["charset"]:
        add("warning", "charset", "No charset declared in the document.")
    if not analysis["viewport"]:
        add("warning", "viewport", "No viewport meta tag; mobile layout may break.")
    if analysis["mixedContent"]:
        add("error", "mixed-content", str(len(analysis["mixedContent"])) + " insecure http:// resource reference(s) on an https page.")
    if re.search(r"<html[^>]*>", source, flags=re.I) and not re.search(r"</html>", source, flags=re.I):
        add("warning", "html-close", "Missing closing </html> tag.")
    open_div = len(re.findall(r"<div\b", source, flags=re.I))
    close_div = len(re.findall(r"</div>", source, flags=re.I))
    if open_div != close_div:
        add("note", "div-balance", "Unbalanced <div> tags: " + str(open_div) + " open vs " + str(close_div) + " close (may be HTML5-implied or a nesting error).")
    if not headers.get("content-type"):
        add("warning", "content-type-header", "Response has no Content-Type header.")
    return {
        "issues": issues,
        "counts": {
            "errors": len([i for i in issues if i["severity"] == "error"]),
            "warnings": len([i for i in issues if i["severity"] == "warning"]),
            "notes": len([i for i in issues if i["severity"] == "note"]),
        },
        "method": "NETFORGE structural checks (heuristic, not a W3C conformance run)",
    }


def parse_csp(value):
    out = {"raw": value or "", "directives": {}, "issues": []}
    if not value:
        out["issues"].append({"severity": "high", "message": "No Content-Security-Policy header."})
        return out
    for part in str(value).split(";"):
        bits = part.split()
        if bits:
            out["directives"][bits[0].lower()] = bits[1:]
    directives = out["directives"]
    if "'unsafe-inline'" in value:
        out["issues"].append({"severity": "high", "message": "Uses 'unsafe-inline' — inline script/style execution is allowed."})
    if "'unsafe-eval'" in value:
        out["issues"].append({"severity": "high", "message": "Uses 'unsafe-eval' — dynamic code evaluation is allowed."})
    if "*" in directives.get("script-src", []) or "*" in directives.get("default-src", []):
        out["issues"].append({"severity": "high", "message": "Wildcard * source allows any origin."})
    if "default-src" not in directives and "script-src" not in directives:
        out["issues"].append({"severity": "high", "message": "No default-src or script-src directive."})
    if "object-src" not in directives:
        out["issues"].append({"severity": "medium", "message": "No object-src directive (set to 'none' to block plugins)."})
    if "base-uri" not in directives:
        out["issues"].append({"severity": "low", "message": "No base-uri directive."})
    if "frame-ancestors" not in directives:
        out["issues"].append({"severity": "low", "message": "No frame-ancestors directive (X-Frame-Options may cover this)."})
    if "http://" in value:
        out["issues"].append({"severity": "medium", "message": "Allows plaintext http:// sources."})
    return out


def analyze_csp(headers):
    enforcing = header_value(headers.get("content-security-policy")) or ""
    report_only = header_value(headers.get("content-security-policy-report-only")) or ""
    main = parse_csp(enforcing)
    report = parse_csp(report_only) if report_only else None
    directives = list(main["directives"].keys())
    has_high = any(i["severity"] == "high" for i in main["issues"])
    has_medium = any(i["severity"] == "medium" for i in main["issues"])
    return {
        "present": bool(enforcing), "reportOnly": bool(report_only),
        "policy": enforcing, "reportOnlyPolicy": report_only,
        "directives": directives, "directiveSources": main["directives"],
        "directiveCount": len(directives), "issues": main["issues"],
        "grade": "F" if not enforcing else ("C" if has_high else ("B" if has_medium else "A")),
        "reportOnlyAnalysis": ({"directives": list(report["directives"].keys()), "issues": report["issues"]}
                               if report else None),
    }


def parse_cookies(set_cookies):
    out = []
    for raw in set_cookies or []:
        parts = [p.strip() for p in str(raw).split(";")]
        first_part = parts.pop(0) if parts else ""
        name, _, value = first_part.partition("=")
        cookie = {"name": name.strip(), "valueLength": len(value), "secure": False, "httpOnly": False,
                  "sameSite": None, "maxAge": None, "expires": None, "domain": None, "path": None,
                  "partitioned": False, "prefix": None,
                  "raw": (raw[:400] + "…") if len(str(raw)) > 400 else str(raw), "issues": []}
        for part in parts:
            key, _, val = part.partition("=")
            k = key.strip().lower()
            if k == "secure":
                cookie["secure"] = True
            elif k == "httponly":
                cookie["httpOnly"] = True
            elif k == "samesite":
                cookie["sameSite"] = val.strip()
            elif k == "max-age":
                cookie["maxAge"] = val.strip()
            elif k == "expires":
                cookie["expires"] = val.strip()
            elif k == "domain":
                cookie["domain"] = val.strip()
            elif k == "path":
                cookie["path"] = val.strip()
            elif k == "partitioned":
                cookie["partitioned"] = True
        if re.match(r"^__Host-", cookie["name"], re.I):
            cookie["prefix"] = "__Host-"
        elif re.match(r"^__Secure-", cookie["name"], re.I):
            cookie["prefix"] = "__Secure-"
        if not cookie["secure"]:
            cookie["issues"].append("Missing Secure flag.")
        if not cookie["httpOnly"]:
            cookie["issues"].append("Missing HttpOnly flag (JavaScript can read it).")
        if not cookie["sameSite"]:
            cookie["issues"].append("Missing SameSite attribute.")
        if cookie["sameSite"] and cookie["sameSite"].lower() == "none" and not cookie["secure"]:
            cookie["issues"].append("SameSite=None requires Secure.")
        if cookie["prefix"] == "__Host-" and not cookie["secure"]:
            cookie["issues"].append("__Host- prefix requires Secure.")
        out.append(cookie)
    return out


def parse_robots(text, base_url):
    lines = str(text or "").splitlines()
    groups, sitemaps, current = [], [], None
    for raw in lines:
        line = re.sub(r"#.*$", "", raw).strip()
        if not line or ":" not in line:
            continue
        field, _, value = line.partition(":")
        field, value = field.strip().lower(), value.strip()
        if field == "user-agent":
            if current is None or current["rules"]:
                current = {"agents": [], "rules": []}
                groups.append(current)
            current["agents"].append(value.lower())
        elif field in ("allow", "disallow") and current is not None:
            current["rules"].append({"type": field, "path": value})
        elif field == "crawl-delay" and current is not None:
            current["crawlDelay"] = value
        elif field == "sitemap":
            sitemaps.append(value)
    all_rules = []
    for group in groups:
        for rule in group["rules"]:
            item = dict(rule)
            item["agents"] = group["agents"]
            all_rules.append(item)
    disallow_all = any("*" in g["agents"] and any(r["type"] == "disallow" and r["path"] == "/" for r in g["rules"])
                       for g in groups)
    private = [r for r in all_rules if r["type"] == "disallow" and r["path"] and re.search(
        r"admin|login|private|account|cart|checkout|api|internal|backup|config|wp-admin|dashboard", r["path"], re.I)]
    return {
        "groups": [{"agents": g["agents"], "rules": len(g["rules"]), "crawlDelay": g.get("crawlDelay")}
                   for g in groups],
        "rules": all_rules[:300], "sitemaps": sitemaps, "disallowAll": disallow_all,
        "privatePaths": private[:20],
        "wildcardRules": len([r for r in all_rules if re.search(r"[*$]", r["path"])]),
        "lineCount": len(lines), "bytes": len(str(text or "").encode("utf-8")), "baseUrl": base_url,
    }


def robots_allows(parsed, pathname, agent):
    groups = parsed.get("groups") or []
    ua = str(agent or "netforge").lower()
    chosen = None
    for group in groups:
        if any(a != "*" and a in ua for a in group["agents"]):
            chosen = group
            break
    if chosen is None:
        chosen = next((g for g in groups if "*" in g["agents"]), None)
    if chosen is None:
        return {"allowed": True, "rule": None}
    agent_names = chosen["agents"]
    rules = [r for r in parsed.get("rules", [])
             if any(a in (r.get("agents") or []) for a in agent_names)]
    best = None
    for rule in rules:
        path = rule.get("path")
        if not path:
            continue
        pattern = re.escape(path).replace(r"\*", ".*")
        if path.endswith("$"):
            pattern = pattern[:-2] + "$"
        try:
            if re.match("^" + pattern, pathname):
                if best is None or len(rule["path"]) > len(best["path"]):
                    best = rule
        except re.error:
            continue
    if best is None:
        return {"allowed": True, "rule": None}
    return {"allowed": best["type"] == "allow", "rule": best}


def parse_sitemap(xml):
    xml = xml or ""
    urls = []
    for block in re.findall(r"<url>([\s\S]*?)</url>", xml, flags=re.I):
        loc = re.search(r"<loc>\s*([\s\S]*?)\s*</loc>", block, flags=re.I)
        if not loc:
            continue
        def grab(tag):
            m = re.search(r"<" + tag + r">\s*([\s\S]*?)\s*</" + tag + r">", block, flags=re.I)
            return m.group(1) if m else None
        urls.append({"loc": decode_entities(loc.group(1)).strip(), "lastmod": grab("lastmod"),
                     "changefreq": grab("changefreq"), "priority": grab("priority")})
    is_index = bool(re.search(r"<sitemapindex\b", xml, flags=re.I))
    children = []
    for block in re.findall(r"<sitemap>([\s\S]*?)</sitemap>", xml, flags=re.I):
        loc = re.search(r"<loc>\s*([\s\S]*?)\s*</loc>", block, flags=re.I)
        if loc:
            children.append(decode_entities(loc.group(1)).strip())
    return {"isIndex": is_index, "urls": urls, "children": children,
            "count": len(children) if is_index else len(urls)}


def detect_tech(headers, source, url):
    tech = []
    h = headers or {}
    source = source or ""

    def add(name, category, evidence):
        if not any(t["name"] == name for t in tech):
            tech.append({"name": name, "category": category, "evidence": evidence})

    server = str(header_value(h.get("server")) or "")
    powered = str(header_value(h.get("x-powered-by")) or "")
    generator = str(extract_meta(source)["byKey"].get("generator") or "")
    if re.search(r"cloudflare", server, re.I) or h.get("cf-ray"):
        add("Cloudflare", "CDN / edge", "cf-ray header")
    if h.get("x-vercel-id") or re.search(r"vercel", server, re.I):
        add("Vercel", "Hosting", "x-vercel-id header")
    if h.get("x-amz-cf-id") or re.search(r"cloudfront", str(header_value(h.get("via")) or ""), re.I):
        add("Amazon CloudFront", "CDN", "x-amz-cf-id header")
    if re.search(r"nginx", server, re.I):
        add("nginx", "Web server", "Server header")
    if re.search(r"apache", server, re.I):
        add("Apache", "Web server", "Server header")
    if re.search(r"LiteSpeed", server, re.I):
        add("LiteSpeed", "Web server", "Server header")
    if re.search(r"microsoft-iis", server, re.I):
        add("IIS", "Web server", "Server header")
    if re.search(r"gunicorn|uvicorn|werkzeug", server, re.I):
        add("Python WSGI server", "App server", "Server header")
    if re.search(r"express", powered, re.I):
        add("Express", "Framework", "x-powered-by: Express")
    if re.search(r"php", powered, re.I):
        add("PHP", "Language runtime", "x-powered-by header")
    if re.search(r"asp\.net", powered, re.I):
        add("ASP.NET", "Framework", "x-powered-by header")
    if h.get("x-drupal-cache") or re.search(r"Drupal", generator, re.I):
        add("Drupal", "CMS", "generator/cache header")
    if re.search(r"WordPress", generator, re.I) or re.search(r"wp-content|wp-includes", source, re.I):
        add("WordPress", "CMS", "wp-content assets / generator meta")
    if re.search(r"Shopify", server, re.I) or re.search(r"cdn\.shopify\.com", source, re.I):
        add("Shopify", "E-commerce", "Shopify CDN assets")
    if re.search(r"next\.js|__NEXT_DATA__", source, re.I) or h.get("x-nextjs-cache"):
        add("Next.js", "Framework", "Next.js runtime markers")
    if re.search(r"__NUXT__", source):
        add("Nuxt", "Framework", "Nuxt runtime markers")
    if re.search(r"data-reactroot|react-dom|__REACT", source, re.I):
        add("React", "JavaScript library", "React runtime markers")
    if re.search(r"data-v-|__VUE__|vue\.runtime", source, re.I):
        add("Vue.js", "JavaScript library", "Vue markers")
    if re.search(r"jquery", source, re.I):
        add("jQuery", "JavaScript library", "jquery script reference")
    if re.search(r"bootstrap", source, re.I):
        add("Bootstrap", "CSS framework", "bootstrap stylesheet/class")
    if re.search(r"tailwind", source, re.I):
        add("Tailwind CSS", "CSS framework", "tailwind markers")
    if re.search(r"google-analytics|googletagmanager", source, re.I):
        add("Google Analytics", "Analytics", "tag snippet")
    if re.search(r"fonts\.googleapis\.com", source, re.I):
        add("Google Fonts", "Fonts", "fonts.googleapis.com")
    if re.search(r"cdn\.jsdelivr\.net", source, re.I):
        add("jsDelivr", "CDN", "jsDelivr asset")
    if re.search(r"cdnjs\.cloudflare\.com", source, re.I):
        add("cdnjs", "CDN", "cdnjs asset")
    if re.search(r"unpkg\.com", source, re.I):
        add("unpkg", "CDN", "unpkg asset")
    if re.search(r"sentry", source, re.I):
        add("Sentry", "Monitoring", "Sentry SDK")
    if re.search(r"stripe\.com|js\.stripe", source, re.I):
        add("Stripe", "Payments", "Stripe.js")
    if re.search(r"application/ld\+json", source, re.I):
        add("JSON-LD", "Structured data", "ld+json block")
    if header_value(h.get("alt-svc")) and re.search(r"h3", str(header_value(h.get("alt-svc"))), re.I):
        add("HTTP/3 announced", "Protocol", "alt-svc h3")
    if h.get("strict-transport-security"):
        add("HSTS", "Security", "Strict-Transport-Security header")
    return tech


def image_dimensions(buf: bytes) -> dict:
    try:
        if len(buf) > 24 and buf[0] == 0x89 and buf[1] == 0x50:
            return {"format": "PNG", "width": int.from_bytes(buf[16:20], "big"),
                    "height": int.from_bytes(buf[20:24], "big")}
        if len(buf) > 10 and buf[:3] == b"GIF":
            return {"format": "GIF", "width": int.from_bytes(buf[6:8], "little"),
                    "height": int.from_bytes(buf[8:10], "little")}
        if len(buf) > 30 and buf[:4] == b"RIFF" and buf[8:12] == b"WEBP":
            return {"format": "WebP", "width": int.from_bytes(buf[26:28], "little") + 1,
                    "height": int.from_bytes(buf[28:30], "little") + 1}
        if len(buf) > 4 and buf[0] == 0xFF and buf[1] == 0xD8:
            i = 2
            while i < len(buf) - 9:
                if buf[i] != 0xFF:
                    i += 1
                    continue
                marker = buf[i + 1]
                length = int.from_bytes(buf[i + 2:i + 4], "big")
                if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                    return {"format": "JPEG", "height": int.from_bytes(buf[i + 5:i + 7], "big"),
                            "width": int.from_bytes(buf[i + 7:i + 9], "big")}
                i += 2 + length
            return {"format": "JPEG", "width": None, "height": None}
        if len(buf) > 30 and buf[4:8] == b"ftyp":
            return {"format": "AVIF/HEIF" if b"avif" in buf[8:20] or b"heic" in buf[8:20] else "MP4",
                    "width": None, "height": None}
    except Exception:
        pass
    return {"format": None, "width": None, "height": None}

# =========================================================================== website analysis

def audit_security(headers, page_url):
    checks = []

    def add(key, label, status, detail):
        checks.append({"key": key, "label": label, "status": status, "detail": detail})

    hsts = header_value(headers.get("strict-transport-security"))
    hsts_max = int((re.search(r"max-age\s*=\s*(\d+)", hsts, re.I) or [0, 0])[1]) if hsts else 0
    if not hsts:
        add("hsts", "Strict-Transport-Security", "fail", "Header missing; HTTPS is not enforced for future visits.")
    elif hsts_max < 15552000:
        add("hsts", "Strict-Transport-Security", "warn", "Present but max-age is " + str(hsts_max) + "s (under 180 days).")
    else:
        add("hsts", "Strict-Transport-Security", "pass",
            "max-age " + str(hsts_max) + "s" + (", includeSubDomains" if re.search(r"includeSubDomains", hsts, re.I) else ""))
    csp = header_value(headers.get("content-security-policy"))
    if not csp:
        add("csp", "Content-Security-Policy", "fail", "Header missing.")
    elif re.search(r"'unsafe-inline'|'unsafe-eval'", csp):
        add("csp", "Content-Security-Policy", "warn", "Present but allows unsafe-inline/unsafe-eval.")
    else:
        add("csp", "Content-Security-Policy", "pass", "Policy present (" + str(len(csp.split(";"))) + " directives).")
    xcto = header_value(headers.get("x-content-type-options"))
    if not xcto:
        add("xcto", "X-Content-Type-Options", "fail", "Missing; MIME sniffing is not disabled.")
    else:
        add("xcto", "X-Content-Type-Options", "pass" if re.search(r"nosniff", xcto, re.I) else "warn", xcto)
    xfo = header_value(headers.get("x-frame-options"))
    frame_ancestors = bool(csp and re.search(r"frame-ancestors", csp, re.I))
    if not xfo and not frame_ancestors:
        add("xfo", "Clickjacking protection", "fail", "Neither X-Frame-Options nor CSP frame-ancestors is set.")
    else:
        add("xfo", "Clickjacking protection", "pass", xfo or "CSP frame-ancestors")
    ref = header_value(headers.get("referrer-policy"))
    add("referrer", "Referrer-Policy", "pass" if ref else "warn", ref or "Missing; browsers default to strict-origin-when-cross-origin.")
    perm = header_value(headers.get("permissions-policy"))
    add("permissions", "Permissions-Policy", "pass" if perm else "warn", perm or "Missing; powerful browser features are not restricted.")
    coop = header_value(headers.get("cross-origin-opener-policy"))
    add("coop", "Cross-Origin-Opener-Policy", "pass" if coop else "warn", coop or "Missing.")
    corp = header_value(headers.get("cross-origin-resource-policy"))
    add("corp", "Cross-Origin-Resource-Policy", "pass" if corp else "warn", corp or "Missing.")
    acao = header_value(headers.get("access-control-allow-origin"))
    acac = header_value(headers.get("access-control-allow-credentials"))
    if acao == "*" and re.search(r"true", acac or "", re.I):
        add("cors", "CORS policy", "fail", "Wildcard origin with credentials is an invalid and risky combination.")
    else:
        add("cors", "CORS policy", "pass", ("Allow-Origin: " + acao) if acao else "No CORS headers (same-origin only by default).")
    server = header_value(headers.get("server"))
    powered = header_value(headers.get("x-powered-by"))
    add("server", "Server banner disclosure", "warn" if (server or powered) else "pass",
        " · ".join(x for x in (server, powered) if x) or "No server/technology banner.")
    https = bool(re.match(r"^https:", page_url or "", re.I))
    add("https", "HTTPS transport", "pass" if https else "fail", "TLS-encrypted response." if https else "Page is served over plaintext HTTP.")
    score = sum(1 if c["status"] == "pass" else 0.5 if c["status"] == "warn" else 0 for c in checks)
    pct = round(score / len(checks) * 100)
    return {
        "score": pct,
        "grade": "A" if pct >= 90 else "B" if pct >= 75 else "C" if pct >= 60 else "D" if pct >= 40 else "F",
        "passed": len([c for c in checks if c["status"] == "pass"]),
        "warnings": len([c for c in checks if c["status"] == "warn"]),
        "failed": len([c for c in checks if c["status"] == "fail"]),
        "checks": checks,
    }


def cache_info(headers):
    cc = header_value(headers.get("cache-control"))
    directives = {}
    if cc:
        for part in cc.split(","):
            key, _, value = part.strip().partition("=")
            directives[key.lower()] = value if value else True
    def number(name):
        value = directives.get(name)
        try:
            return int(value) if value is not True else None
        except (TypeError, ValueError):
            return None
    return {
        "cacheControl": cc, "directives": directives,
        "maxAge": number("max-age"), "sMaxAge": number("s-maxage"),
        "shared": bool(directives.get("public") or directives.get("s-maxage")),
        "etag": header_value(headers.get("etag")),
        "lastModified": header_value(headers.get("last-modified")),
        "age": header_value(headers.get("age")),
        "expires": header_value(headers.get("expires")),
        "vary": header_value(headers.get("vary")),
        "cdn": {
            "cloudflare": header_value(headers.get("cf-cache-status")),
            "vercel": header_value(headers.get("x-vercel-cache")),
            "fastly": header_value(headers.get("x-served-by")),
            "amazon": header_value(headers.get("x-cache")),
        },
    }


def compression_probe(url):
    modes = [("br", "br"), ("gzip", "gzip"), ("identity", "identity")]
    results = []
    for mode_id, header in modes:
        try:
            chain = probe_chain(url, headers={"Accept-Encoding": header}, max_bytes=800 * 1024,
                                read_body=True, max_body_chars=1000, timeout=12)
            final = chain["final"]
            encoding = header_value(final["headers"].get("content-encoding")) or "none"
            decoded = final["bodyBytes"] if "br" not in str(encoding).lower() else None
            results.append({
                "encodingRequested": mode_id, "status": final["status"], "contentEncoding": encoding,
                "wireBytes": final["rawBytes"], "decodedBytes": decoded,
                "transferCompressed": bool(final["headers"].get("content-encoding")),
                "vary": header_value(final["headers"].get("vary")),
            })
        except Exception as exc:
            results.append({"encodingRequested": mode_id, "error": str(exc)})
    identity = next((r for r in results if r["encodingRequested"] == "identity"), None)
    br = next((r for r in results if r["encodingRequested"] == "br"), None)
    best = "br" if br and not br.get("error") and br.get("transferCompressed") else (
        next((r["encodingRequested"] for r in results if r.get("transferCompressed")), "none"))
    savings = None
    if identity and br and identity.get("decodedBytes") and br.get("wireBytes"):
        savings = round((1 - br["wireBytes"] / identity["decodedBytes"]) * 100)
    return {"results": results, "best": best, "savingsVsIdentity": savings,
            "note": "Requested each encoding explicitly. Savings compare wire bytes with br against the decoded identity response."}


def ttfb_samples(url, count):
    samples = []
    for index in range(count):
        try:
            chain = probe_chain(url, method="HEAD", max_hops=6, timeout=10, read_body=False)
            final = chain["final"]
            timings = final["timings"]
            samples.append({
                "seq": index + 1, "status": final["status"], "url": chain["finalUrl"],
                "dnsMs": timings["dnsMs"], "connectMs": timings["connectMs"],
                "tlsMs": None if timings["tlsMs"] is None else max(0, timings["tlsMs"] - (timings["connectMs"] or 0)),
                "ttfbMs": timings["ttfbMs"], "totalMs": timings["totalMs"],
            })
        except Exception as exc:
            samples.append({"seq": index + 1, "error": str(exc)})
    ok = sorted(s["ttfbMs"] for s in samples if isinstance(s.get("ttfbMs"), (int, float)))
    summary = None
    if ok:
        summary = {"count": len(ok), "min": ok[0], "median": ok[len(ok) // 2],
                   "mean": round_ms(sum(ok) / len(ok)), "max": ok[-1], "spreadMs": ok[-1] - ok[0]}
    return {"samples": samples, "summary": summary,
            "note": "HEAD requests from this machine. TTFB includes DNS, TCP and TLS setup on the first hop."}


def redirect_checks(hops):
    out = []
    if len(hops) > 1:
        first = hops[0]
        out.append({"status": "info" if first["status"] < 400 else "warn",
                    "message": "Entry point answers " + str(first["status"]) + (" redirect." if first["status"] >= 300 else ".")})
    urls = [h["url"] for h in hops]
    if len(set(urls)) != len(urls):
        out.append({"status": "fail", "message": "Redirect loop detected: the same URL appears twice."})
    if len(hops) > 5:
        out.append({"status": "warn", "message": str(len(hops) - 1) + " redirects add latency; keep chains under 3."})
    if len(hops) > 1 and hops[0]["url"].startswith("http:") and hops[-1]["url"].startswith("https:"):
        out.append({"status": "pass", "message": "HTTP to HTTPS upgrade detected."})
    return out


def redirect_report(chain):
    return {
        "count": max(0, len(chain["hops"]) - 1),
        "finalUrl": chain["finalUrl"],
        "loop": False,
        "hops": [{
            "index": i, "url": hop["url"], "status": hop["status"], "method": hop["method"],
            "location": header_value(hop["headers"].get("location")),
            "type": header_value(hop["headers"].get("content-type")),
            "ttfbMs": hop["timings"]["ttfbMs"], "totalMs": hop["timings"]["totalMs"],
            "server": header_value(hop["headers"].get("server")),
            "cached": first(header_value(hop["headers"].get("cf-cache-status")),
                            header_value(hop["headers"].get("x-vercel-cache")),
                            header_value(hop["headers"].get("x-cache"))),
            "address": hop["address"],
        } for i, hop in enumerate(chain["hops"])],
        "checks": redirect_checks(chain["hops"]),
    }


def response_headers(headers):
    safe = {}
    for key, value in headers.items():
        if key == "set-cookie":
            safe[key] = "[cookie omitted — see Cookie Security Analyzer]"
        else:
            safe[key] = " | ".join(str(v) for v in value) if isinstance(value, list) else value
    return safe


def build_web_result(url, chain):
    final = chain["final"]
    headers = final["headers"]
    body = final["body"] or ""
    analysis = analyze_html(body, chain["finalUrl"])
    return {
        "url": url, "finalUrl": chain["finalUrl"], "status": final["status"],
        "statusText": final["statusText"], "ok": 200 <= final["status"] < 400,
        "ip": final["address"], "server": header_value(headers.get("server")),
        "contentType": header_value(headers.get("content-type")),
        "timings": {
            "dnsMs": final["timings"]["dnsMs"], "connectMs": final["timings"]["connectMs"],
            "tlsMs": None if final["timings"]["tlsMs"] is None else max(0, final["timings"]["tlsMs"] - (final["timings"]["connectMs"] or 0)),
            "ttfbMs": final["timings"]["ttfbMs"], "totalMs": final["timings"]["totalMs"],
        },
        "headers": headers, "headerList": final["headerList"], "html": analysis,
        "validation": validate_html(body, analysis, headers),
        "security": audit_security(headers, chain["finalUrl"]),
        "csp": analyze_csp(headers), "cookies": parse_cookies(final["setCookies"]),
        "tech": detect_tech(headers, body, chain["finalUrl"]), "cache": cache_info(headers),
        "responseBytes": final["rawBytes"], "truncated": final["truncated"],
        "hasBody": bool(body),
        "checkedAt": now_iso(),
        "source": "Direct HTTP request from this machine to " + final["address"],
    }


def http2_alpn(target):
    try:
        info = handshake(target["hostname"], target["address"], target["family"], target["port"], verify=False)
        return {"negotiated": info.get("alpn"), "http2": info.get("alpn") == "h2",
                "tlsVersion": info.get("protocol"), "cipher": (info.get("cipher") or {}).get("name")}
    except Exception as exc:
        return {"error": str(exc)}


def api_site(params):
    raw_url = first(params.get("url"), params.get("host"))
    if not raw_url:
        raise ApiError("Enter a website URL, for example https://example.com.")
    action = (params.get("action") or "analyze").lower()
    try:
        target = resolve_target(raw_url, default_scheme="https")
    except ApiError:
        raise
    base = target["href"]

    if action == "robots":
        robots_url = urllib.parse.urljoin(base, "/robots.txt")
        try:
            r = probe_chain(robots_url, max_hops=4, timeout=12, read_body=True, max_bytes=512 * 1024)
        except ApiError as exc:
            return 200, {"url": base, "found": False, "error": str(exc),
                         "sitemapGuess": urllib.parse.urljoin(base, "/sitemap.xml"), "checkedAt": now_iso()}
        final = r["final"]
        content_type = header_value(final["headers"].get("content-type")) or "text/plain"
        if final["status"] != 200 or not re.search(r"text|xml", content_type, re.I):
            return 200, {"url": base, "robotsUrl": robots_url, "found": False, "status": final["status"],
                         "note": "No usable robots.txt at " + robots_url + " (HTTP " + str(final["status"]) + ").",
                         "checkedAt": now_iso()}
        parsed = parse_robots(final["body"], base)
        tests = []
        for raw_path in (params.get("test") or "/,/admin,/?query=1").split(",")[:8]:
            path = raw_path.strip() or "/"
            entry = {"path": path}
            entry.update(robots_allows(parsed, path, params.get("agent") or "netforge"))
            tests.append(entry)
        return 200, {
            "url": base, "robotsUrl": robots_url, "found": True, "status": final["status"],
            "contentType": content_type,
            "headers": {"cache-control": header_value(final["headers"].get("cache-control")),
                        "last-modified": header_value(final["headers"].get("last-modified"))},
            "bytes": final["rawBytes"], "text": clip(final["body"] or "", 20000),
            "parsed": parsed, "tests": tests, "sitemaps": parsed["sitemaps"],
            "note": "Rules are evaluated with longest-match precedence (RFC 9309) for the tested paths.",
            "checkedAt": now_iso(), "source": "Direct fetch of " + robots_url,
        }

    if action == "sitemap":
        sitemap_url = params.get("sitemap") or urllib.parse.urljoin(base, "/sitemap.xml")
        try:
            r = probe_chain(sitemap_url, max_hops=5, timeout=14, read_body=True, max_bytes=3 * 1024 * 1024)
        except ApiError as exc:
            return 200, {"url": base, "sitemapUrl": sitemap_url, "found": False, "error": str(exc), "checkedAt": now_iso()}
        final = r["final"]
        body = final["body"] or ""
        if final["status"] != 200 or not re.search(r"<(urlset|sitemapindex)\b", body, re.I):
            return 200, {"url": base, "sitemapUrl": sitemap_url, "found": False, "status": final["status"],
                         "contentType": header_value(final["headers"].get("content-type")),
                         "note": "No XML sitemap found at " + sitemap_url + " (HTTP " + str(final["status"]) + ").",
                         "checkedAt": now_iso()}
        parsed = parse_sitemap(body)
        children = []
        if parsed["isIndex"]:
            for child in parsed["children"][:4]:
                try:
                    cr = probe_chain(child, max_hops=4, timeout=12, read_body=True, max_bytes=3 * 1024 * 1024)
                    cp = parse_sitemap(cr["final"]["body"] or "")
                    children.append({"url": child, "status": cr["final"]["status"], "count": cp["count"],
                                     "sample": cp["urls"][:3]})
                except ApiError as exc:
                    children.append({"url": child, "error": str(exc)})
        hosts = {}
        for entry in parsed["urls"]:
            host = urlsplit(entry["loc"]).hostname
            if host:
                hosts[host] = hosts.get(host, 0) + 1
        all_urls = parsed["urls"] + [u for c in children for u in c.get("sample", [])]
        lastmods = sorted((u["lastmod"] for u in parsed["urls"] if u.get("lastmod")), reverse=True)[:5]
        return 200, {
            "url": base, "sitemapUrl": sitemap_url, "found": True, "status": final["status"],
            "bytes": final["rawBytes"], "isIndex": parsed["isIndex"], "count": parsed["count"],
            "childSitemaps": children,
            "hosts": [{"host": h, "count": c} for h, c in hosts.items()],
            "sample": all_urls[:50], "lastmods": lastmods,
            "note": "Sitemap index: counts are from the index and the first child sitemaps fetched." if parsed["isIndex"]
                    else "URL set parsed from the XML.",
            "checkedAt": now_iso(), "source": "Direct fetch of " + sitemap_url,
        }

    if action == "favicon":
        chain = probe_chain(base, max_hops=5, timeout=12, read_body=True, max_bytes=600 * 1024)
        links = [l for l in extract_links(chain["final"]["body"] or "", chain["finalUrl"]) if "icon" in l["rel"]]
        candidates = [{"url": l["url"], "rel": l["rel"], "sizes": l["sizes"], "source": "link tag"}
                      for l in links if l["url"] and re.match(r"^https?:", l["url"], re.I)]
        for guess in ("/favicon.ico", "/apple-touch-icon.png", "/favicon-32x32.png"):
            absolute = urllib.parse.urljoin(chain["finalUrl"], guess)
            if not any(c["url"] == absolute for c in candidates):
                candidates.append({"url": absolute, "rel": "guess", "sizes": "", "source": "convention"})
        results = []
        for candidate in candidates[:8]:
            try:
                r = probe_chain(candidate["url"], max_hops=3, timeout=9, read_body=True,
                                max_bytes=200 * 1024, include_head=True)
                final = r["final"]
                raw = base64.b64decode(final["headBase64"]) if final.get("headBase64") else b""
                dim = image_dimensions(raw)
                ctype = header_value(final["headers"].get("content-type")) or ""
                results.append({
                    "url": candidate["url"], "rel": candidate["rel"], "sizes": candidate["sizes"],
                    "source": candidate["source"], "status": final["status"], "contentType": ctype,
                    "bytes": final["rawBytes"],
                    "dimensions": (str(dim["width"]) + "×" + str(dim["height"])) if dim["width"] else None,
                    "format": dim["format"],
                    "valid": (final["status"] == 200 and bool(re.search(r"image/", ctype, re.I))) or bool(dim["format"]),
                })
            except ApiError as exc:
                results.append({"url": candidate["url"], "source": candidate["source"], "status": None,
                                "error": str(exc), "valid": False})
        return 200, {
            "page": base, "finalUrl": chain["finalUrl"],
            "declared": [{"url": l["url"], "rel": l["rel"], "sizes": l["sizes"]} for l in links],
            "results": results, "found": [r for r in results if r.get("valid")],
            "checks": [
                {"status": "pass" if links else "warn",
                 "message": "Favicon declared in the HTML head." if links
                 else 'No <link rel="icon"> declaration; browsers fall back to /favicon.ico.'},
                {"status": "info" if any(r.get("format") == "SVG" for r in results) else "note",
                 "message": "SVG icons scale best; ICO is the legacy fallback."},
                {"status": "warn" if any((r.get("bytes") or 0) > 100000 for r in results) else "pass",
                 "message": "Large icon files were " + ("found" if any((r.get("bytes") or 0) > 100000 for r in results) else "not found") + " (over 100 KB)."},
            ],
            "note": "Icons are fetched from the live site and inspected from the first 64 KB of each file.",
            "checkedAt": now_iso(),
        }

    if action == "cache":
        chain = probe_chain(base, max_hops=6, timeout=12, read_body=False)
        cache = cache_info(chain["final"]["headers"])
        revalidation = None
        conditional = {}
        if cache["etag"]:
            conditional["If-None-Match"] = cache["etag"]
        if cache["lastModified"]:
            conditional["If-Modified-Since"] = cache["lastModified"]
        if conditional:
            try:
                r = probe_chain(chain["finalUrl"], headers=conditional, max_hops=3, read_body=False, timeout=10)
                revalidation = {"status": r["final"]["status"], "notModified": r["final"]["status"] == 304,
                                "ms": r["final"]["timings"]["totalMs"], "sent": conditional}
            except ApiError as exc:
                revalidation = {"error": str(exc), "sent": conditional}
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "cache": cache, "revalidation": revalidation,
            "summary": {
                "cacheable": bool(cache["maxAge"] or cache["sMaxAge"] or cache["etag"] or cache["lastModified"])
                             and not cache["directives"].get("no-store"),
                "ttl": cache["sMaxAge"] or cache["maxAge"] or None,
                "validator": "ETag" if cache["etag"] else ("Last-Modified" if cache["lastModified"] else "none"),
                "note": "CDN cache status is only reported when the provider exposes it (cf-cache-status, x-vercel-cache, x-cache).",
            },
            "checkedAt": now_iso(), "source": "Response headers + conditional revalidation request",
        }

    if action == "cors":
        origin = params.get("origin") or "https://probe.netforge.example"
        preflight = None
        try:
            r = probe_chain(base, method="OPTIONS", headers={
                "Origin": origin, "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "content-type"}, max_hops=3, timeout=10, read_body=False)
            h = r["final"]["headers"]
            preflight = {"status": r["final"]["status"],
                         "allowOrigin": header_value(h.get("access-control-allow-origin")),
                         "allowMethods": header_value(h.get("access-control-allow-methods")),
                         "allowHeaders": header_value(h.get("access-control-allow-headers")),
                         "allowCredentials": header_value(h.get("access-control-allow-credentials")),
                         "maxAge": header_value(h.get("access-control-max-age"))}
        except ApiError as exc:
            preflight = {"error": str(exc)}
        simple = None
        try:
            r = probe_chain(base, headers={"Origin": origin}, max_hops=4, timeout=10, read_body=False)
            h = r["final"]["headers"]
            allow = header_value(h.get("access-control-allow-origin"))
            simple = {"status": r["final"]["status"], "allowOrigin": allow,
                      "allowCredentials": header_value(h.get("access-control-allow-credentials")),
                      "exposeHeaders": header_value(h.get("access-control-expose-headers")),
                      "vary": header_value(h.get("vary")), "reflectsOrigin": allow == origin,
                      "wildcard": allow == "*", "allowed": allow in ("*", origin)}
        except ApiError as exc:
            simple = {"error": str(exc)}
        return 200, {"url": base, "testOrigin": origin, "simple": simple, "preflight": preflight,
                     "note": "CORS is simulated by sending the Origin header from the server. Browsers additionally enforce private-network and mixed-content rules that a server-side test cannot reproduce.",
                     "checkedAt": now_iso(), "source": "Direct requests with a test Origin header"}

    if action == "ttfb":
        samples = ttfb_samples(base, min(6, max(1, int(params.get("samples") or 4))))
        payload = {"url": base, "checkedAt": now_iso(), "source": "Direct HEAD requests"}
        payload.update(samples)
        return 200, payload

    if action == "redirect":
        chain = probe_chain(base, max_hops=10, timeout=12, read_body=False)
        payload = {"url": base, "checkedAt": now_iso(),
                   "source": "Manual redirect following with per-hop validation"}
        payload.update(redirect_report(chain))
        return 200, payload

    if action == "compression":
        return 200, {"url": base, "compression": compression_probe(base), "checkedAt": now_iso(),
                     "source": "Repeated requests with explicit Accept-Encoding values"}

    if action == "cookies":
        chain = probe_chain(base, max_hops=6, timeout=12, read_body=False)
        cookies = parse_cookies(chain["final"]["setCookies"])
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "cookieCount": len(cookies), "cookies": cookies,
            "summary": {"secure": len([c for c in cookies if c["secure"]]),
                        "httpOnly": len([c for c in cookies if c["httpOnly"]]),
                        "sameSite": len([c for c in cookies if c["sameSite"]]),
                        "withIssues": len([c for c in cookies if c["issues"]])},
            "note": "Only cookies set on this first response are visible. Cookies set later by JavaScript or on other routes are not observed.",
            "checkedAt": now_iso(), "source": "Set-Cookie headers from the response",
        }

    if action == "monitor":
        chain = probe_chain(base, max_hops=6, timeout=13, read_body=True, max_bytes=500 * 1024, max_body_chars=400000)
        body = chain["final"]["body"] or ""
        analysis = analyze_html(body, chain["finalUrl"])
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "ok": chain["final"]["status"] < 400,
            "ttfbMs": chain["final"]["timings"]["ttfbMs"], "totalMs": chain["final"]["timings"]["totalMs"],
            "bytes": chain["final"]["rawBytes"],
            "contentHash": hashlib.sha256(body.encode("utf-8")).hexdigest(),
            "title": analysis["title"] or None, "server": header_value(chain["final"]["headers"].get("server")),
            "checkedAt": now_iso(), "source": "Direct HTTP request · body SHA-256 of the served HTML",
        }

    if action == "csp":
        chain = probe_chain(base, max_hops=6, timeout=12, read_body=False)
        h = chain["final"]["headers"]
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "csp": analyze_csp(h),
            "otherHeaders": {k: header_value(h.get(k)) for k in (
                "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy")},
            "checkedAt": now_iso(), "source": "Content-Security-Policy header parsed on the server",
        }

    if action == "og":
        chain = probe_chain(base, max_hops=6, timeout=13, read_body=True, max_bytes=900 * 1024)
        analysis = analyze_html(chain["final"]["body"] or "", chain["finalUrl"])
        og_image = analysis["openGraph"].get("og:image") or analysis["twitter"].get("twitter:image")
        image = None
        if og_image:
            try:
                absolute = urllib.parse.urljoin(chain["finalUrl"], og_image)
                r = probe_chain(absolute, max_hops=3, timeout=9, read_body=True, max_bytes=120 * 1024, include_head=True)
                raw = base64.b64decode(r["final"]["headBase64"]) if r["final"].get("headBase64") else b""
                dim = image_dimensions(raw)
                image = {"url": og_image, "status": r["final"]["status"],
                         "contentType": header_value(r["final"]["headers"].get("content-type")),
                         "bytes": r["final"]["rawBytes"], "width": dim["width"], "height": dim["height"],
                         "format": dim["format"]}
            except ApiError as exc:
                image = {"url": og_image, "error": str(exc)}
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "title": analysis["openGraph"].get("og:title") or analysis["title"] or None,
            "description": analysis["openGraph"].get("og:description") or analysis["description"] or None,
            "og": analysis["openGraph"], "twitter": analysis["twitter"], "image": image,
            "missing": [k for k in ("og:title", "og:description", "og:image") if not analysis["openGraph"].get(k)],
            "fallbackTitle": analysis["title"], "fallbackDescription": analysis["description"],
            "note": "Values are read from meta tags in the HTML. No social platform is contacted.",
            "checkedAt": now_iso(), "source": "HTML meta tags (Open Graph / Twitter card)",
        }

    if action == "mixed":
        chain = probe_chain(base, max_hops=6, timeout=13, read_body=True, max_bytes=900 * 1024)
        analysis = analyze_html(chain["final"]["body"] or "", chain["finalUrl"])
        https = bool(re.match(r"^https:", chain["finalUrl"], re.I))
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "https": https,
            "mixedContent": analysis["mixedContent"], "count": len(analysis["mixedContent"]),
            "inspectedResources": analysis["resources"]["total"],
            "note": ("Insecure subresources referenced in the initial HTML. Resources injected by scripts at runtime are not visible to this scan."
                     if https else "The page is not served over HTTPS, so mixed-content rules do not apply; the whole page is plaintext."),
            "checkedAt": now_iso(), "source": "HTML parsed for http:// subresources",
        }

    if action == "http2":
        chain = probe_chain(base, max_hops=5, timeout=12, read_body=False)
        alpn = http2_alpn(target)
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "httpVersion": chain["final"]["httpVersion"],
            "alpn": alpn,
            "request": {"supported": bool(alpn.get("http2")),
                        "note": "ALPN was negotiated. This local build sends the HTTP request over HTTP/1.1 and does not frame an HTTP/2 session, so only the negotiation is measured here."},
            "supported": bool(alpn.get("http2")),
            "note": "ALPN negotiation from this machine. The hosted build also performs a real HTTP/2 request.",
            "checkedAt": now_iso(), "source": "TLS ALPN",
        }

    if action == "http3":
        chain = probe_chain(base, max_hops=5, timeout=12, read_body=False)
        alt_svc = header_value(chain["final"]["headers"].get("alt-svc"))
        advertised = bool(alt_svc and re.search(r"h3", alt_svc, re.I))
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "httpVersion": chain["final"]["httpVersion"], "altSvc": alt_svc, "advertised": advertised,
            "hsts": header_value(chain["final"]["headers"].get("strict-transport-security")),
            "note": ("The server advertises HTTP/3 (QUIC) in alt-svc. NETFORGE does not perform a QUIC handshake, so this is advertised support — not a negotiated HTTP/3 measurement."
                     if advertised else "No h3 advertisement in alt-svc. HTTP/3 may still be enabled for clients that already know the endpoint, but it cannot be verified from this response."),
            "checkedAt": now_iso(), "source": "alt-svc response header",
        }

    if action == "html":
        chain = probe_chain(base, max_hops=6, timeout=14, read_body=True, max_bytes=900 * 1024)
        body = chain["final"]["body"] or ""
        analysis = analyze_html(body, chain["finalUrl"])
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
            "contentType": header_value(chain["final"]["headers"].get("content-type")),
            "validation": validate_html(body, analysis, chain["final"]["headers"]),
            "summary": {"bytes": chain["final"]["rawBytes"], "nodes": body.count("<"),
                        "title": analysis["title"], "lang": analysis["lang"],
                        "doctype": analysis["doctype"], "h1": analysis["headings"]["h1"],
                        "images": analysis["images"]["total"], "forms": analysis["forms"]},
            "checkedAt": now_iso(), "source": "Downloaded HTML document + structural checks",
        }

    if action == "waterfall":
        chain = probe_chain(base, max_hops=6, timeout=12, read_body=True, max_bytes=900 * 1024)
        resources = extract_resources(chain["final"]["body"] or "", chain["finalUrl"])
        seen, unique = set(), []
        for r in resources:
            if r["url"] not in seen:
                seen.add(r["url"])
                unique.append(r)
        subset = unique[:12]
        probed = []
        for r in subset:
            try:
                p = probe_resource(r["url"], timeout=8, max_bytes=1024)
                probed.append({"url": r["url"], "kind": r["kind"], "status": p["status"], "type": p["type"],
                               "bytes": p["bytes"], "ttfbMs": p["ttfbMs"], "totalMs": p["totalMs"],
                               "timings": p["timings"],
                               "sameOrigin": urlsplit(r["url"]).hostname == urlsplit(chain["finalUrl"]).hostname})
            except ApiError as exc:
                probed.append({"url": r["url"], "kind": r["kind"], "error": str(exc), "sameOrigin": False})
        slowest = sorted([p for p in probed if "error" not in p], key=lambda p: p.get("totalMs") or 0, reverse=True)[:5]
        return 200, {
            "url": base, "finalUrl": chain["finalUrl"],
            "page": {"totalMs": chain["final"]["timings"]["totalMs"], "ttfbMs": chain["final"]["timings"]["ttfbMs"],
                     "bytes": chain["final"]["rawBytes"], "status": chain["final"]["status"]},
            "resourceCount": len(unique), "sampled": len(probed), "resources": probed, "slowest": slowest,
            "note": "Resources are fetched sequentially from this machine, so bars show per-resource latency rather than browser render order. Only the first "
                    + str(len(subset)) + " of " + str(len(unique)) + " resources were sampled.",
            "checkedAt": now_iso(), "source": "Server-side fetch of page and subresources",
        }

    if action == "images":
        chain = probe_chain(base, max_hops=6, timeout=12, read_body=True, max_bytes=900 * 1024)
        analysis = analyze_html(chain["final"]["body"] or "", chain["finalUrl"])
        rows = []
        for image in analysis["images"]["sample"][:15]:
            if not image.get("url"):
                continue
            try:
                r = probe_chain(image["url"], max_hops=3, timeout=9, read_body=True,
                                max_bytes=200 * 1024, include_head=True)
                final = r["final"]
                raw = base64.b64decode(final["headBase64"]) if final.get("headBase64") else b""
                dim = image_dimensions(raw)
                ctype = header_value(final["headers"].get("content-type"))
                size = int(header_value(final["headers"].get("content-length")) or final["rawBytes"])
                rows.append({
                    "url": image["url"], "alt": image.get("alt"), "loading": image.get("loading"),
                    "width": image.get("width"), "height": image.get("height"),
                    "status": final["status"], "contentType": ctype, "bytes": size,
                    "dimensions": (str(dim["width"]) + "×" + str(dim["height"])) if dim["width"] else None,
                    "format": dim["format"],
                    "modernFormat": bool(re.search(r"avif|webp", ctype or "", re.I)) or dim["format"] in ("WebP", "AVIF"),
                    "oversized": size > 300 * 1024,
                    "lazy": image.get("loading") == "lazy",
                })
            except ApiError as exc:
                rows.append({"url": image["url"], "error": str(exc)})
        measured = [r for r in rows if "error" not in r]
        return 200, {
            "url": base, "totalImages": analysis["images"]["total"], "measured": len(measured), "rows": rows,
            "summary": {
                "totalBytes": sum(r.get("bytes") or 0 for r in measured),
                "modern": len([r for r in measured if r["modernFormat"]]),
                "legacy": len([r for r in measured if not r["modernFormat"]]),
                "oversized": len([r for r in measured if r["oversized"]]),
                "missingAlt": analysis["images"]["missingAlt"], "lazy": analysis["images"]["lazy"],
                "note": "Only the first 15 images are measured; sizes are Content-Length when present, otherwise bytes received (capped at 200 KB per image).",
            },
            "checkedAt": now_iso(), "source": "Live image downloads + header parsing",
        }

    # Default: full analysis
    chain = probe_chain(base, max_hops=8, timeout=14, read_body=True, max_bytes=900 * 1024, max_body_chars=600000)
    result = build_web_result(base, chain)
    compression = None
    ttfb = None
    try:
        compression = compression_probe(chain["finalUrl"])
    except Exception as exc:
        compression = {"error": str(exc)}
    try:
        ttfb = ttfb_samples(chain["finalUrl"], 3)
    except Exception as exc:
        ttfb = {"error": str(exc)}
    alpn = http2_alpn(target)
    alt_svc = header_value(result["headers"].get("alt-svc"))
    nested = {
        "compression": compression, "ttfb": ttfb,
        "http2": {"alpn": alpn, "request": {"supported": bool(alpn.get("http2"))},
                  "supported": bool(alpn.get("http2"))},
        "http3": {"advertised": bool(alt_svc and re.search(r"h3", alt_svc, re.I)), "altSvc": alt_svc,
                  "note": ("The server advertises HTTP/3 over QUIC in alt-svc. A QUIC handshake is not performed by NETFORGE, so this is advertised support, not a negotiated measurement."
                           if alt_svc and re.search(r"h3", alt_svc, re.I)
                           else "No h3 alt-svc advertisement. HTTP/3 may still be available but cannot be verified from this response.")},
        "redirects": redirect_report(chain),
        "og": {
            "title": result["html"]["openGraph"].get("og:title") or result["html"]["title"] or None,
            "description": result["html"]["openGraph"].get("og:description") or result["html"]["description"] or None,
            "image": result["html"]["openGraph"].get("og:image") or result["html"]["twitter"].get("twitter:image"),
            "imageAlt": result["html"]["openGraph"].get("og:image:alt"),
            "type": result["html"]["openGraph"].get("og:type"),
            "siteName": result["html"]["openGraph"].get("og:site_name"),
            "url": result["html"]["openGraph"].get("og:url"),
            "twitterCard": result["html"]["twitter"].get("twitter:card"),
            "twitterSite": result["html"]["twitter"].get("twitter:site"),
            "missing": [k for k in ("og:title", "og:description", "og:image") if not result["html"]["openGraph"].get(k)],
        },
    }
    result.update(nested)
    return 200, result

# =========================================================================== /api/dns

DNS_NAME_RE = re.compile(r"^[a-zA-Z0-9_.:\-*]{1,253}$")
SUPPORTED_TYPES = set(TYPE_BY_NAME)


def api_dns(params):
    action = (params.get("action") or "query").lower()
    if action == "multi":
        name = (params.get("name") or "").strip()
        if not name or not DNS_NAME_RE.match(name):
            raise ApiError("Enter a valid domain name.")
        return 200, multi_resolver(name, (params.get("type") or "A").upper(), dnssec=True)
    if action == "chain":
        name = (params.get("name") or "").strip()
        if not name or not DNS_NAME_RE.match(name):
            raise ApiError("Enter a valid domain name.")
        return 200, dnssec_chain(name, params.get("resolver") or "google")
    if action == "reverse":
        ip = (params.get("ip") or "").strip()
        if not ip:
            raise ApiError("Enter an IP address.")
        return 200, dns_query(reverse_name(ip), "PTR", dnssec=True)
    if action == "recset":
        name = (params.get("name") or "").strip()
        if not name or not DNS_NAME_RE.match(name):
            raise ApiError("Enter a valid domain name.")
        records = {}
        for rtype in ("A", "AAAA", "MX", "TXT", "NS", "SOA", "CAA", "SRV"):
            try:
                records[rtype] = dns_query(name, rtype, dnssec=True)
            except ApiError as exc:
                records[rtype] = {"error": str(exc), "answer": [], "statusText": "UNAVAILABLE"}
        return 200, {"name": name, "records": records, "checkedAt": now_iso()}

    name = re.sub(r"/.*$", "", re.sub(r"^https?://", "", (params.get("name") or "").strip()))
    if not name:
        raise ApiError("Missing required parameter: name")
    if not DNS_NAME_RE.match(name):
        raise ApiError("Invalid DNS name. Use a hostname such as example.com (no spaces or slashes).")
    rtype = (params.get("type") or "A").upper()
    if rtype not in SUPPORTED_TYPES and not rtype.isdigit():
        raise ApiError("Unsupported record type. Supported: " + ", ".join(sorted(SUPPORTED_TYPES)) + ".")
    return 200, dns_query(name, rtype, resolver=params.get("resolver") or "google",
                          dnssec=params.get("dnssec") != "0")


# =========================================================================== /api/ip

GEO_PROVIDERS = [
    ("ipwho.is", "https://ipwho.is/{ip}", lambda j: {
        "city": j.get("city"), "region": j.get("region"), "country": j.get("country"),
        "countryCode": j.get("country_code"), "lat": j.get("latitude"), "lon": j.get("longitude"),
        "org": (j.get("connection") or {}).get("org"), "isp": (j.get("connection") or {}).get("isp"),
        "asn": ("AS" + str((j.get("connection") or {}).get("asn"))) if (j.get("connection") or {}).get("asn") else None,
        "timezone": (j.get("timezone") or {}).get("id"), "postal": j.get("postal")}),
    ("ipapi.co", "https://ipapi.co/{ip}/json/", lambda j: {
        "city": j.get("city"), "region": j.get("region"), "country": j.get("country_name"),
        "countryCode": j.get("country_code"), "lat": j.get("latitude"), "lon": j.get("longitude"),
        "org": j.get("org"), "isp": j.get("org"), "asn": j.get("asn"),
        "timezone": j.get("timezone"), "postal": j.get("postal")}),
    ("ipinfo.io", "https://ipinfo.io/{ip}/json", lambda j: {
        "city": j.get("city"), "region": j.get("region"), "country": j.get("country"),
        "countryCode": j.get("country"),
        "lat": float((j.get("loc") or "0,0").split(",")[0] or 0) if j.get("loc") else None,
        "lon": float((j.get("loc") or "0,0").split(",")[1] or 0) if j.get("loc") else None,
        "org": j.get("org"), "isp": j.get("org"),
        "asn": (re.match(r"^AS\d+", str(j.get("org") or "")) or [None])[0],
        "timezone": j.get("timezone"), "postal": j.get("postal")}),
    ("iplocation.net", "https://api.iplocation.net/?ip={ip}", lambda j: {
        "city": None, "region": None, "country": j.get("country_name"),
        "countryCode": j.get("country_code2"), "lat": None, "lon": None,
        "org": j.get("isp"), "isp": j.get("isp"), "asn": None, "timezone": None, "postal": None}),
]


def ripe(source, resource, extra=""):
    url = ("https://stat.ripe.net/data/" + source + "/data.json?resource=" +
           urllib.parse.quote(str(resource), safe="") + extra)
    payload = http_fetch_json(url, timeout=14, max_bytes=8 * 1024 * 1024)
    j = payload["json"] or {}
    if j.get("status") and j.get("status") != "ok" and not j.get("data"):
        raise ApiError("RIPEstat " + source + " returned status " + str(j.get("status")), 502)
    return {"data": j.get("data") or {}, "messages": [m[1] for m in j.get("messages") or [] if len(m) > 1],
            "cached": j.get("cached"), "source": "RIPEstat " + source}


def rdap_lookup(resource, kind=None):
    if kind is None:
        kind = "ip" if re.match(r"^[0-9a-f:.]+$", resource, re.I) and (":" in resource or "." in resource) else (
            "autnum" if re.match(r"^(as)?\d+$", resource, re.I) else "domain")
    normalized = re.sub(r"^as", "", str(resource), flags=re.I) if kind == "autnum" else resource
    url = "https://rdap.org/" + kind + "/" + urllib.parse.quote(str(normalized), safe="")
    payload = http_fetch_json(url, timeout=14, max_bytes=4 * 1024 * 1024,
                              headers={"Accept": "application/rdap+json"})
    j = payload["json"] or {}
    events = {e.get("eventAction"): e.get("eventDate") for e in j.get("events") or []}

    def vcard_pick(entity, name):
        card = (entity.get("vcardArray") or [None, []])[1] if entity.get("vcardArray") else []
        for entry in card:
            if entry and entry[0] == name:
                value = entry[3] if len(entry) > 3 else None
                if isinstance(value, list):
                    return " ".join(x for x in value if isinstance(x, str))
                return value
        return None

    entities = []
    for e in j.get("entities") or []:
        entities.append({"handle": e.get("handle"), "roles": e.get("roles") or [],
                         "name": vcard_pick(e, "fn") or vcard_pick(e, "org") or e.get("handle"),
                         "org": vcard_pick(e, "org"), "email": vcard_pick(e, "email"),
                         "tel": (str(vcard_pick(e, "tel") or "").replace("tel:", "") or None)})
    return {
        "resource": resource, "type": kind, "handle": j.get("handle"),
        "name": j.get("ldhName") or j.get("name") or j.get("unicodeName") or
                ((j.get("startAddress") or "") + " – " + (j.get("endAddress") or "") if j.get("startAddress") else None),
        "status": j.get("status") or [], "events": events,
        "registered": events.get("registration"), "changed": events.get("lastChanged"),
        "expires": events.get("expiration"),
        "nameservers": [n.get("ldhName") or n.get("unicodeName") for n in j.get("nameservers") or [] if n],
        "entities": entities,
        "secureDns": ({"delegationSigned": bool((j.get("secureDNS") or {}).get("delegationSigned")),
                       "dsData": (j.get("secureDNS") or {}).get("dsData") or [],
                       "keyData": (j.get("secureDNS") or {}).get("keyData") or []} if j.get("secureDNS") else None),
        "range": ({"start": j.get("startAddress"), "end": j.get("endAddress"), "ipVersion": j.get("ipVersion")}
                  if j.get("startAddress") else None),
        "asnRange": ({"start": j.get("startAutnum"), "end": j.get("endAutnum")} if j.get("startAutnum") is not None else None),
        "notices": [{"title": n.get("title"), "description": " ".join(n.get("description") or [])}
                    for n in j.get("notices") or []],
        "source": "RDAP bootstrap (rdap.org) · " + url, "checkedAt": now_iso(),
    }


def geo_compare(ip):
    results = []
    for provider, template, mapper in GEO_PROVIDERS:
        started = time.perf_counter()
        try:
            payload = http_fetch_json(template.format(ip=urllib.parse.quote(ip, safe="")),
                                      timeout=9, max_bytes=512 * 1024)
            item = {"provider": provider, "ms": round_ms((time.perf_counter() - started) * 1000)}
            item.update(mapper(payload["json"] or {}))
            results.append(item)
        except ApiError as exc:
            results.append({"provider": provider, "error": str(exc),
                            "ms": round_ms((time.perf_counter() - started) * 1000)})
    ok = [r for r in results if "error" not in r]
    countries = sorted({r.get("countryCode") for r in ok if r.get("countryCode")})
    cities = sorted({r.get("city") for r in ok if r.get("city")})
    asns = sorted({r.get("asn") for r in ok if r.get("asn")})
    return {
        "ip": ip, "results": results,
        "agreement": {"responding": len(ok), "failed": len(results) - len(ok),
                      "countries": countries, "cities": cities, "asns": asns,
                      "countryConsistent": len(countries) <= 1, "cityConsistent": len(cities) <= 1,
                      "asnConsistent": len(asns) <= 1},
        "note": "IP geolocation is approximate. Providers use different databases and can disagree by city or region; country-level agreement is the realistic expectation.",
        "checkedAt": now_iso(),
    }


DNSBL = [("zen.spamhaus.org", "Spamhaus ZEN"), ("bl.spamcop.net", "SpamCop"),
         ("dnsbl.sorbs.net", "SORBS"), ("b.barracudacentral.org", "Barracuda"),
         ("dnsbl-1.uceprotect.net", "UCEPROTECT L1"), ("all.s5h.net", "s5h.net")]


def dnsbl_check(ip):
    try:
        parsed = ipaddress.ip_address(ip)
    except ValueError:
        return {"available": False, "reason": "DNSBL checks are IPv4-only here.", "lists": []}
    if parsed.version != 4:
        return {"available": False, "reason": "DNSBL checks are IPv4-only here.", "lists": []}
    reverse = ".".join(reversed(ip.split(".")))
    lists = []
    for zone, name in DNSBL:
        try:
            result = dns_query(reverse + "." + zone, "A", resolver="cloudflare", timeout=7)
            if result["status"] == 3:
                lists.append({"list": name, "zone": zone, "status": "not-listed", "detail": "NXDOMAIN"})
            elif result["status"] == 0 and result["answer"]:
                codes = [a["data"] for a in result["answer"]]
                if all(str(c).startswith("127.255.255.") for c in codes):
                    lists.append({"list": name, "zone": zone, "status": "unavailable",
                                  "detail": "Resolver blocked (" + ", ".join(str(c) for c in codes) + ")"})
                else:
                    lists.append({"list": name, "zone": zone, "status": "listed",
                                  "detail": ", ".join(str(c) for c in codes)})
            elif result["status"] == 0:
                lists.append({"list": name, "zone": zone, "status": "not-listed",
                              "detail": "NOERROR with no answer"})
            else:
                lists.append({"list": name, "zone": zone, "status": "unavailable",
                              "detail": result["statusText"]})
        except ApiError as exc:
            lists.append({"list": name, "zone": zone, "status": "unavailable", "error": str(exc)})
    return {"available": True, "lists": lists,
            "listed": len([l for l in lists if l["status"] == "listed"]),
            "checkable": len([l for l in lists if l["status"] != "unavailable"]),
            "note": "Absence from these lists is not a clean reputation guarantee. Spamhaus blocks queries from public resolvers, so it may report unavailable."}


def api_ip(params):
    action = (params.get("action") or "lookup").lower()
    if action == "geo":
        ip = (params.get("ip") or params.get("resource") or "").strip()
        try:
            parsed = ipaddress.ip_address(ip)
        except ValueError:
            raise ApiError("Enter a valid IPv4 or IPv6 address.")
        if ip_blocked(str(parsed)):
            raise ApiError("Private and reserved IP addresses are not sent to third-party geolocation providers.")
        return 200, geo_compare(ip)

    if action == "rdap":
        resource = validate_resource(first(params.get("resource"), params.get("ip"), params.get("domain")))
        return 200, rdap_lookup(resource, params.get("type"))

    if action == "prefix":
        resource = validate_resource(first(params.get("resource"), params.get("ip")))
        data = ripe("prefix-overview", resource)
        return 200, {
            "resource": resource, "block": data["data"].get("block"),
            "asns": [{"asn": a.get("asn"), "holder": a.get("holder"), "announced": a.get("announced")}
                     for a in data["data"].get("asns") or []],
            "relatedPrefixes": (data["data"].get("related_prefixes") or [])[:30],
            "queryTime": data["data"].get("query_time"), "messages": data["messages"],
            "source": data["source"], "checkedAt": now_iso(),
            "note": "Routing data from RIS/WHOIS collected by RIPEstat. Announcements are not proof of physical location.",
        }

    if action == "asn":
        asn = re.sub(r"^as", "", str(first(params.get("asn"), params.get("resource")) or ""), flags=re.I)
        if not re.match(r"^\d{1,10}$", asn):
            raise ApiError("Enter an ASN number such as 15169 or AS15169.")
        overview = ripe("as-overview", "AS" + asn)
        try:
            prefixes = ripe("announced-prefixes", "AS" + asn)
            prefix_error = None
        except ApiError as exc:
            prefixes = {"data": {"prefixes": []}, "error": str(exc), "messages": [], "source": None}
            prefix_error = str(exc)
        listing = sorted(p.get("prefix") for p in prefixes["data"].get("prefixes") or [] if p.get("prefix"))
        return 200, {
            "asn": "AS" + asn, "holder": overview["data"].get("holder"),
            "announced": overview["data"].get("announced"), "type": overview["data"].get("type"),
            "block": overview["data"].get("block"), "prefixCount": len(listing),
            "prefixes": listing[:300], "truncated": len(listing) > 300,
            "sources": [s for s in (overview["source"], prefixes["source"]) if s],
            "messages": (overview["messages"] + prefixes["messages"])[:6],
            "error": prefix_error, "checkedAt": now_iso(),
        }

    if action == "neighbours":
        asn = re.sub(r"^as", "", str(first(params.get("asn"), params.get("resource")) or ""), flags=re.I)
        if not re.match(r"^\d{1,10}$", asn):
            raise ApiError("Enter an ASN number such as 15169.")
        data = ripe("asn-neighbours", "AS" + asn)
        neighbours = []
        groups = {"left": 0, "right": 0, "uncertain": 0}
        for n in data["data"].get("neighbours") or []:
            item = {"asn": n.get("asn"), "direction": n.get("type"),
                    "power": n.get("power"),
                    "relativePower": float(n["power"]) if n.get("power") is not None else None}
            neighbours.append(item)
            if item["direction"] in groups:
                groups[item["direction"]] += 1
        return 200, {
            "asn": "AS" + asn, "total": len(neighbours), "neighbours": neighbours[:400],
            "groups": groups, "queryTime": data["data"].get("query_time"), "source": data["source"],
            "note": "Upstream/downstream direction comes from BGP AS-path analysis (RIS). \"Uncertain\" means no consistent direction was observed.",
            "checkedAt": now_iso(),
        }

    if action == "rpki":
        resource = first(params.get("resource"), params.get("ip"))
        if not resource:
            raise ApiError("Enter an IP address or prefix.")
        validated = validate_resource(resource)
        overview = ripe("prefix-overview", validated)
        prefix = overview["data"].get("resource") or validated
        asns = [a.get("asn") for a in overview["data"].get("asns") or [] if a.get("asn") is not None][:3]
        if not asns:
            return 200, {"resource": validated, "prefix": prefix, "status": "unknown", "origins": [],
                         "note": "No origin ASN is visible for this prefix in RIPEstat, so RPKI validation cannot be tied to an announcement.",
                         "source": overview["source"], "checkedAt": now_iso()}
        origins = []
        for asn in asns:
            try:
                r = ripe("rpki-validation", "AS" + str(asn), "&prefix=" + urllib.parse.quote(prefix, safe=""))
                origins.append({"origin": "AS" + str(asn), "prefix": prefix,
                                "status": r["data"].get("status") or "unknown", "data": r["data"],
                                "source": r["source"]})
            except ApiError as exc:
                origins.append({"origin": "AS" + str(asn), "prefix": prefix, "status": "unknown",
                                "error": str(exc)})
        statuses = [o["status"] for o in origins]
        overall = "invalid" if "invalid" in statuses else ("valid" if "valid" in statuses else "unknown")
        return 200, {
            "resource": validated, "prefix": prefix, "announcedPrefix": overview["data"].get("resource"),
            "status": overall, "origins": origins,
            "note": "RPKI validity is evaluated by RIPEstat against the global RPKI repository. \"unknown\" means no ROA covers the prefix.",
            "checkedAt": now_iso(),
        }

    if action == "reputation":
        ip = (first(params.get("ip"), params.get("resource")) or "").strip()
        try:
            parsed = ipaddress.ip_address(ip)
        except ValueError:
            raise ApiError("Enter a valid IP address.")
        if ip_blocked(str(parsed)):
            raise ApiError("Private and reserved IP addresses have no public reputation data.")
        try:
            ptr_result = dns_query(reverse_name(ip), "PTR", timeout=7)
            ptr = {"ptr": [a["data"].rstrip(".") for a in ptr_result["answer"]],
                   "status": ptr_result["statusText"]}
        except ApiError as exc:
            ptr = {"error": str(exc)}
        try:
            prefix = ripe("prefix-overview", ip)
        except ApiError as exc:
            prefix = {"data": {}, "error": str(exc)}
        return 200, {
            "ip": ip, "blocklists": dnsbl_check(ip), "reverseDns": ptr,
            "routing": {"block": prefix["data"].get("block"),
                        "announced": [{"asn": a.get("asn"), "holder": a.get("holder"),
                                       "announced": a.get("announced")}
                                      for a in prefix["data"].get("asns") or []]},
            "note": "This combines DNS blocklists with routing ownership. It is not a threat-intelligence score and no proprietary reputation feed is used.",
            "checkedAt": now_iso(),
        }

    # Default: full IP / domain lookup
    resource = (first(params.get("resource"), params.get("ip"), params.get("domain")) or "").strip()
    if not resource:
        raise ApiError("Enter an IP address or domain name.")
    ip = None
    domain = None
    try:
        parsed = ipaddress.ip_address(resource)
        if ip_blocked(str(parsed)):
            raise ApiError("Private and reserved IP addresses are not looked up.")
        ip = str(parsed)
    except ValueError:
        domain = resource.lower()
        try:
            resolve_target("https://" + domain, protocols=("https:",))
        except ApiError as exc:
            if not re.search(r"valid|hostname", str(exc), re.I):
                raise
        try:
            infos = socket.getaddrinfo(domain, 443, proto=socket.IPPROTO_TCP)
            ip = infos[0][4][0] if infos else None
        except socket.gaierror:
            ip = None

    try:
        rdap_data = rdap_lookup(domain or ip)
    except ApiError as exc:
        rdap_data = {"error": str(exc)}
    geo = None
    if ip:
        try:
            geo = geo_compare(ip)
        except ApiError as exc:
            geo = {"error": str(exc)}
    routing = None
    if ip:
        try:
            prefix = ripe("prefix-overview", ip)
            routing = {"block": prefix["data"].get("block"),
                       "origins": [{"asn": a.get("asn"), "holder": a.get("holder"),
                                    "announced": a.get("announced")}
                                   for a in prefix["data"].get("asns") or []],
                       "source": prefix["source"], "error": None}
        except ApiError as exc:
            routing = {"block": None, "origins": [], "source": None, "error": str(exc)}
    dns_data = None
    if domain:
        dns_data = {}
        for rtype in ("A", "AAAA", "MX", "NS", "TXT"):
            try:
                dns_data[rtype] = dns_query(domain, rtype, dnssec=True)
            except ApiError as exc:
                dns_data[rtype] = {"error": str(exc)}
    return 200, {
        "resource": resource, "query": {"domain": domain, "ip": ip},
        "rdap": rdap_data, "geo": geo, "routing": routing, "dns": dns_data,
        "note": "Geolocation is approximate and provider-specific; routing ownership comes from BGP data and is separate from physical location.",
        "checkedAt": now_iso(),
    }


# =========================================================================== /api/tls

def clean_host(raw):
    return re.sub(r":\d+$", "", re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", str(raw or "").strip(), flags=re.I))).lower()


def api_tls(params):
    host = clean_host(first(params.get("host"), params.get("domain"), params.get("url")))
    if not host:
        raise ApiError("Enter a hostname such as example.com.")
    action = (params.get("action") or "inspect").lower()
    port = min(65535, max(1, int(params.get("port") or 443)))
    try:
        resolve_target("https://" + host + ":" + str(port), protocols=("https:",))
    except ApiError:
        raise

    if action == "versions":
        return 200, tls_versions(host, port)
    if action == "ocsp":
        return 200, ocsp_check(host, port)
    if action == "hsts":
        chain = probe_chain("https://" + host + ":" + str(port), max_hops=5, read_body=False,
                            max_body_chars=2000, timeout=12)
        hsts = parse_hsts(chain["final"]["headers"].get("strict-transport-security"))
        return 200, {"host": host, "finalUrl": chain["finalUrl"], "status": chain["final"]["status"],
                     "hsts": hsts, "redirects": len(chain["hops"]) - 1,
                     "note": "Read from the HTTP response of the final hop.", "checkedAt": now_iso()}
    if action == "preload":
        chain = probe_chain("https://" + host + ":" + str(port), max_hops=5, read_body=False,
                            max_body_chars=2000, timeout=12)
        hsts = parse_hsts(chain["final"]["headers"].get("strict-transport-security"))
        try:
            preload_status = http_fetch_json(
                "https://hstspreload.org/api/v2/status?domain=" + urllib.parse.quote(host, safe=""),
                timeout=10, max_bytes=64 * 1024)["json"]
        except ApiError as exc:
            preload_status = {"error": str(exc)}
        requirements = [
            {"check": "Valid certificate on the final response", "ok": bool(chain["final"])},
            {"check": "HTTP redirects to HTTPS for all subdomains", "ok": chain["finalUrl"].startswith("https:"),
             "detail": chain["finalUrl"]},
            {"check": "HSTS header present", "ok": hsts["present"]},
            {"check": "max-age at least 31536000s (1 year)",
             "ok": hsts["maxAge"] is not None and hsts["maxAge"] >= 31536000,
             "detail": (str(hsts["maxAge"]) + "s") if hsts["maxAge"] is not None else "missing"},
            {"check": "includeSubDomains present", "ok": hsts["includeSubDomains"]},
            {"check": "preload directive present", "ok": hsts["preload"]},
        ]
        return 200, {"host": host, "hsts": hsts, "requirements": requirements,
                     "eligible": all(r["ok"] for r in requirements), "preloadStatus": preload_status,
                     "note": "Preload status comes from hstspreload.org. Removing a domain from the preload list can take months because lists ship inside browsers.",
                     "checkedAt": now_iso(), "source": "HTTP response + hstspreload.org status API"}

    tls_info = tls_inspect(host, port)
    try:
        versions = tls_versions(host, port)
    except ApiError as exc:
        versions = {"error": str(exc), "results": []}
    try:
        chain = probe_chain("https://" + host + ":" + str(port), max_hops=6, read_body=False,
                            method="HEAD", timeout=12, max_body_chars=500)
    except ApiError as exc:
        chain = {"error": str(exc), "hops": [], "final": None, "finalUrl": None}
    final = chain.get("final")
    headers = (final or {}).get("headers") or {}
    hsts = parse_hsts(headers.get("strict-transport-security"))
    alt_svc = header_value(headers.get("alt-svc"))
    return 200, {
        "host": host, "port": port,
        "tls": tls_info, "versions": versions,
        "http": {
            "reachable": bool(final), "error": chain.get("error"),
            "status": final["status"] if final else None,
            "httpVersion": final["httpVersion"] if final else None,
            "redirects": max(0, len(chain.get("hops") or []) - 1) if final else None,
            "finalUrl": chain.get("finalUrl"), "hsts": hsts, "altSvc": alt_svc,
            "http3Advertised": bool(alt_svc and re.search(r"h3", alt_svc, re.I)),
            "headers": {
                "server": header_value(headers.get("server")),
                "content-type": header_value(headers.get("content-type")),
                "strict-transport-security": header_value(headers.get("strict-transport-security")),
                "content-security-policy": header_value(headers.get("content-security-policy")),
                "alt-svc": alt_svc,
            },
        },
        "checkedAt": now_iso(),
        "sources": ["Direct TLS handshake", "Python ssl stack", "HTTP response headers"],
    }


# =========================================================================== /api/ct

CT_DOMAIN_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$", re.I)


def normalize_certspotter(items):
    out = []
    for i in items or []:
        issuer = i.get("issuer") or {}
        out.append({"id": i.get("id"), "sha256": i.get("cert_sha256"),
                    "commonName": (i.get("dns_names") or [None])[0],
                    "dnsNames": i.get("dns_names") or [],
                    "issuer": issuer.get("friendly_name") or issuer.get("name"),
                    "issuerId": issuer.get("id"),
                    "notBefore": i.get("not_before"), "notAfter": i.get("not_after"),
                    "revoked": bool(i.get("revoked")),
                    "reason": (i.get("revocation") or {}).get("reason")})
    return out


def api_ct(params):
    domain = re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", str(first(params.get("domain"), params.get("host")) or "").strip().lower(), flags=re.I))
    if not domain:
        raise ApiError("Enter a domain name.")
    if not CT_DOMAIN_RE.match(domain):
        raise ApiError("Enter a valid public domain name (wildcards are not accepted).")
    include_sub = params.get("subdomains") != "0"
    limit = min(300, max(1, int(params.get("limit") or 100)))
    errors = []
    try:
        url = ("https://api.certspotter.com/v1/issuances?domain=" + urllib.parse.quote(domain, safe="") +
               "&include_subdomains=" + ("true" if include_sub else "false") +
               "&expand=dns_names&expand=issuer&expand=revocation")
        certs = normalize_certspotter(http_fetch_json(url, timeout=12, max_bytes=4 * 1024 * 1024)["json"])
        certs.sort(key=lambda c: c.get("notBefore") or "", reverse=True)
        issuers = {}
        for c in certs:
            if c.get("issuer"):
                issuers[c["issuer"]] = issuers.get(c["issuer"], 0) + 1
        now = datetime.now(timezone.utc).timestamp()
        expired = len([c for c in certs if c.get("notAfter") and
                       datetime.fromisoformat(c["notAfter"].replace("Z", "+00:00")).timestamp() < now])
        not_before = sorted(c["notBefore"] for c in certs if c.get("notBefore"))
        return 200, {
            "domain": domain, "includeSubdomains": include_sub, "source": "CertSpotter CT API",
            "total": len(certs), "returned": len(certs[:limit]), "certificates": certs[:limit],
            "issuers": sorted(({"name": k, "count": v} for k, v in issuers.items()),
                              key=lambda x: -x["count"]),
            "summary": {"expired": expired, "revoked": len([c for c in certs if c.get("revoked")]),
                        "uniqueIssuers": len(issuers),
                        "earliest": not_before[0] if not_before else None,
                        "latest": not_before[-1] if not_before else None},
            "checkedAt": now_iso(),
        }
    except ApiError as exc:
        errors.append("CertSpotter: " + str(exc))

    try:
        query = ("%." if include_sub else "") + domain
        payload = http_fetch_json("https://crt.sh/?q=" + urllib.parse.quote(query, safe="") +
                                  "&output=json", timeout=15, max_bytes=8 * 1024 * 1024)
        rows = payload["json"] if isinstance(payload["json"], list) else []
        seen, certs = set(), []
        for r in rows:
            key = str(r.get("serial_number")) + "|" + str(r.get("common_name"))
            if key in seen:
                continue
            seen.add(key)
            certs.append({"id": r.get("id"), "sha256": None, "commonName": r.get("common_name"),
                          "dnsNames": [n for n in str(r.get("name_value") or "").split("\n") if n],
                          "issuer": r.get("issuer_name"), "notBefore": r.get("not_before"),
                          "notAfter": r.get("not_after"), "revoked": None, "reason": None})
        return 200, {"domain": domain, "includeSubdomains": include_sub, "source": "crt.sh",
                     "total": len(certs), "returned": len(certs[:limit]),
                     "certificates": certs[:limit], "issuers": [], "summary": None,
                     "partial": True, "warnings": errors, "checkedAt": now_iso()}
    except ApiError as exc:
        errors.append("crt.sh: " + str(exc))
        return 502, {"ok": False,
                     "error": "Certificate Transparency sources are unavailable right now. Both public CT APIs failed.",
                     "detail": errors,
                     "hint": "These are free public services and sometimes rate-limit or time out. Try again in a minute."}


# =========================================================================== /api/globalping

GLOBALPING_API = "https://api.globalping.io/v1"
GLOBALPING_TYPES = ["ping", "traceroute", "dns", "http", "mtr"]


def globalping_headers():
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    token = os.environ.get("GLOBALPING_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    return headers


def api_globalping(params, body, method="GET"):
    if method == "GET":
        measurement_id = params.get("id")
        if not measurement_id:
            configured = bool(os.environ.get("GLOBALPING_TOKEN"))
            return 200, {"ok": True, "configured": configured, "types": GLOBALPING_TYPES,
                         "note": ("GLOBALPING_TOKEN is configured; higher quota available." if configured
                                  else "Using Globalping without a token: small measurements work, but the public quota is limited."),
                         "limits": "https://globalping.io/docs/limits"}
        if not re.match(r"^[a-zA-Z0-9-]{8,64}$", measurement_id):
            raise ApiError("Invalid measurement id.")
        return 200, http_fetch_json(GLOBALPING_API + "/measurements/" + measurement_id,
                                    timeout=12, headers=globalping_headers())["json"]

    mtype = str(body.get("type") or "ping").lower()
    if mtype not in GLOBALPING_TYPES:
        raise ApiError("Measurement type must be one of: " + ", ".join(GLOBALPING_TYPES) + ".")
    value = str(body.get("target") or "").strip()
    if not value or len(value) > 253:
        raise ApiError("Enter a target host, IP or URL.")
    host = re.sub(r":\d+$", "", re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", value, flags=re.I)))
    try:
        literal = ipaddress.ip_address(host)
        if ip_blocked(str(literal)):
            raise ApiError("Private, loopback and reserved targets are not allowed.")
        target = host
    except ValueError:
        if not CT_DOMAIN_RE.match(host):
            raise ApiError("Enter a valid public hostname.")
        resolve_target("https://" + host, protocols=("https:",))
        target = host
    locations = body.get("locations") if isinstance(body.get("locations"), list) else []
    locations = locations[:8] or ["World"]
    normalized_locations = []
    for loc in locations:
        normalized_locations.append(loc if isinstance(loc, dict) else {"magic": str(loc)[:120]})
    options = body.get("options") if isinstance(body.get("options"), dict) else {}

    def clamp_int(value, low, high, default):
        try:
            number = int(round(float(value)))
        except (TypeError, ValueError):
            return default
        return min(high, max(low, number))

    measurement_options = {}
    if mtype == "ping":
        measurement_options = {"packets": clamp_int(options.get("packets"), 1, 16, 3)}
    elif mtype == "http":
        measurement_options = {"protocol": "HTTP" if options.get("protocol") == "http" else "HTTPS",
                               "request": {"method": "HEAD" if options.get("method") == "HEAD" else "GET"}}
        path = options.get("path")
        if isinstance(path, str) and re.match(r"^/[\w\-./?=&%]*$", path):
            measurement_options["request"]["path"] = path
    elif mtype == "dns":
        rtype = str(options.get("queryType") or "A").upper()
        if rtype not in ("A", "AAAA", "CNAME", "MX", "NS", "SOA", "TXT", "SRV", "CAA", "PTR", "DNSKEY", "DS"):
            raise ApiError("Unsupported DNS query type.")
        measurement_options = {"query": {"type": rtype}}
        resolver = options.get("resolver")
        if isinstance(resolver, str) and re.match(r"^[\w.:-]{3,80}$", resolver):
            measurement_options["resolver"] = resolver
    elif mtype == "traceroute":
        measurement_options = {"protocol": "ICMP" if options.get("protocol") == "ICMP" else "TCP",
                               "port": clamp_int(options.get("port"), 1, 65535, 80)}

    payload = {"type": mtype, "target": target, "locations": normalized_locations,
               "measurementOptions": measurement_options}
    try:
        response = http_fetch_json(GLOBALPING_API + "/measurements", timeout=15, max_bytes=256 * 1024,
                                   headers=globalping_headers(), method="POST", body=json.dumps(payload))
        created = response["json"] or {}
    except ApiError as exc:
        raise ApiError(str(exc), 502, hint="Check the target and location. Locations accept a country, city or region name.")
    if not created.get("id"):
        error = created.get("error") or {}
        raise ApiError(error.get("message") or "Globalping rejected the measurement.", 502,
                       detail=error.get("params") or error)
    return 200, {"ok": True, "id": created["id"], "probesCount": created.get("probesCount"),
                 "measurement": {"type": mtype, "target": target, "locations": normalized_locations,
                                 "options": measurement_options},
                 "created": created.get("createdAt"), "source": "Globalping API v1",
                 "note": "Measurement is running on Globalping probes. Poll GET /api/globalping?id=… for results."}


# =========================================================================== /api/playground

PLAYGROUND_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
BLOCKED_HEADERS = {"host", "content-length", "connection", "transfer-encoding", "upgrade", "te",
                   "trailer", "proxy-authorization", "proxy-connection"}


def sanitize_headers(values):
    out = {}
    if not isinstance(values, dict):
        return out
    for index, (key, value) in enumerate(values.items()):
        if index >= 30:
            break
        name = str(key).strip()
        if not re.match(r"^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$", name):
            continue
        if name.lower() in BLOCKED_HEADERS:
            continue
        out[name] = re.sub(r"[\r\n]", " ", "" if value is None else str(value))[:1200]
    return out


def api_playground(params, body):
    method = str(body.get("method") or "GET").upper()
    if method not in PLAYGROUND_METHODS:
        raise ApiError("Method must be one of " + ", ".join(PLAYGROUND_METHODS) + ".")
    url = body.get("url")
    if not isinstance(url, str) or not url:
        raise ApiError("Enter a request URL.")
    payload = body.get("body")
    payload = None if payload is None else str(payload)
    if payload and len(payload.encode("utf-8")) > 100 * 1024:
        raise ApiError("Request body is limited to 100 KB.", 413)
    if payload and method in ("GET", "HEAD"):
        raise ApiError("GET and HEAD requests cannot carry a body.")
    headers = sanitize_headers(body.get("headers"))
    if payload and not any(k.lower() == "content-type" for k in headers):
        headers["Content-Type"] = "application/json"
    try:
        timeout = min(25, max(3, int(body.get("timeout") or 15)))
    except (TypeError, ValueError):
        timeout = 15
    started = time.perf_counter()
    chain = probe_chain(url, method=method, headers=headers, body=payload, timeout=timeout,
                        max_hops=6, read_body=True, max_bytes=1200 * 1024, max_body_chars=300000)
    final = chain["final"]
    header_pairs = [[k, v] for k, v in final["headerList"] if k.lower() != "set-cookie"]
    return 200, {
        "ok": True,
        "request": {"url": url, "method": method, "headers": headers,
                    "bodyBytes": len(payload.encode("utf-8")) if payload else 0},
        "status": final["status"], "statusText": final["statusText"],
        "httpVersion": final["httpVersion"], "finalUrl": chain["finalUrl"],
        "redirected": len(chain["hops"]) > 1,
        "redirects": [{"status": h["status"], "location": header_value(h["headers"].get("location")), "url": h["url"]}
                      for h in chain["hops"][:-1]],
        "headers": header_pairs, "headersObject": final["headers"],
        "setCookieCount": len(final["setCookies"]), "body": final["body"],
        "bodyTruncated": final["truncated"], "bytes": final["rawBytes"],
        "timings": {"totalMs": round_ms((time.perf_counter() - started) * 1000),
                    "ttfbMs": final["timings"]["ttfbMs"], "dnsMs": final["timings"]["dnsMs"]},
        "server": header_value(final["headers"].get("server")),
        "remoteAddress": final["address"], "checkedAt": now_iso(),
        "note": "Request executed from this machine. Private and reserved addresses are blocked.",
    }


# =========================================================================== /api/monitor

MONITOR_FILE = ROOT / ".netforge-monitors.json"
MONITOR_KEY = "monitors"
MAX_MONITORS = 25
MAX_SAMPLES = 300
MONITOR_LOCK = threading.Lock()


def monitors_configured():
    return True


def load_monitors():
    try:
        data = json.loads(MONITOR_FILE.read_text("utf-8"))
        monitors = data.get(MONITOR_KEY) if isinstance(data, dict) else data
        return monitors if isinstance(monitors, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def save_monitors(monitors):
    with MONITOR_LOCK:
        payload = {MONITOR_KEY: monitors[:MAX_MONITORS]}
        MONITOR_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), "utf-8")


def monitor_check(monitor):
    started = time.perf_counter()
    try:
        if monitor.get("type") == "dns":
            host = re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", str(monitor.get("url")), flags=re.I))
            result = dns_query(host, monitor.get("recordType") or "A", timeout=9)
            return {"ts": now_iso(), "ok": result["status"] == 0 and result["answerCount"] > 0,
                    "status": result["statusText"], "ms": round_ms((time.perf_counter() - started) * 1000),
                    "value": clip(", ".join(a["data"] for a in result["answer"]), 400),
                    "answerCount": result["answerCount"]}
        if monitor.get("type") == "tls":
            host = re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", str(monitor.get("url")), flags=re.I))
            info = tls_inspect(host)
            leaf = info.get("leaf") or {}
            return {"ts": now_iso(), "ok": bool(info.get("trusted")) and not leaf.get("expired"),
                    "status": "trusted" if info.get("trusted") else "untrusted",
                    "ms": round_ms((time.perf_counter() - started) * 1000),
                    "value": (str(leaf.get("daysRemaining")) + " days remaining") if leaf else None,
                    "daysRemaining": leaf.get("daysRemaining"),
                    "issuer": (leaf.get("issuer") or {}).get("organizationName") or (leaf.get("issuer") or {}).get("commonName")}
        chain = probe_chain(monitor.get("url"), method="GET", max_hops=6, timeout=12, read_body=True,
                            max_bytes=300 * 1024)
        final = chain["final"]
        digest = hashlib.sha256((final["body"] or "").encode("utf-8")).hexdigest()
        previous = (monitor.get("samples") or [])[-1:]
        return {"ts": now_iso(), "ok": final["status"] < 400, "status": "HTTP " + str(final["status"]),
                "ms": final["timings"]["totalMs"] or round_ms((time.perf_counter() - started) * 1000),
                "ttfbMs": final["timings"]["ttfbMs"],
                "value": str(final["status"]) + " · " + str(final["rawBytes"]) + " bytes",
                "contentHash": digest,
                "changed": (previous[0].get("contentHash") != digest) if previous and previous[0].get("contentHash") else None,
                "httpStatus": final["status"]}
    except ApiError as exc:
        return {"ts": now_iso(), "ok": False, "status": "error",
                "ms": round_ms((time.perf_counter() - started) * 1000), "value": None, "error": str(exc)}


def monitor_run_due(force=False):
    monitors = load_monitors()
    now = datetime.now(timezone.utc).timestamp()
    ran = []
    for monitor in monitors:
        next_run = monitor.get("nextRunAt")
        if not force and next_run:
            try:
                if datetime.fromisoformat(next_run.replace("Z", "+00:00")).timestamp() > now:
                    continue
            except ValueError:
                pass
        sample = monitor_check(monitor)
        monitor["samples"] = (monitor.get("samples") or [])[-MAX_SAMPLES + 1:] + [sample]
        monitor["lastChecked"] = sample["ts"]
        monitor["lastStatus"] = "up" if sample["ok"] else "down"
        monitor["nextRunAt"] = datetime.fromtimestamp(
            now + max(60, monitor.get("intervalMinutes") or 15) * 60, timezone.utc
        ).isoformat(timespec="seconds").replace("+00:00", "Z")
        ran.append({"id": monitor.get("id"), "ok": sample["ok"], "status": sample["status"], "ms": sample["ms"]})
    save_monitors(monitors)
    return {"ran": len(ran), "results": ran, "monitors": len(monitors)}


def api_monitor(params, body, method="GET"):
    if method == "GET" and params.get("cron") == "1":
        result = monitor_run_due(False)
        result.update({"ok": True, "cron": True})
        return 200, result
    if method == "GET":
        monitors = []
        for m in load_monitors():
            samples = m.get("samples") or []
            monitors.append({
                "id": m.get("id"), "label": m.get("label"), "url": m.get("url"), "type": m.get("type"),
                "intervalMinutes": m.get("intervalMinutes"), "lastChecked": m.get("lastChecked"),
                "lastStatus": m.get("lastStatus"), "nextRunAt": m.get("nextRunAt"),
                "samples": len(samples),
                "uptime": round(len([s for s in samples if s.get("ok")]) / len(samples) * 10000) / 100 if samples else None,
            })
        return 200, {"ok": True, "storageConfigured": True,
                     "storage": "Local JSON file (" + MONITOR_FILE.name + ")",
                     "writeTokenConfigured": True, "cronSecretConfigured": False,
                     "setup": None, "monitors": monitors}
    if method == "DELETE":
        target_id = params.get("id")
        monitors = load_monitors()
        remaining = [m for m in monitors if m.get("id") != target_id]
        save_monitors(remaining)
        return 200, {"ok": True, "removed": len(monitors) - len(remaining)}
    action = str(body.get("action") or "add")
    monitors = load_monitors()
    if action == "add":
        if len(monitors) >= MAX_MONITORS:
            raise ApiError("Monitor limit reached (" + str(MAX_MONITORS) + ").")
        mtype = body.get("type") if body.get("type") in ("http", "dns", "tls") else "http"
        raw = str(body.get("url") or "").strip()
        if not raw:
            raise ApiError("A target URL is required.")
        if mtype == "http":
            target = resolve_target(raw, default_scheme="https")["href"]
        else:
            host = re.sub(r"[/?#].*$", "", re.sub(r"^[a-z]+://", "", raw, flags=re.I))
            try:
                resolve_target("https://" + host, protocols=("https:",))
            except ApiError:
                pass
            target = host
        monitor = {
            "id": base64.urlsafe_b64encode(os.urandom(12)).decode("ascii").rstrip("="),
            "label": clip(str(body.get("label") or ""), 80) or target,
            "url": target, "type": mtype,
            "recordType": str(body.get("recordType") or "A").upper()[:8] if mtype == "dns" else None,
            "intervalMinutes": min(1440, max(5, int(body.get("intervalMinutes") or 15))),
            "createdAt": now_iso(), "nextRunAt": now_iso(), "samples": [],
        }
        monitors.append(monitor)
        save_monitors(monitors)
        return 200, {"ok": True, "monitor": dict(monitor, samples=[])}
    if action == "remove":
        remaining = [m for m in monitors if m.get("id") != body.get("id")]
        save_monitors(remaining)
        return 200, {"ok": True, "removed": len(monitors) - len(remaining)}
    if action == "run":
        result = monitor_run_due(True)
        result["ok"] = True
        return 200, result
    raise ApiError("Unknown action. Use add, remove or run.")


# =========================================================================== /api/ping

def _icmp_ping(target, timeout=2.5):
    """Real ICMP echo through the system ping binary, when it exists."""
    system = sys.platform
    command = ["ping", "-n", "1", "-w", "1800"] if system == "win32" else ["ping", "-c", "1", "-W", "2"]
    command.append(target)
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return None
    output = (result.stdout or "") + "\n" + (result.stderr or "")
    if result.returncode != 0:
        return {"reachable": False, "latency_ms": None,
                "message": "No ICMP reply" if not re.search(r"unknown host|Name or service not known|could not find", output, re.I)
                else "Host could not be resolved"}
    match = re.search(r"time[=<]\s*([\d.]+)\s*ms", output, re.I)
    latency = float(match.group(1)) if match else (0.5 if re.search(r"time<1\s*ms", output, re.I) else None)
    return {"reachable": True, "latency_ms": latency}


def _tcp_probe(address, family, port, timeout=3):
    started = time.perf_counter()
    try:
        sock = socket.socket(socket.AF_INET6 if family == 6 else socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(timeout)
        try:
            sock.connect((address, port))
            return {"reachable": True, "port": port,
                    "latency_ms": round((time.perf_counter() - started) * 1000, 2)}
        finally:
            sock.close()
    except socket.timeout:
        return {"reachable": False, "port": port, "latency_ms": None,
                "message": "TCP handshake timed out after " + str(timeout) + "000ms"}
    except OSError as exc:
        return {"reachable": False, "port": port, "latency_ms": None,
                "message": str(exc), "code": getattr(exc, "errno", None)}


def api_ping(params, body):
    merged = dict(params)
    merged.update(body or {})
    raw = str(first(merged.get("ip"), merged.get("host"), merged.get("target"), merged.get("url")) or "").strip()
    if not raw:
        raise ApiError("Enter a hostname or IP address to check.")
    if len(raw) > 2048:
        raise ApiError("Target is too long.")
    port_param = merged.get("port")
    explicit_port = int(port_param) if str(port_param or "").isdigit() else None
    if explicit_port is not None and not (0 < explicit_port < 65536):
        raise ApiError("Port must be between 1 and 65535.")
    candidate = raw if re.match(r"^[a-z][a-z0-9+.-]*://", raw, re.I) else "https://" + raw
    target_info = resolve_target(candidate, default_scheme="https")
    ports = [explicit_port] if explicit_port else (
        [target_info["port"]] if target_info["url"].port else [443, 80])

    attempts = []
    best = None
    for port in ports:
        attempt = _tcp_probe(target_info["address"], target_info["family"], port)
        attempts.append(attempt)
        if attempt["reachable"] and (best is None or (attempt["latency_ms"] or 0) < (best["latency_ms"] or 0)):
            best = attempt
        if attempt["reachable"]:
            break

    icmp = _icmp_ping(target_info["hostname"])
    http_info = None
    if best:
        try:
            chain = probe_chain(candidate, method="HEAD", max_hops=4, timeout=8, read_body=False)
            final = chain["final"]
            http_info = {"status": final["status"], "statusText": final["statusText"],
                         "httpVersion": final["httpVersion"], "ttfbMs": final["timings"]["ttfbMs"],
                         "totalMs": final["timings"]["totalMs"], "finalUrl": chain["finalUrl"]}
        except ApiError as exc:
            http_info = {"error": str(exc)}

    reachable = bool((icmp and icmp["reachable"]) or best)
    latency = icmp["latency_ms"] if icmp and icmp.get("latency_ms") is not None else (
        best["latency_ms"] if best else None)
    modes = []
    if icmp is not None:
        modes.append("ICMP echo")
    if best:
        modes.append("TCP handshake")
    if http_info and "error" not in http_info:
        modes.append("HTTP HEAD")
    if not modes:
        modes.append("TCP handshake (no reply)")
    return 200, {
        "ok": True, "target": raw, "ip": target_info["address"], "family": target_info["family"],
        "port": best["port"] if best else ports[0],
        "reachable": reachable, "latency_ms": latency,
        "icmp": icmp, "attempts": attempts, "http": http_info,
        "sent": len(attempts) + (1 if icmp is not None else 0),
        "received": len([a for a in attempts if a["reachable"]]) + (1 if icmp and icmp.get("reachable") else 0),
        "mode": " + ".join(modes),
        "note": ("Measured from this machine with " + " + ".join(m.lower() for m in modes) +
                 ". ICMP comes from the system ping command; TCP and HTTP are measured directly."),
        "checkedAt": now_iso(),
    }


# =========================================================================== HTTP server

API_ROUTES = {
    "dns": (api_dns, ("GET",)),
    "ip": (api_ip, ("GET",)),
    "site": (api_site, ("GET",)),
    "tls": (api_tls, ("GET",)),
    "ct": (api_ct, ("GET",)),
    "globalping": (api_globalping, ("GET", "POST")),
    "playground": (api_playground, ("POST",)),
    "monitor": (api_monitor, ("GET", "POST", "DELETE")),
    "ping": (api_ping, ("GET", "POST")),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "NETFORGE/2.0"
    protocol_version = "HTTP/1.1"

    def reply(self, status, data: bytes, content_type="application/json; charset=utf-8", cache=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if cache:
            self.send_header("Cache-Control", "public, max-age=0, s-maxage=" + str(cache) + ", stale-while-revalidate=" + str(cache * 2))
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.log_date_time_string(), fmt % args))

    # ---- api

    def _api(self, name, method):
        entry = API_ROUTES.get(name)
        if not entry:
            return self.reply(404, json_bytes({"ok": False, "error": "No such API route: " + name}))
        handler, allowed = entry
        if method not in allowed:
            return self.reply(405, json_bytes({"ok": False,
                                               "error": "Method " + method + " not allowed. Use " + " or ".join(allowed) + "."}))
        parsed = urlsplit(self.path)
        params = {}
        for key, value in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True):
            params[key] = value
        body = {}
        if method in ("POST", "PUT", "PATCH", "DELETE"):
            length = int(self.headers.get("Content-Length") or 0)
            if length > 256 * 1024:
                return self.reply(413, json_bytes({"ok": False, "error": "Request body exceeds 256 KB limit."}))
            raw = self.rfile.read(length) if length else b""
            if raw:
                try:
                    body = json.loads(raw.decode("utf-8"))
                except (json.JSONDecodeError, UnicodeDecodeError):
                    return self.reply(400, json_bytes({"ok": False, "error": "Request body is not valid JSON."}))
                if not isinstance(body, dict):
                    return self.reply(400, json_bytes({"ok": False, "error": "Request body must be a JSON object."}))
        try:
            if name in ("globalping",):
                status, payload = handler(params, body, method)
            elif name in ("monitor",):
                status, payload = handler(params, body, method)
            elif name in ("ping", "playground"):
                status, payload = handler(params, body)
            else:
                status, payload = handler(params)
            cache = 0
            return self.reply(status, json_bytes(payload), cache=cache)
        except ApiError as exc:
            payload = {"ok": False, "error": str(exc)}
            payload.update(exc.extra)
            return self.reply(exc.status, json_bytes(payload))
        except Exception as exc:  # noqa: BLE001 - report, never crash the server
            sys.stderr.write("[api:%s] %s\n" % (name, exc))
            return self.reply(500, json_bytes({"ok": False, "error": str(exc) or "Unexpected server error."}))

    # ---- static

    def _static(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        if path in ("", "/"):
            path = "/index.html"
        if path == "/netforge_local.py":
            try:
                return self.reply(200, Path(__file__).read_bytes(), "text/x-python; charset=utf-8")
            except OSError:
                return self.reply(404, b"Not found", "text/plain; charset=utf-8")
        candidate = (ROOT / path.lstrip("/")).resolve()
        try:
            candidate.relative_to(ROOT)
        except ValueError:
            return self.reply(403, b"Forbidden", "text/plain; charset=utf-8")
        if not candidate.is_file():
            if path.endswith("/"):
                candidate = candidate / "index.html"
            else:
                candidate = ROOT / "index.html"
                if not candidate.is_file():
                    return self.reply(404, b"Not found", "text/plain; charset=utf-8")
        if not candidate.is_file():
            return self.reply(404, b"Not found", "text/plain; charset=utf-8")
        mime = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json"):
            mime += "; charset=utf-8"
        try:
            return self.reply(200, candidate.read_bytes(), mime)
        except OSError:
            return self.reply(404, b"Not found", "text/plain; charset=utf-8")

    def do_GET(self):
        parsed = urlsplit(self.path)
        if parsed.path.startswith("/api/"):
            return self._api(parsed.path[5:].strip("/"), "GET")
        return self._static()

    def do_POST(self):
        parsed = urlsplit(self.path)
        if parsed.path.startswith("/api/"):
            return self._api(parsed.path[5:].strip("/"), "POST")
        return self.reply(404, json_bytes({"ok": False, "error": "Not found"}))

    def do_DELETE(self):
        parsed = urlsplit(self.path)
        if parsed.path.startswith("/api/"):
            return self._api(parsed.path[5:].strip("/"), "DELETE")
        return self.reply(404, json_bytes({"ok": False, "error": "Not found"}))

    def do_OPTIONS(self):
        parsed = urlsplit(self.path)
        if parsed.path.startswith("/api/"):
            return self._api(parsed.path[5:].strip("/"), "OPTIONS")
        self.send_response(204)
        self.send_header("Allow", "GET, POST, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()


def site_ready(base: Path) -> bool:
    return all((base / name).is_file() for name in SITE_FILES)


def _zip_candidates() -> list:
    """Places worth checking for a NETFORGE zip when only this script was extracted."""
    bases = [ROOT]
    bases.extend(list(ROOT.parents)[:3])
    bases.append(Path(tempfile.gettempdir()))
    home = Path.home()
    for name in ("Downloads", "Desktop", "Documents", "Letöltések", "Asztal"):
        bases.append(home / name)
    found = []
    seen = set()
    for base in bases:
        try:
            entries = list(base.iterdir())
        except OSError:
            continue
        for entry in entries:
            key = str(entry).lower()
            if key in seen or not entry.is_file() or entry.suffix.lower() != ".zip":
                continue
            if "netforge" not in entry.name.lower():
                continue
            seen.add(key)
            found.append(entry)
    return found


def _safe_extract(archive: Path, destination: Path) -> None:
    """Extract a zip, ignoring absolute paths and parent-directory escapes."""
    with zipfile.ZipFile(archive) as zf:
        for info in zf.infolist():
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or ".." in name.split("/"):
                continue
            zf.extract(info, destination)


def unpack_site(archive: Path) -> Path | None:
    """Unpack a NETFORGE zip into a cache folder and return the folder holding the site."""
    try:
        stamp = str(archive.resolve()) + ":" + str(int(archive.stat().st_mtime))
    except OSError:
        return None
    cache = Path(tempfile.gettempdir()) / ("netforge-site-" + hashlib.sha1(stamp.encode("utf-8")).hexdigest()[:12])
    if not site_ready(cache):
        try:
            cache.mkdir(parents=True, exist_ok=True)
            _safe_extract(archive, cache)
        except (OSError, zipfile.BadZipFile) as exc:
            print("Could not read " + archive.name + " (" + type(exc).__name__ + ").")
            return None
        if not site_ready(cache):
            nested = [p for p in cache.iterdir() if p.is_dir() and site_ready(p)]
            if nested:
                return nested[0]
            return None
    return cache


def locate_site_root(explicit: str | None):
    """Find the folder that holds index.html, even when the script sits inside a zip."""
    if explicit:
        base = Path(explicit).expanduser().resolve()
        if site_ready(base):
            return base, None
        return None, "No index.html in " + str(base)
    if site_ready(ROOT):
        return ROOT, None
    for archive in _zip_candidates():
        unpacked = unpack_site(archive)
        if unpacked is not None:
            return unpacked, "Site files unpacked from " + str(archive)
    return None, None


def pause_before_exit():
    """Keep a double-clicked Windows console window open so the error stays readable."""
    if os.name != "nt":
        return
    try:
        if sys.stdin and sys.stdin.isatty():
            input("Press Enter to close this window ...")
    except (EOFError, KeyboardInterrupt):
        pass


def make_console_safe():
    """Never let a Windows console encoding kill the server."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def bind_server(host: str, port: int):
    """Bind the requested port, then nearby ports, then any free port.

    A bare bind used to abort startup with a traceback whenever the port was
    taken or reserved (Windows Hyper-V/WSL reserve ranges that include 8xxx),
    so the first free port wins and the real address is printed.
    Returns (server, actual_port) or (None, last_error).
    """
    candidates = [port] + [p for p in range(port + 1, port + 11)]
    last_error = None
    for candidate in candidates:
        try:
            server = ThreadingHTTPServer((host, candidate), Handler)
        except OSError as exc:
            last_error = exc
            continue
        actual = server.server_address[1] if candidate == 0 else candidate
        if actual != port:
            if port == 0:
                print("Using port " + str(actual) + ".")
            else:
                print("Port " + str(port) + " was not available; using " + str(actual) + " instead.")
        return server, actual
    try:
        server = ThreadingHTTPServer((host, 0), Handler)
    except OSError as exc:
        return None, exc
    actual = server.server_address[1]
    print("Ports " + str(port) + "-" + str(port + 10) + " were not available; using " + str(actual) + " instead.")
    return server, actual


def main():
    global ROOT, MONITOR_FILE
    make_console_safe()

    parser = argparse.ArgumentParser(description="Run the NETFORGE website and API locally.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--no-open", action="store_true", help="Do not open a browser tab")
    parser.add_argument("--root", help="Folder that holds index.html (default: next to this script)")
    args = parser.parse_args()

    print("NETFORGE local server — python " + sys.version.split()[0] + "")
    if sys.version_info < (3, 10):
        print("NETFORGE needs Python 3.10 or newer; install a current Python and run this again.")
        return 2

    located, note = locate_site_root(args.root)
    if located is None:
        if note:
            print(note)
        print("NETFORGE needs the site files (index.html and the JS/CSS files).")
        print("This script is running on its own, most likely because it was started straight from the zip file.")
        print("")
        print("Fix it in either of these ways:")
        print("  1. Right-click netforge-source.zip -> Extract All..., then run netforge_local.py")
        print("     inside the extracted folder.")
        print("  2. Point the script at the folder that holds index.html:")
        print("     python netforge_local.py --root \"C:\\path\\to\\netforge-source\"")
        print("")
        print("Script directory: " + str(ROOT))
        return 2
    if note:
        print(note)
    ROOT = located
    MONITOR_FILE = ROOT / ".netforge-monitors.json"

    server, bound = bind_server(args.host, args.port)
    if server is None:
        print("NETFORGE could not open a local port on " + args.host + ".")
        print("  " + type(bound).__name__ + ": " + str(bound))
        print("Try another port, for example: python netforge_local.py --port 9100")
        return 1

    shown_host = "127.0.0.1" if args.host in ("0.0.0.0", "") else args.host
    url = "http://" + shown_host + ":" + str(bound) + "/"
    print("NETFORGE local server on " + url)
    print("  site:  131 tools, HU/DE/ES interface")
    print("  api:   /api/dns /api/ip /api/site /api/tls /api/ct /api/globalping /api/playground /api/monitor /api/ping")
    print("  Ctrl+C stops it.")
    if not args.no_open:
        def _open():
            try:
                webbrowser.open(url)
            except Exception:
                pass
        threading.Timer(0.8, _open).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping NETFORGE.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    try:
        exit_code = main()
    except KeyboardInterrupt:
        print("\nStopping NETFORGE.")
        exit_code = 130
    except Exception:
        import traceback
        print("")
        traceback.print_exc()
        print("")
        print("NETFORGE stopped because of the error above. If it is unexpected, run:")
        print("  python netforge_local.py --port 9100 --no-open")
        exit_code = 1
    if exit_code:
        pause_before_exit()
    sys.exit(exit_code)
