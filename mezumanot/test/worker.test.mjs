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
const env = () => ({ MZ: new KV(), ADMIN_PASSWORD: 'agency-password', SESSION_SECRET: 'x'.repeat(40) });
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
