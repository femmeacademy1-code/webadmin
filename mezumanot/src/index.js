/* מזומנות: course system. A separate Worker from the live CMS, with its own storage.
 * Course content lives only in KV (imported by an admin), never in this repository. */
import { hashPassword, verifyPassword, signToken, verifyToken, secretEquals } from '../../worker/src/auth.js';
import { cleanMoney, seal, open } from './money.js';
export { Office } from './office.js';
import { RATES } from '../public/calc.js';

const ADMINS = { roni: 'רוני', orin: 'אורין' };
const DAYS = 14;
const COOKIE = 'mz_s';
const MAX_DECK = 4 * 1024 * 1024;

class Err extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const get = async (env, k) => { const v = await env.MZ.get(k); return v ? JSON.parse(v) : null; };
const put = (env, k, v) => env.MZ.put(k, JSON.stringify(v));
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const listKeys = async (env, prefix) => {
  const out = []; let cursor;
  do { const r = await env.MZ.list({ prefix, cursor }); out.push(...r.keys.map((k) => k.name)); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  return out;
};
const cookie = (req, value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;

function needSecret(env) { if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 24) throw new Err(503, 'המערכת עוד לא הוגדרה'); }
function checkPassword(p) { if (typeof p !== 'string' || p.length < 8 || p.length > 200) throw new Err(400, 'סיסמה של 8 תווים לפחות'); return p; }

/* Ten wrong passwords from one address lock it for 15 minutes. */
const failKey = (req) => 'fail:' + (req.headers.get('cf-connecting-ip') || 'local');
async function checkRate(env, req) { if (Number(await env.MZ.get(failKey(req))) >= 10) throw new Err(429, 'יותר מדי ניסיונות. נסי שוב בעוד רבע שעה'); }
async function countFail(env, req) { const k = failKey(req); await env.MZ.put(k, String(Number(await env.MZ.get(k)) + 1), { expirationTtl: 900 }); }

async function session(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)mz_s=([^;]+)/);
  if (!m) return null;
  needSecret(env);
  const p = await verifyToken(m[1], env.SESSION_SECRET);
  if (!p) return null;
  const u = await get(env, 'u:' + p.u);          // a removed user or a changed password ends the session
  return u && u.v === p.v ? u : null;
}
async function start(env, req, u) {
  const token = await signToken({ u: u.username, v: u.v, e: Date.now() + DAYS * 864e5 }, env.SESSION_SECRET);
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, token, DAYS * 86400) });
}

async function body(req, max = 2_000_000) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Err(415, 'בקשה לא תקינה');
  const t = await req.text();
  if (t.length > max) throw new Err(413, 'הקובץ גדול מדי');
  try { return JSON.parse(t) || {}; } catch { throw new Err(400, 'בקשה לא תקינה'); }
}

function cleanCourse(c) {
  if (!c || !Array.isArray(c.modules) || c.modules.length > 40) throw new Err(400, 'קובץ קורס לא תקין');
  return { modules: c.modules.map((m) => ({
    m: str(m.m, 8), title: str(m.title, 200), intro: str(m.intro, 20000),
    lessons: (Array.isArray(m.lessons) ? m.lessons : []).slice(0, 40).map(cleanLesson),
  })) };
}
function cleanLesson(l) {
  const id = str(l.id, 8);
  if (!/^\d{1,2}\.\d{1,2}$/.test(id)) throw new Err(400, 'מספר שיעור לא תקין');
  return { id, name: str(l.name, 200), where: str(l.where, 80), body: str(l.body, 40000), slides: Math.min(60, Math.max(0, Number(l.slides) | 0)), draft: !!l.draft };
}
const lessonsOf = (c) => c.modules.flatMap((m) => m.lessons);
const getCourse = async (env) => (await get(env, 'course')) || { modules: [] };
/* Students never receive drafts. */
const visible = (c, u) => (u.role === 'admin' ? c : { modules: c.modules.map((m) => ({ ...m, lessons: m.lessons.filter((l) => !l.draft) })).filter((m) => m.lessons.length) });

async function api(req, env, path) {
  const method = req.method;

  if (path === '/api/setup' && method === 'POST') {   // an admin sets (or resets) her own password, proven with the agency password
    needSecret(env); await checkRate(env, req);
    const { username, agencyPassword, password } = await body(req);
    const name = str(username, 20).toLowerCase();
    if (!Object.hasOwn(ADMINS, name) || !env.ADMIN_PASSWORD || !(await secretEquals(String(agencyPassword), env.ADMIN_PASSWORD))) { await countFail(env, req); throw new Err(401, 'הפרטים לא מתאימים'); }
    const old = await get(env, 'u:' + name);
    const u = { username: name, name: ADMINS[name], role: 'admin', own: true, v: (old?.v || 0) + 1, pass: await hashPassword(checkPassword(password)) };
    await put(env, 'u:' + name, u);
    return start(env, req, u);
  }
  if (path === '/api/login' && method === 'POST') {
    needSecret(env); await checkRate(env, req);
    const { username, password } = await body(req);
    const u = await get(env, 'u:' + str(username, 40).toLowerCase());
    if (!(await verifyPassword(String(password), u?.pass)) || !u) { await countFail(env, req); throw new Err(401, 'שם משתמשת או סיסמה שגויים'); }
    return start(env, req, u);
  }
  if (path === '/api/logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });

  const u = await session(req, env);
  if (path === '/api/me' && method === 'GET') {
    if (!u) return json({ user: null });
    return json({ rates: { ...RATES, ...((await get(env, 'rates')) || {}) }, user: { username: u.username, name: u.name, role: u.role, own: !!u.own, resetAt: u.resetAt || '', consent: u.consent || '' }, course: visible(await getCourse(env), u), tasks: (await get(env, 'tasks')) || [], done: (await get(env, 'prog:' + u.username)) || {} });
  }
  if (!u) throw new Err(401, 'צריך להתחבר');

  if (path === '/api/password' && method === 'PUT') {   // her own password, proven with the current one
    await checkRate(env, req);
    const { current, password } = await body(req);
    if (!(await verifyPassword(String(current), u.pass))) { await countFail(env, req); throw new Err(401, 'הסיסמה הנוכחית לא נכונה'); }
    if (current === password) throw new Err(400, 'הסיסמה החדשה צריכה להיות שונה');
    const next = { ...u, own: true, resetAt: '', v: u.v + 1, pass: await hashPassword(checkPassword(password)) };
    await put(env, 'u:' + u.username, next);
    return start(env, req, next);
  }

  if (path === '/api/money' || path === '/api/consent') {   // the signed-in student's own record, never anyone else's
    if (u.role !== 'student') throw new Err(403, 'הנתונים הכספיים שייכים לתלמידה בלבד');
    if (!u.own) throw new Err(403, 'קודם קובעים סיסמה אישית');
    if (path === '/api/consent' && method === 'PUT') { const consent = new Date().toISOString(); await put(env, 'u:' + u.username, { ...u, consent }); return json({ consent }); }
    if (!env.DATA_KEY || env.DATA_KEY.length < 24) throw new Err(503, 'שמירת הנתונים עוד לא הוגדרה');
    const k = 'money:' + u.username;
    if (method === 'GET') { const stored = await env.MZ.get(k); return json({ money: stored ? await open(env.DATA_KEY, u.username, stored) : null }); }
    if (method === 'PUT') {
      if (!u.consent) throw new Err(403, 'צריך לאשר את תנאי הפרטיות');
      const money = cleanMoney((await body(req, 200_000)).money);
      await env.MZ.put(k, await seal(env.DATA_KEY, u.username, money));
      return json({ money });
    }
    if (method === 'DELETE') { await env.MZ.delete(k); return json({ ok: true }); }
  }

  let m;
  if ((m = path.match(/^\/api\/deck\/(\d{1,2}\.\d{1,2})$/)) && method === 'GET') {
    const lesson = lessonsOf(visible(await getCourse(env), u)).find((l) => l.id === m[1]);
    const data = lesson && (await env.MZ.get('deck:' + m[1], 'arrayBuffer'));
    if (!data) throw new Err(404, 'אין מצגת');
    return new Response(data, { headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } });
  }
  if (path === '/api/done' && method === 'PUT') {      // only ever the signed-in user's own progress
    const { lesson, done } = await body(req);
    if (!lessonsOf(visible(await getCourse(env), u)).some((l) => l.id === lesson)) throw new Err(404, 'השיעור לא נמצא');
    const prog = (await get(env, 'prog:' + u.username)) || {};
    if (done) prog[lesson] = new Date().toISOString(); else delete prog[lesson];
    await put(env, 'prog:' + u.username, prog);
    return json({ done: prog });
  }

  if (!path.startsWith('/api/admin/')) throw new Err(404, 'לא נמצא');
  if (u.role !== 'admin') throw new Err(403, 'אין הרשאה');

  if (path === '/api/admin/office' && (method === 'GET' || method === 'POST')) {
    const office = env.OFFICE.get(env.OFFICE.idFromName('agency'));
    return office.fetch('https://office/', method === 'GET' ? {} : { method, body: JSON.stringify(await body(req)) });
  }
  if (path === '/api/admin/students' && method === 'GET') {
    const rows = await Promise.all((await listKeys(env, 'u:')).map((k) => get(env, k)));
    const students = await Promise.all(rows.filter((s) => s?.role === 'student').map(async (s) => ({ username: s.username, name: s.name, done: Object.keys((await get(env, 'prog:' + s.username)) || {}).length })));
    return json({ students });
  }
  if (path === '/api/admin/students' && method === 'POST') {
    const b = await body(req);
    const username = str(b.username, 40).toLowerCase(), name = str(b.name, 80);
    if (!/^[a-z0-9._-]{3,40}$/.test(username) || !name) throw new Err(400, 'שם, ושם משתמשת באנגלית (3 תווים לפחות)');
    const old = await get(env, 'u:' + username);
    if (!old) await env.MZ.delete('money:' + username);
    if (old && (old.role !== 'student' || !b.reset)) throw new Err(409, 'שם המשתמשת תפוס');
    await put(env, 'u:' + username, { username, name, role: 'student', own: false, resetAt: old ? new Date().toISOString() : '', consent: old?.consent || '', v: (old?.v || 0) + 1, pass: await hashPassword(checkPassword(b.password)) });
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/admin\/students\/([a-z0-9._-]+)$/)) && method === 'DELETE') {
    const s = await get(env, 'u:' + m[1]);
    if (s?.role !== 'student') throw new Err(404, 'לא נמצאה');
    await env.MZ.delete('u:' + m[1]); await env.MZ.delete('prog:' + m[1]); await env.MZ.delete('money:' + m[1]);
    return json({ ok: true });
  }
  if (path === '/api/admin/course' && method === 'PUT') {
    const b = await body(req);
    await put(env, 'course', cleanCourse(b.course));
    for (const [k, v] of Object.entries(b.guides || {}).slice(0, 40)) if (/^\d{1,2}$/.test(k)) await put(env, 'guide:' + k, str(v, 40000));
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/admin\/lesson\/(\d{1,2}\.\d{1,2})$/)) && method === 'PUT') {   // edit, or add a new one
    const b = await body(req), course = await getCourse(env), num = m[1].split('.')[0];
    let mod = course.modules.find((x) => x.m === num);
    if (!mod) course.modules.push((mod = { m: num, title: 'מודול ' + num, intro: '', lessons: [] }));
    const i = mod.lessons.findIndex((l) => l.id === m[1]);
    const lesson = cleanLesson({ ...(mod.lessons[i] || {}), ...b, id: m[1] });
    if (i < 0) mod.lessons.push(lesson); else mod.lessons[i] = lesson;
    await put(env, 'course', course);
    return json({ course });
  }
  if ((m = path.match(/^\/api\/admin\/deck\/(\d{1,2}\.\d{1,2})$/)) && method === 'PUT') {
    if (req.headers.get('content-type') !== 'image/webp') throw new Err(415, 'בקשה לא תקינה');
    const data = await req.arrayBuffer();
    if (data.byteLength > MAX_DECK) throw new Err(413, 'המצגת גדולה מדי');
    await env.MZ.put('deck:' + m[1], data);
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/admin\/guide\/(\d{1,2})$/)) && method === 'GET') return json({ guide: (await get(env, 'guide:' + m[1])) || '' });
  if (path === '/api/admin/rates' && method === 'PUT') {
    const b = (await body(req)).rates || {};
    const rates = Object.fromEntries(Object.entries(RATES).map(([k, v]) => [k, Number.isFinite(Number(b[k])) && Number(b[k]) > 0 ? Number(b[k]) : v]));
    await put(env, 'rates', rates);
    return json({ rates });
  }
  if (path === '/api/admin/tasks' && method === 'PUT') {
    const { tasks } = await body(req);
    const clean = (Array.isArray(tasks) ? tasks : []).map((t) => str(t, 300)).filter(Boolean).slice(0, 50);
    await put(env, 'tasks', clean);
    return json({ tasks: clean });
  }
  throw new Err(404, 'לא נמצא');
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, pathname); }
    catch (e) {
      if (e instanceof Err) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'משהו השתבש' }, 500);
    }
  },
};
