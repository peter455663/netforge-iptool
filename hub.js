'use strict';

/* NETFORGE COMMUNITY — Reddit-style feed frontend.
   One feed of posts: title, text, optional image and optional https link.
   No accounts, no admin panel, no extension runner. */
(function () {
  if (typeof window === 'undefined') return;
  window.NF = window.NF || {};
  const NF = window.NF;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const api = (path, opts) => fetch(path, opts).then(async (r) => {
    const t = await r.text();
    let j;
    try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { ok: false, error: t || 'Network error' }; }
    if (!r.ok) {
      if (r.status === 403 && j && j.restricted) showRestricted();
      throw Object.assign(new Error(j.error || r.statusText), { status: r.status, body: j });
    }
    return j;
  });

  const MAX_IMAGE = 2500000;
  const state = { page: 1, sort: 'newest', q: '', loading: false };

  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove('show'), 3200);
  }

  /* The community section is closed to VPN, proxy and Tor traffic. The page is
     the same server-rendered notice the API returns, shown full screen here. */
  function showRestricted() {
    if (document.getElementById('nf-community-gate')) return;
    if (!document.getElementById('nf-community-gate-style')) {
      const style = document.createElement('style');
      style.id = 'nf-community-gate-style';
      style.textContent = [
        '#nf-community-gate{position:fixed;inset:0;z-index:9000;background:#fff;color:#111;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px 20px;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
        '#nf-community-gate .code{font-size:64px;line-height:1;font-weight:700;letter-spacing:-.03em;color:#111}',
        '#nf-community-gate h2{margin:20px 0 0;font-size:20px;font-weight:600;letter-spacing:-.01em;color:#111}',
        '#nf-community-gate p{margin:14px 0 0;max-width:32em;font-size:15px;color:#555}',
        '#nf-community-gate .brand{margin-top:36px;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.18em;text-transform:uppercase;color:#777}',
        '#nf-community-gate a{margin-top:26px;font-size:13px;color:#666}',
        '@media (max-width:420px){#nf-community-gate .code{font-size:52px}#nf-community-gate h2{font-size:18px}#nf-community-gate p{font-size:14px}}',
      ].join('');
      document.head.appendChild(style);
    }
    const gate = document.createElement('div');
    gate.id = 'nf-community-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-label', 'Access restricted');
    gate.innerHTML = `
      <div class="code">403</div>
      <h2>Access Restricted</h2>
      <p>"Sorry, this page ain't available for VPN and Tor traffic."</p>
      <div class="brand">NETFORGE COMMUNITY SECURITY</div>
      <a href="/">← NETFORGE tools</a>`;
    document.body.appendChild(gate);
    gate.querySelector('a').addEventListener('click', () => { gate.remove(); });
  }

  function timeAgo(iso) {
    const then = new Date(iso || Date.now()).getTime();
    if (!Number.isFinite(then)) return '';
    const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
    if (secs < 60) return 'just now';
    const mins = Math.round(secs / 60);
    if (mins < 60) return mins + 'm ago';
    const hours = Math.round(mins / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.round(hours / 24);
    if (days < 30) return days + 'd ago';
    return new Date(then).toLocaleDateString();
  }

  function hostOf(link) {
    try { return new URL(link).hostname.replace(/^www\./, ''); } catch (_) { return 'link'; }
  }

  /* ------------------------------------------------------------ shell */

  function shell() {
    return `
      <section class="hub">
        <div class="hub-hero">
          <h1>Community</h1>
          <p class="muted">Share what you built, ask a question, drop a screenshot. No account needed: pick a nickname, then post, vote and comment.</p>
        </div>
        <div class="post-bar">
          <button class="btn btn-primary" id="post-new">+ New post</button>
          <input class="post-search" id="post-q" type="search" placeholder="Search posts…" autocomplete="off" />
          <select id="post-sort">
            <option value="newest">Newest</option>
            <option value="top">Top voted</option>
            <option value="discussed">Most discussed</option>
          </select>
        </div>
        <div id="post-composer"></div>
        <div id="post-feed" class="post-feed"></div>
        <div id="post-pager" class="hub-pager"></div>
      </section>`;
  }

  function composerHtml() {
    return `
      <form class="post-form composer" id="post-form">
        <div class="composer-row">
          <label>Nickname<input name="nickname" required minlength="2" maxlength="40" placeholder="e.g. peter_dev" /></label>
          <label>Link (https, optional)<input name="link" type="url" placeholder="https://github.com/you/project" /></label>
        </div>
        <label>Title<input name="title" required minlength="3" maxlength="120" placeholder="I made a new tool — check it out" /></label>
        <label>Text<textarea name="body" required minlength="2" maxlength="10000" rows="4" placeholder="What is it, what does it do, where is the code?"></textarea></label>
        <label>Image (optional, up to 2.5 MB)<input name="image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" /></label>
        <div class="composer-actions">
          <button class="btn btn-primary" type="submit">Post</button>
          <button class="btn" type="button" id="post-cancel">Cancel</button>
          <span class="muted" id="post-status"></span>
        </div>
      </form>`;
  }

  function cardHtml(p) {
    return `
      <article class="post${p.featured ? ' post-featured' : ''}" data-slug="${esc(p.slug)}">
        <div class="post-vote">
          <button class="vote-btn" data-vote="${esc(p.slug)}" title="Upvote">▲<span>${Number(p.upvotes) || 0}</span></button>
        </div>
        <div class="post-main">
          ${p.featured ? '<div class="post-badge">★ Pinned</div>' : ''}
          <a class="post-title" href="#post/${esc(p.slug)}">${esc(p.title)}</a>
          <div class="post-meta">by ${esc(p.author)} · ${esc(timeAgo(p.createdAt))}</div>
          ${p.excerpt ? `<p class="post-excerpt">${esc(p.excerpt)}</p>` : ''}
          ${p.image ? `<a class="post-image" href="#post/${esc(p.slug)}"><img src="${esc(p.image)}" alt="" loading="lazy" /></a>` : ''}
          ${p.link ? `<a class="post-link" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(p.link))} ↗</a>` : ''}
          <div class="post-foot"><a href="#post/${esc(p.slug)}">💬 ${Number(p.comments) || 0} comments</a></div>
        </div>
      </article>`;
  }

  async function loadFeed() {
    const feed = $('post-feed');
    if (!feed) return;
    feed.innerHTML = '<div class="muted">Loading…</div>';
    state.loading = true;
    try {
      const params = new URLSearchParams();
      params.set('page', state.page);
      params.set('sort', state.sort);
      if (state.q) params.set('q', state.q);
      const j = await api('/api/hub?' + params.toString());
      const posts = j.posts || [];
      feed.innerHTML = posts.length
        ? posts.map(cardHtml).join('')
        : '<div class="post-empty">No posts yet. Be the first to share something.</div>';
      const pager = $('post-pager');
      if (pager) {
        const total = j.total || posts.length;
        const pages = Math.max(1, Math.ceil(total / (j.limit || 15)));
        pager.innerHTML = pages > 1
          ? `<button ${state.page <= 1 ? 'disabled' : ''} data-dir="-1">Prev</button><span>Page ${state.page} / ${pages}</span><button ${state.page >= pages ? 'disabled' : ''} data-dir="1">Next</button>`
          : '';
      }
    } catch (e) {
      if (e.status === 403 && e.body && e.body.restricted) {
        feed.innerHTML = '';
      } else {
        feed.innerHTML = '<div class="muted">Could not load the feed: ' + esc(e.message) + '</div>';
      }
    } finally {
      state.loading = false;
    }
  }

  function bindShell() {
    const q = $('post-q');
    if (q) q.addEventListener('input', () => {
      state.q = q.value.trim();
      state.page = 1;
      clearTimeout(q._t);
      q._t = setTimeout(loadFeed, 300);
    });
    const sort = $('post-sort');
    if (sort) sort.addEventListener('change', () => { state.sort = sort.value; state.page = 1; loadFeed(); });
    const newBtn = $('post-new');
    if (newBtn) newBtn.addEventListener('click', openComposer);
    const pager = $('post-pager');
    if (pager) pager.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dir]');
      if (!b) return;
      state.page = Math.max(1, state.page + Number(b.dataset.dir));
      loadFeed();
    });
    const feed = $('post-feed');
    if (feed) {
      feed.addEventListener('click', async (e) => {
        const voteBtn = e.target.closest('[data-vote]');
        if (voteBtn) {
          e.preventDefault();
          e.stopPropagation();
          const slug = voteBtn.dataset.vote;
          try {
            const r = await api('/api/hub', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'vote', slug }),
            });
            const n = voteBtn.querySelector('span');
            if (n) n.textContent = r.upvotes;
            toast(r.alreadyVoted ? 'You already voted on this post.' : 'Voted.');
          } catch (err) { toast(err.message); }
          return;
        }
        if (e.target.closest('a')) return;
        const card = e.target.closest('.post');
        if (card) window.location.hash = '#post/' + card.dataset.slug;
      });
    }
  }

  /* --------------------------------------------------------- composer */

  function openComposer() {
    const host = $('post-composer');
    if (!host) return;
    if (host.innerHTML.trim()) { host.innerHTML = ''; return; }
    host.innerHTML = composerHtml();
    const form = $('post-form');
    $('post-cancel').onclick = () => { host.innerHTML = ''; };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = $('post-status');
      const payload = {
        action: 'post',
        nickname: form.nickname.value.trim(),
        title: form.title.value.trim(),
        body: form.body.value.trim(),
        link: form.link.value.trim(),
      };
      const file = form.image.files && form.image.files[0];
      if (file) {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
          status.textContent = 'Only PNG, JPEG, WebP or GIF images can be attached.';
          return;
        }
        if (file.size > MAX_IMAGE) {
          status.textContent = 'The image must be 2.5 MB or smaller.';
          return;
        }
        try {
          payload.image = { name: file.name, data: await readBase64(file) };
        } catch (_) {
          status.textContent = 'The image could not be read.';
          return;
        }
      }
      status.textContent = 'Posting…';
      try {
        const r = await api('/api/hub', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        host.innerHTML = '';
        state.page = 1;
        loadFeed();
        toast(r.message || 'Posted.');
      } catch (err) {
        status.textContent = err.message;
      }
    });
  }

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------ detail */

  async function openPost(slug) {
    const app = $('app');
    if (!app) return;
    app.innerHTML = '<div class="muted">Loading post…</div>';
    try {
      const j = await api('/api/hub?action=post&slug=' + encodeURIComponent(slug));
      const p = j.post;
      const comments = j.comments || [];
      app.innerHTML = `
        <section class="hub post-page">
          <a class="btn" href="#hub">← Back to the feed</a>
          <article class="post-full${p.featured ? ' post-featured-full' : ''}">
            ${p.featured ? '<div class="post-badge">★ Pinned</div>' : ''}
            <h1>${esc(p.title)}</h1>
            <div class="post-meta">by ${esc(p.author)} · ${esc(timeAgo(p.createdAt))}</div>
            ${p.body ? `<div class="post-body">${esc(p.body)}</div>` : ''}
            ${p.image ? `<img class="post-full-image" src="${esc(p.image)}" alt="" />` : ''}
            ${p.link ? `<p><a class="post-link" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">${esc(p.link)} ↗</a></p>` : ''}
            <div class="post-actions">
              <button class="btn" id="post-vote">▲ Upvote (${Number(p.upvotes) || 0})</button>
            </div>
          </article>
          <section class="post-comments">
            <h3>${comments.length} comment${comments.length === 1 ? '' : 's'}</h3>
            <div id="comment-list">
              ${comments.length
                ? comments.map((c) => `
                  <div class="post-comment">
                    <b>${esc(c.nickname)}</b> <span class="muted">${esc(timeAgo(c.createdAt))}</span>
                    <p>${esc(c.body)}</p>
                  </div>`).join('')
                : '<p class="muted">No comments yet.</p>'}
            </div>
            <form id="comment-form" class="post-form">
              <label>Nickname<input name="nickname" required minlength="2" maxlength="40" /></label>
              <label>Comment<textarea name="body" required minlength="2" maxlength="2000" rows="3"></textarea></label>
              <div class="composer-actions">
                <button class="btn btn-primary" type="submit">Post comment</button>
                <span class="muted" id="comment-status"></span>
              </div>
            </form>
          </section>
        </section>`;

      $('post-vote').onclick = async () => {
        try {
          const r = await api('/api/hub', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'vote', slug: p.slug }),
          });
          $('post-vote').textContent = '▲ Upvote (' + r.upvotes + ')';
          toast(r.alreadyVoted ? 'You already voted on this post.' : 'Voted.');
        } catch (err) { toast(err.message); }
      };

      const form = $('comment-form');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const status = $('comment-status');
        status.textContent = 'Posting…';
        try {
          const r = await api('/api/hub', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'comment',
              slug: p.slug,
              nickname: form.nickname.value.trim(),
              body: form.body.value.trim(),
            }),
          });
          openPost(p.slug);
          if (r.pendingReview) toast('Comment sent for review.');
        } catch (err) {
          status.textContent = err.message;
        }
      });
    } catch (e) {
      app.innerHTML = '<div class="muted">Could not load the post: ' + esc(e.message) + '</div>';
    }
  }

  /* ------------------------------------------------------------ routing */

  function renderHub() {
    const app = $('app');
    if (!app) return;
    app.innerHTML = shell();
    bindShell();
    loadFeed();
  }

  NF.pages = NF.pages || {};
  NF.pages.hub = renderHub;

  function route() {
    const hash = (window.location.hash || '').replace('#', '');
    if (hash === 'hub') renderHub();
    else if (hash.startsWith('post/')) openPost(decodeURIComponent(hash.slice(5)));
  }

  window.addEventListener('hashchange', route);
  if (/^#(hub$|post\/)/.test(window.location.hash || '')) setTimeout(route, 0);
})();
