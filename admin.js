'use strict';

/* NETFORGE admin console. Vanilla JS, no dependencies. */
(function () {
  const style = document.createElement('style');
  style.textContent = `
    .nf-auth{min-height:100vh;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);background:#070b09;position:relative;overflow:hidden}
    .nf-auth::before{content:'';position:absolute;inset:-30%;background:radial-gradient(620px 620px at 18% 22%,rgba(111,207,151,.16),transparent 62%),radial-gradient(520px 520px at 82% 78%,rgba(84,142,255,.10),transparent 65%),radial-gradient(420px 420px at 70% 12%,rgba(111,207,151,.07),transparent 70%);pointer-events:none}
    .nf-auth::after{content:'';position:absolute;inset:0;background-image:linear-gradient(rgba(111,207,151,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(111,207,151,.045) 1px,transparent 1px);background-size:46px 46px;mask-image:radial-gradient(circle at 50% 45%,#000 0%,transparent 78%);-webkit-mask-image:radial-gradient(circle at 50% 45%,#000 0%,transparent 78%);pointer-events:none}
    .nf-auth-brand{position:relative;z-index:1;padding:56px clamp(28px,5vw,76px);display:flex;flex-direction:column;justify-content:center;gap:24px;border-right:1px solid rgba(111,207,151,.10)}
    .nf-brandline{display:flex;align-items:center;gap:12px}
    .nf-brandline .nf-logo{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;font:700 16px Manrope,sans-serif;letter-spacing:-.5px;color:#08120c;background:linear-gradient(145deg,#8fe6b1,#4fae74);box-shadow:0 10px 30px rgba(79,174,116,.35)}
    .nf-brandline strong{display:block;font-size:15px;letter-spacing:2.5px}
    .nf-brandline small{display:block;font:9px 'DM Mono',monospace;letter-spacing:2px;color:#7e9187;margin-top:2px}
    .nf-auth-brand h1{font-size:clamp(26px,3vw,40px);line-height:1.12;letter-spacing:-1.4px;margin:6px 0 0;max-width:480px}
    .nf-auth-brand > p{margin:0;max-width:430px;color:#93a49a;font-size:13px;line-height:1.75}
    .nf-auth-points{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:12px;max-width:430px}
    .nf-auth-points li{display:flex;gap:11px;align-items:flex-start;font-size:12.5px;color:#b3c3b9;line-height:1.55}
    .nf-auth-points i{flex:none;width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-style:normal;font-size:11px;color:#9fe0b6;background:rgba(111,207,151,.10);border:1px solid rgba(111,207,151,.18)}
    .nf-auth-status{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;padding:7px 13px;border-radius:999px;border:1px solid rgba(111,207,151,.18);background:rgba(111,207,151,.06);font:10px 'DM Mono',monospace;letter-spacing:.8px;color:#9cc4ab}
    .nf-auth-status i{width:7px;height:7px;border-radius:50%;background:#6fcf97;box-shadow:0 0 0 4px rgba(111,207,151,.12)}
    .nf-auth-main{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px clamp(20px,4vw,56px);gap:16px}
    .nf-auth-card{max-width:440px;width:100%;background:linear-gradient(180deg,rgba(19,29,23,.94),rgba(10,16,13,.97));border:1px solid rgba(111,207,151,.16);border-radius:20px;padding:32px 30px;display:flex;flex-direction:column;gap:16px;box-shadow:0 40px 120px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.045)}
    .nf-auth-head{display:flex;flex-direction:column;gap:5px}
    .nf-auth-eyebrow{font:9.5px 'DM Mono',monospace;letter-spacing:2px;text-transform:uppercase;color:#7fbf98}
    .nf-auth-head h1,.nf-auth-head h2{margin:0;font-size:26px;letter-spacing:-1px}
    .nf-auth-head p{margin:2px 0 0;font-size:12.5px;color:#8d9c93;line-height:1.6}
    .nf-auth-form{display:flex;flex-direction:column;gap:13px}
    .nf-field{display:flex;flex-direction:column;gap:7px}
    .nf-field > span{font:9px 'DM Mono',monospace;letter-spacing:1.3px;text-transform:uppercase;color:#8b9d92}
    .nf-input-wrap{position:relative;display:flex;align-items:center}
    .nf-input-wrap .nf-input-icon{position:absolute;left:13px;font-size:13px;color:#5f7a6a;pointer-events:none}
    .nf-field input{width:100%;height:46px;padding:0 14px 0 38px;background:#0a110e;border:1px solid #23362c;border-radius:11px;color:var(--text);font:13px Manrope,sans-serif;transition:border-color .15s,box-shadow .15s,background .15s}
    .nf-field input::placeholder{color:#54685c}
    .nf-field input:focus{outline:none;border-color:#4d8a65;background:#0b1410;box-shadow:0 0 0 4px rgba(111,207,151,.10)}
    .nf-field input[type="password"]{padding-right:64px}
    .nf-eye{position:absolute;right:8px;height:32px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:#7e9487;font:9px 'DM Mono',monospace;letter-spacing:.8px;text-transform:uppercase;cursor:pointer}
    .nf-eye:hover{color:#b7d3c2;background:rgba(111,207,151,.07)}
    .nf-form-error{margin:0;padding:9px 12px;border-radius:9px;background:rgba(224,141,141,.09);border:1px solid rgba(224,141,141,.3);color:#f0b3b3;font-size:12px;line-height:1.5}
    .nf-auth-submit{position:relative;height:46px;border:0;border-radius:11px;cursor:pointer;background:linear-gradient(135deg,#8fe6b1,#57b87d);color:#06110b;font:700 13px Manrope,sans-serif;letter-spacing:.2px;transition:transform .12s,box-shadow .15s,filter .15s;box-shadow:0 14px 34px rgba(87,184,125,.24)}
    .nf-auth-submit:hover{filter:brightness(1.06);box-shadow:0 18px 40px rgba(87,184,125,.3)}
    .nf-auth-submit:active{transform:translateY(1px)}
    .nf-auth-submit:disabled{opacity:.65;cursor:progress}
    .nf-auth-submit .nf-spinner{display:inline-block;width:15px;height:15px;border:2px solid rgba(6,17,11,.25);border-top-color:#06110b;border-radius:50%;animation:nf-spin .7s linear infinite;vertical-align:-3px;margin-right:8px}
    @keyframes nf-spin{to{transform:rotate(360deg)}}
    .nf-auth-link{align-self:center;background:none;border:0;color:#8fb69e;font-size:11.5px;cursor:pointer;padding:4px}
    .nf-auth-link:hover{color:#b6dcc5;text-decoration:underline;text-underline-offset:3px}
    .nf-auth-lang{display:flex;gap:4px;justify-content:center;margin-top:2px}
    .nf-auth-lang button{background:transparent;border:1px solid #24372d;color:#7e9187;font:9px 'DM Mono',monospace;letter-spacing:.7px;padding:4px 9px;border-radius:7px;cursor:pointer}
    .nf-auth-lang button.active{border-color:rgba(111,207,151,.4);color:#a9e0c0;background:rgba(111,207,151,.08)}
    .nf-auth-note{margin:0;font-size:11px;line-height:1.65;color:#75877c;border-top:1px solid #1c2a22;padding-top:12px}
    .nf-auth-foot{font:9px 'DM Mono',monospace;letter-spacing:1.4px;color:#4f6157}
    .nf-auth-recover{display:flex;flex-direction:column;gap:13px}
    .nf-auth-recover h2{margin:0;font-size:19px;letter-spacing:-.6px}
    .nf-gate{position:fixed;inset:0;z-index:9998;display:flex;align-items:center;justify-content:center;padding:22px;background:rgba(4,9,6,.82);backdrop-filter:blur(6px)}
    .nf-gate .nf-auth-card{max-width:430px}
    .nf-auth-recover p{margin:0;font-size:11.5px;line-height:1.65;color:#8d9c93}
    .nf-auth-back{align-self:flex-start;background:none;border:0;color:#8fb69e;font-size:11.5px;cursor:pointer;padding:0}
    @media (max-width:900px){.nf-auth{grid-template-columns:1fr}.nf-auth-brand{display:none}.nf-auth-main{padding:28px 18px}.nf-auth-card{padding:26px 22px}}
    .nf-shell{min-height:100vh;display:flex;flex-direction:column}
    .nf-header{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);background:var(--panel)}
    .nf-nav{display:flex;gap:6px;padding:10px 20px;border-bottom:1px solid var(--line);flex-wrap:wrap}
    .nf-tab{background:transparent;border:1px solid var(--line);color:var(--text);padding:6px 12px;border-radius:8px;cursor:pointer}
    .nf-tab.active{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-main{padding:20px;max-width:1200px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:16px}
    .nf-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .nf-filters{display:flex;gap:6px;flex-wrap:wrap}
    .nf-chip{background:transparent;border:1px solid var(--line);color:var(--text);padding:4px 10px;border-radius:999px;cursor:pointer;font-size:13px}
    .nf-chip.active{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-btn{background:var(--panel-2);border:1px solid var(--line);color:var(--text);padding:6px 12px;border-radius:8px;cursor:pointer}
    .nf-btn-primary{background:var(--accent);color:#0b100e;border-color:var(--accent)}
    .nf-btn-danger{background:#3a1a1a;color:#ffb4b4;border-color:#5a2a2a}
    .nf-btn:disabled{opacity:.5;cursor:not-allowed}
    .nf-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px}
    .nf-card h3{margin:0;font-size:15px}
    .nf-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .nf-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
    .nf-kpi{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:4px}
    .nf-kpi-label{font-size:12px;color:var(--hint,#9aa9a0)}
    .nf-kpi-value{font-size:22px}
    .nf-kpi-delta{font-size:12px;color:var(--accent)}
    .nf-kpi-delta.up{color:#7fd8a0}
    .nf-kpi-delta.down{color:#e79b9b}
    .nf-compare{display:flex;flex-direction:column;gap:2px}
    .nf-compare-row{display:grid;grid-template-columns:1fr auto auto 74px;gap:12px;align-items:baseline;padding:8px 2px;border-top:1px solid var(--line-soft);font-size:13px}
    .nf-compare-row:first-child{border-top:0}
    .nf-compare-row strong{font-size:16px}
    .nf-compare-row .nf-kpi-delta{text-align:right}
    .nf-grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .nf-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
    .nf-list li{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line-soft)}
    .nf-muted,.nf-hint{color:#9aa9a0;font-size:13px}
    .nf-error,.nf-err{color:#ffb4b4}
    .nf-chart{display:flex;align-items:flex-end;gap:3px;height:90px;padding-top:6px}
    .nf-bar{flex:1;min-width:4px;background:var(--accent);border-radius:3px 3px 0 0;opacity:.85}
    .nf-chart-labels{display:flex;gap:3px;font-size:10px;color:#9aa9a0}
    .nf-chart-labels span{flex:1;text-align:center}
    .nf-post,.nf-comment,.nf-report{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
    .nf-post-grid{display:flex;gap:14px;align-items:flex-start}
    .nf-post-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
    .nf-metrics{display:flex;gap:10px;flex-wrap:wrap;align-items:center;font:11px 'DM Mono',monospace;color:#9fb3a7}
    .nf-metric-tag{border:1px solid var(--line);border-radius:999px;padding:1px 7px;font-size:10px;color:#b3c6b9}
    .nf-metric-tag.warn{border-color:#5c512f;background:#201d10;color:#e0c98d}
    .nf-label{display:flex;align-items:center;gap:6px;font-size:12px;color:#9aa9a0}
    .nf-label select,.nf-toolbar select,.nf-toolbar input{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px;font-family:inherit}
    .nf-toolbar-sep{width:1px;height:22px;background:var(--line)}
    .nf-badge{font:9px 'DM Mono',monospace;text-transform:uppercase;letter-spacing:.6px;padding:1px 7px;border-radius:999px;border:1px solid var(--line)}
    .nf-badge-published{color:#8fd0a8;border-color:#2f5c41;background:#10201a}
    .nf-badge-pending{color:#e0c98d;border-color:#5c512f;background:#201d10}
    .nf-badge-removed,.nf-badge-rejected{color:#e08d8d;border-color:#5c2f2f;background:#201010}
    .nf-excerpt{margin:0;color:#c9d6cf;font-size:14px}
    .nf-flags{display:flex;gap:6px;flex-wrap:wrap}
    .nf-flag{background:#2a2412;color:#f0d98a;font-size:11px;padding:2px 8px;border-radius:999px}
    .nf-note{color:#9aa9a0;font-size:13px;font-style:italic;margin:0}
    .nf-note-input{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:8px;font-family:inherit;resize:vertical;min-height:48px}
    .nf-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
    .nf-link{color:var(--accent);font-size:12px}
    .nf-thumb{max-width:160px;border-radius:8px;border:1px solid var(--line)}
    .nf-pager{display:flex;gap:10px;align-items:center;justify-content:center}
    .nf-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    .nf-form-col{flex-direction:column;align-items:stretch}
    .nf-form input,.nf-form textarea{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:8px}
    .nf-mono{font-family:'DM Mono',monospace;font-size:13px;word-break:break-all}
    .nf-recovery-code{font-family:'DM Mono',monospace;font-size:20px;letter-spacing:2px;padding:12px;background:var(--bg);border:1px dashed var(--line);border-radius:8px;text-align:center}
    .nf-toast{position:fixed;bottom:20px;right:20px;background:var(--panel);border:1px solid var(--line);padding:10px 16px;border-radius:10px;z-index:9999;max-width:360px}
    .nf-toast-error{border-color:#5a2a2a;color:#ffb4b4}
    .nf-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
    .nf-stat{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px}
    .nf-stat span{font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.65}
    .nf-stat b{font-size:20px;font-weight:600}
    .nf-checks{display:flex;flex-wrap:wrap;gap:14px;font-size:13px}
    .nf-checks label{display:flex;align-items:center;gap:6px}
    .nf-warn{margin:0;padding:8px 10px;border-radius:8px;background:rgba(224,141,141,.08);border:1px solid rgba(224,141,141,.25);color:#f0b3b3;font-size:12px}
    .nf-table{width:100%;border-collapse:collapse;font-size:12px}
    .nf-table th{text-align:left;font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.6;border-bottom:1px solid var(--line);padding:6px}
    .nf-table td{padding:6px;border-bottom:1px solid var(--line-soft);vertical-align:top}
    .nf-table td.nf-muted{opacity:.7}
    .nf-table td:nth-child(2),.nf-table td:nth-child(3){white-space:nowrap}
    .nf-table .nf-badge{white-space:nowrap}
    .nf-table-wrap{overflow-x:auto}
    .nf-sev-info{color:#9dc3d8;border-color:#2f4a5c;background:#101a20}
    .nf-sev-low{color:#8fd0a8;border-color:#2f5c41;background:#10201a}
    .nf-sev-medium{color:#e0c98d;border-color:#5c512f;background:#201d10}
    .nf-sev-high{color:#e0a58d;border-color:#5c3a2f;background:#201410}
    .nf-sev-critical{color:#ff9d9d;border-color:#7a2f2f;background:#2a1010}
    .nf-pager{display:flex;gap:10px;align-items:center;justify-content:flex-end;font-size:12px}
    .nf-pager button{background:transparent;border:1px solid var(--line);color:var(--text);border-radius:8px;padding:4px 10px;cursor:pointer}
    .nf-pager button:disabled{opacity:.4;cursor:default}
    @media (max-width:720px){.nf-grid2{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    lang: localStorage.getItem('nf-language') || 'hu',
    tab: 'overview',
    csrf: '',
    user: null,
    needsSetup: false,
    overviewDays: 7,
    postsLanguage: '',
    postsLicense: '',
    postsFlag: '',
    postsSaved: [],
    auditView: 'actions',
    postsStatus: 'pending',
    postsPage: 1,
    commentsStatus: 'hidden',
    reportsStatus: 'open',
    auditDays: 30,
    auditPage: 1,
    auditQuery: '',
    auditEvent: '',
    searchQuery: '',
    security: null,
    securityCenter: null,
    scPage: 1,
    scCategory: '',
    scSeverity: '',
    scQuery: '',
    words: [],
    bannedWords: [],
  };

  const T = {
    hu: {
      title: 'Netforge admin',
      login: 'Bejelentkezés',
      username: 'Felhasználónév',
      password: 'Jelszó',
      signIn: 'Belépés',
      setupTitle: 'Első belépés — fiók létrehozása',
      setupHint: 'Az első látogatáskor hozod létre az egyetlen admin fiókot. A jelszót nem tároljuk visszafejthető formában.',
      confirm: 'Jelszó újra',
      create: 'Fiók létrehozása',
      signOut: 'Kijelentkezés',
      overview: 'Áttekintés',
      posts: 'Posztok',
      comments: 'Kommentek',
      reports: 'Jelentések',
      search: 'Keresés',
      audit: 'Napló',
      security: 'Biztonság',
      settings: 'Beállítások',
      visitors: 'Látogatók',
      views: 'Megtekintések',
      postsPublished: 'Publikált posztok',
      postsPending: 'Jóváhagyásra vár',
      postsRemoved: 'Törölt posztok',
      commentsPublished: 'Kommentek',
      commentsHidden: 'Rejtett kommentek',
      reportsOpen: 'Nyitott jelentések',
      reportsTotal: 'Összes jelentés',
      daily: 'Napi forgalom',
      topPosts: 'Legnézettebb posztok',
      topPaths: 'Legnézettebb oldalak',
      topCountries: 'Országok',
      topDevices: 'Eszközök',
      topAuthors: 'Szerzők',
      topCategories: 'Kategóriák',
      approvalHours: 'Átl. jóváhagyási idő',
      returning: 'Visszatérő látogatók',
      compare: 'Előző időszakhoz képest',
      approve: 'Jóváhagyás',
      hide: 'Visszavonás',
      feature: 'Kiemelés',
      unfeature: 'Kiemelés le',
      delete: 'Törlés',
      restore: 'Visszaállítás',
      purge: 'Végleges törlés',
      saveNote: 'Jegyzet mentése',
      notePlaceholder: 'Moderátori jegyzet…',
      trash: 'Törölt',
      published: 'Publikált',
      pending: 'Függőben',
      hidden: 'Rejtett',
      all: 'Mind',
      noImage: 'nincs kép',
      shortSummary: 'rövid leírás',
      noRepo: 'nincs repo link',
      banned: 'tiltott szó',
      reported: 'jelentés',
      searchPlaceholder: 'Keresés posztokban, kommentekben, jelentésekben…',
      searchButton: 'Keresés',
      noResults: 'Nincs találat.',
      export: 'Exportálás CSV-be',
      exportPosts: 'Posztok exportálása',
      exportComments: 'Kommentek exportálása',
      exportReports: 'Jelentések exportálása',
      exportVisits: 'Látogatások exportálása',
      ipHash: 'Saját IP-hash',
      blockIp: 'IP blokkolása',
      blockLabel: 'Címke (opcionális)',
      blockDays: 'Lejárat napokban (0 = végleges)',
      blockedList: 'Blokkolt címek',
      unblock: 'Feloldás',
      communitySecurity: 'Közösség biztonsága',
      communitySecurityHint: 'A Community szakasz zárva van VPN- és Tor-forgalom előtt; az oldal többi eszköze mindenki számára elérhető.',
      lockdownTitle: 'Vészhelyzeti lezárás',
      lockdownHint: 'A közösség egyes részei ideiglenesen lezárhatók. A DNS/IP/TLS eszközök, a jelentések és az admin felület működnek.',
      lockCommunity: 'A Community teljes lezárása',
      lockPosts: 'Új posztok tiltása',
      lockComments: 'Új kommentek tiltása',
      lockReason: 'Ok (opcionális)',
      lockdownApply: 'Lezárás alkalmazása',
      lockdownRestore: 'Normál működés',
      lockdownActive: 'Lezárás aktív — a kijelölt közösségi műveletek szünetelnek.',
      securityCenter: 'Biztonsági központ',
      securityCenterHint: 'Közösségi, bot-, API-, adatbázis- és fenyegetésesemények. Az IP-címek sózott hash formában jelennek meg.',
      scEvents: 'Események',
      scLast24: 'Elmúlt 24 óra',
      scHigh: 'Magas/kritikus',
      scActiveRestrictions: 'Aktív korlátozás',
      scSearch: 'Keresés az eseményekben…',
      scCategory: 'Kategória',
      scSeverity: 'Súlyosság',
      scAll: 'Mind',
      scApply: 'Szűrés',
      scTime: 'Időpont',
      scType: 'Esemény',
      scAction: 'Művelet',
      scDetail: 'Részlet',
      threatTitle: 'Fenyegetésfigyelés',
      threatHint: 'Ingyenes, kulcs nélküli listák: ipsum (IP), URLhaus és OpenPhish (URL). A napi cron frissíti; hiba esetén az utolsó jó lista marad.',
      threatRefresh: 'Listák frissítése',
      riskClear: 'Korlátozások feloldása',
      riskActive: 'Aktív korlátozások',
      riskNone: 'Nincs aktív korlátozás.',
      dbSecurity: 'Adatbázis-biztonság',
      never: 'még soha',
      limitsTitle: 'Közösségi limitek',
      limitsHint: 'Óránkénti maximum posztonként, kommentenként és szavazatonként. Hibás érték esetén az alapértelmezés érvényes.',
      limitPosts: 'Poszt / óra',
      limitComments: 'Komment / óra',
      limitVotes: 'Szavazat / óra',
      save: 'Mentés',
      vpnDetections: 'VPN észlelések',
      torDetections: 'Tor észlelések',
      proxyDetections: 'Proxy észlelések',
      blockedAttempts: 'Megakadályozott Community-hozzáférések',
      detectionStatus: 'Észlelési szolgáltatás állapota',
      bannedWords: 'Tiltott szavak',
      bannedWordsHint: 'Soronként vagy vesszővel. Egy poszt vagy komment, amely tartalmazza őket, automatikusan a jóváhagyásra váró listára kerül.',
      saveWords: 'Mentés',
      sessions: 'Aktív munkamenetek',
      revokeOthers: 'Minden más eszköz kijelentkeztetése',
      unlock: 'Belépési zárolás feloldása',
      recovery: 'Visszaállítási kód',
      issueRecovery: 'Új kód kérése',
      recoveryHint: 'A kód egyszer jelenik meg. Tartsd biztonságos helyen — jelszó-visszaállításhoz kell.',
      newPassword: 'Új jelszó',
      currentPassword: 'Jelenlegi jelszó',
      changePassword: 'Jelszó módosítása',
      system: 'Rendszerállapot',
      recoveryCodeTitle: 'Visszaállítási kód — mentsd el most',
      health: 'Adatbázis',
      bucket: 'Tároló',
      lockout: 'Zárolás',
      healthOk: 'működik',
      minutes: 'perc',
      days: 'nap',
      hours: 'óra',
      auditFilter: 'Szűrés műveletre',
      auditQueryPlaceholder: 'Szűrés műveletre vagy azonosítóra…',
      noData: 'Nincs adat.',
      loading: 'Betöltés…',
      error: 'Hiba',
      recoveryCode: 'Visszaállítási kód',
    },
    en: {
      title: 'Netforge admin',
      login: 'Sign in',
      username: 'Username',
      password: 'Password',
      signIn: 'Sign in',
      setupTitle: 'First visit — create the account',
      setupHint: 'On the first visit you create the only administrator account. The password is stored as a one-way hash.',
      confirm: 'Password again',
      create: 'Create account',
      signOut: 'Sign out',
      overview: 'Overview',
      posts: 'Posts',
      comments: 'Comments',
      reports: 'Reports',
      search: 'Search',
      audit: 'Audit log',
      security: 'Security',
      settings: 'Settings',
      visitors: 'Visitors',
      views: 'Views',
      postsPublished: 'Published posts',
      postsPending: 'Pending review',
      postsRemoved: 'Removed posts',
      commentsPublished: 'Comments',
      commentsHidden: 'Hidden comments',
      reportsOpen: 'Open reports',
      reportsTotal: 'All reports',
      daily: 'Daily traffic',
      topPosts: 'Top posts',
      topPaths: 'Top pages',
      topCountries: 'Countries',
      topDevices: 'Devices',
      topAuthors: 'Authors',
      topCategories: 'Categories',
      approvalHours: 'Avg. approval time',
      returning: 'Returning visitors',
      compare: 'vs. previous period',
      approve: 'Approve',
      hide: 'Hide',
      feature: 'Feature',
      unfeature: 'Unfeature',
      delete: 'Move to bin',
      restore: 'Restore',
      purge: 'Delete forever',
      saveNote: 'Save note',
      notePlaceholder: 'Moderator note…',
      trash: 'Bin',
      published: 'Published',
      pending: 'Pending',
      hidden: 'Hidden',
      all: 'All',
      noImage: 'no image',
      shortSummary: 'short summary',
      noRepo: 'no repo link',
      banned: 'banned word',
      reported: 'reports',
      searchPlaceholder: 'Search posts, comments and reports…',
      searchButton: 'Search',
      noResults: 'No results.',
      export: 'Export to CSV',
      exportPosts: 'Export posts',
      exportComments: 'Export comments',
      exportReports: 'Export reports',
      exportVisits: 'Export visits',
      ipHash: 'Your IP hash',
      blockIp: 'Block IP address',
      blockLabel: 'Label (optional)',
      blockDays: 'Expires in days (0 = permanent)',
      blockedList: 'Blocked addresses',
      unblock: 'Unblock',
      communitySecurity: 'Community security',
      communitySecurityHint: 'The community section is closed to VPN and Tor traffic; every other tool on the site stays available.',
      lockdownTitle: 'Emergency lockdown',
      lockdownHint: 'Pause parts of the community temporarily. The DNS/IP/TLS tools, reports and this console keep working.',
      lockCommunity: 'Close the whole community',
      lockPosts: 'Disable new posts',
      lockComments: 'Disable new comments',
      lockReason: 'Reason (optional)',
      lockdownApply: 'Apply lockdown',
      lockdownRestore: 'Restore normal operation',
      lockdownActive: 'Lockdown is active — the selected community actions are paused.',
      securityCenter: 'Security Center',
      securityCenterHint: 'Community, bot, API, database and threat events in one place. Addresses appear only as salted hashes.',
      scEvents: 'Events',
      scLast24: 'Last 24 hours',
      scHigh: 'High/critical',
      scActiveRestrictions: 'Active restrictions',
      scSearch: 'Search events…',
      scCategory: 'Category',
      scSeverity: 'Severity',
      scAll: 'All',
      scApply: 'Filter',
      scTime: 'Time',
      scType: 'Event',
      scAction: 'Action',
      scDetail: 'Detail',
      threatTitle: 'Threat monitoring',
      threatHint: 'Free, key-less lists: ipsum (IPs), URLhaus and OpenPhish (URLs). The daily cron refreshes them; on failure the last good list is kept.',
      threatRefresh: 'Refresh feeds',
      riskClear: 'Lift restrictions',
      riskActive: 'Active restrictions',
      riskNone: 'No active restrictions.',
      dbSecurity: 'Database security',
      never: 'never',
      limitsTitle: 'Community rate limits',
      limitsHint: 'Maximum per hour for posts, comments and votes. An invalid value falls back to the default.',
      limitPosts: 'Posts / hour',
      limitComments: 'Comments / hour',
      limitVotes: 'Votes / hour',
      save: 'Save',
      vpnDetections: 'VPN detections',
      torDetections: 'Tor detections',
      proxyDetections: 'Proxy detections',
      blockedAttempts: 'Blocked community attempts',
      detectionStatus: 'Detection service status',
      bannedWords: 'Banned words',
      bannedWordsHint: 'One per line or comma-separated. A post or comment containing any of them goes to the review queue instead of being published.',
      saveWords: 'Save',
      sessions: 'Active sessions',
      revokeOthers: 'Sign out every other device',
      unlock: 'Clear sign-in lockout',
      recovery: 'Recovery code',
      issueRecovery: 'Issue a new code',
      recoveryHint: 'Shown only once. Store it somewhere safe — it is needed to reset the password.',
      newPassword: 'New password',
      currentPassword: 'Current password',
      changePassword: 'Change password',
      system: 'System status',
      recoveryCodeTitle: 'Recovery code — save it now',
      health: 'Database',
      bucket: 'Storage',
      lockout: 'Lockout',
      healthOk: 'ok',
      minutes: 'min',
      days: 'days',
      hours: 'h',
      auditFilter: 'Filter by action',
      auditQueryPlaceholder: 'Filter by action or target id…',
      noData: 'No data.',
      loading: 'Loading…',
      error: 'Error',
      recoveryCode: 'Recovery code',
    },
  };
  const t = (key) => (T[state.lang] && T[state.lang][key]) || key;

  function api(action, params, body, method, retried) {
    const url = new URL('/api/admin', window.location.origin);
    if (action) url.searchParams.set('action', action);
    Object.keys(params || {}).forEach((k) => url.searchParams.set(k, params[k]));
    const opts = { method: method || (body ? 'POST' : 'GET'), credentials: 'same-origin', headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      if (state.csrf) opts.headers['X-CSRF-Token'] = state.csrf;
      opts.body = JSON.stringify(body);
    }
    return fetch(url.toString(), opts).then(async (r) => {
      const data = await r.json().catch(() => ({}));
      /* A second tab signing in rotates the session, so the token kept in memory
         can be stale. Fetch the current one once and retry instead of failing. */
      if (r.status === 403 && !retried && /csrf/i.test(String(data.error || ''))) {
        try {
          const fresh = await fetch('/api/admin?action=session', { credentials: 'same-origin', cache: 'no-store' }).then((x) => x.json());
          if (fresh && fresh.csrf && fresh.csrf !== state.csrf) {
            state.csrf = fresh.csrf;
            return api(action, params, body, method, true);
          }
        } catch (_) { /* report the original error below */ }
      }
      if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { status: r.status, data });
      if (data.csrf) state.csrf = data.csrf;
      return data;
    });
  }

  function setLang(lang) {
    state.lang = lang;
    localStorage.setItem('nf-language', lang);
    const select = $('#language-select');
    if (select) select.value = lang;
    if (state.user) render();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(value) {
    if (!value) return '—';
    const raw = String(value);
    const d = raw.length <= 10 ? new Date(raw + 'T00:00:00') : new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleString(state.lang === 'hu' ? 'hu-HU' : 'en-US', { dateStyle: 'short', timeStyle: raw.length > 10 ? 'short' : undefined });
  }

  function fmtNum(value) { return Number(value || 0).toLocaleString(state.lang === 'hu' ? 'hu-HU' : 'en-US'); }

  function notify(message, kind) {
    const node = document.createElement('div');
    node.className = 'nf-toast nf-toast-' + (kind || 'info');
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 4000);
  }

  async function boot() {
    const info = await api('session');
    state.user = info.signedIn ? info.username : null;
    state.csrf = info.csrf || '';
    state.needsSetup = Boolean(info.needsSetup);
    if (info.needsSetup) {
      renderSetup();
      return;
    }
    if (!info.signedIn) {
      renderLogin();
      return;
    }
    render();
  }

  function authShell(cardHtml) {
    const hu = state.lang === 'hu';
    document.body.innerHTML = `
      <div class="nf-auth">
        <aside class="nf-auth-brand">
          <div class="nf-brandline"><span class="nf-logo">NF</span><span><strong>NETFORGE</strong><small>ADMIN CONSOLE</small></span></div>
          <h1>${hu ? 'A közösségi feed irányítópultja.' : 'The control room for your community feed.'}</h1>
          <p>${hu ? 'Posztok jóváhagyása, jelentések kezelése és a forgalom követése egy helyen — a látogatók adatai nélkül.' : 'Approve posts, handle reports and follow traffic in one place — without collecting visitor data.'}</p>
          <ul class="nf-auth-points">
            <li><i>✓</i>${hu ? 'Jóváhagyás, kiemelés és moderátori jegyzet egy kattintással' : 'Approve, feature and annotate posts in one click'}</li>
            <li><i>◎</i>${hu ? 'Időszak-összehasonlítás, top szerzők és kategóriák' : 'Period comparison, top authors and categories'}</li>
            <li><i>⌫</i>${hu ? '30 napos kuka, IP-tiltólista és tiltott szavak' : '30-day bin, IP blocklist and banned words'}</li>
          </ul>
          <span class="nf-auth-status"><i></i>${hu ? 'Titkosított kapcsolat · csak neked' : 'Encrypted connection · private'}</span>
        </aside>
        <main class="nf-auth-main">
          <div class="nf-auth-card">${cardHtml}</div>
          <p class="nf-auth-foot">NETFORGE · ADMIN · ${new Date().getFullYear()}</p>
        </main>
      </div>`;
  }

  function authLang() {
    return `<div class="nf-auth-lang">
      <button type="button" data-auth-lang="hu" class="${state.lang === 'hu' ? 'active' : ''}">MAGYAR</button>
      <button type="button" data-auth-lang="en" class="${state.lang === 'en' ? 'active' : ''}">ENGLISH</button>
    </div>`;
  }

  function wireAuthCommon() {
    $$('[data-auth-lang]').forEach((btn) => btn.addEventListener('click', () => {
      setLang(btn.getAttribute('data-auth-lang'));
      if (state.user) render();
      else if (state.needsSetup) renderSetup();
      else renderLogin();
    }));
    $$('[data-eye]').forEach((btn) => btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('input');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? (state.lang === 'hu' ? 'elrejt' : 'hide') : (state.lang === 'hu' ? 'mutat' : 'show');
    }));
  }

  function fieldError(node, message) {
    node.textContent = message;
    node.hidden = !message;
  }

  function passwordField(name, label, autocomplete) {
    return `<label class="nf-field"><span>${escapeHtml(label)}</span>
      <div class="nf-input-wrap"><span class="nf-input-icon">●</span>
        <input name="${name}" type="password" autocomplete="${autocomplete || 'current-password'}" required>
        <button type="button" class="nf-eye" data-eye tabindex="-1">${state.lang === 'hu' ? 'mutat' : 'show'}</button>
      </div></label>`;
  }

  function renderLogin() {
    const hu = state.lang === 'hu';
    authShell(`
      <div class="nf-auth-head">
        <span class="nf-auth-eyebrow">Sign in first</span>
        <h1>${hu ? 'Üdv újra itt' : 'Welcome back'}</h1>
        <p>${hu ? 'Add meg az admin fiók adatait a folytatáshoz.' : 'Enter your administrator credentials to continue.'}</p>
      </div>
      <form id="login-form" class="nf-auth-form" novalidate>
        <label class="nf-field"><span>${escapeHtml(t('username'))}</span>
          <div class="nf-input-wrap"><span class="nf-input-icon">@</span><input name="username" autocomplete="username" required placeholder="netforgeadmin"></div>
        </label>
        ${passwordField('password', t('password'), 'current-password')}
        <p class="nf-form-error" id="login-error" hidden></p>
        <button class="nf-auth-submit" type="submit">${escapeHtml(t('signIn'))}</button>
        <button type="button" class="nf-auth-link" id="recover-link">${hu ? 'Elfelejtetted a jelszót? Visszaállítási kód' : 'Forgot your password? Use a recovery code'}</button>
      </form>
      <div id="recover-box" class="nf-auth-recover" hidden>
        <button type="button" class="nf-auth-back" id="recover-back">‹ ${hu ? 'Vissza a belépéshez' : 'Back to sign in'}</button>
        <h2>${hu ? 'Hozzáférés helyreállítása' : 'Restore access'}</h2>
        <p>${hu ? 'Csak a fiók létrehozásakor kapott egyszer használatos kódra és egy új jelszóra van szükség. A felhasználónevet nem kell megjegyezned.' : 'Only the one-time recovery code you received when the account was created and a new password are needed. You do not have to remember the username.'}</p>
        <form id="recover-form" class="nf-auth-form" novalidate>
          <label class="nf-field"><span>${escapeHtml(t('recoveryCode'))}</span>
            <div class="nf-input-wrap"><span class="nf-input-icon">⌘</span><input name="code" autocomplete="one-time-code" placeholder="XXXX-XXXX-XXXX" required></div>
          </label>
          <label class="nf-field"><span>${escapeHtml(t('username'))} · ${hu ? 'nem kötelező' : 'optional'}</span>
            <div class="nf-input-wrap"><span class="nf-input-icon">@</span><input name="username" autocomplete="username" placeholder="${hu ? 'ha emlékszel rá' : 'if you remember it'}"></div>
          </label>
          ${passwordField('password', t('newPassword'), 'new-password')}
          ${passwordField('confirm', t('confirm'), 'new-password')}
          <p class="nf-form-error" id="recover-error" hidden></p>
          <button class="nf-auth-submit" type="submit">${hu ? 'Új jelszó mentése' : 'Save new password'}</button>
        </form>
      </div>
      ${authLang()}
      <p class="nf-auth-note">${hu ? 'Ez a felület csak az adminisztrátor számára készült. A munkamenet 7 nap után lejár, a belépési kísérleteket pedig naplózzuk.' : 'This console is for the administrator only. Sessions expire after 7 days and sign-in attempts are logged.'}</p>`);

    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = e.target.querySelector('.nf-auth-submit');
      const errNode = $('#login-error');
      fieldError(errNode, '');
      btn.disabled = true;
      btn.innerHTML = '<span class="nf-spinner"></span>' + escapeHtml(t('signIn'));
      try {
        await api('login', null, { username: fd.get('username'), password: fd.get('password') }, 'POST');
        await boot();
      } catch (err) {
        const reason = (err.data && err.data.reason) || '';
        let message;
        if (err.status === 429) {
          message = hu ? 'Túl sok hibás próbálkozás. Várj 15 percet, majd próbáld újra.' : 'Too many failed attempts. Wait 15 minutes and try again.';
        } else if (err.status === 401 && reason === 'unknown-user') {
          message = hu ? 'Ezen az oldalon nincs ilyen felhasználónév. Ellenőrizd a fiók nevét.' : 'No administrator account uses this username.';
        } else if (err.status === 401 && reason === 'bad-password') {
          message = hu ? 'A felhasználónév jó, de a jelszó nem. Ha elfelejtetted, állítsd vissza a kóddal.' : 'The username is right but the password is wrong. You can reset it with a recovery code.';
        } else if (err.status === 401) {
          message = hu ? 'Hibás felhasználónév vagy jelszó.' : 'Wrong username or password.';
        } else {
          message = err.message;
        }
        fieldError(errNode, message);
        btn.disabled = false;
        btn.textContent = t('signIn');
      }
    });
    $('#recover-link').addEventListener('click', () => {
      $('#login-form').hidden = true;
      $('#recover-box').hidden = false;
    });
    $('#recover-back').addEventListener('click', () => {
      $('#login-form').hidden = false;
      $('#recover-box').hidden = true;
    });
    $('#recover-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = e.target.querySelector('.nf-auth-submit');
      const errNode = $('#recover-error');
      fieldError(errNode, '');
      if (fd.get('password') !== fd.get('confirm')) {
        fieldError(errNode, hu ? 'A két jelszó nem egyezik.' : 'The two passwords do not match.');
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="nf-spinner"></span>' + (hu ? 'Mentés…' : 'Saving…');
      try {
        const data = await api('recover', null, {
          username: fd.get('username'),
          code: fd.get('code'),
          password: fd.get('password'),
          confirm: fd.get('confirm'),
        }, 'POST');
        const code = data.recoveryCode;
        await boot();
        if (code) showRecoveryCode(code);
      } catch (err) {
        const message = err.status === 401
          ? (hu ? 'Ez a visszaállítási kód nem érvényes, vagy már felhasználtad. Kérj újat a biztonsági panelen.' : 'This recovery code is not valid, or it was already used. Issue a new one under Security.')
          : err.message;
        fieldError(errNode, message);
        btn.disabled = false;
        btn.textContent = hu ? 'Új jelszó mentése' : 'Save new password';
      }
    });
    wireAuthCommon();
  }

  function renderSetup() {
    const hu = state.lang === 'hu';
    authShell(`
      <div class="nf-auth-head">
        <span class="nf-auth-eyebrow">${hu ? 'Első indítás' : 'First run'}</span>
        <h1>${hu ? 'Hozd létre az admin fiókot' : 'Create the admin account'}</h1>
        <p>${escapeHtml(t('setupHint'))}</p>
      </div>
      <form id="setup-form" class="nf-auth-form" novalidate>
        <label class="nf-field"><span>${escapeHtml(t('username'))}</span>
          <div class="nf-input-wrap"><span class="nf-input-icon">@</span><input name="username" autocomplete="username" required placeholder="netforgeadmin"></div>
        </label>
        ${passwordField('password', t('password'), 'new-password')}
        ${passwordField('confirm', t('confirm'), 'new-password')}
        <p class="nf-form-error" id="setup-error" hidden></p>
        <button class="nf-auth-submit" type="submit">${escapeHtml(t('create'))}</button>
      </form>
      ${authLang()}
      <p class="nf-auth-note">${hu ? 'A jelszó legalább 10 karakter, betűt és számot is tartalmaz. Visszafejthetetlen hash-ként tároljuk; a visszaállítási kódot egyszer fogod látni.' : 'The password is at least 10 characters and includes a letter and a number. It is stored as a one-way hash; the recovery code is shown once.'}</p>`);
    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = e.target.querySelector('.nf-auth-submit');
      const errNode = $('#setup-error');
      fieldError(errNode, '');
      if (fd.get('password') !== fd.get('confirm')) {
        fieldError(errNode, hu ? 'A két jelszó nem egyezik.' : 'The two passwords do not match.');
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="nf-spinner"></span>' + (hu ? 'Létrehozás…' : 'Creating…');
      try {
        const data = await api('setup', null, {
          username: fd.get('username'),
          password: fd.get('password'),
          confirm: fd.get('confirm'),
        }, 'POST');
        const code = data.recoveryCode;
        await boot();
        if (code) showRecoveryCode(code);
      } catch (err) {
        fieldError(errNode, err.message);
        btn.disabled = false;
        btn.textContent = t('create');
      }
    });
    wireAuthCommon();
  }

  function showRecoveryCode(code) {
    const hu = state.lang === 'hu';
    const overlay = document.createElement('div');
    overlay.className = 'nf-gate';
    overlay.innerHTML = `
      <div class="nf-auth-card">
        <div class="nf-auth-head">
          <span class="nf-auth-eyebrow">${hu ? 'Egyszer látható' : 'Shown once'}</span>
          <h2>${escapeHtml(t('recoveryCodeTitle'))}</h2>
        </div>
        <p class="nf-recovery-code">${escapeHtml(code)}</p>
        <p class="nf-muted" style="margin:0;font-size:11.5px;line-height:1.6">${escapeHtml(t('recoveryHint'))}</p>
        <button class="nf-auth-submit" id="recovery-ok">${hu ? 'Elmentettem' : 'I saved it'}</button>
      </div>`;
    document.body.appendChild(overlay);
    $('#recovery-ok').addEventListener('click', () => overlay.remove());
  }

  function render() {
    document.body.innerHTML = `
      <div class="nf-shell">
        <header class="nf-header">
          <strong>${escapeHtml(t('title'))}</strong>
          <span class="nf-muted">${escapeHtml(state.user || '')}</span>
          <select id="language-select">
            <option value="hu">HU</option>
            <option value="en">EN</option>
          </select>
          <button id="signout" class="nf-btn">${escapeHtml(t('signOut'))}</button>
        </header>
        <nav class="nf-nav" id="nav"></nav>
        <main class="nf-main" id="main"><p>${escapeHtml(t('loading'))}</p></main>
      </div>`;
    const select = $('#language-select');
    select.value = state.lang;
    select.addEventListener('change', () => setLang(select.value));
    $('#signout').addEventListener('click', async () => {
      try { await api('logout', null, {}, 'POST'); } catch (_) {}
      state.user = null; state.csrf = '';
      renderLogin();
    });

    const tabs = ['overview', 'posts', 'comments', 'reports', 'search', 'audit', 'security', 'settings'];
    const labels = { overview: 'overview', posts: 'posts', comments: 'comments', reports: 'reports', search: 'search', audit: 'audit', security: 'security', settings: 'settings' };
    const nav = $('#nav');
    tabs.forEach((tab) => {
      const btn = document.createElement('button');
      btn.className = 'nf-tab' + (state.tab === tab ? ' active' : '');
      btn.textContent = t(labels[tab]);
      btn.addEventListener('click', () => { state.tab = tab; render(); });
      nav.appendChild(btn);
    });

    renderTab();
  }

  async function renderTab() {
    const main = $('#main');
    main.innerHTML = `<p>${escapeHtml(t('loading'))}</p>`;
    try {
      if (state.tab === 'overview') await renderOverview(main);
      else if (state.tab === 'posts') await renderPosts(main);
      else if (state.tab === 'comments') await renderComments(main);
      else if (state.tab === 'reports') await renderReports(main);
      else if (state.tab === 'search') await renderSearch(main);
      else if (state.tab === 'audit') await renderAudit(main);
      else if (state.tab === 'security') await renderSecurity(main);
      else if (state.tab === 'settings') await renderSettings(main);
    } catch (err) {
      if (err.status === 401) {
        state.user = null;
        renderLogin();
        return;
      }
      main.innerHTML = `<p class="nf-error">${escapeHtml(err.message || t('error'))}</p>`;
    }
  }

  async function renderOverview(main) {
    const data = await api('stats', { days: state.overviewDays });
    const c = data.content || {};
    const compare = data.compare || {};
    const authors = data.topAuthors || [];
    const categories = data.topCategories || [];

    const deltaOf = (key) => {
      const row = compare[key];
      if (!row) return '';
      const up = row.percent >= 0;
      return `<span class="nf-kpi-delta ${up ? 'up' : 'down'}" title="${fmtNum(row.current)} / ${fmtNum(row.previous)}">${up ? '▲' : '▼'} ${Math.abs(row.percent)}%</span>`;
    };
    const kpi = (label, value, key) => `
      <div class="nf-kpi">
        <span class="nf-kpi-label">${escapeHtml(label)}</span>
        <strong class="nf-kpi-value">${escapeHtml(fmtNum(value))}</strong>
        ${key ? deltaOf(key) : ''}
      </div>`;

    const compareRows = [
      ['visitors', t('visitors')],
      ['views', t('views')],
      ['posts', t('posts')],
      ['comments', t('comments')],
      ['reports', t('reports')],
    ].filter(([key]) => compare[key]);
    const compareCard = compareRows.length ? `
      <section class="nf-card">
        <h3>${escapeHtml(t('compare'))} · ${state.overviewDays} ${escapeHtml(t('days'))}</h3>
        <div class="nf-compare">
          ${compareRows.map(([key, label]) => {
            const row = compare[key];
            const up = row.percent >= 0;
            return `<div class="nf-compare-row"><span>${escapeHtml(label)}</span>
              <strong>${fmtNum(row.current)}</strong>
              <span class="nf-muted">← ${fmtNum(row.previous)}</span>
              <span class="nf-kpi-delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(row.percent)}%</span></div>`;
          }).join('')}
        </div>
      </section>` : '';

    const list = (title, rows, renderRow) => `
      <section class="nf-card">
        <h3>${escapeHtml(title)}</h3>
        ${rows.length ? '<ul class="nf-list">' + rows.map(renderRow).join('') + '</ul>' : '<p class="nf-muted">' + escapeHtml(t('noData')) + '</p>'}
      </section>`;

    const daily = data.metrics && Array.isArray(data.metrics.daily) ? data.metrics.daily : [];
    const maxViews = Math.max(1, ...daily.map((d) => Number(d.views || 0)));

    main.innerHTML = `
      <div class="nf-toolbar">
        <label>${escapeHtml(t('days'))}<select id="days-select">
          ${[7, 14, 30, 90].map((d) => `<option value="${d}" ${d === state.overviewDays ? 'selected' : ''}>${d}</option>`).join('')}
        </select></label>
      </div>
      <div class="nf-kpis">
        ${kpi(t('visitors'), data.metrics ? data.metrics.visitors : 0, 'visitors')}
        ${kpi(t('views'), data.metrics ? data.metrics.views : 0, 'views')}
        ${kpi(t('postsPublished'), c.postsPublished, null)}
        ${kpi(t('postsPending'), c.postsPending, null)}
        ${kpi(t('postsRemoved'), c.postsRemoved, null)}
        ${kpi(t('commentsPublished'), c.commentsPublished, null)}
        ${kpi(t('reportsOpen'), c.reportsOpen, null)}
      </div>
      ${compareCard}
      <section class="nf-card">
        <h3>${escapeHtml(t('daily'))}</h3>
        <div class="nf-chart">${daily.map((d) => {
          const h = Math.round((Number(d.views || 0) / maxViews) * 100);
          return `<div class="nf-bar" style="height:${h}%" title="${escapeHtml(d.date)}: ${fmtNum(d.views)}"></div>`;
        }).join('')}</div>
        <div class="nf-chart-labels">${daily.map((d) => `<span>${escapeHtml(String(d.date || '').slice(5))}</span>`).join('')}</div>
      </section>
      <div class="nf-grid2">
        ${list(t('topAuthors'), authors, (a) => `<li><span>${escapeHtml(a.label)}</span><span class="nf-muted">${a.total} ${t('posts').toLowerCase()} · ${fmtNum(a.upvotes)}▲ · ${fmtNum(a.comments)}💬</span></li>`)}
        ${list(t('topCategories'), categories, (c) => `<li><span>${escapeHtml(c.label)}</span><span class="nf-muted">${c.total} · ${fmtNum(c.upvotes)}▲ · ${fmtNum(c.comments)}💬${c.ratio == null ? '' : ' · ' + c.ratio}</span></li>`)}
      </div>
      <div class="nf-grid2">
        ${list(t('topPaths'), (data.metrics && data.metrics.topPaths) || [], (p) => `<li><span>${escapeHtml(p.path)}</span><span class="nf-muted">${fmtNum(p.views)}</span></li>`)}
        ${list(t('topDevices'), (data.metrics && data.metrics.topDevices) || [], (p) => `<li><span>${escapeHtml(p.device)}</span><span class="nf-muted">${fmtNum(p.views)}</span></li>`)}
      </div>
      <section class="nf-card">
        <p class="nf-muted">
          ${t('approvalHours')}: <strong>${data.approvalHours == null ? '—' : data.approvalHours + ' ' + t('hours')}</strong>
          · ${t('returning')}: <strong>${data.returning ? fmtNum(data.returning.repeat) + ' / ' + fmtNum(data.returning.views) : '—'}</strong>
          · ${t('postsPublished')}: ${fmtNum(c.postsFeatured)} ${t('feature').toLowerCase()}
        </p>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('audit'))}</h3>
        <ul class="nf-list">${(data.audit || []).slice(0, 8).map((a) => `<li><span>${escapeHtml(a.action)}</span><span class="nf-muted">${escapeHtml(a.target_type || '')} ${escapeHtml(a.target_id || '')} · ${fmtDate(a.created_at)}</span></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}</ul>
      </section>`;

    $('#days-select').addEventListener('change', (e) => { state.overviewDays = Number(e.target.value); renderTab(); });
  }

  const SAVED_KEY = 'nf-saved-views';
  function savedViews() {
    try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]').filter(Boolean).slice(0, 12); } catch (_) { return []; }
  }
  function storeViews(list) {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 12))); } catch (_) { /* ignore */ }
  }

  const POST_LANGUAGES = ['hu', 'en', 'de', 'es', 'python', 'powershell', 'bash', 'javascript', 'typescript', 'html', 'css', 'json', 'markdown', 'yaml', 'sql', 'text', 'other'];
  const POST_LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0', 'BSD-3-Clause', 'MPL-2.0', 'Unlicense', 'CC-BY-4.0', 'unspecified'];

  async function renderPosts(main) {
    const params = { status: state.postsStatus, page: state.postsPage };
    if (state.postsLanguage) params.language = state.postsLanguage;
    if (state.postsLicense) params.license = state.postsLicense;
    if (state.postsFlag) params.flag = state.postsFlag;
    const data = await api('posts', params);
    const posts = data.posts || [];
    const hu = state.lang === 'hu';
    const filters = ['pending', 'published', 'removed', 'rejected'];
    const filterLabels = { pending: 'pending', published: 'published', removed: 'trash', rejected: 'rejected' };
    const flagOptions = [
      ['', hu ? 'Minden poszt' : 'All posts'],
      ['noImage', t('noImage')],
      ['shortSummary', t('shortSummary')],
      ['noRepo', t('noRepo')],
    ];
    const views = savedViews();

    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${filters.map((s) => `<button class="nf-chip ${state.postsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(filterLabels[s]))}</button>`).join('')}
        </div>
        <button class="nf-btn" id="posts-export">${escapeHtml(t('exportPosts'))}</button>
      </div>
      <div class="nf-toolbar">
        <label class="nf-label">${hu ? 'Nyelv' : 'Language'}
          <select id="posts-language"><option value="">${hu ? 'mind' : 'all'}</option>
            ${POST_LANGUAGES.map((v) => `<option value="${v}" ${state.postsLanguage === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select></label>
        <label class="nf-label">${hu ? 'Licenc' : 'License'}
          <select id="posts-license"><option value="">${hu ? 'mind' : 'all'}</option>
            ${POST_LICENSES.map((v) => `<option value="${v}" ${state.postsLicense === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select></label>
        <label class="nf-label">${hu ? 'Minőség' : 'Quality'}
          <select id="posts-flag">${flagOptions.map(([v, label]) => `<option value="${v}" ${state.postsFlag === v ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></label>
        <button class="nf-btn" id="posts-clear">${hu ? 'Szűrők törlése' : 'Clear filters'}</button>
      </div>
      <div class="nf-toolbar">
        <input id="posts-q" placeholder="${escapeHtml(t('searchPlaceholder'))}" value="">
        <button class="nf-btn" id="posts-search">${escapeHtml(t('searchButton'))}</button>
        <span class="nf-toolbar-sep"></span>
        <select id="saved-select" title="${hu ? 'Mentett nézetek' : 'Saved views'}">
          <option value="">${hu ? 'Mentett nézetek…' : 'Saved views…'}</option>
          ${views.map((v, i) => `<option value="${i}">${escapeHtml(v.name)}</option>`).join('')}
        </select>
        <button class="nf-btn" id="saved-add">＋ ${hu ? 'Nézet mentése' : 'Save view'}</button>
        <button class="nf-btn" id="saved-del">✕</button>
        ${data.filtered ? `<span class="nf-muted">${fmtNum(data.total)} ${hu ? 'találat' : 'matches'}</span>` : ''}
      </div>
      <div id="posts-list"></div>
      <div class="nf-pager">
        <button class="nf-btn" id="posts-prev" ${state.postsPage <= 1 ? 'disabled' : ''}>‹</button>
        <span>${state.postsPage} / ${Math.max(1, Math.ceil((data.total || 0) / 20))}</span>
        <button class="nf-btn" id="posts-next" ${state.postsPage * 20 >= (data.total || 0) ? 'disabled' : ''}>›</button>
        ${state.postsStatus === 'removed' ? `<button class="nf-btn nf-btn-danger" id="trash-purge">${hu ? '30 napnál régebbiek törlése' : 'Purge older than 30 days'}</button>` : ''}
      </div>`;

    const list = $('#posts-list');
    if (!posts.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else posts.forEach((post) => {
      const flags = [];
      if (post.flags.noImage) flags.push(t('noImage'));
      if (post.flags.shortSummary) flags.push(t('shortSummary'));
      if (post.flags.noRepo) flags.push(t('noRepo'));
      if (post.flags.words && post.flags.words.length) flags.push(t('banned') + ': ' + post.flags.words.join(', '));
      if (post.flags.reports) flags.push(post.flags.reports + ' ' + t('reported'));
      const card = document.createElement('article');
      card.className = 'nf-post';
      card.innerHTML = `
        <div class="nf-post-grid">
          ${post.hasImage && post.image ? `<img class="nf-thumb" src="${escapeHtml(post.image)}" alt="">` : ''}
          <div class="nf-post-main">
            <header>
              <h3>${post.featured ? '★ ' : ''}${escapeHtml(post.title)}</h3>
              <span class="nf-muted">${escapeHtml(post.author)} · ${fmtDate(post.createdAt)} · <span class="nf-badge nf-badge-${escapeHtml(post.status)}">${escapeHtml(post.status)}</span></span>
            </header>
            <div class="nf-metrics">
              <span title="${t('views')}">👁 ${fmtNum(post.views)}</span>
              <span title="${hu ? 'Letöltések' : 'Downloads'}">⤓ ${fmtNum(post.downloads)}</span>
              <span title="${hu ? 'Szavazatok' : 'Upvotes'}">▲ ${fmtNum(post.upvotes)}</span>
              <span title="${t('comments')}">💬 ${fmtNum(post.comments)}</span>
              <span class="nf-metric-tag">${escapeHtml(post.language)}</span>
              <span class="nf-metric-tag">${escapeHtml(post.license)}</span>
              ${post.version ? `<span class="nf-metric-tag">v${escapeHtml(post.version)}</span>` : ''}
              ${post.removedDaysLeft != null ? `<span class="nf-metric-tag warn">${post.removedDaysLeft} ${t('days')}</span>` : ''}
            </div>
            <p class="nf-excerpt">${escapeHtml(post.excerpt)}</p>
          </div>
        </div>
        ${flags.length ? `<div class="nf-flags">${flags.map((f) => `<span class="nf-flag">${escapeHtml(f)}</span>`).join('')}</div>` : ''}
        ${post.note ? `<p class="nf-note">${escapeHtml(post.note)}</p>` : ''}
        <textarea class="nf-note-input" placeholder="${escapeHtml(t('notePlaceholder'))}">${escapeHtml(post.note || '')}</textarea>
        <div class="nf-actions">
          ${post.status !== 'published' ? `<button class="nf-btn nf-btn-primary" data-op="publish">${escapeHtml(t('approve'))}</button>` : ''}
          ${post.status === 'published' ? `<button class="nf-btn" data-op="hide">${escapeHtml(t('hide'))}</button>` : ''}
          ${post.status !== 'removed' ? `<button class="nf-btn" data-op="delete">${escapeHtml(t('delete'))}</button>` : ''}
          ${post.status === 'removed' ? `<button class="nf-btn nf-btn-primary" data-op="restore">${escapeHtml(t('restore'))}</button><button class="nf-btn nf-btn-danger" data-op="purge">${escapeHtml(t('purge'))}</button>` : ''}
          <button class="nf-btn" data-op="${post.featured ? 'unfeature' : 'feature'}">${escapeHtml(post.featured ? t('unfeature') : t('feature'))}</button>
          <button class="nf-btn" data-op="note">${escapeHtml(t('saveNote'))}</button>
          ${post.repo ? `<a class="nf-link" href="${escapeHtml(post.repo)}" target="_blank" rel="noopener noreferrer">repo ↗</a>` : ''}
          <a class="nf-link" href="${escapeHtml(post.url)}" target="_blank" rel="noopener">${escapeHtml(post.slug)}</a>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const op = btn.getAttribute('data-op');
          if (op === 'purge' && !confirm(hu ? 'Végleges törlés. Biztos?' : 'Delete forever. Are you sure?')) return;
          const note = card.querySelector('.nf-note-input').value;
          try {
            await api('post', null, { id: post.id, op, note }, 'POST');
            notify(hu ? 'Mentve.' : 'Saved.', 'info');
            await renderTab();
          } catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });

    $$('.nf-chip', main).forEach((btn) => {
      btn.addEventListener('click', () => { state.postsStatus = btn.getAttribute('data-status'); state.postsPage = 1; renderTab(); });
    });
    const resetPage = () => { state.postsPage = 1; renderTab(); };
    $('#posts-language').addEventListener('change', (e) => { state.postsLanguage = e.target.value; resetPage(); });
    $('#posts-license').addEventListener('change', (e) => { state.postsLicense = e.target.value; resetPage(); });
    $('#posts-flag').addEventListener('change', (e) => { state.postsFlag = e.target.value; resetPage(); });
    $('#posts-clear').addEventListener('click', () => {
      state.postsLanguage = ''; state.postsLicense = ''; state.postsFlag = ''; resetPage();
    });
    $('#saved-select').addEventListener('change', (e) => {
      const view = savedViews()[Number(e.target.value)];
      if (!view) return;
      state.postsStatus = view.status || state.postsStatus;
      state.postsLanguage = view.language || '';
      state.postsLicense = view.license || '';
      state.postsFlag = view.flag || '';
      resetPage();
    });
    $('#saved-add').addEventListener('click', () => {
      const suggested = [state.postsStatus, state.postsLanguage, state.postsLicense, state.postsFlag].filter(Boolean).join(' · ');
      const name = (prompt(hu ? 'Nézet neve:' : 'View name:', suggested) || '').trim();
      if (!name) return;
      const list = savedViews();
      list.push({ name: name.slice(0, 50), status: state.postsStatus, language: state.postsLanguage, license: state.postsLicense, flag: state.postsFlag });
      storeViews(list);
      notify(hu ? 'Nézet elmentve.' : 'View saved.', 'info');
      renderTab();
    });
    $('#saved-del').addEventListener('click', () => {
      const select = $('#saved-select');
      if (select.value === '') return;
      const list = savedViews();
      list.splice(Number(select.value), 1);
      storeViews(list);
      renderTab();
    });
    $('#posts-search').addEventListener('click', () => {
      const q = $('#posts-q').value.trim();
      if (!q) return;
      state.searchQuery = q; state.tab = 'search'; render();
    });
    $('#posts-prev').addEventListener('click', () => { if (state.postsPage > 1) { state.postsPage -= 1; renderTab(); } });
    $('#posts-next').addEventListener('click', () => { state.postsPage += 1; renderTab(); });
    $('#posts-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=posts'; });
    const purge = $('#trash-purge');
    if (purge) purge.addEventListener('click', async () => {
      if (!confirm(hu ? 'Minden 30 napnál régebbi, kukában lévő poszt véglegesen törlődik. Folytatod?' : 'Every post in the bin older than 30 days will be deleted permanently. Continue?')) return;
      try {
        const result = await api('trash', null, { op: 'purge-old', days: 30 }, 'POST');
        notify((hu ? 'Törölve: ' : 'Purged: ') + result.purged, 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  async function renderComments(main) {
    const data = await api('comments', { status: state.commentsStatus });
    const comments = data.comments || [];
    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${['published', 'hidden'].map((s) => `<button class="nf-chip ${state.commentsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(s))}</button>`).join('')}
        </div>
        <button class="nf-btn" id="comments-export">${escapeHtml(t('exportComments'))}</button>
      </div>
      <div id="comments-list"></div>`;
    const list = $('#comments-list');
    if (!comments.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else comments.forEach((comment) => {
      const card = document.createElement('article');
      card.className = 'nf-comment';
      card.innerHTML = `
        <header><strong>${escapeHtml(comment.nickname)}</strong> <span class="nf-muted">${fmtDate(comment.createdAt)}</span>${comment.post ? ' · ' + escapeHtml(comment.post.title) : ''}</header>
        <p>${escapeHtml(comment.body)}</p>
        <div class="nf-actions">
          ${comment.status !== 'published' ? `<button class="nf-btn nf-btn-primary" data-op="publish">${escapeHtml(t('approve'))}</button>` : ''}
          ${comment.status === 'published' ? `<button class="nf-btn" data-op="hide">${escapeHtml(t('hide'))}</button>` : ''}
          <button class="nf-btn nf-btn-danger" data-op="delete">${escapeHtml(t('delete'))}</button>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try { await api('comment', null, { id: comment.id, op: btn.getAttribute('data-op') }, 'POST'); await renderTab(); }
          catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });
    $$('.nf-chip', main).forEach((btn) => btn.addEventListener('click', () => { state.commentsStatus = btn.getAttribute('data-status'); renderTab(); }));
    $('#comments-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=comments'; });
  }

  async function renderReports(main) {
    const data = await api('reports', { status: state.reportsStatus });
    const reports = data.reports || [];
    main.innerHTML = `
      <div class="nf-toolbar">
        <div class="nf-filters">
          ${['open', 'resolved', 'dismissed', 'all'].map((s) => `<button class="nf-chip ${state.reportsStatus === s ? 'active' : ''}" data-status="${s}">${escapeHtml(t(s))}</button>`).join('')}
        </div>
        <button class="nf-btn" id="reports-export">${escapeHtml(t('exportReports'))}</button>
      </div>
      <div id="reports-list"></div>`;
    const list = $('#reports-list');
    if (!reports.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else reports.forEach((report) => {
      const card = document.createElement('article');
      card.className = 'nf-report';
      card.innerHTML = `
        <header><strong>${escapeHtml(report.kind)}</strong> <span class="nf-muted">${escapeHtml(report.nickname)} · ${fmtDate(report.createdAt)}</span></header>
        <p>${escapeHtml(report.details)}</p>
        ${report.contact ? `<p class="nf-muted">${escapeHtml(report.contact)}</p>` : ''}
        ${report.page ? `<p class="nf-muted">${escapeHtml(report.page)}</p>` : ''}
        ${report.adminNote ? `<p class="nf-note">${escapeHtml(report.adminNote)}</p>` : ''}
        ${report.hasImage ? `<img class="nf-thumb" src="/api/admin?action=image&kind=report&id=${encodeURIComponent(report.id)}" alt="">` : ''}
        <textarea class="nf-note-input" placeholder="${escapeHtml(t('notePlaceholder'))}">${escapeHtml(report.adminNote || '')}</textarea>
        <div class="nf-actions">
          <button class="nf-btn nf-btn-primary" data-op="resolve">${escapeHtml(t('approve'))}</button>
          <button class="nf-btn" data-op="dismiss">${escapeHtml(t('hide'))}</button>
          <button class="nf-btn" data-op="reopen">${state.lang === 'hu' ? 'Újranyitás' : 'Reopen'}</button>
          <button class="nf-btn nf-btn-danger" data-op="delete">${escapeHtml(t('delete'))}</button>
        </div>`;
      card.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const op = btn.getAttribute('data-op');
          const note = card.querySelector('.nf-note-input').value;
          try { await api('report', null, { id: report.id, op, note }, 'POST'); await renderTab(); }
          catch (err) { notify(err.message, 'error'); }
        });
      });
      list.appendChild(card);
    });
    $$('.nf-chip', main).forEach((btn) => btn.addEventListener('click', () => { state.reportsStatus = btn.getAttribute('data-status'); renderTab(); }));
    $('#reports-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=reports'; });
  }

  async function renderSearch(main) {
    main.innerHTML = `
      <div class="nf-toolbar">
        <input id="search-q" placeholder="${escapeHtml(t('searchPlaceholder'))}" value="${escapeHtml(state.searchQuery)}">
        <button class="nf-btn nf-btn-primary" id="search-run">${escapeHtml(t('searchButton'))}</button>
      </div>
      <div id="search-results"></div>`;
    const run = async () => {
      const q = $('#search-q').value.trim();
      state.searchQuery = q;
      if (q.length < 2) return;
      const data = await api('search', { q });
      const box = $('#search-results');
      const section = (title, rows, render) => `
        <section class="nf-card"><h3>${escapeHtml(title)} (${rows.length})</h3>
          ${rows.length ? '<ul class="nf-list">' + rows.map(render).join('') + '</ul>' : '<p class="nf-muted">' + escapeHtml(t('noResults')) + '</p>'}
        </section>`;
      box.innerHTML =
        section('Posts', data.posts || [], (p) => `<li><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${escapeHtml(p.title)}</a> <span class="nf-muted">${escapeHtml(p.author)} · ${escapeHtml(p.status)}</span></li>`) +
        section('Comments', data.comments || [], (c) => `<li>${escapeHtml(c.body)} <span class="nf-muted">${escapeHtml(c.nickname)} · ${escapeHtml(c.status)}</span></li>`) +
        section('Reports', data.reports || [], (r) => `<li>${escapeHtml(r.details)} <span class="nf-muted">${escapeHtml(r.kind)} · ${escapeHtml(r.status)}</span></li>`);
    };
    $('#search-run').addEventListener('click', run);
    $('#search-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    if (state.searchQuery) run();
  }

  async function renderAudit(main) {
    const params = { days: state.auditDays, page: state.auditPage, q: state.auditQuery, event: state.auditEvent };
    if (state.auditView === 'failed') params.view = 'failed';
    const data = await api('audit', params);
    const entries = data.entries || [];
    const hu = state.lang === 'hu';
    main.innerHTML = `
      <div class="nf-filters">
        <button class="nf-chip ${state.auditView === 'actions' ? 'active' : ''}" data-audit-view="actions">${hu ? 'Műveletek' : 'Actions'}</button>
        <button class="nf-chip ${state.auditView === 'failed' ? 'active' : ''}" data-audit-view="failed">${hu ? 'Hibás belépések' : 'Failed sign-ins'}</button>
      </div>
      <div class="nf-toolbar">
        <label>${escapeHtml(t('days'))}<select id="audit-days">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === state.auditDays ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <input id="audit-q" placeholder="${escapeHtml(t('auditQueryPlaceholder'))}" value="${escapeHtml(state.auditQuery)}">
        ${state.auditView === 'actions' ? `<input id="audit-event" placeholder="${escapeHtml(t('auditFilter'))}" value="${escapeHtml(state.auditEvent)}">` : ''}
        <button class="nf-btn" id="audit-run">${escapeHtml(t('searchButton'))}</button>
        <button class="nf-btn" id="audit-export">${escapeHtml(t('export'))}</button>
      </div>
      <div id="audit-list"></div>
      <div class="nf-pager">
        <button class="nf-btn" id="audit-prev" ${state.auditPage <= 1 ? 'disabled' : ''}>‹</button>
        <span>${state.auditPage} / ${Math.max(1, Math.ceil((data.total || 0) / 30))}</span>
        <button class="nf-btn" id="audit-next" ${state.auditPage * 30 >= (data.total || 0) ? 'disabled' : ''}>›</button>
      </div>`;
    const list = $('#audit-list');
    if (!entries.length) list.innerHTML = `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`;
    else {
      const ul = document.createElement('ul');
      ul.className = 'nf-list';
      entries.forEach((e) => {
        const li = document.createElement('li');
        const ip = e.detail && e.detail.ip ? ' · ' + e.detail.ip : '';
        li.innerHTML = `<span>${escapeHtml(e.action)}</span><span class="nf-muted">${escapeHtml(e.targetType || '')} ${escapeHtml(e.targetId || '')}${escapeHtml(ip)} · ${fmtDate(e.createdAt)}</span>`;
        ul.appendChild(li);
      });
      list.appendChild(ul);
    }
    $$('[data-audit-view]', main).forEach((btn) => btn.addEventListener('click', () => {
      state.auditView = btn.getAttribute('data-audit-view');
      state.auditPage = 1;
      renderTab();
    }));
    $('#audit-days').addEventListener('change', (e) => { state.auditDays = Number(e.target.value); state.auditPage = 1; renderTab(); });
    $('#audit-export').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=audit'; });
    $('#audit-run').addEventListener('click', () => {
      state.auditQuery = $('#audit-q').value.trim();
      const eventInput = $('#audit-event');
      if (eventInput) state.auditEvent = eventInput.value.trim();
      state.auditPage = 1;
      renderTab();
    });
    $('#audit-prev').addEventListener('click', () => { if (state.auditPage > 1) { state.auditPage -= 1; renderTab(); } });
    $('#audit-next').addEventListener('click', () => { state.auditPage += 1; renderTab(); });
  }

  async function renderSecurity(main) {
    const data = await api('security');
    state.security = data;
    let center = null;
    try {
      center = await api('security-center', {
        category: state.scCategory,
        severity: state.scSeverity,
        q: state.scQuery,
        page: state.scPage,
        limit: 20,
      });
    } catch (_) { center = null; }
    state.securityCenter = center;
    const lock = (center && center.lockdown) || { community: false, posts: false, comments: false, reason: '', active: false };
    const stats = (center && center.stats) || {};
    const severityCounts = stats.bySeverity || {};
    const categoryCounts = stats.byCategory || {};
    const threats = (center && center.threats) || { feeds: [] };
    const limits = (center && center.limits) || {};
    const dbCheck = (center && center.database) || {};
    const restrictions = (center && center.risk) || { active: 0, entries: [] };
    const scEvents = (center && center.events) || [];
    const scTotal = center ? Number(center.total || 0) : 0;
    const scLimit = (center && center.limit) || 20;
    const scPages = Math.max(1, Math.ceil(scTotal / scLimit));
    const scCats = ['community', 'bot', 'api', 'database', 'threat', 'auth', 'system'];
    const scSevs = ['info', 'low', 'medium', 'high', 'critical'];
    const scOption = (value, selected) => '<option value="' + value + '"' + (value === selected ? ' selected' : '') + '>' + value + '</option>';
    const dbBadge = (value) => (value === 'exposed' ? 'nf-badge-removed' : ((value === 'denied' || value === 'restricted') ? 'nf-badge-published' : 'nf-badge-pending'));
    const eventRows = scEvents.length
      ? scEvents.map((event) => '<tr>' +
          '<td class="nf-muted">' + escapeHtml(fmtDate(event.at)) + '</td>' +
          '<td>' + escapeHtml(event.category) + '</td>' +
          '<td class="nf-mono">' + escapeHtml(event.type) + '</td>' +
          '<td><span class="nf-badge nf-sev-' + escapeHtml(event.severity) + '">' + escapeHtml(event.severity) + '</span></td>' +
          '<td>' + escapeHtml(event.action) + '</td>' +
          '<td class="nf-muted">' + escapeHtml(event.detail || '') + (event.ip ? ' <span class="nf-mono">' + escapeHtml(event.ip) + '…</span>' : '') + '</td>' +
        '</tr>').join('')
      : '<tr><td colspan="6" class="nf-muted">' + escapeHtml(t('noData')) + '</td></tr>';
    const feedRows = (threats.feeds || []).map((feed) => '<li><span>' + escapeHtml(feed.id) + '</span><span class="nf-muted">' + fmtNum(feed.count || 0) + ' · ' + (feed.at ? escapeHtml(fmtDate(feed.at)) : escapeHtml(t('never'))) + (feed.error ? ' · ' + escapeHtml(feed.error) : '') + '</span></li>').join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>';
    const restrictionRows = (restrictions.entries || []).filter((entry) => entry.active).map((entry) => '<li><span class="nf-mono">' + escapeHtml(entry.id) + '…</span><span class="nf-muted">' + escapeHtml(entry.level) + ' · ' + fmtNum(entry.score) + (entry.until ? ' · ' + escapeHtml(fmtDate(entry.until)) : '') + '</span></li>').join('') || '<li class="nf-muted">' + escapeHtml(t('riskNone')) + '</li>';
    const dbRows = (dbCheck.tables || []).map((entry) => '<li><span class="nf-mono">' + escapeHtml(entry.table) + '</span><span class="nf-badge ' + dbBadge(entry.state) + '">' + escapeHtml(entry.state) + '</span></li>').join('');
    const words = (data.words || []).join('\n');
    main.innerHTML = `
      <section class="nf-card">
        <h3>${escapeHtml(t('lockdownTitle'))}</h3>
        <p class="nf-muted">${escapeHtml(t('lockdownHint'))}</p>
        <div class="nf-checks">
          <label><input type="checkbox" id="lock-community"${lock.community ? ' checked' : ''}> ${escapeHtml(t('lockCommunity'))}</label>
          <label><input type="checkbox" id="lock-posts"${lock.posts ? ' checked' : ''}> ${escapeHtml(t('lockPosts'))}</label>
          <label><input type="checkbox" id="lock-comments"${lock.comments ? ' checked' : ''}> ${escapeHtml(t('lockComments'))}</label>
        </div>
        <div class="nf-form">
          <input id="lock-reason" maxlength="120" placeholder="${escapeHtml(t('lockReason'))}" value="${escapeHtml(lock.reason || '')}">
          <button class="nf-btn nf-btn-danger" id="lock-save" type="button">${escapeHtml(t('lockdownApply'))}</button>
          <button class="nf-btn" id="lock-restore" type="button">${escapeHtml(t('lockdownRestore'))}</button>
        </div>
        ${lock.active ? '<p class="nf-warn">' + escapeHtml(t('lockdownActive')) + '</p>' : ''}
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('securityCenter'))}</h3>
        <p class="nf-muted">${escapeHtml(t('securityCenterHint'))}</p>
        <div class="nf-stats">
          <div class="nf-stat"><span>${escapeHtml(t('scEvents'))}</span><b>${fmtNum(stats.total || 0)}</b></div>
          <div class="nf-stat"><span>${escapeHtml(t('scLast24'))}</span><b>${fmtNum(stats.last24h || 0)}</b></div>
          <div class="nf-stat"><span>${escapeHtml(t('scHigh'))}</span><b>${fmtNum((severityCounts.high || 0) + (severityCounts.critical || 0))}</b></div>
          <div class="nf-stat"><span>${escapeHtml(t('scActiveRestrictions'))}</span><b>${fmtNum(restrictions.active || 0)}</b></div>
        </div>
        <p class="nf-muted nf-mono">${scCats.map((cat) => escapeHtml(cat) + ' ' + fmtNum(categoryCounts[cat] || 0)).join(' · ')}</p>
        <form id="sc-form" class="nf-form">
          <input id="sc-q" placeholder="${escapeHtml(t('scSearch'))}" value="${escapeHtml(state.scQuery)}">
          <select id="sc-category"><option value="">${escapeHtml(t('scAll'))} (${escapeHtml(t('scCategory'))})</option>${scCats.map((cat) => scOption(cat, state.scCategory)).join('')}</select>
          <select id="sc-severity"><option value="">${escapeHtml(t('scAll'))} (${escapeHtml(t('scSeverity'))})</option>${scSevs.map((sev) => scOption(sev, state.scSeverity)).join('')}</select>
          <button class="nf-btn" type="submit">${escapeHtml(t('scApply'))}</button>
        </form>
        <div class="nf-table-wrap">
          <table class="nf-table">
            <thead><tr><th>${escapeHtml(t('scTime'))}</th><th>${escapeHtml(t('scCategory'))}</th><th>${escapeHtml(t('scType'))}</th><th>${escapeHtml(t('scSeverity'))}</th><th>${escapeHtml(t('scAction'))}</th><th>${escapeHtml(t('scDetail'))}</th></tr></thead>
            <tbody>${eventRows}</tbody>
          </table>
        </div>
        <div class="nf-pager">
          <button type="button" id="sc-prev"${state.scPage <= 1 ? ' disabled' : ''}>‹</button>
          <span>${fmtNum(state.scPage)} / ${fmtNum(scPages)}</span>
          <button type="button" id="sc-next"${state.scPage >= scPages ? ' disabled' : ''}>›</button>
        </div>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('ipHash'))}</h3>
        <p class="nf-mono">${escapeHtml(data.ownIpHash)}…</p>
        <form id="block-form" class="nf-form">
          <input name="ip" placeholder="203.0.113.7" required>
          <input name="label" placeholder="${escapeHtml(t('blockLabel'))}">
          <input name="days" type="number" min="0" value="0" placeholder="${escapeHtml(t('blockDays'))}">
          <button class="nf-btn nf-btn-danger" type="submit">${escapeHtml(t('blockIp'))}</button>
        </form>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('blockedList'))}</h3>
        <ul class="nf-list" id="blocked-list">
          ${(data.blocked || []).map((b) => `<li><span class="nf-mono">${escapeHtml(b.hash)}…</span> <span class="nf-muted">${escapeHtml(b.label || '')}${b.expiresAt ? ' · ' + fmtDate(b.expiresAt) : ' · permanent'}</span> <button class="nf-btn nf-btn-danger" data-hash="${escapeHtml(b.full)}">${escapeHtml(t('unblock'))}</button></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}
        </ul>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('communitySecurity'))}</h3>
        <p class="nf-muted">${escapeHtml(t('communitySecurityHint'))}</p>
        ${(() => {
          const c = data.community || {};
          const p = c.provider || {};
          const tor = p.tor || {};
          const ipapi = p.ipapi || {};
          return `<ul class="nf-list">
            <li>${escapeHtml(t('vpnDetections'))}: <b>${fmtNum(c.vpn || 0)}</b></li>
            <li>${escapeHtml(t('torDetections'))}: <b>${fmtNum(c.tor || 0)}</b></li>
            <li>${escapeHtml(t('proxyDetections'))}: <b>${fmtNum(c.proxy || 0)}</b></li>
            <li>${escapeHtml(t('blockedAttempts'))}: <b>${fmtNum(c.blocked || 0)}</b>${c.lastAt ? ' <span class="nf-muted">· ' + fmtDate(c.lastAt) + (c.lastKind ? ' · ' + escapeHtml(c.lastKind) : '') + '</span>' : ''}</li>
          </ul>
          <p class="nf-muted">${escapeHtml(t('detectionStatus'))}: Tor ${tor.ok ? '✓ ' + fmtNum(tor.count || 0) + ' exits' : '✗'} · ip-api ${ipapi.ok ? '✓' : '✗'}${tor.fetchedAt ? ' · ' + fmtDate(tor.fetchedAt) : ''}</p>`;
        })()}
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('threatTitle'))}</h3>
        <ul class="nf-list">${feedRows}</ul>
        <p class="nf-muted">${escapeHtml(t('threatHint'))}</p>
        <div class="nf-form">
          <button class="nf-btn" id="threat-refresh" type="button">${escapeHtml(t('threatRefresh'))}</button>
          <button class="nf-btn" id="risk-clear" type="button">${escapeHtml(t('riskClear'))}</button>
        </div>
        <h4 style="margin:6px 0 0;font-size:13px">${escapeHtml(t('riskActive'))}</h4>
        <ul class="nf-list">${restrictionRows}</ul>
        <h4 style="margin:6px 0 0;font-size:13px">${escapeHtml(t('dbSecurity'))}</h4>
        <p class="nf-muted">${escapeHtml(dbCheck.message || '')}</p>
        ${dbRows ? '<ul class="nf-list">' + dbRows + '</ul>' : ''}
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('limitsTitle'))}</h3>
        <p class="nf-muted">${escapeHtml(t('limitsHint'))}</p>
        <div class="nf-form">
          <label>${escapeHtml(t('limitPosts'))} <input id="lim-post" type="number" min="1" max="1000" value="${escapeHtml((limits.post || {}).max || 5)}"></label>
          <label>${escapeHtml(t('limitComments'))} <input id="lim-comment" type="number" min="1" max="1000" value="${escapeHtml((limits.comment || {}).max || 12)}"></label>
          <label>${escapeHtml(t('limitVotes'))} <input id="lim-vote" type="number" min="1" max="1000" value="${escapeHtml((limits.vote || {}).max || 60)}"></label>
          <button class="nf-btn nf-btn-primary" id="limits-save" type="button">${escapeHtml(t('save'))}</button>
        </div>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('bannedWords'))}</h3>
        <p class="nf-muted">${escapeHtml(t('bannedWordsHint'))}</p>
        <textarea id="words-input" rows="6">${escapeHtml(words)}</textarea>
        <button class="nf-btn nf-btn-primary" id="words-save">${escapeHtml(t('saveWords'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('sessions'))}</h3>
        <ul class="nf-list">
          ${(data.sessions || []).map((s) => `<li><span class="nf-mono">${escapeHtml(s.ip)}… ${escapeHtml(s.agent)}…</span> <span class="nf-muted">${fmtDate(s.createdAt)}${s.current ? ' · you' : ''}</span></li>`).join('') || '<li class="nf-muted">' + escapeHtml(t('noData')) + '</li>'}
        </ul>
        <button class="nf-btn" id="revoke-others">${escapeHtml(t('revokeOthers'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('lockout'))}</h3>
        <p>${escapeHtml(t('lockout'))}: ${data.lockout.blocked ? 'BLOCKED' : fmtNum(data.lockout.failures) + ' / ' + data.lockout.max}</p>
        <button class="nf-btn" id="unlock">${escapeHtml(t('unlock'))}</button>
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('recovery'))}</h3>
        <p class="nf-muted">${escapeHtml(t('recoveryHint'))}</p>
        <p class="nf-muted">${t('recoveryCode')}: ${data.recoveryConfigured ? '✓' : '—'}</p>
        <button class="nf-btn" id="issue-recovery">${escapeHtml(t('issueRecovery'))}</button>
      </section>`;

    $('#block-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('block', null, { ip: fd.get('ip'), label: fd.get('label'), days: Number(fd.get('days') || 0) }, 'POST');
        notify('OK', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
    $$('#blocked-list button[data-hash]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try { await api('unblock', null, { hash: btn.getAttribute('data-hash') }, 'POST'); await renderTab(); }
        catch (err) { notify(err.message, 'error'); }
      });
    });
    $('#words-save').addEventListener('click', async () => {
      const hu = state.lang === 'hu';
      const words = $('#words-input').value.split(/[\n,]+/).map((w) => w.trim()).filter(Boolean);
      try {
        const saved = await api('words', null, { words }, 'POST');
        const count = Array.isArray(saved.words) ? saved.words.length : words.length;
        notify(hu ? 'Mentve: ' + count + ' tiltott szó.' : 'Saved: ' + count + ' banned words.', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
    $('#revoke-others').addEventListener('click', async () => {
      try { await api('sessions', null, { op: 'revoke-others' }, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#unlock').addEventListener('click', async () => {
      try { await api('unlock', null, {}, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#issue-recovery').addEventListener('click', async () => {
      try {
        const data = await api('recovery', null, {}, 'POST');
        if (data.recoveryCode) showRecoveryCode(data.recoveryCode);
      } catch (err) { notify(err.message, 'error'); }
    });

    $('#lock-save').addEventListener('click', async () => {
      try {
        await api('lockdown', null, {
          community: $('#lock-community').checked,
          posts: $('#lock-posts').checked,
          comments: $('#lock-comments').checked,
          reason: $('#lock-reason').value,
        }, 'POST');
        notify('OK', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
    $('#lock-restore').addEventListener('click', async () => {
      try {
        await api('lockdown', null, { community: false, posts: false, comments: false, reason: '' }, 'POST');
        notify('OK', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
    $('#sc-form').addEventListener('submit', (e) => {
      e.preventDefault();
      state.scQuery = $('#sc-q').value.trim();
      state.scCategory = $('#sc-category').value;
      state.scSeverity = $('#sc-severity').value;
      state.scPage = 1;
      renderTab();
    });
    $('#sc-prev').addEventListener('click', () => { if (state.scPage > 1) { state.scPage -= 1; renderTab(); } });
    $('#sc-next').addEventListener('click', () => { if (state.scPage < scPages) { state.scPage += 1; renderTab(); } });
    $('#threat-refresh').addEventListener('click', async () => {
      try { await api('threats', null, { op: 'refresh' }, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#risk-clear').addEventListener('click', async () => {
      try { await api('risk', null, { op: 'clear' }, 'POST'); notify('OK', 'info'); await renderTab(); }
      catch (err) { notify(err.message, 'error'); }
    });
    $('#limits-save').addEventListener('click', async () => {
      try {
        await api('limits', null, {
          limits: {
            post: { max: Number($('#lim-post').value) },
            comment: { max: Number($('#lim-comment').value) },
            vote: { max: Number($('#lim-vote').value) },
          },
        }, 'POST');
        notify('OK', 'info');
        await renderTab();
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  function fmtBytes(bytes) {
    const value = Number(bytes || 0);
    if (!value) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
    return (Math.round((value / Math.pow(1024, i)) * 10) / 10) + ' ' + units[i];
  }

  async function renderSettings(main) {
    let health = null;
    let system = null;
    try { const r = await fetch('/api/health', { cache: 'no-store' }); health = await r.json(); } catch (_) { health = null; }
    try { system = await api('system'); } catch (_) { system = null; }
    const hu = state.lang === 'hu';
    const dbState = system && system.database ? system.database.state : 'unknown';
    const rows = system ? [
      [hu ? 'Adatbázis' : 'Database', dbState === 'ok' ? '✓ ok' : dbState + (system.database.message ? ' — ' + system.database.message : '')],
      [hu ? 'Válaszidő' : 'Response time', system.database.latencyMs == null ? '—' : system.database.latencyMs + ' ms'],
      [hu ? 'Posztok' : 'Posts', fmtNum(system.tables.posts)],
      [hu ? 'Kommentek' : 'Comments', fmtNum(system.tables.comments)],
      [hu ? 'Jelentések' : 'Reports', fmtNum(system.tables.reports)],
      [hu ? 'Tárolt fájlok' : 'Stored files', system.storage.exists === false ? (hu ? 'a bucket nem létezik' : 'bucket missing') : fmtNum(system.storage.files) + ' · ' + fmtBytes(system.storage.bytes)],
      [hu ? 'Bucket' : 'Bucket', system.storage.bucket || '—'],
      [hu ? 'Állapotellenőrzés' : 'Health check', health ? String(health.status || 'ok') : '—'],
    ] : [];
    main.innerHTML = `
      <section class="nf-card">
        <h3>${escapeHtml(t('changePassword'))}</h3>
        <form id="password-form" class="nf-form nf-form-col">
          <input name="current" type="password" placeholder="${escapeHtml(t('currentPassword'))}" required>
          <input name="next" type="password" placeholder="${escapeHtml(t('newPassword'))}" required>
          <button class="nf-btn nf-btn-primary" type="submit">${escapeHtml(t('changePassword'))}</button>
        </form>
        <p class="nf-muted" style="margin:10px 0 0;font-size:11px">${hu ? 'Legalább 10 karakter, betűvel és számmal.' : 'At least 10 characters, with a letter and a number.'}</p>
      </section>
      <section class="nf-card">
        <div class="nf-card-head"><h3>${escapeHtml(t('system'))}</h3><button class="nf-btn" id="system-refresh">${hu ? 'Frissítés' : 'Refresh'}</button></div>
        ${rows.length ? `<ul class="nf-list">${rows.map(([label, value]) => `<li><span>${escapeHtml(label)}</span><span class="nf-muted">${escapeHtml(value)}</span></li>`).join('')}</ul>` : `<p class="nf-muted">${escapeHtml(t('noData'))}</p>`}
        ${system ? `<p class="nf-muted" style="margin:0;font-size:11px">${hu ? 'Ellenőrizve' : 'Checked'}: ${fmtDate(system.checkedAt)}</p>` : ''}
      </section>
      <section class="nf-card">
        <h3>${escapeHtml(t('export'))}</h3>
        <div class="nf-actions">
          <button class="nf-btn" id="ex-posts">${escapeHtml(t('exportPosts'))}</button>
          <button class="nf-btn" id="ex-comments">${escapeHtml(t('exportComments'))}</button>
          <button class="nf-btn" id="ex-reports">${escapeHtml(t('exportReports'))}</button>
          <button class="nf-btn" id="ex-visits">${escapeHtml(t('exportVisits'))}</button>
          <button class="nf-btn" id="ex-daily">${hu ? 'Napi statisztika' : 'Daily stats'}</button>
          <button class="nf-btn" id="ex-audit">${hu ? 'Napló' : 'Audit log'}</button>
        </div>
      </section>`;
    $('#password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const hu = state.lang === 'hu';
      try {
        await api('password', null, { current: fd.get('current'), next: fd.get('next') }, 'POST');
        e.target.reset();
        notify(hu ? 'Jelszó módosítva.' : 'Password changed.', 'info');
      } catch (err) {
        notify(err.status === 401
          ? (hu ? 'A jelenlegi jelszó nem megfelelő.' : 'The current password is wrong.')
          : err.status === 400
            ? (hu ? 'Az új jelszó legalább 10 karakter, és tartalmazzon betűt és számot.' : 'The new password must be at least 10 characters and contain a letter and a number.')
            : err.message, 'error');
      }
    });
    $('#system-refresh').addEventListener('click', () => renderTab());
    $('#ex-posts').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=posts'; });
    $('#ex-comments').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=comments'; });
    $('#ex-reports').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=reports'; });
    $('#ex-visits').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=visits'; });
    $('#ex-daily').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=daily'; });
    $('#ex-audit').addEventListener('click', () => { window.location.href = '/api/admin?action=export&kind=audit'; });
  }

  boot().catch((err) => {
    document.body.innerHTML = `<p class="nf-error">${escapeHtml(err.message || 'Boot failed')}</p>`;
  });
})();
