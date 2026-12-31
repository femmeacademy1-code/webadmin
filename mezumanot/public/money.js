import { totals, empty, SCENARIOS, RATES } from './calc.js';
import { FUTURE_LISTS, futureScreen, OUTPUTS } from './future.js';

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const nis = (n) => '<bdi dir="ltr">' + Math.round(n).toLocaleString('en-US') + ' ₪</bdi>';
export const card = (t, v, sub = '') => `<div class="card"><div>${t}</div><div class="big">${v}</div><div class="mut">${sub}</div></div>`;
export const bar = (a, b) => `<div class="bar"><i style="width:${b > 0 ? Math.min(100, (a / b) * 100) : 0}%"></i></div>`;

let data = null, dirty = false, owner = '', view = 'money', rates = RATES;
export const unsaved = () => dirty;
export const reset = () => { data = null; dirty = false; owner = ''; };

export const passwordView = (me) => `<h1>${me.own ? 'החלפת סיסמה' : 'רגע לפני שמתחילות'}</h1>
${me.resetAt ? `<p class="note">הסיסמה שלך אופסה על ידי מנהלת ב־${new Date(me.resetAt).toLocaleDateString('he-IL')}.</p>` : ''}
${me.own ? '' : '<p class="note">קובעים סיסמה שרק את יודעת. אחר כך נפתחים השיעורים וכלי הכסף.</p>'}
<form class="card" data-form="password"><label>הסיסמה הנוכחית<input type="password" name="current" autocomplete="current-password" dir="ltr" required></label>
<label>סיסמה חדשה (8 תווים לפחות)<input type="password" name="password" autocomplete="new-password" dir="ltr" minlength="8" required></label><button class="btn">לשמור</button><p class="err" role="alert"></p></form>`;

export async function summary(api, el) {
  try {
    const { money } = await api('GET', '/api/money');
    if (!el.isConnected) return;
    if (!money) { el.innerHTML = '<p class="note">עוד לא הזנת נתונים. <a href="#money">להתחיל את "הכסף שלי"</a></p>'; return; }
    const t = totals(money);
    el.innerHTML = `<h2>תמונת מצב</h2><div class="grid">${card('הכנסה בחודש', nis(t.income))}${card(t.free < 0 ? 'פער לסגור' : 'כסף פנוי', nis(t.free))}${card('שווי נקי בלי פנסיה', nis(t.net))}${card('שווי נקי כולל פנסיה', nis(t.netPension))}</div>`;
  } catch (e) { el.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
}

/* One editable list: columns are [key, label, type, options]. */
const LISTS = {
  incomes: ['הכנסות בחודש (נטו)', [['name', 'מאיפה'], ['amount', 'סכום', 'number']]],
  expenses: ['הוצאות', [['name', 'על מה'], ['amount', 'סכום', 'number'], ['type', 'סוג', 'select', [['fixed', 'קבועה, בחודש'], ['variable', 'משתנה, בחודש'], ['annual', 'שנתית']]], ['essential', 'חיונית', 'checkbox']]],
  debts: ['חובות', [['name', 'איזה חוב'], ['balance', 'יתרה', 'number'], ['monthly', 'החזר בחודש', 'number'], ['rate', 'ריבית שנתית %', 'number']]],
  goals: ['יעדי חיסכון', [['name', 'היעד'], ['target', 'סכום היעד', 'number'], ['saved', 'נחסך', 'number'], ['monthly', 'בחודש', 'number']]],
};
const ASSETS = [['cash', 'עו״ש'], ['emergency', 'קרן חירום'], ['invest', 'השקעות'], ['study', 'קרן השתלמות'], ['pension', 'פנסיה']];

export const input = (path, value, type = 'text', options, label = '') => {
  if (type === 'select') return `<label>${label}<select data-p="${path}">${options.map(([v, t]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  if (type === 'checkbox') return `<label class="chk"><input type="checkbox" data-p="${path}" ${value ? 'checked' : ''}>${label}</label>`;
  return `<label>${label}<input type="${type}" data-p="${path}" value="${esc(value || '')}" ${type === 'number' ? 'min="0" step="any" inputmode="decimal"' : 'maxlength="80"'}></label>`;
};
Object.assign(LISTS, FUTURE_LISTS);
export const list = (key, data) => {
  const [title, cols] = LISTS[key];
  return `<h2>${title}</h2><div class="card">${data[key].map((r, i) => `<div class="line">${cols.map(([k, label, type, opt]) => input(`${key}.${i}.${k}`, r[k], type, opt, label)).join('')}<button type="button" class="btn lite" data-del="${key}.${i}">מחיקה</button></div>`).join('')}<button type="button" class="btn lite" data-add="${key}">להוסיף שורה</button></div>`;
};

function results() {
  const t = totals(data);
  const goals = data.goals.filter((g) => g.target > 0).map((g) => `<div class="row"><span>${esc(g.name || 'יעד')}</span><span>${nis(g.saved)} מתוך ${nis(g.target)}${g.monthly > 0 && g.saved < g.target ? ` · עוד ${Math.ceil((g.target - g.saved) / g.monthly)} חודשים` : ''}</span></div>${bar(g.saved, g.target)}`).join('');
  return `<div class="grid">${card('הכנסה', nis(t.income))}${card('הוצאות', nis(t.expenses), 'שנתיות מחולקות ב־12')}${card(t.free < 0 ? 'פער לסגור' : 'כסף פנוי', nis(t.free), 'אחרי חובות, יעדים' + (data.kind === 'self' ? ' ומסים' : ''))}</div>
<h2>קרן חירום</h2><div class="card">${nis(data.assets.emergency)} מתוך ${nis(t.emergencyGoal)}<div class="mut">הוצאות חיוניות והחזרי חוב (${nis(t.essential)}) כפול ${data.months} חודשים</div>${bar(data.assets.emergency, t.emergencyGoal)}</div>
${goals ? `<h2>היעדים שלי</h2><div class="card">${goals}</div>` : ''}
<h2>מחשבון חלוקה</h2>${t.free > 0 ? `<div class="tw"><table><tr><th>לאן</th>${Object.entries(SCENARIOS).map(([k, [name]]) => `<th><label class="chk"><input type="radio" name="scenario" data-p="scenario" value="${k}" ${data.scenario === k ? 'checked' : ''}>${name}</label></th>`).join('')}</tr>${['קרן חירום', 'יעד קרוב', 'טווח ארוך'].map((row, i) => `<tr><td>${row}</td>${Object.values(SCENARIOS).map(([, s]) => `<td>${nis(t.free * s[i])}</td>`).join('')}</tr>`).join('')}</table></div><p class="mut">דוגמאות לחלוקת סכומים, לא המלצה על מוצרים.</p>` : '<p class="note">כשנשאר כסף פנוי, כאן רואים איך אפשר לחלק אותו.</p>'}
<h2>שווי נקי</h2><div class="grid">${card('בלי פנסיה', nis(t.net))}${card('כולל פנסיה', nis(t.netPension))}</div>
${data.history.length ? `<h2>מעקב חודשי</h2><div class="tw"><table><tr><th>חודש</th><th>הכנסה</th><th>הוצאות</th><th>פנוי</th><th>שווי נקי</th></tr>${data.history.slice().reverse().map((h) => `<tr><td>${h.month.slice(5)}/${h.month.slice(0, 4)}</td><td>${nis(h.income)}</td><td>${nis(h.expenses)}</td><td>${nis(h.free)}</td><td>${nis(h.net)}</td></tr>`).join('')}</table></div>` : ''}`;
}

const saveBar = (month) => `<div class="savebar"><button type="button" class="btn" data-save>שמירה</button>${month ? '<button type="button" class="btn alt" data-month>לסגור את החודש ולשמור</button>' : ''}<span role="status" id="msg">${dirty ? 'יש שינויים שלא נשמרו' : ''}</span></div>`;
const screen = () => (view === 'future' ? futureScreen(data, rates) + saveBar(false) : budget());
const budget = () => `<h1>הכסף שלי</h1><p class="note">הנתונים נשמרים מוצפנים. אין למנהלות מסך שמציג אותם.</p>
<div class="card"><div class="line">${input('kind', data.kind, 'select', [['salaried', 'שכירה'], ['self', 'עצמאית']], 'אני')}${data.kind === 'self' ? input('tax', data.tax, 'number', null, 'קופת מסים בחודש (מס, מע״מ, ביטוח לאומי)') : ''}${input('months', data.months, 'number', null, 'כמה חודשים בקרן החירום')}</div></div>
${['incomes', 'expenses', 'debts', 'goals'].map((k) => list(k, data)).join('')}
<h2>מה יש לי היום</h2><div class="card"><div class="line">${ASSETS.map(([k, l]) => input('assets.' + k, data.assets[k], 'number', null, l)).join('')}</div></div>
${saveBar(true)}
<div id="results">${results()}</div>
<h2>הפרטיות שלי</h2><div class="card"><button type="button" class="btn lite" data-export>להוריד את הנתונים שלי</button><button type="button" class="btn lite" data-wipe>למחוק את כל הנתונים הכספיים</button></div>`;

const consent = `<h1>לפני שמזינים מספרים</h1><div class="card"><ul><li>מה נשמר: הכנסות, הוצאות, חובות, יעדים וחסכונות שתזיני. לא מזינים מספרי חשבון, כרטיס, ת״ז או סיסמאות.</li><li>הנתונים מוצפנים, ואין למנהלות מסך שמציג אותם. מי שמנהלת את חשבון האחסון יכולה טכנית לפענח אותם.</li><li>איפוס סיסמה על ידי מנהלת יוצג לך בכניסה הבאה.</li><li>אפשר להוריד או למחוק את הנתונים בכל רגע.</li><li>זה כלי לימודי, לא ייעוץ פיננסי.</li></ul><button type="button" class="btn" data-consent>מאשרת</button></div>`;

export async function moneyView(api, me, page = 'money', current = RATES) {
  if (!me.consent) return consent;
  view = page; rates = current;
  if (owner !== me.username || !data) { data = { ...empty(), ...((await api('GET', '/api/money')).money || {}) }; owner = me.username; dirty = false; }
  return screen();
}

export function moneyEvents(root, api, me, render) {
  const redraw = () => { const y = scrollY; root.innerHTML = screen(); scrollTo(0, y); };
  const say = (t) => { const el = root.querySelector('#msg'); if (el) el.textContent = t; };
  const touch = () => { dirty = true; say('יש שינויים שלא נשמרו'); };
  root.addEventListener('input', (e) => {
    const path = e.target.dataset.p;
    if (!path || !data) return;
    const keys = path.split('.'), last = keys.pop(), obj = keys.reduce((o, k) => o[k], data);
    const t = e.target.type;
    obj[last] = t === 'checkbox' ? e.target.checked : t === 'number' ? Math.max(0, Number(e.target.value) || 0) : e.target.value;
    touch();
    if (path === 'kind') { redraw(); return; }
    const res = root.querySelector('#results');
    if (res && path !== 'scenario') res.innerHTML = results();
    root.querySelectorAll('[data-out]').forEach((el) => { el.innerHTML = OUTPUTS[el.dataset.out](data, rates); });
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const has = (k) => k in b.dataset;
    try {
      if (has('consent')) { me().consent = (await api('PUT', '/api/consent', {})).consent; await render(); }
      else if (!data) return;
      else if (has('add')) { data[b.dataset.add].push(b.dataset.add === 'expenses' ? { type: 'fixed', essential: true } : {}); for (const r of data[b.dataset.add]) for (const [k, , type, opt] of LISTS[b.dataset.add][1]) r[k] ??= type === 'number' ? 0 : type === 'select' ? opt[0][0] : ''; touch(); redraw(); }
      else if (has('del')) { const [key, i] = b.dataset.del.split('.'); data[key].splice(+i, 1); touch(); redraw(); }
      else if (has('save') || has('month')) {
        if (has('month')) {
          const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
          const t = totals(data);
          data.history = [...data.history.filter((h) => h.month !== month), { month, income: t.income, expenses: t.expenses, free: t.free, net: t.net, netPension: t.netPension }];
        }
        b.disabled = true;
        data = (await api('PUT', '/api/money', { money: data })).money; dirty = false; redraw(); say('נשמר ✓');
      } else if (has('export')) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        a.download = 'mezumanot-my-data.json'; a.click(); URL.revokeObjectURL(a.href);
      } else if (has('wipe')) {
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'בטוחה? אין דרך להחזיר'; return; }
        await api('DELETE', '/api/money'); data = empty(); dirty = false; redraw(); say('הנתונים נמחקו');
      }
    } catch (x) { b.disabled = false; say(x.message); if (!root.querySelector('#msg')) alert(x.message); }
  });
}
