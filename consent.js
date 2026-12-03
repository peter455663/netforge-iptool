'use strict';

/* NETFORGE — cookie notice and consent-based visit counting.
   The banner appears once. Nothing is sent to the server before "Accept"; after
   a choice the answer is remembered for a year in a first-party cookie. The
   measurement is anonymous (see api/analytics.js). */

(function () {
  if (typeof window === 'undefined') return;

  const COOKIE = 'nf_consent';
  const YEAR = 31536000;

  const COPY = {
    hu: {
      title: 'Sütik és mérés',
      text: 'Csak a beleegyezéseddel mérünk forgalmat: névtelen látogatószámot, a megnyitott oldalt, az eszközt és az országot. Nem tárolunk IP-címet, hirdetési azonosítót vagy követő sütit. Ha elutasítod, semmit nem rögzítünk.',
      accept: 'Elfogadom',
      decline: 'Elutasítom',
      privacy: 'Adatvédelem',
    },
    en: {
      title: 'Cookies and measurement',
      text: 'With your consent we count visits: an anonymous visitor number, the page opened, the device type and the country. We never store your IP address, advertising ids or tracking cookies. If you decline, nothing is recorded.',
      accept: 'Accept',
      decline: 'Decline',
      privacy: 'Privacy',
    },
  };

  function lang() {
    const value = typeof window.nfLang === 'function' ? window.nfLang() : '';
    return value === 'hu' ? 'hu' : 'en';
  }

  function readCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function writeCookie(name, value, maxAge) {
    document.cookie = name + '=' + encodeURIComponent(value) + '; Path=/; Max-Age=' + maxAge + '; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '');
  }

  let lastPath = '';
  let timer = null;

  function send(path) {
    if (readCookie(COOKIE) !== 'granted') return;
    if (!path || path === lastPath) return;
    lastPath = path;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fetch('/api/analytics', {
          method: 'POST',
          credentials: 'same-origin',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: 'page_view', path }),
        }).catch(() => {});
      } catch (_) { /* measurement must never break the page */ }
    }, 400);
  }

  function currentPath() {
    const hash = (location.hash || '').replace('#', '');
    if (!hash || hash === 'home') return '/';
    if (hash.indexOf('post/') === 0) return '/#post/…';
    return '/#' + hash.split('?')[0];
  }

  function remove() {
    const banner = document.getElementById('nf-consent');
    if (banner) banner.remove();
  }

  function show() {
    const copy = COPY[lang()];
    const banner = document.createElement('div');
    banner.id = 'nf-consent';
    banner.className = 'consent-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-live', 'polite');
    banner.innerHTML = `
      <div class="consent-body">
        <strong>${copy.title}</strong>
        <p>${copy.text} <a href="#privacy">${copy.privacy}</a></p>
      </div>
      <div class="consent-actions">
        <button type="button" class="btn" data-consent="denied">${copy.decline}</button>
        <button type="button" class="btn btn-primary" data-consent="granted">${copy.accept}</button>
      </div>`;
    document.body.appendChild(banner);

    banner.querySelectorAll('[data-consent]').forEach((button) => {
      button.addEventListener('click', () => {
        writeCookie(COOKIE, button.dataset.consent, YEAR);
        remove();
        if (button.dataset.consent === 'granted') send(currentPath());
      });
    });
  }

  const choice = readCookie(COOKIE);
  if (!choice) show();
  else if (choice === 'granted') send(currentPath());

  window.addEventListener('hashchange', () => {
    if (readCookie(COOKIE) === 'granted') send(currentPath());
  });
})();
