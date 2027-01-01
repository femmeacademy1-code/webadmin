/* Branded booking calendar for the "business date" call, backed by a Google Calendar.
 *  - GET  /api/public/slots  -> { configured, days:[{date,label,slots:[{t,label}]}] }   (free times only; nothing else from the calendar leaks)
 *  - POST /api/public/book   -> creates the event in the owner's calendar, marks the matching lead "scheduled", mails a confirmation (Brevo, if set)
 * Secrets: GOOGLE_SERVICE_ACCOUNT (the JSON key), GOOGLE_CALENDAR_ID (the calendar is shared with the service account: "make changes to events").
 * Without them `configured` is false and the thanks page keeps its plain button. A service account cannot invite guests, so the confirmation goes out by mail instead. */
import { HttpError } from './validate.js';
import { listAgencyLeads, updateAgencyLead } from './leads.js';

const TZ = 'Asia/Jerusalem';
export const BOOKING = { days: [0, 1, 2, 3, 4], from: 10, to: 16, minutes: 30, gap: 15, ahead: 14, notice: 12 };   // Sun–Thu 10:00–16:00, 30 min + 15 min break, 14 days ahead, at least 12h notice
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

export const bookingConfigured = (env) => !!(env.GOOGLE_SERVICE_ACCOUNT && env.GOOGLE_CALENDAR_ID);
function account(env) { try { const a = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT); return a.client_email && a.private_key ? a : null; } catch { return null; } }

const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uText = (s) => b64u(new TextEncoder().encode(s));
let tokenCache = { v: '', exp: 0 };
async function accessToken(env) {
  if (tokenCache.v && Date.now() < tokenCache.exp) return tokenCache.v;
  const a = account(env); if (!a) throw new HttpError(503, 'היומן עוד לא מחובר');
  const now = Math.floor(Date.now() / 1000);
  const head = b64uText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64uText(JSON.stringify({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/calendar', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const der = Uint8Array.from(atob(a.private_key.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claim + '.' + sig });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new HttpError(503, 'החיבור ליומן נכשל');
  tokenCache = { v: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  return tokenCache.v;
}
const gapi = (env) => (env.GOOGLE_API || 'https://www.googleapis.com/calendar/v3');
async function gcal(env, path, init = {}) {
  const r = await fetch(gapi(env) + path, { ...init, headers: { authorization: 'Bearer ' + (await accessToken(env)), 'content-type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(503, 'היומן לא זמין כרגע');
  return j;
}

/* Israel wall-clock -> UTC ms (handles daylight saving) */
function offsetMs(utc) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utc;
}
export function ilToUtc(y, mo, d, h, mi) { const g = Date.UTC(y, mo - 1, d, h, mi); let u = g - offsetMs(g); u = g - offsetMs(u); return u; }
const ilParts = (utc) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
const DAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const hhmm = (utc) => new Intl.DateTimeFormat('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(utc));

/** every bookable start time (UTC ms) inside the rules, before removing busy ones */
function candidates(now = Date.now()) {
  const out = [];
  for (let i = 0; i <= BOOKING.ahead + 1; i++) {
    const p = ilParts(now + i * 86_400_000);
    if (!BOOKING.days.includes(WD[p.weekday])) continue;
    for (let m = BOOKING.from * 60; m + BOOKING.minutes <= BOOKING.to * 60; m += BOOKING.minutes + BOOKING.gap) {
      const t = ilToUtc(+p.year, +p.month, +p.day, Math.floor(m / 60), m % 60);
      if (t >= now + BOOKING.notice * 3_600_000 && t <= now + BOOKING.ahead * 86_400_000) out.push(t);
    }
  }
  return out;
}
async function busy(env, from, to) {
  const j = await gcal(env, '/freeBusy', { method: 'POST', body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), timeZone: TZ, items: [{ id: env.GOOGLE_CALENDAR_ID }] }) });
  return ((j.calendars || {})[env.GOOGLE_CALENDAR_ID]?.busy || []).map((b) => [Date.parse(b.start), Date.parse(b.end)]);
}
const isFree = (t, bz) => !bz.some(([s, e]) => t < e && t + BOOKING.minutes * 60_000 > s);

export async function listSlots(env, now = Date.now()) {
  if (!bookingConfigured(env)) return { configured: false, days: [] };
  const c = candidates(now);
  if (!c.length) return { configured: true, days: [] };
  const bz = await busy(env, c[0], c[c.length - 1] + BOOKING.minutes * 60_000);
  const days = new Map();
  for (const t of c) {
    if (!isFree(t, bz)) continue;
    const p = ilParts(t), key = `${p.year}-${p.month}-${p.day}`;
    if (!days.has(key)) days.set(key, { date: key, label: `יום ${DAY_HE[WD[p.weekday]]}, ${+p.day}.${+p.month}`, slots: [] });
    days.get(key).slots.push({ t, label: hhmm(t) });
  }
  return { configured: true, minutes: BOOKING.minutes, days: [...days.values()] };
}

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export async function bookSlot(env, ip, input, now = Date.now()) {
  if (!bookingConfigured(env)) throw new HttpError(503, 'היומן עוד לא מחובר');
  if (!input || typeof input !== 'object') throw new HttpError(400, 'בקשה לא תקינה');
  if (text(input.website, 50)) return { ok: true };
  const name = text(input.name, 120), phone = text(input.phone, 40), email = text(input.email, 120).toLowerCase(), t = Number(input.t);
  if (name.length < 2) throw new HttpError(400, 'נא למלא שם');
  if (phone.replace(/\D/g, '').length < 9) throw new HttpError(400, 'נא למלא טלפון תקין');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'אימייל לא תקין');
  if (!candidates(now).includes(t)) throw new HttpError(400, 'השעה הזו כבר לא זמינה, נא לבחור אחרת');
  const rl = 'rl:book:' + ip + ':' + Math.floor(now / 3_600_000);
  if ((+(await env.CMS.get(rl)) || 0) >= 5) throw new HttpError(429, 'יותר מדי ניסיונות. כתבי לנו בוואטסאפ.');
  await env.CMS.put(rl, String((+(await env.CMS.get(rl)) || 0) + 1), { expirationTtl: 7200 });
  if (!isFree(t, await busy(env, t, t + BOOKING.minutes * 60_000))) throw new HttpError(409, 'מישהי הספיקה לקבוע את השעה הזו, נא לבחור אחרת');
  const end = t + BOOKING.minutes * 60_000;
  await gcal(env, '/calendars/' + encodeURIComponent(env.GOOGLE_CALENDAR_ID) + '/events', { method: 'POST', body: JSON.stringify({
    summary: 'דייט עסקי: ' + name, description: `שם: ${name}\nטלפון: ${phone}\nאימייל: ${email}\n(נקבע דרך דף התודה באתר)`,
    start: { dateTime: new Date(t).toISOString(), timeZone: TZ }, end: { dateTime: new Date(end).toISOString(), timeZone: TZ },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 60 }] } }) });
  const when = `יום ${DAY_HE[WD[ilParts(t).weekday]]}, ${+ilParts(t).day}.${+ilParts(t).month} בשעה ${hhmm(t)}`;
  try {      // mark the matching lead as "scheduled" (best effort)
    const lead = (await listAgencyLeads(env)).find((l) => l.email === email);
    if (lead) await updateAgencyLead(env, lead.id, { status: 'scheduled', time: when });
  } catch { /* the event already exists */ }
  if (env.BREVO_API_KEY && env.BREVO_SENDER_EMAIL) {
    const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:17px;line-height:1.7;color:#49454d"><h2 style="color:#b85150">הדייט העסקי שלנו נקבע</h2><p>היי ${esc(name.split(/\s+/)[0])}, קבענו להיפגש ב<b>${esc(when)}</b> (${BOOKING.minutes} דקות). נחזור אלייך בטלפון ${esc(phone)}.</p><p>צריכה לשנות? פשוט כתבי לנו בוואטסאפ: <a href="https://wa.me/message/FAZUOK3LGNG4M1">לכתוב לנו</a></p><p style="color:#bb977a">באהבה, אורין ורוני</p></div>`;
    const send = (to, subject, h) => fetch((env.BREVO_API || 'https://api.brevo.com/v3') + '/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { email: env.BREVO_SENDER_EMAIL, name: 'פאם דיגיטל' }, to: [{ email: to }], subject, htmlContent: h }) }).catch(() => {});
    await send(email, 'הדייט העסקי שלנו נקבע', html);
    if (env.LEAD_NOTIFY_EMAIL) await send(env.LEAD_NOTIFY_EMAIL, `נקבעה שיחה: ${name}`, `<div dir="rtl" style="font-family:Arial,sans-serif">${esc(name)} קבעה ${esc(when)}.<br>${esc(phone)} · ${esc(email)}</div>`);
  }
  return { ok: true, when };
}
