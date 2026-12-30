/* Site menu in the kit (edits.global.nav): hide / rename / reorder any menu item (pages, anchors, external links), add pages, never touch footers.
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
const page = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><meta name="description" content="תיאור מקורי"><script src="cms/cms-kit.js"></script></head><body>
<header><nav class="site-nav"><a class="logo" href="#top"><img alt="" src="x.png"></a><div class="links"><a href="#method" id="m">השיטה</a><a href="#team"><span class="ico">★</span> <span class="t">הצוות</span></a><a href="about.html">אודות</a><a href="contact.html">צור קשר</a></div><a class="btn" href="https://wa.me/972500000000">שיחה בוואטסאפ</a></nav>
<ul id="mobile"><li><a href="#method">השיטה</a></li><li><a href="#team">הצוות</a></li></ul></header>
<main id="top"><h1>${t}</h1><a href="#x">עוגן</a></main>
<footer><nav class="legal"><a href="terms.html">תקנון</a><a href="privacy.html">פרטיות</a></nav></footer></body></html>`;
for (const n of ['index', 'about', 'contact', 'terms', 'extra']) fs.writeFileSync(`${S}/site/${n}.html`, page(n));
const setEdits = (nav, seo) => fs.writeFileSync(S + '/site/cms/edits.json', JSON.stringify({ v: 1, global: nav ? { nav } : {}, pages: seo ? { 'index.html': { els: {}, seo } } : {} }));
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0], f = S + '/site' + (u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'text/html', 'cache-control': 'no-store' }); r.end(d); });
}).listen(9011);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const read = (p) => p.evaluate(() => ({
  main: [...document.querySelectorAll('.site-nav a')].filter((a) => a.textContent.trim()).map((a) => [a.textContent.replace(/\s+/g, ' ').trim(), a.getAttribute('href'), a.offsetParent !== null, a.className]),
  mobile: [...document.querySelectorAll('#mobile a')].map((a) => [a.textContent.trim(), a.offsetParent !== null]),
  foot: [...document.querySelectorAll('footer a')].map((a) => [a.textContent, a.offsetParent !== null]),
  added: document.querySelectorAll('[data-cms-nav=added]').length,
  title: document.title, desc: document.querySelector('meta[name=description]')?.content, og: document.querySelector('meta[property="og:image"]')?.content, robots: document.querySelector('meta[name=robots]')?.content,
}));
const errs = [];
async function open(nav, seo) {
  setEdits(nav, seo);
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:9011/index.html'); await p.waitForTimeout(600);
  return p;
}
const texts = (r) => r.main.map((x) => x[0]);

let p = await open(null); let r = await read(p);
ok(r.main.length === 5 && r.main.every((x) => x[2]) && r.added === 0, 'no menu settings: the menu is untouched');
await p.close();

p = await open({ hide: ['contact.html', '#method'], add: [{ page: 'extra.html', label: 'עמוד חדש' }] }); r = await read(p);
ok(r.main.find((x) => x[1] === 'contact.html')[2] === false, 'hide: a page link is gone from the menu');
ok(r.main.find((x) => x[1] === '#method')[2] === false && r.mobile.find((x) => x[0] === 'השיטה')[1] === false, 'hide: an in-page link ("#method") is hidden too, in every menu of the site');
ok(r.main.find((x) => x[1] === 'about.html')[2] === true, 'hide: other links stay');
const add = r.main.find((x) => x[0] === 'עמוד חדש');
ok(add && add[2] && add[1].endsWith('/extra.html') && r.added === 1, 'add: the page is appended to the menu, with its label and address');
ok(r.foot.every((x) => x[1]), 'the footer menu is never changed');
await p.close();

p = await open({ rename: { '#team': 'הצוות שלנו', 'about.html': 'עלינו', 'https://wa.me/972500000000': 'דברו איתנו' } }); r = await read(p);
ok(texts(r).includes('★ הצוות שלנו'.replace('★ ', '★ ')) || texts(r).some((t) => /הצוות שלנו/.test(t) && /★/.test(t)), 'rename: an in-page link keeps its icon and gets the new name');
ok(texts(r).includes('עלינו') && texts(r).includes('דברו איתנו'), 'rename: a page link and an external button are renamed');
ok(r.mobile.some((x) => x[0] === 'הצוות שלנו'), 'rename: the same item is renamed in the other menu too');
ok(texts(r).includes('צור קשר') && texts(r).includes('השיטה'), 'rename: other items keep their names');
await p.close();

p = await open({ order: ['about.html', '#team', '#method', 'contact.html', 'https://wa.me/972500000000'] }); r = await read(p);
ok(r.main.map((x) => x[1]).join(',') === 'about.html,#team,#method,contact.html,https://wa.me/972500000000', 'order: the items follow the saved order: ' + r.main.map((x) => x[1]).join(','));
ok(r.mobile[0][0] === 'הצוות', 'order: every menu is sorted by the same list');
await p.close();
p = await open(null); r = await read(p);
ok(r.main[0][1] === '#method' && r.main[1][1] === '#team', 'order: without the setting the original order stays');
await p.close();

p = await open({ add: [{ page: 'about.html', label: 'כפילות' }] }); r = await read(p);
ok(r.added === 0, 'add: a page that is already in the menu is not added twice');
await p.close();

p = await open(null, { title: 'כותרת לגוגל', desc: 'תיאור חדש לגוגל', image: 'cms/uploads/a.png', noindex: true }); r = await read(p);
ok(r.title === 'כותרת לגוגל' && r.desc === 'תיאור חדש לגוגל' && /\/cms\/uploads\/a\.png$/.test(r.og) && /noindex/.test(r.robots), 'seo: title, description, share image and noindex are applied to the page head');
await p.close();
p = await open(null); r = await read(p);
ok(r.title === 'index' && r.desc === 'תיאור מקורי' && !r.og && !r.robots, 'seo: without settings the page head is as the site wrote it');
await p.close();

p = await open({ add: [{ page: 'javascript:alert(1)', label: 'x' }] }); r = await read(p);
ok(r.added === 0 && !errs.length, 'add: an unsafe address is ignored');
ok(!errs.length, 'no JS errors: ' + errs.join(' | '));
await b.close(); srv.close();
console.log(fails ? 'RESULT: FAILED' : 'RESULT: ALL PASSED');
