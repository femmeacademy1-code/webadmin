import { moneyView, moneyEvents, summary, passwordView, unsaved, reset } from './money.js';
const app = document.getElementById('app'), nav = document.getElementById('nav');
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const inline=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>');
function md(t){let out='',list='',rows=[];
 const flush=()=>{if(list){out+='</'+list+'>';list=''}if(rows.length){const r=rows.filter(x=>!/^\|[\s\-|:]+\|$/.test(x)).map(x=>x.slice(1,-1).split('|'));out+='<div class="tw"><table>'+r.map((c,i)=>'<tr>'+c.map(v=>i?'<td>'+inline(v.trim())+'</td>':'<th>'+inline(v.trim())+'</th>').join('')+'</tr>').join('')+'</table></div>';rows=[]}};
 for(const line of t.split('\n')){const l=line.trim();let m;
  if(l.startsWith('|')){rows.push(l);continue}
  if(m=l.match(/^(#{1,4}) (.*)/)){flush();const n=Math.min(m[1].length,3);out+=`<h${n}>${inline(m[2])}</h${n}>`}
  else if(m=l.match(/^(-|\d+\.) (.*)/)){const want=m[1]==='-'?'ul':'ol';if(list!==want){flush();list=want;out+='<'+want+'>'}out+='<li>'+inline(m[2])+'</li>'}
  else{flush();if(l)out+='<p>'+inline(l)+'</p>'}}
 flush();return out}
let me = null, course = { modules: [] }, tasks = [], done = {}, rates = {};

async function api(method, path, data, type) {
  const res = await fetch(path, { method, headers: data === undefined ? {} : { 'content-type': type || 'application/json' }, body: data === undefined ? undefined : type ? data : JSON.stringify(data) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'הפעולה נכשלה (' + res.status + ')');
  return out;
}
async function load() {
  const d = await api('GET', '/api/me');
  me = d.user; course = d.course || { modules: [] }; tasks = d.tasks || []; done = d.done || {}; rates = d.rates || {};
}
const all = () => course.modules.flatMap((m) => m.lessons);
const link = (id) => '#lesson-' + id.replace('.', '-');
const admin = () => me?.role === 'admin';
const card = (t, v) => `<div class="card"><div>${t}</div><div class="big">${v}</div></div>`;
const field = (name, label, attrs = '') => `<label>${label}<input name="${name}" ${attrs} required></label>`;
const pass = (name, label, ac = 'current-password') => field(name, label, `type="password" autocomplete="${ac}" dir="ltr"`);
const userField = field('username', 'שם משתמשת', 'autocomplete="username" autocapitalize="none" dir="ltr"');

const login = () => `<div class="hero"><img src="crown.png" alt=""><h1>מזומנות 💸</h1><p>כסף, ביטחון ועצמאות כלכלית</p></div>
<form class="card" data-form="login" style="margin:auto">${userField}${pass('password', 'סיסמה')}<button class="btn">כניסה</button><p class="err" role="alert"></p><p><a href="#setup">מנהלת? כניסה ראשונה או איפוס סיסמה</a></p></form>`;
const setup = () => `<h1>סיסמת מנהלת</h1><form class="card" data-form="setup">
<label>מי את<select name="username"><option value="roni">רוני</option><option value="orin">אורין</option></select></label>
${pass('agencyPassword', 'סיסמת הניהול של הסוכנות')}${pass('password', 'סיסמה חדשה שלך (8 תווים לפחות)', 'new-password')}<button class="btn">לשמור ולהיכנס</button><p class="err" role="alert"></p></form>`;

function home() {
  const n = all().filter((l) => done[l.id]).length, next = all().find((l) => !done[l.id]);
  return `<h1>היי ${esc(me.name)} 👑</h1><h2>ההתקדמות שלך</h2><div class="card">${n} מתוך ${all().length} שיעורים<div class="bar"><i style="width:${all().length ? (n / all().length) * 100 : 0}%"></i></div>${next ? `<a class="btn" href="${link(next.id)}">לשיעור הבא: ${esc(next.name)}</a>` : ''}</div>
${tasks.length ? `<h2>משימות מהמורות</h2><div class="card">${tasks.map((t) => `<div class="row">${esc(t)}</div>`).join('')}</div>` : ''}
<div id="summary"></div>`;
}
const lessons = () => `<h1>השיעורים והמצגות</h1>${course.modules.map((m) => `<h2>${esc(m.title)}</h2><div class="card">${m.lessons.map((l) => `<div class="row"><a href="${link(l.id)}">${done[l.id] ? '✓ ' : ''}${esc(l.id)} ${esc(l.name)}</a><span class="tag">${l.draft ? 'טיוטה' : esc(l.where)}</span></div>`).join('')}${admin() ? `<a class="btn lite" href="#guide-${esc(m.m)}">מדריך המרצה</a>` : ''}</div>`).join('') || '<p class="note">עוד אין שיעורים.</p>'}`;
function lesson(id) {
  const list = all(), l = list.find((x) => x.id === id);
  if (!l) return lessons();
  const next = list[list.indexOf(l) + 1], mod = course.modules.find((m) => m.lessons.includes(l));
  const slides = Array.from({ length: l.slides }, (_, k) => `<div class="sl" role="img" aria-label="שקף ${k + 1} מתוך ${l.slides}" style="background-image:url(/api/deck/${l.id});background-size:100% ${l.slides * 100}%;background-position:0 ${l.slides > 1 ? (k / (l.slides - 1)) * 100 : 0}%"></div>`).join('');
  return `<p><a href="#lessons">לכל השיעורים</a></p><h1>${esc(l.id)} ${esc(l.name)}</h1><span class="tag">${esc(l.where)}</span> ${admin() ? `<a class="btn lite" href="#edit-${l.id.replace('.', '-')}">עריכה</a>` : ''}
${slides ? `<h2>המצגת</h2><div class="slides" id="slides">${slides}</div><button class="btn lite" data-slide="-1">שקף קודם</button><button class="btn lite" data-slide="1">שקף הבא</button>` : ''}
<div class="card" style="margin-top:22px">${md(l.body)}</div>
${mod.intro.trim() ? `<details class="card"><summary>פתיחה ונתונים של המודול</summary>${md(mod.intro)}</details>` : ''}
${admin() ? '' : `<label class="note"><input type="checkbox" data-done="${l.id}" ${done[l.id] ? 'checked' : ''}>סיימתי את השיעור והמשימה</label>`}
${next ? `<a class="btn" href="${link(next.id)}">לשיעור הבא</a>` : ''}`;
}
function edit(id) {
  const l = all().find((x) => x.id === id) || { id: '', name: '', where: '', body: '', draft: true };
  return `<p><a href="#lessons">לכל השיעורים</a></p><h1>${l.id ? 'עריכת שיעור ' + esc(l.id) : 'שיעור חדש'}</h1><form class="card" data-form="lesson" style="max-width:none">
${l.id ? `<input type="hidden" name="id" value="${esc(l.id)}">` : field('id', 'מספר שיעור (למשל 9.4)', 'pattern="\\d{1,2}\\.\\d{1,2}" dir="ltr"')}
${field('name', 'שם השיעור', `value="${esc(l.name)}"`)}<label>איפה (מפגש, בבית)<input name="where" value="${esc(l.where)}"></label>
<label>תוכן<textarea name="body">${esc(l.body)}</textarea></label><label><input type="checkbox" name="draft" ${l.draft ? 'checked' : ''}>טיוטה, התלמידות לא רואות</label><button class="btn">לשמור</button><p class="err" role="alert"></p></form>`;
}
const RATE_LABELS = { year: 'שנת הנתונים', depEmployee: 'פנסיה שכירה: תגמולי עובדת %', depEmployer: 'תגמולי מעסיק %', depSeverance: 'פיצויים %', selfLow: 'פנסיה עצמאית: שיעור ראשון %', selfHigh: 'שיעור שני %', selfStep: 'עד איזו הכנסה שנתית השיעור הראשון', selfCap: 'תקרת ההכנסה לחובה', studyEmployer: 'השתלמות: מעסיק %', studyEmployee: 'השתלמות: עובדת %', studySalaryCap: 'השתלמות: תקרת שכר בחודש', studyDeduct: 'השתלמות לעצמאית: ניכוי %', studyDeductMax: 'תקרת הניכוי בשנה', studyExemptCap: 'תקרת הפקדה עם פטור על הרווח', gemelCap: 'גמל להשקעה: תקרה שנתית' };
async function manage() {
  const { students } = await api('GET', '/api/admin/students');
  return `<h1>שלום ${esc(me.name)}</h1><div class="grid">${card('שיעורים', all().length)}${card('תלמידות', students.length)}</div>
<h2>תלמידות</h2><p class="note">מוצגת התקדמות בלימוד בלבד.</p><div class="card">${students.map((s) => `<div class="row"><span><b>${esc(s.name)}</b> <span class="mut">${esc(s.username)}</span></span><span>${s.done} מתוך ${all().length} <button class="btn lite" data-remove="${esc(s.username)}">להסיר</button></span></div>`).join('') || 'עוד אין תלמידות.'}</div>
<form class="card" data-form="student"><h3>הוספת תלמידה</h3>${field('name', 'שם')}${userField}${pass('password', 'סיסמה ראשונית (8 תווים לפחות)', 'new-password')}<label><input type="checkbox" name="reset">תלמידה קיימת: להחליף לה סיסמה</label><button class="btn">לשמור</button><p class="err" role="alert"></p></form>
<h2>משימות לתלמידות</h2><form class="card" data-form="tasks" style="max-width:none"><label>משימה בכל שורה<textarea class="short" name="tasks">${esc(tasks.join('\n'))}</textarea></label><button class="btn">לשמור</button><p class="err" role="alert"></p></form>
<h2>המספרים של השנה</h2><details class="card"><summary>תקרות ושיעורים שהכלים מחשבים לפיהם (שנת ${esc(rates.year)})</summary><form data-form="rates">${Object.entries(RATE_LABELS).map(([k, l]) => field(k, l, `type="number" step="any" min="0" value="${esc(rates[k])}" dir="ltr"`)).join('')}<button class="btn">לשמור</button><p class="err" role="alert"></p></form></details>
<h2>תוכן הקורס</h2><a class="btn alt" href="#edit">שיעור חדש</a>
<form class="card" data-form="import"><label>טעינת הקורס מקובץ (מחליף את כל השיעורים)<input type="file" name="file" accept="application/json,.json" required></label><button class="btn">לטעון</button><p class="err" role="alert"></p></form>`;
}
async function render() {
  let [page, a, b] = (location.hash.slice(1) || 'home').split('-');
  const items = !me ? [] : admin() ? [['office', 'לקוחות וקיזוזים'], ['home', 'ניהול קורסים']] : [['home', 'ראשי'], ['money', 'הכסף שלי'], ['future', 'העתיד שלי'], ['lessons', 'שיעורים ומצגות'], ['account', 'סיסמה']];
  nav.innerHTML = items.map(([k, l]) => (k === 'office' ? `<a href="/office">${l}</a>` : `<a href="#${k}" class="${page === k || (admin() && k === 'home') ? 'on' : ''}">${l}</a>`)).join('') + (me ? '<a href="#home" data-logout>יציאה</a>' : '');
  try {
    let html;
    if (!me) html = page === 'setup' ? setup() : login();
    else if (!admin() && (!me.own || page === 'account')) html = passwordView(me);
    else if ((page === 'money' || page === 'future') && !admin()) html = await moneyView(api, me, page, rates);
    else if (page === 'lessons') html = lessons();
    else if (page === 'lesson') html = lesson(a + '.' + b);
    else if (page === 'edit' && admin()) html = edit(a ? a + '.' + b : '');
    else if (page === 'guide' && admin()) html = `<p><a href="#lessons">לכל השיעורים</a></p><div class="card">${md((await api('GET', '/api/admin/guide/' + encodeURIComponent(a))).guide || 'אין מדריך.')}</div>`;
    else html = admin() ? await manage() : home();
    // The courses the admins manage. Only courses that are ready appear here.
    if (me && admin()) html = `<div class="subnav"><b>מזומנות</b><a href="#home" class="${page === 'home' ? 'on' : ''}">תלמידות ותוכן</a><a href="#lessons" class="${page === 'home' ? '' : 'on'}">שיעורים ומצגות</a></div>` + html;
    app.innerHTML = html;
    if (me && !admin() && me.own && page === 'home') summary(api, document.getElementById('summary'));
  } catch (e) { app.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  scrollTo(0, 0);
}

/* The import file holds the lessons, the guides and one picture per deck (base64). */
async function importCourse(file, say) {
  const data = JSON.parse(await file.text());
  say('טוענת שיעורים...');
  await api('PUT', '/api/admin/course', { course: data.course, guides: data.guides });
  const decks = Object.entries(data.decks || {});
  for (const [i, [id, b64]] of decks.entries()) {
    say(`טוענת מצגות: ${i + 1} מתוך ${decks.length}`);
    await api('PUT', '/api/admin/deck/' + id, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), 'image/webp');
  }
}

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form;
  if (!kind) return;
  const button = f.querySelector('button'), err = f.querySelector('.err');
  const v = Object.fromEntries(new FormData(f));
  button.disabled = true; err.textContent = '';
  try {
    if (kind === 'password') { await api('PUT', '/api/password', v); await load(); location.hash = 'home'; await render(); }
    else if (kind === 'login' || kind === 'setup') { await api('POST', '/api/' + kind, v); await load(); location.hash = 'home'; }
    else if (kind === 'student') { await api('POST', '/api/admin/students', { ...v, reset: !!v.reset }); }
    else if (kind === 'rates') { rates = (await api('PUT', '/api/admin/rates', { rates: v })).rates; }
    else if (kind === 'tasks') { tasks = (await api('PUT', '/api/admin/tasks', { tasks: v.tasks.split('\n') })).tasks; }
    else if (kind === 'lesson') {
      const old = all().find((l) => l.id === v.id);
      course = (await api('PUT', '/api/admin/lesson/' + v.id, { ...v, slides: old?.slides || 0, draft: !!v.draft })).course;
      location.hash = link(v.id).slice(1); return;
    } else if (kind === 'import') { await importCourse(v.file, (t) => { err.textContent = t; }); await load(); }
    await render();
  } catch (x) { err.textContent = x.message; button.disabled = false; }
});
app.addEventListener('click', async (e) => {
  const { slide, remove } = e.target.dataset;
  if (slide) { const el = document.getElementById('slides'); el.scrollBy({ left: -slide * (el.clientWidth + 12), behavior: 'smooth' }); }
  if (remove) {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'בטוח להסיר?'; return; }
    await api('DELETE', '/api/admin/students/' + encodeURIComponent(remove)); render();
  }
});
app.addEventListener('change', async (e) => {
  const id = e.target.dataset.done;
  if (id) try { done = (await api('PUT', '/api/done', { lesson: id, done: e.target.checked })).done; } catch { e.target.checked = !e.target.checked; }
});
nav.addEventListener('click', async (e) => {
  if (e.target.matches('[data-logout]')) { e.preventDefault(); await api('POST', '/api/logout', {}); me = null; reset(); location.hash = 'home'; render(); }
});
addEventListener('hashchange', render);
addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
moneyEvents(app, api, () => me, render);
load().then(render, () => { app.innerHTML = '<p class="note">אין חיבור לשרת. נסי לרענן.</p>'; });
