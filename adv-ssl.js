/* NETFORGE — SSL & Certificate Intelligence. Direct TLS handshakes and public CT/OCSP data. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  const CAT = NF.CATS.ssl;
  const hostField = (value) => ({ id: 'host', label: 'Hostname', value: value || 'github.com', required: true, hint: 'No scheme or path. Port 443 is used.' });
  const SOURCE = 'Direct TLS handshake from the NETFORGE server (Node TLS stack)';
  const CYPHER_NOTES = {
    'TLS_AES_256_GCM_SHA384': 'AEAD cipher with 256-bit key, SHA-384 transcript hash (TLS 1.3).',
    'TLS_AES_128_GCM_SHA256': 'AEAD cipher with 128-bit key, SHA-256 transcript hash (TLS 1.3).',
    'TLS_CHACHA20_POLY1305_SHA256': 'AEAD cipher preferred on devices without AES hardware acceleration (TLS 1.3).',
    'ECDHE-RSA-AES128-GCM-SHA256': 'Ephemeral ECDHE key exchange with RSA authentication, AES-128-GCM (TLS 1.2).',
    'ECDHE-ECDSA-AES128-GCM-SHA256': 'Ephemeral ECDHE with ECDSA authentication, AES-128-GCM (TLS 1.2).',
  };

  function chainTable(chain) {
    return ui.table((chain || []).map((c, i) => ({
      '#': i, subject: c.subjectText, issuer: c.issuerText,
      validFrom: NF.fmt.day(c.validFrom), validTo: NF.fmt.day(c.validTo),
      ca: c.isCA ? 'CA' : 'end-entity', selfSigned: c.selfSigned ? 'yes' : 'no',
      sha256: c.fingerprintSha256,
    })), { limit: 12, headers: { '#': '#', subject: 'Subject', issuer: 'Issuer', validFrom: 'Not before', validTo: 'Not after', ca: 'Type', selfSigned: 'Self-signed', sha256: 'SHA-256 fingerprint' } });
  }

  NF.tool({
    slug: 'certificate-chain-viewer', name: 'Certificate Chain Viewer', cat: CAT,
    desc: 'Shows the served certificate chain, validity windows, SANs and SHA-256 fingerprints.',
    source: SOURCE,
    fields: [hostField('github.com')],
    submit: 'Inspect chain',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host })),
    render(d) {
      const t = d.tls;
      const leaf = t.leaf || {};
      return '<div class="nf-strip">' + ui.badge(t.trusted ? 'Chain trusted' : 'Chain not trusted', t.trusted ? 'ok' : 'err') +
        ui.badge(t.hostnameMatch ? 'Hostname matches' : 'Hostname mismatch', t.hostnameMatch ? 'ok' : 'err') +
        ui.pill(t.protocol, 'info') + ui.pill(t.chain.length + ' certificates', 'muted') +
        (leaf.daysRemaining !== null && leaf.daysRemaining < 30 ? ui.badge(leaf.daysRemaining + ' days left', 'warn') : '') + '</div>' +
        (t.trustError ? ui.note('<b>TLS verification error:</b> ' + NF.esc(t.trustError)) : '') +
        ui.sub('Leaf certificate') + ui.kv({
          subject: leaf.subjectText, issuer: leaf.issuerText, validFrom: NF.fmt.date(leaf.validFrom), validTo: NF.fmt.date(leaf.validTo),
          daysRemaining: leaf.daysRemaining, expired: leaf.expired, sans: leaf.san, serial: leaf.serial,
          sha256: leaf.fingerprintSha256, sha1: leaf.fingerprintSha1, signatureAlgorithm: leaf.signatureAlgorithm || 'not parsed',
        }) +
        ui.sub('Chain') + chainTable(t.chain) +
        (t.chainComplete ? '' : ui.note('The server did not send a self-signed root. That is normal: roots live in the client trust store. Chain completeness here means the last served certificate is not self-signed.')) +
        ui.note('Verification uses the Node/OpenSSL trust store on the NETFORGE server. Your browser may use a different root store, so a chain can validate in one place and not another.');
    },
  });

  NF.tool({
    slug: 'tls-version-checker', name: 'TLS Version Checker', cat: CAT,
    desc: 'Probes TLS 1.0 through 1.3 with direct handshakes and reports which versions are accepted.',
    source: SOURCE + ' · one handshake per version',
    fields: [hostField('github.com')],
    submit: 'Probe versions',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host, action: 'versions' })),
    render(d) {
      const rows = d.results || [];
      const bad = rows.filter((r) => r.supported && (r.version === 'TLSv1' || r.version === 'TLSv1.1'));
      return '<div class="nf-strip">' + ui.badge(d.supported.length + '/4 versions accepted', d.supported.length ? 'info' : 'err') +
        (bad.length ? ui.badge('Deprecated ' + bad.map((b) => b.label).join(', '), 'warn') : ui.badge('No deprecated versions', 'ok')) + '</div>' +
        rows.map((r) => '<div class="nf-line"><span><strong>' + NF.esc(r.label) + '</strong><small>' + NF.esc(r.supported ? 'negotiated ' + (r.cipher || 'cipher') + ' · ' + r.ms + ' ms' : 'refused: ' + (r.error || 'unsupported')) + '</small></span>' +
          ui.pill(r.supported ? 'supported' : 'not supported', r.supported ? (r.version === 'TLSv1' || r.version === 'TLSv1.1' ? 'warn' : 'ok') : 'muted') + '</div>').join('') +
        ui.note('TLS 1.0 and 1.1 are deprecated (RFC 8996) and should be disabled. TLS 1.2 remains acceptable; TLS 1.3 is preferred because it removes legacy cipher suites and reduces handshake round trips.');
    },
  });

  NF.tool({
    slug: 'tls-cipher-suite-info', name: 'TLS Cipher Suite Information', cat: CAT,
    desc: 'Shows the negotiated cipher and key exchange, with an explanation of the suite.',
    source: SOURCE + ' · negotiated parameters',
    fields: [hostField('cloudflare.com')],
    submit: 'Inspect cipher',
    async run(v) {
      const [tls, versions] = await Promise.all([
        NF.api('tls' + NF.qs({ host: v.host })),
        NF.api('tls' + NF.qs({ host: v.host, action: 'versions' })).catch((e) => ({ error: e.message, results: [] })),
      ]);
      return { host: v.host, tls, versions };
    },
    render(d) {
      const t = d.tls.tls;
      const c = t.cipher || {};
      const kx = t.keyExchange || {};
      const pfs = /ECDHE|DHE/i.test(c.name || '') || /TLSv1\.3/.test(t.protocol || '');
      return '<div class="nf-strip">' + ui.badge(t.protocol, 'ok') + ui.pill(c.name || 'unknown cipher', 'info') +
        ui.badge(pfs ? 'Forward secrecy' : 'No forward secrecy', pfs ? 'ok' : 'warn') + '</div>' +
        ui.kv({
          protocol: t.protocol, cipher: c.name, cipherVersion: c.version, standardName: c.standardName,
          keyExchange: kx.type || 'not exposed', keyExchangeGroup: kx.name || '—', alpn: t.alpn || '—',
          handshakeMs: t.handshakeMs, forwardSecrecy: pfs ? 'ephemeral key exchange' : 'static key exchange',
        }) +
        ui.sub('What this means') + '<p style="font-size:11px;color:var(--muted);line-height:1.75;margin:0">' +
        NF.esc(CYPHER_NOTES[c.name] || 'The cipher suite combines a key exchange, a bulk encryption algorithm and a MAC/PRF. TLS 1.3 suites only specify the AEAD algorithm because key exchange and signatures are negotiated separately.') +
        (pfs ? ' The session key is ephemeral, so recorded traffic cannot be decrypted later even if the server private key leaks.' : ' The session key is derived without an ephemeral exchange, so a future private-key compromise can decrypt recorded traffic.') + '</p>' +
        (d.versions.results && d.versions.results.length ? ui.sub('Cipher negotiated per TLS version') + ui.table(d.versions.results.map((r) => ({ version: r.label, supported: r.supported, cipher: r.cipher, error: r.error }))) : '') +
        ui.note('Cipher preference order is chosen by the server (or client, if the server honours client order). NETFORGE reports the single suite negotiated for this connection, not the full list the server offers.');
    },
  });

  NF.tool({
    slug: 'hsts-checker', name: 'HSTS Checker', cat: CAT,
    desc: 'Reads Strict-Transport-Security, validates max-age and checks the redirect to HTTPS.',
    source: 'HTTP response headers + redirect chain',
    fields: [hostField('github.com')],
    submit: 'Check HSTS',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host, action: 'hsts' })),
    render(d) {
      const h = d.hsts;
      return '<div class="nf-strip">' + ui.badge(h.present ? 'HSTS enabled' : 'HSTS missing', h.present ? 'ok' : 'err') +
        (h.maxAge !== null ? ui.pill('max-age ' + h.maxAge + 's', h.maxAge >= 15552000 ? 'ok' : 'warn') : '') +
        (h.includeSubDomains ? ui.pill('includeSubDomains', 'ok') : ui.pill('no subdomains', 'warn')) +
        (h.preload ? ui.pill('preload', 'ok') : '') + '</div>' +
        (h.present ? ui.kv({ header: h.value, maxAgeDays: h.maxAge !== null ? Math.round(h.maxAge / 86400) + ' days' : '—', includeSubDomains: h.includeSubDomains, preload: h.preload, finalUrl: d.finalUrl, redirects: d.redirects }) : '') +
        '<div style="margin-top:10px">' + (h.issues.length ? h.issues.map((i) => ui.check('warn', 'Policy gap', i)).join('') : ui.check('pass', 'Header looks complete', h.value)) + '</div>' +
        ui.note('HSTS tells browsers to refuse plaintext HTTP for the max-age window. Without includeSubDomains, subdomains can still downgrade. Start with a short max-age while testing.');
    },
  });

  NF.tool({
    slug: 'hsts-preload-checker', name: 'HSTS Preload Checker', cat: CAT,
    desc: 'Checks preload-list status at hstspreload.org and verifies the required header and redirects.',
    source: 'hstspreload.org status API + live HTTP response',
    fields: [hostField('google.com')],
    submit: 'Check preload status',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host, action: 'preload' })),
    render(d) {
      const p = d.preloadStatus || {};
      const status = p.status || (p.error ? 'unknown' : 'unknown');
      const tone = status === 'preloaded' ? 'ok' : status === 'pending' ? 'warn' : 'info';
      return '<div class="nf-strip">' + ui.badge('Preload: ' + status, tone) + ui.badge(d.eligible ? 'Meets header requirements' : 'Requirements not met', d.eligible ? 'ok' : 'warn') + '</div>' +
        ui.kv({ host: d.host, preloadStatus: status, preloadedDomain: p.preloadedDomain || '—', bulk: p.bulk === undefined ? '—' : p.bulk, header: d.hsts.value || 'missing', maxAge: d.hsts.maxAge !== null ? d.hsts.maxAge + 's' : '—' }) +
        ui.sub('Preload requirements') + d.requirements.map((r) => ui.check(r.ok ? 'pass' : 'fail', r.check, r.detail)).join('') +
        (p.error ? ui.note('hstspreload.org was unavailable: ' + NF.esc(p.error) + '. Header checks above are still live measurements.') : '') +
        ui.note(NF.esc(d.note));
    },
  });

  NF.tool({
    slug: 'certificate-authority-lookup', name: 'Certificate Authority Lookup', cat: CAT,
    desc: 'Identifies the issuing CA from the live chain and counts its certificates for the domain via CT.',
    source: 'Live TLS chain + CertSpotter certificate transparency',
    fields: [hostField('github.com')],
    submit: 'Identify CA',
    async run(v) {
      const [tls, ct] = await Promise.all([
        NF.api('tls' + NF.qs({ host: v.host })),
        NF.api('ct' + NF.qs({ domain: v.host, limit: 100 })).catch((e) => ({ error: e.message })),
      ]);
      return { host: v.host, tls, ct };
    },
    render(d) {
      const t = d.tls.tls;
      const leaf = t.leaf || {};
      const issuer = leaf.issuer || {};
      const caCert = (t.chain || [])[1] || {};
      const ct = d.ct || {};
      return ui.kv({
        hostname: d.host,
        leafIssuer: leaf.issuerText,
        issuerOrganization: issuer.O || issuer.CN || '—',
        issuerCountry: issuer.C || '—',
        caCertificateSubject: caCert.subjectText || 'not served',
        caCertificateValidTo: caCert.validTo ? NF.fmt.day(caCert.validTo) : '—',
        trusted: t.trusted,
      }) +
        (ct.certificates ? ui.sub('Issuance history (CT)', ct.total + ' certificates · ' + ct.source) +
          ui.table((ct.issuers || []).map((i) => ({ issuer: i.name, certificates: i.count })), { limit: 12 }) : ui.note('Certificate Transparency data unavailable: ' + NF.esc(ct.error || 'no data'))) +
        ui.note('"Issuer organization" is read from the live certificate subject. Public CAs are audited under the CA/Browser Forum baseline requirements; a certificate is trusted only if the full chain ends in a root your client trusts.');
    },
  });

  NF.tool({
    slug: 'certificate-fingerprint-generator', name: 'Certificate Fingerprint Generator', cat: CAT,
    desc: 'Computes SHA-1 and SHA-256 fingerprints for a PEM certificate, or reads the live one.',
    source: 'Web Crypto in your browser for PEM input · live TLS handshake for host input',
    fields: [
      { id: 'host', label: 'Hostname (optional)', value: 'github.com', hint: 'Used only when no PEM is pasted below.' },
      { id: 'pem', label: 'PEM certificate (optional)', type: 'textarea', rows: 5, value: '', placeholder: '-----BEGIN CERTIFICATE-----…' },
    ],
    submit: 'Generate fingerprints',
    async run(v) {
      const pem = String(v.pem || '').trim();
      if (pem) {
        if (!/-----BEGIN CERTIFICATE-----/.test(pem)) throw new Error('That does not look like a PEM certificate. It must start with -----BEGIN CERTIFICATE-----.');
        const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
        let der;
        try { der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); }
        catch (e) { throw new Error('The PEM body is not valid base64.'); }
        const hex = async (alg) => {
          const buf = await crypto.subtle.digest(alg, der);
          return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
        };
        return { source: 'PEM input (processed locally, never uploaded)', bytes: der.length, sha1: await hex('SHA-1'), sha256: await hex('SHA-256'), sha384: await hex('SHA-384'), sha512: await hex('SHA-512') };
      }
      if (!v.host) throw new Error('Provide a hostname or paste a PEM certificate.');
      const d = await NF.api('tls' + NF.qs({ host: v.host }));
      const leaf = d.tls.leaf || {};
      return { source: 'Live certificate from ' + v.host, bytes: null, sha1: leaf.fingerprintSha1, sha256: leaf.fingerprintSha256, sha384: null, sha512: null, subject: leaf.subjectText, issuer: leaf.issuerText, validTo: leaf.validTo };
    },
    render(d) {
      return ui.kv({ source: d.source, size: d.bytes ? d.bytes + ' bytes DER' : '—', subject: d.subject, issuer: d.issuer, validTo: d.validTo }) +
        ui.sub('Fingerprints') + ui.kv({ sha1: d.sha1 || 'not computed', sha256: d.sha256, sha384: d.sha384 || 'not computed', sha512: d.sha512 || 'not computed' }) +
        ui.note('Compare the SHA-256 fingerprint against the value published by the certificate owner. SHA-1 is shown for legacy tooling only and is not collision-resistant.');
    },
  });

  NF.tool({
    slug: 'certificate-transparency-lookup', name: 'Certificate Transparency Lookup', cat: CAT,
    desc: 'Lists publicly logged certificates for a domain, including subdomains, issuers and expiry.',
    source: 'CertSpotter CT API (crt.sh fallback)',
    fields: [
      { id: 'domain', label: 'Domain', value: 'example.com', required: true },
      { id: 'subdomains', label: 'Include subdomains', type: 'checkbox', value: true },
    ],
    submit: 'Search CT logs',
    run: (v) => NF.api('ct' + NF.qs({ domain: v.domain, subdomains: v.subdomains ? 1 : 0, limit: 100 })),
    render(d) {
      const now = Date.now();
      return '<div class="nf-strip">' + ui.badge(d.total + ' certificates logged', 'ok') + ui.pill(d.source, 'info') +
        (d.includeSubdomains ? ui.pill('including subdomains', 'muted') : '') + '</div>' +
        (d.summary ? ui.stats([
          { label: 'Expired', value: d.summary.expired },
          { label: 'Revoked', value: d.summary.revoked },
          { label: 'Issuers', value: d.summary.uniqueIssuers },
          { label: 'Earliest', value: NF.fmt.day(d.summary.earliest) },
        ]) : '') +
        (d.issuers && d.issuers.length ? ui.sub('Issuers') + ui.table(d.issuers.map((i) => ({ issuer: i.name, certificates: i.count })), { limit: 10 }) : '') +
        ui.sub('Certificates') + ui.table(d.certificates.map((c) => ({
          commonName: c.commonName, issuer: c.issuer, notBefore: NF.fmt.day(c.notBefore), notAfter: NF.fmt.day(c.notAfter),
          names: (c.dnsNames || []).length, expired: c.notAfter && new Date(c.notAfter).getTime() < now ? 'expired' : 'valid',
          revoked: c.revoked === null ? 'unknown' : c.revoked ? 'yes' : 'no',
        })), { limit: 100 }) +
        (d.certificates[0] && d.certificates[0].dnsNames.length > 1 ? ui.sub('Names on newest certificate') + d.certificates[0].dnsNames.map((n) => ui.pill(n, 'muted')).join('') : '') +
        ui.note('CT logs are append-only. Unexpected names here can indicate a mis-issued certificate or a shadow IT deployment — review before acting.');
    },
  });

  NF.tool({
    slug: 'ocsp-status-checker', name: 'OCSP Status Checker', cat: CAT,
    desc: 'Builds an OCSP request for the live certificate and queries the CA responder.',
    source: 'RFC 6960 OCSP request to the certificate AIA responder',
    fields: [hostField('github.com')],
    submit: 'Check OCSP',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host, action: 'ocsp' })),
    render(d) {
      if (!d.available) {
        return '<div class="nf-strip">' + ui.badge('OCSP unavailable', 'warn') + (d.ocspUrl ? ui.pill(d.ocspUrl, 'muted') : '') + '</div>' +
          '<div class="nf-empty">' + NF.esc(d.reason) + '</div>' +
          ui.note('Many CAs now issue short-lived certificates and omit OCSP entirely. Absence of an OCSP responder is not an error condition.');
      }
      const tone = d.status === 'good' ? 'ok' : d.status === 'revoked' ? 'err' : 'warn';
      return '<div class="nf-strip">' + ui.badge('OCSP ' + d.status, tone) + ui.pill(d.responderHost, 'info') + ui.pill(d.transport + ' request', 'muted') + '</div>' +
        ui.kv({ status: d.status, responder: d.ocspUrl, producedAt: NF.fmt.date(d.producedAt), thisUpdate: NF.fmt.date(d.thisUpdate), nextUpdate: d.nextUpdate ? NF.fmt.date(d.nextUpdate) : 'not provided', revokedAt: d.revokedAt, reason: d.reason, responseBytes: d.responseBytes, requestBytes: d.requestBytes }) +
        ui.note(NF.esc(d.signatureNote) + ' Responder transport is validated, but the OCSP response signature itself is not verified by NETFORGE.');
    },
  });

  NF.tool({
    slug: 'certificate-expiration-monitor', name: 'Certificate Expiration Monitor', cat: CAT,
    desc: 'Shows exact certificate expiry, days remaining and the issuer, and can save a browser monitor.',
    source: SOURCE,
    fields: [hostField('github.com')],
    submit: 'Check expiry',
    run: (v) => NF.api('tls' + NF.qs({ host: v.host, action: 'inspect' })),
    render(d) {
      const t = d.tls;
      const leaf = t.leaf || {};
      const days = leaf.daysRemaining;
      const pct = days === null ? 0 : Math.max(0, Math.min(100, Math.round((days / 365) * 100)));
      const tone = leaf.expired ? 'red' : days !== null && days < 14 ? 'red' : days !== null && days < 30 ? 'amber' : '';
      const label = leaf.expired ? 'EXPIRED' : days !== null ? days + ' days remaining' : 'unknown';
      return '<div class="nf-strip">' + ui.badge(label, leaf.expired ? 'err' : days !== null && days < 30 ? 'warn' : 'ok') +
        ui.pill(leaf.issuerText || 'issuer unknown', 'muted') + '</div>' +
        '<div class="nf-bars" style="margin:12px 0"><div class="nf-bar-row"><b>lifetime used</b><div class="nf-bar ' + tone + '"><i style="width:' + (100 - pct) + '%"></i></div><em>' + pct + '% left</em></div></div>' +
        ui.kv({
          host: d.host, validFrom: NF.fmt.date(leaf.validFrom), validTo: NF.fmt.date(leaf.validTo),
          daysRemaining: days, expired: leaf.expired, trusted: t.trusted, hostnameMatch: t.hostnameMatch,
          issuer: leaf.issuerText, serial: leaf.serial,
        }) +
        '<div style="margin-top:12px"><button class="btn" data-mon-save=\'' + JSON.stringify({ type: 'tls', url: d.host, label: d.host + ' certificate' }).replace(/'/g, '&#39;') + '\'>Save as monitor</button></div>' +
        ui.note('The certificate is re-read live on every run. Renewal reminders belong outside the certificate itself — use the Monitoring page for that, and remember browsers require a valid chain as well as an unexpired date.');
    },
  });
})();
