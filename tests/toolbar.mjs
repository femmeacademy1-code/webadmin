/* Kit: the floating toolbar on the selected element, dragging an element to another place ("place" op, one after another), and undoing it.
 *
 *   NODE_PATH=$(npm root -g) node tests/toolbar.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const S = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-'));
fs.mkdirSync(S + '/site/cms', { recursive: true }); fs.mkdirSync(S + '/admin', { recursive: true });
fs.copyFileSync(new URL('../app/kit/cms-kit.js', import.meta.url).pathname, S + '/site/cms/cms-kit.js');
fs.writeFileSync(S + '/site/cms/edits.json', '{"v":1,"global":{},"pages":{}}');
fs.writeFileSync(S + '/site/index.html', `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>t</title><script src="cms/cms-kit.js" data-admin-origin="http://localhost:9002"></script>
<style>body{margin:0;font:18px Arial}section{padding:24px;margin:20px;border:1px solid #ccc}</style></head>
<body><main><section id="a"><h2>כותרת א</h2><p id="pa">פסקה א עם טקסט</p></section><section id="b"><h2>כותרת ב</h2><p id="pb">פסקה ב עם טקסט</p></section><section id="c"><h2>כותרת ג</h2><p id="pc">פסקה ג עם טקסט</p></section><section id="row" data-x="1"><div id="c1"><p>עמודה ראשונה</p></div><div id="c2"><p>עמודה שנייה</p></div></section></main></body></html>`);
fs.writeFileSync(S + '/admin/index.html', `<!DOCTYPE html><html><body style="margin:0"><iframe id="f" style="width:900px;height:700px;border:0" src="http://localhost:9001/index.html?cms-edit=1"></iframe>
<script>window.__msgs=[];addEventListener('message',e=>{if(e.origin==='http://localhost:9001')window.__msgs.push(e.data)});
window.post=(m)=>document.getElementById('f').contentWindow.postMessage(m,'http://localhost:9001');</script></body></html>`);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json' };
const serve = (dir, port) => new Promise((r) => {
  const s = http.createServer((q, res) => {
    let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(dir, p);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'x', 'cache-control': 'no-store' }); res.end(fs.readFileSync(f));
  });
  s.listen(port, () => r(s));
});
const servers = await Promise.all([serve(S + '/site', 9001), serve(S + '/admin', 9002)]);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const pg = await b.newPage({ viewport: { width: 960, height: 760 } });
const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto('http://localhost:9002/');
const fr = pg.frameLocator('#f');
await fr.locator('#pa').waitFor();
await pg.waitForFunction(() => window.__msgs.some((m) => m.type === 'cms-ready'));
const order = () => fr.locator('main').evaluate((m) => [...m.querySelectorAll('section')].map((s) => s.id).filter((i) => 'abc'.includes(i)).join(''));
const post = (m) => pg.evaluate((x) => window.post(x), m);
const msgs = (t) => pg.evaluate((t2) => window.__msgs.filter((m) => m.type === t2), t);

await post({ type: 'cms-select-key', key: '#b' });
await fr.locator('[data-act="dup"]').waitFor({ timeout: 4000 });
ok(await fr.locator('[data-act="dup"]').isVisible() && await fr.locator('[data-act="up"]').isVisible() && await fr.locator('[data-act="del"]').isVisible() && await fr.locator('[data-cms-drag]').isVisible(), 'toolbar: shows drag, duplicate, up, down and delete on the selected element');
const tbBox = await fr.locator('[data-act="dup"]').boundingBox(), secBox = await fr.locator('#b').boundingBox();
ok(tbBox.y < secBox.y + secBox.height && tbBox.x >= 0, 'toolbar: sits next to the selected element');
await fr.locator('[data-act="dup"]').click();
await pg.waitForTimeout(200);
ok((await msgs('cms-action')).some((m) => m.action === 'dup'), 'toolbar: duplicate sends the action to the editor');
await post({ type: 'cms-deselect' });
await pg.waitForTimeout(50);
ok(await fr.locator('[data-act="dup"]').isHidden(), 'toolbar: gone as soon as nothing is selected');

// drag the selected block (b) to below c with the handle
await post({ type: 'cms-select-key', key: '#b' });
await fr.locator('[data-cms-drag]').waitFor({ timeout: 4000 });
const hb = await fr.locator('[data-cms-drag]').boundingBox(), cb = await fr.locator('#c').boundingBox();
await pg.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await pg.mouse.down();
await pg.mouse.move(cb.x + cb.width / 2, cb.y + cb.height - 6, { steps: 8 });
ok(await fr.locator('body').evaluate(() => [...document.documentElement.children].some((e) => e.hasAttribute('data-cms-ui') && e.style.height === '4px' && e.style.display === 'block')), 'drag: an insertion line shows where it will land');
await pg.mouse.up();
await pg.waitForTimeout(200);
const mv = (await msgs('cms-move-el')).pop();
ok(mv && mv.key === '#b' && mv.ref === '#c' && mv.before === false, 'drag: the editor is told "put #b after #c": ' + JSON.stringify(mv));

// the editor stores a place op; the kit applies it, and removing it restores the page
const edits = (layout) => ({ v: 1, global: {}, pages: { 'index.html': { els: {}, layout } } });
await post({ type: 'cms-edits', edits: edits([{ op: 'place', key: '#b', ref: '#c' }]), assets: {} });
await pg.waitForTimeout(200);
ok(await order() === 'acb', 'place: the block lands after the other block: ' + await order());
await post({ type: 'cms-edits', edits: edits([{ op: 'place', key: '#c', ref: '#a', before: true }]), assets: {} });
await pg.waitForTimeout(200);
ok(await order() === 'cab', 'place: "before" puts it ahead, and the earlier move is undone: ' + await order());
await post({ type: 'cms-edits', edits: edits([{ op: 'place', key: '#pa', ref: '#pc' }]), assets: {} });
await pg.waitForTimeout(200);
ok(await fr.locator('#c').evaluate((s) => s.lastElementChild.id) === 'pa' && await fr.locator('#a').evaluate((s) => s.children.length) === 1 && await order() === 'abc', 'place: an element can move into another block (one after another) and the old order returns for the rest');
await post({ type: 'cms-edits', edits: edits([]), assets: {} });
await pg.waitForTimeout(200);
ok(await order() === 'abc' && await fr.locator('#a').evaluate((s) => s.lastElementChild.id) === 'pa', 'place: removing the operation puts everything back where it was');
await post({ type: 'cms-edits', edits: edits([{ op: 'place', key: '#a', ref: '#a>p' }]), assets: {} });
await pg.waitForTimeout(200);
ok(await order() === 'abc', 'place: an element is never placed inside itself');

// free move: the ✣ handle shifts the element anywhere; the value is stored for a 1200px screen and the kit applies it
await post({ type: 'cms-select-key', key: '#pb' });
await fr.locator('[data-cms-free]').waitFor({ timeout: 4000 });
const base = await fr.locator('#pb').boundingBox();
const fb = await fr.locator('[data-cms-free]').boundingBox();
await pg.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2); await pg.mouse.down();
await pg.mouse.move(fb.x + fb.width / 2 + 60, fb.y + fb.height / 2 + 30, { steps: 6 }); await pg.mouse.up();
await pg.waitForTimeout(200);
const fmv = (await msgs('cms-free-move')).pop();
ok(fmv && fmv.key === '#pb' && Math.abs(fmv.dx - Math.round(60 * 1200 / 900)) <= 2 && Math.abs(fmv.dy - Math.round(30 * 1200 / 900)) <= 2, 'free move: dragging the handle reports the shift in 1200px units: ' + JSON.stringify(fmv));
const shifted = await fr.locator('#pb').boundingBox();
ok(Math.abs(shifted.x - base.x - 60) <= 2 && Math.abs(shifted.y - base.y - 30) <= 2, 'free move: the element follows the pointer while dragging');
await post({ type: 'cms-edits', edits: { v: 1, global: {}, pages: { 'index.html': { els: { '#pb': { dx: 120, dy: -60, z: 5 } } } } }, assets: {} });
await pg.waitForTimeout(200);
const mvd = await fr.locator('#pb').evaluate((e) => { const c = getComputedStyle(e); return [c.translate, c.zIndex, c.position]; });
ok(/90px/.test(mvd[0]) && /-45px/.test(mvd[0]) && mvd[1] === '5' && mvd[2] === 'relative', 'free move: the saved shift scales with the screen width (900px wide: 120 -> 90px) and the layer is set: ' + mvd.join(' | '));
const flow = await fr.locator('#pc').boundingBox();
await post({ type: 'cms-edits', edits: { v: 1, global: {}, pages: { 'index.html': { els: {} } } }, assets: {} });
await pg.waitForTimeout(200);
const flow2 = await fr.locator('#pc').boundingBox();
ok(Math.abs(flow.y - flow2.y) <= 1, 'free move: the rest of the page does not move (the element keeps its place in the flow)');
ok(await fr.locator('#pb').evaluate((e) => getComputedStyle(e).translate === 'none'), 'free move: removing the setting puts it back');

// columns: a row with 2 columns gets draggable dividers
const rowEdits = (els) => ({ v: 1, global: {}, pages: { 'index.html': { els: { '#row': { cols: 2, ...els } } } } });
await post({ type: 'cms-edits', edits: rowEdits({}), assets: {} });
await pg.waitForTimeout(200);
await post({ type: 'cms-select-key', key: '#row' });
await fr.locator('[data-cms-colbar="0"]').waitFor({ state: 'visible', timeout: 4000 });
if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
const bb = await fr.locator('[data-cms-colbar="0"]').boundingBox();
const w1 = (await fr.locator('#c1').boundingBox()).width, w2 = (await fr.locator('#c2').boundingBox()).width;
ok(Math.abs(w1 - w2) < 3, 'columns: two equal columns to start with');
await pg.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await pg.mouse.down();
await pg.mouse.move(bb.x + bb.width / 2 - 120, bb.y + bb.height / 2, { steps: 6 }); await pg.mouse.up();
await pg.waitForTimeout(200);
const cw = (await msgs('cms-col-widths')).pop();
ok(cw && cw.key === '#row' && /^\d\d:\d\d$/.test(cw.colw) && cw.colw !== '50:50', 'columns: dragging a divider reports the new widths: ' + JSON.stringify(cw));
await post({ type: 'cms-edits', edits: rowEdits({ colw: '25:75' }), assets: {} });
await pg.waitForTimeout(250);
const a1 = (await fr.locator('#c1').boundingBox()).width, a2 = (await fr.locator('#c2').boundingBox()).width;
ok(Math.abs(a1 / (a1 + a2) - 0.25) < 0.04 || Math.abs(a2 / (a1 + a2) - 0.25) < 0.04, 'columns: the saved widths are applied (25 / 75): ' + Math.round(a1) + ' / ' + Math.round(a2));
await post({ type: 'cms-edits', edits: rowEdits({ colw: '25:75:10' }), assets: {} });
await pg.waitForTimeout(250);
const b1 = (await fr.locator('#c1').boundingBox()).width, b2 = (await fr.locator('#c2').boundingBox()).width;
ok(Math.abs(b1 - b2) < 3, 'columns: widths that do not match the number of columns are ignored');
ok(!errs.length, 'no JS errors: ' + errs.join(' | '));
await b.close(); servers.forEach((s) => s.close());
console.log(fails ? 'RESULT: FAILED' : 'RESULT: ALL PASSED');
