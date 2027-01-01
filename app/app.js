/* Femme Digital CMS — admin app (login, sites, visual editor, agency admin). */

/* ======================= helpers ======================= */
const $ = (s, r = document) => r.querySelector(s);
const root = $('#app');

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  (function add(c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) return c.forEach(add);
    e.append(c.nodeType ? c : document.createTextNode(c));
  })(kids);
  return e;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let toastTimer;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), err ? 6000 : 3500);
}

async function api(method, path, body) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'fd' },
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) {
    const err = new Error((data && data.error) || 'שגיאה ' + r.status);
    err.status = r.status;
    if (r.status === 401 && path !== '/login') { me = null; location.hash = '#/login'; }
    throw err;
  }
  return data;
}

const doodle = (name, cls) => h('img', { src: `brand/${name}.png`, alt: '', class: cls, 'aria-hidden': 'true' });

/* ======================= state & router ======================= */
let me = null;       // {user, sites}
let dirtyGuard = null;   // reserved

async function loadMe() { me = await api('GET', '/me'); return me; }

let navSeq = 0;
async function go() {
  const mine = ++navSeq;
  dirtyGuard = null;
  root.className = '';
  try { await loadMe(); } catch (e) { if (!me) throw e; }   // fresh on every navigation (sites/clients may have changed in the admin screen)
  if (mine !== navSeq) return;   // a newer navigation started meanwhile; let it render
  const route = location.hash.replace(/^#\/?/, '');
  if (!me.user) return viewLogin();
  if (route.startsWith('site/')) return viewEditor(route.slice(5));
  if (route === 'admin' && me.user.role === 'owner') return viewAdmin();
  return viewDashboard();
}
window.addEventListener('hashchange', go);

function shell(content, { editor } = {}) {
  root.replaceChildren(
    h('div', { class: editor ? 'ed' : 'shell', id: 'shell' },
      content));
}
function topbar(extra) {
  return h('header', { class: 'top' },
    h('img', { class: 'brand', src: 'brand/logo-new-sm.webp', alt: 'Femme Digital', onclick: () => { location.hash = '#/'; } }),
    extra,
    h('span', { class: 'spacer' }),
    me.user.role === 'owner' && h('nav', { class: 'topnav' },
      h('a', { class: 'btn ghost small', href: '#/', 'aria-current': location.hash.replace(/^#\/?/, '') === '' ? 'page' : null }, 'האתרים שלי'),
      h('a', { class: 'btn ghost small', href: '#/admin', 'aria-current': location.hash.replace(/^#\/?/, '') === 'admin' && sessionStorage.getItem('adm-tab') !== 'leads' ? 'page' : null, onclick: () => { if (sessionStorage.getItem('adm-tab') === 'leads') sessionStorage.setItem('adm-tab', 'sites'); } }, 'ניהול לקוחות ואתרים'),
      h('a', { class: 'btn ghost small', href: '#/admin', 'aria-current': location.hash.replace(/^#\/?/, '') === 'admin' && sessionStorage.getItem('adm-tab') === 'leads' ? 'page' : null, onclick: (e) => { sessionStorage.setItem('adm-tab', 'leads'); if (location.hash.replace(/^#\/?/, '') === 'admin') { e.preventDefault(); go(); } } }, 'לידים')),
    h('span', { class: 'who' }, me.user.name),
    h('button', { class: 'btn ghost small', onclick: logout }, 'יציאה'));
}
async function logout() {
  await api('POST', '/logout');
  me = null; location.hash = '#/login'; go();
}

/* ======================= login ======================= */
function viewLogin() {
  const err = h('p', { class: 'error', hidden: true });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true; btn.textContent = 'בבדיקה…';
      try {
        await api('POST', '/login', { username: $('#u').value, password: $('#p').value });
        await loadMe();
        location.hash = '#/';
        go();
      } catch (x) {
        err.textContent = x.message; err.hidden = false;
        btn.disabled = false; btn.textContent = 'כניסה';
      }
    },
  },
  h('h1', {}, 'היכנסו ', h('span', { class: 'hl' }, 'לניהול האתר')),
  h('p', { class: 'muted' }, 'עריכת טקסטים, תמונות, צבעים ופונטים – בלי לגעת בקוד.'),
  h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם משתמש'),
    h('input', { id: 'u', type: 'text', autocomplete: 'username', required: true, dir: 'ltr' })),
  h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'סיסמה'),
    h('input', { id: 'p', type: 'password', autocomplete: 'current-password', required: true, dir: 'ltr' })),
  err,
  h('button', { class: 'btn primary', type: 'submit' }, 'כניסה'));

  root.replaceChildren(h('main', { class: 'login' },
    h('a', { class: 'back-site', href: 'femme.html' }, 'בחזרה לאתר הראשי ←'),
    h('section', { class: 'login-form' }, form),
    h('section', { class: 'login-art' },
      h('div', { class: 'art-card' },
        doodle('butterfly-cream', 'doodle d1'), doodle('sparkles-cream', 'doodle d2'), doodle('flower-cream', 'doodle d3'), doodle('heart-cream', 'doodle d4'),
        h('img', { class: 'logo', src: 'brand/logo-new.webp', alt: 'Femme Digital – נוכחות דיגיטלית מלאה ברגש וסטייל' })))));
  setTimeout(() => $('#u') && $('#u').focus(), 50);
}

/* ======================= dashboard ======================= */
function viewDashboard() {
  const sites = me.sites;
  shell([
    topbar(),
    h('main', { class: 'page' },
      doodle('sparkles', 'deco'),
      h('h1', {}, 'שלום ', h('span', { class: 'hl' }, me.user.name)),
      h('p', { class: 'sub' }, sites.length ? 'בחרו אתר לעריכה.' : ''),
      sites.length
        ? h('div', { class: 'grid' }, sites.map((s) => h('article', { class: 'card' },
          h('h3', {}, s.name),
          h('div', { class: 'url' }, s.url.replace(/^https?:\/\//, '')),
          h('div', { class: 'row' },
            h('a', { class: 'btn primary', href: '#/site/' + s.id }, 'עריכת האתר'),
            h('a', { class: 'btn mint', href: s.url, target: '_blank', rel: 'noopener' }, 'צפייה באתר ↗')))))
        : h('div', { class: 'empty' }, h('h3', {}, 'עדיין לא חוברו אתרים'),
          h('p', {}, me.user.role === 'owner' ? 'הוסיפו אתר ראשון במסך הניהול.' : 'הסוכנות תחבר את האתר שלכם בקרוב.'),
          me.user.role === 'owner' && h('a', { class: 'btn primary', href: '#/admin' }, 'למסך הניהול'))),
  ]);
  const deco = $('.deco'); if (deco) Object.assign(deco.style, { width: '70px', top: '34px', left: '40px' });
}

/* ======================= agency admin ======================= */
async function viewAdmin() {
  let tab = sessionStorage.getItem('adm-tab') || 'sites';
  let state;
  const refresh = async () => { state = await api('GET', '/admin/state'); draw(); };
  const content = h('div');
  const origin = location.origin;

  const randPw = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

  function siteForm(site) {
    const isNew = !site;
    const f = site || { id: '', name: '', repo: '', branch: 'main', url: '', pages: ['index.html'], root: '' };
    const val = (id) => $('#' + id, form).value.trim();
    const form = h('div', { class: 'formcard' },
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם האתר / הלקוח'), h('input', { id: 'sf-name', type: 'text', value: f.name })),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'מזהה (אנגלית קטנה)'), h('input', { id: 'sf-id', type: 'text', value: f.id, dir: 'ltr', disabled: !isNew })),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'ריפו ב-GitHub'), h('input', { id: 'sf-repo', type: 'text', value: f.repo, dir: 'ltr', placeholder: 'owner/name' })),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'ענף'), h('input', { id: 'sf-branch', type: 'text', value: f.branch, dir: 'ltr' })),
      h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'כתובת האתר המפורסם'), h('input', { id: 'sf-url', type: 'text', value: f.url, dir: 'ltr', placeholder: 'https://www.client.co.il/' }),
        h('span', { class: 'help' }, 'הדומיין של הלקוח כפי שמוגדר ב-GitHub Pages (או כתובת github.io).')),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'עמודים (מופרדים בפסיק)'), h('input', { id: 'sf-pages', type: 'text', value: f.pages.join(', '), dir: 'ltr' })),
      h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'עמודי תקנון – עריכת טקסט בלבד (מופרדים בפסיק)'), h('input', { id: 'sf-textonly', type: 'text', value: (f.textOnly || []).join(', '), dir: 'ltr', placeholder: 'terms.html, privacy.html' }),
        h('span', { class: 'help' }, 'בעמודים האלה הלקוח יכול לשנות רק טקסט – בלי צבעים, פונטים, מבנה, תמונות וקישורים. גם עותקים שלהם נעולים. את (בעלת הסוכנות) עדיין יכולה לערוך הכול.')),
      h('label', { class: 'field full', style: 'flex-direction:row;align-items:center;gap:10px' }, h('input', { id: 'sf-chat', type: 'checkbox', checked: !!f.chat, style: 'width:auto' }), h('span', { class: 'lbl', style: 'margin:0' }, 'צ\'אט עריכה פעיל באתר הזה'),
        h('span', { class: 'help' }, 'הלקוח יכול לבקש שינויים בכתיבה. דורש מפתח Claude בשרת.')),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'תיקיית שורש בריפו (אם יש)'), h('input', { id: 'sf-root', type: 'text', value: f.root || '', dir: 'ltr', placeholder: 'ריק = שורש הריפו' })),
      h('div', { class: 'full', style: 'display:flex;gap:10px' },
        h('button', { class: 'btn primary', onclick: async () => {
          const body = { id: val('sf-id'), name: val('sf-name'), repo: val('sf-repo'), branch: val('sf-branch') || 'main', url: val('sf-url'),
            pages: val('sf-pages').split(',').map((x) => x.trim()).filter(Boolean), root: val('sf-root'),
            textOnly: val('sf-textonly').split(',').map((x) => x.trim()).filter(Boolean), chat: $('#sf-chat').checked };
          try { await api(isNew ? 'POST' : 'PUT', '/admin/sites' + (isNew ? '' : '/' + f.id), body); toast('נשמר'); showForm = null; await refresh(); }
          catch (e) { toast(e.message, true); }
        } }, isNew ? 'הוספת אתר' : 'שמירה'),
        h('button', { class: 'btn ghost', onclick: () => { showForm = null; draw(); } }, 'ביטול')));
    return form;
  }

  /* Domain wizard: enter domain → DNS records to copy → "check" moves it forward step by step. */
  function domainPanel(site) {
    const box = h('div', { class: 'formcard' });
    let pollTimer;
    let st = { domain: site.domain || null };
    const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast('הועתק'); } catch { /* ignore */ } };
    const STEPS = [['dns', 'הגדרת רשומות DNS'], ['cert', 'GitHub מנפיק תעודת HTTPS'], ['live', 'הדומיין באוויר']];
    /* Paid hosting: move the site from GitHub Pages to Cloudflare Pages. */
    function hostingBlock() {
      const hb = h('div', { class: 'full', style: 'border-top:1px solid var(--line);padding-top:14px;margin-top:6px' });
      const HS = { building: 'Cloudflare בונה את האתר…', dns: 'ממתינים שה-DNS יצביע ל-Cloudflare', live: 'האתר מתארח ב-Cloudflare ✔' };
      const draw2 = (r) => {
        const hst = (r && r.status) || (site.hosting && site.hosting.status);
        hb.replaceChildren(h('h4', {}, 'אחסון בתשלום (Cloudflare)'));
        if (!hst) hb.append(h('p', { class: 'muted' }, 'האתר כרגע ב-GitHub Pages (חינם). ללקוח שמשלם על אחסון – אפשר להעביר ל-Cloudflare Pages.'));
        else hb.append(h('div', {}, HS[hst] || hst));
        if (r && r.error) hb.append(h('div', { style: 'color:var(--red)' }, r.error));
        if (hst === 'dns' && r && r.records) hb.append(h('div', {}, h('p', { class: 'muted' }, 'שנו אצל הרשם את הרשומה:'),
          h('div', { dir: 'ltr' }, r.records.map((x) => `${x.type}  ${x.name}  →  ${x.value}`).join('\n')), h('p', { class: 'muted' }, r.note), autoDnsBtn()));
        const run = async (ev) => {
          const b = ev.currentTarget; b.disabled = true; b.textContent = 'עובד…';
          try { const x = await api('POST', `/admin/sites/${site.id}/host`); site.hosting = x.hosting; draw2(x); if (x.status === 'live') await refresh(); }
          catch (e) { toast(e.message, true); b.disabled = false; b.textContent = hst ? 'בדיקה' : 'העברה ל-Cloudflare'; }
        };
        if (hst !== 'live') hb.append(h('button', { class: 'btn mint', onclick: run }, hst ? 'בדיקה' : 'העברה ל-Cloudflare'));
        if (hst) hb.append(h('button', { class: 'btn danger', style: 'margin-inline-start:8px', onclick: async () => {
          if (!confirm('להחזיר את האתר ל-GitHub Pages? יהיה צורך להחזיר את רשומות ה-DNS של GitHub.')) return;
          try { const x = await api('DELETE', `/admin/sites/${site.id}/host`); delete site.hosting; toast('הוחזר ל-GitHub Pages. עדכנו את ה-DNS לפי האשף.'); await refresh(); draw2(); }
          catch (e) { toast(e.message, true); }
        } }, 'החזרה ל-GitHub Pages'));
      };
      draw2();
      return hb;
    }
    const autoDnsBtn = () => h('button', { class: 'btn small', title: 'יוצר את הרשומות בחשבון ה-Cloudflare שלכם (הדומיין חייב להיות שם)', onclick: async (ev) => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = 'מגדיר…';
      try {
        const r = await api('POST', `/admin/sites/${site.id}/dns`);
        const n = r.changes.filter((c) => c.action !== 'kept').length;
        toast(n ? `הוגדרו ${n} שינויים ב-DNS (${r.zone}). לחצו "בדיקה" בעוד רגע.` : 'ה-DNS כבר מוגדר נכון.');
      } catch (e) { toast(e.message, true); }
      b.disabled = false; b.textContent = 'הגדרת DNS אוטומטית ב-Cloudflare';
    } }, 'הגדרת DNS אוטומטית ב-Cloudflare');
    function paint(res) {
      box.replaceChildren(h('div', { class: 'full' }, h('h3', {}, 'חיבור דומיין – ' + site.name)));
      const d = st.domain;
      if (!d) {
        box.append(h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'הדומיין שהלקוח רכש'),
          h('input', { id: 'dm-name', type: 'text', dir: 'ltr', placeholder: 'www.client.co.il' }),
          h('span', { class: 'help' }, 'אפשר דומיין ראשי (client.co.il) או תת-דומיין (www.client.co.il). הרכישה עצמה אצל רשם הדומיינים.')),
          h('div', { class: 'full', style: 'display:flex;gap:10px' },
            h('button', { class: 'btn primary', onclick: async () => {
              try { await api('POST', `/admin/sites/${site.id}/domain`, { domain: $('#dm-name', box).value }); await refresh(); } catch (e) { toast(e.message, true); }
            } }, 'המשך'),
            h('button', { class: 'btn ghost', onclick: () => { showForm = null; draw(); } }, 'סגירה')));
        return;
      }
      if (!st.records) { box.append(h('div', { class: 'full muted' }, 'טוען…')); return; }   // the records arrive from the server a moment after the panel opens
      const status = (res && res.status) || d.status;
      const idx = Math.max(0, STEPS.findIndex((x) => x[0] === status));
      box.append(h('div', { class: 'full', dir: 'ltr', style: 'font-weight:700' }, d.name),
        h('div', { class: 'full chips' }, STEPS.map((x, i) => h('span', { style: 'padding:4px 10px;border-radius:99px;background:' + (i < idx || status === 'live' ? 'var(--mint)' : i === idx ? 'var(--peach)' : 'transparent') }, (i + 1) + '. ' + x[1]))));
      if (status !== 'live') {
        box.append(h('div', { class: 'full' }, h('p', { class: 'muted' }, 'אצל רשם הדומיין (או ב-DNS שלו) מגדירים את הרשומות הבאות:'),
          h('table', { dir: 'ltr', class: 'dnstable' }, h('tbody', {}, st.records.map((r) => h('tr', {},
            h('td', {}, r.type), h('td', {}, r.name), h('td', {}, r.value), h('td', { class: 'muted' }, r.optional ? 'מומלץ' : ''),
            h('td', {}, h('button', { class: 'btn small', onclick: () => copy(r.value) }, 'העתקה')))))),
          autoDnsBtn(),
          h('p', { class: 'muted' }, 'עדכון DNS יכול לקחת מכמה דקות ועד כמה שעות. אם הדומיין ב-Cloudflare – כבו את הענן הכתום (DNS only).')));
      }
      if (res && res.dns && !res.dns.ok) box.append(h('div', { class: 'full', style: 'color:var(--red)' }, res.dns.hint));
      if (res && res.error) box.append(h('div', { class: 'full', style: 'color:var(--red)' }, res.error));
      if (status === 'cert') {
        box.append(h('div', { class: 'full muted' }, 'ה-DNS תקין והדומיין הוגדר ב-GitHub. התעודה מונפקת בדרך כלל תוך דקות עד שעה, ואז ה-HTTPS מופעל אוטומטית. הדף בודק לבד כל חצי דקה כל עוד הוא פתוח.'));
        clearTimeout(pollTimer);
        pollTimer = setTimeout(async () => {
          if (!box.isConnected) return;
          try { const r = await api('POST', `/admin/sites/${site.id}/domain/check`); st = r; paint(r); if (r.status === 'live') await refresh(); } catch { /* try again next round */ }
        }, 30000);
      }
      if (status === 'live') box.append(h('div', { class: 'full' }, 'הדומיין פעיל ✔  ', h('a', { href: 'https://' + d.name + '/', target: '_blank', rel: 'noopener', dir: 'ltr' }, 'https://' + d.name + '/')));
      if (status !== 'live') box.append(h('div', { class: 'full', style: 'display:flex;gap:8px;align-items:center' },
        h('input', { id: 'dm-change', type: 'text', dir: 'ltr', placeholder: 'להחלפת הדומיין: www.other.co.il', style: 'flex:1' }),
        h('button', { class: 'btn small', onclick: async () => {
          try { await api('POST', `/admin/sites/${site.id}/domain`, { domain: $('#dm-change', box).value }); await refresh(); }
          catch (e) { toast(e.message, true); }
        } }, 'החלפה')));
      box.append(hostingBlock());
      box.append(h('div', { class: 'full', style: 'display:flex;gap:10px' },
        h('button', { class: status === 'live' ? 'btn small' : 'btn primary', onclick: async (ev) => {
          const b = ev.currentTarget; b.disabled = true; b.textContent = 'בודק…';
          try { const r = await api('POST', `/admin/sites/${site.id}/domain/check`); st = r; paint(r); if (r.status === 'live') await refresh(true); }
          catch (e) { toast(e.message, true); b.disabled = false; b.textContent = 'בדיקה'; }
        } }, 'בדיקה'),
        h('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('לנתק את הדומיין מהאתר?')) return;
          try { await api('DELETE', `/admin/sites/${site.id}/domain`); await refresh(); } catch (e) { toast(e.message, true); }
        } }, 'ניתוק דומיין'),
        h('button', { class: 'btn ghost', onclick: () => { showForm = null; draw(); } }, 'סגירה')));
    }
    if (site.domain) api('POST', `/admin/sites/${site.id}/domain`, { domain: site.domain.name }).then((r) => { st = r; paint(); }, (e) => { toast(e.message, true); showForm = null; draw(); });
    paint();
    return box;
  }

  function userForm(user) {
    const isNew = !user;
    const f = user || { username: '', name: '', sites: [] };
    const form = h('div', { class: 'formcard' },
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם הלקוח'), h('input', { id: 'uf-name', type: 'text', value: f.name })),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם משתמש'), h('input', { id: 'uf-user', type: 'text', value: f.username, dir: 'ltr', disabled: !isNew })),
      h('label', { class: 'field full' }, h('span', { class: 'lbl' }, isNew ? 'סיסמה (לפחות 8 תווים)' : 'סיסמה חדשה (השאירו ריק כדי לא לשנות)'),
        h('div', { style: 'display:flex;gap:8px' }, h('input', { id: 'uf-pass', type: 'text', dir: 'ltr', value: isNew ? randPw() : '' }),
          h('button', { class: 'btn small', onclick: () => { $('#uf-pass', form).value = randPw(); } }, 'יצירת סיסמה'))),
      h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'אתרים שהלקוח יכול לערוך'),
        h('div', { class: 'chips' }, state.sites.length ? state.sites.map((s) => h('label', {},
          h('input', { type: 'checkbox', value: s.id, checked: f.sites.includes(s.id) }), s.name)) : h('span', { class: 'muted' }, 'עוד לא הוגדרו אתרים'))),
      h('div', { class: 'full', style: 'display:flex;gap:10px' },
        h('button', { class: 'btn primary', onclick: async () => {
          const sites = [...form.querySelectorAll('.chips input:checked')].map((i) => i.value);
          const password = $('#uf-pass', form).value;
          const body = { name: $('#uf-name', form).value.trim(), username: $('#uf-user', form).value.trim(), sites, password };
          try {
            await api(isNew ? 'POST' : 'PUT', '/admin/users' + (isNew ? '' : '/' + f.username), body);
            showForm = null;
            creds = password ? { name: body.name, username: body.username || f.username, password } : null;
            await refresh();
          } catch (e) { toast(e.message, true); }
        } }, isNew ? 'יצירת לקוח' : 'שמירה'),
        h('button', { class: 'btn ghost', onclick: () => { showForm = null; draw(); } }, 'ביטול')));
    return form;
  }

  let showForm = null;   // {type:'site'|'user', item}
  let creds = null;

  let orders = null;
  async function loadOrders() { try { orders = (await api('GET', '/admin/domain-orders')).orders; } catch (e) { toast(e.message, true); orders = []; } draw(); }
  function ordersView() {
    if (orders === null) { loadOrders(); return h('p', { class: 'muted' }, 'טוען הזמנות…'); }
    const labels = { new: 'חדשה, מחכה לתשלום', paid: 'שולמה, מחכה לרישום', registered: 'נרשם ✓', cancelled: 'בוטלה' };
    const act = async (o, action, extra, okMsg) => {
      try { await api('POST', `/admin/domain-orders/${o.id}/${action}`, extra || {}); if (okMsg) toast(okMsg); await loadOrders(); }
      catch (e) {
        if (action === 'register' && /עלה מ/.test(e.message) && confirm(e.message + '\n\nלרשום בכל זאת במחיר החדש?')) return act(o, action, { force: true }, okMsg);
        toast(e.message, true); await loadOrders();
      }
    };
    if (!orders.length) return h('div', { class: 'empty' }, h('p', {}, 'עוד אין הזמנות דומיינים. הן יופיעו כאן כשלקוחות יזמינו מדף הדומיינים.'), h('a', { class: 'btn', href: 'domains.html', target: '_blank' }, 'פתיחת דף הדומיינים'));
    return h('div', { class: 'list' }, orders.map((o) => h('div', { class: 'item', style: 'flex-wrap:wrap' },
      h('div', { class: 'grow' },
        h('div', { class: 't', dir: 'ltr', style: 'text-align:right' }, o.domain, o.premium ? ' (פרימיום)' : ''),
        h('div', { class: 's' }, `${o.name} · ${o.phone}${o.email ? ' · ' + o.email : ''}`),
        h('div', { class: 's' }, `${o.ils} ₪ ללקוח · $${o.usd} ל-Cloudflare · הזמנה ${o.id} · ${new Date(o.created).toLocaleString('he-IL')}`),
        h('div', { class: 's' }, h('b', {}, labels[o.status] || o.status), o.manual ? ' (ידני)' : '', o.lastError ? h('span', { style: 'color:#a03030' }, '  ·  שגיאה: ' + o.lastError) : '')),
      h('a', { class: 'btn small mint', target: '_blank', rel: 'noopener', href: 'https://wa.me/' + o.phone.replace(/^0/, '972').replace(/\D/g, '') + '?text=' + encodeURIComponent(`שלום ${o.name}, לגבי הדומיין ${o.domain}: מחיר ${o.ils} ₪ לשנה.`) }, 'וואטסאפ ללקוח'),
      o.status === 'new' && h('button', { class: 'btn small primary', onclick: () => act(o, 'paid', null, 'סומן כשולם') }, 'סימון כשולם'),
      o.status === 'paid' && h('button', { class: 'btn small primary', onclick: async (ev) => { if (!confirm(`לרשום את ${o.domain} בחשבון Cloudflare?\nהחיוב יהיה בכרטיס שמוגדר שם (כ-$${o.usd}).`)) return; ev.currentTarget.disabled = true; await act(o, 'register', null, 'הדומיין נרשם'); } }, 'רישום ב-Cloudflare'),
      (o.status === 'new' || o.status === 'paid') && h('button', { class: 'btn small', title: 'כשרשמתם ידנית בחשבון Cloudflare', onclick: () => act(o, 'manual', null, 'סומן כנרשם') }, 'נרשם ידנית'),
      o.status !== 'registered' && o.status !== 'cancelled' && h('button', { class: 'btn small danger', onclick: () => confirm('לבטל את ההזמנה?') && act(o, 'cancel') }, 'ביטול'),
      (o.status === 'registered' || o.status === 'cancelled') && h('button', { class: 'btn small', onclick: () => confirm('למחוק מהרשימה?') && act(o, 'delete') }, 'מחיקה'))));
  }

  /* ---- leads from the landing-page questionnaire ---- */
  let leads = null, brevoOn = false, lflt = 'all', lq = '';
  const LST = [['new', 'חדש'], ['contacted', 'נוצר קשר'], ['scheduled', 'נקבעה שיחה'], ['done', 'השיחה התקיימה'], ['client', 'לקוחה'], ['lost', 'לא רלוונטי']];
  async function loadLeads() { try { const r = await api('GET', '/admin/leads'); leads = r.leads; brevoOn = r.brevo; } catch (e) { toast(e.message, true); leads = []; } draw(); }
  const waLink = (p) => { let d = String(p).replace(/\D/g, ''); if (d[0] === '0') d = '972' + d.slice(1); return 'https://wa.me/' + d; };
  function leadsView() {
    if (leads === null) { loadLeads(); return h('p', { class: 'muted' }, 'טוען לידים…'); }
    const shown = leads.filter((l) => (lflt === 'all' || l.status === lflt) && (!lq || JSON.stringify(l).toLowerCase().includes(lq)));
    const cnt = (k) => k === 'all' ? leads.length : leads.filter((l) => l.status === k).length;
    const upd = async (l, patch) => { try { const r = await api('PUT', '/admin/leads/' + l.id, patch); Object.assign(l, r.lead); } catch (e) { toast(e.message, true); } };
    const search = h('input', { type: 'search', placeholder: 'חיפוש לפי שם, טלפון, אימייל או תוכן…', value: lq, style: 'width:100%;margin:10px 0 14px' });
    search.addEventListener('input', () => { lq = search.value.trim().toLowerCase(); const p = search.selectionStart; draw(); const n = $('#lead-q'); if (n) { n.focus(); n.setSelectionRange(p, p); } });
    search.id = 'lead-q';
    return h('div', {},
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px' },
        h('a', { class: 'btn ghost small', href: '/api/admin/leads.csv' }, 'הורדת CSV (לייבוא ל-Brevo)'),
        brevoOn ? h('button', { class: 'btn mint small', onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; try { const r = await api('POST', '/admin/leads/brevo'); toast(`נשלחו ל-Brevo: ${r.sent}` + (r.failed ? `, נכשלו: ${r.failed}` : '')); await loadLeads(); } catch (e) { toast(e.message, true); b.disabled = false; } } }, 'סנכרון ל-Brevo') : h('span', { class: 'muted' }, 'Brevo עוד לא מחובר (צריך להגדיר BREVO_API_KEY ב-GitHub)')),
      h('div', { class: 'lead-flt' }, [['all', 'הכל']].concat(LST).map(([k, t]) => h('button', { class: 'btn small ' + (lflt === k ? 'primary' : 'ghost'), onclick: () => { lflt = k; draw(); } }, `${t} (${cnt(k)})`))),
      search,
      !shown.length ? h('p', { class: 'muted' }, 'אין לידים להצגה.') : null,
      ...shown.map((l) => h('div', { class: 'card lead-card' + (l.status === 'new' ? ' is-new' : '') },
        h('div', { style: 'display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center' }, h('strong', {}, l.name + (l.page === 'makeabiz' ? ' · Make a Biz' : '') + (l.brevo ? ' · ב-Brevo' : '')), h('span', { class: 'muted' }, new Date(l.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }))),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0' },
          h('a', { class: 'btn primary small', href: waLink(l.phone), target: '_blank', rel: 'noopener' }, 'וואטסאפ'),
          h('a', { class: 'btn ghost small', href: 'tel:' + l.phone, dir: 'ltr' }, l.phone),
          h('a', { class: 'btn ghost small', href: 'mailto:' + l.email, dir: 'ltr' }, l.email)),
        h('dl', { class: 'lead-dl' }, ...[['העסק', l.biz], ['איפה היא היום', l.stage], ['מה חסר לה', l.need], ['החלום', l.goal], ['מסגרת חודשית', l.budget], ['מתי להתחיל', l.ready], ['זמנים נוחים', l.time || 'גמיש']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v || '')])),
        h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' },
          h('select', { onchange: (e) => upd(l, { status: e.target.value }).then(draw) }, ...LST.map(([k, t]) => h('option', { value: k, selected: l.status === k }, t))),
          h('button', { class: 'btn ghost small', onclick: async () => { if (!confirm('למחוק את הליד הזה לגמרי?')) return; try { await api('DELETE', '/admin/leads/' + l.id); leads = leads.filter((x) => x.id !== l.id); draw(); } catch (e) { toast(e.message, true); } } }, 'מחיקה')),
        h('textarea', { placeholder: 'הערות פנימיות…', style: 'width:100%;min-height:60px;margin-top:10px', onchange: (e) => upd(l, { notes: e.target.value }) }, l.notes || ''))));
  }

  function draw() {
    sessionStorage.setItem('adm-tab', tab);
    const tabs = h('div', { class: 'tabs' },
      h('button', { 'aria-selected': tab === 'sites', onclick: () => { tab = 'sites'; showForm = null; draw(); } }, 'אתרים'),
      h('button', { 'aria-selected': tab === 'users', onclick: () => { tab = 'users'; showForm = null; draw(); } }, 'לקוחות'),
      h('button', { 'aria-selected': tab === 'domains', onclick: async () => { tab = 'domains'; showForm = null; draw(); await loadOrders(); } }, 'הזמנות דומיינים'),
      h('button', { 'aria-selected': tab === 'leads', onclick: async () => { tab = 'leads'; showForm = null; draw(); await loadLeads(); } }, 'לידים' + (leads && leads.some((l) => l.status === 'new') ? ` (${leads.filter((l) => l.status === 'new').length} חדשים)` : '')));
    const body = [];

    if (tab === 'leads') {
      body.push(leadsView());
    } else if (tab === 'domains') {
      body.push(ordersView());
    } else if (tab === 'sites') {
      body.push(h('div', { style: 'margin-bottom:16px;display:flex;gap:10px;flex-wrap:wrap' }, h('button', { class: 'btn primary', onclick: () => { showForm = { type: 'site' }; draw(); } }, '＋ הוספת אתר'),
        state.sites.length ? h('button', { class: 'btn mint', title: 'מעדכן את ערכת העריכה בכל האתרים, אחד אחרי השני', onclick: async (ev) => {
          const b = ev.currentTarget; b.disabled = true; const bad = [];
          for (let i = 0; i < state.sites.length; i++) {
            b.textContent = `מעדכן ${i + 1}/${state.sites.length}…`;
            try { await api('POST', `/admin/sites/${state.sites[i].id}/connect`); } catch (e) { bad.push(state.sites[i].name + ': ' + e.message); }
          }
          b.disabled = false; b.textContent = 'חיבור מחדש של כל האתרים';
          bad.length ? toast('לא הצליח: ' + bad.join(' | '), true) : toast('כל האתרים עודכנו. ייקח כדקה עד שהשינוי יתפרסם.');
        } }, 'חיבור מחדש של כל האתרים') : null));
      if (showForm && showForm.type === 'site') body.push(siteForm(showForm.item));
      if (showForm && showForm.type === 'domain') body.push(domainPanel(state.sites.find((x) => x.id === showForm.item.id) || showForm.item));
      body.push(h('div', { class: 'list' }, state.sites.map((s) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 't' }, s.name), h('div', { class: 's' }, s.url + '  ·  ' + s.repo)),
        h('button', { class: 'btn small mint', title: 'מוסיף לאתר את ערכת העריכה (פעם אחת)', onclick: async (ev) => {
          const b = ev.currentTarget; b.disabled = true; b.textContent = 'מחבר…';
          try { await api('POST', `/admin/sites/${s.id}/connect`); toast('האתר חובר למערכת העריכה. ייקח כדקה עד שהשינוי יתפרסם.'); }
          catch (e) { toast(e.message, true); }
          b.disabled = false; b.textContent = 'חיבור לעריכה';
        } }, 'חיבור לעריכה'),
        h('button', { class: 'btn small', onclick: () => { showForm = { type: 'domain', item: s }; draw(); scrollTo(0, 0); } }, !s.domain ? 'דומיין' : s.domain.status === 'live' ? 'דומיין ✔' : 'דומיין (בהגדרה)'),
        h('a', { class: 'btn small', href: '#/site/' + s.id }, 'פתיחה'),
        h('button', { class: 'btn small', onclick: () => { showForm = { type: 'site', item: s }; draw(); scrollTo(0, 0); } }, 'עריכה'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!confirm(`למחוק את "${s.name}" מהמערכת?\n(האתר עצמו ב-GitHub לא נמחק)`)) return;
          try { await api('DELETE', '/admin/sites/' + s.id); await refresh(); } catch (e) { toast(e.message, true); }
        } }, 'מחיקה')))));
      if (!state.sites.length) body.push(h('div', { class: 'empty' }, h('p', {}, 'עוד אין אתרים. הוסיפו אתר, לחצו "חיבור לעריכה", ואז צרו לקוח.')));
    } else {
      body.push(h('div', { style: 'margin-bottom:16px' }, h('button', { class: 'btn primary', onclick: () => { showForm = { type: 'user' }; creds = null; draw(); } }, '＋ לקוח חדש')));
      if (creds) {
        const text = `שלום ${creds.name} 👋\nהנה הכניסה לעריכת האתר שלך:\n${origin}\nשם משתמש: ${creds.username}\nסיסמה: ${creds.password}`;
        body.push(h('div', { class: 'formcard' }, h('div', { class: 'full' }, h('h3', {}, 'פרטי הכניסה מוכנים לשליחה'),
          h('p', { class: 'muted' }, 'הסיסמה מוצגת רק עכשיו – העתיקו ושלחו ללקוח.'), h('div', { class: 'creds' }, text),
          h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn mint', onclick: async () => { await navigator.clipboard.writeText(text); toast('הועתק'); } }, 'העתקה')))));
      }
      if (showForm && showForm.type === 'user') body.push(userForm(showForm.item));
      body.push(h('div', { class: 'list' }, state.users.map((u) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 't' }, u.name), h('div', { class: 's' }, u.username + '  ·  ' + (u.sites.length ? u.sites.join(', ') : 'ללא אתרים'))),
        h('button', { class: 'btn small', onclick: () => { showForm = { type: 'user', item: u }; creds = null; draw(); scrollTo(0, 0); } }, 'עריכה / סיסמה'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!confirm(`למחוק את ${u.name}? הגישה תיחסם מיד.`)) return;
          try { await api('DELETE', '/admin/users/' + u.username); await refresh(); } catch (e) { toast(e.message, true); }
        } }, 'מחיקה')))));
      if (!state.users.length) body.push(h('div', { class: 'empty' }, h('p', {}, 'עוד אין לקוחות.')));
    }
    content.replaceChildren(h('h1', {}, 'ניהול ', h('span', { class: 'hl' }, 'לקוחות ואתרים')),
      h('p', { class: 'sub' }, 'כאן מגדירים אתרים, מחברים אותם לעריכה ויוצרים כניסה ללקוחות.'), tabs, ...body);
  }

  shell([topbar(), h('main', { class: 'page' }, doodle('rocket', 'deco'), content)]);
  Object.assign($('.deco').style, { width: '64px', top: '30px', left: '40px' });
  try { await refresh(); } catch (e) { toast(e.message, true); }
}

/* ======================= visual editor ======================= */
const FONTS = [
  // Hebrew-capable
  'Heebo', 'Assistant', 'Rubik', 'Alef', 'Secular One', 'Varela Round', 'Frank Ruhl Libre', 'David Libre', 'Suez One', 'Karantina',
  'Miriam Libre', 'Noto Sans Hebrew', 'Noto Serif Hebrew', 'Open Sans', 'Amatic SC', 'Bellefair', 'Playpen Sans Hebrew', 'Tinos', 'Arimo', 'Gveret Levin',
  // Latin
  'Poppins', 'Montserrat', 'Roboto', 'Lato', 'Inter', 'Nunito', 'Raleway', 'Oswald', 'Playfair Display', 'Merriweather', 'Lora', 'DM Sans',
  'Work Sans', 'Cormorant Garamond', 'Bebas Neue', 'Pacifico', 'Dancing Script', 'Quicksand', 'Josefin Sans', 'Libre Baskerville',
];

async function resolveFont(family) {
  const fam = family.trim().replace(/\s+/g, ' ');
  if (!/^[A-Za-z0-9 ]{1,60}$/.test(fam)) return { error: 'שם פונט לא תקין (אנגלית בלבד, כפי שמופיע ב-Google Fonts).' };
  const q = fam.replace(/ /g, '+');
  const variants = [':wght@300;400;500;600;700;800', ':wght@400;700', ''];
  let network = false;
  for (const v of variants) {
    const url = `https://fonts.googleapis.com/css2?family=${q}${v}&display=swap`;
    try {
      const r = await fetch(url);
      if (r.ok) return { family: fam, url, hebrew: /\/\*\s*hebrew\s*\*\//.test(await r.text()) };
    } catch { network = true; break; }
  }
  if (network) return { family: fam, url: `https://fonts.googleapis.com/css2?family=${q}${variants[1]}&display=swap`, unverified: true };
  return { error: `הפונט "${fam}" לא נמצא ב-Google Fonts.` };
}
function previewFont(f) {
  const id = 'pf-' + f.family.replace(/\W/g, '_');
  if (!document.getElementById(id)) document.head.append(h('link', { id, rel: 'stylesheet', href: f.url }));
}

function slug(name) { return name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'img'; }

async function processImage(file) {
  if (!/^image\//.test(file.type)) throw new Error('הקובץ שנבחר אינו תמונה.');
  if (file.size > 30e6) throw new Error('התמונה גדולה מדי (מעל 30MB).');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('לא ניתן לקרוא את התמונה. השתמשו בקובץ JPG או PNG.'); }
  const sc = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc);
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
  let png = false;
  if (file.type === 'image/png') {
    const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
    for (let i = 3; i < px.length; i += 4 * 17) if (px[i] < 250) { png = true; break; }
  }
  if (!png) { const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height; const c2 = t.getContext('2d'); c2.fillStyle = '#fff'; c2.fillRect(0, 0, t.width, t.height); c2.drawImage(cv, 0, 0); ctx.drawImage(t, 0, 0); }
  const dataUrl = cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86);
  const path = `cms/uploads/${Date.now().toString(36)}-${slug(file.name)}.${png ? 'png' : 'jpg'}`;
  return { path, dataUrl, base64: dataUrl.split(',')[1], uploaded: false };
}
const DOC_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip'];
const MAX_DOC = 10 * 1024 * 1024;

async function processDocument(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!DOC_EXT.includes(ext)) throw new Error('סוג הקובץ לא נתמך. אפשר: PDF, Word, Excel, PowerPoint או ZIP.');
  if (file.size > MAX_DOC) throw new Error('הקובץ גדול מדי (עד 10MB). אפשר לדחוס אותו או להעלות אותו לשירות אחסון ולהדביק קישור.');
  const base64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  const name = file.name.replace(/\.[^.]+$/, '');
  return { path: `cms/uploads/${Date.now().toString(36)}-${slug(file.name)}.${ext}`, base64, dataUrl: null, uploaded: false, name };
}

const MAX_VIDEO = 12 * 1024 * 1024;
async function processVideo(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!['mp4', 'webm'].includes(ext)) throw new Error('אפשר להעלות סרטון בפורמט MP4 או WebM.');
  if (file.size > MAX_VIDEO) throw new Error('הסרטון גדול מדי (עד 12MB). אפשר לדחוס אותו, או להעלות ליוטיוב ולשלוח קישור.');
  const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });
  const mime = ext === 'webm' ? 'video/webm' : 'video/mp4';
  return { path: `cms/uploads/${Date.now().toString(36)}-${slug(file.name)}.${ext}`, dataUrl: dataUrl.replace(/^data:[^;]*;/, `data:${mime};`), base64: dataUrl.split(',')[1], uploaded: false, name: file.name };
}

// YouTube / Vimeo links in any common form -> {provider, vid}; anything else is refused.
function parseVideoUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
  const seg = u.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = seg[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') || (['embed', 'shorts', 'live', 'v'].includes(seg[0]) ? seg[1] : null);
  if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) return { provider: 'youtube', vid: id };
  let vid = null;
  if (host === 'vimeo.com') vid = seg.find((x) => /^\d{5,12}$/.test(x));
  else if (host === 'player.vimeo.com' && seg[0] === 'video') vid = seg[1];
  if (vid && /^\d{5,12}$/.test(vid)) return { provider: 'vimeo', vid };
  return null;
}
const videoUrlOf = (v) => (v.provider === 'vimeo' ? `https://vimeo.com/${v.vid}` : `https://www.youtube.com/watch?v=${v.vid}`);

const pickFile = (accept = 'image/*') => new Promise((res) => {
  const i = h('input', { type: 'file', accept });
  i.addEventListener('change', () => res(i.files[0] || null));
  i.click();
});

async function viewEditor(siteId) {
  const site = me.sites.find((s) => s.id === siteId);
  if (!site) { toast('האתר לא נמצא', true); location.hash = '#/'; return; }
  const siteOrigin = new URL(site.url).origin;

  const E = {
    site, edits: null, loaded: '', baseSha: null, pending: new Map(), undo: [], redo: [], lastPush: 0,
    page: site.pages[0], palette: [], origFonts: {}, unit: null, tab: 'sel', ready: false, device: 'desktop', liveToken: 0,
    sections: [], kitVersion: 0, optional: [], todo: 0, nav: [], titles: {}, ptab: 'pages',
    chat: { msgs: [], busy: false, remaining: null, files: [] },
  };

  let data;
  try { data = await api('GET', `/sites/${siteId}/edits`); } catch (e) { toast(e.message, true); location.hash = '#/'; return; }
  E.edits = data.edits; E.baseSha = data.sha; E.loaded = JSON.stringify(E.edits);

  const locked = () => me.user.role !== 'owner' && (site.textOnly || []).includes(E.page);   // text-only page (e.g. terms)
  const pageLabel = (f) => ((site.copies || []).find((c) => c.file === f) || {}).title || (E.nav.find((n) => n.file === f) || {}).label || E.titles[f] || f;

  /* ---- state helpers ---- */
  const els = () => ((E.edits.pages[E.page] ||= { els: {} }).els);
  const layoutOps = () => ((E.edits.pages[E.page] ||= { els: {} }).layout ||= []);
  const specOf = (key) => els()[key] || {};
  const isDirty = () => JSON.stringify(E.edits) !== E.loaded;

  // Snapshots are taken only when something really changed; typing bursts coalesce into one step.
  function record(before, force) {
    const now = Date.now();
    if (force || now - E.lastPush > 800) { E.undo.push(before); if (E.undo.length > 60) E.undo.shift(); E.redo = []; }
    E.lastPush = now;
  }
  function cleanup() {
    for (const [k, s] of Object.entries(els())) {
      if (s.n && !Object.keys(s.n).length) delete s.n;
      if (!Object.keys(s).length) delete els()[k];
    }
    const pg = E.edits.pages[E.page];
    if (pg && pg.layout && !pg.layout.length) delete pg.layout;
  }
  function mutate(fn, opts = {}) {
    const before = JSON.stringify(E.edits);
    fn();
    cleanup();
    if (JSON.stringify(E.edits) === before) return;
    record(before, opts.force);
    changed(opts);
  }
  function setSpec(key, patch, opts = {}) {
    mutate(() => {
      const s = { ...(els()[key] || {}) };
      for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete s[k]; else s[k] = v; }
      els()[key] = s;
    }, opts);
  }
  function setNode(key, idx, text) {
    mutate(() => { const s = { ...(els()[key] || {}) }; s.n = { ...(s.n || {}), [idx]: text }; els()[key] = s; });
  }
  function setGlobal(fn) { mutate(() => fn((E.edits.global ||= {})), { force: true }); }

  /* ---- structure: move / duplicate / hide / delete a copy ---- */
  const frameSend = (msg) => { const f = $('#frame'); if (f && f.contentWindow) f.contentWindow.postMessage(msg, siteOrigin); };
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const waiters = new Map();   // reqId -> resolve, for answers from the site frame

  function moveEl(key, dir) {
    mutate(() => {
      const ops = layoutOps();
      const last = ops[ops.length - 1];
      if (last && last.op === 'move' && last.key === key && last.dir === -dir) ops.pop();   // up then down cancels out
      else ops.push({ op: 'move', key, dir });
    }, { force: true });
  }
  function toggleHide(key) {
    mutate(() => {
      const ops = layoutOps();
      const i = ops.findIndex((o) => o.op === 'hide' && o.key === key);
      if (i >= 0) ops.splice(i, 1); else ops.push({ op: 'hide', key });
    }, { force: true });
  }
  const DEL_KIT = 17;
  const FREE_KIT = 20;  // free move and column dividers need kit 20
  const NAV_KIT = 19;   // site menu (any item: rename / hide / reorder), drag an element, search settings need kit 19
  // Delete for good (not just hide): the element is removed from the site when published. Ctrl+Z / the chat's undo bring it back before publishing.
  function removeEl(key) {
    mutate(() => {
      const ops = layoutOps();
      for (let i = ops.length - 1; i >= 0; i--) if (ops[i].op === 'hide' && ops[i].key === key) ops.splice(i, 1);
      if (!ops.some((o) => o.op === 'remove' && o.key === key)) ops.push({ op: 'remove', key });
    }, { force: true });
  }
  function confirmRemove(key, label) {
    if (E.kitVersion < DEL_KIT) { toast('מחיקה מלאה תעבוד אחרי עדכון ערכת העריכה באתר. בינתיים אפשר להסתיר.', true); return; }
    if (!confirm((label ? `למחוק את "${label}" לגמרי מהאתר?` : 'למחוק את האלמנט לגמרי מהאתר?') + '\nאפשר לבטל עם Ctrl+Z עד הפרסום.')) return;
    removeEl(key); E.unit = null; renderInsp();
  }
  async function duplicateEl(key, { newText } = {}) {
    const id = newId();
    mutate(() => { layoutOps().push({ op: 'dup', src: key, id }); }, { force: true });
    // Ask the site which element in the copy corresponds to which original, then copy the existing edits over
    // so the copy starts out looking exactly like the original and can be edited independently.
    sendToFrame();
    const reqId = Math.random();
    const answer = new Promise((res) => { waiters.set(reqId, res); setTimeout(() => res(null), 2500); });
    await sleep(120);
    frameSend({ type: 'cms-subtree-map', src: key, id, reqId });
    const map = await answer;
    mutate(() => {
      const cur = els();
      for (const [from, to] of (map ? map.pairs : [])) if (cur[from] && from !== to) cur[to] = JSON.parse(JSON.stringify(cur[from]));
      if (newText != null) cur['@' + id] = { ...(cur['@' + id] || {}), t: newText };
    }, { force: true });
    sendToFrame();
    await sleep(120);
    frameSend({ type: 'cms-select-key', key: '@' + id });
    return id;
  }
  // Add a new element (image, button, video, file, text, heading, divider) right after `afterKey`.
  let dropBefore = false;   // set by drag & drop: the next added element goes before (not after) the given block
  async function addElement(afterKey, type, { p, spec } = {}) {
    const id = newId();
    const before = dropBefore; dropBefore = false;
    mutate(() => {
      layoutOps().push({ op: 'add', after: afterKey, id, type, ...(before ? { before: true } : {}), ...(p ? { p } : {}) });
      if (spec) els()['@' + id] = spec;
    }, { force: true });
    sendToFrame();
    await sleep(150);
    frameSend({ type: 'cms-select-key', key: '@' + id });
    return id;
  }
  /* WhatsApp contact button: the owner picks the number, the pre-written message and the button text; the button opens a chat with that text ready to send */
  function waNumber(raw) {
    let d = String(raw || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('0')) d = '972' + d.slice(1);
    return /^\d{9,15}$/.test(d) ? d : null;
  }
  function askWhatsapp() {
    return new Promise((resolve) => {
      const num = h('input', { type: 'tel', dir: 'ltr', placeholder: '050-1234567', inputmode: 'tel' });
      const msg = h('textarea', { rows: 3, placeholder: 'שלום, אשמח לשמוע פרטים על…' }); msg.value = 'שלום, הגעתי מהאתר ואשמח לשמוע פרטים';
      const label = h('input', { type: 'text', value: 'שלחו לנו הודעה בוואטסאפ' });
      const err = h('p', { class: 'error', hidden: true });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      const dlg = h('dialog', {}, h('h2', {}, 'כפתור וואטסאפ'),
        h('p', { class: 'muted' }, 'לחיצה על הכפתור פותחת שיחה אליכם בוואטסאפ, עם ההודעה שתכתבו כאן כבר מוכנה לשליחה.'),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'מספר הוואטסאפ שלכם'), num),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'ההודעה שתופיע ללקוח'), msg),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'הכיתוב על הכפתור'), label), err,
        h('menu', {}, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'ביטול'),
          h('button', { class: 'btn primary', onclick: () => {
            const n = waNumber(num.value);
            if (!n) { err.textContent = 'מספר הטלפון לא תקין. למשל 050-1234567.'; err.hidden = false; return; }
            const text = msg.value.trim().slice(0, 500);
            done({ t: label.value.trim().slice(0, 80) || 'שלחו לנו הודעה בוואטסאפ', href: 'https://wa.me/' + n + (text ? '?text=' + encodeURIComponent(text) : '') });
          } }, 'הוספה')));
      dlg.addEventListener('cancel', () => done(null));
      document.body.append(dlg); dlg.showModal(); num.focus();
    });
  }

  function askVideoUrl() {
    return new Promise((resolve) => {
      const input = h('input', { type: 'text', dir: 'ltr', placeholder: 'https://www.youtube.com/watch?v=…' });
      const err = h('p', { class: 'error', hidden: true });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      const dlg = h('dialog', {}, h('h2', {}, 'הוספת סרטון'),
        h('p', { class: 'muted' }, 'הדביקו קישור לסרטון מ-YouTube או מ-Vimeo.'), input, err,
        h('menu', {}, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'ביטול'),
          h('button', { class: 'btn primary', onclick: () => {
            const v = parseVideoUrl(input.value);
            if (!v) { err.textContent = 'הקישור לא תקין. אפשר רק YouTube או Vimeo.'; err.hidden = false; return; }
            done(v);
          } }, 'הוספה')));
      dlg.addEventListener('cancel', () => done(null));
      document.body.append(dlg); dlg.showModal(); input.focus();
    });
  }
  // Removing a copy / an added element = removing its op, plus everything that referred to it (nested copies, edits, moves).
  function deleteCopy(id) {
    mutate(() => {
      const gone = new Set([id]);
      const ops = layoutOps();
      const copyOf = (k) => { const m = /^@([a-z0-9]+)/.exec(k || ''); return m ? m[1] : null; };
      const inGone = (k) => gone.has(copyOf(k));
      const creates = (o) => o.op === 'dup' || o.op === 'add';
      let grew = true;
      while (grew) {
        grew = false;
        for (const o of ops) if (creates(o) && !gone.has(o.id) && inGone(o.src || o.after)) { gone.add(o.id); grew = true; }
      }
      const pg = E.edits.pages[E.page];
      pg.layout = ops.filter((o) => !(creates(o) && gone.has(o.id)) && !inGone(o.key));
      for (const k of Object.keys(pg.els)) if (inGone(k)) delete pg.els[k];
    }, { force: true });
    E.unit = null;
    frameSend({ type: 'cms-deselect' });
    renderInsp();
  }

  let sendTimer;
  function sendToFrame() {
    const f = $('#frame');
    if (!E.ready || !f || !f.contentWindow) return;
    const assets = {};
    E.pending.forEach((v, k) => { if (v.dataUrl) assets[k] = v.dataUrl; });
    f.contentWindow.postMessage({ type: 'cms-edits', edits: E.edits, assets }, siteOrigin);
  }
  function changed(opts = {}) {
    refreshChip();
    paintPanel();
    if (!opts.live) { clearTimeout(sendTimer); sendTimer = setTimeout(sendToFrame, 60); }
  }

  function undo() { if (!E.undo.length) return; E.redo.push(JSON.stringify(E.edits)); E.edits = JSON.parse(E.undo.pop()); afterTimeTravel(); }
  function redo() { if (!E.redo.length) return; E.undo.push(JSON.stringify(E.edits)); E.edits = JSON.parse(E.redo.pop()); afterTimeTravel(); }
  function afterTimeTravel() { changed(); renderInsp(); }

  /* ---- chip / publish ---- */
  const CHIP = { clean: 'אין שינויים', dirty: 'יש שינויים שלא פורסמו', publishing: 'מפרסם… האתר יתעדכן בעוד כדקה', live: 'האתר מעודכן ✓', slow: 'פורסם – העדכון מתעכב, רעננו בעוד רגע', error: 'הפרסום נכשל' };
  function setChip(s) { const c = $('#chip'); if (c) { c.dataset.s = s === 'slow' ? 'live' : s; c.textContent = CHIP[s]; } }
  function refreshChip() {
    const d = isDirty();
    const pb = $('#publish'); if (pb) pb.disabled = !d;
    const ub = $('#undo'); if (ub) ub.disabled = !E.undo.length;
    const rb = $('#redo'); if (rb) rb.disabled = !E.redo.length;
    const c = $('#chip');
    if (d) setChip('dirty'); else if (c && c.dataset.s === 'dirty') setChip('clean');
  }
  const leave = () => { if (!isDirty() || confirm('יש שינויים שלא פורסמו. לעזוב בכל זאת?')) location.hash = '#/'; };
  window.onbeforeunload = () => (isDirty() ? true : undefined);

  async function publish() {
    if (!isDirty()) return;
    if (E.todo > 0 && !confirm(`נשארו ${E.todo} טקסטים לדוגמה בקטעים שהוספתם ("החליפו אותי"). לפרסם בכל זאת?`)) return;
    const btn = $('#publish'); btn.disabled = true; btn.textContent = 'מפרסם…';
    const snapshot = clone(E.edits), snapJson = JSON.stringify(snapshot);
    const used = JSON.stringify(snapshot);
    const images = [...E.pending].filter(([path, v]) => !v.uploaded && used.includes(`"${path}"`)).map(([path, v]) => ({ path, base64: v.base64 }));
    try {
      let res;
      try { res = await api('PUT', `/sites/${siteId}/edits`, { edits: snapshot, baseSha: E.baseSha, images }); }
      catch (e) {
        if (e.status !== 409 || !confirm(e.message + '\nלפרסם בכל זאת ולדרוס את העדכון שלהם?')) throw e;
        res = await api('PUT', `/sites/${siteId}/edits`, { edits: snapshot, baseSha: E.baseSha, images, force: true });
      }
      E.baseSha = res.sha; E.loaded = snapJson;
      const published = res.edits || snapshot;
      E.pending.forEach((v, k) => { if (images.some((i) => i.path === k)) v.uploaded = true; });
      refreshChip();
      toast('נשמר! האתר מתעדכן – בדרך כלל תוך דקה.');
      waitLive(published);
    } catch (e) { setChip('error'); toast(e.message, true); }
    btn.textContent = 'פרסום באתר'; btn.disabled = !isDirty();
  }
  // Key order must not matter: the server rebuilds the document field by field.
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  async function waitLive(published) {
    const token = ++E.liveToken;
    setChip('publishing');
    const expected = JSON.stringify(canon(published));
    for (let i = 0; i < 45; i++) {
      await sleep(i < 3 ? 4000 : 8000);
      if (token !== E.liveToken) return;
      try {
        const r = await fetch(new URL('cms/edits.json', site.url).href + '?_=' + Date.now(), { cache: 'no-store' });
        if (r.ok && JSON.stringify(canon(await r.json())) === expected) { if (!isDirty()) setChip('live'); return; }
      } catch { /* keep polling */ }
    }
    if (token === E.liveToken && !isDirty()) setChip('slow');
  }

  async function showHistory() {
    const list = h('ul', { class: 'history' }, h('li', {}, 'טוען…'));
    const dlg = h('dialog', {}, h('h2', {}, 'גרסאות קודמות'),
      h('p', { class: 'muted' }, 'טעינה של גרסה תכניס אותה לעורך. היא לא תפורסם עד שתלחצו "פרסום באתר".'), list,
      h('menu', {}, h('button', { class: 'btn', onclick: () => dlg.close() }, 'סגירה')));
    document.body.append(dlg); dlg.showModal(); dlg.addEventListener('close', () => dlg.remove());
    try {
      const { commits } = await api('GET', `/sites/${siteId}/history`);
      list.replaceChildren(...(commits.length ? commits.map((c, i) => h('li', {},
        h('div', {}, new Date(c.date).toLocaleString('he-IL', { dateStyle: 'medium', timeStyle: 'short' }) + (i === 0 ? ' · הנוכחית' : ''), h('small', {}, c.message)),
        i > 0 && h('button', { class: 'btn small', onclick: async () => {
          if (isDirty() && !confirm('השינויים הנוכחיים שלא פורסמו יוחלפו. להמשיך?')) return;
          try { const v = await api('GET', `/sites/${siteId}/version/${c.sha}`); const before = JSON.stringify(E.edits); E.edits = v.edits; record(before, true); dlg.close(); changed(); renderInsp(); toast('הגרסה נטענה. לחצו "פרסום באתר" כדי להחזיר אותה.'); }
          catch (e) { toast(e.message, true); }
        } }, 'טעינה'))) : [h('li', {}, 'אין עדיין גרסאות קודמות.')]));
    } catch (e) { list.replaceChildren(h('li', { class: 'error' }, e.message)); }
  }

  /* ---- inspector ---- */
  const insp = h('div', { class: 'insp-body' });
  const tabsEl = h('div', { class: 'insp-tabs' });

  function setTab(t) { E.tab = t; renderInsp(); }

  function colorField(label, current, isSet, onSet, onReset) {
    const input = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(current || '') ? current : '#ffffff' });
    input.addEventListener('input', () => onSet(input.value));
    return h('div', { class: 'field' }, h('span', { class: 'lbl' }, label),
      h('div', { class: 'colorrow' }, input, h('code', {}, current || 'שקוף'),
        isSet && h('button', { class: 'link', onclick: onReset }, 'איפוס')));
  }

  function fontPicker(label, current, onPick, onReset, hintOriginal) {
    const dl = 'fl-' + Math.random().toString(36).slice(2);
    const input = h('input', { type: 'text', list: dl, dir: 'ltr', placeholder: hintOriginal ? `כרגע: ${hintOriginal}` : 'שם פונט מ-Google Fonts', value: current ? current.family : '' });
    const status = h('div', { class: 'help' });
    const prev = h('div', { class: 'fontprev', hidden: !current }, 'אבגד הוז – The quick brown fox');
    if (current) { previewFont(current); prev.style.fontFamily = `"${current.family}", sans-serif`; }
    let last = current ? current.family : null;   // re-picking the same font (e.g. on blur) must not count as a new edit
    const apply = async () => {
      if (!input.value.trim() || input.value.trim() === last) return;
      status.textContent = 'בבדיקה…';
      const f = await resolveFont(input.value);
      if (f.error) { status.replaceChildren(h('span', { class: 'error' }, f.error)); return; }
      last = f.family;
      previewFont(f); prev.hidden = false; prev.style.fontFamily = `"${f.family}", sans-serif`;
      status.replaceChildren(f.unverified ? h('span', { class: 'badge warn' }, 'לא ניתן לאמת כרגע') : f.hebrew ? h('span', { class: 'badge' }, 'תומך עברית ✓') : h('span', { class: 'badge warn' }, 'ללא עברית – מתאים לטקסט באנגלית'));
      onPick({ family: f.family, url: f.url });
    };
    input.addEventListener('change', apply);
    return h('div', { class: 'field' }, h('span', { class: 'lbl' }, label), input,
      h('datalist', { id: dl }, FONTS.map((f) => h('option', { value: f }))), prev, status,
      current && h('div', {}, h('button', { class: 'link', onclick: onReset }, 'איפוס לפונט המקורי')));
  }

  const NEED_KIT = 2;      // first kit version that supports formatting and structure edits (see kit/cms-kit.js)
  const DRAG_KIT = 12;     // first kit version that supports drag & drop
  const ADD_KIT = 4;       // first kit version that can add elements
  const STYLE_KIT = 5;     // first kit version with boxes, corner radius, borders, shadows and image shapes
  const SPACE_KIT = 7;     // first kit version with text spacing
  const LAYOUT_KIT = 6;    // first kit version with columns, gap, padding and size
  const LATEST_KIT = 20;    // newest kit; older sites keep working, the owner is just offered the update
  const kitTooOld = () => E.ready && E.kitVersion < NEED_KIT;
  const oldKitNote = () => h('p', { class: 'help warnbox' }, 'האפשרות הזו תעבוד אחרי עדכון ערכת העריכה באתר (פעולה חד-פעמית של הסוכנות).');

  function tgBtn(label, title, on, onclick, extraClass) {
    return h('button', { type: 'button', class: 'tg ' + (extraClass || ''), title, 'aria-pressed': !!on, onclick }, label);
  }

  function fmtSection(u, spec) {
    const cur = (k, fallback) => (spec[k] != null ? spec[k] : fallback);
    const fr0 = $('#frame');
    const phone = !!fr0 && fr0.clientWidth < 768;   // phone-sized preview (or a real phone): the size is stored separately
    const sk = phone ? 'fsm' : 'fs';
    const size = cur(sk, u.fs);
    const num = h('input', { type: 'number', min: 8, max: 200, value: size, style: 'width:84px', dir: 'ltr' });
    const range = h('input', { type: 'range', min: 10, max: 120, value: Math.min(120, Math.max(10, size)), style: 'flex:1' });
    const current = () => +num.value || size;
    const setFs = (v) => { v = Math.round(Math.min(200, Math.max(8, +v || current()))); num.value = v; range.value = Math.min(120, Math.max(10, v)); setSpec(u.key, { [sk]: v }); };
    range.addEventListener('input', () => setFs(range.value));
    num.addEventListener('change', () => setFs(num.value));
    const set = (patch) => { setSpec(u.key, patch, { force: true }); renderInsp(); };
    const aligns = [['right', 'ימין', '☰'], ['center', 'מרכז', '≡'], ['left', 'שמאל', '☷']];
    const al = cur('al', u.al);
    return h('div', { class: 'sect' }, h('h4', {}, 'עיצוב טקסט'), kitTooOld() && oldKitNote(),
      h('div', { class: 'field' }, h('span', { class: 'lbl' }, phone ? 'גודל בטלפון (px)' : 'גודל במחשב (px)'),
        h('div', { class: 'colorrow' },
          h('button', { class: 'tg', type: 'button', onclick: () => setFs(current() - 2) }, '−'), range, h('button', { class: 'tg', type: 'button', onclick: () => setFs(current() + 2) }, '+'), num)),
      h('span', { class: 'help' }, phone ? 'זה הגודל בטלפון בלבד. הגודל במחשב נשמר בנפרד: עברו לתצוגת מחשב כדי לשנות אותו.' : 'זה הגודל במחשב. בטלפון הכתב מתכווץ אוטומטית, ואפשר לקבוע לו גודל משלו מתצוגת "נייד" או מהטלפון.'),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'עובי הכתב'),
        h('select', { onchange: (ev) => { const w = +ev.target.value; set({ fw: w, b: w >= 600 }); } },
          [[300, 'דק'], [400, 'רגיל'], [500, 'בינוני'], [600, 'חצי עבה'], [700, 'עבה'], [800, 'עבה מאוד'], [900, 'שחור']].map(([v, l]) => h('option', { value: v, selected: (spec.fw != null ? spec.fw : (cur('b', u.b) ? 700 : 400)) === v }, l)))),
      h('div', { class: 'tgrow' },
        tgBtn('B', 'מודגש', cur('b', u.b), () => set({ b: !cur('b', u.b), fw: undefined }), 'b'),
        tgBtn('I', 'נטוי', cur('i', u.i), () => set({ i: !cur('i', u.i) }), 'i'),
        tgBtn('U', 'קו תחתון', cur('u', u.u), () => set({ u: !cur('u', u.u) }), 'u'),
        tgBtn('S', 'קו חוצה', cur('st', u.st), () => set({ st: !cur('st', u.st) }), 's'),
        h('span', { class: 'sep' }),
        ...aligns.map(([v, t, ic]) => tgBtn(ic, 'יישור ' + t, al === v, () => set({ al: v })))),
      u.kind === 'node' && h('span', { class: 'help' }, 'העיצוב חל על כל הפסקה שהטקסט הזה נמצא בה.'),
      (spec.fs || spec.fsm || spec.fw || spec.b != null || spec.i != null || spec.u != null || spec.st != null || spec.al) &&
        h('div', {}, h('button', { class: 'link', onclick: () => set({ fs: undefined, fsm: undefined, fw: undefined, b: undefined, i: undefined, u: undefined, st: undefined, al: undefined }) }, 'איפוס העיצוב')));
  }

  /* Text spacing: line height, letter spacing, space above and below. */
  function spaceSection(u, spec) {
    const old = E.ready && E.kitVersion < SPACE_KIT;
    const row = (label, key, cur, min, max, step, show, help) => {
      const n = h('input', { type: 'number', min, max, step, value: show(cur), style: 'width:84px', dir: 'ltr', disabled: old });
      const r = h('input', { type: 'range', min, max, step, value: cur, style: 'flex:1', disabled: old });
      const set = (v) => { v = Math.min(max, Math.max(min, Math.round((+v || 0) / step) * step)); n.value = show(v); r.value = v; setSpec(u.key, { [key]: v }); };
      r.addEventListener('input', () => set(r.value));
      n.addEventListener('change', () => set(key === 'lh' ? n.value * 10 : n.value));
      return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), h('div', { style: 'display:flex;gap:10px;align-items:center' }, r, n), help && h('span', { class: 'help' }, help));
    };
    const val = (k, d) => (spec[k] != null ? spec[k] : d);
    return h('div', { class: 'sect' }, h('h4', {}, 'מרווחים'), old && oldKitNote(),
      row('גובה שורה (מרווח בין שורות)', 'lh', val('lh', 16), 10, 30, 1, (v) => (v / 10).toFixed(1), 'ככל שהמספר גבוה יותר השורות רחוקות יותר זו מזו.'),
      row('ריווח בין אותיות (px)', 'ls', val('ls', 0), -2, 12, 1, (v) => v),
      row('מרווח מעל (px)', 'mt', val('mt', 0), 0, 160, 4, (v) => v),
      row('מרווח מתחת (px)', 'mb', val('mb', 0), 0, 160, 4, (v) => v),
      (spec.lh != null || spec.ls != null || spec.mt != null || spec.mb != null) &&
        h('div', {}, h('button', { class: 'link', onclick: () => { setSpec(u.key, { lh: undefined, ls: undefined, mt: undefined, mb: undefined }, { force: true }); renderInsp(); } }, 'איפוס המרווחים')));
  }

  /* Corner radius, shadow and border for boxes / pictures. */
  function boxSection(u, spec) {
    const old = E.ready && E.kitVersion < STYLE_KIT;
    const rad = spec.rad != null ? spec.rad : u.rad;
    const bw = spec.bw != null ? spec.bw : u.bw;
    const radNum = h('input', { type: 'number', min: 0, max: 200, value: rad, style: 'width:84px', dir: 'ltr', disabled: old });
    const radRange = h('input', { type: 'range', min: 0, max: 80, value: Math.min(80, rad), style: 'flex:1', disabled: old });
    const setRad = (v) => { v = Math.round(Math.min(200, Math.max(0, +v || 0))); radNum.value = v; radRange.value = Math.min(80, v); setSpec(u.key, { rad: v }); };
    radRange.addEventListener('input', () => setRad(radRange.value));
    radNum.addEventListener('change', () => setRad(radNum.value));
    const bwNum = h('input', { type: 'number', min: 0, max: 12, value: bw, style: 'width:84px', dir: 'ltr', disabled: old });
    const bwRange = h('input', { type: 'range', min: 0, max: 12, value: bw, style: 'flex:1', disabled: old });
    const setBw = (v) => { v = Math.round(Math.min(12, Math.max(0, +v || 0))); bwNum.value = v; bwRange.value = v; setSpec(u.key, { bw: v }); };
    bwRange.addEventListener('input', () => setBw(bwRange.value));
    bwNum.addEventListener('change', () => setBw(bwNum.value));
    const sh = h('select', { disabled: old, onchange: (ev) => { setSpec(u.key, { sh: +ev.target.value }, { force: true }); } },
      ['ללא צל', 'צל עדין', 'צל בינוני', 'צל חזק'].map((l, i) => h('option', { value: i, selected: (spec.sh || 0) === i }, l)));
    return h('div', { class: 'sect' }, h('h4', {}, 'פינות, מסגרת וצל'), old && oldKitNote(),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'רדיוס הפינות (px)'), h('div', { style: 'display:flex;gap:10px;align-items:center' }, radRange, radNum),
        h('span', { class: 'help' }, '0 = פינות חדות, גבוה = פינות עגולות.')),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'עובי מסגרת (px)'), h('div', { style: 'display:flex;gap:10px;align-items:center' }, bwRange, bwNum)),
      colorField('צבע המסגרת', spec.bc || u.bc, !!spec.bc, (v) => setSpec(u.key, { bc: v }), () => { setSpec(u.key, { bc: undefined }, { force: true }); renderInsp(); }),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'צל'), sh));
  }

  /* Free move: shift the selected element anywhere (it keeps its place in the page's code, only its picture moves), and choose behind / in front. */
  function freeSection(u, spec) {
    const old = E.ready && E.kitVersion < FREE_KIT;
    const step = (key, cur, label) => {
      const n = h('input', { type: 'number', min: -1200, max: 1200, value: cur, style: 'width:84px', dir: 'ltr', disabled: old });
      const r = h('input', { type: 'range', min: -600, max: 600, value: Math.max(-600, Math.min(600, cur)), style: 'flex:1', disabled: old });
      const set = (v) => { v = Math.round(Math.min(1200, Math.max(-1200, +v || 0))); n.value = v; r.value = Math.max(-600, Math.min(600, v)); setSpec(u.key, { [key]: v }); };
      r.addEventListener('input', () => set(r.value)); n.addEventListener('change', () => set(n.value));
      return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), h('div', { style: 'display:flex;gap:10px;align-items:center' }, r, n));
    };
    const zsel = h('select', { disabled: old, onchange: (ev) => setSpec(u.key, { z: +ev.target.value }, { force: true }) },
      [[-1, 'מאחורי האלמנטים האחרים'], [0, 'ברירת מחדל'], [5, 'מלפנים'], [20, 'הכי קדימה']].map(([v, l]) => h('option', { value: v, selected: (spec.z != null ? spec.z : 0) === v }, l)));
    return h('div', { class: 'sect' }, h('h4', {}, 'מיקום חופשי'), old && oldKitNote(),
      h('p', { class: 'help' }, 'גררו את הידית ✣ שמעל האלמנט למקום שבא לכן, או כווננו כאן. האלמנט נשאר במקומו בקוד האתר, רק התמונה שלו זזה, ולכן העיצוב לא נשבר. במסך קטן ההזזה קטנה בהתאמה.'),
      step('dx', spec.dx || 0, 'ימינה / שמאלה'), step('dy', spec.dy || 0, 'למעלה / למטה'),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שכבה'), zsel),
      h('button', { class: 'link', disabled: old, onclick: () => { setSpec(u.key, { dx: undefined, dy: undefined, z: undefined }, { force: true }); renderInsp(); } }, 'החזרה למקום המקורי'));
  }
  /* Columns of a row: presets, add a column, and dragging the red dividers on the page. */
  function colsSection(u, spec) {
    const n = u.cols || 0, old = E.ready && E.kitVersion < FREE_KIT;
    if (n < 2) return null;
    const PRE = { 2: ['50:50', '33:67', '67:33', '25:75', '75:25'], 3: ['33:33:34', '25:50:25', '50:25:25', '25:25:50'], 4: ['25:25:25:25', '40:20:20:20', '20:20:20:40'] }[n] || [];
    const cur = spec.colw || PRE[0];
    const canAdd = n < 4 && u.kids && u.kids.length;
    return h('div', { class: 'sect' }, h('h4', {}, 'רוחב העמודות'), old && oldKitNote(),
      h('p', { class: 'help' }, 'גררו את הפסים האדומים שבין העמודות על הדף, או בחרו חלוקה מוכנה. במסך הטלפון העמודות יורדות אחת מתחת לשנייה.'),
      h('div', { class: 'btnrow' }, PRE.map((c) => h('button', { type: 'button', class: 'tg', 'aria-pressed': cur === c, disabled: old, onclick: () => { setSpec(u.key, { colw: c }, { force: true }); renderInsp(); } }, c.replace(/:/g, ' / ')))),
      h('div', { class: 'btnrow', style: 'margin-top:8px' },
        canAdd && h('button', { type: 'button', class: 'btn small mint', disabled: old, onclick: async () => { await addElement(u.kids[u.kids.length - 1], 'box'); setSpec(u.key, { cols: n + 1, colw: undefined }, { force: true }); renderInsp(); } }, '＋ הוספת עמודה'),
        spec.colw && h('button', { class: 'link', onclick: () => { setSpec(u.key, { colw: undefined }, { force: true }); renderInsp(); } }, 'רוחב שווה לכולן')));
  }

  /* Size and spacing; for a container (a row of boxes) also the number of columns and the gap between its items. */
  function layoutSection(u, spec) {
    const old = E.ready && E.kitVersion < LAYOUT_KIT;
    const num = (label, key, cur, min, max, unit, help) => {
      const n = h('input', { type: 'number', min, max, value: cur, style: 'width:84px', dir: 'ltr', disabled: old });
      const r = h('input', { type: 'range', min, max, value: Math.min(max, Math.max(min, cur)), style: 'flex:1', disabled: old });
      const set = (v) => { v = Math.round(Math.min(max, Math.max(min, +v || 0))); n.value = v; r.value = v; setSpec(u.key, { [key]: v }); };
      r.addEventListener('input', () => set(r.value));
      n.addEventListener('change', () => set(n.value));
      return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label + (unit ? ` (${unit})` : '')), h('div', { style: 'display:flex;gap:10px;align-items:center' }, r, n), help && h('span', { class: 'help' }, help));
    };
    const val = (k, d) => (spec[k] != null ? spec[k] : d);
    const isBox = u.kind === 'box';
    const parts = [];
    if (isBox) {
      const cur = val('cols', u.cols || 0);
      parts.push(h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'חלוקה לעמודות (לאלמנט שמכיל כמה קופסאות)'),
        h('div', { class: 'btnrow' }, [1, 2, 3, 4].map((n) => h('button', { type: 'button', class: 'tg', 'aria-pressed': cur === n, disabled: old, title: n === 1 ? 'עמודה אחת (אחת מתחת לשנייה)' : n + ' עמודות', onclick: () => { setSpec(u.key, { cols: n, colw: undefined }, { force: true }); renderInsp(); } }, String(n)))),
        h('span', { class: 'help' }, 'כדי לחלק כמה קופסאות לשורה: סמנו קופסה, לחצו "בחירת האלמנט שמעל" עד שכל השורה מסומנת, ואז בחרו מספר עמודות. במסך צר הן יורדות לעמודה אחת.')));
      parts.push(num('מרווח בין הפריטים', 'gap', val('gap', u.gap), 0, 120, 'px', 'המרווח בין הקופסאות בתוך השורה.'));
    }
    parts.push(num('רוחב', 'w', val('w', u.w), 10, 100, '% מהמקום שלו'));
    if (isBox) {
      parts.push(num('גובה מינימלי', 'mh', val('mh', u.mh), 0, 800, 'px'));
      parts.push(num('ריפוד פנימי', 'pad', val('pad', u.pad), 0, 120, 'px', 'המרווח בין הקצה של הקופסה לתוכן שבתוכה.'));
    }
    parts.push(num('מרווח מתחת', 'mb', val('mb', u.mb), 0, 160, 'px', 'שימושי כשקופסאות עומדות אחת מעל השנייה.'));
    const keys = ['cols', 'gap', 'w', 'mh', 'pad', 'mb'];
    return h('div', { class: 'sect' }, h('h4', {}, 'גודל, מרווחים ועמודות'), old && oldKitNote(), ...parts,
      keys.some((k) => spec[k] != null) && h('button', { class: 'link', onclick: () => { setSpec(u.key, Object.fromEntries(keys.map((k) => [k, undefined])), { force: true }); renderInsp(); } }, 'איפוס גודל ומרווחים'));
  }

  /* Crop a picture into a shape (circle, triangle, …), choose the crop ratio and which part stays in view. */
  const SHAPE_LIST = [['none', 'מקורי'], ['circle', 'עיגול'], ['rounded', 'ריבוע מעוגל'], ['arch', 'קשת'], ['blob', 'בועה'], ['triangle', 'משולש'], ['diamond', 'מעוין'], ['pentagon', 'מחומש'], ['hexagon', 'משושה'], ['star', 'כוכב']];
  const RATIO_LIST = [['orig', 'כמו המקור'], ['1:1', 'ריבוע 1:1'], ['4:3', '4:3'], ['3:4', 'לאורך 3:4'], ['16:9', 'רחב 16:9'], ['9:16', 'סטורי 9:16']];
  function shapeSection(u, spec) {
    const old = E.ready && E.kitVersion < STYLE_KIT;
    const cur = spec.shape || 'none';
    const pick = (k) => { setSpec(u.key, { shape: k }, { force: true }); renderInsp(); };
    const ratio = h('select', { disabled: old, onchange: (ev) => { setSpec(u.key, { ar: ev.target.value }, { force: true }); } },
      RATIO_LIST.map(([k, l]) => h('option', { value: k, selected: (spec.ar || 'orig') === k }, l)));
    const focus = (key, label) => {
      const r = h('input', { type: 'range', min: 0, max: 100, value: spec[key] != null ? spec[key] : 50, disabled: old, style: 'flex:1' });
      r.addEventListener('input', () => setSpec(u.key, { [key]: +r.value }));
      return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), r);
    };
    return h('div', { class: 'sect' }, h('h4', {}, 'צורה וחיתוך'), old && oldKitNote(),
      h('div', { class: 'shapes' }, SHAPE_LIST.map(([k, l]) => h('button', { type: 'button', class: 'shape' + (cur === k ? ' on' : ''), disabled: old, title: l, 'aria-pressed': cur === k, onclick: () => pick(k) },
        h('span', { class: 'shp shp-' + k }), h('span', {}, l)))),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'יחס חיתוך'), ratio),
      focus('fx', 'איזה חלק בתמונה נשאר בפריים: ימינה ↔ שמאלה'), focus('fy', 'למעלה ↕ למטה'),
      h('span', { class: 'help' }, 'התמונה נחתכת לצורה שבחרתם, בלי למתוח אותה. צל ומסגרת לא מופיעים סביב צורות מחוספסות (משולש, כוכב…).'));
  }

  function shortcutsHelp() {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    const C = mac ? '⌘' : 'Ctrl';
    return h('details', { class: 'keys' }, h('summary', {}, '⌨ קיצורי מקלדת'),
      h('ul', {}, [['Delete', 'מחיקת האלמנט (Ctrl+Z מחזיר עד הפרסום)'], [C + '+D', 'שכפול'], [C + '+C ואז ' + C + '+V', 'העתקה והדבקה (עותק)'], ['Alt+↑ / Alt+↓', 'הזזה למעלה / למטה'],
        ['Enter', 'עריכת הטקסט שנבחר'], ['Esc', 'ביטול בחירה'], [C + '+Z / ' + C + '+Y', 'ביטול / שחזור'], [C + '+S', 'פרסום באתר']].map(([k, t]) => h('li', {}, h('kbd', {}, k), ' ' + t))));
  }
  function elementSection(u) {
    const old = kitTooOld();
    const isText = u.kind === 'text';
    return h('div', { class: 'sect' }, h('h4', {}, 'מיקום וסדר'), old && oldKitNote(),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn small', disabled: old || !u.canUp, onclick: () => moveEl(u.key, -1) }, '↑ הזזה למעלה'),
        h('button', { class: 'btn small', disabled: old || !u.canDown, onclick: () => moveEl(u.key, 1) }, '↓ הזזה למטה'),
        h('button', { class: 'btn small mint', disabled: old, title: 'יוצר עותק זהה מיד אחרי האלמנט הזה', onclick: () => duplicateEl(u.key) }, '⎘ שכפול'),
        isText && h('button', { class: 'btn small mint', disabled: old, onclick: () => duplicateEl(u.key, { newText: 'טקסט חדש' }) }, '＋ הוספת טקסט כזה מתחת'),
        h('button', { class: 'btn small', disabled: old, onclick: () => { toggleHide(u.key); } }, u.hidden ? '👁 הצגה' : '🚫 הסתרה'),
        u.clone ? h('button', { class: 'btn small danger', onclick: () => deleteCopy(u.clone) }, u.added ? '✕ מחיקת האלמנט' : '✕ מחיקת העותק')
          : h('button', { class: 'btn small danger', title: 'מוחק את האלמנט לגמרי מהאתר (לא רק מסתיר)', onclick: () => confirmRemove(u.key, u.text ? String(u.text).slice(0, 30) : '') }, '🗑 מחיקה לגמרי')),
      h('button', { class: 'link', onclick: () => frameSend({ type: 'cms-select-parent' }) }, '⬆ בחירת האלמנט שמעל (למשל כל הקטע)'),
      h('span', { class: 'help' }, 'להזיז או לשכפל קטע שלם: לחצו "בחירת האלמנט שמעל" עד שהקטע כולו מסומן, או השתמשו בלשונית "מבנה".'),
      shortcutsHelp());
  }

  /* ---- ready-made optional sections (marked in the page code by the agency) ---- */
  function setOptional(key, on) {
    mutate(() => {
      const ops = layoutOps();
      for (let i = ops.length - 1; i >= 0; i--) if (ops[i].op === 'show' && ops[i].key === key) ops.splice(i, 1);
      if (on) ops.push({ op: 'show', key });
    }, { force: true });
  }
  function optionalBlock() {
    const list = E.optional || [];
    if (!list.length) return null;
    const old = E.ready && E.kitVersion < 9;
    return h('section', { class: 'addblock' },
      h('h3', {}, 'קטעים ', h('span', { class: 'hl' }, 'מוכנים')),
      h('p', { class: 'muted' }, 'קטעים שהסוכנות הכינה לאתר בעיצוב שלו. מפעילים, ממלאים תוכן, ומפרסמים.'),
      old && h('p', { class: 'help warnbox' }, 'דורש עדכון ערכת העריכה באתר.'),
      h('div', { class: 'list' }, list.map((x) => h('div', { class: 'item sec' },
        h('button', { class: 'grow secname', disabled: !x.shown, onclick: () => x.shown && frameSend({ type: 'cms-select-key', key: x.key }) }, x.label, x.shown && h('span', { class: 'badge' }, 'פעיל')),
        x.shown ? h('button', { class: 'btn small', onclick: () => setOptional(x.key, false) }, 'הסרה')
          : h('button', { class: 'btn small primary', disabled: old, onclick: () => { setOptional(x.key, true); setTimeout(() => frameSend({ type: 'cms-select-key', key: x.key }), 250); } }, 'הוספה')))));
  }

  /* ---- editing chat ---- */
  const chatOn = () => !!(me.config && me.config.chat) && (me.user.role === 'owner' || !!site.chat);
  const chatEl = h('div', { class: 'chat' });
  let chatList, chatInput, chatSend, chatSel, chatFiles, chatAttach;
  function chatBuild() {
    chatList = h('div', { class: 'chat-list', 'aria-live': 'polite' });
    chatInput = h('textarea', { rows: 2, placeholder: 'כתבי כאן חופשי מה לשנות, או שאלי שאלה. למשל: הגדילי את הכותרת הראשית', 'aria-label': 'הודעה לעוזר' });
    chatSend = h('button', { class: 'btn primary', type: 'button', onclick: () => chatSubmit() }, 'שליחה');
    chatSel = h('div', { class: 'chat-sel' });
    chatFiles = h('div', { class: 'chat-files' });
    chatAttach = h('button', { class: 'btn ghost chat-attach', type: 'button', title: 'צירוף תמונה או סרטון', 'aria-label': 'צירוף קובץ', onclick: () => chatAttachPick() }, '📎');
    chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); chatSubmit(); } });
    chatEl.replaceChildren(
      h('h3', {}, 'עוזר ', h('span', { class: 'hl' }, 'העריכה')),
      h('p', { class: 'muted' }, 'כותבים מה לשנות, והעוזר משנה בתצוגה החיה. השינויים עולים לאתר רק אחרי "פרסום באתר", ואפשר לבטל.'),
      chatList, chatSel, chatFiles, h('div', { class: 'chat-box' }, chatAttach, chatInput, chatSend));
  }
  const SUGGEST = ['הגדילי את הכותרת הראשית', 'שני את הצבע של הכפתורים', 'הוסיפי קטע המלצות', 'כתבי מחדש את הטקסט שבחרתי'];
  function chatRefresh() {
    if (!chatList) chatBuild();
    const c = E.chat;
    chatSel.textContent = E.unit && E.unit.text ? 'נבחר בדף: "' + String(E.unit.text).slice(0, 40) + '"' : 'אפשר לבחור אלמנט בדף ולכתוב עליו, או לכתוב בלי לבחור.';
    chatList.replaceChildren(...(c.msgs.length ? c.msgs.map(chatBubble) : [h('div', { class: 'chat-sug' }, SUGGEST.map((t) => h('button', { type: 'button', class: 'chip-btn', onclick: () => { chatInput.value = t; chatInput.focus(); } }, t)))]),
      ...(c.busy ? [h('div', { class: 'chat-msg bot' }, h('span', { class: 'dots' }, 'חושבת…'))] : []));
    chatSend.disabled = c.busy; chatAttach.disabled = c.busy;
    chatFiles.replaceChildren(...c.files.map((f, i) => h('span', { class: 'chat-file' },
      f.kind === 'image' ? h('img', { src: f.dataUrl, alt: '' }) : h('span', { class: 'vid' }, '🎬'),
      h('span', { class: 'nm' }, f.name),
      h('button', { type: 'button', class: 'x', 'aria-label': 'הסרה', onclick: () => { c.files.splice(i, 1); chatRefresh(); } }, '✕'))));
    chatList.scrollTop = chatList.scrollHeight;
  }
  async function chatAttachPick() {
    const c = E.chat;
    if (c.files.length >= 4) { toast('אפשר לצרף עד 4 קבצים בהודעה', true); return; }
    const f = await pickFile('image/*,video/mp4,video/webm,.mp4,.webm'); if (!f) return;
    try {
      const isVideo = /^video\//.test(f.type) || /\.(mp4|webm)$/i.test(f.name);
      toast(isVideo ? 'מעלה סרטון…' : 'מעבד תמונה…');
      const x = isVideo ? await processVideo(f) : await processImage(f);
      E.pending.set(x.path, x);
      c.files.push({ path: x.path, kind: isVideo ? 'video' : 'image', name: f.name.slice(0, 40), dataUrl: isVideo ? null : x.dataUrl });
      chatRefresh();
    } catch (e) { toast(e.message || 'הקובץ לא נקלט', true); }
  }
  function chatBubble(m) {
    if (m.role === 'user') return h('div', { class: 'chat-msg me' }, m.content,
      m.files && m.files.length ? h('div', { class: 'chat-files in' }, m.files.map((f) => h('span', { class: 'chat-file' }, f.kind === 'image' ? h('img', { src: f.dataUrl, alt: '' }) : h('span', { class: 'vid' }, '🎬'), h('span', { class: 'nm' }, f.name)))) : null);
    return h('div', { class: 'chat-msg bot' + (m.error ? ' err' : '') }, m.content,
      m.done && m.done.length ? h('ul', { class: 'chat-done' }, m.done.map((t) => h('li', {}, '✓ ' + t))) : null,
      m.failed && m.failed.length ? h('ul', { class: 'chat-done bad' }, m.failed.map((t) => h('li', {}, '✕ ' + t))) : null,
      m.agency ? h('a', { class: 'btn small mint', target: '_blank', rel: 'noopener', href: 'https://wa.me/' + ((me.config && me.config.whatsapp) || '972515490099') + '?text=' + encodeURIComponent(`שלום, אני ב"${site.name}" ורוצה: ${m.agency}`) }, 'שליחה לסוכנות בוואטסאפ') : null,
      m.before ? h('button', { class: 'link', onclick: () => chatUndo(m) }, m.undone ? 'בוטל' : '↶ ביטול מה שבוצע') : null);
  }
  function chatUndo(m) {
    if (m.undone || !m.before) return;
    E.redo.push(JSON.stringify(E.edits)); E.edits = JSON.parse(m.before); m.undone = true;
    afterTimeTravel(); chatRefresh();
  }
  async function chatContext() {
    const reqId = Math.random();
    const answer = new Promise((res) => { waiters.set(reqId, res); setTimeout(() => res(null), 3000); });
    frameSend({ type: 'cms-outline', reqId });
    const r = await answer;
    const o = (r && r.outline) || { elements: [], samples: [] };
    return { page: E.page, selected: E.unit ? E.unit.key : null, palette: (E.palette || []).map((c) => c.hex), fonts: [E.origFonts.heading, E.origFonts.body].filter(Boolean),
      elements: o.elements, samples: o.samples, sections: (E.sections || []).map((x) => ({ key: x.key, label: x.label })), optional: E.optional || [],
      menu: menuItems().map((i) => ({ key: i.key, label: i.label, hidden: i.hidden })), seo: (E.edits.pages[E.page] || {}).seo || null };
  }
  const topSection = (key) => {
    const secs = E.sections || [];
    const hit = secs.find((x) => key === x.key || String(key).startsWith(x.key + '>'));
    return (hit || secs[secs.length - 1] || {}).key || key;
  };
  async function applyAction(a) {
    switch (a.tool) {
      case 'edit_element': setSpec(a.key, a.fields, { force: true }); return 'שינוי באלמנט';
      case 'add_element': {
        const spec = {};
        if (a.text != null) spec.t = a.text;
        if (a.href != null) spec.href = a.href;
        await addElement(a.after, a.type, { p: a.type === 'cols' ? { n: a.columns } : undefined, spec: Object.keys(spec).length ? spec : undefined });
        return 'נוסף אלמנט';
      }
      case 'duplicate_element': await duplicateEl(a.key); return 'שכפול';
      case 'move_element': moveEl(a.key, a.direction === 'up' ? -1 : 1); return 'הזזה';
      case 'delete_element': {
        if (E.kitVersion < DEL_KIT) { if (!layoutOps().some((o) => o.op === 'hide' && o.key === a.key)) toggleHide(a.key); return 'הוסתר (מחיקה מלאה תעבוד אחרי עדכון הערכה)'; }
        removeEl(a.key); if (E.unit && E.unit.key === a.key) { E.unit = null; renderInsp(); } return 'נמחק';
      }
      case 'insert_image': await addElement(a.after, 'image', { spec: { src: a.path, alt: a.alt || '' } }); return 'נוספה תמונה';
      case 'insert_video': {
        if (E.kitVersion < DEL_KIT) throw new Error('הטמעת סרטון מקובץ תעבוד אחרי עדכון ערכת העריכה באתר');
        await addElement(a.after, 'video', { p: { provider: 'file', src: a.path } }); return 'נוסף סרטון';
      }
      case 'replace_image': setSpec(a.key, a.alt != null ? { src: a.path, alt: a.alt } : { src: a.path }, { force: true }); return 'הוחלפה תמונה';
      case 'move_element_to': {
        if (E.kitVersion < NAV_KIT) throw new Error('הזזה לכל מקום תעבוד אחרי עדכון ערכת העריכה באתר');
        mutate(() => { const op = { op: 'place', key: a.key, ref: a.ref }; if (a.before) op.before = true; layoutOps().push(op); }, { force: true });
        setTimeout(() => frameSend({ type: 'cms-select-key', key: a.key }), 300);
        return 'הזזה';
      }
      case 'set_page_seo': {
        const cur = { ...((E.edits.pages[E.page] || {}).seo || {}), ...a.seo };
        if (a.noindex === false) delete cur.noindex;
        setSeo(E.page, cur);
        return 'עודכנו ההגדרות לגוגל';
      }
      case 'edit_menu': {
        if (!navKitOk() || !E.nav.length) throw new Error('כדי לשלוט בתפריט צריך לעדכן את ערכת העריכה באתר');
        const it = menuItem(a.key); if (!it) throw new Error('פריט התפריט לא נמצא');
        if (a.action === 'hide' && !it.hidden) menuToggle(a.key);
        else if (a.action === 'show' && it.hidden) menuToggle(a.key);
        else if (a.action === 'rename') menuRename(a.key, a.label);
        else if (a.action === 'move') menuMove(a.key, a.position);
        return 'עודכן התפריט';
      }
      case 'hide_element': if (!layoutOps().some((o) => o.op === 'hide' && o.key === a.key)) toggleHide(a.key); return 'הסתרה';
      case 'show_optional_section': { setOptional(a.key, true); const lab = (E.optional || []).find((x) => x.key === a.key); setTimeout(() => frameSend({ type: 'cms-select-key', key: a.key }), 300); return 'נוסף קטע' + (lab ? ': ' + lab.label : ''); }
      case 'add_image_beside_text': {
        for (const k of a.keys) await addElement(k, 'avatar', { p: { size: a.size, shape: a.shape } });
        return `נוספו ${a.keys.length} מקומות לתמונה. ללחוץ על כל עיגול כדי להעלות תמונה`;
      }
      case 'add_section_html': await addElement(topSection(a.after), 'html', { p: { html: a.html, label: a.label } }); return 'נוסף קטע: ' + (a.label || 'חדש');
      default: return null;
    }
  }
  async function chatSubmit() {
    const c = E.chat;
    const files = c.files.slice();
    const text = chatInput.value.trim() || (files.length ? (files.length > 1 ? 'צירפתי קבצים' : files[0].kind === 'video' ? 'צירפתי סרטון' : 'צירפתי תמונה') : '');
    if (!text || c.busy) return;
    chatInput.value = ''; c.files = [];
    c.msgs.push({ role: 'user', content: text, files }); c.busy = true; chatRefresh();
    const before = JSON.stringify(E.edits);
    try {
      const context = await chatContext();
      const history = c.msgs.filter((m) => !m.error).slice(-10).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.role === 'user' ? m.content : m.content + (m.done && m.done.length ? ` [בוצע: ${m.done.join(', ')}]` : '') }));
      const res = await api('POST', `/sites/${siteId}/chat`, { messages: history, context, attachments: files.map((f) => ({ path: f.path, name: f.name })) });
      const done = [], failed = (res.rejected || []).map((r) => r.error);
      let agency = null;
      for (const a of res.actions || []) {
        if (a.tool === 'ask_agency') { agency = a.summary; continue; }
        try { const d = await applyAction(a); if (d) done.push(d); } catch (e) { failed.push(e.message || 'פעולה נכשלה'); }
      }
      c.remaining = res.remaining;
      c.msgs.push({ role: 'assistant', content: res.text + (res.remaining != null && res.remaining <= 5 ? `\n(נותרו ${res.remaining} הודעות החודש)` : ''), done, failed, agency, before: done.length ? before : null });
    } catch (e) {
      c.msgs.push({ role: 'assistant', content: e.message || 'משהו השתבש. נסו שוב.', error: true });
    }
    c.busy = false;
    if (E.tab === 'chat') chatRefresh();
  }

  /* Always-visible "add element" block: big tiles, directly under the "select anything" header / hint.
   * With an element selected the new element goes right after it; otherwise the owner picks a section (default: end of the page). */
  /* Drag a tile onto the page: a ghost follows the pointer, the site draws an orange line where the element will land, release to add it there. Mouse and pen only (touch keeps scrolling the panel). */
  function startDrag(ev, btn, label, onDrop, onMoved) {
    if (ev.button !== 0 || ev.pointerType === 'touch' || btn.disabled || !E.ready || E.kitVersion < DRAG_KIT) return;
    const x0 = ev.clientX, y0 = ev.clientY; let ghost = null, over = false;
    const frameEl = $('#frame');
    const pos = (e) => { const r = frameEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom }; };
    const move = (e) => {
      if (!ghost) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
        ghost = h('div', { class: 'drag-ghost' }, label); document.body.appendChild(ghost); document.body.classList.add('dragging'); onMoved();
      }
      ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
      const p = pos(e); over = p.inside;
      frameSend({ type: 'cms-drag', x: over ? p.x : -1, y: over ? p.y : -1 });
    };
    const up = async (e) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      if (!ghost) return;
      ghost.remove(); document.body.classList.remove('dragging');
      const p = pos(e), reqId = Math.random();
      const answer = new Promise((res) => { waiters.set(reqId, res); setTimeout(() => res(null), 2000); });
      frameSend({ type: 'cms-drag-end', reqId, x: p.x, y: p.y, drop: p.inside && e.type === 'pointerup' });
      const r = await answer;
      if (p.inside && e.type === 'pointerup') { if (r && r.key) await onDrop(r.key, !!r.before); else toast('אי אפשר להוסיף כאן. נסו מקום אחר בדף.', true); }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  function addSection(u) {
    const old = E.ready && E.kitVersion < ADD_KIT;
    const list = E.sections || [];
    const sel = u ? null : h('select', { class: 'addwhere', 'aria-label': 'היכן להוסיף' },
      list.map((x, i) => h('option', { value: x.key, selected: i === list.length - 1 }, 'אחרי: ' + (x.label || x.tag))));
    const at = () => { const k = u ? u.key : (sel && sel.value); if (!k) throw new Error('הדף עוד נטען. נסו שוב בעוד רגע.'); return k; };
    let dragged = false;
    const tile = (icon, label, title, fn, needKit) => {
      const btn = h('button', { class: 'addtile', disabled: old || (needKit && E.ready && E.kitVersion < needKit), title, onclick: async () => { if (dragged) { dragged = false; return; } try { await fn(at()); } catch (e) { toast(e.message, true); } } },
        h('span', { class: 'ico' }, icon), h('span', {}, label));
      btn.addEventListener('pointerdown', (ev) => startDrag(ev, btn, label, async (key, before) => { dragged = true; dropBefore = before; try { await fn(key); } catch (e) { toast(e.message, true); } finally { dropBefore = false; } }, () => { dragged = true; }));
      return btn;
    };
    return h('section', { class: 'addblock' },
      h('h3', {}, 'הוספת ', h('span', { class: 'hl' }, 'אלמנט')),
      old && h('p', { class: 'help warnbox' }, 'הוספת אלמנטים תעבוד אחרי עדכון ערכת העריכה באתר (פעולה חד-פעמית של הסוכנות).'),
      !old && h('p', { class: 'help' }, 'אפשר גם לגרור אלמנט ישר למקום בדף.'),
      u ? h('p', { class: 'muted' }, 'האלמנט החדש יופיע מיד אחרי האלמנט שבחרתם.')
        : h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'היכן להוסיף'), list.length ? sel : h('span', { class: 'muted' }, 'הקטעים נטענים…')),
      h('div', { class: 'addgrid' },
        tile('🖼', 'תמונה', 'העלאת תמונה מהמחשב', async (k) => {
          const f = await pickFile(); if (!f) return;
          toast('מעבד תמונה…');
          const im = await processImage(f); E.pending.set(im.path, im);
          await addElement(k, 'image', { spec: { src: im.path, alt: '' } });
          toast('התמונה נוספה. לחצו "פרסום באתר" כדי לשמור.');
        }),
        tile('🔘', 'כפתור', 'כפתור עם קישור, בעיצוב הכפתורים של האתר', (k) => addElement(k, 'button', { spec: { t: 'לחצו כאן', href: '#' } })),
        tile('💬', 'וואטסאפ', 'כפתור שפותח שיחת וואטסאפ אליכם עם הודעה מוכנה שאתם מנסחים', async (k) => {
          const w = await askWhatsapp(); if (!w) return;
          await addElement(k, 'button', { spec: w });
        }),
        tile('▶', 'סרטון', 'סרטון מ-YouTube או Vimeo', async (k) => {
          const v = await askVideoUrl(); if (!v) return;
          await addElement(k, 'video', { p: v });
        }),
        tile('📄', 'קובץ להורדה', 'PDF, Word, Excel, PowerPoint או ZIP (עד 10MB)', async (k) => {
          const f = await pickFile('.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip'); if (!f) return;
          toast('מכין את הקובץ…');
          const d = await processDocument(f); E.pending.set(d.path, d);
          await addElement(k, 'file', { spec: { t: 'הורדה: ' + d.name, href: d.path } });
          toast('הקובץ נוסף. לחצו "פרסום באתר" כדי לשמור.');
        }),
        tile('▭', 'קופסה', 'קופסה לתוכן (כמו כרטיס מחיר) עם כותרת וטקסט, אפשר לקבוע רדיוס פינות, מסגרת וצל', (k) => addElement(k, 'box'), STYLE_KIT),
        tile('▯▯', '2 עמודות', 'שורה של שתי קופסאות זו לצד זו (במסך צר הן יורדות אחת מתחת לשנייה)', (k) => addElement(k, 'cols', { p: { n: 2 } }), LAYOUT_KIT),
        tile('▯▯▯', '3 עמודות', 'שורה של שלוש קופסאות זו לצד זו (במסך צר הן יורדות אחת מתחת לשנייה)', (k) => addElement(k, 'cols', { p: { n: 3 } }), LAYOUT_KIT),
        tile('T', 'טקסט', 'פסקה חדשה', (k) => addElement(k, 'text')),
        tile('H', 'כותרת', 'כותרת חדשה', (k) => addElement(k, 'heading')),
        tile('—', 'מפריד', 'קו מפריד', (k) => addElement(k, 'divider'))));
  }

  function videoField(u) {
    const cur = u.vid ? { provider: u.vid.split(':')[0], vid: u.vid.split(':')[1] } : null;
    const input = h('input', { type: 'text', dir: 'ltr', value: cur ? videoUrlOf(cur) : '' });
    const msg = h('span', { class: 'help' }, 'YouTube או Vimeo בלבד.');
    input.addEventListener('change', () => {
      const v = parseVideoUrl(input.value);
      if (!v) { msg.textContent = 'הקישור לא תקין. אפשר רק YouTube או Vimeo.'; msg.className = 'help error'; return; }
      msg.textContent = 'הסרטון עודכן.'; msg.className = 'help';
      mutate(() => { const op = layoutOps().find((o) => o.op === 'add' && o.id === u.clone); if (op) op.p = v; }, { force: true });
    });
    return h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'קישור לסרטון'), input, msg);
  }

  function inspStructure() {
    const list = E.sections || [];
    const old = kitTooOld();
    return [h('h3', {}, 'מבנה ', h('span', { class: 'hl' }, 'הדף')),
      h('p', { class: 'muted' }, 'סידור מחדש, שכפול והסתרה של קטעים שלמים. לחיצה על שם קטע מסמנת אותו בדף.'),
      old && oldKitNote(), optionalBlock(),
      !list.length ? h('p', { class: 'muted' }, E.ready ? 'לא נמצאו קטעים בדף.' : 'הקטעים נטענים…') :
        h('div', { class: 'list' }, list.map((x, i) => h('div', { class: 'item sec' + (x.hidden ? ' off' : '') },
          h('button', { class: 'grow secname', onclick: () => frameSend({ type: 'cms-select-key', key: x.key }) },
            (x.label || x.tag), x.clone && h('span', { class: 'badge' }, 'עותק'), x.hidden && h('span', { class: 'badge warn' }, 'מוסתר')),
          h('button', { class: 'tg', title: 'הזזה למעלה', disabled: old || !x.up, onclick: () => moveEl(x.key, -1) }, '↑'),
          h('button', { class: 'tg', title: 'הזזה למטה', disabled: old || !x.down, onclick: () => moveEl(x.key, 1) }, '↓'),
          h('button', { class: 'tg', title: 'שכפול הקטע', disabled: old, onclick: () => duplicateEl(x.key) }, '⎘'),
          h('button', { class: 'tg', title: x.hidden ? 'הצגה' : 'הסתרה', disabled: old, onclick: () => toggleHide(x.key) }, x.hidden ? '👁' : '🚫'),
          x.clone ? h('button', { class: 'tg del', title: 'מחיקת העותק', onclick: () => deleteCopy(x.clone) }, '✕')
            : h('button', { class: 'tg del', title: 'מחיקת הקטע לגמרי', disabled: old, onclick: () => confirmRemove(x.key, x.label || '') }, '🗑'))))];
  }

  // Text-only page: just the text, nothing else (the server enforces this too).
  function lockedSelection(u) {
    const note = h('p', { class: 'help warnbox' }, '🔒 בעמוד הזה אפשר לערוך רק את הטקסט. העיצוב נשאר כמו שהוא.');
    if (!u) return [h('div', { class: 'hint' }, doodle('butterfly'), h('div', {}, h('b', {}, 'לחצו על טקסט בעמוד'), h('div', {}, 'ותוכלו לערוך אותו כאן. לחיצה כפולה על טקסט מאפשרת להקליד ישירות על הדף.'))), note];
    if (u.kind !== 'text' && u.kind !== 'node') return [h('h3', {}, 'אלמנט ', h('span', { class: 'hl' }, 'נעול')), note];
    const spec = specOf(u.key);
    const cur = u.kind === 'text' ? (spec.t ?? u.text) : ((spec.n || {})[u.idx] ?? u.text);
    const ta = h('textarea', { rows: 8 }); ta.value = cur;
    ta.addEventListener('input', () => (u.kind === 'text' ? setSpec(u.key, { t: ta.value }) : setNode(u.key, u.idx, ta.value)));
    return [h('h3', {}, 'עריכת ', h('span', { class: 'hl' }, 'טקסט')), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'הטקסט'), ta), note];
  }

  function inspSelection() {
    const u = E.unit;
    if (locked()) return lockedSelection(u);
    if (!u) return [h('div', { class: 'hint' }, doodle('butterfly'), h('div', {}, h('b', {}, 'לחצו על כל דבר באתר'), h('div', {}, 'טקסט, תמונה או כפתור – ותוכלו לערוך אותו כאן. לחיצה כפולה על טקסט מאפשרת להקליד ישירות על הדף.'))), addSection(null), optionalBlock()];
    const out = [];
    const spec = specOf(u.key);
    const kindName = { text: 'טקסט', node: 'טקסט', image: 'תמונה', bg: 'תמונת רקע', box: 'אלמנט' }[u.kind];
    out.push(h('h3', {}, 'עריכת ', h('span', { class: 'hl' }, kindName)));
    out.push(h('button', { class: 'link', id: 'deselect', onclick: () => { E.unit = null; frameSend({ type: 'cms-deselect' }); renderInsp(); } }, '✕ ביטול הבחירה (כדי להוסיף אלמנט חדש)'));

    if (u.added === 'video') out.push(videoField(u));
    if (u.kind === 'text' || u.kind === 'node') {
      const cur = u.kind === 'text' ? (spec.t ?? u.text) : ((spec.n || {})[u.idx] ?? u.text);
      const ta = h('textarea', { rows: 4 }); ta.value = cur;
      ta.addEventListener('input', () => (u.kind === 'text' ? setSpec(u.key, { t: ta.value }) : setNode(u.key, u.idx, ta.value)));
      out.push(h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'הטקסט'), ta,
        u.kind === 'text' && h('span', { class: 'help' }, 'Enter מוסיף שורה חדשה.')));
      if (!locked() && E.ready && E.kitVersion >= 13) out.push(h('button', { class: 'btn mint small', type: 'button', title: 'מוסיף עיגול לתמונת פרופיל לפני הטקסט הזה. לוחצים עליו כדי להעלות תמונה', onclick: () => addElement(u.key, 'avatar', { p: { size: 56, shape: 'circle' } }) }, '＋ עיגול תמונה ליד הטקסט'));
    }
    if (u.kind === 'image' || u.kind === 'bg') {
      const src = spec.src || spec.bgimg;
      const shown = src ? (E.pending.get(src)?.dataUrl || new URL(src, site.url).href) : (u.currentSrc || '');
      out.push(h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'התמונה'),
        h('div', { class: 'thumb', style: shown ? `background-image:url("${shown.replace(/["\\()\s]/g, encodeURIComponent)}")` : '' }),
        h('div', { style: 'display:flex;gap:10px;align-items:center' },
          h('button', { class: 'btn mint small', onclick: async () => {
            const f = await pickFile(); if (!f) return;
            toast('מעבד תמונה…');
            try {
              const im = await processImage(f); E.pending.set(im.path, im);
              setSpec(u.key, u.kind === 'image' ? { src: im.path } : { bgimg: im.path }, { force: true });
              renderInsp(); toast('התמונה הוחלפה בתצוגה. לחצו "פרסום באתר" כדי לשמור.');
            } catch (e) { toast(e.message, true); }
          } }, 'החלפת תמונה'),
          src && h('button', { class: 'link', onclick: () => { setSpec(u.key, { src: undefined, bgimg: undefined }, { force: true }); renderInsp(); } }, 'איפוס')),
        h('span', { class: 'help' }, 'התמונה מוקטנת אוטומטית לטעינה מהירה.')));
      if (u.kind === 'image') {
        const alt = h('input', { type: 'text', value: spec.alt ?? u.alt });
        alt.addEventListener('input', () => setSpec(u.key, { alt: alt.value }));
        out.push(h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'תיאור התמונה (לנגישות וגוגל)'), alt));
      }
    }
    if (u.linkKey) {
      const lspec = specOf(u.linkKey);
      const inp = h('input', { type: 'text', dir: 'ltr', value: lspec.href ?? u.href });
      inp.addEventListener('input', () => setSpec(u.linkKey, { href: inp.value }));
      out.push(h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'לאן הכפתור/הקישור מוביל'), inp,
        h('span', { class: 'help' }, 'https://… לאתר, tel:0501234567 לחיוג, mailto:name@mail.com למייל, או #חלק לגלילה בדף.')));
    }

    const style = [];
    if (u.kind !== 'image') {
      style.push(colorField('צבע טקסט', spec.color || u.color, !!spec.color, (v) => setSpec(u.key, { color: v }), () => { setSpec(u.key, { color: undefined }, { force: true }); renderInsp(); }));
      style.push(colorField('צבע רקע', spec.bgc || u.bgc, !!spec.bgc, (v) => setSpec(u.key, { bgc: v }), () => { setSpec(u.key, { bgc: undefined }, { force: true }); renderInsp(); }));
      if (u.kind === 'text' || u.kind === 'node' || u.kind === 'box') {
        style.push(fontPicker('פונט לאלמנט הזה', spec.font, (f) => setSpec(u.key, { font: f }, { force: true }), () => { setSpec(u.key, { font: undefined }, { force: true }); renderInsp(); }, u.font));
      }
    }
    const plainBox = u.added === 'video' || u.added === 'divider';   // nothing to format on these
    if (u.kind !== 'image' && u.kind !== 'bg' && !plainBox) out.push(fmtSection(u, spec));
    if (u.kind === 'text' || u.kind === 'node') out.push(spaceSection(u, spec));
    if (style.length && !plainBox) out.push(h('div', { class: 'sect' }, h('h4', {}, 'צבעים ופונט'), ...style));
    if (u.kind === 'image') out.push(shapeSection(u, spec));
    if (u.kind === 'image' || u.kind === 'box' || u.kind === 'bg') { out.push(boxSection(u, spec)); out.push(layoutSection(u, spec)); }
    if (!locked()) { const cs = u.cols >= 2 ? colsSection(u, spec) : null; if (cs) out.push(cs); out.push(freeSection(u, spec)); }
    out.push(elementSection(u));
    out.push(h('p', { class: 'help diag' }, `ערכה v${E.kitVersion || '?'} · עמוד ${E.page} · ${me.user.role === 'owner' ? 'בעלים' : 'לקוח'}${locked() ? ' · טקסט בלבד' : ''}`));
    if (Object.keys(spec).length || (u.linkKey && Object.keys(specOf(u.linkKey)).length)) {
      out.push(h('button', { class: 'btn small danger', onclick: () => { setSpec(u.key, Object.fromEntries(Object.keys(spec).map((k) => [k, undefined])), { force: true }); if (u.linkKey) setSpec(u.linkKey, { href: undefined }, { force: true }); renderInsp(); } }, 'ביטול כל השינויים באלמנט הזה'));
    }
    return out;
  }

  function inspColors() {
    const colors = (E.edits.global || {}).colors || {};
    if (!E.palette.length) return [h('p', { class: 'muted' }, E.ready ? 'לא נמצאו צבעים באתר.' : 'צבעי האתר נטענים…')];
    return [
      h('h3', {}, 'צבעי ', h('span', { class: 'hl' }, 'האתר')),
      h('p', { class: 'muted' }, 'שינוי צבע כאן מחליף אותו בכל האתר בבת אחת – כפתורים, כותרות, רקעים.'),
      ...E.palette.map((p) => {
        const cur = colors[p.hex] || p.hex;
        const input = h('input', { type: 'color', value: cur });
        input.addEventListener('input', () => {
          setGlobal((g) => { g.colors = { ...(g.colors || {}) }; if (input.value === p.hex) delete g.colors[p.hex]; else g.colors[p.hex] = input.value; });
          dot.style.background = input.value; code.textContent = input.value;
        });
        const dot = h('span', { class: 'dot', style: `background:${cur}` });
        const code = h('code', {}, cur);
        return h('div', { class: 'swatch' }, dot, h('div', { class: 'grow' }, h('div', { class: 'colorrow' }, input, code), `משמש ב-${p.count} מקומות`),
          colors[p.hex] && h('button', { class: 'link', onclick: () => { setGlobal((g) => { delete g.colors[p.hex]; }); renderInsp(); } }, 'איפוס'));
      }),
    ];
  }

  function inspFonts() {
    const fonts = (E.edits.global || {}).fonts || {};
    const mk = (role, label) => fontPicker(label, fonts[role], (f) => setGlobal((g) => { g.fonts = { ...(g.fonts || {}), [role]: f }; }),
      () => { setGlobal((g) => { delete g.fonts[role]; }); renderInsp(); }, E.origFonts[role]);
    return [h('h3', {}, 'פונטים של ', h('span', { class: 'hl' }, 'האתר')),
      h('p', { class: 'muted' }, 'בחרו מהרשימה או הקלידו כל שם מ-Google Fonts. ההחלפה חלה על כל האתר.'),
      mk('heading', 'פונט כותרות'), mk('body', 'פונט טקסט')];
  }

  function renderInsp() {
    if (locked() && E.tab !== 'chat') E.tab = 'sel';
    if (E.tab === 'chat' && !chatOn()) E.tab = 'sel';
    const tabList = (locked() ? [['sel', 'עריכה']] : [['sel', 'עריכה'], ['struct', 'מבנה'], ['colors', 'צבעים'], ['fonts', 'פונטים']]).concat(chatOn() ? [['chat', 'צ\'אט']] : []);
    tabsEl.replaceChildren(...tabList.map(([k, l]) =>
      h('button', { 'aria-selected': E.tab === k, onclick: () => setTab(k) }, l)));
    if (E.tab === 'chat') { chatRefresh(); insp.replaceChildren(chatEl); return; }
    insp.replaceChildren(...(E.tab === 'sel' ? inspSelection() : E.tab === 'struct' ? inspStructure() : E.tab === 'colors' ? inspColors() : inspFonts()).filter(Boolean));
  }

  /* ---- frame messaging ---- */
  const onMessage = (e) => {
    const f = $('#frame');
    if (!f || e.source !== f.contentWindow || e.origin !== siteOrigin || !e.data) return;
    const d = e.data;
    if (d.type === 'cms-ready') {
      E.ready = true; E.palette = d.palette || []; E.origFonts = d.fonts || {};
      E.sections = d.sections || []; E.kitVersion = d.version || 1; E.optional = d.optional || []; E.todo = d.todo || 0;
      if (Array.isArray(d.nav) && d.nav.length) E.nav = d.nav.map((i) => ({ key: i.key || i.file, label: i.label || '', file: i.file || null }));          // the menu the site itself has (kept when a page without a menu is opened)
      if (d.title && d.page) E.titles[d.page] = d.title.split(/\s[|\u2013\u2014-]\s/)[0].trim();
      paintPanel();
      $('#notice') && $('#notice').remove();
      sendToFrame();
      if (E.tab !== 'sel' || !E.unit || kitTooOld()) renderInsp();
      if (kitTooOld() || (me.user.role === 'owner' && E.kitVersion < LATEST_KIT)) kitUpdateNotice();
    } else if (d.type === 'cms-sections') {
      E.sections = d.sections || []; E.optional = d.optional || []; E.todo = d.todo || 0;
      if (E.tab === 'struct' || (E.tab === 'sel' && !E.unit)) renderInsp();   // the empty state has a "where to add" list
    } else if (d.type === 'cms-key') {
      shortcut({ key: d.key, ctrl: !!d.ctrl, shift: !!d.shift, alt: !!d.alt });
    } else if (d.type === 'cms-move-added') {
      const op = layoutOps().find((o) => o.op === 'add' && o.id === d.id);
      if (op && typeof d.key === 'string' && !d.key.startsWith('@' + d.id)) {
        mutate(() => { op.after = d.key; if (d.before) op.before = true; else delete op.before; }, { force: true });
        sendToFrame();
        setTimeout(() => frameSend({ type: 'cms-select-key', key: '@' + d.id }), 200);
      }
    } else if (d.type === 'cms-action') {
      const map = { dup: { key: 'd', ctrl: true }, up: { key: 'ArrowUp', alt: true }, down: { key: 'ArrowDown', alt: true }, del: { key: 'Delete' } }[d.action];
      if (map) { if (locked()) toast('בעמוד הזה אפשר לשנות טקסטים בלבד.', true); else shortcut({ ctrl: false, shift: false, alt: false, ...map }); }
    } else if (d.type === 'cms-free-move') {
      if (locked()) { toast('בעמוד הזה אפשר לשנות טקסטים בלבד.', true); return; }
      if (typeof d.key === 'string' && Number.isInteger(d.dx) && Number.isInteger(d.dy)) setSpec(d.key, { dx: d.dx, dy: d.dy }, { force: true });
      if (E.unit && E.unit.key === d.key) renderInsp();
    } else if (d.type === 'cms-col-widths') {
      if (locked()) { toast('בעמוד הזה אפשר לשנות טקסטים בלבד.', true); return; }
      if (typeof d.key === 'string' && typeof d.colw === 'string') setSpec(d.key, { colw: d.colw }, { force: true });
      if (E.unit && E.unit.key === d.key) renderInsp();
    } else if (d.type === 'cms-move-el') {
      if (locked()) { toast('בעמוד הזה אפשר לשנות טקסטים בלבד.', true); return; }
      if (E.kitVersion < NAV_KIT) { toast('גרירת אלמנטים תעבוד אחרי עדכון ערכת העריכה באתר.', true); return; }
      if (typeof d.key === 'string' && typeof d.ref === 'string' && d.key !== d.ref) {
        mutate(() => { const op = { op: 'place', key: d.key, ref: d.ref }; if (d.before) op.before = true; layoutOps().push(op); }, { force: true });
        sendToFrame();
        setTimeout(() => frameSend({ type: 'cms-select-key', key: d.key }), 200);
      }
    } else if (d.type === 'cms-subtree-map-result' || d.type === 'cms-outline-result' || d.type === 'cms-drop-result') {
      const w = waiters.get(d.reqId); if (w) { waiters.delete(d.reqId); w(d); }
    } else if (d.type === 'cms-select') {
      E.unit = d.unit;
      if (!d.refresh) {
        if (!(d.programmatic && E.tab === 'struct') && E.tab !== 'chat') E.tab = 'sel';   // picking from the structure list (or while chatting) keeps that tab open
        renderInsp();
      }
    } else if (d.type === 'cms-text') {
      if (E.unit && E.unit.key === d.key) E.unit.text = d.value;
      setSpec(d.key, { t: d.value }, { live: d.live });
      if (!d.live) renderInsp();
    }
  };
  window.addEventListener('message', onMessage);
  const cleanupFns = () => { window.removeEventListener('message', onMessage); window.onbeforeunload = null; };
  window.addEventListener('hashchange', cleanupFns, { once: true });

  function kitUpdateNotice() {
    if ($('#notice')) return;
    $('#frame-wrap').append(h('div', { class: 'notice', id: 'notice' },
      h('div', {}, h('b', {}, 'יש גרסה חדשה של ערכת העריכה. '), me.user.role === 'owner' ? 'עדכנו אותה באתר כדי לקבל את כל האפשרויות והתיקונים האחרונים.' : 'פנו לסוכנות כדי לעדכן אותה באתר.'),
      me.user.role === 'owner' && h('button', { class: 'btn primary small', onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { await api('POST', `/admin/sites/${siteId}/connect`); toast('עודכן. האתר יתפרסם בעוד כדקה – אז רעננו את העורך.'); $('#notice') && $('#notice').remove(); }
        catch (e) { toast(e.message, true); }
      } }, 'עדכון עכשיו'),
      !kitTooOld() && h('button', { class: 'btn ghost small', onclick: () => $('#notice') && $('#notice').remove() }, 'אחר כך')));
  }

  function loadFrame() {
    E.ready = false; E.unit = null; E.palette = [];
    const f = $('#frame');
    // The unique parameter bypasses stale CDN/browser caches (GitHub Pages caches pages for ~10 minutes).
    f.src = new URL(E.page, site.url).href + '?cms-edit=1&_=' + Date.now();
    $('#notice') && $('#notice').remove();
    setTimeout(() => {
      if (E.ready || !$('#frame-wrap')) return;
      $('#frame-wrap').append(h('div', { class: 'notice', id: 'notice' },
        h('div', {}, h('b', {}, 'האתר עדיין לא מחובר למערכת העריכה. '), me.user.role === 'owner' ? 'חברו אותו כדי להתחיל לערוך.' : 'פנו לסוכנות כדי לחבר אותו.'),
        me.user.role === 'owner' && h('button', { class: 'btn primary small', onclick: async (ev) => {
          ev.currentTarget.disabled = true;
          try { await api('POST', `/admin/sites/${siteId}/connect`); toast('חובר. ממתינים לפרסום האתר (כדקה), ואז נטען מחדש.'); await sleep(45000); loadFrame(); }
          catch (e) { toast(e.message, true); }
        } }, 'חיבור עכשיו')));
    }, 9000);
  }

  /* ---- layout ---- */
  const deviceBtn = (d, l) => h('button', { 'aria-pressed': d === 'desktop', 'data-d': d, onclick: (ev) => {
    $('#frame-wrap').dataset.w = d;
    ev.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === ev.currentTarget));
  } }, l);

  /* ---- pages: switch, duplicate (up to the site's limit), delete a copy ---- */
  const pagebar = h('div', { class: 'pagebar' });
  function paintPages() {
    const copies = site.copies || [], max = site.maxCopies || 10;
    pagebar.replaceChildren(...[
      site.pages.length > 1 && h('select', { 'aria-label': 'עמוד', onchange: (ev) => { E.page = ev.target.value; E.unit = null; paintPages(); renderInsp(); loadFrame(); } },
        site.pages.map((pg) => h('option', { value: pg, selected: pg === E.page }, (site.textOnly || []).includes(pg) && me.user.role !== 'owner' ? '🔒 ' + pageLabel(pg) : pageLabel(pg)))),
      copies.length < max && h('button', { class: 'btn small mint', title: 'יוצר עמוד חדש כעותק של עמוד קיים', onclick: newPageDialog }, '＋ עמוד חדש (שכפול)'),
      copies.some((c) => c.file === E.page) && h('button', { class: 'btn small danger', onclick: deleteCurrentPage }, 'מחיקת העמוד'),
      copies.length > 0 && h('span', { class: 'muted' }, `${copies.length}/${max} משוכפלים`)].filter(Boolean));
    paintPanel();   // replaceChildren would print a literal "false"
  }
  // The server changed edits.json (a page was added/removed): reload it so the next publish is not seen as a conflict.
  async function resyncEdits() {
    const d = await api('GET', `/sites/${siteId}/edits`);
    E.edits = d.edits; E.baseSha = d.sha; E.loaded = JSON.stringify(E.edits); E.undo = []; E.redo = [];
    Object.assign(site, d.site);
  }
  async function waitPageLive(file) {
    $('#notice') && $('#notice').remove();
    $('#frame-wrap').append(h('div', { class: 'notice', id: 'notice' }, h('div', {}, h('b', {}, 'העמוד החדש מתפרסם באתר. '), 'זה לוקח בערך דקה, והוא ייפתח כאן אוטומטית.')));
    for (let i = 0; i < 40; i++) {
      await sleep(i < 2 ? 4000 : 6000);
      if (E.page !== file) return;
      try { const r = await fetch(new URL(file, site.url).href + '?_=' + Date.now(), { cache: 'no-store' }); if (r.ok) { loadFrame(); return; } } catch { /* keep polling */ }
    }
    $('#notice') && $('#notice').remove();
    toast('העמוד נוצר אבל עדיין לא התפרסם. רעננו בעוד כמה דקות.', true);
  }
  function newPageDialog() {
    if (isDirty()) { toast('פרסמו קודם את השינויים, ואז צרו עמוד חדש.', true); return; }
    const name = h('input', { type: 'text', placeholder: 'למשל: מדיניות פרטיות' });
    const from = h('select', {}, site.pages.map((pg) => h('option', { value: pg, selected: pg === E.page }, pageLabel(pg))));
    const err = h('p', { class: 'error', hidden: true });
    const close = () => { dlg.close(); dlg.remove(); };
    const go = h('button', { class: 'btn primary', onclick: async () => {
      if (!name.value.trim()) { err.textContent = 'כתבו שם לעמוד.'; err.hidden = false; return; }
      go.disabled = true; go.textContent = 'יוצר…';
      try {
        const r = await api('POST', `/sites/${siteId}/pages`, { title: name.value.trim(), from: from.value });
        Object.assign(site, r.site);
        await resyncEdits();
        E.page = r.file; E.unit = null; close(); paintPages(); renderInsp();
        toast('העמוד נוצר.');
        waitPageLive(r.file);
      } catch (e) { err.textContent = e.message; err.hidden = false; go.disabled = false; go.textContent = 'יצירת העמוד'; }
    } }, 'יצירת העמוד');
    const dlg = h('dialog', {}, h('h2', {}, 'עמוד חדש'),
      h('p', { class: 'muted' }, 'העמוד החדש הוא עותק של עמוד קיים, כולל העריכות שלו. אחר כך אפשר לערוך אותו בנפרד.'),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם העמוד'), name),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'לשכפל מהעמוד'), from), err,
      h('menu', {}, h('button', { class: 'btn ghost', onclick: close }, 'ביטול'), go));
    dlg.addEventListener('cancel', close);
    document.body.append(dlg); dlg.showModal(); name.focus();
  }
  async function deleteCurrentPage() {
    if (isDirty()) { toast('פרסמו קודם את השינויים, ואז מחקו את העמוד.', true); return; }
    const file = E.page;
    if (!confirm(`למחוק את העמוד "${pageLabel(file)}"? אי אפשר לבטל את זה.\n(העמוד שממנו שוכפל לא ייפגע.)`)) return;
    try {
      const r = await api('DELETE', `/sites/${siteId}/pages?file=${encodeURIComponent(file)}`);
      Object.assign(site, r.site);
      await resyncEdits();
      E.page = site.pages[0]; E.unit = null; paintPages(); renderInsp(); loadFrame();
      toast('העמוד נמחק.');
    } catch (e) { toast(e.message, true); }
  }


  /* ---- pages panel (like Wix): every page of the site, switch between them, show / hide a page in the menu ---- */
  const PANEL_KEY = 'cms.pagesPanel';
  let panelOpen = (() => { try { const v = localStorage.getItem(PANEL_KEY); if (v != null) return v === '1'; } catch { /* storage blocked */ } return window.innerWidth >= 1600; })();   // a wide screen opens it; on smaller ones it would squeeze the live preview into its tablet layout
  const panel = h('aside', { class: 'pg-panel', id: 'pg-panel', 'aria-label': 'עמודי האתר', hidden: !panelOpen });
  function setPanel(on) {
    panelOpen = on;
    try { localStorage.setItem(PANEL_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    panel.hidden = !on;
    const t = $('#pg-toggle'); if (t) t.setAttribute('aria-expanded', String(on));
    paintPanel();
  }
  const navCfg = () => (E.edits.global || {}).nav || {};
  const navKitOk = () => E.kitVersion >= NAV_KIT;
  const defaultMenuLabel = (f) => pageLabel(f).replace(/\.html?$/i, '').slice(0, 40);
  /* the menu as it is now: the site's own items + pages added from the editor, in the saved order, with the saved names / hidden state */
  function menuItems() {
    const c = navCfg(), base = E.nav.map((i) => ({ key: i.key, label: i.label, file: i.file || null, added: false }));
    (c.add || []).forEach((a) => { if (!base.some((i) => i.key === a.page)) base.push({ key: a.page, label: a.label, file: a.page, added: true }); });
    const ord = c.order || [], pos = (it) => { const i = ord.indexOf(it.key); return i < 0 ? 1e6 + base.indexOf(it) : i; };
    return base.slice().sort((x, y) => pos(x) - pos(y)).map((i) => ({ ...i, label: (c.rename || {})[i.key] || i.label, hidden: (c.hide || []).includes(i.key) }));
  }
  const menuItem = (key) => menuItems().find((i) => i.key === key);
  const inMenu = (f) => { const it = menuItem(f); return !!it && !it.hidden; };
  function setNav(fn) {
    setGlobal((g) => {
      const c = g.nav || {};
      const n = { hide: [...(c.hide || [])], order: [...(c.order || [])], add: (c.add || []).map((a) => ({ ...a })), rename: { ...(c.rename || {}) } };
      fn(n);
      const out = {};
      if (n.hide.length) out.hide = n.hide;
      if (n.order.length) out.order = n.order;
      if (n.add.length) out.add = n.add;
      if (Object.keys(n.rename).length) out.rename = n.rename;
      if (Object.keys(out).length) g.nav = out; else delete g.nav;
    });
  }
  function menuUnavailable() {
    if (!navKitOk()) { toast(me.user.role === 'owner' ? 'כדי לשלוט בתפריט צריך קודם לעדכן את ערכת העריכה באתר (הכפתור בראש הפאנל).' : 'כדי לשלוט בתפריט, בקשו מהסוכנות לעדכן את ערכת העריכה באתר.', true); return true; }
    if (!E.nav.length) { toast('לא זוהה תפריט באתר הזה, אז אי אפשר לשלוט בו מכאן.', true); return true; }
    return false;
  }
  function menuToggle(key) {                       // the eye on a menu item
    if (menuUnavailable()) return;
    const it = menuItem(key); if (!it) return;
    setNav((n) => {
      if (it.added) { n.add = n.add.filter((a) => a.page !== key); n.order = n.order.filter((k) => k !== key); delete n.rename[key]; }
      else n.hide = it.hidden ? n.hide.filter((x) => x !== key) : [...new Set([...n.hide, key])];
    });
    toast(it.added ? 'העמוד הוסר מהתפריט.' : it.hidden ? 'הפריט מוצג שוב בתפריט.' : 'הפריט הוסתר מהתפריט (הוא לא נמחק).');
  }
  function toggleMenu(file) {                      // the eye on a page row: shows / hides its menu item, or adds the page to the menu
    if (menuUnavailable()) return;
    if (menuItem(file)) return menuToggle(file);
    setNav((n) => { n.add.push({ page: file, label: defaultMenuLabel(file) }); if (n.order.length) n.order.push(file); });
    toast('העמוד נוסף לסוף התפריט.');
  }
  function menuRename(key, label) {
    setNav((n) => {
      const a = n.add.find((x) => x.page === key);
      if (a) a.label = label;
      else { const base = (E.nav.find((i) => i.key === key) || {}).label; if (label && label !== base) n.rename[key] = label; else delete n.rename[key]; }
    });
  }
  function menuMove(key, to) {                     // to: new index in the visible list
    const keys = menuItems().map((i) => i.key), from = keys.indexOf(key);
    if (from < 0) return;
    keys.splice(from, 1); keys.splice(Math.max(0, Math.min(keys.length, to)), 0, key);
    setNav((n) => { n.order = keys; });
  }
  function renameDialog(key) {
    const it = menuItem(key); if (!it) return;
    const input = h('input', { type: 'text', value: it.label, maxlength: 40 });
    const close = () => { dlg.close(); dlg.remove(); };
    const ok = h('button', { class: 'btn primary', onclick: () => { const v = input.value.trim().slice(0, 40); if (!v || /[<>]/.test(v)) { input.focus(); return; } menuRename(key, v); close(); } }, 'שמירה');
    const dlg = h('dialog', {}, h('h2', {}, 'שם בתפריט'), h('p', { class: 'muted' }, 'כך הפריט ייקרא בתפריט האתר.'),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'שם'), input), h('menu', {}, h('button', { class: 'btn ghost', onclick: close }, 'ביטול'), ok));
    dlg.addEventListener('cancel', close);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ok.click(); });
    document.body.append(dlg); dlg.showModal(); input.select();
  }
  async function updateKitNow(btn) {
    btn.disabled = true;
    try { await api('POST', `/admin/sites/${siteId}/connect`); toast('הערכה עודכנה. האתר יתפרסם בעוד כדקה, ואז רעננו את העורך.'); }
    catch (e) { toast(e.message, true); btn.disabled = false; }
  }
  const setSeo = (f, seo) => mutate(() => { const pg = (E.edits.pages[f] ||= { els: {} }); if (seo && Object.keys(seo).length) pg.seo = seo; else delete pg.seo; }, { force: true });

  /* page settings: menu, address (URL), search & sharing (SEO), duplicate / delete */
  function pageSettings(f) {
    const copies = site.copies || [], max = site.maxCopies || 10, isCopy = copies.some((c) => c.file === f), owner = me.user.role === 'owner';
    const menuOk = navKitOk() && E.nav.length > 0, cur = menuItem(f), seo0 = ((E.edits.pages[f] || {}).seo) || {};
    const host = new URL(site.url).host, dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '';
    const stem = f.slice(dir.length).replace(/\.html?$/i, '');
    const show = h('input', { type: 'checkbox', id: 'ps-show', checked: !!cur && !cur.hidden, disabled: !menuOk, style: 'width:auto' });
    const label = h('input', { type: 'text', id: 'ps-label', maxlength: 40, value: cur ? cur.label : defaultMenuLabel(f), disabled: !menuOk, placeholder: 'השם שיופיע בתפריט' });
    const slug = h('input', { type: 'text', id: 'ps-slug', dir: 'ltr', value: stem, disabled: !isCopy, maxlength: 40, spellcheck: false, style: 'flex:1;min-width:0' });
    const sTitle = h('input', { type: 'text', id: 'ps-seo-title', maxlength: 120, value: seo0.title || '', placeholder: E.titles[f] || pageLabel(f) });
    const sDesc = h('textarea', { id: 'ps-seo-desc', maxlength: 320, rows: 3, placeholder: 'משפט או שניים שיופיעו מתחת לכותרת בתוצאות החיפוש' }); sDesc.value = seo0.desc || '';
    const sNo = h('input', { type: 'checkbox', id: 'ps-seo-noindex', checked: !!seo0.noindex, style: 'width:auto' });
    let sImage = seo0.image || '';
    const thumb = h('div', { class: 'thumb', style: 'width:120px;height:63px;flex:none' });
    const paintThumb = () => { const u = sImage ? (E.pending.get(sImage)?.dataUrl || new URL(sImage, site.url).href) : ''; thumb.style.backgroundImage = u ? `url("${u.replace(/["\\()\s]/g, encodeURIComponent)}")` : ''; thumb.textContent = u ? '' : 'אין תמונה'; };
    paintThumb();
    const pickImg = h('button', { class: 'btn mint small', type: 'button', onclick: async () => {
      const file = await pickFile(); if (!file) return;
      try { const im = await processImage(file); E.pending.set(im.path, im); sImage = im.path; paintThumb(); } catch (e) { toast(e.message, true); }
    } }, 'בחירת תמונה');
    const noImg = h('button', { class: 'link', type: 'button', onclick: () => { sImage = ''; paintThumb(); } }, 'הסרה');
    const prevT = h('div', { class: 'serp-t' }), prevU = h('div', { class: 'serp-u' }), prevD = h('div', { class: 'serp-d' });
    const paintPrev = () => { prevT.textContent = sTitle.value.trim() || sTitle.placeholder; prevU.textContent = host + '/' + dir + (f === site.pages[0] ? '' : slug.value.trim() + '.html'); prevD.textContent = sDesc.value.trim() || 'כאן יופיע התיאור שתכתבו.'; };
    [sTitle, sDesc, slug].forEach((x) => x.addEventListener('input', paintPrev)); paintPrev();
    const cnt = h('small', { class: 'muted' }); const paintCnt = () => { cnt.textContent = `${sDesc.value.length}/160 תווים מומלצים`; }; sDesc.addEventListener('input', paintCnt); paintCnt();
    const err = h('p', { class: 'error', hidden: true });
    const close = () => { dlg.close(); dlg.remove(); };
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    const save = h('button', { class: 'btn primary', onclick: async () => {
      err.hidden = true;
      const want = slug.value.trim().toLowerCase(), lab = label.value.trim();
      if (menuOk && show.checked && (!lab || /[<>]/.test(lab))) return fail('כתבו שם לתפריט (בלי סימנים מיוחדים).');
      if (isCopy && want !== stem && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(want)) return fail('הכתובת יכולה להכיל רק אותיות באנגלית, ספרות ומקפים.');
      let file = f;
      if (isCopy && want !== stem) {
        if (isDirty()) return fail('יש שינויים שלא פורסמו. פרסמו אותם קודם, ואז שנו כתובת.');
        save.disabled = true; save.textContent = 'משנה כתובת…';
        try {
          const r = await api('PATCH', `/sites/${siteId}/pages`, { file: f, slug: want });
          Object.assign(site, r.site); file = r.file;
          await resyncEdits();
          if (E.page === f) E.page = file;
        } catch (e) { save.disabled = false; save.textContent = 'שמירה'; return fail(e.message); }
      }
      if (menuOk) {
        const it = menuItem(file);
        if (show.checked && !it) toggleMenu(file);
        else if (!show.checked && it && !it.hidden) menuToggle(file);
        else if (show.checked && it && it.hidden) menuToggle(file);
        if (show.checked && menuItem(file) && lab !== menuItem(file).label) menuRename(file, lab);
      }
      const seo = {};
      if (sTitle.value.trim()) seo.title = sTitle.value.trim();
      if (sDesc.value.trim()) seo.desc = sDesc.value.trim();
      if (sImage) seo.image = sImage;
      if (sNo.checked) seo.noindex = true;
      if (JSON.stringify(seo) !== JSON.stringify(seo0)) setSeo(file, seo);
      close(); paintPages(); renderInsp();
      if (file !== f) { toast('הכתובת שונתה ל-' + host + '/' + file + '. פרסמו כדי לעדכן את התפריט באתר.'); if (E.page === file) waitPageLive(file); }
      else toast('נשמר. הוא יופיע באתר אחרי "פרסום באתר".');
    } }, 'שמירה');
    const sec = (t, ...kids) => h('fieldset', { class: 'ps-sec' }, h('legend', {}, t), ...kids);
    const dlg = h('dialog', { class: 'ps-dlg' }, h('h2', {}, 'הגדרות העמוד'), h('p', { class: 'muted' }, pageLabel(f)),
      sec('בתפריט האתר',
        !menuOk && h('p', { class: 'pg-note', style: 'margin:0 0 10px' }, !navKitOk() ? (owner ? 'כדי לשלוט בתפריט צריך לעדכן את ערכת העריכה באתר.' : 'כדי לשלוט בתפריט, בקשו מהסוכנות לעדכן את ערכת העריכה.') : 'לא זוהה תפריט באתר הזה.'),
        h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:10px' }, show, h('span', { class: 'lbl', style: 'margin:0' }, 'מוצג בתפריט האתר')),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'השם בתפריט'), label)),
      sec('כתובת העמוד',
        h('div', { style: 'display:flex;align-items:center;gap:6px;direction:ltr' }, h('span', { class: 'muted' }, host + '/' + dir), slug, h('span', { class: 'muted' }, '.html')),
        h('small', { class: 'muted' }, isCopy ? 'אותיות באנגלית קטנות, ספרות ומקפים. הכתובת הישנה תפסיק לעבוד.' : 'העמוד הזה הוא חלק מהאתר המקורי ומקושר מהקוד שלו, ולכן את הכתובת שלו משנה הסוכנות.')),
      sec('גוגל ושיתוף (SEO)',
        h('div', { class: 'serp', dir: 'rtl' }, prevU, prevT, prevD),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'כותרת בגוגל'), sTitle),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'תיאור לגוגל ולשיתוף'), sDesc, cnt),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'תמונה שתופיע בשיתוף בוואטסאפ ובפייסבוק'), h('div', { style: 'display:flex;gap:10px;align-items:center' }, thumb, pickImg, noImg)),
        h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:10px' }, sNo, h('span', { class: 'lbl', style: 'margin:0' }, 'לא להציג את העמוד בגוגל'))),
      err,
      h('div', { class: 'pg-actions', style: 'padding:6px 0 0' },
        copies.length < max && h('button', { class: 'btn small', onclick: () => { close(); E.page = f; paintPages(); newPageDialog(); } }, 'שכפול העמוד'),
        isCopy && h('button', { class: 'btn small danger', onclick: () => { close(); E.page = f; paintPages(); deleteCurrentPage(); } }, 'מחיקת העמוד'),
        h('a', { class: 'btn small ghost', href: new URL(f, site.url).href, target: '_blank', rel: 'noopener' }, 'פתיחה באתר ↗')),
      h('menu', {}, h('button', { class: 'btn ghost', onclick: close }, 'ביטול'), save));
    dlg.addEventListener('cancel', close);
    document.body.append(dlg); dlg.showModal(); (menuOk ? label : sTitle).focus();
  }
  function openPage(f) {
    if (f !== E.page) { E.page = f; E.unit = null; paintPages(); renderInsp(); loadFrame(); }
    if (window.innerWidth <= 900) setPanel(false);
  }
  function svgEye(open) {
    const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '20'); s.setAttribute('height', '20'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    const add = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); s.append(e); };
    add('path', { d: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z' });
    if (open) add('circle', { cx: '12', cy: '12', r: '3' }); else add('path', { d: 'M3 3l18 18' });
    return s;
  }
  const kindLabel = (it) => (it.file ? 'עמוד' : it.key.startsWith('#') ? 'קטע בדף' : 'קישור');
  let dragKey = null;
  function paintPanel() {
    if (!panelOpen) return;
    const copies = site.copies || [], max = site.maxCopies || 10, kitOk = navKitOk(), owner = me.user.role === 'owner', menuKnown = kitOk && E.nav.length > 0;
    const notes = [
      !kitOk && E.ready && h('div', { class: 'pg-note' }, owner ? 'כדי להציג, להסתיר, לשנות שם ולסדר את התפריט צריך לעדכן את ערכת העריכה באתר.' : 'כדי לשלוט בתפריט, בקשו מהסוכנות לעדכן את ערכת העריכה.',
        owner && h('button', { class: 'btn primary small', style: 'margin-top:8px', onclick: (ev) => updateKitNow(ev.currentTarget) }, 'עדכון הערכה עכשיו')),
      kitOk && E.ready && !E.nav.length && h('p', { class: 'pg-note' }, 'לא זוהה תפריט באתר. אפשר להחליף בין עמודים, אבל לא לשלוט בתפריט.')];
    let body;
    if (E.ptab === 'menu') {
      const items = menuItems(), inList = new Set(items.map((i) => i.key)), pagesLeft = site.pages.filter((f) => !inList.has(f));
      const rows = items.map((it, i) => {
        const row = h('li', { class: 'mn-item' + (it.hidden ? ' off' : ''), draggable: menuKnown ? 'true' : 'false', 'data-key': it.key },
          h('span', { class: 'mn-grip', 'aria-hidden': 'true', title: 'גררו כדי לשנות מקום' }, '⠿'),
          h('span', { class: 'mn-txt' }, h('b', {}, it.label), h('small', {}, kindLabel(it) + (it.hidden ? ' · מוסתר' : ''))),
          h('button', { class: 'pg-eye', 'aria-pressed': String(!it.hidden), title: it.hidden ? 'מוסתר. לחיצה מחזירה אותו' : 'מוצג. לחיצה מסתירה אותו', 'aria-label': (it.hidden ? 'הצגה בתפריט: ' : 'הסתרה מהתפריט: ') + it.label, onclick: () => menuToggle(it.key) }, svgEye(!it.hidden)),
          h('button', { class: 'pg-more', title: 'שינוי שם', 'aria-label': 'שינוי שם: ' + it.label, onclick: () => renameDialog(it.key) }, '✎'),
          h('span', { class: 'mn-arrows' },
            h('button', { title: 'למעלה', 'aria-label': 'הזזה למעלה: ' + it.label, disabled: i === 0, onclick: () => menuMove(it.key, i - 1) }, '▲'),
            h('button', { title: 'למטה', 'aria-label': 'הזזה למטה: ' + it.label, disabled: i === items.length - 1, onclick: () => menuMove(it.key, i + 1) }, '▼')));
        row.addEventListener('dragstart', (ev) => { dragKey = it.key; ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', it.key); } catch { /* ignore */ } row.classList.add('drag'); });
        row.addEventListener('dragend', () => { dragKey = null; row.classList.remove('drag'); panel.querySelectorAll('.mn-item').forEach((x) => x.classList.remove('over-top', 'over-bot')); });
        row.addEventListener('dragover', (ev) => { if (!dragKey || dragKey === it.key) return; ev.preventDefault(); const r = row.getBoundingClientRect(), top = ev.clientY < r.top + r.height / 2; row.classList.toggle('over-top', top); row.classList.toggle('over-bot', !top); });
        row.addEventListener('dragleave', () => row.classList.remove('over-top', 'over-bot'));
        row.addEventListener('drop', (ev) => { ev.preventDefault(); if (!dragKey || dragKey === it.key) return; const r = row.getBoundingClientRect(), after = ev.clientY >= r.top + r.height / 2, k = dragKey; dragKey = null; const keys = items.map((x) => x.key).filter((x) => x !== k); menuMove(k, keys.indexOf(it.key) + (after ? 1 : 0)); });
        return row;
      });
      const sel = h('select', { 'aria-label': 'עמוד להוספה לתפריט' }, pagesLeft.map((f) => h('option', { value: f }, pageLabel(f))));
      body = [h('p', { class: 'pg-hint' }, 'גררו פריט (או השתמשו בחצים) כדי לשנות את הסדר. העין מסתירה בלי למחוק.'),
        menuKnown ? h('ul', { class: 'mn-list' }, rows) : null,
        menuKnown && pagesLeft.length ? h('div', { class: 'mn-add' }, sel, h('button', { class: 'btn small mint', onclick: () => sel.value && toggleMenu(sel.value) }, '＋ הוספה לתפריט')) : null];
    } else {
      body = [h('ul', { class: 'pg-list' }, site.pages.map((f) => {
        const it = menuItem(f), on = !!it && !it.hidden, lock = (site.textOnly || []).includes(f) && !owner;
        const status = !menuKnown ? '' : on ? 'בתפריט' + (it.label ? ': ' + it.label : '') : it ? 'מוסתר מהתפריט' : 'לא בתפריט';
        return h('li', { class: 'pg-item' + (f === E.page ? ' on' : '') },
          h('div', { class: 'pg-row' },
            h('button', { class: 'pg-main', 'aria-current': f === E.page ? 'page' : 'false', title: f, onclick: () => openPage(f) },
              h('span', { class: 'pg-ico', 'aria-hidden': 'true' }, f === site.pages[0] ? '⌂' : '▤'),
              h('span', { class: 'pg-txt' }, h('b', {}, (lock ? '🔒 ' : '') + pageLabel(f)), status && h('small', { 'data-menu': on ? '1' : '0' }, status))),
            h('button', { class: 'pg-eye', 'aria-pressed': String(menuKnown ? on : true), 'data-na': menuKnown ? '0' : '1',
              title: !menuKnown ? 'הצגה והסתרה בתפריט' : on ? 'מוצג בתפריט. לחיצה מסתירה אותו' : 'לא מוצג בתפריט. לחיצה מוסיפה אותו',
              'aria-label': (on ? 'הסתרה מהתפריט: ' : 'הצגה בתפריט: ') + pageLabel(f), onclick: () => toggleMenu(f) }, svgEye(menuKnown ? on : true)),
            h('button', { class: 'pg-more', title: 'הגדרות העמוד: תפריט, כתובת וגוגל', 'aria-label': 'הגדרות העמוד: ' + pageLabel(f), onclick: () => pageSettings(f) }, '⚙')));
      })),
        copies.length < max && h('button', { class: 'btn small mint pg-new', onclick: newPageDialog }, '＋ עמוד חדש')];
    }
    panel.replaceChildren(...[
      h('div', { class: 'pg-head' }, h('h3', {}, 'האתר שלי'),
        h('button', { class: 'pg-close', 'aria-label': 'סגירת הפאנל', title: 'צמצום', onclick: () => setPanel(false) }, '‹')),
      h('div', { class: 'pg-tabs', role: 'tablist' },
        h('button', { role: 'tab', 'aria-selected': String(E.ptab !== 'menu'), onclick: () => { E.ptab = 'pages'; paintPanel(); } }, `עמודים (${site.pages.length})`),
        h('button', { role: 'tab', 'aria-selected': String(E.ptab === 'menu'), onclick: () => { E.ptab = 'menu'; paintPanel(); } }, 'תפריט האתר')),
      ...notes, ...body].filter(Boolean));
  }

  shell([
    h('header', { class: 'top' },
      h('img', { class: 'brand', src: 'brand/logo-new-sm.webp', alt: 'Femme Digital', onclick: () => leave() }),
      h('span', { class: 'title' }, site.name),
      h('span', { class: 'chip', id: 'chip', 'data-s': 'clean' }, CHIP.clean),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost small', id: 'undo', title: 'ביטול פעולה', disabled: true, onclick: undo }, '↶ ביטול'),
      h('button', { class: 'btn ghost small', id: 'redo', title: 'חזרה על פעולה', disabled: true, onclick: redo }, '↷ שחזור'),
      h('button', { class: 'btn ghost small', onclick: showHistory }, 'גרסאות קודמות'),
      h('a', { class: 'btn ghost small', href: site.url, target: '_blank', rel: 'noopener' }, 'צפייה באתר ↗'),
      h('button', { class: 'btn primary', id: 'publish', disabled: true, onclick: publish }, 'פרסום באתר'),
      h('button', { class: 'btn ghost small', onclick: () => leave() }, 'יציאה')),
    h('div', { class: 'ed-main' },
      h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'גרירה לשינוי גודל העורך', title: 'גררו כדי להגדיל או להקטין את העורך. לחיצה כפולה: מעבר בין גדול לקטן' }, h('span', {})),
      h('aside', { class: 'insp' }, tabsEl, insp),
      h('section', { class: 'stage' },
        h('div', { class: 'stage-bar' },
          h('button', { class: 'btn small', id: 'pg-toggle', 'aria-expanded': String(panelOpen), 'aria-controls': 'pg-panel', onclick: () => setPanel(!panelOpen) }, '☰ עמודי האתר'),
          pagebar,
          h('span', { class: 'muted' }, 'תצוגה חיה'),
          h('span', { class: 'spacer' }),
          h('div', { class: 'seg' }, deviceBtn('desktop', 'מחשב'), deviceBtn('tablet', 'טאבלט'), deviceBtn('mobile', 'נייד'))),
        h('div', { class: 'stage-body' },
          h('div', { class: 'frame-wrap', id: 'frame-wrap', 'data-w': 'desktop' }, h('iframe', { id: 'frame', title: 'תצוגה מקדימה של האתר' })),
          panel))),
  ], { editor: true });

  (function splitter() {
    const sp = document.querySelector('.splitter'), main = document.querySelector('.ed-main');
    if (!sp || !main) return;
    const setH = (pct) => main.style.setProperty('--sh', Math.min(88, Math.max(18, pct)) + '%');
    let drag = false;
    sp.addEventListener('pointerdown', (e) => { drag = true; sp.setPointerCapture(e.pointerId); e.preventDefault(); });
    sp.addEventListener('pointermove', (e) => { if (!drag) return; const r = main.getBoundingClientRect(); setH(((e.clientY - r.top) / r.height) * 100); });
    const end = () => { drag = false; };
    sp.addEventListener('pointerup', end); sp.addEventListener('pointercancel', end);
    sp.addEventListener('dblclick', () => { const cur = parseFloat(main.style.getPropertyValue('--sh')) || 75; setH(cur > 60 ? 38 : 75); });
    sp.tabIndex = 0;
    sp.addEventListener('keydown', (e) => { const cur = parseFloat(main.style.getPropertyValue('--sh')) || 75; if (e.key === 'ArrowUp') { setH(cur - 5); e.preventDefault(); } if (e.key === 'ArrowDown') { setH(cur + 5); e.preventDefault(); } });
  })();

  /* Keyboard shortcuts (the page frame forwards its keys here as 'cms-key'): Delete, Ctrl+D / Ctrl+C then Ctrl+V, Alt+↑/↓, Esc, Enter, Ctrl+Z / Ctrl+Y / Ctrl+S */
  function shortcut(k) {
    const u = E.unit, lock = locked();
    const done = (msg) => { if (msg) toast(msg); return true; };
    if (k.ctrl && k.key === 's') { publish(); return true; }
    if (k.ctrl && k.key === 'z') { k.shift ? redo() : undo(); return true; }
    if (k.ctrl && k.key === 'y') { redo(); return true; }
    if (!u || lock) return false;
    if (k.key === 'Escape') { E.unit = null; frameSend({ type: 'cms-deselect' }); renderInsp(); return true; }
    if (k.key === 'Enter' && !k.ctrl && !k.alt) { if (u.kind === 'text') { frameSend({ type: 'cms-begin-edit' }); return true; } return false; }
    if (k.key === 'Delete' || k.key === 'Backspace') {
      const clone = u.clone;
      if (clone) { deleteCopy(clone); E.unit = null; renderInsp(); return done('האלמנט נמחק (Ctrl+Z לביטול)'); }
      if (E.kitVersion < DEL_KIT) { toggleHide(u.key); return done(u.hidden ? 'האלמנט מוצג שוב' : 'האלמנט הוסתר מהאתר (מחיקה מלאה אחרי עדכון הערכה)'); }
      removeEl(u.key); E.unit = null; renderInsp();
      return done('האלמנט נמחק (Ctrl+Z לביטול)');
    }
    if (k.ctrl && k.key === 'd') { duplicateEl(u.key); return done('האלמנט שוכפל'); }
    if (k.ctrl && k.key === 'c') { E.clip = u.key; return done('האלמנט הועתק. Ctrl+V מדביק עותק'); }
    if (k.ctrl && k.key === 'v') { if (!E.clip) return false; duplicateEl(E.clip); return done('הודבק עותק'); }
    if (k.alt && k.key === 'ArrowUp') { if (u.canUp) moveEl(u.key, -1); return true; }
    if (k.alt && k.key === 'ArrowDown') { if (u.canDown) moveEl(u.key, 1); return true; }
    return false;
  }
  window.__cmsShortcut = shortcut;
  document.addEventListener('keydown', function ks(e) {
    if (!$('#frame')) { document.removeEventListener('keydown', ks); return; }
    if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
    const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, mod = e.ctrlKey || e.metaKey;
    if (typing) { if (mod && key === 's') { e.preventDefault(); publish(); } return; }
    if (mod && key === 'c' && String(getSelection()).length) return;     // copying selected text from the panel
    if (shortcut({ key, ctrl: mod, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
  });

  paintPages();
  paintPanel();
  renderInsp();
  loadFrame();
}

/* ======================= boot ======================= */
go().catch((e) => { console.error(e); toast(e.message, true); });
