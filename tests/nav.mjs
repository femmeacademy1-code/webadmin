/* Site menu in the kit (edits.global.nav): hide pages from the menu, add pages to it, nothing else touched.
 *
 *   NODE_PATH=$(npm root -g) node tests/nav.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const S = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-'));
fs.mkdirSync(S + '/site/cms', { recursive: true });
fs.copyFileSync(new URL('../app/kit/cms-kit.js', import.meta.url).pathname, S + '/site/cms/cms-kit.js');
const page = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><script src="cms/cms-kit.js"></script></head><body><header><nav><ul><li><a href="index.html" class="active" aria-current="page">בית</a></li><li><a href="about.html">אודות</a></li><li><a href="contact.html">צור קשר</a></li></ul></nav></header><main><h1>${t}</h1><a href="#x">עוגן</a></main><footer><nav><a href="terms.html">תקנון</a><a href="about.html">אודות</a></nav></footer></body></html>`;
for (const n of ['index', 'about', 'contact', 'terms', 'extra']) fs.writeFileSync(`${S}/site/${n}.html`, page(n));
const setEdits = (nav) => fs.writeFileSync(S + '/site/cms/edits.json', JSON.stringify({ v: 1, global: nav ? { nav } : {}, pages: {} }));
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0], f = S + '/site' + (u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'text/html', 'cache-control': 'no-store' }); r.end(d); });
}).listen(9011);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const read = (p) => p.evaluate(() => ({
  head: [...document.querySelectorAll('header nav a')].map((a) => [a.textContent, a.getAttribute('href'), a.offsetParent !== null, a.className, a.getAttribute('aria-current')]),
  foot: [...document.querySelectorAll('footer nav a')].map((a) => [a.textContent, a.offsetParent !== null]),
  added: document.querySelectorAll('[data-cms-nav=added]').length,
}));
const errs = [];
async function open(nav) {
  setEdits(nav);
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:9011/index.html'); await p.waitForTimeout(600);
  return p;
}

let p = await open(null); let r = await read(p);
ok(r.head.length === 3 && r.head.every((x) => x[2]) && r.added === 0, 'no menu settings: the menu is untouched');
await p.close();

p = await open({ hide: ['contact.html'], add: [{ page: 'extra.html', label: 'עמוד חדש' }] }); r = await read(p);
ok(r.head.find((x) => x[1] === 'contact.html')[2] === false, 'hide: the page link is gone from the menu (its list item too)');
ok(r.head.find((x) => x[1] === 'about.html')[2] === true, 'hide: other links stay');
const add = r.head.find((x) => x[0] === 'עמוד חדש');
ok(add && add[2] && add[1].endsWith('/extra.html') && !/active/.test(add[3]) && add[4] == null, 'add: new link with the label, the right address, and without the "current page" marks');
ok(r.added === 1 && r.head[r.head.length - 1][0] === 'עמוד חדש', 'add: appended after the last menu item, once');
ok(r.foot.every((x) => x[1]), 'the footer menu is not changed');
await p.close();

p = await open({ hide: ['about.html'] }); r = await read(p);
ok(r.head.find((x) => x[1] === 'about.html')[2] === false && r.foot.find((x) => x[0] === 'אודות')[1] === false, 'hide: applies to every menu of the site, the footer one too');
await p.close();

p = await open({ add: [{ page: 'about.html', label: 'כפילות' }] }); r = await read(p);
ok(r.added === 0, 'add: a page that is already in the menu is not added twice');
await p.close();

p = await open({ rename: { 'about.html': 'עלינו' } }); r = await read(p);
ok(r.head.find((x) => x[1] === 'about.html')[0] === 'עלינו' && r.foot.find((x) => x[1] === undefined) === undefined, 'rename: the menu link shows the new name');
ok(r.head.find((x) => x[1] === 'contact.html')[0] === 'צור קשר', 'rename: other links keep their names');
await p.evaluate(() => { window.__t = [...document.querySelectorAll('a[href="about.html"]')].map((a) => a.textContent); });
ok((await p.evaluate(() => window.__t)).every((t) => t === 'עלינו'), 'rename: applies to every menu of the site');
await p.close();

p = await open({ add: [{ page: 'javascript:alert(1)', label: 'x' }] }); r = await read(p);
ok(r.added === 0 && !errs.length, 'add: an unsafe address is ignored');
ok(!errs.length, 'no JS errors: ' + errs.join(' | '));
await b.close(); srv.close();
console.log(fails ? 'RESULT: FAILED' : 'RESULT: ALL PASSED');
