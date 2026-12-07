'use strict';

/* NETFORGE — bot and automation signals.
   There is no reliable way to prove from HTTP alone that a request came from a
   script, and a single odd header is never enough to act on. This module only
   collects weighted signals; lib/risk.js decides what (if anything) happens,
   and a normal browser visitor scores 0-15.

   What can be observed server-side:
     · the user agent (headless markers, automation frameworks, HTTP libraries,
       known search-engine crawlers and scrapers);
     · header consistency (a real browser on HTTPS sends Accept-Language,
       Accept and, for Chromium, Sec-CH-UA / Sec-Fetch-*).

   What cannot be observed: browser extensions, `navigator.webdriver` (only the
   page can read it), or a headless browser that copies every header of a real
   Chrome. That limitation is intentional and documented in docs/SECURITY.md. */

const AUTOMATION = /(headlesschrome|phantomjs|slimerjs|htmlunit|selenium|webdriver|puppeteer|playwright|nightmare|casperjs|zombie\.js|electron\/)/i;
const LIBRARY = /(curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|java\/|okhttp|axios\/|node-fetch|undici|postmanruntime|insomnia|libwww-perl|ruby|php\/|httpclient|scrapy|mechanize|httpie)/i;
const CRAWLER = /(googlebot|bingbot|yandex(bot)?|duckduckbot|baiduspider|slurp|facebookexternalhit|twitterbot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|gptbot|claudebot|ccbot|bytespider|seznam|sogou|exabot|ia_archiver)/i;
const BROWSER = /(mozilla\/5\.0|applewebkit|gecko\/|trident\/|edg\/|opr\/)/i;

function analyze(req) {
  const h = (req && req.headers) || {};
  const ua = String(h['user-agent'] || '').trim().slice(0, 400);
  const signals = [];
  const seen = new Set();

  function add(id, weight) {
    if (seen.has(id)) return;
    seen.add(id);
    signals.push({ id, weight });
  }

  let client = 'browser';
  if (!ua) {
    add('missing-user-agent', 40);
    client = 'empty';
  } else if (AUTOMATION.test(ua)) {
    add('automation-framework', 55);
    client = 'automation';
  } else if (LIBRARY.test(ua)) {
    add('http-library', 30);
    client = 'library';
  } else if (CRAWLER.test(ua)) {
    add('known-crawler', 20);
    client = 'crawler';
  } else if (!BROWSER.test(ua)) {
    add('unknown-user-agent', 15);
    client = 'library';
  }

  const accept = String(h['accept'] || '');
  const lang = String(h['accept-language'] || '');
  const chUa = String(h['sec-ch-ua'] || '');
  const fetchSite = String(h['sec-fetch-site'] || '');

  // These are always present on a real browser's same-origin HTTPS request.
  if (client !== 'crawler' && client !== 'empty' && !lang) add('missing-accept-language', 10);
  if (client === 'browser' && !accept) add('missing-accept', 10);
  if (client === 'browser' && !fetchSite) add('missing-fetch-metadata', 5);
  if (client === 'browser' && /chrome\/|edg\/|opr\//i.test(ua) && !chUa) add('chrome-without-client-hints', 15);
  if (client === 'browser' && ua.length < 25) add('short-user-agent', 15);

  // A browser form submission from another site has an Origin; a script does not
  // have to send one, so this is only a weak signal.
  const origin = String(h.origin || '');
  if (!origin && !h.referer && client === 'browser') add('missing-provenance', 5);

  const score = Math.min(100, signals.reduce((sum, signal) => sum + signal.weight, 0));
  return {
    client,
    score,
    signals,
    ids: signals.map((signal) => signal.id),
    automation: (client === 'automation' || client === 'library' || client === 'empty') && score >= 40,
    crawler: client === 'crawler',
    suspicious: score >= 40,
  };
}

module.exports = { analyze };
