'use strict';

/* Dependency-free HTML/robots/sitemap analysis. Regex based on purpose: the goal is
   inspection, not rendering or full spec validation. */

const TRACKERS = [
  ['Google Analytics', /(?:googletagmanager\.com\/gtag|google-analytics\.com|gtag\()/i],
  ['Google Tag Manager', /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]+/i],
  ['Facebook Pixel', /connect\.facebook\.net|fbq\(/i],
  ['Hotjar', /static\.hotjar\.com|hj\(/i],
  ['Segment', /cdn\.segment\.com\/analytics/i],
  ['Plausible', /plausible\.io\/js/i],
  ['Matomo', /matomo\.js|piwik\.js/i],
  ['Cloudflare', /cdnjs\.cloudflare\.com|cloudflareinsights/i],
  ['Sentry', /sentry-cdn|@sentry\//i],
  ['Intercom', /widget\.intercom\.io/i],
  ['HubSpot', /js\.hs-scripts\.com/i],
  ['TikTok Pixel', /analytics\.tiktok\.com/i],
  ['LinkedIn Insight', /snap\.licdn\.com/i],
  ['Clarity', /clarity\.ms/i],
];

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

function attrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>`]+))/g;
  let m;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decodeEntities(m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5] || '');
  return out;
}

function allTags(html, name) {
  const out = [];
  const re = new RegExp('<' + name + '\\b[^>]*>', 'gi');
  let m;
  while ((m = re.exec(html))) out.push({ tag: m[0], attrs: attrs(m[0]) });
  return out;
}

function extractMeta(html) {
  const metas = allTags(html, 'meta').map((t) => t.attrs).filter((a) => a.content !== undefined);
  const byKey = {};
  for (const a of metas) {
    const key = (a.property || a.name || a['http-equiv'] || a.itemprop || '').toLowerCase();
    if (key) byKey[key] = a.content;
  }
  return { list: metas, byKey };
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

function absolute(href, base) {
  try { return new URL(href, base).href; } catch (_) { return null; }
}

function extractLinks(html, base) {
  return allTags(html, 'link').map((t) => ({
    rel: (t.attrs.rel || '').toLowerCase(), href: t.attrs.href || '', type: t.attrs.type || '',
    sizes: t.attrs.sizes || '', url: t.attrs.href ? absolute(t.attrs.href, base) : null,
  })).filter((l) => l.href);
}

function extractResources(html, base) {
  const out = [];
  const push = (url, kind, extra) => {
    if (!url || /^data:|^javascript:|^about:/i.test(url)) return;
    const abs = absolute(url, base);
    if (!abs) return;
    out.push(Object.assign({ url: abs, kind }, extra || {}));
  };
  for (const s of allTags(html, 'script')) push(s.attrs.src, 'script', { async: 'async' in s.attrs, defer: 'defer' in s.attrs, module: s.attrs.type === 'module' });
  for (const l of allTags(html, 'link')) {
    const rel = (l.attrs.rel || '').toLowerCase();
    if (/stylesheet/.test(rel)) push(l.attrs.href, 'style');
    else if (/preload/.test(rel)) push(l.attrs.href, 'preload:' + (l.attrs.as || 'other'));
    else if (/icon/.test(rel)) push(l.attrs.href, 'icon');
    else if (/font/.test(rel)) push(l.attrs.href, 'font');
  }
  for (const i of allTags(html, 'img')) push(i.attrs.src || i.attrs['data-src'], 'image', { alt: i.attrs.alt, width: i.attrs.width, height: i.attrs.height, loading: i.attrs.loading });
  for (const f of allTags(html, 'iframe')) push(f.attrs.src, 'iframe');
  for (const v of allTags(html, 'video')) push(v.attrs.src || v.attrs.poster, 'media');
  for (const a of allTags(html, 'audio')) push(a.attrs.src, 'media');
  return out;
}

function extractAnchors(html) {
  return allTags(html, 'a').map((t) => ({ href: t.attrs.href || '', rel: t.attrs.rel || '', text: '' }));
}

function extractInlineStyles(html) {
  return (html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/gi) || []).map((s) => s.replace(/<[^>]+>/g, ''));
}

function analyzeHtml(html, pageUrl) {
  const meta = extractMeta(html);
  const title = extractTitle(html);
  const resources = extractResources(html, pageUrl);
  const links = extractLinks(html, pageUrl);
  const anchors = extractAnchors(html);
  const images = resources.filter((r) => r.kind === 'image');
  const headings = {};
  for (const level of [1, 2, 3, 4, 5, 6]) headings['h' + level] = (html.match(new RegExp('<' + 'h' + level + '\\b', 'gi')) || []).length;

  const ids = [];
  const idRe = /\sid\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = idRe.exec(html))) ids.push(m[2] !== undefined ? m[2] : m[3]);
  const seen = new Set();
  const duplicateIds = [...new Set(ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false))))];

  const scripts = allTags(html, 'script');
  const externalScripts = scripts.filter((s) => s.attrs.src);
  const inlineScripts = scripts.filter((s) => !s.attrs.src && /<script\b[^>]*>[\s\S]{1,}?<\/script>/i.test(s.tag));
  const inlineScriptCount = (html.match(/<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi) || []).length;

  const mixed = [];
  if (/^https:/i.test(pageUrl)) {
    const checks = [
      /<(?:script|img|iframe|video|audio|source|link|form)\b[^>]*(?:src|href|action)\s*=\s*["'](http:\/\/[^"']+)/gi,
    ];
    for (const re of checks) {
      let mm;
      while ((mm = re.exec(html))) mixed.push(mm[1]);
    }
    const srcset = html.match(/srcset\s*=\s*["']([^"']+)["']/gi) || [];
    for (const s of srcset) {
      const found = s.match(/http:\/\/[^\s,'"]+/g) || [];
      mixed.push(...found);
    }
  }

  const thirdParty = resources.filter((r) => { try { return new URL(r.url).hostname !== new URL(pageUrl).hostname; } catch (_) { return false; } });
  const trackers = TRACKERS.filter(([, re]) => re.test(html)).map(([name]) => name);

  const lang = (/<html\b[^>]*\blang\s*=\s*["']([^"']+)/i.exec(html) || [])[1] || '';
  const doctype = (/<!doctype\s+([^>]+)>/i.exec(html) || [])[1] || '';
  const charset = meta.byKey['charset'] || (meta.byKey['content-type'] || '').match(/charset=([\w-]+)/i)?.[1] || '';
  const canonical = links.find((l) => l.rel.includes('canonical'));
  const relNext = links.filter((l) => l.rel === 'next' || l.rel === 'prev').map((l) => ({ rel: l.rel, url: l.url }));

  const ldJson = [];
  const ldRe = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = ldRe.exec(html))) {
    try { ldJson.push(JSON.parse(m[1].trim())); } catch (_) { ldJson.push({ parseError: true, sample: m[1].trim().slice(0, 120) }); }
  }

  const schemaTypes = ldJson.map((j) => j && j['@type']).flat().filter(Boolean);

  return {
    title, titleLength: title.length,
    description: meta.byKey.description || '',
    descriptionLength: (meta.byKey.description || '').length,
    canonical: canonical ? canonical.url : null,
    robotsMeta: meta.byKey.robots || '',
    viewport: meta.byKey.viewport || '',
    charset, lang, doctype: doctype.trim(),
    openGraph: Object.fromEntries(Object.entries(meta.byKey).filter(([k]) => k.startsWith('og:'))),
    twitter: Object.fromEntries(Object.entries(meta.byKey).filter(([k]) => k.startsWith('twitter:'))),
    headings, h1: (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi) || []).map((h) => stripTags(h)).filter(Boolean),
    images: { total: images.length, missingAlt: images.filter((i) => i.alt === undefined || i.alt === null).length, lazy: images.filter((i) => i.loading === 'lazy').length, sample: images.slice(0, 40) },
    scripts: { total: scripts.length, external: externalScripts.length, inline: inlineScriptCount, async: externalScripts.filter((s) => 'async' in s.attrs).length, defer: externalScripts.filter((s) => 'defer' in s.attrs).length },
    stylesheets: links.filter((l) => l.rel.includes('stylesheet')).length,
    inlineStyleBlocks: extractInlineStyles(html).length,
    iframes: allTags(html, 'iframe').length,
    forms: allTags(html, 'form').length,
    resources: { total: resources.length, thirdParty: thirdParty.length, list: resources.slice(0, 80) },
    thirdPartyHosts: [...new Set(thirdParty.map((r) => { try { return new URL(r.url).hostname; } catch (_) { return null; } }).filter(Boolean))],
    trackers,
    mixedContent: [...new Set(mixed)],
    duplicateIds,
    idCount: ids.length,
    anchors: { total: anchors.length, empty: anchors.filter((a) => !a.href || a.href === '#' || /^javascript:/i.test(a.href)).length },
    structuredData: { blocks: ldJson.length, types: schemaTypes },
    wordCount: stripTags(html).split(/\s+/).filter(Boolean).length,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
    relNext,
    hreflang: links.filter((l) => l.rel === 'alternate' && l.href).map((l) => l.href),
  };
}

/** Structural checks. Labelled as structural/heuristic, not W3C conformance. */
function validateHtml(html, analysis, headers) {
  const issues = [];
  const add = (severity, code, message) => issues.push({ severity, code, message });
  if (!analysis.doctype) add('error', 'doctype', 'Missing <!doctype html> declaration.');
  else if (!/^html\b/i.test(analysis.doctype)) add('error', 'doctype', 'Doctype is not html: ' + analysis.doctype);
  if (!analysis.lang) add('warning', 'lang', 'The <html> element has no lang attribute.');
  if (!analysis.title) add('error', 'title', 'No <title> element found.');
  else if (analysis.titleLength > 70) add('warning', 'title-length', 'Title is ' + analysis.titleLength + ' characters (commonly 50–60 recommended).');
  if (!analysis.description) add('warning', 'description', 'No meta description.');
  if (analysis.headings.h1 === 0) add('warning', 'h1', 'No <h1> heading found.');
  if (analysis.headings.h1 > 1) add('note', 'h1-multiple', analysis.headings.h1 + ' <h1> elements found.');
  if (analysis.duplicateIds.length) add('error', 'duplicate-id', 'Duplicate id attributes: ' + analysis.duplicateIds.slice(0, 6).join(', '));
  if (analysis.images.missingAlt) add('warning', 'img-alt', analysis.images.missingAlt + ' image(s) without an alt attribute.');
  if (!analysis.charset) add('warning', 'charset', 'No charset declared in the document.');
  if (!analysis.viewport) add('warning', 'viewport', 'No viewport meta tag; mobile layout may break.');
  if (analysis.mixedContent.length) add('error', 'mixed-content', analysis.mixedContent.length + ' insecure http:// resource reference(s) on an https page.');
  if (/<html[^>]*>/i.test(html) && !/<\/html>/i.test(html)) add('warning', 'html-close', 'Missing closing </html> tag.');
  const openDiv = (html.match(/<div\b/gi) || []).length;
  const closeDiv = (html.match(/<\/div>/gi) || []).length;
  if (openDiv !== closeDiv) add('note', 'div-balance', 'Unbalanced <div> tags: ' + openDiv + ' open vs ' + closeDiv + ' close (may be HTML5-implied or a nesting error).');
  if (/<img\b[^>]*(?<!\/)>/i.test(html) && /xhtml/i.test(analysis.doctype)) add('note', 'self-closing', 'XHTML doctype with non-self-closed tags.');
  if (!headers['content-type']) add('warning', 'content-type-header', 'Response has no Content-Type header.');
  return {
    issues,
    counts: {
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
      notes: issues.filter((i) => i.severity === 'note').length,
    },
    method: 'NETFORGE structural checks (heuristic, not a W3C conformance run)',
  };
}

function parseCsp(value) {
  const out = { raw: value || '', directives: {}, issues: [] };
  if (!value) {
    out.issues.push({ severity: 'high', message: 'No Content-Security-Policy header.' });
    return out;
  }
  for (const part of String(value).split(';')) {
    const bits = part.trim().split(/\s+/).filter(Boolean);
    if (!bits.length) continue;
    out.directives[bits[0].toLowerCase()] = bits.slice(1);
  }
  const has = (name) => Object.prototype.hasOwnProperty.call(out.directives, name);
  const values = (name) => out.directives[name] || [];
  if (/'unsafe-inline'/.test(value)) out.issues.push({ severity: 'high', message: "Uses 'unsafe-inline' — inline script/style execution is allowed." });
  if (/'unsafe-eval'/.test(value)) out.issues.push({ severity: 'high', message: "Uses 'unsafe-eval' — dynamic code evaluation is allowed." });
  if (values('script-src').includes('*') || values('default-src').includes('*')) out.issues.push({ severity: 'high', message: 'Wildcard * source allows any origin.' });
  if (!has('default-src') && !has('script-src')) out.issues.push({ severity: 'high', message: 'No default-src or script-src directive.' });
  if (!has('object-src')) out.issues.push({ severity: 'medium', message: "No object-src directive (set to 'none' to block plugins)." });
  if (!has('base-uri')) out.issues.push({ severity: 'low', message: 'No base-uri directive.' });
  if (!has('frame-ancestors')) out.issues.push({ severity: 'low', message: 'No frame-ancestors directive (X-Frame-Options may cover this).' });
  if (/http:\/\//.test(value)) out.issues.push({ severity: 'medium', message: 'Allows plaintext http:// sources.' });
  if (out.directives['report-only'] || out.reportOnly) out.issues.push({ severity: 'info', message: 'Report-only policy does not block violations.' });
  out.directives = out.directives;
  return out;
}

function analyzeCsp(headers) {
  const enforcing = headers['content-security-policy'] || '';
  const reportOnly = headers['content-security-policy-report-only'] || '';
  const main = parseCsp(typeof enforcing === 'string' ? enforcing : enforcing.join(', '));
  const ro = reportOnly ? parseCsp(typeof reportOnly === 'string' ? reportOnly : reportOnly.join(', ')) : null;
  const directives = Object.keys(main.directives);
  return {
    present: Boolean(enforcing),
    reportOnly: Boolean(reportOnly),
    policy: typeof enforcing === 'string' ? enforcing : (enforcing || []).join(', '),
    reportOnlyPolicy: typeof reportOnly === 'string' ? reportOnly : (reportOnly || []).join(', '),
    directives,
    directiveSources: main.directives,
    directiveCount: directives.length,
    issues: main.issues,
    grade: !enforcing ? 'F' : main.issues.some((i) => i.severity === 'high') ? 'C' : main.issues.some((i) => i.severity === 'medium') ? 'B' : 'A',
    reportOnlyAnalysis: ro ? { directives: Object.keys(ro.directives), issues: ro.issues } : null,
  };
}

function parseCookies(setCookies) {
  return (setCookies || []).map((raw) => {
    const parts = raw.split(';').map((p) => p.trim());
    const first = parts.shift() || '';
    const eq = first.indexOf('=');
    const cookie = {
      name: eq >= 0 ? first.slice(0, eq).trim() : first,
      valueLength: eq >= 0 ? first.length - eq - 1 : 0,
      secure: false, httpOnly: false, sameSite: null, maxAge: null, expires: null,
      domain: null, path: null, partitioned: false, prefix: null, raw: raw.length > 400 ? raw.slice(0, 400) + '…' : raw,
      issues: [],
    };
    for (const p of parts) {
      const [k, ...rest] = p.split('=');
      const key = k.trim().toLowerCase();
      const val = rest.join('=').trim();
      if (key === 'secure') cookie.secure = true;
      else if (key === 'httponly') cookie.httpOnly = true;
      else if (key === 'samesite') cookie.sameSite = val;
      else if (key === 'max-age') cookie.maxAge = val;
      else if (key === 'expires') cookie.expires = val;
      else if (key === 'domain') cookie.domain = val;
      else if (key === 'path') cookie.path = val;
      else if (key === 'partitioned') cookie.partitioned = true;
    }
    if (/^__Host-/i.test(cookie.name)) cookie.prefix = '__Host-';
    else if (/^__Secure-/i.test(cookie.name)) cookie.prefix = '__Secure-';
    if (!cookie.secure) cookie.issues.push('Missing Secure flag.');
    if (!cookie.httpOnly) cookie.issues.push('Missing HttpOnly flag (JavaScript can read it).');
    if (!cookie.sameSite) cookie.issues.push('Missing SameSite attribute.');
    if (cookie.sameSite && /^none$/i.test(cookie.sameSite) && !cookie.secure) cookie.issues.push('SameSite=None requires Secure.');
    if (cookie.prefix === '__Host-' && !cookie.secure) cookie.issues.push('__Host- prefix requires Secure.');
    return cookie;
  });
}

function parseRobots(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/);
  const groups = [];
  let current = null;
  let sitemaps = [];
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
    } else if ((field === 'allow' || field === 'disallow') && current) {
      current.rules.push({ type: field, path: value });
    } else if (field === 'crawl-delay' && current) {
      current.crawlDelay = value;
    } else if (field === 'sitemap') {
      sitemaps.push(value);
    }
  }
  const all = groups.flatMap((g) => g.rules.map((r) => Object.assign({ agents: g.agents }, r)));
  const disallowAll = groups.some((g) => g.agents.includes('*') && g.rules.some((r) => r.type === 'disallow' && r.path === '/'));
  const privatePaths = all.filter((r) => r.type === 'disallow' && r.path && /admin|login|private|account|cart|checkout|api|internal|backup|config|wp-admin|dashboard/i.test(r.path));
  const wildcards = all.filter((r) => /[*$]/.test(r.path));
  return {
    groups: groups.map((g) => ({ agents: g.agents, rules: g.rules.length, crawlDelay: g.crawlDelay || null })),
    rules: all.slice(0, 300),
    sitemaps,
    disallowAll,
    privatePaths: privatePaths.slice(0, 20),
    wildcardRules: wildcards.length,
    lineCount: lines.length,
    bytes: Buffer.byteLength(String(text || ''), 'utf8'),
    baseUrl,
  };
}

/** RFC 9309-style longest-match evaluation for one user agent. */
function robotsAllows(parsed, pathname, agent) {
  const groups = parsed.groups || [];
  const ua = String(agent || 'netforge').toLowerCase();
  let group = null;
  for (const g of groups) {
    if (g.agents.some((a) => a !== '*' && ua.includes(a))) group = group || g;
  }
  if (!group) group = groups.find((g) => g.agents.includes('*')) || null;
  if (!group) return { allowed: true, rule: null };
  const rules = (parsed.rules || []).filter((r) => (r.agents || []).includes(group.agents[0]) || group.agents.includes('*'));
  const use = rules.length ? rules : (parsed.rules || []).filter((r) => group.agents.some((a) => (r.agents || []).includes(a)));
  let best = null;
  for (const r of use) {
    if (!r.path) continue;
    const pattern = r.path.replace(/\*/g, '.*').replace(/\$$/, '$').replace(/\?/g, '\\?');
    let re;
    try { re = new RegExp('^' + pattern); } catch (_) { continue; }
    if (re.test(pathname)) {
      if (!best || r.path.length > best.path.length) best = r;
    }
  }
  if (!best) return { allowed: true, rule: null };
  return { allowed: best.type === 'allow', rule: best };
}

function parseSitemap(xml) {
  const urls = [];
  const urlRe = /<url>([\s\S]*?)<\/url>/gi;
  let m;
  while ((m = urlRe.exec(xml))) {
    const block = m[1];
    const loc = (block.match(/<loc>\s*([\s\S]*?)\s*<\/loc>/i) || [])[1];
    if (loc) urls.push({
      loc: decodeEntities(loc).trim(),
      lastmod: (block.match(/<lastmod>\s*([\s\S]*?)\s*<\/lastmod>/i) || [])[1] || null,
      changefreq: (block.match(/<changefreq>\s*([\s\S]*?)\s*<\/changefreq>/i) || [])[1] || null,
      priority: (block.match(/<priority>\s*([\s\S]*?)\s*<\/priority>/i) || [])[1] || null,
    });
  }
  const isIndex = /<sitemapindex\b/i.test(xml);
  const children = [];
  const smRe = /<sitemap>([\s\S]*?)<\/sitemap>/gi;
  while ((m = smRe.exec(xml))) {
    const loc = (m[1].match(/<loc>\s*([\s\S]*?)\s*<\/loc>/i) || [])[1];
    if (loc) children.push(decodeEntities(loc).trim());
  }
  return { isIndex, urls, children, count: isIndex ? children.length : urls.length };
}

function detectTech(headers, html, url) {
  const tech = [];
  const add = (name, category, evidence) => { if (!tech.some((t) => t.name === name)) tech.push({ name, category, evidence }); };
  const h = headers || {};
  const server = String(h.server || '');
  const powered = String(h['x-powered-by'] || '');
  const generator = (extractMeta(html).byKey.generator || '');
  if (/cloudflare/i.test(server) || h['cf-ray']) add('Cloudflare', 'CDN / edge', 'cf-ray header');
  if (h['x-vercel-id'] || /vercel/i.test(server)) add('Vercel', 'Hosting', 'x-vercel-id header');
  if (h['x-amz-cf-id'] || /cloudfront/i.test(h.via || '') || /cloudfront/i.test(h['x-cache'] || '')) add('Amazon CloudFront', 'CDN', 'x-amz-cf-id header');
  if (/nginx/i.test(server)) add('nginx', 'Web server', 'Server header');
  if (/apache/i.test(server)) add('Apache', 'Web server', 'Server header');
  if (/LiteSpeed/i.test(server)) add('LiteSpeed', 'Web server', 'Server header');
  if (/microsoft-iis/i.test(server)) add('IIS', 'Web server', 'Server header');
  if (/gunicorn|uvicorn|werkzeug/i.test(server)) add('Python WSGI server', 'App server', 'Server header');
  if (/express/i.test(powered)) add('Express', 'Framework', 'x-powered-by: Express');
  if (/php/i.test(powered)) add('PHP', 'Language runtime', 'x-powered-by header');
  if (/asp\.net/i.test(powered)) add('ASP.NET', 'Framework', 'x-powered-by header');
  if (h['x-drupal-cache'] || /Drupal/i.test(generator)) add('Drupal', 'CMS', 'generator/cache header');
  if (/WordPress/i.test(generator) || /wp-content|wp-includes/i.test(html)) add('WordPress', 'CMS', 'wp-content assets / generator meta');
  if (/Shopify/i.test(server) || /cdn\.shopify\.com/i.test(html)) add('Shopify', 'E-commerce', 'Shopify CDN assets');
  if (/next\.js|__NEXT_DATA__/i.test(html) || h['x-nextjs-cache']) add('Next.js', 'Framework', 'Next.js runtime markers');
  if (h['x-nuxt'] || /__NUXT__/.test(html)) add('Nuxt', 'Framework', 'Nuxt runtime markers');
  if (/react/i.test(html) && /data-reactroot|react-dom|__REACT/i.test(html)) add('React', 'JavaScript library', 'React runtime markers');
  if (/vue/i.test(html) && /data-v-|__VUE__|vue\.runtime/i.test(html)) add('Vue.js', 'JavaScript library', 'Vue markers');
  if (/jquery/i.test(html)) add('jQuery', 'JavaScript library', 'jquery script reference');
  if (/bootstrap/i.test(html)) add('Bootstrap', 'CSS framework', 'bootstrap stylesheet/class');
  if (/tailwind/i.test(html)) add('Tailwind CSS', 'CSS framework', 'tailwind markers');
  if (/google-analytics|googletagmanager/i.test(html)) add('Google Analytics', 'Analytics', 'tag snippet');
  if (/fonts\.googleapis\.com/i.test(html)) add('Google Fonts', 'Fonts', 'fonts.googleapis.com');
  if (/fonts\.gstatic\.com/i.test(html)) add('Google Fonts', 'Fonts', 'fonts.gstatic.com');
  if (/cdn\.jsdelivr\.net/i.test(html)) add('jsDelivr', 'CDN', 'jsDelivr asset');
  if (/cdnjs\.cloudflare\.com/i.test(html)) add('cdnjs', 'CDN', 'cdnjs asset');
  if (/unpkg\.com/i.test(html)) add('unpkg', 'CDN', 'unpkg asset');
  if (/sentry/i.test(html)) add('Sentry', 'Monitoring', 'Sentry SDK');
  if (/stripe\.com|js\.stripe/i.test(html)) add('Stripe', 'Payments', 'Stripe.js');
  if (/hreflang=/i.test(html)) add('hreflang', 'SEO', 'alternate hreflang links');
  if (/application\/ld\+json/i.test(html)) add('JSON-LD', 'Structured data', 'ld+json block');
  if (/amphtml/i.test(html)) add('AMP', 'Framework', 'amphtml link');
  if (h['alt-svc'] && /h3/i.test(String(h['alt-svc']))) add('HTTP/3 announced', 'Protocol', 'alt-svc h3');
  if (h['strict-transport-security']) add('HSTS', 'Security', 'Strict-Transport-Security header');
  return tech;
}

function imageDimensions(buf) {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return { format: 'PNG', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length > 10 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
      return { format: 'GIF', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (buf.length > 30 && buf[0] === 0x52 && buf[1] === 0x49 && buf[8] === 0x57 && buf[9] === 0x45) {
      return { format: 'WebP', width: buf.readUInt16LE(26) + 1, height: buf.readUInt16LE(28) + 1 };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { format: 'JPEG', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
      return { format: 'JPEG', width: null, height: null };
    }
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { format: 'WebP', width: null, height: null };
  } catch (_) {}
  return { format: null, width: null, height: null };
}

function summarizeCspForReport(csp) {
  return { present: csp.present, grade: csp.grade, directiveCount: csp.directiveCount, issues: csp.issues };
}

module.exports = {
  decodeEntities, stripTags, attrs, allTags, extractMeta, extractTitle, extractLinks,
  extractResources, analyzeHtml, validateHtml, parseCsp, analyzeCsp, parseCookies,
  parseRobots, robotsAllows, parseSitemap, detectTech, imageDimensions, summarizeCspForReport,
};
