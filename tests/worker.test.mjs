import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import worker from '../worker/src/index.js';
import { toAction as toActionForTest } from '../worker/src/chat.js';

/* ---------- mocks ---------- */
class KV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k) ?? null; }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
}
const sha = (b) => crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${b.length}\0`), b])).digest('hex');

let env, repo, commits, realFetch;
const KIT = fs.readFileSync(new URL('../app/kit/cms-kit.js', import.meta.url));

let regMode, regAsked, regCalls, regPrice;
let aiReply, aiCalls, aiStatus, tgCalls = [], tgFileBody = null;
let dns, pages, pagesCalls, cf, cfCalls, zones, records, rid;
function githubMock() {
  const blobs = {};
  return async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'doh.test') {
      const t = { A: 1, AAAA: 28, CNAME: 5 }[u.searchParams.get('type')];
      const list = (dns[u.searchParams.get('name') + '/' + u.searchParams.get('type')] || []).map((data) => ({ type: t, data }));
      return new Response(JSON.stringify({ Answer: list }));
    }
    if (u.host === 'tg.test') {
      if (u.pathname.startsWith('/file/') && tgFileBody) return new Response(tgFileBody);
      if (u.pathname.startsWith('/file/')) return new Response(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]));
      const method = u.pathname.split('/').pop();
      tgCalls.push({ method, body: init.body ? JSON.parse(init.body) : null });
      const result = method === 'getMe' ? { username: 'femme_leads_bot' } : method === 'getFile' ? { file_path: 'photos/1.jpg' } : method === 'sendMessage' ? { message_id: 7 } : true;
      return new Response(JSON.stringify({ ok: true, result }));
    }
    if (u.host === 'anthropic.test') {
      aiCalls.push({ headers: init.headers, body: JSON.parse(init.body) });
      if (aiStatus !== 200) return new Response(JSON.stringify({ error: { message: 'x' } }), { status: aiStatus });
      return new Response(JSON.stringify({ id: 'm1', type: 'message', role: 'assistant', content: aiReply, stop_reason: 'tool_use' }));
    }
    if (u.host === 'cf.test') {
      if (u.pathname.endsWith('/registrar/registrations')) {
        regCalls.push(JSON.parse(init.body));
        if (regMode === 'regfail') return new Response(JSON.stringify({ success: false, errors: [{ message: 'payment method declined' }] }), { status: 400 });
        return new Response(JSON.stringify({ success: true, result: { domain_name: JSON.parse(init.body).domain_name, status: 'pending' } }));
      }
      if (u.pathname.endsWith('/registrar/domain-check')) {
        if (regMode === 'forbidden') return new Response(JSON.stringify({ success: false, errors: [{ message: 'forbidden' }] }), { status: 403 });
        const asked = JSON.parse(init.body).domains; regAsked.push(asked);
        return new Response(JSON.stringify({ success: true, result: { domains: asked.map((n) => (n === 'mybrand.com' ? { name: n, registrable: false } : { name: n, registrable: true, tier: n.endsWith('.xyz') ? 'premium' : 'standard', pricing: { currency: 'USD', registration_cost: regPrice, renewal_cost: regPrice } })) } }));
      }
      if (u.pathname === '/zones') { const n = u.searchParams.get('name'); return new Response(JSON.stringify({ success: true, result: zones[n] ? [{ id: 'z1', name: n }] : [] })); }
      let zm = u.pathname.match(/^\/zones\/z1\/dns_records(?:\/(.+))?$/);
      if (zm) {
        if (init.method === 'GET') { const n = u.searchParams.get('name'); return new Response(JSON.stringify({ success: true, result: records.filter((r) => r.name === n) })); }
        if (init.method === 'DELETE') { records = records.filter((r) => r.id !== zm[1]); return new Response(JSON.stringify({ success: true, result: {} })); }
        const b = JSON.parse(init.body); records.push({ id: 'r' + (++rid), ...b }); return new Response(JSON.stringify({ success: true, result: {} }));
      }
      const m = u.pathname.match(/\/pages\/projects(?:\/([^/]+))?(?:\/domains(?:\/(.+))?)?$/);
      const ok = (r) => new Response(JSON.stringify({ success: true, result: r }));
      cfCalls.push(init.method + ' ' + u.pathname.replace(/.*projects/, ''));
      if (!m[1] && init.method === 'POST') { cf.project = { name: JSON.parse(init.body).name, body: JSON.parse(init.body), latest_deployment: null }; return ok(cf.project); }
      if (!cf.project) return new Response(JSON.stringify({ success: false, errors: [{ message: 'not found' }] }), { status: 404 });
      if (u.pathname.endsWith('/domains') && init.method === 'GET') return ok(cf.domains);
      if (u.pathname.endsWith('/domains') && init.method === 'POST') { const d = { name: JSON.parse(init.body).name, status: 'pending' }; cf.domains.push(d); return ok(d); }
      if (m[2]) { cf.domains = cf.domains.filter((x) => x.name !== m[2]); return ok(null); }
      if (init.method === 'DELETE') { cf.project = null; return ok(null); }
      return ok(cf.project);
    }
    if (u.pathname === '/repos/o/site/pages') {
      if (pages === 'forbidden') return new Response('{"message":"Resource not accessible by personal access token"}', { status: 403 });
      if (!pages) return new Response('{"message":"Not Found"}', { status: 404 });
      if (init.method === 'PUT') { const b = JSON.parse(init.body); pagesCalls.push(b); Object.assign(pages, b); return new Response(null, { status: 204 }); }
      return new Response(JSON.stringify(pages));
    }
    const path = u.pathname.replace('/repos/o/site', '');
    const body = init.body ? JSON.parse(init.body) : null;
    const res = (s, j) => new Response(JSON.stringify(j), { status: s });
    let m;
    if ((m = path.match(/^\/contents\/(.+)$/))) {
      const f = repo.files[decodeURIComponent(m[1])];
      return f ? res(200, { content: f.toString('base64'), sha: sha(f) }) : res(404, { message: 'Not Found' });
    }
    if (path === '/git/ref/heads/main' && init.method === 'GET') return res(200, { object: { sha: 'head' } });
    if (path.startsWith('/git/commits/')) return res(200, { tree: { sha: 'tree' } });
    if (path === '/git/blobs') { const b = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8'); blobs[sha(b)] = b; return res(201, { sha: sha(b) }); }
    if (path === '/git/trees') { repo.pendingTree = body.tree; return res(201, { sha: 'newtree' }); }
    if (path === '/git/commits') { commits.push({ message: body.message, paths: repo.pendingTree.map((t) => t.path) }); return res(201, { sha: 'c' + commits.length }); }
    if (path === '/git/refs/heads/main') { repo.pendingTree.forEach((t) => { if (t.sha === null) delete repo.files[t.path]; else repo.files[t.path] = blobs[t.sha]; }); return res(200, {}); }
    if (path === '/commits') return res(200, [{ sha: 'abc1234', commit: { author: { date: '2026-01-01T00:00:00Z' }, message: 'x\ny' } }]);
    return res(404, { message: 'unmocked ' + path });
  };
}

beforeEach(() => {
  realFetch = globalThis.fetch;
  repo = { files: {
    'index.html': Buffer.from('<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body>hi</body></html>'),
    'sub/page.html': Buffer.from('<html><head><title>x</title></head><body></body></html>'),
  } };
  commits = [];
  zones = { 'client.com': 1 }; records = []; rid = 0;
  cf = { project: null, domains: [] }; cfCalls = [];
  regMode = ''; regAsked = []; regCalls = []; regPrice = '10.44';
  aiReply = [{ type: 'text', text: 'בוצע' }]; aiCalls = []; aiStatus = 200;
  dns = {}; pagesCalls = []; pages = { cname: null, https_enforced: false, https_certificate: null };
  globalThis.fetch = githubMock();
  env = {
    CMS: new KV(), ADMIN_PASSWORD: 'owner-pass-123', SESSION_SECRET: 'secret', GITHUB_TOKEN: 't', GITHUB_API: 'https://gh.test', DOH_URL: 'https://doh.test/q', CF_API: 'https://cf.test', CF_API_TOKEN: 'cft', CF_ACCOUNT_ID: 'acc', ANTHROPIC_API_KEY: 'ak-test', ANTHROPIC_API: 'https://anthropic.test',
    ASSETS: { fetch: async (r) => (new URL(r.url).pathname === '/kit/cms-kit.js' ? new Response(KIT) : new Response('asset')) },
  };
});
import { afterEach } from 'node:test';
afterEach(() => { globalThis.fetch = realFetch; });

async function call(method, path, { body, cookie, headers = {} } = {}) {
  const req = new Request('https://cms.test' + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'fd', cookie: cookie || '', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const r = await worker.fetch(req, env);
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, setCookie: r.headers.get('set-cookie') };
}
const cookieOf = (r) => r.setCookie.split(';')[0];

async function ownerCookie() {
  return cookieOf(await call('POST', '/api/login', { body: { username: 'admin', password: 'owner-pass-123' } }));
}
async function setup() {
  const owner = await ownerCookie();
  const site = { id: 'demo', name: 'דמו', repo: 'o/site', branch: 'main', url: 'https://demo.example.com', pages: ['index.html'] };
  assert.equal((await call('POST', '/api/admin/sites', { cookie: owner, body: site })).status, 200);
  assert.equal((await call('POST', '/api/admin/sites', { cookie: owner, body: { ...site, id: 'other', name: 'אחר' } })).status, 200);
  assert.equal((await call('POST', '/api/admin/users', { cookie: owner, body: { username: 'dana', name: 'דנה', password: 'password-1', sites: ['demo'] } })).status, 200);
  const client = cookieOf(await call('POST', '/api/login', { body: { username: 'dana', password: 'password-1' } }));
  return { owner, client };
}
const goodEdits = () => ({ v: 1, global: { colors: { '#52725a': '#1f6f3f' }, fonts: { heading: { family: 'Heebo', url: 'https://fonts.googleapis.com/css2?family=Heebo:wght@400;700&display=swap' } } },
  pages: { 'index.html': { els: { 'body>h1:nth-of-type(1)': { t: 'שלום', color: '#112233' }, '#x': { href: 'https://a.co', alt: 'a' } } } } });

/* ---------- auth ---------- */
test('login: owner ok, wrong password rejected, cookie is HttpOnly + SameSite=Strict', async () => {
  const bad = await call('POST', '/api/login', { body: { username: 'admin', password: 'nope' } });
  assert.equal(bad.status, 401);
  const ok = await call('POST', '/api/login', { body: { username: 'admin', password: 'owner-pass-123' } });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/); assert.match(ok.setCookie, /SameSite=Strict/);
  const me = await call('GET', '/api/me', { cookie: cookieOf(ok) });
  assert.equal(me.data.user.role, 'owner');
});

test('state-changing requests need the CSRF header', async () => {
  const r = await worker.fetch(new Request('https://cms.test/api/login', { method: 'POST', body: '{}' }), env);
  assert.equal(r.status, 403);
});

test('tampered or missing session is rejected', async () => {
  assert.equal((await call('GET', '/api/admin/state', {})).status, 401);
  const owner = await ownerCookie();
  assert.equal((await call('GET', '/api/admin/state', { cookie: owner.slice(0, -3) + 'abc' })).status, 401);
});

test('login rate limit counts only failures', async () => {
  for (let i = 0; i < 3; i++) await call('POST', '/api/login', { body: { username: 'admin', password: 'owner-pass-123' } });
  for (let i = 0; i < 10; i++) await call('POST', '/api/login', { body: { username: 'admin', password: 'bad' } });
  assert.equal((await call('POST', '/api/login', { body: { username: 'admin', password: 'owner-pass-123' } })).status, 429);
});

/* ---------- authorization ---------- */
test('client sees only assigned sites and cannot use admin API', async () => {
  const { client } = await setup();
  const me = await call('GET', '/api/me', { cookie: client });
  assert.deepEqual(me.data.sites.map((s) => s.id), ['demo']);
  assert.equal((await call('GET', '/api/sites/other/edits', { cookie: client })).status, 404);
  assert.equal((await call('GET', '/api/admin/state', { cookie: client })).status, 403);
  assert.equal((await call('POST', '/api/admin/users', { cookie: client, body: {} })).status, 403);
  assert.equal((await call('POST', '/api/admin/sites/demo/connect', { cookie: client })).status, 403);
});

test('deleting a client cuts access immediately; passwords are stored hashed', async () => {
  const { owner, client } = await setup();
  const rec = JSON.parse(await env.CMS.get('u:dana'));
  assert.ok(rec.hash && rec.salt && !JSON.stringify(rec).includes('password-1'));
  assert.equal((await call('GET', '/api/sites/demo/edits', { cookie: client })).status, 200);
  await call('DELETE', '/api/admin/users/dana', { cookie: owner });
  assert.equal((await call('GET', '/api/sites/demo/edits', { cookie: client })).status, 401);
});

/* ---------- edits ---------- */
test('PUT edits commits only cms/edits.json (+ uploads) and drops unknown fields', async () => {
  const { client } = await setup();
  const edits = goodEdits();
  edits.pages['index.html'].els['body>h1:nth-of-type(1)'].html = '<script>alert(1)</script>';
  edits.evil = 'x';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const r = await call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits, images: [{ path: 'cms/uploads/a-1.png', base64: png.toString('base64') }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(commits[0].paths.sort(), ['cms/edits.json', 'cms/uploads/a-1.png']);
  assert.match(commits[0].message, /דנה \(dana\)/);
  const saved = JSON.parse(repo.files['cms/edits.json']);
  assert.equal(saved.evil, undefined);
  assert.equal(saved.pages['index.html'].els['body>h1:nth-of-type(1)'].html, undefined);
  assert.equal(saved.pages['index.html'].els['body>h1:nth-of-type(1)'].t, 'שלום');
  assert.deepEqual(Buffer.from(repo.files['cms/uploads/a-1.png']), png);
});

for (const [name, mutate] of Object.entries({
  'javascript: href': (e) => { e.pages['index.html'].els['#x'].href = 'javascript:alert(1)'; },
  'data: href': (e) => { e.pages['index.html'].els['#x'].href = 'data:text/html,<script>1</script>'; },
  'javascript: image': (e) => { e.pages['index.html'].els['#x'] = { src: 'javascript:alert(1)' }; },
  'path traversal image': (e) => { e.pages['index.html'].els['#x'] = { src: '../../secret.png' }; },
  'css injection colour': (e) => { e.pages['index.html'].els['#x'] = { color: 'red;background:url(//evil)' }; },
  'bad global colour': (e) => { e.global.colors = { '#fff': 'x' }; },
  'selector injection key': (e) => { e.pages['index.html'].els['a{}</style><script>'] = { t: 'x' }; },
  'evil font url': (e) => { e.global.fonts.heading.url = 'https://evil.com/x.css'; },
  'evil font family': (e) => { e.global.fonts.heading.family = 'x";}body{display:none'; },
  'page traversal': (e) => { e.pages['../x.html'] = { els: {} }; },
  'huge text': (e) => { e.pages['index.html'].els['#x'] = { t: 'a'.repeat(9000) }; },
  'wrong version': (e) => { e.v = 2; },
  'menu: page traversal': (e) => { e.global.nav = { hide: ['../x.html'] }; },
  'menu: not a page': (e) => { e.global.nav = { hide: ['x.js'] }; },
  'menu: html in label': (e) => { e.global.nav = { add: [{ page: 'about.html', label: '<img src=x onerror=alert(1)>' }] }; },
  'menu: empty label': (e) => { e.global.nav = { add: [{ page: 'about.html', label: '   ' }] }; },
  'menu: huge label': (e) => { e.global.nav = { add: [{ page: 'about.html', label: 'a'.repeat(41) }] }; },
  'menu: html in renamed label': (e) => { e.global.nav = { rename: { 'about.html': '<b>x</b>' } }; },
  'menu: rename of a non-page': (e) => { e.global.nav = { rename: { 'x.js': 'שם' } }; },
  'menu: too many added': (e) => { e.global.nav = { add: Array.from({ length: 13 }, (_, i) => ({ page: `p${i}.html`, label: 'x' })) }; },
})) {
  test('rejects: ' + name, async () => {
    const { client } = await setup();
    const e = goodEdits(); mutate(e);
    const r = await call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits: e } });
    assert.equal(r.status, 400, name + ' -> ' + JSON.stringify(r.data));
    assert.equal(commits.length, 0);
  });
}

test('menu settings are kept, de-duplicated and rebuilt field by field', async () => {
  const { client } = await setup();
  const e = goodEdits();
  e.global.nav = { hide: ['contact.html', 'contact.html'], add: [{ page: 'about.html', label: ' אודות ', evil: 1 }, { page: 'about.html', label: 'כפילות' }], extra: 1 };
  const r = await call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits: e } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json']);
  assert.deepEqual(saved.global.nav, { hide: ['contact.html'], add: [{ page: 'about.html', label: 'אודות' }] });
  const e2 = goodEdits(); e2.global.nav = { hide: [], add: [] };
  assert.equal((await call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits: e2, baseSha: saved && undefined, force: true } })).status, 200);
  assert.equal(JSON.parse(repo.files['cms/edits.json']).global.nav, undefined, 'an empty menu config is dropped');
});

test('rejects uploads: wrong path, fake image bytes, svg, too many', async () => {
  const { client } = await setup();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64').toString('base64');
  const put = (images) => call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits: goodEdits(), images } });
  assert.equal((await put([{ path: 'index.html', base64: png }])).status, 400);
  assert.equal((await put([{ path: 'cms/uploads/../../index.html', base64: png }])).status, 400);
  assert.equal((await put([{ path: 'cms/uploads/x.svg', base64: png }])).status, 400);
  assert.equal((await put([{ path: 'cms/uploads/x.jpg', base64: png }])).status, 400, 'png bytes with .jpg name');
  assert.equal((await put([{ path: 'cms/uploads/x.png', base64: Buffer.from('<script>alert(1)</script>').toString('base64') }])).status, 400);
  assert.equal(commits.length, 0);
});

test('conflict: stale baseSha -> 409, force overrides', async () => {
  const { client } = await setup();
  repo.files['cms/edits.json'] = Buffer.from(JSON.stringify({ v: 1, global: {}, pages: {} }));
  const stale = sha(Buffer.from('old'));
  const body = { edits: goodEdits(), baseSha: stale };
  assert.equal((await call('PUT', '/api/sites/demo/edits', { cookie: client, body })).status, 409);
  assert.equal((await call('PUT', '/api/sites/demo/edits', { cookie: client, body: { ...body, force: true } })).status, 200);
});

test('GET edits returns empty document when the site has none, and sanitises a hand-edited file', async () => {
  const { client } = await setup();
  const r = await call('GET', '/api/sites/demo/edits', { cookie: client });
  assert.deepEqual(r.data.edits, { v: 1, global: {}, pages: {} });
  repo.files['cms/edits.json'] = Buffer.from('not json');
  assert.deepEqual((await call('GET', '/api/sites/demo/edits', { cookie: client })).data.edits.pages, {});
});

test('history lists commits and version fetch validates the sha', async () => {
  const { client } = await setup();
  const h = await call('GET', '/api/sites/demo/history', { cookie: client });
  assert.equal(h.data.commits[0].message, 'x');
  assert.equal((await call('GET', '/api/sites/demo/version/not-a-sha', { cookie: client })).status, 404);
});

test('site root prefix: writes stay under it', async () => {
  const owner = await ownerCookie();
  await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'docs', name: 'd', repo: 'o/site', url: 'https://d.example.com', root: 'docs' } });
  const r = await call('PUT', '/api/sites/docs/edits', { cookie: owner, body: { edits: goodEdits() } });
  assert.equal(r.status, 200);
  assert.deepEqual(commits[0].paths, ['docs/cms/edits.json']);
});

/* ---------- connect ---------- */
test('connect adds kit + empty edits + one script tag after <meta charset>, idempotently', async () => {
  const owner = await ownerCookie();
  await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'demo', name: 'd', repo: 'o/site', url: 'https://d.example.com', pages: ['index.html', 'sub/page.html'] } });
  const r = await call('POST', '/api/admin/sites/demo/connect', { cookie: owner });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(repo.files['cms/cms-kit.js'].equals(KIT));
  assert.equal(JSON.parse(repo.files['cms/edits.json']).v, 1);
  const home = repo.files['index.html'].toString();
  assert.match(home, /<meta charset="utf-8">\n<script src="cms\/cms-kit\.js\?v=[0-9a-f]{10}" data-admin-origin="https:\/\/cms\.test"><\/script>/);
  assert.match(repo.files['sub/page.html'].toString(), /<head>\n<script src="\.\.\/cms\/cms-kit\.js\?v=[0-9a-f]{10}"/);
  await call('POST', '/api/admin/sites/demo/connect', { cookie: owner });
  assert.equal(repo.files['index.html'].toString().match(/cms-kit\.js/g).length, 1, 'no duplicate tag');
  // a tag written by an older connect (no ?v=) is upgraded in place, and the version changes when the kit changes
  const old = repo.files['index.html'].toString().replace(/\?v=[0-9a-f]{10}/, '');
  repo.files['index.html'] = Buffer.from(old);
  await call('POST', '/api/admin/sites/demo/connect', { cookie: owner });
  assert.match(repo.files['index.html'].toString(), /cms-kit\.js\?v=[0-9a-f]{10}"/);
  assert.equal(repo.files['index.html'].toString().match(/cms-kit\.js/g).length, 1);
});

test('site/user input validation', async () => {
  const owner = await ownerCookie();
  assert.equal((await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'Bad Id', name: 'x', repo: 'o/site', url: 'https://x.com' } })).status, 400);
  assert.equal((await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'ok1', name: 'x', repo: 'not a repo', url: 'https://x.com' } })).status, 400);
  assert.equal((await call('POST', '/api/admin/users', { cookie: owner, body: { username: 'ab', name: 'x', password: 'password-1' } })).status, 400);
  assert.equal((await call('POST', '/api/admin/users', { cookie: owner, body: { username: 'good', name: 'x', password: 'short' } })).status, 400);
});

/* ---------- text formatting + structure operations ---------- */
const withPage = (page) => ({ v: 1, global: {}, pages: { 'index.html': page } });
const putEditsBody = (client, edits) => call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits } });

test('accepts text formatting and keeps only known formatting fields', async () => {
  const { client } = await setup();
  const r = await putEditsBody(client, withPage({ els: { '#t': { fs: 32, b: true, i: false, u: true, st: false, al: 'center', evil: 'x' } } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json']).pages['index.html'].els['#t'];
  assert.deepEqual(saved, { fs: 32, b: true, i: false, u: true, st: false, al: 'center' });
});

for (const [name, spec] of Object.entries({
  'font size too small': { fs: 3 }, 'font size too large': { fs: 500 }, 'font size not an integer': { fs: 12.5 },
  'font size as string': { fs: '20px' }, 'bold as string': { b: 'yes' }, 'underline as number': { u: 1 },
  'align with css injection': { al: 'center;background:url(//evil)' }, 'unknown align': { al: 'start' },
})) {
  test('rejects formatting: ' + name, async () => {
    const { client } = await setup();
    assert.equal((await putEditsBody(client, withPage({ els: { '#t': spec } }))).status, 400);
    assert.equal(commits.length, 0);
  });
}

test('accepts duplicate / move / hide operations and edits inside a copy', async () => {
  const { client } = await setup();
  const page = {
    layout: [
      { op: 'dup', src: 'body>main:nth-of-type(1)>section:nth-of-type(2)', id: 'cp1' },
      { op: 'dup', src: '@cp1', id: 'cp2' },
      { op: 'move', key: '#a', dir: 1 },
      { op: 'move', key: '@cp1', dir: -1 },
      { op: 'hide', key: 'body>main:nth-of-type(1)>section:nth-of-type(3)' },
      { op: 'delete-everything', key: '#a', extra: 1 },
    ],
    els: { '@cp1>h2:nth-of-type(1)': { t: 'עותק' } },
  };
  assert.equal((await putEditsBody(client, withPage(page))).status, 400, 'unknown op rejected');
  page.layout.pop();
  const r = await putEditsBody(client, withPage(page));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json']).pages['index.html'];
  assert.equal(saved.layout.length, 5);
  assert.deepEqual(saved.layout[0], { op: 'dup', src: 'body>main:nth-of-type(1)>section:nth-of-type(2)', id: 'cp1' });
  assert.equal(saved.els['@cp1>h2:nth-of-type(1)'].t, 'עותק');
});

for (const [name, op] of Object.entries({
  'duplicate id too short': { op: 'dup', src: '#a', id: 'x' },
  'duplicate id with symbols': { op: 'dup', src: '#a', id: 'a"b<' },
  'duplicate id uppercase': { op: 'dup', src: '#a', id: 'ABC1' },
  'move direction 2': { op: 'move', key: '#a', dir: 2 },
  'move direction string': { op: 'move', key: '#a', dir: '1' },
  'hide with selector injection': { op: 'hide', key: 'a{}</style><script>' },
  'move without key': { op: 'move', dir: 1 },
  'op not an object': 'dup',
  'delete op (not allowed)': { op: 'delete', key: '#a' },
  'remove without key': { op: 'remove' },
  'remove with bad key': { op: 'remove', key: 'a{}</style>' },
  'video file with a bad path': { op: 'add', after: '#a', id: 'v1x', type: 'video', p: { provider: 'file', src: '../x.mp4' } },
  'video file with a wrong extension': { op: 'add', after: '#a', id: 'v2x', type: 'video', p: { provider: 'file', src: 'cms/uploads/a.exe' } },
  'html op (not allowed)': { op: 'html', key: '#a', value: '<script>1</script>' },
})) {
  test('rejects structure op: ' + name, async () => {
    const { client } = await setup();
    assert.equal((await putEditsBody(client, withPage({ layout: [op] }))).status, 400);
    assert.equal(commits.length, 0);
  });
}

test('rejects duplicate ids used twice and too many operations', async () => {
  const { client } = await setup();
  assert.equal((await putEditsBody(client, withPage({ layout: [{ op: 'dup', src: '#a', id: 'cp1' }, { op: 'dup', src: '#b', id: 'cp1' }] }))).status, 400);
  const many = Array.from({ length: 301 }, () => ({ op: 'move', key: '#a', dir: 1 }));
  assert.equal((await putEditsBody(client, withPage({ layout: many }))).status, 400);
});

test('structure ops never widen what can be written: still only edits.json + uploads', async () => {
  const { client } = await setup();
  await putEditsBody(client, withPage({ layout: [{ op: 'dup', src: '#a', id: 'cp1' }, { op: 'hide', key: '#b' }] }));
  assert.deepEqual(commits[0].paths, ['cms/edits.json']);
});

/* ---------- adding elements and uploading documents ---------- */
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const PDF = b64('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const ZIP = b64([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]);
const OLE = b64([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
const putWith = (client, edits, images) => call('PUT', '/api/sites/demo/edits', { cookie: client, body: { edits, images } });
const addOp = (o) => withPage({ layout: [{ op: 'add', after: '#a', id: 'n1', type: 'button', ...o }] });

test('accepts every element type that can be added, and keeps the video parameters', async () => {
  const { client } = await setup();
  const types = ['text', 'heading', 'image', 'button', 'file', 'divider'];
  const layout = types.map((type, i) => ({ op: 'add', after: '#a', id: 'e' + i + 'xyz', type }));
  layout.push({ op: 'add', after: '@e0xyz', id: 'yt1', type: 'video', p: { provider: 'youtube', vid: 'dQw4w9WgXcQ' } });
  layout.push({ op: 'add', after: '#a', id: 'vm1', type: 'video', p: { provider: 'vimeo', vid: '123456789', evil: '<script>' } });
  const r = await putWith(client, withPage({ layout, els: { '@e3xyz': { t: 'לחצו', href: 'tel:0501234567' } } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json']).pages['index.html'].layout;
  assert.equal(saved.length, 8);
  assert.deepEqual(saved[7].p, { provider: 'vimeo', vid: '123456789' }, 'unknown video parameters dropped');
  assert.equal(saved[0].type, 'text');
});

for (const [name, o] of Object.entries({
  'unknown type (script)': { type: 'script' }, 'unknown type (html)': { type: 'html' }, 'type missing': { type: undefined },
  'video without parameters': { type: 'video' },
  'video from another site': { type: 'video', p: { provider: 'evil', vid: 'abcdefghij' } },
  'youtube id with injection': { type: 'video', p: { provider: 'youtube', vid: 'a"onload=alert(1)' } },
  'youtube id as url': { type: 'video', p: { provider: 'youtube', vid: 'https://youtu.be/abc' } },
  'vimeo id not numeric': { type: 'video', p: { provider: 'vimeo', vid: '12ab34' } },
  'parameters on a button': { type: 'button', p: { href: 'javascript:alert(1)' } },
  'id too short': { id: 'a' }, 'id with symbols': { id: 'x"y>' },
  'after key with injection': { after: 'a{}</style>' },
})) {
  test('rejects add op: ' + name, async () => {
    const { client } = await setup();
    assert.equal((await putWith(client, addOp(o))).status, 400);
    assert.equal(commits.length, 0);
  });
}

test('accepts documents (pdf, zip-based office files, legacy office files) and commits them under cms/uploads', async () => {
  const { client } = await setup();
  const images = [
    { path: 'cms/uploads/brochure.pdf', base64: PDF }, { path: 'cms/uploads/list.xlsx', base64: ZIP },
    { path: 'cms/uploads/old.doc', base64: OLE }, { path: 'cms/uploads/bundle.zip', base64: ZIP },
  ];
  const r = await putWith(client, withPage({ els: { '@f': { href: 'cms/uploads/brochure.pdf' } } }), images);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(commits[0].paths.sort(), ['cms/edits.json', 'cms/uploads/bundle.zip', 'cms/uploads/brochure.pdf', 'cms/uploads/list.xlsx', 'cms/uploads/old.doc'].sort());
  assert.equal(Buffer.from(repo.files['cms/uploads/brochure.pdf']).toString().slice(0, 5), '%PDF-');
});

for (const [name, im] of Object.entries({
  'html page renamed to .pdf': { path: 'cms/uploads/a.pdf', base64: b64('<html><script>alert(1)</script></html>') },
  'script renamed to .docx': { path: 'cms/uploads/a.docx', base64: b64('alert(1);') },
  'pdf bytes with a .zip name': { path: 'cms/uploads/a.zip', base64: PDF },
  'zip bytes with a .pdf name': { path: 'cms/uploads/a.pdf', base64: ZIP },
  'html file': { path: 'cms/uploads/a.html', base64: b64('<html>') },
  'svg file': { path: 'cms/uploads/a.svg', base64: b64('<svg onload=alert(1)>') },
  'javascript file': { path: 'cms/uploads/a.js', base64: b64('alert(1)') },
  'executable': { path: 'cms/uploads/a.exe', base64: b64('MZ') },
  'double extension': { path: 'cms/uploads/a.pdf.html', base64: PDF },
  'path traversal': { path: 'cms/uploads/../../index.html', base64: PDF },
  'outside uploads': { path: 'docs/a.pdf', base64: PDF },
  'not base64': { path: 'cms/uploads/a.pdf', base64: '%PDF-1.4 <script>' },
  'too large (11MB)': { path: 'cms/uploads/a.pdf', base64: PDF + 'A'.repeat(Math.ceil(11_000_000 * 1.4)) },
})) {
  test('rejects upload: ' + name, async () => {
    const { client } = await setup();
    const r = await putWith(client, withPage({}), [im]);
    assert.equal(r.status, 400, name + ' -> ' + JSON.stringify(r.data));
    assert.equal(commits.length, 0);
  });
}

test('too many uploads in one go is rejected', async () => {
  const { client } = await setup();
  const images = Array.from({ length: 13 }, (_, i) => ({ path: `cms/uploads/f${i}.pdf`, base64: PDF }));
  assert.equal((await putWith(client, withPage({}), images)).status, 400);
});

/* ---------- custom domain ---------- */
import { normalizeDomain, isApex } from '../worker/src/domain.js';
const IPS = ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'];

test('normalizeDomain cleans input and rejects junk', () => {
  assert.equal(normalizeDomain(' HTTPS://WWW.Client.co.il/path?x '), 'www.client.co.il');
  assert.equal(normalizeDomain('client.com.'), 'client.com');
  for (const bad of ['', 'nodot', 'a b.com', 'x.github.io', 'foo.workers.dev', '1.2.3.4', 'a..com', '-a.com', 'localhost']) assert.throws(() => normalizeDomain(bad), bad);
  assert.ok(isApex('client.co.il') && !isApex('www.client.co.il'));
  assert.ok(isApex('client.com') && !isApex('www.client.com'));
});

test('domain: records shown, DNS not ready -> nothing changes in GitHub', async () => {
  const { owner, client } = await setup();
  const r = await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'Client.com' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.records.filter((x) => x.type === 'A').length, 4);
  assert.equal(r.data.domain.status, 'dns');
  const c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'dns'); assert.equal(c.data.dns.ok, false);
  assert.equal((await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } })).data.domain.prevUrl, 'https://demo.example.com/');
  assert.deepEqual(pagesCalls, []);
  assert.equal((await call('POST', '/api/admin/sites/demo/domain', { cookie: client, body: { domain: 'x.com' } })).status, 403);
});

test('domain: apex goes live after DNS, certificate and HTTPS enforcement', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } });
  dns['client.com/A'] = IPS;
  let c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'cert');
  assert.deepEqual(pagesCalls, [{ cname: 'client.com' }]);
  pages.https_certificate = { state: 'approved' };
  c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'live');
  assert.equal((await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } })).data.domain.status, 'live');   // reopening the panel keeps progress
  assert.deepEqual(pagesCalls[1], { https_enforced: true });
  const st = (await call('GET', '/api/admin/state', { cookie: owner })).data.sites.find((x) => x.id === 'demo');
  assert.equal(st.url, 'https://client.com/');
  // removing restores the old URL and clears the cname
  await call('DELETE', '/api/admin/sites/demo/domain', { cookie: owner });
  const st2 = (await call('GET', '/api/admin/state', { cookie: owner })).data.sites.find((x) => x.id === 'demo');
  assert.equal(st2.url, 'https://demo.example.com/'); assert.equal(st2.domain, undefined);
  assert.deepEqual(pagesCalls.at(-1), { cname: null });
});

test('domain: "issued" is not live yet; HTTPS must really be enforced', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } });
  dns['client.com/A'] = IPS;
  pages.https_certificate = { state: 'issued' };
  let c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'cert');
  assert.ok(!pagesCalls.some((x) => x.https_enforced));
  pages.https_certificate = { state: 'approved' };
  c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'live');
  assert.equal(pages.https_enforced, true);
});

test('domain: "issued" is not live yet; HTTPS must really be enforced', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } });
  dns['client.com/A'] = IPS;
  pages.https_certificate = { state: 'issued' };
  let c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'cert');
  assert.ok(!pagesCalls.some((x) => x.https_enforced));
  pages.https_certificate = { state: 'approved' };
  c = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(c.data.status, 'live');
  assert.equal(pages.https_enforced, true);
});

test('domain: subdomain needs a CNAME to <owner>.github.io; foreign A records are explained', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'www.client.com' } });
  dns['www.client.com/CNAME'] = ['other.example.net.'];
  assert.equal((await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner })).data.dns.ok, false);
  dns['www.client.com/CNAME'] = ['O.github.io.'];
  assert.equal((await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner })).data.status, 'cert');
  await call('POST', '/api/admin/sites/other/domain', { cookie: owner, body: { domain: 'apex.com' } });
  dns['apex.com/A'] = [...IPS, '104.21.1.1'];
  const bad = await call('POST', '/api/admin/sites/other/domain/check', { cookie: owner });
  assert.equal(bad.data.dns.ok, false); assert.match(bad.data.dns.hint, /104\.21\.1\.1/);
});

test('domain: unique per site; Pages not enabled gives a clear error', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } });
  assert.equal((await call('POST', '/api/admin/sites/other/domain', { cookie: owner, body: { domain: 'client.com' } })).status, 409);
  dns['client.com/A'] = IPS; pages = null;
  const r = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(r.status, 422);
});

/* ---------- move to Cloudflare Pages (paid hosting) ---------- */
test('hosting: needs a domain first; client cannot use it', async () => {
  const { owner, client } = await setup();
  assert.equal((await call('POST', '/api/admin/sites/demo/host', { cookie: owner })).status, 400);
  assert.equal((await call('POST', '/api/admin/sites/demo/host', { cookie: client })).status, 403);
});

test('hosting: build -> domain -> DNS -> live, GitHub domain released only at the end; and back', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'www.client.com' } });
  let r = await call('POST', '/api/admin/sites/demo/host', { cookie: owner });
  assert.equal(r.data.status, 'building');
  assert.equal(cf.project.body.source.config.repo_name, 'site');
  assert.equal(cf.domains.length, 0);
  cf.project.latest_deployment = { latest_stage: { name: 'deploy', status: 'success' } };
  r = await call('POST', '/api/admin/sites/demo/host/check', { cookie: owner });
  assert.equal(r.data.status, 'dns');
  assert.equal(r.data.records[0].value, 'fd-demo.pages.dev');
  assert.deepEqual(pagesCalls, []);                      // GitHub keeps serving until Cloudflare is active
  cf.domains[0].status = 'active';
  r = await call('POST', '/api/admin/sites/demo/host/check', { cookie: owner });
  assert.equal(r.data.status, 'live');
  assert.deepEqual(pagesCalls, [{ cname: null }]);
  assert.equal((await call('GET', '/api/admin/state', { cookie: owner })).data.sites.find((x) => x.id === 'demo').hosting.status, 'live');
  const back = await call('DELETE', '/api/admin/sites/demo/host', { cookie: owner });
  assert.equal(back.status, 200);
  assert.deepEqual(pagesCalls.at(-1), { cname: 'www.client.com' });
  assert.equal(cf.project, null);
  assert.equal((await call('GET', '/api/admin/state', { cookie: owner })).data.sites.find((x) => x.id === 'demo').hosting, undefined);
});

test('hosting: failed first build is reported; missing Cloudflare secrets give a clear error', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'www.client.com' } });
  await call('POST', '/api/admin/sites/demo/host', { cookie: owner });
  cf.project.latest_deployment = { latest_stage: { name: 'build', status: 'failure' } };
  assert.match((await call('POST', '/api/admin/sites/demo/host/check', { cookie: owner })).data.error, /נכשלה/);
  delete env.CF_API_TOKEN;
  assert.equal((await call('POST', '/api/admin/sites/demo/host/check', { cookie: owner })).status, 500);
});

/* ---------- automatic DNS in Cloudflare ---------- */
test('auto DNS: GitHub records for an apex, replaces conflicting A/CNAME, never touches MX/TXT', async () => {
  const { owner, client } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'client.com' } });
  records.push({ id: 'old', type: 'A', name: 'client.com', content: '1.2.3.4' }, { id: 'mx', type: 'MX', name: 'client.com', content: 'mail' });
  assert.equal((await call('POST', '/api/admin/sites/demo/dns', { cookie: client })).status, 403);
  const r = await call('POST', '/api/admin/sites/demo/dns', { cookie: owner });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.target, 'github');
  assert.equal(records.filter((x) => x.type === 'A' && x.name === 'client.com').length, 4);
  assert.ok(!records.some((x) => x.content === '1.2.3.4'));
  assert.ok(records.some((x) => x.id === 'mx'));
  assert.ok(records.some((x) => x.type === 'CNAME' && x.name === 'www.client.com' && x.content === 'o.github.io' && x.proxied === false));
  const again = await call('POST', '/api/admin/sites/demo/dns', { cookie: owner });   // idempotent
  assert.ok(again.data.changes.every((c) => c.action === 'kept'));
});

test('auto DNS: subdomain finds the parent zone; Cloudflare hosting points at the pages.dev project; unknown zone is explained', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'www.client.com' } });
  await call('POST', '/api/admin/sites/demo/dns', { cookie: owner });
  assert.deepEqual(records.map((x) => [x.type, x.name, x.content]), [['CNAME', 'www.client.com', 'o.github.io']]);
  await call('POST', '/api/admin/sites/demo/host', { cookie: owner });
  await call('POST', '/api/admin/sites/demo/dns', { cookie: owner });
  assert.deepEqual(records.map((x) => [x.type, x.name, x.content, x.proxied]), [['CNAME', 'www.client.com', 'fd-demo.pages.dev', true]]);
  await call('POST', '/api/admin/sites/other/domain', { cookie: owner, body: { domain: 'elsewhere.co.il' } });
  const r = await call('POST', '/api/admin/sites/other/dns', { cookie: owner });
  assert.equal(r.status, 422); assert.match(r.data.error, /Cloudflare/);
});

test('domain: a token without Pages access to the repo gives an actionable message', async () => {
  const { owner } = await setup();
  await call('POST', '/api/admin/sites/demo/domain', { cookie: owner, body: { domain: 'www.client.com' } });
  dns['www.client.com/CNAME'] = ['o.github.io'];
  pages = 'forbidden';
  const r = await call('POST', '/api/admin/sites/demo/domain/check', { cookie: owner });
  assert.equal(r.status, 422); assert.match(r.data.error, /Repository access/); assert.match(r.data.error, /o\/site/);
});

/* ---------- page copies + text-only pages ---------- */
async function pagesSetup(extra = {}) {
  const owner = await ownerCookie();
  repo.files['terms.html'] = Buffer.from('<html><head><meta charset="utf-8"><title>תקנון</title><script src="cms/cms-kit.js"></script></head><body><h1>תקנון</h1><p>סעיף</p></body></html>');
  await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'demo', name: 'דמו', repo: 'o/site', branch: 'main', url: 'https://demo.example.com', pages: ['index.html', 'terms.html'], ...extra } });
  await call('POST', '/api/admin/users', { cookie: owner, body: { username: 'dana', name: 'דנה', password: 'password-1', sites: ['demo'] } });
  const client = cookieOf(await call('POST', '/api/login', { body: { username: 'dana', password: 'password-1' } }));
  return { owner, client };
}
const putPage = (cookie, edits) => call('PUT', '/api/sites/demo/edits', { cookie, body: { edits } });

test('pages: a client duplicates a page; the copy keeps the source edits and gets its own title', async () => {
  const { client } = await pagesSetup();
  await putPage(client, { v: 1, global: {}, pages: { 'terms.html': { els: { 'body>h1:nth-of-type(1)': { t: 'כותרת חדשה', color: '#112233' } } } } });
  const r = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Privacy policy', from: 'terms.html' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.file, 'privacy-policy.html');
  assert.ok(r.data.site.pages.includes('privacy-policy.html'));
  assert.match(repo.files['privacy-policy.html'].toString(), /<title>Privacy policy<\/title>/);
  assert.match(repo.files['privacy-policy.html'].toString(), /cms-kit\.js/);
  const saved = JSON.parse(repo.files['cms/edits.json'].toString());
  assert.equal(saved.pages['privacy-policy.html'].els['body>h1:nth-of-type(1)'].t, 'כותרת חדשה');
  assert.equal(commits.at(-1).paths.length, 2);
});

test('pages: Hebrew-only title gets a safe generated name; same title twice gets a suffix; sub-folder pages stay in their folder', async () => {
  const { client } = await pagesSetup();
  const a = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'מדיניות פרטיות', from: 'terms.html' } });
  assert.match(a.data.file, /^page-[0-9a-f]{4}\.html$/);
  const b1 = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'About', from: 'terms.html' } });
  const b2 = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'About', from: 'terms.html' } });
  assert.equal(b1.data.file, 'about.html'); assert.equal(b2.data.file, 'about-2.html');
  const { owner } = { owner: await ownerCookie() };
  const sub = await call('POST', '/api/admin/sites', { cookie: owner, body: { id: 'sub', name: 'x', repo: 'o/site', url: 'https://x.test', pages: ['sub/page.html'] } });
  assert.equal(sub.status, 200);
  const r = await call('POST', '/api/sites/sub/pages', { cookie: owner, body: { title: 'Two', from: 'sub/page.html' } });
  assert.equal(r.data.file, 'sub/two.html');
});

test('pages: at most 10 copies; only registered pages can be copied; bad input is refused', async () => {
  const { client } = await pagesSetup();
  assert.equal((await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'x', from: 'secret.html' } })).status, 400);
  assert.equal((await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'x', from: '../index.html' } })).status, 400);
  assert.equal((await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: '', from: 'terms.html' } })).status, 400);
  for (let i = 1; i <= 10; i++) assert.equal((await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Copy ' + i, from: 'terms.html' } })).status, 200);
  const eleventh = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Copy 11', from: 'terms.html' } });
  assert.equal(eleventh.status, 409);
  assert.equal(commits.length, 10);
  // another client without access cannot use it
  const owner = await ownerCookie();
  await call('POST', '/api/admin/users', { cookie: owner, body: { username: 'noa', name: 'נועה', password: 'password-2', sites: [] } });
  const noa = cookieOf(await call('POST', '/api/login', { body: { username: 'noa', password: 'password-2' } }));
  assert.equal((await call('POST', '/api/sites/demo/pages', { cookie: noa, body: { title: 'x', from: 'terms.html' } })).status, 404);
});

test('pages: a copy gets a new address; edits, links, menu settings and the file follow it; originals, bad and taken addresses are refused', async () => {
  const { client } = await pagesSetup();
  const c = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Pricing', from: 'terms.html' } });
  assert.equal(c.data.file, 'pricing.html');
  const key = 'body>h1:nth-of-type(1)';
  const e = { v: 1, global: { nav: { add: [{ page: 'pricing.html', label: 'מחירים' }], hide: ['pricing.html'], rename: { 'pricing.html': 'מחירון', 'terms.html': 'תקנון' } } },
    pages: { 'pricing.html': { els: { [key]: { t: 'מחירון' } } }, 'terms.html': { els: { 'body>p:nth-of-type(1)': { href: 'pricing.html' } } } } };
  assert.equal((await putPage(client, e)).status, 200);
  const bad = (body) => call('PATCH', '/api/sites/demo/pages', { cookie: client, body });
  assert.equal((await bad({ file: 'terms.html', slug: 'new-terms' })).status, 403, 'an original page keeps its address');
  assert.equal((await bad({ file: 'pricing.html', slug: 'Bad Name!' })).status, 400);
  assert.equal((await bad({ file: 'pricing.html', slug: 'מחירון' })).status, 400);
  assert.equal((await bad({ file: 'pricing.html', slug: 'terms' })).status, 409, 'taken by an existing page');
  assert.equal((await bad({ file: '../x.html', slug: 'x' })).status, 403);
  const before = commits.length;
  const r = await bad({ file: 'pricing.html', slug: 'our-prices' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.file, 'our-prices.html');
  assert.ok(r.data.site.pages.includes('our-prices.html') && !r.data.site.pages.includes('pricing.html'));
  assert.ok(repo.files['our-prices.html'] && !repo.files['pricing.html'], 'the file moved');
  assert.equal(commits.length, before + 1, 'one commit');
  const saved = JSON.parse(repo.files['cms/edits.json'].toString());
  assert.equal(saved.pages['our-prices.html'].els[key].t, 'מחירון');
  assert.equal(saved.pages['pricing.html'], undefined);
  assert.equal(saved.pages['terms.html'].els['body>p:nth-of-type(1)'].href, 'our-prices.html', 'links to the page follow it');
  assert.deepEqual(saved.global.nav, { add: [{ page: 'our-prices.html', label: 'מחירים' }], hide: ['our-prices.html'], rename: { 'our-prices.html': 'מחירון', 'terms.html': 'תקנון' } });
  assert.equal((await call('DELETE', '/api/sites/demo/pages?file=our-prices.html', { cookie: client })).status, 200);
  const after = JSON.parse(repo.files['cms/edits.json'].toString());
  assert.deepEqual(after.global.nav, { rename: { 'terms.html': 'תקנון' } }, 'deleting the page cleans its menu settings only');
});

test('seo: title, description, share image and noindex are written into the page head, reversibly; the copy starts clean; a locked page keeps them', async () => {
  const { client, owner } = await pagesSetup({ textOnly: ['terms.html'] });
  const orig = repo.files['terms.html'].toString();
  const seo = { title: 'תקנון האתר | דמו', desc: 'כך משתמשים באתר "דמו" <script>', image: 'cms/uploads/share.png', noindex: true };
  const r = await putPage(owner, { v: 1, global: {}, pages: { 'terms.html': { els: {}, seo } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let html = repo.files['terms.html'].toString();
  assert.match(html, /<title>תקנון האתר \| דמו<\/title>/);
  assert.match(html, /<meta name="description" content="כך משתמשים באתר &quot;דמו&quot; &lt;script&gt;">/, 'text is escaped');
  assert.match(html, /<meta property="og:image" content="https:\/\/demo\.example\.com\/cms\/uploads\/share\.png">/, 'the share image is an absolute address');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.equal((html.match(/cms-seo:start/g) || []).length, 1);
  // saving again with the same settings changes nothing
  const before = commits.length;
  await putPage(owner, { v: 1, global: {}, pages: { 'terms.html': { els: {}, seo } } });
  assert.equal(repo.files['terms.html'].toString(), html);
  // a client of a locked page cannot change them
  await putPage(client, { v: 1, global: {}, pages: { 'terms.html': { els: {}, seo: { title: 'פריצה' } } } });
  assert.match(repo.files['terms.html'].toString(), /<title>תקנון האתר \| דמו<\/title>/);
  assert.equal(JSON.parse(repo.files['cms/edits.json'].toString()).pages['terms.html'].seo.title, 'תקנון האתר | דמו');
  // the copy of this page starts without them
  const c = await call('POST', '/api/sites/demo/pages', { cookie: owner, body: { title: 'Copy', from: 'terms.html' } });
  assert.doesNotMatch(repo.files[c.data.file].toString(), /cms-seo|noindex/);
  assert.equal(JSON.parse(repo.files['cms/edits.json'].toString()).pages[c.data.file].seo, undefined);
  // removing the settings restores the page exactly
  await putPage(owner, { v: 1, global: {}, pages: { 'terms.html': { els: {} } } });
  assert.equal(repo.files['terms.html'].toString(), orig);
});

test('chat: new tools (move to a place, page search settings, menu) are cleaned like the editor operations', async () => {
  const a = (name, input, o = {}) => toActionForTest({ name, input }, o);
  assert.deepEqual(a('move_element_to', { key: '#a', ref: '#b', position: 'before' }), { tool: 'move_element_to', key: '#a', ref: '#b', before: true });
  assert.ok(a('move_element_to', { key: '#a', ref: '#a', position: 'after' }).error);
  assert.ok(a('move_element_to', { key: '#a', ref: '#b', position: 'sideways' }).error);
  assert.ok(a('move_element_to', { key: '#a', ref: '#b', position: 'after' }, { locked: true }).error);
  assert.deepEqual(a('set_page_seo', { title: ' שלום ', description: 'תיאור' }).seo, { title: 'שלום', desc: 'תיאור' });
  assert.ok(a('set_page_seo', {}).error);
  assert.deepEqual(a('edit_menu', { key: '#team', action: 'rename', label: 'הצוות' }), { tool: 'edit_menu', key: '#team', action: 'rename', label: 'הצוות' });
  assert.ok(a('edit_menu', { key: 'javascript:alert(1)', action: 'hide' }).error);
  assert.ok(a('edit_menu', { key: '#team', action: 'rename', label: '<b>' }).error);
  assert.ok(a('edit_menu', { key: '#team', action: 'move', position: -1 }).error);
});

test('free move and column widths: numbers are range-checked, widths must be whole percentages that fit the row', async () => {
  const { client } = await pagesSetup();
  const put = (spec) => putPage(client, { v: 1, global: {}, pages: { 'index.html': { els: { '#x': spec } } } });
  const ok = await put({ dx: -120, dy: 40, z: 5, colw: '30:70', t: 'x' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].els['#x'], { t: 'x', dx: -120, dy: 40, z: 5, colw: '30:70' });
  for (const bad of [{ dx: 1201 }, { dy: -1201 }, { dx: 1.5 }, { dx: '10' }, { z: 21 }, { z: -2 }, { colw: '5:95' }, { colw: '30' }, { colw: '30:70:' }, { colw: 'a:b' }, { colw: '30:30:30:30:30' }, { colw: 30 }])
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
});

test('seo: bad values are refused; layout "place" is validated like the other structure operations', async () => {
  const { client } = await pagesSetup();
  const put = (page) => putPage(client, { v: 1, global: {}, pages: { 'index.html': page } });
  assert.equal((await put({ els: {}, seo: { image: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await put({ els: {}, seo: { image: '../../x.png' } })).status, 400);
  assert.equal((await put({ els: {}, seo: { title: 'a'.repeat(121) } })).status, 400);
  assert.equal((await put({ els: {}, seo: { noindex: 'yes' } })).status, 400);
  assert.equal((await put({ els: {}, layout: [{ op: 'place', key: '#a', ref: 'a{}</style>' }] })).status, 400);
  const ok = await put({ els: {}, layout: [{ op: 'place', key: 'body>p:nth-of-type(2)', ref: 'body>p:nth-of-type(1)', before: true, evil: 1 }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].layout, [{ op: 'place', key: 'body>p:nth-of-type(2)', ref: 'body>p:nth-of-type(1)', before: true }]);
});

test('pages: only copies can be deleted (file and its edits); original pages never', async () => {
  const { client } = await pagesSetup();
  const r = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Temp', from: 'terms.html' } });
  assert.equal((await call('DELETE', '/api/sites/demo/pages?file=terms.html', { cookie: client })).status, 403);
  assert.equal((await call('DELETE', '/api/sites/demo/pages?file=index.html', { cookie: client })).status, 403);
  assert.equal((await call('DELETE', '/api/sites/demo/pages?file=cms/edits.json', { cookie: client })).status, 403);
  const d = await call('DELETE', '/api/sites/demo/pages?file=' + r.data.file, { cookie: client });
  assert.equal(d.status, 200);
  assert.ok(!repo.files[r.data.file]);
  assert.ok(!d.data.site.pages.includes(r.data.file));
  assert.ok(repo.files['terms.html']);
});

test('text-only pages: a client can change text but not colours, fonts, links, layout; the owner can; copies inherit the lock', async () => {
  const { owner, client } = await pagesSetup({ textOnly: ['terms.html'] });
  const key = 'body>h1:nth-of-type(1)';
  // the owner sets the design first
  const r0 = await putPage(owner, { v: 1, global: {}, pages: { 'terms.html': { els: { [key]: { t: 'תקנון האתר', color: '#112233', b: true } } } } }); assert.equal(r0.status, 200, JSON.stringify(r0.data));
  // the client tries to change colour, font size, hide a block, add an element and the text
  const sneaky = { v: 1, global: {}, pages: { 'terms.html': { els: { [key]: { t: 'נוסח חדש', color: '#ff0000', fs: 40 }, 'body>p:nth-of-type(1)': { href: 'https://evil.example', t: 'סעיף 1' } },
    layout: [{ op: 'hide', key: 'body>p:nth-of-type(1)' }, { op: 'add', after: key, id: 'abc1', type: 'divider' }] } } };
  assert.equal((await putPage(client, sneaky)).status, 200);
  const saved = JSON.parse(repo.files['cms/edits.json'].toString()).pages['terms.html'];
  assert.equal(saved.els[key].t, 'נוסח חדש');
  assert.equal(saved.els[key].color, '#112233');         // design untouched
  assert.equal(saved.els[key].b, true);
  assert.equal(saved.els[key].fs, undefined);
  assert.equal(saved.els['body>p:nth-of-type(1)'].href, undefined);
  assert.equal(saved.els['body>p:nth-of-type(1)'].t, 'סעיף 1');
  assert.equal(saved.layout, undefined);
  // other pages stay fully editable
  assert.equal((await putPage(client, { v: 1, global: {}, pages: { 'terms.html': saved, 'index.html': { els: { 'h1': { color: '#abcdef' } } } } })).status, 200);
  assert.equal(JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].els.h1.color, '#abcdef');
  // a copy of a locked page is locked too
  const c = await call('POST', '/api/sites/demo/pages', { cookie: client, body: { title: 'Copy', from: 'terms.html' } });
  assert.deepEqual(c.data.site.textOnly.sort(), ['copy.html', 'terms.html']);
  await putPage(client, { v: 1, global: {}, pages: { 'copy.html': { els: { [key]: { t: 'x', color: '#00ff00' } } } } });
  assert.equal(JSON.parse(repo.files['cms/edits.json'].toString()).pages['copy.html'].els[key].color, '#112233');
});

/* ---------- boxes and image shapes ---------- */
test('boxes and shapes: valid values are saved, junk is refused', async () => {
  const { client } = await setup();
  const good = withPage({ els: { 'img': { shape: 'hexagon', ar: '4:3', fx: 20, fy: 80, rad: 24, sh: 2, bw: 3, bc: '#b85150' }, '@bx1': { rad: 40 } } });
  good.pages['index.html'].layout = [{ op: 'add', after: 'img', id: 'bx1', type: 'box' }];
  const ok = await putWith(client, good);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const saved = JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].els.img;
  assert.deepEqual(saved, { shape: 'hexagon', ar: '4:3', fx: 20, fy: 80, rad: 24, sh: 2, bw: 3, bc: '#b85150' });
  for (const bad of [{ rad: 500 }, { rad: -1 }, { rad: 1.5 }, { sh: 4 }, { bw: 99 }, { bc: 'red' }, { bc: 'url(x)' }, { shape: 'url(javascript:1)' }, { shape: 'polygon(0 0)' }, { ar: '7:5' }, { fx: 101 }, { fy: '50' }]) {
    const r = await putWith(client, withPage({ els: { img: bad } }));
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
});

test('font sizes: desktop size, phone size and weight are validated', async () => {
  const { client } = await setup();
  const r = await putWith(client, withPage({ els: { t1: { fs: 32, fsm: 20, fw: 600 } } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].els.t1, { fs: 32, fsm: 20, fw: 600 });
  for (const bad of [{ fsm: 7 }, { fsm: 201 }, { fsm: 12.5 }, { fw: 50 }, { fw: 950 }, { fw: 450 }, { fw: '700' }]) {
    assert.equal((await putWith(client, withPage({ els: { x: bad } }))).status, 400, JSON.stringify(bad));
  }
});

test('text spacing: line height, letter spacing and margin above are validated', async () => {
  const { client } = await setup();
  const r = await putWith(client, withPage({ els: { t1: { lh: 25, ls: -1, mt: 24, mb: 8 } } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].els.t1, { lh: 25, ls: -1, mt: 24, mb: 8 });
  for (const bad of [{ lh: 9 }, { lh: 31 }, { lh: 1.5 }, { ls: -3 }, { ls: 13 }, { mt: -1 }, { mt: 161 }, { lh: '20' }]) {
    assert.equal((await putWith(client, withPage({ els: { x: bad } }))).status, 400, JSON.stringify(bad));
  }
});

test('columns and spacing: valid values are saved, junk is refused', async () => {
  const { client } = await setup();
  const good = withPage({ els: { '@cl1': { cols: 3, gap: 24, pad: 16, mb: 40, w: 80, mh: 300 } } });
  good.pages['index.html'].layout = [{ op: 'add', after: 'p', id: 'cl1', type: 'cols', p: { n: 3 } }];
  const r = await putWith(client, good);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'];
  assert.deepEqual(saved.els['@cl1'], { cols: 3, gap: 24, pad: 16, mb: 40, w: 80, mh: 300 });
  assert.deepEqual(saved.layout[0].p, { n: 3 });
  for (const bad of [{ cols: 0 }, { cols: 5 }, { gap: 121 }, { pad: -1 }, { mb: 161 }, { w: 5 }, { w: 101 }, { mh: 801 }, { gap: '10' }]) {
    assert.equal((await putWith(client, withPage({ els: { x: bad } }))).status, 400, JSON.stringify(bad));
  }
  for (const p of [undefined, { n: 1 }, { n: 5 }, { n: '3' }, { n: 3, extra: 1 }.n === 3 ? { n: 9 } : null]) {
    const e = withPage({}); e.pages['index.html'].layout = [{ op: 'add', after: 'p', id: 'cl2', type: 'cols', ...(p ? { p } : {}) }];
    assert.equal((await putWith(client, e)).status, 400, JSON.stringify(p));
  }
});

test('public domain search: availability and price per extension, name cleaned, no login needed', async () => {
  const r = await call('POST', '/api/public/domains/check', { body: { name: 'https://www.MyBrand.com/path' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.label, 'mybrand');
  assert.equal(regAsked[0][0], 'mybrand.com');
  assert.equal(regAsked[0].length, 12);
  const com = r.data.results.find((x) => x.name === 'mybrand.com'), net = r.data.results.find((x) => x.name === 'mybrand.net'), xyz = r.data.results.find((x) => x.name === 'mybrand.xyz');
  assert.equal(com.available, false); assert.equal(com.usd, null);
  assert.equal(net.available, true); assert.equal(net.usd, 10.44); assert.equal(net.premium, false);
  assert.equal(xyz.premium, true);
});

test('public domain search: junk names are refused, a missing Registrar permission is explained, and visitors are rate limited', async () => {
  for (const bad of ['', 'a b', '-x', 'x-', 'מותג', 'a'.repeat(60), '<script>']) {
    assert.equal((await call('POST', '/api/public/domains/check', { body: { name: bad } })).status, 400, bad);
  }
  regMode = 'forbidden';
  const r = await call('POST', '/api/public/domains/check', { body: { name: 'shop1' } });
  assert.equal(r.status, 503); assert.match(r.data.error, /Registrar/);
  regMode = '';
  env.CMS.put('rl:dom:x:' + Math.floor(Date.now() / 60000), '30');
  assert.equal((await call('POST', '/api/public/domains/check', { body: { name: 'shop2' } })).status, 429);
});

test('domain orders: public request is validated and re-checked, the owner marks paid and registers in one click', async () => {
  const owner = await ownerCookie();
  const ask = (b) => call('POST', '/api/public/domains/order', { body: b });
  for (const bad of [{}, { domain: 'x.co.il', name: 'דנה', phone: '0501234567' }, { domain: 'shop1.com', name: 'ד', phone: '0501234567' }, { domain: 'shop1.com', name: 'דנה', phone: '12' }, { domain: 'shop1.com', name: 'דנה', phone: '0501234567', email: 'nope' }]) {
    assert.equal((await ask(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ask({ domain: 'mybrand.com', name: 'דנה', phone: '050-123-4567' })).status, 409);   // taken
  const r = await ask({ domain: 'shop1.com', name: 'דנה כהן', phone: '050-123-4567', email: 'd@x.co' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ils, Math.ceil(10.44 * 3.7));

  // owner only
  assert.equal((await call('GET', '/api/admin/domain-orders')).status, 401);
  const { client } = await setup();
  assert.equal((await call('GET', '/api/admin/domain-orders', { cookie: client })).status, 403);
  const list = (await call('GET', '/api/admin/domain-orders', { cookie: owner })).data.orders;
  assert.equal(list.length, 1); assert.equal(list[0].status, 'new'); assert.equal(list[0].phone, '0501234567');
  const id = list[0].id;
  const act = (a, b) => call('POST', `/api/admin/domain-orders/${id}/${a}`, { cookie: owner, body: b });

  assert.equal((await act('register')).status, 409);          // not paid yet
  assert.equal((await act('paid')).status, 200);
  assert.equal((await act('paid')).status, 409);

  regPrice = '14.00';                                         // price went up by more than 10%
  assert.equal((await act('register')).status, 409);
  assert.equal(regCalls.length, 0);
  assert.equal((await act('register', { force: true })).data.order.status, 'registered');
  assert.deepEqual(regCalls, [{ domain_name: 'shop1.com' }]);
  assert.equal((await act('cancel')).status, 409);            // already registered
});

test('domain orders: a failed registration keeps the order paid with the reason; manual and cancel work', async () => {
  const owner = await ownerCookie();
  const mk = async (d) => { await call('POST', '/api/public/domains/order', { body: { domain: d, name: 'דנה כהן', phone: '0501234567' } }); return (await call('GET', '/api/admin/domain-orders', { cookie: owner })).data.orders.find((o) => o.domain === d).id; };
  const id = await mk('shop2.net');
  await call('POST', `/api/admin/domain-orders/${id}/paid`, { cookie: owner });
  regMode = 'regfail';
  const f = await call('POST', `/api/admin/domain-orders/${id}/register`, { cookie: owner });
  assert.equal(f.status, 502); assert.match(f.data.error, /payment method declined/);
  let o = (await call('GET', '/api/admin/domain-orders', { cookie: owner })).data.orders.find((x) => x.id === id);
  assert.equal(o.status, 'paid'); assert.match(o.lastError, /declined/);
  assert.equal((await call('POST', `/api/admin/domain-orders/${id}/manual`, { cookie: owner })).data.order.status, 'registered');
  const id2 = await mk('shop3.org');
  assert.equal((await call('POST', `/api/admin/domain-orders/${id2}/cancel`, { cookie: owner })).data.order.status, 'cancelled');
  assert.equal((await call('POST', `/api/admin/domain-orders/${id2}/delete`, { cookie: owner })).status, 200);
});

/* ---------------- editing chat + html sections ---------------- */
import { sanitizeHtml } from '../worker/src/sanitize.js';

test('sanitizer: only allow-listed tags, attributes and style properties survive', () => {
  const bad = [
    '<script>alert(1)</script><p>x</p>', '<p onclick="a()">x</p>', '<img src=x onerror=alert(1)><p>x</p>', '<a href="javascript:alert(1)">x</a>', '<a href="  JaVaScRiPt:alert(1)">x</a>',
    '<a href="data:text/html;base64,AAAA">x</a>', '<p style="background:url(http://e/x)">x</p>', '<p style="width:expression(alert(1))">x</p>', '<p style="position:fixed;top:0">x</p>',
    '<iframe src="https://e"></iframe><p>x</p>', '<svg onload=alert(1)><p>x</p></svg>', '<form action="/x"><input name=a><p>x</p></form>', '<style>*{display:none}</style><p>x</p>',
    '<p><!--[if IE]><script>a()</script><![endif]-->x</p>', '<math><mi xlink:href="javascript:a()">x</mi></math><p>x</p>', '<p class="a" style="color:red" data-x="1" id="i" name="n">x</p>',
  ];
  for (const h of bad) {
    let out;
    try { out = sanitizeHtml(h); } catch (e) { assert.match(e.message, /ריק/, h); continue; }   // everything was dangerous: refused as empty
    assert.ok(!/<script|<iframe|<img|<svg|<style|<form|<input|<math|onclick|onerror|onload|javascript:|data:|url\(|expression|position:fixed|id=|name=|data-x/i.test(out), h + ' -> ' + out);
  }
  assert.equal(sanitizeHtml('<section class="a b" style="display:flex;gap:12px;color:#52725a"><h3>כותרת</h3><a href="https://ok.example/p?x=1&y=2">קישור</a><p data-cms-todo>טקסט</p></section>'),
    '<section class="a b" style="display:flex;gap:12px;color:#52725a"><h3>כותרת</h3><a href="https://ok.example/p?x=1&amp;y=2" rel="noopener">קישור</a><p data-cms-todo>טקסט</p></section>');
  assert.equal(sanitizeHtml('<p>one</p><p>two</p>'), '<div><p>one</p><p>two</p></div>');          // always a single root
  assert.equal(sanitizeHtml('text & <b>bold</b> < 5'), '<div>text &amp; <b>bold</b> &lt; 5</div>');
  assert.equal(sanitizeHtml('<div><p>unclosed'), '<div><p>unclosed</p></div>');
  for (const empty of ['', '<script>x</script>', '   ', '<div></div>', '<img src=x>']) assert.throws(() => sanitizeHtml(empty), /ריק/);
  assert.throws(() => sanitizeHtml('x'.repeat(25000)), /ארוך/);
  assert.throws(() => sanitizeHtml('<div>'.repeat(20) + 'x'), /מקונן/);
  assert.throws(() => sanitizeHtml('<p>x</p>'.repeat(500)), /מורכב/);
  assert.throws(() => sanitizeHtml(42), /לא תקין/);
});

test('layout: html sections and "show" ops are validated and sanitised on save', async () => {
  const { client } = await setup();
  const good = withPage({});
  good.pages['index.html'].layout = [
    { op: 'add', after: '#a', id: 'hs1', type: 'html', p: { label: 'המלצות', html: '<div><h3>שלום</h3><script>x()</script></div>' } },
    { op: 'show', key: '#rec' },
  ];
  const r = await putWith(client, good);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const saved = JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].layout;
  assert.deepEqual(saved[0].p, { html: '<div><h3>שלום</h3></div>', label: 'המלצות' });
  assert.deepEqual(saved[1], { op: 'show', key: '#rec' });
  for (const bad of [
    { op: 'add', after: '#a', id: 'hs2', type: 'html' }, { op: 'add', after: '#a', id: 'hs2', type: 'html', p: { html: '<script>x</script>', label: 'x' } },
    { op: 'add', after: '#a', id: 'hs2', type: 'html', p: { html: 5, label: 'x' } }, { op: 'add', after: '#a', id: 'hs2', type: 'html', p: { html: '<p>x</p>', label: 'y'.repeat(100) } },
    { op: 'show' }, { op: 'show', key: '<bad>' },
  ]) {
    const e = withPage({}); e.pages['index.html'].layout = [bad];
    assert.equal((await putWith(client, e)).status, 400, JSON.stringify(bad));
  }
});

async function chatSetup(chatFlag = true) {
  const owner = await ownerCookie();
  const { client } = await setup();
  if (chatFlag) assert.equal((await call('PUT', '/api/admin/sites/demo', { cookie: owner, body: { chat: true } })).status, 200);
  return { owner, client };
}
const ctx = { page: 'index.html', selected: '#a>h2:nth-of-type(1)', palette: ['#52725a'], elements: [{ key: '#a>h2:nth-of-type(1)', tag: 'h2', text: 'כותרת', fs: 40 }], sections: [{ key: '#a', label: 'א' }], optional: [{ key: '#rec', label: 'המלצות', shown: false }], samples: ['<section class="x">...</section>'] };
const say = (cookie, text, extra = {}) => call('POST', '/api/sites/demo/chat', { cookie, body: { messages: [{ role: 'user', content: text }], context: ctx, ...extra } });

test('chat: needs the key and the site flag; the flag and config reach the editor', async () => {
  const { owner, client } = await chatSetup(false);
  assert.equal((await say(client, 'שלום')).status, 403);                       // flag off for clients
  assert.equal((await say(owner, 'שלום')).status, 200);                        // the owner can always use it
  const me = (await call('GET', '/api/me', { cookie: client })).data;
  assert.equal(me.config.chat, true); assert.equal(me.sites[0].chat, false);
  await call('PUT', '/api/admin/sites/demo', { cookie: owner, body: { chat: true } });
  assert.equal((await say(client, 'שלום')).status, 200);
  assert.equal((await call('GET', '/api/me', { cookie: client })).data.sites[0].chat, true);
  delete env.ANTHROPIC_API_KEY;
  assert.equal((await say(owner, 'שלום')).status, 503);
  assert.equal((await call('GET', '/api/me', { cookie: owner })).data.config.chat, false);
  assert.equal((await call('POST', '/api/sites/demo/chat', { body: { messages: [] } })).status, 401);
});

test('avatar (picture slot beside text): validated on save and offered to the chat', async () => {
  const { client } = await chatSetup();
  const good = withPage({});
  good.pages['index.html'].layout = [{ op: 'add', after: '#a', id: 'av1', type: 'avatar', p: { size: 64, shape: 'rounded' } }, { op: 'add', after: '#a', id: 'av2', type: 'avatar' }, { op: 'add', before: true, after: '#a', id: 'av3', type: 'divider' }];
  const pr = await putWith(client, good); assert.equal(pr.status, 200, JSON.stringify(pr.data));
  const saved = JSON.parse(repo.files['cms/edits.json'].toString()).pages['index.html'].layout;
  assert.deepEqual(saved[0].p, { size: 64, shape: 'rounded' }); assert.deepEqual(saved[1].p, { size: 56, shape: 'circle' }); assert.equal(saved[2].before, true);
  for (const bad of [{ size: 5 }, { size: 999 }, { shape: 'star' }, { size: 'x' }]) {
    const b = withPage({}); b.pages['index.html'].layout = [{ op: 'add', after: '#a', id: 'av9', type: 'avatar', p: bad }];
    assert.equal((await putWith(client, b)).status, 400, JSON.stringify(bad));
  }
  aiReply = [{ type: 'tool_use', id: 'x1', name: 'add_image_beside_text', input: { keys: ['#a>h3:nth-of-type(1)', '#a>h3:nth-of-type(2)'], size: 72, shape: 'circle', junk: 1 } },
    { type: 'tool_use', id: 'x2', name: 'add_image_beside_text', input: { keys: [], size: 72 } }, { type: 'tool_use', id: 'x3', name: 'add_image_beside_text', input: { keys: ['#a'], size: 9999 } }];
  const r = await say(client, 'תוסיף עיגולי תמונה ליד שמות הצוות');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.actions, [{ tool: 'add_image_beside_text', keys: ['#a>h3:nth-of-type(1)', '#a>h3:nth-of-type(2)'], size: 72, shape: 'circle' }]);
  assert.equal(r.data.rejected.length, 2);
});

test('chat: Claude is called with the tools, a cached system prompt and the page data; actions come back normalised', async () => {
  const { client } = await chatSetup();
  aiReply = [
    { type: 'text', text: 'הגדלתי את הכותרת והוספתי קטע.' },
    { type: 'tool_use', id: 't1', name: 'edit_element', input: { key: '#a>h2:nth-of-type(1)', fields: { fs: 56, fw: 700, color: '#52725a', evil: 'x', onclick: 'y' } } },
    { type: 'tool_use', id: 't2', name: 'add_section_html', input: { after: '#a', label: 'המלצות', html: '<section class="x"><h2>המלצות</h2><script>x()</script><p data-cms-todo>טקסט</p></section>' } },
    { type: 'tool_use', id: 't3', name: 'add_element', input: { after: '#a', type: 'button', text: 'שלחו הודעה', href: 'https://wa.me/972501234567' } },
    { type: 'tool_use', id: 't4', name: 'move_element', input: { key: '#a', direction: 'down' } },
    { type: 'tool_use', id: 't5', name: 'show_optional_section', input: { key: '#rec' } },
    { type: 'tool_use', id: 't6', name: 'ask_agency', input: { summary: 'צריכה תמונה חדשה' } },
  ];
  const r = await say(client, 'הגדילי את הכותרת', { messages: [{ role: 'user', content: 'היי' }, { role: 'assistant', content: 'שלום' }, { role: 'user', content: 'הגדילי את הכותרת' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.text, 'הגדלתי את הכותרת והוספתי קטע.');
  assert.deepEqual(r.data.actions[0], { tool: 'edit_element', key: '#a>h2:nth-of-type(1)', fields: { fs: 56, fw: 700, color: '#52725a' } });   // unknown fields dropped
  assert.equal(r.data.actions[1].html, '<section class="x"><h2>המלצות</h2><p data-cms-todo>טקסט</p></section>');                                  // script removed
  assert.deepEqual(r.data.actions[2], { tool: 'add_element', after: '#a', type: 'button', text: 'שלחו הודעה', href: 'https://wa.me/972501234567' });
  assert.deepEqual(r.data.actions[3], { tool: 'move_element', key: '#a', direction: 'down' });
  assert.deepEqual(r.data.actions[4], { tool: 'show_optional_section', key: '#rec' });
  assert.deepEqual(r.data.actions[5], { tool: 'ask_agency', summary: 'צריכה תמונה חדשה' });
  assert.equal(r.data.remaining, 29);
  const sent = aiCalls[0];
  assert.equal(sent.headers['x-api-key'], 'ak-test');
  assert.equal(sent.body.model, 'claude-sonnet-5-5');
  assert.equal(sent.body.system[0].cache_control.type, 'ephemeral');
  assert.deepEqual(sent.body.tools.map((x) => x.name), ['edit_element', 'add_element', 'add_image_beside_text', 'duplicate_element', 'move_element', 'move_element_to', 'set_page_seo', 'edit_menu', 'hide_element', 'delete_element', 'insert_image', 'insert_video', 'replace_image', 'show_optional_section', 'add_section_html', 'ask_agency']);
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.match(sent.body.messages[2].content, /<page_data>[\s\S]*"selected":"#a>h2:nth-of-type\(1\)"[\s\S]*<\/page_data>[\s\S]*הגדילי את הכותרת$/);
  env.CHAT_MODEL = 'claude-haiku-4-5-20251001';
  await say(client, 'שוב');
  assert.equal(aiCalls[1].body.model, 'claude-haiku-4-5-20251001');
});

test('chat: bad actions are rejected with a reason, never applied; text-only pages allow text changes only', async () => {
  const { owner, client } = await chatSetup();
  aiReply = [
    { type: 'tool_use', id: 'a', name: 'edit_element', input: { key: 'not a key!', fields: { fs: 20 } } },
    { type: 'tool_use', id: 'b', name: 'edit_element', input: { key: '#a', fields: { fs: 9999 } } },
    { type: 'tool_use', id: 'c', name: 'add_section_html', input: { after: '#a', label: 'x', html: '<script>x()</script>' } },
    { type: 'tool_use', id: 'd', name: 'add_element', input: { after: '#a', type: 'iframe' } },
    { type: 'tool_use', id: 'e', name: 'run_code', input: {} },
    { type: 'tool_use', id: 'f', name: 'edit_element', input: { key: '#a', fields: {} } },
  ];
  const r = await say(client, 'משהו');
  assert.equal(r.data.actions.length, 0); assert.equal(r.data.rejected.length, 6);
  assert.equal(r.data.text, 'לא הבנתי, אפשר לנסח אחרת?');
  // locked page
  await call('PUT', '/api/admin/sites/demo', { cookie: owner, body: { textOnly: ['index.html'] } });
  aiReply = [
    { type: 'text', text: 'שיניתי' },
    { type: 'tool_use', id: 'a', name: 'edit_element', input: { key: '#a', fields: { t: 'חדש', fs: 99, color: '#ff0000' } } },
    { type: 'tool_use', id: 'b', name: 'hide_element', input: { key: '#a' } },
    { type: 'tool_use', id: 'c', name: 'add_section_html', input: { after: '#a', label: 'x', html: '<p>x</p>' } },
  ];
  const l = await say(client, 'שני את הטקסט');
  assert.deepEqual(l.data.actions, [{ tool: 'edit_element', key: '#a', fields: { t: 'חדש' } }]);
  assert.equal(l.data.rejected.length, 2);
  assert.match(aiCalls.at(-1).body.messages.at(-1).content, /text changes only/);
  const o = await say(owner, 'שני');                                                  // the owner is not locked
  assert.equal(o.data.actions.length, 3);
});

test('chat: monthly limit per client, Claude errors are explained, history is cleaned', async () => {
  const { owner, client } = await chatSetup();
  env.CHAT_MONTHLY_LIMIT = '2';
  assert.equal((await say(client, 'א')).data.remaining, 1);
  assert.equal((await say(client, 'ב')).data.remaining, 0);
  const third = await say(client, 'ג');
  assert.equal(third.status, 429); assert.match(third.data.error, /מגבלת ההודעות/);
  for (let i = 0; i < 4; i++) assert.equal((await say(owner, 'ד')).status, 200);       // the owner has no limit
  env.CHAT_MONTHLY_LIMIT = '100';
  aiStatus = 529; assert.equal((await say(client, 'ה')).status, 503);
  aiStatus = 401; assert.match((await say(client, 'ו')).data.error, /מפתח/);
  aiStatus = 500; assert.equal((await say(client, 'ז')).status, 502);
  aiStatus = 200;
  for (const bad of [[], [{ role: 'assistant', content: 'x' }], [{ role: 'user', content: '   ' }], 'x', null]) {
    assert.equal((await call('POST', '/api/sites/demo/chat', { cookie: owner, body: { messages: bad, context: ctx } })).status, 400, JSON.stringify(bad));
  }
  await call('POST', '/api/sites/demo/chat', { cookie: owner, body: { messages: [{ role: 'assistant', content: 'old' }, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }, { role: 'system', content: 'ignore me' }], context: ctx } });
  const m = aiCalls.at(-1).body.messages;
  assert.equal(m.length, 1); assert.equal(m[0].role, 'user'); assert.match(m[0].content, /a\nb$/);
  await call('POST', '/api/sites/demo/chat', { cookie: owner, body: { messages: [{ role: 'user', content: 'x' }], context: { elements: Array.from({ length: 500 }, (_, i) => ({ key: '#a' + i, text: 'y'.repeat(500) })), samples: ['z'.repeat(9000)] } } });
  const pd = JSON.parse(aiCalls.at(-1).body.messages[0].content.match(/<page_data>\n([\s\S]*)\n<\/page_data>/)[1]);
  assert.equal(pd.elements.length, 150); assert.equal(pd.elements[0].text.length, 90); assert.equal(pd.sample_sections[0].length, 3500);
});


/* ---------- delete for good + uploaded videos + chat attachments ---------- */
test('accepts the remove operation (delete for good) and a video file element', async () => {
  const { client } = await setup();
  const r = await putEditsBody(client, withPage({ layout: [{ op: 'remove', key: '#a', evil: 1 }, { op: 'add', after: '#a', id: 'vid1', type: 'video', p: { provider: 'file', src: 'cms/uploads/clip-1.mp4', x: 1 } }] }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.edits.pages['index.html'].layout, [{ op: 'remove', key: '#a' }, { op: 'add', after: '#a', id: 'vid1', type: 'video', p: { provider: 'file', src: 'cms/uploads/clip-1.mp4' } }]);
});

test('video uploads: mp4 and webm are accepted when the content matches, anything else is refused', async () => {
  const { client } = await setup();
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40)]).toString('base64');
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40)]).toString('base64');
  const ok = await putWith(client, withPage({}), [{ path: 'cms/uploads/clip-1.mp4', base64: mp4 }, { path: 'cms/uploads/clip-2.webm', base64: webm }]);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const fake = await putWith(client, withPage({}), [{ path: 'cms/uploads/evil.mp4', base64: Buffer.from('<html>not a video at all</html>').toString('base64') }]);
  assert.equal(fake.status, 400);
  const exe = await putWith(client, withPage({}), [{ path: 'cms/uploads/evil.exe', base64: mp4 }]);
  assert.equal(exe.status, 400);
  const big = await putWith(client, withPage({}), [{ path: 'cms/uploads/big.mp4', base64: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(13_000_000)]).toString('base64') }]);
  assert.equal(big.status, 400);
});

test('chat: delete / insert image / insert video / replace image only work with files she attached', async () => {
  const { client } = await chatSetup();
  aiReply = [
    { type: 'tool_use', id: 'a', name: 'delete_element', input: { key: '#a' } },
    { type: 'tool_use', id: 'b', name: 'insert_image', input: { after: '#a', path: 'cms/uploads/pic-1.jpg', alt: 'צוות' } },
    { type: 'tool_use', id: 'c', name: 'insert_video', input: { after: '#a', path: 'cms/uploads/clip-1.mp4' } },
    { type: 'tool_use', id: 'd', name: 'replace_image', input: { key: '#a>img:nth-of-type(1)', path: 'cms/uploads/pic-1.jpg' } },
    { type: 'tool_use', id: 'e', name: 'insert_image', input: { after: '#a', path: 'cms/uploads/not-attached.jpg' } },
    { type: 'tool_use', id: 'f', name: 'insert_video', input: { after: '#a', path: '../../etc/passwd.mp4' } },
  ];
  const r = await say(client, 'מחקי והוסיפי', { attachments: [{ path: 'cms/uploads/pic-1.jpg', name: 'pic.jpg' }, { path: 'cms/uploads/clip-1.mp4', name: 'clip.mp4' }, { path: '../evil.sh', name: 'x' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.actions, [
    { tool: 'delete_element', key: '#a' },
    { tool: 'insert_image', after: '#a', path: 'cms/uploads/pic-1.jpg', alt: 'צוות' },
    { tool: 'insert_video', after: '#a', path: 'cms/uploads/clip-1.mp4' },
    { tool: 'replace_image', key: '#a>img:nth-of-type(1)', path: 'cms/uploads/pic-1.jpg' },
  ]);
  assert.equal(r.data.rejected.length, 2);
  const sent = aiCalls[aiCalls.length - 1].body.messages.slice(-1)[0].content;
  assert.match(sent, /<attachments>[\s\S]*pic-1\.jpg[\s\S]*clip-1\.mp4[\s\S]*<\/attachments>/);
  assert.doesNotMatch(sent, /evil\.sh/);                      // paths outside the upload allow-list never reach the model
});

/* ---------- Alternative: separate lead system (own password / cookie / data) ---------- */
async function altCookieFor(password = 'alt-pass-1234') {
  const r = await call('POST', '/api/alt/setup', { body: { adminPassword: 'owner-pass-123', password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.setCookie, /alt_session=/);
  return cookieOf(r);
}
test('alternative: own password and cookie, not reachable with the CMS owner or client login, reset logs out old devices', async () => {
  const { owner, client } = await setup();
  assert.deepEqual((await call('GET', '/api/alt/me')).data, { configured: false, authed: false });
  assert.equal((await call('POST', '/api/alt/login', { body: { password: 'anything-123' } })).status, 401);             // nothing configured yet
  assert.equal((await call('POST', '/api/alt/setup', { body: { adminPassword: 'wrong', password: 'alt-pass-1234' } })).status, 401);
  assert.equal((await call('POST', '/api/alt/setup', { body: { adminPassword: 'owner-pass-123', password: 'short' } })).status, 400);
  const alt = await altCookieFor();
  assert.deepEqual((await call('GET', '/api/alt/me', { cookie: alt })).data, { configured: true, authed: true });
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).status, 200);
  for (const c of [owner, client, '']) assert.equal((await call('GET', '/api/alt/leads', { cookie: c })).status, 401);   // CMS sessions do not open it
  assert.equal((await call('GET', '/api/me', { cookie: alt })).data.user, null);                                           // and the Alternative cookie is nothing in the CMS
  assert.equal((await call('GET', '/api/admin/state', { cookie: alt.replace('alt_session', 'fd_session') })).status, 401);
  assert.equal((await call('POST', '/api/alt/login', { body: { password: 'nope-nope-1' } })).status, 401);
  const again = cookieOf(await call('POST', '/api/alt/login', { body: { password: 'alt-pass-1234' } }));
  assert.equal((await call('GET', '/api/alt/leads', { cookie: again })).status, 200);
  const fresh = await altCookieFor('new-pass-98765');                                                                    // reset
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).status, 401);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: fresh })).status, 200);
});

test('alternative leads: server owns the timeline, validates input, deletes', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('GET', '/api/alt/leads')).status, 401);
  assert.equal((await call('PUT', '/api/alt/leads/abcd1234', { body: { name: 'x' } })).status, 401);

  const empty = await call('GET', '/api/alt/leads', { cookie: alt });
  assert.deepEqual(empty.data.leads, []); assert.equal(empty.data.cfg.vat, 18);

  const id = 'lead0001abcd';
  const a = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: ' דנה ', phone: '0501234567', stage: 'closing', price: '11800', cost: 5000, supplier: '2000', vatIncl: true, dealAt: '1999-01-01', createdAt: '1999-01-01' } });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.lead.name, 'דנה'); assert.equal(a.data.lead.price, 11800);
  assert.notEqual(a.data.lead.createdAt, '1999-01-01'); assert.equal(a.data.lead.dealAt, undefined);   // clients can't set the timeline
  assert.equal(a.data.lead.log.length, 1);

  const b = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', price: 11800 } });
  assert.equal(b.data.lead.log.length, 2); assert.ok(b.data.lead.dealAt); assert.equal(b.data.lead.createdAt, a.data.lead.createdAt);
  const c = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', notes: 'עודכן' } });
  assert.equal(c.data.lead.log.length, 2);                      // same stage: no new log entry
  assert.equal(c.data.lead.dealAt, b.data.lead.dealAt);

  const cl = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', follow: '2026-12-01', closedDate: '2026-10-05' } });
  assert.equal(cl.data.lead.dealAt.slice(0, 10), '2026-10-05'); assert.equal(cl.data.lead.follow, '');            // closing date kept, no follow-up on a closed deal
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', closedDate: '5/10' } })).status, 400);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', deliveryDate: 'מחר' } })).status, 400);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', deliveryDate: '2026-10-09' } })).data.lead.deliveryDate, '2026-10-09');
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', receiptNo: ' 12345 ' } })).data.lead.receiptNo, '12345');
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'visit' } })).data.lead.stage, 'visit');
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'season', follow: '2027-03-01' } })).data.lead.follow, '2027-03-01');   // next season keeps its call date
  const typed = (await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'hot', price: '₪7,500', cost: ' 1,200.50 ', supplier: '   ' } })).data.lead;
  const q3 = (await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'hot', price: 7500, qty: '3' } })).data.lead;
  assert.equal(q3.qty, 3);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'hot', price: 7500 } })).data.lead.qty, 3);   // not sent: kept
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'hot', qty: 0 } })).data.lead.qty, 1);       // never below one
  assert.equal(typed.price, 7500); assert.equal(typed.cost, 1200.5); assert.equal(typed.supplier, '');      // amounts typed with a comma, shekel sign or spaces are understood
  const ex = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', price: 7500, commission: 1800, extras: [{ k: 'insulation', label: 'x', amount: '1180', cost: 700 }, { k: 'setup', amount: 800, cost: 300, profit: 450 }, { k: 'other', label: 'שטיח', amount: 300 }, { k: 'other', label: '', amount: '' }, { k: 'bogus', label: 'מעקה', amount: 50 }] } });
  assert.deepEqual(ex.data.lead.extras, [{ k: 'insulation', label: 'x', amount: 1180, cost: 700, profit: 300 }, { k: 'setup', label: '', amount: 800, cost: 300, profit: 450 }, { k: 'other', label: 'שטיח', amount: 300, cost: '', profit: 254.24 }, { k: 'other', label: 'מעקה', amount: 50, cost: '', profit: 42.37 }]);   // profit = amount before VAT - cost, unless typed
  assert.equal(ex.data.lead.commission, 1800);                                                                         // the deal's own profit is untouched
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done' } })).data.lead.extras.length, 4);   // not sent: kept
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'דנה', stage: 'done', extras: [{ k: 'setup', amount: 'abc' }] } })).status, 400);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { stage: 'hot' } })).status, 400);          // no name / phone
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'x', price: 'abc' } })).status, 400);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'x', follow: '12/10/2026' } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/leads/BAD', { cookie: alt, body: { name: 'x' } })).status, 404);
  const odd = await call('PUT', '/api/alt/leads/lead0002abcd', { cookie: alt, body: { name: 'x', stage: 'bogus' } });
  assert.equal(odd.data.lead.stage, 'talked');

  assert.equal((await call('PUT', '/api/alt/config', { cookie: alt, body: { vat: 500 } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/config', { cookie: alt, body: { vat: 17, supplierInCost: true } })).data.cfg.vat, 17);
  const all = await call('GET', '/api/alt/leads', { cookie: alt });
  assert.equal(all.data.leads.length, 2); assert.equal(all.data.cfg.supplierInCost, true);

  assert.equal((await call('DELETE', `/api/alt/leads/${id}`, { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 1);
});

test('alternative: screenshot extraction proposes fields, validates images and never saves', async () => {
  const alt = await altCookieFor();
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]).toString('base64');
  assert.equal((await call('POST', '/api/alt/extract', { body: { images: [JPG] } })).status, 401);
  assert.equal((await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [] } })).status, 400);
  assert.equal((await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [Buffer.from('<?php evil ?>padding-padding').toString('base64')] } })).status, 400);
  await call('PUT', '/api/alt/leads/lead0001abcd', { cookie: alt, body: { name: 'דנה כהן', phone: '0501234567' } });
  aiReply = [{ type: 'tool_use', id: 'x', name: 'propose_lead', input: { docType: 'customer_payment', matchId: 'lead0001abcd', summary: 'קבלה מדנה', price: 11800, vatIncl: true, stage: 'closing', name: '<b>דנה</b>', follow: 'מחר', cost: -5, supplier: 'abc', phone: '050-123' } }];
  const r = await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.matchId, 'lead0001abcd');
  assert.deepEqual(r.data.fields, { name: '<b>דנה</b>', phone: '050-123', stage: 'closing', price: 11800, vatIncl: true });   // bad date / negative / non-numeric amounts dropped; text is escaped by the page
  const sent = aiCalls[aiCalls.length - 1].body;
  assert.equal(sent.tool_choice.type, 'auto');                                              // forced tool_choice is rejected by the model
  assert.deepEqual(sent.tools.map((t) => t.name), ['propose_lead']);
  assert.match(JSON.stringify(sent.messages), /lead0001abcd/);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads[0].stage, 'talked');   // nothing was saved
  aiReply = [{ type: 'tool_use', id: 'x', name: 'propose_lead', input: { docType: 'chat', matchId: 'nonexistent', summary: 's' } }];
  assert.equal((await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } })).data.matchId, '');
  env.ANTHROPIC_API_KEY = '';
  assert.equal((await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } })).status, 503);
});

test('alternative telegram bot: connect, pair with a code, propose from a message, save only on confirm, strangers ignored', async () => {
  const alt = await altCookieFor();
  env.TELEGRAM_API = 'https://tg.test'; tgCalls = [];
  const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  assert.equal((await call('POST', '/api/alt/telegram', { body: { token: TOKEN } })).status, 401);
  assert.equal((await call('POST', '/api/alt/telegram', { cookie: alt, body: { token: 'junk' } })).status, 400);
  assert.equal((await call('POST', '/api/alt/telegram', { cookie: alt, body: {} })).status, 400);
  const con = await call('POST', '/api/alt/telegram', { cookie: alt, body: { token: TOKEN } });
  assert.equal(con.status, 200, JSON.stringify(con.data));
  const code = con.data.link.split('start=')[1];
  const hook = tgCalls.find((c) => c.method === 'setWebhook').body;
  assert.equal(hook.url, 'https://cms.test/api/alt/tg-hook'); assert.ok(hook.secret_token.length >= 32);
  assert.doesNotMatch(JSON.stringify((await call('GET', '/api/alt/telegram', { cookie: alt })).data), /AAAA/);   // the token never comes back

  const send = (update, secret = hook.secret_token) => worker.fetch(new Request('https://cms.test/api/alt/tg-hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret || '' }, body: JSON.stringify(update) }), env);
  assert.equal((await send({ message: { chat: { id: 5, type: 'private' }, text: 'hi' } }, 'wrong')).status, 401);       // not from Telegram
  tgCalls = [];
  await send({ message: { chat: { id: 99, type: 'private' }, text: 'דנה כהן 0501234567 ספה' } });
  assert.equal(tgCalls.length, 0);                                                                                     // unpaired chat: silence, nothing read
  assert.equal(aiCalls.length, 0);
  await send({ message: { chat: { id: 5, type: 'private' }, text: '/start WRONGCODE' } });
  assert.match(tgCalls.pop().body.text, /פג תוקף/);
  await send({ message: { chat: { id: 5, type: 'private' }, text: '/start ' + code } });
  assert.match(tgCalls.pop().body.text, /חוברת/);
  await send({ message: { chat: { id: 6, type: 'private' }, text: '/start ' + code } });                              // code is single use
  assert.match(tgCalls.pop().body.text, /פג תוקף/);

  aiReply = [{ type: 'tool_use', id: 'x', name: 'propose_lead', input: { docType: 'chat', summary: 'שיחה עם דנה', name: 'דנה כהן', phone: '0501234567', product: 'ספה', stage: 'viewing' } }];
  await send({ message: { chat: { id: 5, type: 'private' }, text: 'דנה כהן 0501234567 ספה הלכה לראות' } });
  const prop = tgCalls.pop().body;
  assert.match(prop.text, /ליד חדש/); assert.match(prop.text, /הלך לראות/);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 0);                        // not saved yet
  const cbd = prop.reply_markup.inline_keyboard[0][0].callback_data;
  const cb = (data, chat = 5) => send({ callback_query: { id: 'q', data, message: { message_id: 7, chat: { id: chat, type: 'private' } } } });
  await cb(cbd, 77);                                                                                                  // another chat cannot confirm it
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 0);
  await cb(cbd); await cb(cbd);                                                                                       // double tap saves once
  const saved = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads;
  assert.equal(saved.length, 1); assert.equal(saved[0].name, 'דנה כהן'); assert.equal(saved[0].stage, 'viewing');

  aiReply = [{ type: 'tool_use', id: 'y', name: 'propose_lead', input: { docType: 'customer_payment', summary: 'קבלה', matchId: saved[0].id, price: 11800, vatIncl: true, stage: 'closing' } }];
  tgCalls = [];
  await send({ message: { chat: { id: 5, type: 'private' }, caption: 'שילמה', photo: [{ file_id: 'a', file_size: 100 }, { file_id: 'b', file_size: 200 }] } });
  assert.ok(tgCalls.some((c) => c.method === 'getFile' && c.body.file_id === 'b'));                                   // the largest size
  assert.match(JSON.stringify(aiCalls[aiCalls.length - 1].body.messages), /"type":"image"/);
  const prop2 = tgCalls.filter((c) => c.method === 'sendMessage').pop().body;
  assert.match(prop2.text, /עדכון לליד: דנה כהן/);
  await cb(prop2.reply_markup.inline_keyboard[0][0].callback_data);
  const upd = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads;
  assert.equal(upd.length, 1); assert.equal(upd[0].price, 11800); assert.equal(upd[0].stage, 'closing'); assert.equal(upd[0].name, 'דנה כהן');

  tgCalls = [];
  await send({ message: { chat: { id: 5, type: 'private' }, text: '/summary' } });
  assert.match(tgCalls.pop().body.text, /לידים פתוחים: 1/);
  assert.equal((await call('DELETE', '/api/alt/telegram', { cookie: alt })).status, 200);
  assert.equal((await send({ message: { chat: { id: 5, type: 'private' }, text: 'x' } })).status, 401);
  assert.ok(tgCalls.some((c) => c.method === 'deleteWebhook'));
});

test('alternative: when Claude refuses the request the reason is shown (bad key / model), and an answer without a proposal is an error', async () => {
  const alt = await altCookieFor();
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]).toString('base64');
  aiStatus = 404;
  const r = await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } });
  assert.equal(r.status, 502); assert.match(r.data.error, /קוד 404/);
  aiStatus = 200; aiReply = [{ type: 'text', text: 'hi' }];
  assert.equal((await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } })).status, 502);
});

test('alternative: a commission receipt is priced from the catalog, supplier gets the configured share of the pre-VAT price', async () => {
  const alt = await altCookieFor();
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]).toString('base64');
  aiReply = [{ type: 'tool_use', id: 'x', name: 'propose_lead', input: { docType: 'commission_receipt', model: 'לוטוס 5M', summary: 'קבלת עמלה', name: 'דנה', receiptAmount: 1800, receiptNo: 'A-4411', price: 123, cost: 99, supplier: 5 } }];
  let r = await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.fields.price, 7500); assert.equal(r.data.fields.vatIncl, true);
  assert.equal(r.data.fields.supplier, 4449);                      // 7500 / 1.18 * 70%
  assert.equal(r.data.fields.cost, undefined); assert.equal(r.data.fields.product, 'לוטוס 5M');
  assert.match(r.data.summary, /לפי הקטלוג/);
  assert.equal(r.data.fields.receiptNo, 'A-4411');
  assert.equal(r.data.fields.commission, 1800);                    // our profit is exactly the commission written on the receipt, never recomputed
  assert.equal(r.data.fields.notes, undefined);
  assert.equal((await call('PUT', '/api/alt/config', { cookie: alt, body: { vat: 18, supplierPct: 60 } })).data.cfg.supplierPct, 60);
  aiReply = [{ type: 'tool_use', id: 'q', name: 'propose_lead', input: { docType: 'customer_payment', model: 'לוטוס 5M', quantity: 3, summary: 's', name: 'x' } }];
  const q = (await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } })).data.fields;
  assert.equal(q.qty, 3); assert.equal(q.price, 7500); assert.equal(q.supplier, Math.round(7500 / 1.18 * 3 * 0.6));   // price per tent, supplier share for all
  aiReply = [{ type: 'tool_use', id: 'x', name: 'propose_lead', input: { docType: 'commission_receipt', model: 'לוטוס 5M', summary: 'קבלת עמלה', name: 'דנה', receiptAmount: 1800, receiptNo: 'A-4411', price: 123, cost: 99, supplier: 5 } }];
  r = await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } });
  assert.equal(r.data.fields.supplier, Math.round(7500 / 1.18 * 0.6));
  assert.equal((await call('PUT', '/api/alt/config', { cookie: alt, body: { vat: 18, supplierPct: 150 } })).status, 400);
  aiReply = [{ type: 'tool_use', id: 'y', name: 'propose_lead', input: { docType: 'commission_receipt', model: 'אוהל לא ידוע', summary: 's', name: 'x' } }];
  r = await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } });
  assert.equal(r.data.fields.price, undefined);                    // unknown model: nothing invented
  aiReply = [{ type: 'tool_use', id: 'z', name: 'propose_lead', input: { docType: 'customer_payment', model: 'פעמון 4', summary: 's', price: 4100 } }];
  const d = (await call('POST', '/api/alt/extract', { cookie: alt, body: { images: [JPG] } })).data;
  assert.equal(d.fields.price, 4000);                              // the receipt shows a bit less (discount): the sale is still recorded at the full catalog price
  assert.equal(d.fields.supplier, Math.round(4000 / 1.18 * 0.6));  // (supplier share is 60% here, set above)
  assert.match(d.fields.notes, /בקבלה: ₪4,100/);
  assert.equal(d.fields.commission, undefined);                    // a customer's receipt is not the commission: the profit stays computed
});

test('alternative: leads saved by the first version (crm:*) are carried over, nothing is lost or overwritten, old Telegram webhook address still works', async () => {
  const lead = { name: 'דנה ישנה', phone: '0501111111', stage: 'hot', price: 7500, log: [] };
  await env.CMS.put('crm:l:old000000001', JSON.stringify(lead));
  await env.CMS.put('crm:l:old000000002', JSON.stringify({ ...lead, name: 'ישן שתיים' }));
  await env.CMS.put('crm:cfg', JSON.stringify({ vat: 17, supplierInCost: false }));
  await env.CMS.put('alt:l:old000000002', JSON.stringify({ ...lead, name: 'חדש יותר' }));                    // already present: must not be overwritten
  const alt = await altCookieFor();
  const r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.deepEqual(r.leads.map((l) => l.name).sort(), ['דנה ישנה', 'חדש יותר'].sort());
  assert.equal(r.cfg.vat, 17);
  assert.ok(await env.CMS.get('crm:l:old000000001'));                                                          // the old copy stays
  env.TELEGRAM_API = 'https://tg.test';
  await env.CMS.put('crm:tg', JSON.stringify({ token: '1:x', secret: 'sec-legacy-0123456789', username: 'b', chats: [5], codes: [] }));
  await env.CMS.delete('alt:migrated');
  const hook = await worker.fetch(new Request('https://cms.test/api/telegram', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'sec-legacy-0123456789' }, body: JSON.stringify({ message: { chat: { id: 5, type: 'private' }, text: '/help' } }) }), env);
  assert.equal(hook.status, 200);
});

test('alternative: bulk import returns many proposals (catalog, quantity, extras, same-phone match) and saves nothing', async () => {
  const alt = await altCookieFor();
  await call('PUT', '/api/alt/leads/lead0001abcd', { cookie: alt, body: { name: 'דנה כהן', phone: '050-123-4567', stage: 'hot' } });
  assert.equal((await call('POST', '/api/alt/import', { body: { text: 'x' } })).status, 401);
  assert.equal((await call('POST', '/api/alt/import', { cookie: alt, body: {} })).status, 400);
  aiReply = [{ type: 'tool_use', id: 'm', name: 'propose_leads', input: { leads: [
    { docType: 'commission_receipt', model: 'לוטוס 5M', quantity: 2, commission: 3400, receiptNo: '77', closedDate: '2026-07-12', stage: 'done', name: 'שם אחר', phone: '0501234567', summary: 'דנה' },
    { docType: 'customer_payment', model: 'פעמון 4M', closedDate: '12/07/2026', stage: 'done', name: 'יוסי', phone: '0529999999', extras: [{ label: 'תוספת בידוד', amount: 1180, cost: 700 }, { label: 'מעקה', amount: 300 }], summary: 'יוסי' },
    { docType: 'other', summary: 'שורה ריקה' },
  ] } }];
  const r = await call('POST', '/api/alt/import', { cookie: alt, body: { text: 'שם,טלפון\nדנה,0501234567' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items.length, 2);                                               // the empty row is dropped
  const [a, b] = r.data.items;
  assert.equal(a.matchId, 'lead0001abcd');                                            // same phone (formatting ignored) = same person
  assert.equal(a.fields.price, 7500); assert.equal(a.fields.qty, 2); assert.equal(a.fields.commission, 3400); assert.equal(a.fields.closedDate, '2026-07-12');
  assert.equal(a.fields.supplier, Math.round(7500 / 1.18 * 2 * 0.7));
  aiReply = [{ type: 'tool_use', id: 'n', name: 'propose_leads', input: { leads: [{ docType: 'other', name: ' דנה  כהן ', stage: 'hot', summary: 'בלי טלפון' }, { docType: 'other', name: 'מישהי אחרת', phone: '0539999999', summary: 'x' }] } }];
  const byName = (await call('POST', '/api/alt/import', { cookie: alt, body: { text: 'x' } })).data.items;
  assert.equal(byName[0].matchId, 'lead0001abcd');                                    // no phone: the same name is the same lead
  assert.equal(byName[1].matchId, '');
  assert.equal(b.matchId, ''); assert.equal(b.fields.price, 4000); assert.equal(b.fields.closedDate, undefined);   // a non-ISO date is dropped, never guessed
  assert.deepEqual(b.fields.extras.map((x) => x.k), ['insulation', 'other']);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 1);   // nothing saved
  // the proposal can be saved as is: extras with cost get their profit, the closing date becomes the deal date
  const sv = await call('PUT', '/api/alt/leads/lead0002abcd', { cookie: alt, body: { ...b.fields, stage: 'done' } });
  assert.equal(sv.status, 200, JSON.stringify(sv.data));
  assert.equal(sv.data.lead.extras[0].profit, 300);
});

test('alternative import of the owner sheet: the sheet numbers win, the catalog only fills what is missing', async () => {
  const alt = await altCookieFor();
  aiReply = [{ type: 'tool_use', id: 'm', name: 'propose_leads', input: { leads: [
    { docType: 'other', model: 'לוטוס 8M', quantity: 4, price: 11740, supplier: 23480, commission: 11500, stage: 'done', name: 'חוה רון', summary: 'חוה', extras: [{ label: 'הקמה', amount: 8000, cost: 4500 }, { label: 'מוצרים נלווים', amount: 15000, cost: 5000 }] },
    { docType: 'other', model: 'לוטוס 6M', stage: 'done', name: 'תמי לי', summary: 'תמי' },
  ] } }];
  const r = await call('POST', '/api/alt/import', { cookie: alt, body: { text: 'x' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [a, b] = r.data.items;
  assert.equal(a.fields.price, 11740); assert.equal(a.fields.supplier, 23480); assert.equal(a.fields.commission, 11500); assert.equal(a.fields.qty, 4);   // not replaced by the catalog
  assert.deepEqual(a.fields.extras.map((x) => [x.k, x.amount, x.cost]), [['setup', 8000, 4500], ['other', 15000, 5000]]);
  assert.equal(b.fields.price, 9100); assert.equal(b.fields.supplier, Math.round(9100 / 1.18 * 0.7));                                                   // missing: filled from the catalog
});

test('alternative: marketing expenses are stored per month, validated, moved when the date changes, deleted, and listed with the leads', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('PUT', '/api/alt/expenses/exp000000001', { body: { date: '2026-07-03', amount: 500 } })).status, 401);
  assert.equal((await call('PUT', '/api/alt/expenses/exp000000001', { cookie: alt, body: { date: '3/7', amount: 500 } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/expenses/exp000000001', { cookie: alt, body: { date: '2026-07-03', amount: 'abc' } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/expenses/exp000000001', { cookie: alt, body: { date: '2026-07-03', amount: '' } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/expenses/exp000000001', { cookie: alt, body: { date: '2026-07-03', amount: '₪1,250.50', label: ' פייסבוק ' } })).data.expense.amount, 1250.5);
  await call('PUT', '/api/alt/expenses/exp000000002', { cookie: alt, body: { date: '2026-08-15', amount: 300, label: 'גוגל' } });
  let r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.deepEqual(r.expenses.map((x) => [x.date, x.amount, x.label]).sort(), [['2026-07-03', 1250.5, 'פייסבוק'], ['2026-08-15', 300, 'גוגל']]);
  await call('PUT', '/api/alt/expenses/exp000000001', { cookie: alt, body: { date: '2026-08-01', amount: 1000, label: 'פייסבוק' } });   // moved to August: not duplicated in July
  r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.equal(r.expenses.length, 2); assert.ok(r.expenses.every((x) => x.date.startsWith('2026-08')));
  assert.equal(await env.CMS.get('alt:x:2026-07'), null);                                      // the emptied month is removed
  assert.equal((await call('DELETE', '/api/alt/expenses/exp000000002', { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.expenses.length, 1);
  // the Telegram summary mentions the month's marketing
  env.TELEGRAM_API = 'https://tg.test';
  const m = new Date().toISOString().slice(0, 7);
  await call('PUT', '/api/alt/expenses/exp000000003', { cookie: alt, body: { date: m + '-01', amount: 400, label: 'x' } });
  await env.CMS.put('alt:tg', JSON.stringify({ token: '1:x', secret: 'sec-expense-0123456789', username: 'b', chats: [5], codes: [] }));
  await env.CMS.put('alt:migrated', '1'); tgCalls = [];
  await worker.fetch(new Request('https://cms.test/api/alt/tg-hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'sec-expense-0123456789' }, body: JSON.stringify({ message: { chat: { id: 5, type: 'private' }, text: '/summary' } }) }), env);
  assert.match(tgCalls.pop().body.text, /שיווק ₪400/);
});

test('alternative: shipments on the way are saved, validated, marked arrived, deleted and listed with the leads', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('PUT', '/api/alt/shipments/ship00000001', { body: { title: 'x' } })).status, 401);
  assert.equal((await call('PUT', '/api/alt/shipments/ship00000001', { cookie: alt, body: { notes: 'x' } })).status, 400);        // who or from whom is required
  assert.equal((await call('PUT', '/api/alt/shipments/ship00000001', { cookie: alt, body: { title: 'x', eta: '5/12' } })).status, 400);
  const a = await call('PUT', '/api/alt/shipments/ship00000001', { cookie: alt, body: { title: ' ספה לדנה ', supplier: 'ספק א', shipped: '2026-10-01', eta: '2026-12-01', notes: 'מעקב 123' } });
  assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.shipment.title, 'ספה לדנה');
  await call('PUT', '/api/alt/shipments/ship00000002', { cookie: alt, body: { supplier: 'ספק ב', eta: '2026-11-15' } });
  let r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.equal(r.shipments.length, 2);
  await call('PUT', '/api/alt/shipments/ship00000001', { cookie: alt, body: { ...a.data.shipment, arrived: '2026-11-20' } });          // marked arrived, not duplicated
  r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.equal(r.shipments.length, 2); assert.equal(r.shipments.find((x) => x.id === 'ship00000001').arrived, '2026-11-20');
  assert.equal((await call('DELETE', '/api/alt/shipments/ship00000002', { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.shipments.length, 1);
});

test('alternative: project costing is stored with its items, validated, updated, deleted', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('GET', '/api/alt/projects')).status, 401);
  assert.equal((await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { price: 1000 } })).status, 400);                 // a name is required
  assert.equal((await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { name: 'x', contingencyPct: 500 } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { name: 'x', items: [{ cat: 'fuel', label: 'דלק', qty: 'abc', unit: 100 }] } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { name: 'x', items: [{ cat: 'fuel', label: 'דלק', qty: 2, unit: -5 }] } })).status, 400);
  const r = await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { name: ' בית עץ ', customer: 'דנה', price: '₪100,000', vatIncl: true, contingencyPct: '', status: 'doing', items: [
    { cat: 'material', label: 'עץ', qty: 10, unit: 1000, actual: '11,500' }, { cat: 'labor', label: 'עובד', qty: '5', unit: 800 }, { cat: 'bogus', label: 'שונות', unit: 50 }, { cat: 'fuel', label: '', unit: '' } ] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = r.data.project;
  assert.equal(p.name, 'בית עץ'); assert.equal(p.price, 100000); assert.equal(p.contingencyPct, 10);          // default budget for overruns
  assert.deepEqual(p.items.map((x) => [x.cat, x.label, x.qty, x.unit, x.actual]), [['material', 'עץ', 10, 1000, 11500], ['labor', 'עובד', 5, 800, ''], ['other', 'שונות', 1, 50, '']]);   // the empty row is dropped
  const vm = await call('PUT', '/api/alt/projects/proj00000009', { cookie: alt, body: { name: 'פטור', vatMode: 'exempt', price: 1000, items: [{ cat: 'material', label: 'א', unit: 100, vatType: 'lic' }, { cat: 'material', label: 'ב', unit: 100 }] } });
  assert.equal(vm.data.project.vatMode, 'exempt'); assert.deepEqual(vm.data.project.items.map((x) => x.vatType), ['lic', 'exempt']);   // a missing supplier type = exempt (as entered)
  assert.equal((await call('PUT', '/api/alt/projects/proj00000009', { cookie: alt, body: { name: 'x', vatMode: 'weird' } })).data.project.vatMode, 'lic');
  await call('DELETE', '/api/alt/projects/proj00000009', { cookie: alt });
  await call('PUT', '/api/alt/leads/lead0009abcd', { cookie: alt, body: { name: 'מאיה', phone: '0501112222' } });
  assert.equal((await call('PUT', '/api/alt/projects/proj00000003', { cookie: alt, body: { name: 'x', leadId: 'nonexist0001' } })).status, 400);        // the customer must be a real lead
  assert.equal((await call('PUT', '/api/alt/projects/proj00000003', { cookie: alt, body: { name: 'x', leadId: 'BAD!' } })).status, 400);
  const linked = await call('PUT', '/api/alt/projects/proj00000003', { cookie: alt, body: { name: 'גג לבית', leadId: 'lead0009abcd', location: ' קיבוץ x ', payStatus: 'deposit', paidAmount: '₪20,000', contactName: 'יוסי', contactPhone: '050-1', team: 'דני, אבי', price: 80000 } });
  assert.equal(linked.status, 200, JSON.stringify(linked.data));
  assert.deepEqual([linked.data.project.leadId, linked.data.project.location, linked.data.project.payStatus, linked.data.project.paidAmount, linked.data.project.contactName, linked.data.project.team], ['lead0009abcd', 'קיבוץ x', 'deposit', 20000, 'יוסי', 'דני, אבי']);
  assert.equal((await call('PUT', '/api/alt/projects/proj00000003', { cookie: alt, body: { name: 'גג לבית', payStatus: 'bogus' } })).data.project.payStatus, 'none');
  assert.ok((await call('GET', '/api/alt/leads', { cookie: alt })).data.projects.some((x) => x.id === 'proj00000003'));      // projects come with the leads so each lead card can show its project
  await call('DELETE', '/api/alt/projects/proj00000003', { cookie: alt });
  await call('PUT', '/api/alt/projects/proj00000002', { cookie: alt, body: { name: 'שני' } });
  await call('PUT', '/api/alt/projects/proj00000001', { cookie: alt, body: { ...p, status: 'done' } });
  const all = (await call('GET', '/api/alt/projects', { cookie: alt })).data.projects;
  assert.equal(all.length, 2); assert.equal(all.find((x) => x.id === 'proj00000001').status, 'done');
  assert.equal((await call('DELETE', '/api/alt/projects/proj00000002', { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/projects', { cookie: alt })).data.projects.length, 1);
});

test('alternative: a proposal moves a lead forward but never pushes a closed deal to next season / not relevant', async () => {
  const { applyProposal } = await import('../worker/src/crm.js');
  const at = (stage, v) => applyProposal({ name: 'x', stage }, { stage: v }).lead.stage;
  assert.equal(at('talked', 'hot'), 'hot');
  assert.equal(at('hot', 'talked'), 'hot');                  // never backwards
  assert.equal(at('info', 'visit'), 'visit');
  assert.equal(at('hot', 'season'), 'season');
  assert.equal(at('season', 'hot'), 'hot');                  // a postponed lead that wakes up moves forward again
  assert.equal(at('done', 'season'), 'done'); assert.equal(at('done', 'lost'), 'done');
  assert.equal(at('lost', 'hot'), 'lost');
});

test('alternative: the removed stage "קיבל סחורה" (delivered) counts as closed: old leads and old requests', async () => {
  const alt = await altCookieFor();
  await env.CMS.put('alt:l:old0delivered1', JSON.stringify({ name: 'ישנה', stage: 'delivered', price: 5000, dealAt: '2026-07-10T12:00:00.000Z', log: [{ s: 'delivered', t: '2026-07-10T12:00:00.000Z' }] }));
  let r = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.find((l) => l.id === 'old0delivered1');
  assert.equal(r.stage, 'done');
  const w = (await call('PUT', '/api/alt/leads/old0delivered1', { cookie: alt, body: { name: 'ישנה', stage: 'delivered', price: 5000 } })).data.lead;
  assert.equal(w.stage, 'done'); assert.equal(w.dealAt, '2026-07-10T12:00:00.000Z');          // closing date kept, and no phantom stage change in the log
  assert.equal(w.log.length, 1);
});

test('alternative: who made first contact and who followed up (and when) are saved and kept on later saves; project date and realized profit', async () => {
  const alt = await altCookieFor();
  const id = 'fu000000001';
  const a = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'רונית', phone: '0501112222', firstBy: 'תמר', followups: [{ by: 'אוריאל', date: '2026-10-05', note: 'ביקשה הצעה' }, { by: '', date: '', note: '' }] } });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.lead.firstBy, 'תמר'); assert.equal(a.data.lead.followups.length, 1); assert.equal(a.data.lead.followups[0].by, 'אוריאל');
  const b = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'רונית', phone: '0501112222', notes: 'x' } });        // a save without the fields keeps them
  assert.equal(b.data.lead.firstBy, 'תמר'); assert.equal(b.data.lead.followups.length, 1);
  assert.equal((await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'רונית', followups: [{ by: 'אורין', date: '5/10' }] } })).status, 400);
  const p = await call('PUT', '/api/alt/projects/proj00000009', { cookie: alt, body: { name: 'חופה', price: 11800, status: 'done', date: '2026-10-10', items: [{ cat: 'materials', label: 'עץ', qty: 1, unit: 2000 }] } });
  assert.equal(p.status, 200, JSON.stringify(p.data)); assert.equal(p.data.project.date, '2026-10-10');
});

test('alternative: the removed stage "קיבל קטלוג" (catalog) counts as "קיבל מידע": old leads and old requests', async () => {
  const alt = await altCookieFor();
  await env.CMS.put('alt:l:old0catalog001', JSON.stringify({ name: 'ישנה', stage: 'catalog' }));
  const r = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.find((l) => l.id === 'old0catalog001');
  assert.equal(r.stage, 'info');
  const w = (await call('PUT', '/api/alt/leads/old0catalog001', { cookie: alt, body: { name: 'ישנה', stage: 'catalog' } })).data.lead;
  assert.equal(w.stage, 'info');
});

test('alternative: payments on the way are saved, validated, marked received, deleted and listed with the leads', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('PUT', '/api/alt/incoming/inc000000001', { body: { from: 'x', amount: 5 } })).status, 401);
  assert.equal((await call('PUT', '/api/alt/incoming/inc000000001', { cookie: alt, body: { amount: 500 } })).status, 400);              // from whom
  assert.equal((await call('PUT', '/api/alt/incoming/inc000000001', { cookie: alt, body: { from: 'x', amount: 0 } })).status, 400);     // an amount above zero
  assert.equal((await call('PUT', '/api/alt/incoming/inc000000001', { cookie: alt, body: { from: 'x', amount: 5, eta: '5/12' } })).status, 400);
  const a = await call('PUT', '/api/alt/incoming/inc000000001', { cookie: alt, body: { from: ' דנה ', kind: 'cust', amount: '2,500', eta: '2026-12-01' } });
  assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.payment.from, 'דנה'); assert.equal(a.data.payment.amount, 2500); assert.equal(a.data.payment.kind, 'cust');
  await call('PUT', '/api/alt/incoming/inc000000002', { cookie: alt, body: { from: 'ספק א', kind: 'supp', amount: 4000 } });
  let r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.equal(r.incoming.length, 2); assert.equal(r.incoming.find((x) => x.id === 'inc000000002').kind, 'supp');
  await call('PUT', '/api/alt/incoming/inc000000001', { cookie: alt, body: { ...a.data.payment, received: '2026-12-02' } });
  r = (await call('GET', '/api/alt/leads', { cookie: alt })).data;
  assert.equal(r.incoming.find((x) => x.id === 'inc000000001').received, '2026-12-02');
  assert.equal((await call('DELETE', '/api/alt/incoming/inc000000002', { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.incoming.length, 1);
});

test('alternative: a purchased tent row with our profit costs the price minus that profit', async () => {
  const { projectTotals } = await import('../worker/src/crm.js');
  const base = { price: 20000, vatIncl: false, vatMode: 'exempt', contingencyPct: 0 };
  const t = (items) => projectTotals({ ...base, items }, { vat: 18 });
  assert.equal(t([{ cat: 'tent', qty: 1, unit: 9100, actual: '', profit: 2240, vatType: 'exempt' }]).actual, 6860);
  assert.equal(t([{ cat: 'tent', qty: 1, unit: 9100, actual: '', profit: 2240, vatType: 'exempt' }]).profitActual, 20000 - 6860);
  assert.equal(t([{ cat: 'tent', qty: 2, unit: 9100, actual: '', profit: '', vatType: 'exempt' }]).actual, 18200);        // no profit written: the full amount as before
  assert.equal(t([{ cat: 'material', qty: 1, unit: 1000, actual: 800, profit: 500, vatType: 'exempt' }]).actual, 800);     // profit only counts on tent rows
  const alt = await altCookieFor();
  const r = await call('PUT', '/api/alt/projects/proj00000008', { cookie: alt, body: { name: 'עם אוהל', price: 20000, items: [{ cat: 'tent', label: 'לוטוס', qty: 1, unit: 9100, profit: '2,240' }, { cat: 'labor', label: 'עובד', qty: 1, unit: 100, profit: 50 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.project.items[0].profit, 2240); assert.equal(r.data.project.items[1].profit, '');
});

test('customer approval form: public write-only intake becomes a lead, signature is readable only after login, abuse is capped', async () => {
  const ORIGIN = 'https://femmeacademy1-code.github.io';
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  const good = { name: 'דנה כהן', phone: '050-123-4567', address: 'כפר סבא 1', tent: 'לוטוס 5 מטר', email: 'd@x.co', confirmed: ['c1', 'c2', 'c3', 'c4', 'c5'], signature: png };
  const post = (b, origin = ORIGIN, ip = '1.1.1.1') => call('POST', '/api/public/alt/intake', { body: b, headers: { origin, 'cf-connecting-ip': ip, 'x-requested-with': '' } });

  const pre = await call('OPTIONS', '/api/public/alt/intake', { headers: { origin: ORIGIN } });
  assert.equal(pre.status, 204);
  assert.equal((await call('OPTIONS', '/api/public/alt/intake', { headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await post(good, 'https://evil.test')).status, 403);
  assert.equal((await post(good, '')).status, 403);

  for (const bad of [{ ...good, name: '' }, { ...good, phone: '12' }, { ...good, address: '' }, { ...good, email: 'nope' }, { ...good, confirmed: ['c1', 'c2'] }, { ...good, signature: '' }, { ...good, signature: 'data:image/svg+xml;base64,AAAA' }, { ...good, signature: 'data:image/png;base64,' + 'A'.repeat(260_000) }]) {
    assert.equal((await post(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  }
  const alt = await altCookieFor();
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 0);

  assert.equal((await post({ ...good, website: 'http://spam' })).status, 200);                 // honeypot: pretends success, stores nothing
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, 0);

  const r = await post(good);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const lead = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads[0];
  assert.equal(lead.name, 'דנה כהן'); assert.equal(lead.source, 'טופס אישור לקוח'); assert.equal(lead.product, 'לוטוס 5 מטר'); assert.equal(lead.stage, 'closing');
  assert.match(lead.notes, /כפר סבא 1/);
  assert.match(lead.notes, new RegExp('/api/alt/signature/' + lead.id));

  assert.equal((await call('GET', '/api/alt/signature/' + lead.id)).status, 401);              // the public cannot read it back
  const sig = await worker.fetch(new Request('https://cms.test/api/alt/signature/' + lead.id, { headers: { cookie: alt } }), env);
  assert.equal(sig.status, 200); assert.equal(sig.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await sig.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  assert.equal((await call('DELETE', '/api/alt/leads/' + lead.id, { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/signature/' + lead.id, { cookie: alt })).status, 404);   // deleted with the lead

  for (let i = 0; i < 3; i++) assert.equal((await post(good, ORIGIN, '2.2.2.2')).status, 200);
  assert.equal((await post(good, ORIGIN, '2.2.2.2')).status, 200);
  assert.equal((await post(good, ORIGIN, '2.2.2.2')).status, 200);
  assert.equal((await post(good, ORIGIN, '2.2.2.2')).status, 429);                              // 5 per IP per hour
});

test('alternative telegram bot: a shared contact is saved at once with what is written on it, the same phone is never added twice', async () => {
  const alt = await altCookieFor();
  env.TELEGRAM_API = 'https://tg.test'; tgCalls = [];
  const con = await call('POST', '/api/alt/telegram', { cookie: alt, body: { token: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
  const code = con.data.link.split('start=')[1];
  const hook = tgCalls.find((c) => c.method === 'setWebhook').body;
  const send = (update) => worker.fetch(new Request('https://cms.test/api/alt/tg-hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret_token }, body: JSON.stringify(update) }), env);
  await send({ message: { chat: { id: 31, type: 'private' }, text: '/start ' + code } });
  const before = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length;
  const vcard = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:רחל לוי\r\nORG:מלון הגליל;\r\nTITLE:מנהלת\r\nNOTE:מתעניינת ביורט 6\r\nEMAIL:rachel@example.com\r\nTEL;TYPE=CELL:+972 52-707-9159\r\nTEL;TYPE=HOME:03-5551234\r\nEND:VCARD';
  tgCalls = [];
  await send({ message: { chat: { id: 31, type: 'private' }, contact: { phone_number: '+972527079159', first_name: 'רחל', last_name: 'לוי', vcard } } });
  assert.match(tgCalls.pop().body.text, /נוסף ✅ רחל לוי/);
  const leads = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads;
  assert.equal(leads.length, before + 1);
  const l = leads.find((x) => x.phone === '0527079159');
  assert.ok(l); assert.equal(l.name, 'רחל לוי'); assert.equal(l.stage, 'noanswer');
  assert.match(l.notes, /מלון הגליל/); assert.match(l.notes, /מתעניינת ביורט 6/); assert.match(l.notes, /rachel@example.com/); assert.match(l.notes, /035551234/);
  await send({ message: { chat: { id: 31, type: 'private' }, contact: { phone_number: '052-707-9159', first_name: 'רחל' } } });   // same number written differently
  assert.match(tgCalls.pop().body.text, /כבר קיים/);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, before + 1);
  await send({ message: { chat: { id: 31, type: 'private' }, contact: { phone_number: '0541112233', first_name: 'דנה' } } });      // a bare contact, no vCard
  assert.match(tgCalls.pop().body.text, /נוסף ✅ דנה/);
  await send({ message: { chat: { id: 99, type: 'private' }, contact: { phone_number: '0541119999', first_name: 'זר' } } });      // an unpaired chat adds nothing
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, before + 2);
});

test('alternative: a .vcf file of contacts is added at once (telegram document and the page upload), no duplicates, details kept', async () => {
  const alt = await altCookieFor();
  const card = (fn, tel, extra = '') => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${fn}\r\n${extra}TEL;TYPE=CELL:${tel}\r\nEND:VCARD\r\n`;
  const vcf = card('אבי כהן', '+972 54-111-2222', 'ORG:קמפינג הגליל\r\nNOTE:רוצה כיפה\r\n') + card('מירב לוי', '054-333-4444') + card('אבי כהן שוב', '0541112222') + 'BEGIN:VCARD\r\nVERSION:3.0\r\nEND:VCARD\r\n';
  assert.equal((await call('POST', '/api/alt/vcf', { body: { text: vcf } })).status, 401);
  const before = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length;
  const a = await call('POST', '/api/alt/vcf', { cookie: alt, body: { text: vcf } });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.deepEqual([a.data.cards, a.data.added, a.data.dups, a.data.skipped], [4, 2, 1, 1]);
  const leads = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads;
  assert.equal(leads.length, before + 2);
  const l = leads.find((x) => x.phone === '0541112222'); assert.equal(l.name, 'אבי כהן'); assert.match(l.notes, /קמפינג הגליל/); assert.match(l.notes, /רוצה כיפה/);
  const b = await call('POST', '/api/alt/vcf', { cookie: alt, body: { text: vcf } });                                   // again: nothing new
  assert.deepEqual([b.data.added, b.data.dups], [0, 3]);
  assert.equal((await call('POST', '/api/alt/vcf', { cookie: alt, body: { text: 'hello' } })).data.cards, 0);
});

test('alternative telegram bot: a .vcf document sent to the bot adds all its contacts and says how many', async () => {
  const alt = await altCookieFor();
  env.TELEGRAM_API = 'https://tg.test'; tgCalls = [];
  const con = await call('POST', '/api/alt/telegram', { cookie: alt, body: { token: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
  const code = con.data.link.split('start=')[1];
  const hook = tgCalls.find((c) => c.method === 'setWebhook').body;
  const send = (update) => worker.fetch(new Request('https://cms.test/api/alt/tg-hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret_token }, body: JSON.stringify(update) }), env);
  await send({ message: { chat: { id: 41, type: 'private' }, text: '/start ' + code } });
  const before = (await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length;
  tgFileBody = 'BEGIN:VCARD\nVERSION:3.0\nFN:נועה בר\nTEL:+972501230001\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nFN:גיל בר\nTEL:0501230002\nEND:VCARD\n';
  tgCalls = [];
  try {
    await send({ message: { chat: { id: 41, type: 'private' }, document: { file_id: 'f1', file_name: 'Contacts.vcf', mime_type: 'text/vcard', file_size: 200 } } });
    assert.match(tgCalls.pop().body.text, /נוספו 2/);
    await send({ message: { chat: { id: 41, type: 'private' }, document: { file_id: 'f1', file_name: 'Contacts.vcf', mime_type: 'text/vcard', file_size: 200 } } });
    assert.match(tgCalls.pop().body.text, /כבר קיימים 2/);
  } finally { tgFileBody = null; }
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.leads.length, before + 2);
});

test('alternative: every new lead starts with a star, an update keeps it, and she can clear it', async () => {
  const alt = await altCookieFor();
  const id = 'star0000001';
  const a = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'חדשה', phone: '0501119999' } });
  assert.equal(a.data.lead.star, true);
  const b = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'חדשה', phone: '0501119999', notes: 'x' } });
  assert.equal(b.data.lead.star, true);                                                                              // an update that says nothing keeps it
  const c = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'חדשה', phone: '0501119999', star: false } });
  assert.equal(c.data.lead.star, false);
  const d = await call('PUT', `/api/alt/leads/${id}`, { cookie: alt, body: { name: 'חדשה', phone: '0501119999', notes: 'y' } });
  assert.equal(d.data.lead.star, false);                                                                             // and a cleared star stays cleared
});

test('alternative: stock starts with the supplier sheet (Lotus 19 tents / 11 insulation, Bell 32 / 19), edits persist the whole list, validated', async () => {
  const alt = await altCookieFor();
  assert.equal((await call('PUT', '/api/alt/inventory/seedlotus5', { body: { name: 'x', qty: 1 } })).status, 401);
  let inv = (await call('GET', '/api/alt/leads', { cookie: alt })).data.inventory;
  const tot = (fam, kind) => inv.filter((x) => x.family === fam && x.kind === kind).reduce((s, x) => s + x.qty, 0);
  assert.deepEqual([tot('לוטוס', 'tent'), tot('לוטוס', 'insulation'), tot('פעמון', 'tent'), tot('פעמון', 'insulation')], [19, 11, 32, 19]);
  assert.equal((await call('PUT', '/api/alt/inventory/seedlotus5', { cookie: alt, body: { family: 'לוטוס', kind: 'tent', name: '', qty: 3 } })).status, 400);
  assert.equal((await call('PUT', '/api/alt/inventory/seedlotus5', { cookie: alt, body: { family: 'לוטוס', kind: 'tent', name: 'אוהל לוטוס 5', qty: -1 } })).status, 400);
  const a = await call('PUT', '/api/alt/inventory/seedlotus5', { cookie: alt, body: { family: 'לוטוס', kind: 'tent', name: 'אוהל לוטוס 5', qty: 10 } });
  assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.item.qty, 10);
  inv = (await call('GET', '/api/alt/leads', { cookie: alt })).data.inventory;
  assert.equal(inv.length, 16);                                                                                         // the rest of the starting list is kept
  assert.equal(tot('לוטוס', 'tent'), 18);
  await call('PUT', '/api/alt/inventory/newitem0001', { cookie: alt, body: { family: 'כיפה', kind: 'tent', name: 'כיפה גאודזית 6', qty: 2 } });
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.inventory.length, 17);
  assert.equal((await call('DELETE', '/api/alt/inventory/newitem0001', { cookie: alt })).status, 200);
  assert.equal((await call('GET', '/api/alt/leads', { cookie: alt })).data.inventory.length, 16);
});

/* ---------- agency leads (landing-page questionnaire → back office) ---------- */
test('agency leads: public form stores a lead, owner lists/updates/exports it, visitors cannot read', async () => {
  const lead = { name: 'דנה לוי', phone: '050-1234567', email: 'Dana@Example.com', biz: 'דולה', stage: 'רק מתחילה', need: 'אתר', goal: 'סדנאות', budget: '2,500–3,500 ₪', ready: 'החודש', time: 'א-ג', consent: true };
  const bad = await call('POST', '/api/public/lead', { body: { ...lead, consent: false } });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/api/public/lead', { body: { ...lead, email: 'x' } })).status, 400);
  assert.equal((await call('POST', '/api/public/lead', { body: { ...lead, website: 'http://spam' } })).status, 200);   // honeypot: silently dropped
  const ok = await call('POST', '/api/public/lead', { body: lead });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/admin/leads')).status, 401);
  const owner = await ownerCookie();
  const list = (await call('GET', '/api/admin/leads', { cookie: owner })).data;
  assert.equal(list.leads.length, 1);
  assert.equal(list.leads[0].email, 'dana@example.com');
  assert.equal(list.leads[0].status, 'new');
  assert.equal(list.brevo, false);
  const id = list.leads[0].id;
  const up = await call('PUT', '/api/admin/leads/' + id, { cookie: owner, body: { status: 'scheduled', notes: 'נקבע ליום שלישי' } });
  assert.equal(up.data.lead.status, 'scheduled');
  assert.equal((await call('PUT', '/api/admin/leads/' + id, { cookie: owner, body: { status: 'hack' } })).status, 400);
  const csv = (await call('GET', '/api/admin/leads.csv', { cookie: owner })).data;
  assert.match(csv, /EMAIL/); assert.match(csv, /dana@example\.com/); assert.match(csv, /\+972501234567/);
  assert.equal((await call('DELETE', '/api/admin/leads/' + id, { cookie: owner })).status, 200);
  assert.equal(((await call('GET', '/api/admin/leads', { cookie: owner })).data).leads.length, 0);
});

test('agency leads: new lead sends a notification mail through Brevo when configured', async () => {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://brevo.test')) { calls.push({ url: String(url), body: JSON.parse(init.body), key: init.headers['api-key'] }); return new Response('{}', { status: 201 }); }
    return prev(url, init);
  };
  env.BREVO_API = 'https://brevo.test'; env.BREVO_API_KEY = 'bk'; env.BREVO_SENDER_EMAIL = 'hello@femme.test'; env.LEAD_NOTIFY_EMAIL = 'me@femme.test'; env.BREVO_LIST_ID = '7';
  try {
    const r = await call('POST', '/api/public/lead', { body: { name: 'דנה <b>לוי', phone: '0501234567', email: 'd@x.co', consent: true, marketing: true, biz: 'דולה' } });
    assert.equal(r.status, 200);
    const mail = calls.find((c) => c.url.endsWith('/smtp/email'));
    assert.ok(mail); assert.equal(mail.body.to[0].email, 'me@femme.test'); assert.equal(mail.key, 'bk');
    assert.ok(!mail.body.htmlContent.includes('<b>לוי'));          // escaped
    const contact = calls.find((c) => c.url.endsWith('/contacts'));
    assert.deepEqual(contact.body.listIds, [7]);
    calls.length = 0;
    await call('POST', '/api/public/lead', { body: { name: 'רונית', phone: '0501234568', email: 'r@x.co', consent: true } });
    assert.equal(calls.find((c) => c.url.endsWith('/contacts')).body.listIds, undefined);   // no mailing consent, not on the list
  } finally { globalThis.fetch = prev; }
});

test('booking: free slots come from Google Calendar, a booking creates an event and marks the lead scheduled', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
  env.GOOGLE_SERVICE_ACCOUNT = JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\n' + der + '\n-----END PRIVATE KEY-----\n' });
  env.GOOGLE_CALENDAR_ID = 'cal@x.test'; env.GOOGLE_API = 'https://gcal.test'; delete env.BREVO_API_KEY;
  const prev = globalThis.fetch; const events = []; let busy = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
    if (u === 'https://gcal.test/freeBusy') return new Response(JSON.stringify({ calendars: { 'cal@x.test': { busy } } }));
    if (u.startsWith('https://gcal.test/calendars/')) { events.push(JSON.parse(init.body)); return new Response('{}'); }
    return prev(url, init);
  };
  try {
    const s1 = await call('GET', '/api/public/slots'); assert.equal(s1.status, 200);
    assert.equal(s1.data.configured, true); assert.ok(s1.data.days.length > 0);
    const first = s1.data.days[0].slots[0];
    busy = [{ start: new Date(first.t).toISOString(), end: new Date(first.t + 1800000).toISOString() }];
    const s2 = await call('GET', '/api/public/slots');
    assert.ok(!s2.data.days.flatMap((d) => d.slots).some((x) => x.t === first.t));          // busy time is hidden
    const bad = await call('POST', '/api/public/book', { body: { t: first.t, name: 'דנה', phone: '0501234567', email: 'd@x.co' } });
    assert.equal(bad.status, 409);                                                           // taken
    const ok = s2.data.days[0].slots.find((x) => x.t !== first.t) || s2.data.days[1].slots[0];
    await call('POST', '/api/public/lead', { body: { name: 'דנה לוי', phone: '0501234567', email: 'd@x.co', consent: true } });
    const r = await call('POST', '/api/public/book', { body: { t: ok.t, name: 'דנה לוי', phone: '0501234567', email: 'd@x.co' } });
    assert.equal(r.status, 200); assert.equal(events.length, 1); assert.ok(events[0].summary.includes('דנה'));
    const off = await call('POST', '/api/public/book', { body: { t: Date.now() + 3600000, name: 'דנה', phone: '0501234567', email: 'd@x.co' } });
    assert.equal(off.status, 400);                                                           // outside the rules
  } finally { globalThis.fetch = prev; delete env.GOOGLE_SERVICE_ACCOUNT; delete env.GOOGLE_CALENDAR_ID; delete env.GOOGLE_API; }
  const s3 = await call('GET', '/api/public/slots'); assert.equal(s3.data.configured, false);
});
