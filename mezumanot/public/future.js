/* "My future": pension, study fund, investments, protection and the yearly plan.
 * Nothing here recommends a product; it shows the numbers she typed and the rules from the lessons. */
import { salariedDeposit, selfDeposit, pensionValue, studyDeduction, totals, SCENARIOS } from './calc.js';
import { esc, nis, card, bar, input, list } from './money.js';

const YESNO = [['yes', 'פעיל'], ['no', 'לא פעיל']];
export const FUTURE_LISTS = {
  pensions: ['המוצרים הפנסיוניים שלי', [['kind', 'סוג', 'select', [['pension', 'קרן פנסיה'], ['gemel', 'קופת גמל'], ['insurance', 'ביטוח מנהלים']]], ['name', 'גוף מנהל'], ['balance', 'צבירה', 'number'], ['active', 'מצב', 'select', YESNO], ['feeDep', 'דמי ניהול מהפקדה %', 'number'], ['feeBal', 'דמי ניהול מצבירה %', 'number']]],
  holdings: ['מה מושקע (או תיק דמה)', [['name', 'שם'], ['kind', 'סוג', 'select', [['stocks', 'מניות'], ['bonds', 'אג״ח'], ['money', 'קרן כספית'], ['cash', 'מזומן ופיקדון']]], ['region', 'איפה', 'select', [['il', 'ישראל'], ['us', 'ארה״ב'], ['world', 'עולמי'], ['other', 'אחר']]], ['currency', 'מטבע', 'select', [['ils', 'שקל'], ['usd', 'דולר'], ['other', 'אחר']]], ['amount', 'סכום', 'number']]],
};
const RISK = [
  ['מתי תצטרכי את הכסף?', ['בתוך 3 שנים', 'בעוד 3 עד 10 שנים', 'בעוד יותר מ־10 שנים']],
  ['הסכום ירד ב־20%. מה את עושה?', ['מוכרת', 'מחכה ולא ישנה טוב', 'מחכה בשקט']],
  ['יש לך קרן חירום בצד?', ['אין עדיין', 'חלקית', 'כן, מלאה']],
  ['ההכנסה שלך', ['משתנה מאוד', 'משתנה קצת', 'יציבה']],
];
const CHECKS = [['pensionReport', 'עברתי על הדוח השנתי של הפנסיה'], ['beneficiaries', 'בדקתי שהמוטבים מעודכנים'], ['double', 'בדקתי בהר הביטוח שאין כפל ביטוחים'], ['attorney', 'בדקתי מה זה ייפוי כוח מתמשך ואם אני רוצה'], ['password', 'לא מוסרת סיסמה, קוד או פרטי כרטיס'], ['adviser', 'לפני ייעוץ בודקת רישיון'], ['guaranteed', 'זוהרת נורה אדומה כשמבטיחים תשואה ״מובטחת״']];

const table = (head, body) => `<div class="tw"><table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const addMonths = (date, n) => { const d = new Date(date + 'T12:00:00'); d.setMonth(d.getMonth() + n); return d.toLocaleDateString('he-IL'); };

export const OUTPUTS = {
  dep(d, r) {
    if (d.kind === 'self') {
      const year = selfDeposit(d.dep.income, r);
      return d.dep.income ? `<div class="grid">${card('חובת הפקדה בשנה, בערך', nis(year))}${card('בחודש', nis(year / 12))}</div>` : '<p class="mut">מזינים הכנסה חייבת שנתית.</p>';
    }
    if (!d.dep.salary) return '<p class="mut">מזינים את השכר המבוטח מהתלוש.</p>';
    const { rows, total } = salariedDeposit(d.dep.salary, r);
    return table(['הפקדה', 'שיעור', 'בחודש'], [...rows.map(([n, p, v]) => [n, p + '%', nis(v)]), ['<b>סך הכול</b>', '', `<b>${nis(total)}</b>`]]) + '<p class="mut">שיעורי המינימום. בתלוש או בחוזה יכולים להיות שיעורים גבוהים יותר.</p>';
  },
  fees(d) {
    const f = d.fees, at = (dep, bal) => pensionValue(f.deposit, f.years, f.ret, dep, bal);
    const a = at(f.aDep, f.aBal), b = at(f.bDep, f.bBal);
    return `<div class="grid">${card('בלי דמי ניהול', nis(at(0, 0)))}${card(`הצעה א׳: ${f.aDep}% / ${f.aBal}%`, nis(a))}${card(`הצעה ב׳: ${f.bDep}% / ${f.bBal}%`, nis(b))}</div><p class="note">ההפרש בין שתי ההצעות: ${nis(Math.abs(a - b))}. התשואה היא הנחה ולא הבטחה.</p>`;
  },
  pensions(d) {
    const total = d.pensions.reduce((a, p) => a + (p.balance || 0), 0), idle = d.pensions.filter((p) => p.active === 'no').length;
    return d.pensions.length ? `<p>סך הצבירה: <b>${nis(total)}</b>${idle ? ` · ${idle} לא פעילים, שווה לבדוק אותם` : ''}</p>` : '<p class="mut">מאתרים בהר הכסף ובמסלקה הפנסיונית, ומוסיפים כאן.</p>';
  },
  study(d, r) {
    const s = d.study;
    let out = '';
    if (s.since) out += `<p>הכסף נזיל מ־<b>${addMonths(s.since, 72)}</b> (אחרי 6 שנים).</p>`;
    if (d.kind === 'self') {
      if (s.income) out += `<div class="grid">${card('ניכוי ממס עד', nis(studyDeduction(s.income, r)), 'בשנה')}${card('פטור על הרווח עד הפקדה של', nis(r.studyExemptCap), 'בשנה, ' + nis(r.studyExemptCap / 12) + ' בחודש')}</div>`;
    } else if (s.salary) {
      const base = Math.min(s.salary, r.studySalaryCap);
      out += `<div class="grid">${card('המעסיק', nis((base * r.studyEmployer) / 100), 'בחודש')}${card('את', nis((base * r.studyEmployee) / 100), 'בחודש')}${card('בשנה יחד', nis((base * 12 * (r.studyEmployer + r.studyEmployee)) / 100))}</div>${s.salary > r.studySalaryCap ? `<p class="mut">הפטור ניתן עד שכר של ${nis(r.studySalaryCap)}.</p>` : ''}`;
    }
    return out || '<p class="mut">מזינים תאריך הפקדה ראשונה והכנסה.</p>';
  },
  holdings(d) {
    const total = d.holdings.reduce((a, h) => a + (h.amount || 0), 0);
    if (!total) return '<p class="mut">מוסיפים מה שיש, או תיק דמה, ורואים במה את תלויה.</p>';
    const by = (key) => {
      const [, , , options] = FUTURE_LISTS.holdings[1].find((c) => c[0] === key);
      return options.map(([v, label]) => [label, d.holdings.filter((h) => h[key] === v).reduce((a, h) => a + (h.amount || 0), 0)]).filter((x) => x[1]).map(([label, n]) => `<div class="row"><span>${label}</span><span>${Math.round((n / total) * 100)}%</span></div>${bar(n, total)}`).join('');
    };
    return `<div class="grid">${[['kind', 'לפי סוג'], ['region', 'לפי אזור'], ['currency', 'לפי מטבע']].map(([k, t]) => `<div class="card"><h3>${t}</h3>${by(k)}</div>`).join('')}</div><p class="mut">לא כולל פנסיה וקרן השתלמות. כדאי לבדוק גם באיזה מסלול הן.</p>`;
  },
  risk(d) {
    if (d.risk.some((v) => !v)) return '<p class="mut">עונות על ארבע השאלות.</p>';
    const score = d.risk.reduce((a, v) => a + Number(v), 0);
    const word = score <= 6 ? 'כרגע התשובות שלך זהירות' : score <= 9 ? 'התשובות שלך באמצע' : 'התשובות שלך פתוחות יותר לתנודות';
    return `<p class="note">${word}. זה למודעות בלבד, ולא התאמה של מוצר. לפני ייעוץ בודקות ב<a href="https://www.investors.isa.gov.il/page/search-advisor" target="_blank" rel="noopener">מאגר בעלי הרישיון</a>.</p>`;
  },
  check(d) { const n = CHECKS.filter(([k]) => d.check[k]).length; return `${n} מתוך ${CHECKS.length}${bar(n, CHECKS.length)}`; },
  plan(d) {
    if (!d.scenario) return '<p class="note">קודם בוחרות תרחיש ב״<a href="#money">הכסף שלי</a>״.</p>';
    const [name, shares] = SCENARIOS[d.scenario], free = Math.max(0, totals(d).free);
    const rows = table(['לאן', 'בחודש', 'אחרי 12 חודשים'], ['קרן חירום', 'יעד קרוב', 'טווח ארוך'].map((n, i) => [n, nis(free * shares[i]), nis(free * shares[i] * 12)]));
    const dates = d.planStart ? table(['מתי', 'מה בודקות'], [[addMonths(d.planStart, 3), 'ההעברות קורות'], [addMonths(d.planStart, 6), 'חודש אחד של קרן חירום בצד'], [addMonths(d.planStart, 12), 'בדיקה שנתית ועדכון']]) : '<p class="mut">בוחרות תאריך התחלה כדי לקבל אבני דרך.</p>';
    return `<p>התרחיש שבחרת: <b>${name}</b></p>${rows}${dates}`;
  },
};

export function futureScreen(d, r) {
  const out = (k) => `<div data-out="${k}">${OUTPUTS[k](d, r)}</div>`;
  const self = d.kind === 'self';
  return `<h1>העתיד שלי</h1><p class="note">החישובים לפי נתוני ${esc(r.year)}. הם ללימוד בלבד, וכדאי לאמת לפני החלטה.</p>
<h2>בודק הפקדות לפנסיה</h2><div class="card">${self ? input('dep.income', d.dep.income, 'number', null, 'הכנסה חייבת בשנה') : input('dep.salary', d.dep.salary, 'number', null, 'שכר מבוטח בחודש')}${out('dep')}</div>
${list('pensions', d)}${out('pensions')}
<h2>מחשבון דמי ניהול</h2><div class="card"><div class="line">${[['deposit', 'הפקדה בחודש'], ['years', 'שנים'], ['ret', 'תשואה שנתית %, הנחה']].map(([k, l]) => input('fees.' + k, d.fees[k], 'number', null, l)).join('')}</div><div class="line">${[['aDep', 'א׳: מהפקדה %'], ['aBal', 'א׳: מצבירה %'], ['bDep', 'ב׳: מהפקדה %'], ['bBal', 'ב׳: מצבירה %']].map(([k, l]) => input('fees.' + k, d.fees[k], 'number', null, l)).join('')}</div>${out('fees')}</div>
<h2>קרן השתלמות</h2><div class="card"><div class="line">${input('study.since', d.study.since, 'date', null, 'הפקדה ראשונה')}${self ? input('study.income', d.study.income, 'number', null, 'הכנסה חייבת בשנה') : input('study.salary', d.study.salary, 'number', null, 'שכר בחודש')}</div>${out('study')}</div>
<h2>משווה אפיקים</h2>${table(['', 'קרן השתלמות', 'גמל להשקעה'], [['משיכה', 'אחרי 6 שנים', 'בכל עת'], ['מס על הרווח', 'פטור עד התקרה', '25% ריאלי במשיכה חד־פעמית'], ['תקרה בשנה', nis(r.studyExemptCap) + ' לפטור', nis(r.gemelCap)]])}
<h2>שאלון סיכון</h2><div class="card">${RISK.map(([q, a], i) => `<fieldset><legend>${q}</legend>${a.map((t, j) => `<label class="chk"><input type="radio" name="risk${i}" data-p="risk.${i}" value="${j + 1}" ${d.risk[i] === String(j + 1) ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>`).join('')}${out('risk')}</div>
${list('holdings', d)}${out('holdings')}
<h2>צ׳ק ליסט הגנה</h2><div class="card">${CHECKS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-p="check.${k}" ${d.check[k] ? 'checked' : ''}>${l}</label>`).join('<br>')}${out('check')}</div>
<h2>התוכנית השנתית</h2><div class="card">${input('planStart', d.planStart, 'date', null, 'מתחילות בתאריך')}${out('plan')}</div>`;
}
