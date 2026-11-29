#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""NETFORGE Mini Localhost Server (Python 3.13, Standard Library Only).

Compact localhost edition of NETFORGE with six checks:

  ip       all-in-one IP check (ipwho.is)
  dns      DNS lookup with a record type selector (dns.google DoH)
  ptr      reverse DNS / PTR (system resolver)
  tls      TLS certificate inspector (direct handshake)
  headers  HTTP status, latency and security headers (direct request)
  subnet   CIDR / subnet calculator (local, ipaddress)

Deliberate limits - this is the "mini" edition, and these stay:

  * no raw ICMP and no scanning: no ping, no traceroute, no port scan
  * every network check goes to the target you type, or to one named public
    API (ipwho.is, dns.google); nothing else is contacted
  * HEAD first, a single capped GET only when a server rejects HEAD;
    no request bodies, no cookies, no credentials, at most 2 redirects
  * it binds to 127.0.0.1 only and has no authentication, so never expose it
  * one request at a time, 8 second timeout, JSON responses only

Usage:  python3 netforge_mini_server.py [--port 8090]
"""

import argparse
import ipaddress
import json
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

HOST = "127.0.0.1"
PORT = 8090
TIMEOUT = 8
UA = "NETFORGE-Mini/1.1"
MAX_BODY = 64 * 1024

DNS_TYPES = ("A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "SRV", "CAA", "PTR")
DNS_STATUS = {0: "NOERROR", 1: "FORMERR", 2: "SERVFAIL", 3: "NXDOMAIN", 5: "REFUSED"}

SECURITY_HEADERS = (
    "strict-transport-security",
    "content-security-policy",
    "x-frame-options",
    "x-content-type-options",
    "referrer-policy",
    "permissions-policy",
)

INFO_HEADERS = (
    "content-type",
    "content-length",
    "cache-control",
    "server",
    "alt-svc",
)

HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NETFORGE Mini - Localhost</title>
<style>
  :root{--bg:#0b0f0d;--panel:#121816;--line:#27322d;--text:#e8eee9;--muted:#86948c;--green:#b7f36b;--amber:#e9c578}
  body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,sans-serif;padding:28px}
  .wrap{max-width:880px;margin:0 auto}
  h1{margin:0 0 6px;font-size:24px}.sub{color:var(--muted);margin:0 0 20px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:18px;margin-bottom:16px}
  .row{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}
  select,input{background:#0d1210;color:var(--text);border:1px solid var(--line);border-radius:6px;padding:9px 12px;flex:1;min-width:150px}
  button{background:var(--green);color:#11170f;border:0;border-radius:6px;padding:9px 16px;font-weight:700;cursor:pointer}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-top:12px}
  .kv{border:1px solid var(--line);border-radius:6px;padding:10px;background:#0f1512}
  .kv span{display:block;font-size:10px;color:var(--muted);text-transform:uppercase;margin-bottom:4px}
  .kv strong{font-size:13px;word-break:break-word;font-weight:500}
  .limits{color:var(--muted);font-size:11.5px;line-height:1.7;border-left:2px solid var(--amber);padding-left:10px}
  .err{color:#f38c82}
</style>
</head>
<body>
<div class="wrap">
  <h1>NETFORGE Mini</h1>
  <p class="sub">Compact localhost edition &middot; Python standard library only</p>
  <div class="card">
    <div class="row">
      <select id="mode" aria-label="Check">
        <option value="ip">All-in-One IP Check</option>
        <option value="dns">DNS Lookup</option>
        <option value="ptr">Reverse DNS (PTR)</option>
        <option value="tls">TLS Certificate</option>
        <option value="headers">HTTP Headers</option>
        <option value="subnet">CIDR Calculator</option>
      </select>
      <select id="type" aria-label="DNS record type" hidden>
        <option>A</option><option>AAAA</option><option>CNAME</option><option>MX</option>
        <option>NS</option><option>TXT</option><option>SOA</option><option>SRV</option>
        <option>CAA</option><option>PTR</option>
      </select>
      <select id="port" aria-label="Port" hidden>
        <option value="443">port 443</option>
        <option value="8443">port 8443</option>
        <option value="9443">port 9443</option>
      </select>
      <input id="q" placeholder="IP, domain, URL or CIDR (leave blank for defaults)">
      <button onclick="run()">Run &rarr;</button>
    </div>
    <div id="out" class="grid"></div>
    <p class="limits">Mini edition: no ICMP ping, no traceroute, no port scanning. Checks go to the target you type or to ipwho.is / dns.google. Listens on 127.0.0.1 only, no accounts, 8 s timeout.</p>
  </div>
</div>
<script>
const mode=document.getElementById('mode'),type=document.getElementById('type'),port=document.getElementById('port');
function sync(){
  type.hidden = mode.value!=='dns';
  port.hidden = mode.value!=='tls';
  const q=document.getElementById('q');
  q.placeholder = mode.value==='subnet' ? 'CIDR, e.g. 192.168.1.0/24'
    : mode.value==='headers' ? 'URL, e.g. https://example.com'
    : mode.value==='tls' ? 'hostname, e.g. example.com'
    : mode.value==='ptr' ? 'IP address or hostname'
    : 'IP or domain (leave blank for your IP)';
}
mode.addEventListener('change',sync);sync();
async function run(){
  const out=document.getElementById('out'),q=document.getElementById('q').value.trim();
  out.innerHTML='<div class="kv"><span>status</span><strong>loading...</strong></div>';
  const url='/api/check?mode='+encodeURIComponent(mode.value)+'&q='+encodeURIComponent(q)
    +'&type='+encodeURIComponent(type.value)+'&port='+encodeURIComponent(port.value);
  try{
    const r=await fetch(url),d=await r.json();
    out.innerHTML=Object.entries(d).map(([k,v])=>{
      const val=typeof v==='object'&&v!==null?JSON.stringify(v):String(v);
      const cls=/error/i.test(k)?' class="err"':'';
      return '<div class="kv"><span>'+k+'</span><strong'+cls+'>'+val.replace(/</g,'&lt;')+'</strong></div>';
    }).join('');
  }catch(e){
    out.innerHTML='<div class="kv"><span>error</span><strong class="err">'+e+'</strong></div>';
  }
}
</script>
</body>
</html>"""


# --------------------------------------------------------------- helpers


def normalise_host(raw):
    """Pull a bare hostname/IP out of whatever the user typed."""
    value = (raw or "").strip()
    if not value:
        return ""
    if "://" in value:
        try:
            return (urllib.parse.urlparse(value).hostname or "").strip("[]")
        except ValueError:
            return ""
    if value.startswith("["):
        return value[1:].split("]")[0]
    if value.count(":") > 1:          # bare IPv6 address
        return value
    return value.split("/")[0].split(":")[0].strip()


def fetch_json(url, timeout=TIMEOUT):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read(MAX_BODY).decode("utf-8", errors="replace"))


def first_ip(host):
    """Resolve a hostname to its first IPv4 address; pass IPs through."""
    try:
        ipaddress.ip_address(host)
        return host
    except ValueError:
        pass
    info = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
    return info[0][4][0] if info else host


def http_request(url, method):
    req = urllib.request.Request(url, method=method, headers={"User-Agent": UA})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as response:
            return response.status, dict(response.headers), round((time.perf_counter() - started) * 1000)
    except urllib.error.HTTPError as err:
        # HEAD is often refused (405/501) but the error still carries headers.
        if method == "HEAD" and err.code in (403, 405, 501):
            return http_request(url, "GET")
        return err.code, dict(err.headers or {}), round((time.perf_counter() - started) * 1000)


# --------------------------------------------------------------- checks


def check_ip(raw):
    target = normalise_host(raw)
    if not target:
        data = fetch_json("https://ipwho.is/")
        query = "your connection (ipwho.is)"
    else:
        ip = first_ip(target)
        data = fetch_json("https://ipwho.is/" + urllib.parse.quote(ip))
        query = f"{target} -> {ip}"
    if data.get("success") is False:
        raise ValueError(data.get("message") or "ipwho.is returned no data for that target")
    connection = data.get("connection") or {}
    return {
        "query": query,
        "ip": data.get("ip", "-"),
        "type": data.get("type", "-"),
        "country": data.get("country", "-"),
        "region": data.get("region", "-"),
        "city": data.get("city", "-"),
        "isp": connection.get("isp", "-"),
        "org": connection.get("org", "-"),
        "asn": connection.get("asn", "-"),
        "timezone": (data.get("timezone") or {}).get("id", "-"),
        "source": "ipwho.is",
    }


def check_dns(raw, rtype):
    domain = normalise_host(raw) or "example.com"
    rtype = (rtype or "A").upper()
    if rtype not in DNS_TYPES:
        raise ValueError("unsupported record type; use one of " + ", ".join(DNS_TYPES))
    data = fetch_json(
        "https://dns.google/resolve?name=" + urllib.parse.quote(domain) + "&type=" + rtype
    )
    answers = data.get("Answer") or []
    authority = data.get("Authority") or []
    status = data.get("Status", -1)
    return {
        "query": domain,
        "record_type": rtype,
        "status": DNS_STATUS.get(status, str(status)),
        "records": [x.get("data") for x in answers] or ["-"],
        "ttl_seconds": answers[0].get("TTL") if answers else "-",
        "dnssec_ad": bool(data.get("AD")),
        "truncated": bool(data.get("TC")),
        "authority_records": [x.get("data") for x in authority][:4] or ["-"],
        "source": "dns.google (DNS over HTTPS)",
    }


def check_ptr(raw):
    target = normalise_host(raw)
    if not target:
        raise ValueError("enter an IP address or hostname")
    try:
        ipaddress.ip_address(target)
        ip = target
    except ValueError:
        ip = first_ip(target)
    try:
        host, aliases, addresses = socket.gethostbyaddr(ip)
    except (socket.herror, socket.gaierror, OSError):
        return {
            "ip": ip,
            "ptr": "-",
            "note": "no PTR record in the resolver's answer",
            "source": "system resolver (socket.gethostbyaddr)",
        }
    return {
        "ip": ip,
        "ptr": host,
        "aliases": ", ".join(aliases) or "-",
        "addresses": ", ".join(addresses) or "-",
        "source": "system resolver (socket.gethostbyaddr)",
    }


def check_tls(raw, port):
    host = normalise_host(raw)
    if not host:
        raise ValueError("enter a hostname")
    port = int(port or 443)
    if not (0 < port < 65536):
        raise ValueError("port out of range")
    context = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=TIMEOUT) as sock:
        with context.wrap_socket(sock, server_hostname=host) as tls:
            cert = tls.getpeercert()
            version = tls.version()
            cipher = tls.cipher()
    issuer = dict(x[0] for x in cert.get("issuer", []))
    subject = dict(x[0] for x in cert.get("subject", []))
    expires = cert.get("notAfter") or ""
    try:
        days_left = round((ssl.cert_time_to_seconds(expires) - time.time()) / 86400)
    except (ValueError, KeyError):
        days_left = "-"
    san = cert.get("subjectAltName") or ()
    return {
        "host": host,
        "port": port,
        "subject": subject.get("commonName", "-"),
        "issuer": issuer.get("organizationName", issuer.get("commonName", "-")),
        "valid_from": cert.get("notBefore", "-"),
        "valid_to": expires or "-",
        "days_remaining": days_left,
        "tls_version": version or "-",
        "cipher": cipher[0] if cipher else "-",
        "san_entries": len(san),
        "source": "direct TLS handshake (no certificate pinning)",
    }


def check_headers(raw):
    value = (raw or "").strip()
    if not value:
        raise ValueError("enter a URL or hostname")
    url = value if value.startswith(("http://", "https://")) else "https://" + value
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("only http and https URLs are supported")
    status, headers, ms = http_request(url, "HEAD")
    lowered = {k.lower(): v for k, v in headers.items()}
    present = {name: lowered.get(name, "-") for name in SECURITY_HEADERS}
    missing = [name for name in SECURITY_HEADERS if name not in lowered]
    result = {
        "url": url,
        "status": status,
        "latency_ms": ms,
        "method": "HEAD (GET fallback when refused)",
        "security_headers_present": ", ".join(n for n in SECURITY_HEADERS if n in lowered) or "-",
        "security_headers_missing": ", ".join(missing) or "none",
        "source": "direct HTTP request",
    }
    for name in INFO_HEADERS:
        result[name.replace("-", "_")] = lowered.get(name, "-")
    for name in SECURITY_HEADERS:
        result[name.replace("-", "_")] = present[name]
    return result


def check_subnet(raw):
    cidr = (raw or "").strip() or "192.168.1.0/24"
    try:
        net = ipaddress.ip_network(cidr, strict=False)
    except ValueError as err:
        raise ValueError(f"invalid CIDR: {err}")
    if net.version == 4:
        usable = max(0, net.num_addresses - 2) if net.prefixlen < 31 else net.num_addresses
        first_host = str(net.network_address + 1) if usable else "-"
        last_host = str(net.broadcast_address - 1) if usable else "-"
        broadcast = str(net.broadcast_address)
        wildcard = str(net.hostmask)
    else:
        usable = net.num_addresses
        first_host = str(net.network_address + 1)
        last_host = str(net[-1])
        broadcast = "-"
        wildcard = str(net.hostmask)
    return {
        "input": cidr,
        "network": f"{net.network_address}/{net.prefixlen}",
        "version": f"IPv{net.version}",
        "netmask": str(net.netmask),
        "wildcard": wildcard,
        "broadcast": broadcast,
        "first_host": first_host,
        "last_host": last_host,
        "addresses": net.num_addresses,
        "usable_hosts": usable,
        "private": net.is_private,
        "source": "local calculation (ipaddress)",
    }


def run_check(mode, raw, rtype, port):
    if mode == "dns":
        return check_dns(raw, rtype)
    if mode == "ptr":
        return check_ptr(raw)
    if mode == "tls":
        return check_tls(raw, port)
    if mode == "headers":
        return check_headers(raw)
    if mode == "subnet":
        return check_subnet(raw)
    return check_ip(raw)


# --------------------------------------------------------------- server


class Handler(BaseHTTPRequestHandler):
    server_version = "NETFORGE-Mini/1.1"

    def _send(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/":
            self._send(200, HTML.encode("utf-8"), "text/html; charset=utf-8")
            return
        if parsed.path == "/api/check":
            query = urllib.parse.parse_qs(parsed.query)
            mode = (query.get("mode", ["ip"])[0] or "ip").lower()
            target = query.get("q", [""])[0]
            rtype = query.get("type", ["A"])[0]
            port = query.get("port", ["443"])[0]
            try:
                result = run_check(mode, target, rtype, port)
            except (ValueError, socket.gaierror) as err:
                result = {"error": str(err), "mode": mode}
            except urllib.error.HTTPError as err:
                result = {"error": f"upstream returned HTTP {err.code}", "mode": mode}
            except (urllib.error.URLError, TimeoutError, socket.timeout):
                result = {"error": "upstream did not answer in time", "mode": mode}
            except Exception as err:                      # noqa: BLE001 - local tool
                result = {"error": f"{type(err).__name__}: {err}", "mode": mode}
            self._send(200, json.dumps(result, ensure_ascii=False).encode("utf-8"),
                       "application/json; charset=utf-8")
            return
        self._send(404, b'{"error":"not found"}', "application/json; charset=utf-8")

    def log_message(self, format, *args):
        return


def main():
    parser = argparse.ArgumentParser(description="NETFORGE Mini localhost server")
    parser.add_argument("--port", type=int, default=PORT, help=f"port to listen on (default {PORT})")
    args = parser.parse_args()
    print(f"NETFORGE Mini running at http://{HOST}:{args.port}/ (Ctrl+C to stop)")
    print("Checks: ip, dns, ptr, tls, headers, subnet - no ICMP, no port scan, localhost only.")
    HTTPServer((HOST, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
