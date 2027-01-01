/* Femme Digital CMS — Cloudflare Worker.
 *
 *  - Serves the branded admin app (static assets) and a JSON API under /api.
 *  - Users log in with username + password; the GitHub token stays here, in the Worker.
 *  - Clients can only read/write each of their sites' cms/edits.json and cms/uploads/* —
 *    every field is validated against an allow-list (see validate.js).
 *  - The agency owner (env.ADMIN_USER / env.ADMIN_PASSWORD) manages clients and sites.
 *
 * Bindings:  CMS (KV), ASSETS (static assets).
 * Secrets:   ADMIN_PASSWORD, SESSION_SECRET, GITHUB_TOKEN.
 */
import { hashPassword, verifyPassword, secretEquals, signToken, verifyToken } from './auth.js';
import { GitHub } from './github.js';
import { normalizeDomain, dnsRecords, checkDns, isApex } from './domain.js';
import { chat } from './chat.js';
import { checkDomains, createOrder, listOrders, orderAction } from './domains.js';
import { Cloudflare, projectName } from './cloudflare.js';
import { crmState, saveLead, deleteLead, saveCfg, extractFromImages, importMany, migrateLegacy, intakeApproval, getSignature, CATALOG, listExpenses, saveExpense, deleteExpense, listShipments, saveShipment, deleteShipment, listIncoming, saveIncoming, deleteIncoming, importVcf, listInventory, saveInventory, deleteInventory, listProjects, saveProject, deleteProject } from './crm.js';
import { listSlots, bookSlot } from './booking.js';
import { createAgencyLead, listAgencyLeads, updateAgencyLead, removeAgencyLead, syncBrevo, brevoConfigured, leadsCsv } from './leads.js';
import { tgStatus, tgConnect, tgDisconnect, tgWebhook } from './telegram.js';
import { HttpError, PAGE_KEY, validateEdits, validateImages, validateSite, validateUser, LIMITS } from './validate.js';

const SESSION_DAYS = 14;
const COOKIE = 'fd_session';
const EMPTY_EDITS = { v: 1, global: {}, pages: {} };

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'שגיאת שרת' }, 500);
    }
  },
};

/* ---------------- helpers ---------------- */
async function body(req) {
  if (+req.headers.get('content-length') > 20_000_000) throw new HttpError(413, 'הבקשה גדולה מדי');
  try { return await req.json(); } catch { throw new HttpError(400, 'בקשה לא תקינה'); }
}
const getKV = async (env, key) => { const v = await env.CMS.get(key); return v ? JSON.parse(v) : null; };
const putKV = (env, key, val) => env.CMS.put(key, JSON.stringify(val));
async function listKV(env, prefix) {
  const out = [];
  let cursor;
  do {
    const r = await env.CMS.list({ prefix, cursor });
    for (const k of r.keys) out.push(await getKV(env, k.name));
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out.filter(Boolean);
}
const MAX_COPIES = 10;
const allPages = (s) => [...s.pages, ...(s.copies || []).map((c) => c.file)];
/** Pages whose design is locked for clients (only text can change): the owner's list + every copy of such a page. */
function textOnlyPages(s) {
  const set = new Set(s.textOnly || []);
  for (const c of s.copies || []) if (set.has(c.from)) set.add(c.file);
  return [...set];
}
const publicSite = (s) => ({ id: s.id, name: s.name, url: s.url, pages: allPages(s), copies: (s.copies || []).map((c) => ({ file: c.file, title: c.title, from: c.from })), maxCopies: MAX_COPIES, textOnly: textOnlyPages(s), chat: !!s.chat });
const publicUser = (u) => ({ username: u.username, name: u.name, sites: u.sites || [] });

function cookie(env, req, value, maxAge) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}
function readCookie(req) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  return m ? m[1] : null;
}

async function session(req, env) {
  const p = await verifyToken(readCookie(req), env.SESSION_SECRET || '');
  if (!p) return null;
  if (p.r === 'owner') return { role: 'owner', username: p.u, name: 'הנהלה', sites: null };
  const u = await getKV(env, 'u:' + p.u);          // re-checked every request, so deleting a client cuts access at once
  return u ? { role: 'client', username: u.username, name: u.name, sites: u.sites || [] } : null;
}
const requireSession = async (req, env) => (await session(req, env)) || (() => { throw new HttpError(401, 'יש להתחבר'); })();
const requireOwner = async (req, env) => {
  const s = await requireSession(req, env);
  if (s.role !== 'owner') throw new HttpError(403, 'אין הרשאה');
  return s;
};

async function siteFor(env, s, id) {
  const site = await getKV(env, 's:' + id);
  if (!site || (s.role !== 'owner' && !s.sites.includes(id))) throw new HttpError(404, 'האתר לא נמצא');
  return site;
}
const p = (site, rel) => (site.root ? `${site.root}/${rel}` : rel);
const EDITS_PATH = 'cms/edits.json';

const rlKey = (req) => 'rl:' + (req.headers.get('cf-connecting-ip') || 'local');
async function checkRateLimit(env, req) {
  if ((+(await env.CMS.get(rlKey(req))) || 0) >= 10) throw new HttpError(429, 'יותר מדי ניסיונות כניסה. נסו שוב בעוד כמה דקות.');
}
async function countFailure(env, req) {
  const n = +(await env.CMS.get(rlKey(req))) || 0;
  await env.CMS.put(rlKey(req), String(n + 1), { expirationTtl: 900 });   // only failed logins count
}

/* ---------------- public customer-approval form ---------------- */
const INTAKE_ORIGINS = ['https://femmeacademy1-code.github.io', 'https://www.altnativedream.com', 'https://altnativedream.com'];
async function altIntake(req, env) {
  const origin = req.headers.get('origin') || '';
  if (!INTAKE_ORIGINS.includes(origin)) throw new HttpError(403, 'בקשה לא מורשית');
  const cors = { 'access-control-allow-origin': origin, vary: 'Origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
  if (req.method !== 'POST') throw new HttpError(405, 'שיטה לא נתמכת');
  if (+req.headers.get('content-length') > 300_000) throw new HttpError(413, 'הבקשה גדולה מדי');
  let input;
  try { input = JSON.parse(await req.text()); } catch { throw new HttpError(400, 'בקשה לא תקינה'); }
  try {
    return json(await intakeApproval(env, req.headers.get('cf-connecting-ip') || 'local', input), 200, cors);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
    throw e;
  }
}

/* ---------------- router ---------------- */
async function route(req, env, url) {
  const { pathname } = url;
  const method = req.method;

  if ((pathname === '/api/alt/tg-hook' || pathname === '/api/telegram') && method === 'POST') return tgWebhook(env, req);      // /api/telegram: the address the first version registered with Telegram   // called by Telegram: authenticated by its secret header, not by a cookie

  if (pathname === '/api/public/alt/intake') return altIntake(req, env);       // public, write-only, CORS-limited to the Alternative sites

  if (method !== 'GET' && req.headers.get('x-requested-with') !== 'fd') throw new HttpError(403, 'בקשה לא מורשית');

  if (pathname === '/api/login' && method === 'POST') return login(req, env);
  if (pathname === '/api/logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie(env, req, '', 0) });
  if (pathname === '/api/me' && method === 'GET') return me(req, env);
  if (pathname === '/api/public/lead' && method === 'POST') { const o = req.headers.get('origin'); if (o && new URL(o).host !== url.host) throw new HttpError(403, 'בקשה לא מורשית'); if (+req.headers.get('content-length') > 20_000) throw new HttpError(413, 'הבקשה גדולה מדי'); return json(await createAgencyLead(env, req.headers.get('cf-connecting-ip') || 'local', await body(req))); }
  if (pathname === '/api/public/slots' && method === 'GET') return json(await listSlots(env), 200, { 'cache-control': 'no-store' });
  if (pathname === '/api/public/book' && method === 'POST') { const o = req.headers.get('origin'); if (o && new URL(o).host !== url.host) throw new HttpError(403, 'בקשה לא מורשית'); if (+req.headers.get('content-length') > 5_000) throw new HttpError(413, 'הבקשה גדולה מדי'); return json(await bookSlot(env, req.headers.get('cf-connecting-ip') || 'local', await body(req))); }
  if (pathname === '/api/public/domains/order' && method === 'POST') { const o = await createOrder(env, req, await body(req)); return json({ ok: true, id: o.id, ils: o.ils }); }
  if (pathname === '/api/public/domains/check' && method === 'POST') { const input = await body(req); return json(await checkDomains(env, req, input.name)); }

  let m;
  if ((m = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/(edits|history)$/))) {
    const s = await requireSession(req, env);
    const site = await siteFor(env, s, m[1]);
    if (m[2] === 'edits' && method === 'GET') return getEdits(env, site);
    if (m[2] === 'edits' && method === 'PUT') return putEdits(req, env, s, site);
    if (m[2] === 'history' && method === 'GET') return history(env, site);
  }
  if ((m = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/chat$/)) && method === 'POST') {
    const s = await requireSession(req, env);
    const site = await siteFor(env, s, m[1]);
    const input = await body(req);
    const locked = s.role !== 'owner' && textOnlyPages(site).includes(String((input.context && input.context.page) || ''));
    return json(await chat(env, s, site, input, { locked }));
  }
  if ((m = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/pages$/))) {
    const s = await requireSession(req, env);
    const site = await siteFor(env, s, m[1]);
    if (method === 'POST') return createPage(req, env, site);
    if (method === 'DELETE') return deletePage(env, site, url.searchParams.get('file') || '');
    if (method === 'PATCH') return renamePage(req, env, site);
  }
  if ((m = pathname.match(/^\/api\/sites\/([a-z0-9-]+)\/version\/([0-9a-f]{7,40})$/)) && method === 'GET') {
    const s = await requireSession(req, env);
    return getEdits(env, await siteFor(env, s, m[1]), m[2]);
  }

  if (pathname.startsWith('/api/alt/')) return altRoute(req, env, url, method);

  if (pathname.startsWith('/api/admin/')) {
    await requireOwner(req, env);
    if (pathname === '/api/admin/state' && method === 'GET') return adminState(env);
    if (pathname === '/api/admin/leads' && method === 'GET') return json({ leads: await listAgencyLeads(env), brevo: brevoConfigured(env) });
    if (pathname === '/api/admin/leads.csv' && method === 'GET') return new Response(leadsCsv(await listAgencyLeads(env)), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="femme-leads.csv"', 'cache-control': 'no-store' } });
    if (pathname === '/api/admin/leads/brevo' && method === 'POST') return json(await syncBrevo(env));
    if ((m = pathname.match(/^\/api\/admin\/leads\/([a-z0-9]{6,32})$/))) {
      if (method === 'PUT') return json({ lead: await updateAgencyLead(env, m[1], await body(req)) });
      if (method === 'DELETE') { await removeAgencyLead(env, m[1]); return json({ ok: true }); }
    }
    if (pathname === '/api/admin/domain-orders' && method === 'GET') return json({ orders: await listOrders(env) });
    if ((m = pathname.match(/^\/api\/admin\/domain-orders\/([a-z0-9]+)\/(paid|register|cancel|manual|delete)$/)) && method === 'POST') return json({ order: await orderAction(env, m[1], m[2], await body(req).catch(() => ({}))) });
    if (pathname === '/api/admin/sites' && method === 'POST') return saveSite(req, env, null);
    if ((m = pathname.match(/^\/api\/admin\/sites\/([a-z0-9-]+)$/))) {
      if (method === 'PUT') return saveSite(req, env, m[1]);
      if (method === 'DELETE') return deleteSite(env, m[1]);
    }
    if ((m = pathname.match(/^\/api\/admin\/sites\/([a-z0-9-]+)\/connect$/)) && method === 'POST') return connectSite(req, env, url, m[1]);
    if ((m = pathname.match(/^\/api\/admin\/sites\/([a-z0-9-]+)\/domain(\/check)?$/))) {
      if (method === 'POST' && !m[2]) return setDomain(req, env, m[1]);
      if (method === 'POST') return checkDomain(env, m[1]);
      if (method === 'DELETE' && !m[2]) return removeDomain(env, m[1]);
    }
    if ((m = pathname.match(/^\/api\/admin\/sites\/([a-z0-9-]+)\/dns$/)) && method === 'POST') return autoDns(env, m[1]);
    if ((m = pathname.match(/^\/api\/admin\/sites\/([a-z0-9-]+)\/host(\/check)?$/))) {
      if (method === 'POST') return moveToCloudflare(env, m[1]);
      if (method === 'DELETE' && !m[2]) return moveBackToGithub(env, m[1]);
    }
    if (pathname === '/api/admin/users' && method === 'POST') return saveUser(req, env, null);
    if ((m = pathname.match(/^\/api\/admin\/users\/([a-z0-9._-]+)$/))) {
      if (method === 'PUT') return saveUser(req, env, m[1]);
      if (method === 'DELETE') { await env.CMS.delete('u:' + m[1]); return json({ ok: true }); }
    }
  }
  throw new HttpError(404, 'לא נמצא');
}

/* ---------------- Alternative (separate lead system: its own password, cookie and data; nothing in the CMS admin can see it) ---------------- */
const ALT_COOKIE = 'alt_session';
const altSecret = (env) => (env.SESSION_SECRET || '') + ':alternative';          // a CMS cookie can never be a valid Alternative cookie, or the other way round
const altCookie = (req, value, maxAge) => `${ALT_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
async function altAuthed(req, env) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${ALT_COOKIE}=([^;]+)`));
  const rec = await getKV(env, 'alt:auth');
  const p = rec && m ? await verifyToken(m[1], altSecret(env)) : null;
  return !!(p && p.r === 'alt' && p.k === rec.hash.slice(0, 12));                  // changing the password logs every device out
}
async function altLogin(req, env, rec) {
  const token = await signToken({ r: 'alt', k: rec.hash.slice(0, 12), e: Date.now() + SESSION_DAYS * 864e5 }, altSecret(env));
  return json({ ok: true }, 200, { 'set-cookie': altCookie(req, token, SESSION_DAYS * 86400) });
}
async function altRoute(req, env, url, method) {
  const { pathname } = url;
  let m;
  if (pathname === '/api/alt/me' && method === 'GET') return json({ configured: !!(await getKV(env, 'alt:auth')), authed: await altAuthed(req, env) });
  if (pathname === '/api/alt/logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': altCookie(req, '', 0) });
  if (pathname === '/api/alt/setup' && method === 'POST') {          // first password, or a reset: proven with the agency owner password
    await checkRateLimit(env, req);
    const { adminPassword = '', password = '' } = await body(req);
    if (!env.ADMIN_PASSWORD || !(await secretEquals(String(adminPassword), env.ADMIN_PASSWORD))) { await countFailure(env, req); throw new HttpError(401, 'סיסמת הניהול שגויה'); }
    if (String(password).length < 8 || String(password).length > 200) throw new HttpError(400, 'הסיסמה החדשה צריכה להיות באורך 8 תווים לפחות');
    const rec = await hashPassword(String(password));
    await putKV(env, 'alt:auth', rec);
    return altLogin(req, env, rec);
  }
  if (pathname === '/api/alt/login' && method === 'POST') {
    await checkRateLimit(env, req);
    const rec = await getKV(env, 'alt:auth');
    const { password = '' } = await body(req);
    if (!(await verifyPassword(String(password), rec)) || !rec) { await countFailure(env, req); throw new HttpError(401, 'הסיסמה שגויה'); }
    return altLogin(req, env, rec);
  }
  if (!(await altAuthed(req, env))) throw new HttpError(401, 'יש להתחבר');
  await migrateLegacy(env);
  if ((m = pathname.match(/^\/api\/alt\/signature\/([a-z0-9]+)$/)) && method === 'GET') return new Response(await getSignature(env, m[1]), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
  if (pathname === '/api/alt/leads' && method === 'GET') return json({ ...(await crmState(env)), catalog: CATALOG, expenses: await listExpenses(env), shipments: await listShipments(env), incoming: await listIncoming(env), inventory: await listInventory(env), projects: await listProjects(env) });
  if (pathname === '/api/alt/vcf' && method === 'POST') { const b = await body(req); const r = await importVcf(env, b && b.text); return json({ cards: r.cards, added: r.added.length, dups: r.dups.length, skipped: r.skipped, stopped: r.stopped }); }
  if (pathname === '/api/alt/import' && method === 'POST') return json(await importMany(env, await body(req)));
  if (pathname === '/api/alt/extract' && method === 'POST') return json(await extractFromImages(env, await body(req)));
  if (pathname === '/api/alt/config' && method === 'PUT') return json({ cfg: await saveCfg(env, await body(req)) });
  if (pathname === '/api/alt/telegram') {
    if (method === 'GET') return json(await tgStatus(env));
    if (method === 'POST') return json(await tgConnect(env, url.origin, await body(req).catch(() => ({}))));
    if (method === 'DELETE') { await tgDisconnect(env); return json({ ok: true }); }
  }
  if (pathname === '/api/alt/projects' && method === 'GET') return json({ projects: await listProjects(env) });
  if ((m = pathname.match(/^\/api\/alt\/projects\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ project: await saveProject(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteProject(env, m[1]); return json({ ok: true }); }
  }
  if ((m = pathname.match(/^\/api\/alt\/shipments\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ shipment: await saveShipment(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteShipment(env, m[1]); return json({ ok: true }); }
  }
  if ((m = pathname.match(/^\/api\/alt\/inventory\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ item: await saveInventory(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteInventory(env, m[1]); return json({ ok: true }); }
  }
  if ((m = pathname.match(/^\/api\/alt\/incoming\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ payment: await saveIncoming(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteIncoming(env, m[1]); return json({ ok: true }); }
  }
  if ((m = pathname.match(/^\/api\/alt\/expenses\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ expense: await saveExpense(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteExpense(env, m[1]); return json({ ok: true }); }
  }
  if ((m = pathname.match(/^\/api\/alt\/leads\/([a-z0-9]{8,32})$/))) {
    if (method === 'PUT') return json({ lead: await saveLead(env, m[1], await body(req)) });
    if (method === 'DELETE') { await deleteLead(env, m[1]); return json({ ok: true }); }
  }
  throw new HttpError(404, 'לא נמצא');
}

/* ---------------- auth ---------------- */
async function login(req, env) {
  await checkRateLimit(env, req);
  const { username = '', password = '' } = await body(req);
  const name = String(username).trim().toLowerCase();
  let who = null;

  const ownerUser = (env.ADMIN_USER || 'admin').toLowerCase();
  if (name === ownerUser && env.ADMIN_PASSWORD && await secretEquals(String(password), env.ADMIN_PASSWORD)) who = { r: 'owner', u: ownerUser };
  else {
    const rec = await getKV(env, 'u:' + name);
    if (await verifyPassword(String(password), rec) && rec) who = { r: 'client', u: rec.username };
  }
  if (!who) { await countFailure(env, req); throw new HttpError(401, 'שם משתמש או סיסמה שגויים'); }

  const token = await signToken({ ...who, e: Date.now() + SESSION_DAYS * 864e5 }, env.SESSION_SECRET || '');
  return json({ ok: true }, 200, { 'set-cookie': cookie(env, req, token, SESSION_DAYS * 86400) });
}

async function me(req, env) {
  const s = await session(req, env);
  if (!s) return json({ user: null });
  const sites = (await listKV(env, 's:')).filter((x) => s.role === 'owner' || s.sites.includes(x.id));
  return json({ user: { username: s.username, name: s.name, role: s.role }, sites: sites.map(publicSite), config: { chat: !!env.ANTHROPIC_API_KEY, whatsapp: env.AGENCY_WHATSAPP || '972515490099' } });
}

/* ---------------- edits ---------------- */
async function getEdits(env, site, ref) {
  const gh = new GitHub(env);
  const f = await gh.getFile(site.repo, p(site, EDITS_PATH), ref || site.branch);
  if (!f) {
    if (ref) throw new HttpError(404, 'הגרסה לא נמצאה');
    return json({ edits: EMPTY_EDITS, sha: null, site: publicSite(site) });
  }
  let edits;
  try { edits = validateEdits(JSON.parse(f.text)); } catch { edits = EMPTY_EDITS; }
  return json({ edits, sha: f.sha, site: publicSite(site) });
}

async function putEdits(req, env, s, site) {
  const b = await body(req);
  const edits = validateEdits(b.edits);
  const images = validateImages(b.images);
  const gh = new GitHub(env);
  const path = p(site, EDITS_PATH);

  const cur = await gh.getFile(site.repo, path, site.branch);
  if (cur && b.baseSha && cur.sha !== b.baseSha && !b.force) {
    throw new HttpError(409, 'מישהו אחר עדכן את האתר בזמן שערכתם.');
  }
  if (s.role !== 'owner') {
    const lock = textOnlyPages(site);
    if (lock.length) {
      let before = EMPTY_EDITS;
      try { before = cur ? validateEdits(JSON.parse(cur.text)) : EMPTY_EDITS; } catch { /* treat as empty */ }
      for (const page of lock) edits.pages[page] = textOnlyMerge(before.pages[page], edits.pages[page]);
    }
  }
  const files = [{ path, text: JSON.stringify(edits, null, 2) + '\n' }];
  images.forEach((im) => files.push({ path: p(site, im.path), base64: im.base64 }));

  // Pages whose search / sharing settings changed get them written into their <head>.
  let beforeEdits = EMPTY_EDITS;
  try { beforeEdits = cur ? validateEdits(JSON.parse(cur.text)) : EMPTY_EDITS; } catch { /* treat as empty */ }
  const seoFiles = new Set();
  for (const page of new Set([...Object.keys(edits.pages), ...Object.keys(beforeEdits.pages)])) {
    if (!allPages(site).includes(page)) continue;
    const a = JSON.stringify((edits.pages[page] || {}).seo || null), b0 = JSON.stringify((beforeEdits.pages[page] || {}).seo || null);
    if (a === b0) continue;
    const f = await gh.getFile(site.repo, p(site, page), site.branch);
    if (!f) continue;
    const html = applySeoHtml(f.text, (edits.pages[page] || {}).seo, site.url);
    if (html !== f.text) { files.push({ path: p(site, page), text: html }); seoFiles.add(page); }
  }

  // Defence in depth: whatever happens above, only the edits file, the uploads and the <head> of a page whose search settings changed may be written.
  for (const f of files) {
    const rel = site.root ? f.path.slice(site.root.length + 1) : f.path;
    if (rel !== EDITS_PATH && !rel.startsWith('cms/uploads/') && !seoFiles.has(rel)) throw new HttpError(403, 'כתיבה לנתיב זה אסורה');
  }
  const res = await gh.commit(site.repo, site.branch, files, `עדכון תוכן מהמערכת – ${s.name} (${s.username})`);
  return json({ ok: true, sha: res.blobs[path], edits });   // the normalised document, so the editor can verify the live site against it
}


/* ---------------- search & sharing settings written into the page file ---------------- */
const escAttr = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SEO_BLOCK = /<!-- cms-seo:start ([^>]*?) -->[\s\S]*?<!-- cms-seo:end -->\n?/;
/** Removes our block and puts back what it replaced (the original title and tags), so the file returns exactly as it was. */
export function stripSeo(html) {
  const m = html.match(SEO_BLOCK);
  if (!m) return html;
  let orig = {};
  try { orig = JSON.parse(decodeURIComponent(m[1])); } catch { /* damaged block: just remove it */ }
  let out = html.replace(m[0], '');
  if (typeof orig.title === 'string') out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => `<title>${orig.title}</title>`);
  for (const [k, tag] of Object.entries(orig.r || {})) out = out.replace(new RegExp(`<meta data-cms-seo="${k.replace(/[^\w-]/g, '')}"[^>]*>`), () => tag);
  return out;
}
/** Writes a page's search / sharing settings into its <head> (title, description, share image, noindex), reversibly:
 *  a tag the page already has is replaced where it stands, a new one goes into a marked block before </head>. */
export function applySeoHtml(html, seo, siteUrl) {
  let out = stripSeo(html);
  if (!seo || !Object.keys(seo).length) return out;
  const tags = [], saved = { title: null, r: {} };
  const meta = (key, attrName, attrVal, content) => {
    const re = new RegExp(`<meta\\s+${attrName}=["']${attrVal}["'][^>]*>`, 'i');
    const m = out.match(re);
    if (m) { saved.r[key] = m[0]; out = out.replace(re, () => `<meta data-cms-seo="${key}" ${attrName}="${attrVal}" content="${escAttr(content)}">`); }
    else tags.push(`<meta ${attrName}="${attrVal}" content="${escAttr(content)}">`);
  };
  if (seo.title) {
    const t = out.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (t) { saved.title = t[1]; out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => `<title>${escAttr(seo.title)}</title>`); }
    else tags.push(`<title>${escAttr(seo.title)}</title>`);
    meta('ogt', 'property', 'og:title', seo.title);
  }
  if (seo.desc) { meta('desc', 'name', 'description', seo.desc); meta('ogd', 'property', 'og:description', seo.desc); }
  if (seo.image) {
    let img = seo.image;
    try { img = new URL(seo.image, siteUrl.endsWith('/') ? siteUrl : siteUrl + '/').href; } catch { /* keep as given */ }
    meta('ogi', 'property', 'og:image', img); meta('twc', 'name', 'twitter:card', 'summary_large_image');
  }
  if (seo.noindex) meta('rob', 'name', 'robots', 'noindex, nofollow');
  if (!tags.length && saved.title == null && !Object.keys(saved.r).length) return out;
  const block = tags.length ? `<!-- cms-seo:start ${encodeURIComponent(JSON.stringify(saved))} -->\n${tags.join('\n')}\n<!-- cms-seo:end -->\n` : '';
  if (!tags.length) {                // everything was replaced in place: keep the restore data in a one-line marker
    const mark = `<!-- cms-seo:start ${encodeURIComponent(JSON.stringify(saved))} -->\n<!-- cms-seo:end -->\n`;
    return /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => mark + '</head>') : out;
  }
  return /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => block + '</head>') : out;
}

/** Locked page: keep everything that is already stored, accept only text changes (t / n) from the client. */
function textOnlyMerge(old, neu) {
  const o = old || { els: {} }, n = neu || { els: {} };
  const out = { els: {} };
  if (o.layout && o.layout.length) out.layout = o.layout;
  if (o.seo) out.seo = o.seo;                 // search settings are not a client's to change on a locked page
  for (const key of new Set([...Object.keys(o.els || {}), ...Object.keys(n.els || {})])) {
    const os = (o.els || {})[key] || {}, ns = (n.els || {})[key] || {};
    const m = {};
    for (const k of Object.keys(os)) if (k !== 't' && k !== 'n') m[k] = os[k];
    if (ns.t != null) m.t = ns.t;
    if (ns.n != null) m.n = ns.n;
    if (Object.keys(m).length) out.els[key] = m;
  }
  return out;
}

/* ---------------- page copies (up to 10 per site) ---------------- */
const slugify = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
const escHtml = (t) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function readEdits(gh, site) {
  const f = await gh.getFile(site.repo, p(site, EDITS_PATH), site.branch);
  let edits = EMPTY_EDITS;
  try { if (f) edits = validateEdits(JSON.parse(f.text)); } catch { /* treat as empty */ }
  return edits;
}

async function createPage(req, env, site) {
  const b = await body(req);
  const title = String(b.title || '').trim();
  if (!title || title.length > 60) throw new HttpError(400, 'שם העמוד חסר או ארוך מדי');
  const from = String(b.from || '');
  if (!allPages(site).includes(from)) throw new HttpError(400, 'עמוד המקור לא נמצא באתר');
  if ((site.copies || []).length >= MAX_COPIES) throw new HttpError(409, `אפשר לשכפל עד ${MAX_COPIES} עמודים באתר. מחקו עמוד משוכפל כדי ליצור חדש.`);

  const gh = new GitHub(env);
  const src = await gh.getFile(site.repo, p(site, from), site.branch);
  if (!src) throw new HttpError(404, 'עמוד המקור לא נמצא בריפו');
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const base = slugify(title) || 'page-' + crypto.randomUUID().slice(0, 4);
  let file = null;
  for (let i = 0; i < 30 && !file; i++) {
    const cand = `${dir}${base}${i ? '-' + (i + 1) : ''}.html`;
    if (!allPages(site).includes(cand) && !(await gh.getFile(site.repo, p(site, cand), site.branch))) file = cand;
  }
  if (!file || !PAGE_KEY.test(file) || file.includes('..')) throw new HttpError(500, 'לא ניתן ליצור שם קובץ לעמוד');

  const html = stripSeo(src.text).replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => `<title>${escHtml(title)}</title>`);
  const edits = await readEdits(gh, site);
  if (edits.pages[from]) { edits.pages[file] = JSON.parse(JSON.stringify(edits.pages[from])); delete edits.pages[file].seo; }   // the copy starts with the same edits, but its own search settings
  await gh.commit(site.repo, site.branch, [
    { path: p(site, file), text: html },
    { path: p(site, EDITS_PATH), text: JSON.stringify(edits, null, 2) + '\n' },
  ], `עמוד חדש: ${title}`);
  site.copies = [...(site.copies || []), { file, title, from, createdAt: new Date().toISOString() }];
  await putKV(env, 's:' + site.id, site);
  return json({ ok: true, file, site: publicSite(site) });
}

/** Changes the address (file name) of a page that was created by duplication. Original pages are linked from the site's own code, so they keep their address. */
async function renamePage(req, env, site) {
  const b = await body(req);
  const file = String(b.file || ''), copy = (site.copies || []).find((c) => c.file === file);
  if (!copy) throw new HttpError(403, 'אפשר לשנות כתובת רק לעמוד שנוצר בשכפול');
  const slug = String(b.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 40) throw new HttpError(400, 'הכתובת יכולה להכיל רק אותיות באנגלית, ספרות ומקפים');
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
  const next = `${dir}${slug}.html`;
  if (next === file) return json({ ok: true, file, site: publicSite(site) });
  const gh = new GitHub(env);
  if (allPages(site).includes(next) || (await gh.getFile(site.repo, p(site, next), site.branch))) throw new HttpError(409, 'הכתובת הזאת כבר תפוסה באתר');
  const src = await gh.getFile(site.repo, p(site, file), site.branch);
  if (!src) throw new HttpError(404, 'העמוד לא נמצא בריפו');
  const edits = await readEdits(gh, site);
  if (edits.pages[file]) { edits.pages[next] = edits.pages[file]; delete edits.pages[file]; }
  for (const pg of Object.values(edits.pages)) {                       // links (edited buttons / links) that pointed at the old address
    for (const spec of Object.values(pg.els || {})) if (spec.href === file || spec.href === './' + file) spec.href = next;
  }
  const nav = edits.global && edits.global.nav;                        // menu settings follow the page
  if (nav) {
    if (nav.hide) nav.hide = nav.hide.map((x) => (x === file ? next : x));
    if (nav.order) nav.order = nav.order.map((x) => (x === file ? next : x));
    if (nav.add) nav.add = nav.add.map((a) => (a.page === file ? { ...a, page: next } : a));
    if (nav.rename && nav.rename[file] != null) { nav.rename[next] = nav.rename[file]; delete nav.rename[file]; }
  }
  await gh.commit(site.repo, site.branch, [
    { path: p(site, next), text: src.text },
    { path: p(site, file), delete: true },
    { path: p(site, EDITS_PATH), text: JSON.stringify(edits, null, 2) + '\n' },
  ], `שינוי כתובת עמוד: ${copy.title} (${file} ← ${next})`);
  copy.file = next;
  await putKV(env, 's:' + site.id, site);
  return json({ ok: true, file: next, site: publicSite(site) });
}

async function deletePage(env, site, file) {
  const copy = (site.copies || []).find((c) => c.file === file);
  if (!copy) throw new HttpError(403, 'אפשר למחוק רק עמוד שנוצר בשכפול');   // original pages are never deleted
  const gh = new GitHub(env);
  const edits = await readEdits(gh, site);
  delete edits.pages[file];
  const nav = edits.global && edits.global.nav;      // the deleted page must not stay in the site menu
  if (nav) {
    if (nav.hide) nav.hide = nav.hide.filter((x) => x !== file);
    if (nav.order) nav.order = nav.order.filter((x) => x !== file);
    if (nav.add) nav.add = nav.add.filter((a) => a.page !== file);
    if (nav.rename) delete nav.rename[file];
    if (!(nav.hide || []).length) delete nav.hide;
    if (!(nav.order || []).length) delete nav.order;
    if (!(nav.add || []).length) delete nav.add;
    if (nav.rename && !Object.keys(nav.rename).length) delete nav.rename;
    if (!Object.keys(nav).length) delete edits.global.nav;
  }
  await gh.commit(site.repo, site.branch, [
    { path: p(site, file), delete: true },
    { path: p(site, EDITS_PATH), text: JSON.stringify(edits, null, 2) + '\n' },
  ], `מחיקת עמוד: ${copy.title}`);
  site.copies = site.copies.filter((c) => c.file !== file);
  await putKV(env, 's:' + site.id, site);
  return json({ ok: true, site: publicSite(site) });
}

async function history(env, site) {
  const list = await new GitHub(env).history(site.repo, site.branch, p(site, EDITS_PATH), 30);
  return json({ commits: list.map((c) => ({ sha: c.sha, date: c.commit.author.date, message: c.commit.message.split('\n')[0] })) });
}

/* ---------------- admin: sites & users ---------------- */
async function adminState(env) {
  const [users, sites] = await Promise.all([listKV(env, 'u:'), listKV(env, 's:')]);
  return json({ users: users.map(publicUser), sites });
}

async function saveSite(req, env, id) {
  const input = await body(req);
  const clean = validateSite(id ? { ...input, id } : input, !!id);
  if (!id && await getKV(env, 's:' + clean.id)) throw new HttpError(409, 'כבר קיים אתר עם המזהה הזה');
  const prev = id ? await getKV(env, 's:' + id) : null;
  if (id && !prev) throw new HttpError(404, 'האתר לא נמצא');
  const site = { ...(prev || { createdAt: new Date().toISOString() }), ...clean, id: id || clean.id };
  await putKV(env, 's:' + site.id, site);
  return json({ site });
}

async function deleteSite(env, id) {
  await env.CMS.delete('s:' + id);
  for (const u of await listKV(env, 'u:')) {
    if ((u.sites || []).includes(id)) await putKV(env, 'u:' + u.username, { ...u, sites: u.sites.filter((x) => x !== id) });
  }
  return json({ ok: true });
}

async function saveUser(req, env, username) {
  const input = await body(req);
  const clean = validateUser(username ? { ...input, username } : input, !!username);
  const key = 'u:' + (username || clean.username);
  const prev = await getKV(env, key);
  if (!username && prev) throw new HttpError(409, 'שם המשתמש תפוס');
  if (username && !prev) throw new HttpError(404, 'המשתמש לא נמצא');
  const rec = { ...(prev || {}), username: username || clean.username };
  if (clean.name != null) rec.name = clean.name;
  if (clean.sites != null) rec.sites = clean.sites;
  if (clean.password) Object.assign(rec, await hashPassword(clean.password));
  await putKV(env, key, rec);
  return json({ user: publicUser(rec) });
}

/* ---------------- connect a site: add the kit + one script tag, once ---------------- */
// `ver` (a hash of the kit file) is part of the URL, so a new kit is never served from an old browser/CDN cache.
function addKitTag(html, prefix, origin, ver) {
  const tag = `<script src="${prefix}cms/cms-kit.js?v=${ver}" data-admin-origin="${origin}"></script>`;
  const existing = /<script[^>]*cms\/cms-kit\.js[^>]*><\/script>/i;
  if (existing.test(html)) return html.replace(existing, tag);
  const charset = html.match(/<meta[^>]*charset[^>]*>/i);
  if (charset) return html.replace(charset[0], charset[0] + '\n' + tag);
  const head = html.match(/<head[^>]*>/i);
  if (head) return html.replace(head[0], head[0] + '\n' + tag);
  throw new HttpError(422, 'לא נמצא תג <head> בעמוד');
}

async function connectSite(req, env, url, id) {
  const site = await getKV(env, 's:' + id);
  if (!site) throw new HttpError(404, 'האתר לא נמצא');
  const origin = env.ADMIN_ORIGIN || url.origin;
  const gh = new GitHub(env);

  const kit = await env.ASSETS.fetch(new Request(new URL('/kit/cms-kit.js', url)));
  if (!kit.ok) throw new HttpError(500, 'קובץ ערכת העריכה לא נמצא בשרת');
  const kitText = await kit.text();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kitText));
  const ver = [...new Uint8Array(digest)].slice(0, 5).map((b) => b.toString(16).padStart(2, '0')).join('');
  const files = [{ path: p(site, 'cms/cms-kit.js'), text: kitText }];

  if (!(await gh.getFile(site.repo, p(site, EDITS_PATH), site.branch))) {
    files.push({ path: p(site, EDITS_PATH), text: JSON.stringify(EMPTY_EDITS, null, 2) + '\n' });
  }
  for (const page of allPages(site)) {
    const f = await gh.getFile(site.repo, p(site, page), site.branch);
    if (!f) { if (site.pages.includes(page)) throw new HttpError(422, `העמוד ${page} לא נמצא בריפו`); continue; }
    const depth = page.split('/').length - 1;
    files.push({ path: p(site, page), text: addKitTag(f.text, '../'.repeat(depth), origin, ver) });
  }
  await gh.commit(site.repo, site.branch, files, 'חיבור מערכת העריכה לאתר');
  return json({ ok: true, files: files.map((f) => f.path) });
}

/* ---------------- custom domain (GitHub Pages) ---------------- */
async function siteOrThrow(env, id) {
  const site = await getKV(env, 's:' + id);
  if (!site) throw new HttpError(404, 'האתר לא נמצא');
  return site;
}
const domainState = (site) => ({ domain: site.domain || null, ...(site.domain ? dnsRecords(site.domain.name, site.repo) : {}) });

async function setDomain(req, env, id) {
  const site = await siteOrThrow(env, id);
  const name = normalizeDomain((await body(req)).domain);
  const taken = (await listKV(env, 's:')).find((x) => x.id !== id && x.domain && x.domain.name === name);
  if (taken) throw new HttpError(409, `הדומיין כבר מחובר לאתר "${taken.name}"`);
  if (site.domain && site.domain.name === name) return json(domainState(site));   // same domain again: keep its progress
  if (site.domain) await clearPagesDomain(env, site);
  site.domain = { name, status: 'dns', prevUrl: site.domain ? site.domain.prevUrl : site.url, startedAt: new Date().toISOString() };
  await putKV(env, 's:' + id, site);
  return json(domainState(site));
}

/* One step forward each call: DNS ok → set the domain in GitHub → wait for the HTTPS certificate → enforce HTTPS → switch the site URL. */
async function checkDomain(env, id) {
  const site = await siteOrThrow(env, id);
  if (!site.domain) throw new HttpError(400, 'לא הוגדר דומיין לאתר');
  const name = site.domain.name;
  const dns = await checkDns(env, name, site.repo);
  const out = { dns, status: 'dns' };
  if (dns.ok) {
    const gh = new GitHub(env);
    try {
      let pages = await gh.getPages(site.repo);
      if ((pages.cname || '').toLowerCase() !== name) { await gh.setPages(site.repo, { cname: name }); pages = await gh.getPages(site.repo); }
      const cert = (pages.https_certificate && pages.https_certificate.state) || 'new';
      out.cert = cert;
      if (cert === 'approved') {
        // Only "approved" means the certificate is installed; "issued"/"uploaded" are still on their way.
        if (!pages.https_enforced) {
          try { await gh.setPages(site.repo, { https_enforced: true }); pages = await gh.getPages(site.repo); }
          catch (e) { if (e.github === 422) out.cert = 'pending'; else throw e; }
        }
        out.status = pages.https_enforced ? 'live' : 'cert';
      } else if (cert === 'errored' || cert === 'bad_authz') {
        out.status = 'cert'; out.error = 'GitHub לא הצליח להנפיק תעודת HTTPS. בדקו שאין רשומות AAAA/CAA מתנגשות ונסו שוב.';
      } else out.status = 'cert';
    } catch (e) {
      if (e.github === 404) throw new HttpError(422, 'GitHub Pages לא מופעל בריפו הזה, או שלטוקן אין הרשאת Pages (Read and write).');
      if (e.github === 403) throw new HttpError(422, `לטוקן של GitHub אין הרשאה לשנות את Pages בריפו ${site.repo}. ב-GitHub: Settings ← Developer settings ← Fine-grained tokens ← הטוקן ← ודאו ש-Repository access כולל את הריפו הזה, ושההרשאה Pages מוגדרת Read and write (בנוסף ל-Contents). אם הריפו שייך לחשבון או ארגון אחר, יש ליצור את הטוקן עם Resource owner של אותו חשבון. (פעולה שנדחתה: ${e.endpoint}, הודעת GitHub: ${e.message}${e.needs ? '; ההרשאות ש-GitHub מבקש: ' + e.needs : ''})`);
      throw e;
    }
  }
  site.domain.status = out.status;
  if (out.status === 'live') site.url = `https://${name}/`;
  else if (site.url === `https://${name}/` && site.domain.prevUrl) site.url = site.domain.prevUrl;   // not secure yet: keep using the old address
  else if (site.url === `https://${name}/` && site.domain.prevUrl) site.url = site.domain.prevUrl;   // not secure yet: keep using the old address
  await putKV(env, 's:' + id, site);
  return json({ ...domainState(site), ...out });
}

async function clearPagesDomain(env, site) {
  try { await new GitHub(env).setPages(site.repo, { cname: null }); } catch (e) { if (e.github !== 404) throw e; }
}

async function removeDomain(env, id) {
  const site = await siteOrThrow(env, id);
  if (site.domain) {
    await clearPagesDomain(env, site);
    if (site.domain.status === 'live' && site.domain.prevUrl) site.url = site.domain.prevUrl;
    delete site.domain;
    await putKV(env, 's:' + id, site);
  }
  return json({ ok: true, url: site.url });
}

/* One click: create the DNS records in Cloudflare (the domain's zone must be in the agency's Cloudflare account).
 * Points at Cloudflare Pages when the site is moved there, otherwise at GitHub Pages. */
async function autoDns(env, id) {
  const site = await siteOrThrow(env, id);
  if (!site.domain) throw new HttpError(400, 'קודם מגדירים דומיין לאתר');
  const domain = site.domain.name;
  const cf = new Cloudflare(env);
  const zone = await cf.zoneFor(domain);
  if (!zone) throw new HttpError(422, `הדומיין ${domain} לא נמצא בחשבון ה-Cloudflare שלך. הוסיפו אותו ל-Cloudflare (Add a site) או הגדירו את הרשומות ידנית.`);

  const wanted = [];
  if (site.hosting) {
    wanted.push({ type: 'CNAME', name: domain, content: site.hosting.project + '.pages.dev', proxied: true });
    if (isApex(domain)) wanted.push({ type: 'CNAME', name: 'www.' + domain, content: site.hosting.project + '.pages.dev', proxied: true });
  } else {
    for (const r of dnsRecords(domain, site.repo).records) {
      wanted.push({ type: r.type, name: r.name === '@' || !isApex(domain) ? domain : r.name + '.' + domain, content: r.value, proxied: false });
    }
  }
  const changes = await cf.setRecords(zone.id, wanted);
  return json({ ok: true, zone: zone.name, target: site.hosting ? 'cloudflare' : 'github', changes });
}

/* ---------------- paid hosting: move a site from GitHub Pages to Cloudflare Pages ---------------- */
/* One step forward per call (the button "בדיקה" calls it again):
 * project created → first build succeeded → domain added → DNS points at Cloudflare → GitHub Pages domain released. */
async function moveToCloudflare(env, id) {
  const site = await siteOrThrow(env, id);
  if (!site.domain) throw new HttpError(400, 'קודם מחברים דומיין לאתר (כפתור "דומיין")');
  const cf = new Cloudflare(env);
  const name = projectName(id);
  const target = name + '.pages.dev';
  const name_ = site.domain.name;
  const out = { status: 'building', target };

  let project = await cf.getProject(name);
  if (!project) {
    try { project = await cf.createProject(name, site); }
    catch (e) { throw new HttpError(422, 'יצירת הפרויקט ב-Cloudflare נכשלה: ' + e.message + '. ודאו שאפליקציית Cloudflare Pages מותקנת ב-GitHub עם גישה לריפו הזה.'); }
  }
  if (!site.hosting) site.hosting = { provider: 'cloudflare', project: name, status: 'building', prevUrl: site.url, startedAt: new Date().toISOString() };

  const stage = project.latest_deployment && project.latest_deployment.latest_stage;
  if (!stage || stage.name !== 'deploy' || stage.status !== 'success') {
    if (stage && stage.status === 'failure') out.error = 'הבנייה הראשונה ב-Cloudflare נכשלה. בדקו את הפרויקט בלוח הבקרה של Cloudflare.';
  } else {
    const have = (await cf.listDomains(name)) || [];
    let d = have.find((x) => x.name === name_);
    if (!d) d = await cf.addDomain(name, name_);
    out.status = 'dns';
    if (d && d.status === 'active') {
      out.status = 'live';
      try { await new GitHub(env).setPages(site.repo, { cname: null }); } catch (e) { if (e.github !== 404) throw e; }   // release the domain from GitHub
    } else out.cfStatus = d && d.status;
  }
  site.hosting.status = out.status;
  if (out.status === 'live') site.url = `https://${name_}/`;
  await putKV(env, 's:' + id, site);
  return json({ ...out, hosting: site.hosting, records: [{ type: 'CNAME', name: site.domain.name.split('.').length > 2 ? site.domain.name.split('.')[0] : '@', value: target }], note: 'לדומיין ראשי נדרש CNAME flattening / ALIAS (ב-Cloudflare DNS זה אוטומטי).' });
}

async function moveBackToGithub(env, id) {
  const site = await siteOrThrow(env, id);
  const h = site.hosting;
  if (!h) return json({ ok: true, url: site.url });
  const cf = new Cloudflare(env);
  if (site.domain) {
    await cf.deleteDomain(h.project, site.domain.name).catch((e) => { if (e.cf !== 404) throw e; });
    try { await new GitHub(env).setPages(site.repo, { cname: site.domain.name }); } catch (e) { if (e.github !== 404) throw e; }
    site.domain.status = 'dns';   // DNS has to point at GitHub again
  }
  await cf.deleteProject(h.project);
  if (h.prevUrl && !site.domain) site.url = h.prevUrl;
  delete site.hosting;
  await putKV(env, 's:' + id, site);
  return json({ ok: true, url: site.url, ...(site.domain ? dnsRecords(site.domain.name, site.repo) : {}) });
}

export { LIMITS };
