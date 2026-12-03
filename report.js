'use strict';

/* NETFORGE — public bug / idea report page. Hungarian and English.
   The form posts to /api/reports; the administrator reads it in /admin. */

(function () {
  if (typeof window === 'undefined') return;

  const MAX_IMAGE = 2500000;

  const COPY = {
    hu: {
      title: 'Hiba bejelentése vagy ötlet',
      lead: 'Találtál egy hibát, egy eszköz nem működik, egy poszt szabályt sért, vagy van egy ötleted? Írd le itt, az adminisztrátor minden jelentést elolvas. Egy képernyőkép sokat segít.',
      type: 'Típus',
      typeBug: 'Hiba — valami nem működik',
      typeIdea: 'Ötlet — új funkció vagy fejlesztés',
      typeAbuse: 'Visszaélés — szabályt sértő poszt vagy komment',
      typeOther: 'Egyéb',
      details: 'Mi történt?',
      detailsPlaceholder: 'Mit vártál, és mi történt helyette? Melyik eszközön vagy oldalon?',
      contact: 'Kapcsolat (nem kötelező)',
      contactPlaceholder: 'email vagy @felhasználónév',
      image: 'Képernyőkép (nem kötelező, max. 2,5 MB)',
      page: 'Oldal vagy eszköz (nem kötelező)',
      pagePlaceholder: '#dns-lookup vagy az oldal neve',
      send: 'Jelentés elküldése',
      sending: 'Küldés…',
      back: '← Vissza a közösséghez',
      cancel: 'Mégse',
      note: 'A jelentést csak az adminisztrátor látja. Soha ne írj bele jelszót, API-kulcsot vagy más titkot.',
      thanks: 'Köszönjük!',
      thanksText: 'A jelentés megérkezett, az adminisztrátor átnézi.',
      thanksImageFailed: 'A jelentés megérkezett, de a képernyőképet nem sikerült eltárolni.',
      errDetails: 'Írd le a problémát legalább néhány szóval.',
      errImageType: 'Csak PNG, JPEG, WebP vagy GIF kép csatolható.',
      errImageSize: 'A kép legfeljebb 2,5 MB lehet.',
      errImageRead: 'A képet nem sikerült beolvasni.',
      errContact: 'A kapcsolat email-cím vagy @felhasználónév legyen.',
      sent: 'Jelentés elküldve.',
      rule: 'A jelszó soha nem kerül a jelentésbe.',
    },
    en: {
      title: 'Report a bug or share an idea',
      lead: 'Found a bug, a tool that does not work, a post that breaks the rules, or have an idea? Write it here and the administrator will read every report. A screenshot helps a lot.',
      type: 'Type',
      typeBug: 'Bug — something is broken',
      typeIdea: 'Idea — a feature or improvement',
      typeAbuse: 'Abuse — a post or comment that breaks the rules',
      typeOther: 'Other',
      details: 'What happened?',
      detailsPlaceholder: 'What did you expect, and what happened instead? Which tool or page?',
      contact: 'Contact (optional)',
      contactPlaceholder: 'email or @handle',
      image: 'Screenshot (optional, up to 2.5 MB)',
      page: 'Page or tool (optional)',
      pagePlaceholder: '#dns-lookup or the page name',
      send: 'Send report',
      sending: 'Sending…',
      back: '← Back to the community',
      cancel: 'Cancel',
      note: 'Only the administrator can read this report. Never include passwords, API keys or other secrets.',
      thanks: 'Thank you!',
      thanksText: 'The report was received and the administrator will review it.',
      thanksImageFailed: 'The report was received, but the screenshot could not be stored.',
      errDetails: 'Please describe the problem in a few words.',
      errImageType: 'Only PNG, JPEG, WebP or GIF images can be attached.',
      errImageSize: 'The image must be 2.5 MB or smaller.',
      errImageRead: 'The image could not be read.',
      errContact: 'The contact must be an email address or an @handle.',
      sent: 'Report sent.',
      rule: 'A password never belongs in a report.',
    },
  };

  function lang() {
    try {
      return localStorage.getItem('nf-language') === 'hu' ? 'hu' : 'en';
    } catch (_) {
      return 'hu';
    }
  }

  const L = COPY[lang()];
  const root = document.getElementById('report-root');
  document.documentElement.lang = lang();
  document.title = 'NETFORGE — ' + L.title;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function toast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function lastPage() {
    try {
      const stored = sessionStorage.getItem('nf_last_page');
      if (stored && stored !== '#report') return stored;
    } catch (_) { /* ignore */ }
    const hash = (location.hash || '').replace('#', '');
    if (hash && hash !== 'report') return '#' + hash;
    try {
      const referrer = new URL(document.referrer);
      if (referrer.origin === location.origin) return '/' + (referrer.hash || '');
    } catch (_) { /* ignore */ }
    return '';
  }

  if (root) {
    root.innerHTML = `
      <h1>${esc(L.title)}</h1>
      <p class="lead">${esc(L.lead)}</p>
      <div class="report-card">
        <form class="report-form" id="report-form" novalidate>
          <div>
            <div class="report-types" role="radiogroup" aria-label="${esc(L.type)}">
              <label class="checked"><input type="radio" name="kind" value="bug" checked /> ${esc(L.typeBug)}</label>
              <label><input type="radio" name="kind" value="idea" /> ${esc(L.typeIdea)}</label>
              <label><input type="radio" name="kind" value="abuse" /> ${esc(L.typeAbuse)}</label>
              <label><input type="radio" name="kind" value="other" /> ${esc(L.typeOther)}</label>
            </div>
          </div>
          <label>${esc(L.details)}
            <textarea name="details" required minlength="6" maxlength="2000" rows="6" placeholder="${esc(L.detailsPlaceholder)}"></textarea>
          </label>
          <div class="report-row">
            <label>${esc(L.contact)}
              <input name="contact" maxlength="120" placeholder="${esc(L.contactPlaceholder)}" autocomplete="email" />
            </label>
            <label>${esc(L.image)}
              <input name="image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
            </label>
          </div>
          <label>${esc(L.page)}
            <input name="page" maxlength="200" value="${esc(lastPage())}" placeholder="${esc(L.pagePlaceholder)}" />
          </label>
          <div class="report-actions">
            <button class="btn btn-primary" type="submit">${esc(L.send)}</button>
            <a class="btn" href="/#hub">${esc(L.cancel)}</a>
            <span class="msg" id="report-msg"></span>
          </div>
        </form>
        <p class="report-note">${esc(L.note)}</p>
      </div>
      <div class="report-foot">NETFORGE · <a href="/#privacy">${lang() === 'hu' ? 'Adatvédelem' : 'Privacy'}</a></div>`;

    const form = document.getElementById('report-form');
    form.querySelectorAll('input[name="kind"]').forEach((input) => {
      input.addEventListener('change', () => {
        form.querySelectorAll('.report-types label').forEach((label) => {
          label.classList.toggle('checked', Boolean(label.querySelector('input:checked')));
        });
      });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const msg = document.getElementById('report-msg');
      const button = form.querySelector('button[type="submit"]');
      const payload = {
        kind: (form.querySelector('input[name="kind"]:checked') || {}).value || 'bug',
        details: form.details.value.trim(),
        contact: form.contact.value.trim(),
        page: form.page.value.trim(),
      };
      msg.className = 'msg';
      if (payload.details.length < 6) {
        msg.className = 'msg err';
        msg.textContent = L.errDetails;
        return;
      }
      if (payload.contact && !/^[^@\s]{1,64}@[^@\s]{1,120}\.[A-Za-z]{2,}$/.test(payload.contact) && !/^[@+][A-Za-z0-9_.@+-]{2,60}$/.test(payload.contact)) {
        msg.className = 'msg err';
        msg.textContent = L.errContact;
        return;
      }
      const file = form.image.files && form.image.files[0];
      if (file) {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
          msg.className = 'msg err';
          msg.textContent = L.errImageType;
          return;
        }
        if (file.size > MAX_IMAGE) {
          msg.className = 'msg err';
          msg.textContent = L.errImageSize;
          return;
        }
        try {
          payload.image = { name: file.name, data: await readBase64(file) };
        } catch (_) {
          msg.className = 'msg err';
          msg.textContent = L.errImageRead;
          return;
        }
      }

      button.disabled = true;
      msg.textContent = L.sending;
      try {
        const response = await fetch('/api/reports', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const text = await response.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (_) { data = {}; }
        if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
        document.querySelector('.report-card').innerHTML = `
          <div class="report-thanks">
            <strong>${esc(L.thanks)}</strong>
            <p>${esc(data.imageSaved === false && payload.image ? L.thanksImageFailed : L.thanksText)}</p>
            <p><a class="btn" href="/#hub">${esc(L.back)}</a></p>
          </div>`;
        toast(L.sent);
      } catch (error) {
        button.disabled = false;
        msg.className = 'msg err';
        msg.textContent = error.message;
      }
    });
  }
})();
