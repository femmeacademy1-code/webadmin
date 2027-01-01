/* Agency leads (the "business date" questionnaire on the landing page) — a small back-office CRM.
 *
 *  - POST /api/public/lead        public, write-only, rate limited (honeypot + per-IP/hour + per-day cap)
 *  - /api/admin/leads*            owner only (the same login as the editor admin): list, update status/notes, delete, CSV, Brevo sync
 *
 * Data: KV `lead:<id>`. Optional Brevo sync: secrets BREVO_API_KEY (+ optional BREVO_LIST_ID); without them nothing is sent anywhere.
 */
import { HttpError } from './validate.js';

const PREFIX = 'lead:';
export const STATUSES = ['new', 'contacted', 'scheduled', 'done', 'client', 'lost'];
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const IL_TIME = (d) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }).format(d);
const newId = () => Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

export async function createAgencyLead(env, ip, input, origin) {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'בקשה לא תקינה');
  if (text(input.website, 50)) return { ok: true };                                   // honeypot
  const name = text(input.name, 120), phone = text(input.phone, 40), email = text(input.email, 120).toLowerCase();
  if (name.length < 2) throw new HttpError(400, 'נא למלא שם');
  if (phone.replace(/\D/g, '').length < 9) throw new HttpError(400, 'נא למלא טלפון תקין');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'אימייל לא תקין');
  if (input.consent !== true) throw new HttpError(400, 'יש לאשר את התקנון ומדיניות הפרטיות');

  const hour = 'rl:lead:' + ip + ':' + Math.floor(Date.now() / 3_600_000);
  if ((+(await env.CMS.get(hour)) || 0) >= 6) throw new HttpError(429, 'יותר מדי שליחות. נסי שוב מאוחר יותר או כתבי לנו בוואטסאפ.');
  const day = 'rl:leadday:' + new Date().toISOString().slice(0, 10);
  if ((+(await env.CMS.get(day)) || 0) >= 200) throw new HttpError(429, 'הטופס עמוס כרגע. כתבי לנו בוואטסאפ.');
  await env.CMS.put(hour, String((+(await env.CMS.get(hour)) || 0) + 1), { expirationTtl: 7200 });
  await env.CMS.put(day, String((+(await env.CMS.get(day)) || 0) + 1), { expirationTtl: 172800 });

  const lead = {
    id: newId(), at: new Date().toISOString(), status: 'new', name, phone, email,
    time: text(input.time, 200), biz: text(input.biz, 800), stage: text(input.stage, 200), need: text(input.need, 300),
    goal: text(input.goal, 800), budget: text(input.budget, 200), ready: text(input.ready, 200),
    page: text(input.page, 80), notes: '', brevo: false, marketing: input.marketing === true,
  };
  await env.CMS.put(PREFIX + lead.id, JSON.stringify(lead));
  await notifyByMail(env, lead);
  const r = await brevoPush(env, lead);
  if (r === true) { lead.brevo = true; await env.CMS.put(PREFIX + lead.id, JSON.stringify(lead)); }
  return { ok: true };
}

export async function listAgencyLeads(env) {
  const out = [];
  let cursor;
  do {
    const r = await env.CMS.list({ prefix: PREFIX, cursor });
    for (const k of r.keys) { const v = await env.CMS.get(k.name); if (v) out.push(JSON.parse(v)); }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function updateAgencyLead(env, id, input) {
  const raw = await env.CMS.get(PREFIX + id);
  if (!raw) throw new HttpError(404, 'הליד לא נמצא');
  const lead = JSON.parse(raw);
  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status)) throw new HttpError(400, 'סטטוס לא תקין');
    lead.status = input.status;
  }
  if (input.notes !== undefined) lead.notes = text(input.notes, 4000);
  if (input.time !== undefined) lead.time = text(input.time, 200);
  lead.updated = new Date().toISOString();
  await env.CMS.put(PREFIX + id, JSON.stringify(lead));
  return lead;
}

export const removeAgencyLead = (env, id) => env.CMS.delete(PREFIX + id);

/* ---------- Brevo (optional) ---------- */
export const brevoConfigured = (env) => !!env.BREVO_API_KEY;
function e164(phone) {
  const d = String(phone).replace(/\D/g, '');
  if (/^972[5]\d{8}$/.test(d)) return '+' + d;
  if (/^05\d{8}$/.test(d)) return '+972' + d.slice(1);
  return '';
}
async function brevoPush(env, lead) {
  if (!brevoConfigured(env)) return null;
  const attributes = { FIRSTNAME: lead.name.split(/\s+/)[0], LASTNAME: lead.name.split(/\s+/).slice(1).join(' ') };
  const sms = e164(lead.phone);
  if (sms) attributes.SMS = sms;
  const body = { email: lead.email, attributes, updateEnabled: true };
  const list = parseInt(env.BREVO_LIST_ID, 10);
  if (list > 0 && lead.marketing) body.listIds = [list];   // only women who ticked the mailing consent join the mailing list
  try {
    const r = await fetch((env.BREVO_API || 'https://api.brevo.com/v3') + '/contacts', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) return true;
    // a contact that already exists with the same SMS number is not an error worth surfacing
    return false;
  } catch { return false; }
}
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** A mail to the agency for every new lead (Brevo transactional API). Silent when not configured; a failure never loses the lead. */
async function notifyByMail(env, lead) {
  if (!env.BREVO_API_KEY || !env.LEAD_NOTIFY_EMAIL || !env.BREVO_SENDER_EMAIL) return;
  const rows = [['שם', lead.name], ['טלפון', lead.phone], ['אימייל', lead.email], ['העסק', lead.biz], ['איפה היא היום', lead.stage], ['מה חסר לה', lead.need], ['החלום', lead.goal], ['מסגרת חודשית', lead.budget], ['מתי להתחיל', lead.ready], ['זמנים נוחים', lead.time || 'גמיש']];
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;color:#49454d"><h2 style="color:#b85150">ליד חדש: דייט עסקי מתנה</h2><table cellpadding="6">' +
    rows.map(([k, v]) => `<tr><td style="color:#8a7a6a;vertical-align:top"><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('') + '</table>' +
    `<p><a href="https://wa.me/${esc(String(lead.phone).replace(/\D/g, '').replace(/^0/, '972'))}">לכתוב בוואטסאפ</a></p></div>`;
  try {
    await fetch((env.BREVO_API || 'https://api.brevo.com/v3') + '/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email: env.BREVO_SENDER_EMAIL, name: 'פאם דיגיטל' }, to: [{ email: env.LEAD_NOTIFY_EMAIL }], replyTo: { email: lead.email, name: lead.name }, subject: `ליד חדש: ${lead.name}`, htmlContent: html }) });
  } catch { /* the lead is already saved */ }
}

export async function syncBrevo(env) {
  if (!brevoConfigured(env)) throw new HttpError(400, 'Brevo עוד לא מחובר (חסר BREVO_API_KEY)');
  let sent = 0, failed = 0;
  for (const lead of await listAgencyLeads(env)) {
    if (lead.brevo) continue;
    if (await brevoPush(env, lead)) { lead.brevo = true; await env.CMS.put(PREFIX + lead.id, JSON.stringify(lead)); sent++; } else failed++;
  }
  return { sent, failed };
}

/* ---------- CSV (for a manual Brevo import, or Excel) ---------- */
const STATUS_HE = { new: 'חדש', contacted: 'נוצר קשר', scheduled: 'נקבעה שיחה', done: 'השיחה התקיימה', client: 'לקוחה', lost: 'לא רלוונטי' };
export function leadsCsv(leads) {
  const cols = [['FIRSTNAME', (l) => l.name.split(/\s+/)[0]], ['LASTNAME', (l) => l.name.split(/\s+/).slice(1).join(' ')], ['EMAIL', (l) => l.email], ['SMS', (l) => e164(l.phone) || l.phone],
    ['תאריך', (l) => IL_TIME(new Date(l.at))], ['סטטוס', (l) => STATUS_HE[l.status] || l.status], ['זמנים נוחים', (l) => l.time], ['העסק', (l) => l.biz], ['שלב', (l) => l.stage], ['מה חסר', (l) => l.need],
    ['החלום', (l) => l.goal], ['מסגרת חודשית', (l) => l.budget], ['מתי להתחיל', (l) => l.ready], ['הערות', (l) => l.notes], ['הסכמה לדיוור', (l) => l.marketing ? 'כן' : 'לא']];
  const cell = (v) => { let s = String(v == null ? '' : v); if (/^[=+\-@]/.test(s) && !/^\+972\d+$/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  return '\ufeff' + [cols.map((c) => cell(c[0])).join(',')].concat(leads.map((l) => cols.map((c) => cell(c[1](l))).join(','))).join('\r\n');
}
