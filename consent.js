'use strict';

/* NETFORGE — cookie notice and consent-based visit counting.
   The notice blocks the page: nothing can be clicked, scrolled or focused until
   the visitor accepts or declines. The answer is remembered for a year in a
   first-party cookie, and nothing is sent to the server before "Accept"; the
   measurement itself is anonymous (see lib/analytics-api.js). */

(function () {
  if (typeof window === 'undefined') return;

  const COOKIE = 'nf_consent';
  const YEAR = 31536000;
  const LOCK_CLASS = 'nf-consent-locked';

  const COPY = {
    hu: {
      title: 'Sütik és mérés',
      text: 'Csak a beleegyezéseddel mérünk forgalmat: névtelen látogatószámot, a megnyitott oldalt, az eszközt és az országot. Nem tárolunk IP-címet, hirdetési azonosítót vagy követő sütit. Ha elutasítod, semmit nem rögzítünk.',
      hint: 'Az oldal használatához válassz: elfogadás vagy elutasítás. A döntést egy évig megjegyezzük.',
      accept: 'Elfogadom',
      decline: 'Elutasítom',
      privacy: 'Adatvédelem',
    },
    en: {
      title: 'Cookies and measurement',
      text: 'With your consent we count visits: an anonymous visitor number, the page opened, the device type and the country. We never store your IP address, advertising ids or tracking cookies. If you decline, nothing is recorded.',
      hint: 'Choose to continue: accept or decline. The answer is remembered for a year.',
      accept: 'Accept',
      decline: 'Decline',
      privacy: 'Privacy',
    },
  };

  function lang() {
    const value = typeof window.nfLang === 'function' ? window.nfLang() : '';
    return value === 'hu' ? 'hu' : 'en';
  }

  function copyFor(language) {
    return COPY[language === 'hu' ? 'hu' : 'en'];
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

  /* While the notice is open the page behind it must not scroll or move. */
  const SCROLL_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];

  function blockKeys(event) {
    if (SCROLL_KEYS.indexOf(event.key) !== -1) {
      event.preventDefault();
      return;
    }
    if ((event.key === ' ' || event.key === 'Spacebar') && !(event.target && event.target.tagName === 'BUTTON')) {
      event.preventDefault();
    }
  }

  function lock() {
    document.documentElement.classList.add(LOCK_CLASS);
    document.addEventListener('keydown', blockKeys, true);
  }

  function unlock() {
    document.documentElement.classList.remove(LOCK_CLASS);
    document.removeEventListener('keydown', blockKeys, true);
  }

  function remove() {
    const gate = document.getElementById('nf-consent-gate');
    if (gate) gate.remove();
    unlock();
  }

  function choose(value) {
    writeCookie(COOKIE, value, YEAR);
    remove();
    if (value === 'granted') send(currentPath());
  }

  function bodyHtml(language) {
    const copy = copyFor(language || lang());
    return `
      <div class="consent-banner" role="dialog" aria-modal="true" aria-labelledby="nf-consent-title">
        <div class="consent-body">
          <strong id="nf-consent-title">${copy.title}</strong>
          <p>${copy.text} <a href="#privacy" data-consent-link="1">${copy.privacy}</a></p>
          <p class="consent-hint">${copy.hint}</p>
        </div>
        <div class="consent-actions">
          <button type="button" class="btn" data-consent="denied">${copy.decline}</button>
          <button type="button" class="btn btn-primary" data-consent="granted">${copy.accept}</button>
        </div>
      </div>`;
  }

  function wire(gate, focusPrimary) {
    gate.querySelectorAll('[data-consent]').forEach((button) => {
      button.addEventListener('click', () => choose(button.dataset.consent));
    });
    const link = gate.querySelector('[data-consent-link]');
    if (link) link.addEventListener('click', (event) => event.preventDefault());
    if (focusPrimary) {
      const primary = gate.querySelector('[data-consent="granted"]');
      if (primary) primary.focus({ preventScroll: true });
    }
  }

  /* The language switch rewrites the page text; the gate follows it. */
  function rerender(language) {
    const gate = document.getElementById('nf-consent-gate');
    const next = copyFor(language || lang()) === COPY.hu ? 'hu' : 'en';
    if (!gate || gate.dataset.lang === next) return;
    gate.dataset.lang = next;
    gate.innerHTML = bodyHtml(next);
    wire(gate, false);
  }

  function show() {
    const gate = document.createElement('div');
    gate.id = 'nf-consent-gate';
    gate.className = 'consent-gate';
    gate.dataset.lang = lang();
    gate.innerHTML = bodyHtml();
    document.body.appendChild(gate);
    lock();
    wire(gate, true);
  }

  document.addEventListener('change', (event) => {
    if (!event.target || event.target.id !== 'language-select') return;
    const picked = event.target.value;
    // The site's own translator runs after this handler; re-render last so its
    // dictionary never touches the gate's text.
    setTimeout(() => rerender(picked), 0);
  }, true);

  const choice = readCookie(COOKIE);
  if (!choice) show();
  else if (choice === 'granted') send(currentPath());

  window.addEventListener('hashchange', () => {
    if (readCookie(COOKIE) === 'granted') send(currentPath());
  });
})();
