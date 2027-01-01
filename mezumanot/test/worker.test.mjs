import { Office } from '../src/office.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

export class KV {
  m = new Map();
  async get(k, type) { const v = this.m.get(k) ?? null; return type === 'arrayBuffer' || typeof v !== 'object' ? v : v; }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
}
const officeNs = () => {
  const m = new Map();
  const obj = new Office({ storage: { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)), delete: async (k) => m.delete(k),
    list: async ({ limit, startAfter }) => new Map([...m].sort().filter(([k]) => !startAfter || k > startAfter).slice(0, limit)) } });
  return { idFromName: () => 1, get: () => ({ fetch: (url, init) => obj.fetch(new Request(url, init)) }) };
};
const env = () => ({ OFFICE: officeNs(), MZ: new KV(), ADMIN_PASSWORD: 'agency-password', SESSION_SECRET: 'x'.repeat(40), DATA_KEY: 'd'.repeat(64) });
const call = (e, method, path, { body, cookie, type } = {}) => worker.fetch(new Request('https://t.test' + path, {
  method, headers: { ...(body !== undefined ? { 'content-type': type || 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
  body: body === undefined ? undefined : type ? body : JSON.stringify(body),
}), e);
const jar = (r) => r.headers.get('set-cookie').split(';')[0];
const course = { modules: [{ m: '1', title: 'מודול 1', intro: '', lessons: [{ id: '1.1', name: 'א', body: 'טקסט', slides: 1 }, { id: '1.2', name: 'טיוטה', body: 'x', draft: true }] }] };

async function world() {
  const e = env();
  const admin = jar(await call(e, 'POST', '/api/setup', { body: { username: 'roni', agencyPassword: 'agency-password', password: 'roni-password' } }));
  await call(e, 'PUT', '/api/admin/course', { cookie: admin, body: { course, guides: { 1: 'מדריך' } } });
  for (const u of ['noa', 'maya']) await call(e, 'POST', '/api/admin/students', { cookie: admin, body: { username: u, name: u, password: 'student-pass' } });
  const noa = jar(await call(e, 'POST', '/api/login', { body: { username: 'noa', password: 'student-pass' } }));
  return { e, admin, noa };
}

test('setup needs the agency password and an admin name', async () => {
  const e = env();
  for (const body of [{ username: 'roni', agencyPassword: 'wrong', password: 'long-enough' }, { username: 'noa', agencyPassword: 'agency-password', password: 'long-enough' }])
    assert.equal((await call(e, 'POST', '/api/setup', { body })).status, 401);
});
test('nothing is readable without signing in', async () => {
  const { e } = await world();
  assert.equal((await (await call(e, 'GET', '/api/me')).json()).user, null);
  for (const p of ['/api/deck/1.1', '/api/admin/students', '/api/admin/guide/1']) assert.equal((await call(e, 'GET', p)).status, 401, p);
});
test('a student gets no admin routes, guides or drafts', async () => {
  const { e, noa } = await world();
  for (const [m, p] of [['GET', '/api/admin/students'], ['GET', '/api/admin/guide/1'], ['DELETE', '/api/admin/students/maya'], ['PUT', '/api/admin/course']])
    assert.equal((await call(e, m, p, { cookie: noa, body: m === 'PUT' ? {} : undefined })).status, 403, p);
  const me = await (await call(e, 'GET', '/api/me', { cookie: noa })).json();
  assert.deepEqual(me.course.modules[0].lessons.map((l) => l.id), ['1.1']);
});
test('decks need a session and hide drafts', async () => {
  const { e, admin, noa } = await world();
  for (const id of ['1.1', '1.2']) assert.equal((await call(e, 'PUT', '/api/admin/deck/' + id, { cookie: admin, body: new Uint8Array([1, 2]), type: 'image/webp' })).status, 200);
  assert.equal((await call(e, 'GET', '/api/deck/1.1', { cookie: noa })).status, 200);
  assert.equal((await call(e, 'GET', '/api/deck/1.2', { cookie: noa })).status, 404);
});
test('progress belongs to the signed-in student only', async () => {
  const { e, admin, noa } = await world();
  await call(e, 'PUT', '/api/done', { cookie: noa, body: { lesson: '1.1', done: true, username: 'maya' } });
  const { students } = await (await call(e, 'GET', '/api/admin/students', { cookie: admin })).json();
  assert.deepEqual(Object.fromEntries(students.map((s) => [s.username, s.done])), { noa: 1, maya: 0 });
});
test('a student account cannot replace an admin, and removal ends the session', async () => {
  const { e, admin, noa } = await world();
  assert.equal((await call(e, 'POST', '/api/admin/students', { cookie: admin, body: { username: 'roni', name: 'x', password: 'long-enough', reset: true } })).status, 409);
  await call(e, 'DELETE', '/api/admin/students/noa', { cookie: admin });
  assert.equal((await (await call(e, 'GET', '/api/me', { cookie: noa })).json()).user, null);
});
test('ten wrong passwords lock the address', async () => {
  const { e } = await world();
  for (let i = 0; i < 10; i++) await call(e, 'POST', '/api/login', { body: { username: 'noa', password: 'nope' } });
  assert.equal((await call(e, 'POST', '/api/login', { body: { username: 'noa', password: 'student-pass' } })).status, 429);
});

import { totals, empty } from '../public/calc.js';
/* a student who has chosen her own password and agreed to the terms */
async function ready() {
  const w = await world();
  w.noa = jar(await call(w.e, 'PUT', '/api/password', { cookie: w.noa, body: { current: 'student-pass', password: 'only-noa-knows' } }));
  await call(w.e, 'PUT', '/api/consent', { cookie: w.noa, body: {} });
  return w;
}
const record = { money: { incomes: [{ name: 'SECRET-SALARY', amount: 9800 }], extra: 'x' } };

test('money is closed until she sets her own password and agrees', async () => {
  const { e, noa } = await world();
  assert.equal((await call(e, 'GET', '/api/money', { cookie: noa })).status, 403);
  const own = jar(await call(e, 'PUT', '/api/password', { cookie: noa, body: { current: 'student-pass', password: 'only-noa-knows' } }));
  assert.equal((await call(e, 'PUT', '/api/money', { cookie: own, body: record })).status, 403);
  assert.equal((await call(e, 'GET', '/api/me', { cookie: noa })).status, 200);
  assert.equal((await (await call(e, 'GET', '/api/me', { cookie: noa })).json()).user, null, 'the old session is over');
});
test('money is stored encrypted, cleaned, and returned only to its owner', async () => {
  const { e, admin, noa } = await ready();
  assert.equal((await call(e, 'PUT', '/api/money', { cookie: noa, body: record })).status, 200);
  const raw = e.MZ.m.get('money:noa');
  assert.ok(!raw.includes('SECRET') && !raw.includes('9800'));
  const { money } = await (await call(e, 'GET', '/api/money', { cookie: noa })).json();
  assert.equal(money.incomes[0].name, 'SECRET-SALARY');
  assert.ok(!('extra' in money));
  assert.equal((await call(e, 'GET', '/api/money', { cookie: admin })).status, 403);
  assert.equal((await call(e, 'GET', '/api/money')).status, 401);
  e.MZ.m.set('money:maya', raw);          // moved under another name: cannot be opened
  let maya = jar(await call(e, 'POST', '/api/login', { body: { username: 'maya', password: 'student-pass' } }));
  maya = jar(await call(e, 'PUT', '/api/password', { cookie: maya, body: { current: 'student-pass', password: 'only-maya-knows' } }));
  assert.equal((await call(e, 'GET', '/api/money', { cookie: maya })).status, 500);
});
test('a reset by an admin is shown to her; removal deletes her money', async () => {
  const { e, admin, noa } = await ready();
  await call(e, 'PUT', '/api/money', { cookie: noa, body: record });
  await call(e, 'POST', '/api/admin/students', { cookie: admin, body: { username: 'noa', name: 'noa', password: 'temporary-1', reset: true } });
  const again = jar(await call(e, 'POST', '/api/login', { body: { username: 'noa', password: 'temporary-1' } }));
  const { user } = await (await call(e, 'GET', '/api/me', { cookie: again })).json();
  assert.ok(user.resetAt && !user.own);
  assert.equal((await call(e, 'GET', '/api/money', { cookie: again })).status, 403);
  await call(e, 'DELETE', '/api/admin/students/noa', { cookie: admin });
  assert.equal(e.MZ.m.has('money:noa'), false);
});
test('the calculations', () => {
  const d = { ...empty(), kind: 'self', tax: 2800, months: 6, incomes: [{ amount: 12000 }],
    expenses: [{ amount: 5000, type: 'fixed', essential: true }, { amount: 2000, type: 'variable' }, { amount: 2400, type: 'annual', essential: true }],
    debts: [{ balance: 3000, monthly: 300 }], goals: [{ saved: 1000, monthly: 500 }], assets: { cash: 6000, emergency: 9000, invest: 0, study: 0, pension: 21000 } };
  const t = totals(d);
  assert.equal(t.free, 12000 - 7200 - 300 - 500 - 2800);
  assert.equal(t.emergencyGoal, (5200 + 300) * 6);
  assert.equal(t.net, 6000 + 9000 + 1000 - 3000);
  assert.equal(t.netPension, t.net + 21000);
});
import { salariedDeposit, selfDeposit, pensionValue, studyDeduction, RATES } from '../public/calc.js';
test('the pension tools give the same numbers as the lessons', () => {
  assert.equal(salariedDeposit(12000, RATES).total, 2220);
  assert.equal(Math.round(selfDeposit(144000, RATES)), 11380);
  assert.deepEqual([[0, 0], [1, 0.22], [6, 0.5]].map(([a, b]) => Math.round(pensionValue(2000, 30, 4, a, b) / 1000)), [1371, 1305, 1179]);
  assert.equal(studyDeduction(144000, RATES), 6480);
});
test('the new fields survive saving, and only an admin changes the yearly figures', async () => {
  const { e, admin, noa } = await ready();
  const money = { pensions: [{ kind: 'gemel', name: 'x', balance: 8000, active: 'no' }], holdings: [{ kind: 'stocks', region: 'us', currency: 'usd', amount: 5 }], risk: ['1', '2', '3', '9'], check: { double: true, evil: true }, study: { since: '2024-01-15' }, planStart: 'bad' };
  const saved = (await (await call(e, 'PUT', '/api/money', { cookie: noa, body: { money } })).json()).money;
  assert.equal(saved.pensions[0].balance, 8000);
  assert.equal(saved.holdings[0].currency, 'usd');
  assert.deepEqual(saved.risk, ['1', '2', '3', '']);
  assert.ok(saved.check.double && !('evil' in saved.check));
  assert.equal(saved.study.since, '2024-01-15');
  assert.equal(saved.planStart, '');
  assert.equal((await call(e, 'PUT', '/api/admin/rates', { cookie: noa, body: { rates: {} } })).status, 403);
  await call(e, 'PUT', '/api/admin/rates', { cookie: admin, body: { rates: { gemelCap: 90000, year: 2027 } } });
  const { rates } = await (await call(e, 'GET', '/api/me', { cookie: noa })).json();
  assert.equal(rates.gemelCap, 90000);
  assert.equal(rates.selfLow, 4.45);
});
test('clients and offsets are for the admins only', async () => {
  const { e, admin, noa } = await ready();
  const post = (cookie, body) => call(e, 'POST', '/api/admin/office', { cookie, body });
  assert.equal((await call(e, 'GET', '/api/admin/office', {})).status, 401);
  assert.equal((await call(e, 'GET', '/api/admin/office', { cookie: noa })).status, 403);
  assert.equal((await post(noa, { op: 'set', path: 'clients/a', data: {} })).status, 403);
  await post(admin, { op: 'set', path: 'entries/e1', data: { month: '2027-01', amount: 5, paid: false } });
  await post(admin, { op: 'update', path: 'entries/e1', data: { paid: true } });
  assert.deepEqual((await (await call(e, 'GET', '/api/admin/office', { cookie: admin })).json()).entries.e1, { month: '2027-01', amount: 5, paid: true });
  await post(admin, { op: 'delete', path: 'entries/e1' });
  assert.deepEqual((await (await call(e, 'GET', '/api/admin/office', { cookie: admin })).json()).entries, {});
  assert.equal((await post(admin, { op: 'set', path: 'users/x', data: {} })).status, 400);
  assert.equal((await post(admin, { op: 'set', path: 'clients/a', data: 'text' })).status, 400);
});
