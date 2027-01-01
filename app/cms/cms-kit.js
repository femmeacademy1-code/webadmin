/*! Femme Digital CMS kit
 * One small script that makes any static page editable without touching its code.
 *
 *  - Public mode:  loads /cms/edits.json and applies the saved edits (text, images, links,
 *                  colours, fonts) on top of the original page. The page's HTML is never changed.
 *  - Edit mode:    only inside the admin app's iframe (?cms-edit=1 + data-admin-origin match).
 *                  Lets the editor click any text / image / box and live-preview changes via postMessage.
 *
 * Edits are keyed by a stable DOM path (body>main:nth-of-type(1)>h1:nth-of-type(1)).
 * Every element is stamped with its ORIGINAL path on load, so edits stay attached to the right
 * element even after blocks are moved or duplicated. Structure changes are limited to three safe
 * operations — duplicate, move up/down among siblings, hide — stored as an ordered list.
 */
(function () {
  'use strict';

  var script = document.currentScript;
  if (!script || !script.src) return;

  var CMS_BASE = new URL('./', script.src);
  var SITE_BASE = new URL('../', CMS_BASE);
  var ADMIN = script.getAttribute('data-admin-origin') || '';
  var EDIT = !!ADMIN && window.parent !== window && /[?&]cms-edit=1\b/.test(location.search);

  var pageKey = (function () {
    var rel = location.pathname.indexOf(SITE_BASE.pathname) === 0 ? location.pathname.slice(SITE_BASE.pathname.length) : location.pathname.replace(/^\//, '');
    if (!rel || rel.charAt(rel.length - 1) === '/') rel += 'index.html';
    // Hosts such as Cloudflare redirect /plans.html to /plans: keep the file name the editor stores edits under.
    else if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
    return rel;
  })();

  /* ---------- hide the page until edits are applied (avoids a flash of the original) ---------- */
  var hideStyle = document.createElement('style');
  hideStyle.id = 'cms-hide';
  hideStyle.textContent = 'html{visibility:hidden!important}';
  if (!EDIT) {
    (document.head || document.documentElement).appendChild(hideStyle);
    setTimeout(reveal, 1500);
  }
  function reveal() { if (hideStyle.parentNode) hideStyle.parentNode.removeChild(hideStyle); }

  /* ---------- state ---------- */
  var edits = { v: 1, global: {}, pages: {} };
  var assets = {};            // preview-only: uploaded image path -> data URL
  var touched = new Map();    // element -> snapshot of everything we changed
  var editingEl = null;       // element currently being typed in (never re-applied)
  var applying = false;
  var palette = [];
  var KIT_VERSION = 20;   // 2: formatting + structure edits · 3: copies of scroll-reveal elements stay visible · 4: add elements · 5: boxes, corner radius, borders, shadows, image shapes + crop · 6: columns, gap, padding, size · 7: text spacing (line height, letter spacing, margin above) · 8: exact font sizes (desktop + separate phone size), font weight · 9: html sections (chat), optional sections, outline for the chat  · 10: Enter adds a line break in inline editing · 11: same, from phone keyboards · 12: drag & drop of new elements onto the page · 13: picture slot beside text (avatar) · 14: drag an added element to move it · 15: the page scrolls while dragging near its edge · 16: keyboard shortcuts · 17: delete an element for good, uploaded video files · 18: site menu (hide pages from it, add pages to it) · 19: menu items of any kind (anchors too) renamed / hidden / reordered, drag any element to another place, floating toolbar on the selected element, search & sharing settings per page · 20: free move (shift an element anywhere, scales with the screen, behind / in front), drag the dividers between columns to resize them
  var STAMP = 'data-cms-p', CID = 'data-cms-id';   // original-path stamp / id of a duplicated block
  var stamped = false;
  var layoutDone = {};                              // op index -> applied
  var origOrder = new Map();                        // parent -> original child order (to undo moves)
  var mirrors = [];                                 // observers keeping a copy's classes in sync with its original

  /* ---------- helpers ---------- */
  function safeHref(u) { return /^(https?:\/\/|mailto:|tel:|#|\/|\.\/|\.\.\/|[\w-]+(\/|\.html|$))/i.test(u) && !/^\s*(javascript|data|vbscript):/i.test(u); }
  function resolveSrc(s) {
    if (assets[s]) return assets[s];
    if (/^https?:\/\//i.test(s)) return s;
    if (/^(javascript|data|vbscript):/i.test(s)) return '';
    return new URL(s, SITE_BASE).href;
  }
  var FONT_URL = /^https:\/\/fonts\.googleapis\.com\/css2\?family=[A-Za-z0-9+:;@.,=&%_-]+$/;
  var FAMILY = /^[A-Za-z0-9 ]{1,60}$/;

  function seg(el) {
    var i = 1;
    for (var s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) i++;
    return el.tagName.toLowerCase() + ':nth-of-type(' + i + ')';
  }
  // Path of an element in the page as first loaded (used for stamping).
  function rawPath(el) {
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el === document.body) { parts.unshift('body'); break; }
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1) { parts.unshift('#' + el.id); break; }
      parts.unshift(seg(el));
      el = el.parentElement;
    }
    return parts.join('>');
  }
  // Stable key of an element: its original-path stamp, or @cloneId[>segments] inside a duplicated block.
  function pathOf(el) {
    for (var a = el; a && a.nodeType === 1 && a !== document.documentElement; a = a.parentElement) {
      var base = a.getAttribute(CID) ? '@' + a.getAttribute(CID) : a.getAttribute(STAMP);
      if (base) {
        var segs = [];
        for (var n = el; n !== a; n = n.parentElement) segs.unshift(seg(n));
        return segs.length ? base + '>' + segs.join('>') : base;
      }
    }
    return rawPath(el);
  }
  function stampAll() {
    if (stamped || !document.body) return;
    stamped = true;
    var list = [document.body].concat(Array.prototype.slice.call(document.body.querySelectorAll('*')));
    var paths = list.map(rawPath);          // computed first: stamping never changes the structure
    list.forEach(function (el, i) { if (!el.closest('[data-cms-ui]')) el.setAttribute(STAMP, paths[i]); });
  }
  function q(sel, root) { try { return (root || document).querySelector(sel); } catch (e) { return null; } }
  function resolve(key) {
    if (key.charAt(0) === '@') {
      var parts = key.slice(1).split('>');
      var root = q('[' + CID + '="' + parts[0] + '"]');
      return !root || parts.length === 1 ? root : q(':scope>' + parts.slice(1).join('>'), root);
    }
    var hit = q('[' + STAMP + '="' + key + '"]');
    if (hit) return hit;
    var p = key.split('>');                  // element created later by the page's own JS under a stamped ancestor
    for (var i = p.length - 1; i >= 1; i--) {
      var base = q('[' + STAMP + '="' + p.slice(0, i).join('>') + '"]');
      if (base) return q(':scope>' + p.slice(i).join('>'), base);
    }
    return q(key);
  }

  function isTextOnly(el) {
    var has = false;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (n.nodeValue.trim()) has = true; }
      else if (n.nodeType === 1 && n.tagName === 'BR') continue;
      else if (n.nodeType !== 8) return false;
    }
    return has;
  }
  function getText(el) {
    var out = '';
    for (var n = el.firstChild; n; n = n.nextSibling) out += n.nodeType === 3 ? n.nodeValue : (n.tagName === 'BR' ? '\n' : '');
    return out.replace(/^\s+|\s+$/g, '').replace(/[ \t]*\n[ \t]*/g, '\n');
  }
  function setText(el, val) {
    var kept = Array.prototype.filter.call(el.children, function (c) { return c.hasAttribute(CID); });   // picture slots added beside the text stay
    while (el.firstChild) el.removeChild(el.firstChild);
    kept.forEach(function (c) { el.appendChild(c); });
    String(val).split('\n').forEach(function (line, i) {
      if (i) el.appendChild(document.createElement('br'));
      el.appendChild(document.createTextNode(line));
    });
  }

  /* ---------- colour parsing / replacing ---------- */
  var COLOR_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b|rgba?\(\s*[\d.]+\s*[, ]\s*[\d.]+\s*[, ]\s*[\d.]+(?:\s*[,/]\s*[\d.]+%?)?\s*\)/gi;
  function hex2(n) { return ('0' + Math.max(0, Math.min(255, Math.round(n))).toString(16)).slice(-2); }
  function parseColor(lit) {
    var m;
    if (lit.charAt(0) === '#') {
      var h = lit.slice(1);
      if (h.length === 3) h = h.replace(/./g, '$&$&');
      return { hex: '#' + h.slice(0, 6).toLowerCase(), alpha: h.length === 8 ? h.slice(6).toLowerCase() : null, fmt: 'hex' };
    }
    m = lit.match(/[\d.]+%?/g);
    if (!m || m.length < 3) return null;
    var a = m.length > 3 ? parseFloat(m[3]) / (/%/.test(m[3]) ? 100 : 1) : null;
    return { hex: '#' + hex2(m[0]) + hex2(m[1]) + hex2(m[2]), alpha: a, fmt: 'rgb' };
  }
  function replaceColors(text, map) {
    return text.replace(COLOR_RE, function (lit) {
      var c = parseColor(lit);
      var to = c && map[c.hex];
      if (!to) return lit;
      if (c.fmt === 'hex') return to + (c.alpha || '');
      var n = parseInt(to.slice(1), 16);
      var rgb = (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255);
      return c.alpha == null ? 'rgb(' + rgb + ')' : 'rgba(' + rgb + ', ' + c.alpha + ')';
    });
  }
  function cssColorToHex(v) {
    if (!v || v === 'transparent') return null;
    var c = parseColor(v);
    if (!c || (c.alpha != null && parseFloat(c.alpha) === 0)) return null;
    return c.hex;
  }

  function eachRule(rules, fn) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.cssRules && r.type !== 1) eachRule(r.cssRules, fn);
      fn(r);
    }
  }
  function ownSheet(s) { return s.ownerNode && /^cms-/.test(s.ownerNode.id || ''); }
  function scanPalette() {
    var count = {};
    function add(text) {
      (text.match(COLOR_RE) || []).forEach(function (lit) {
        var c = parseColor(lit);
        if (!c || (c.alpha != null && parseFloat(c.alpha) === 0)) return;
        count[c.hex] = (count[c.hex] || 0) + 1;
      });
    }
    Array.prototype.forEach.call(document.styleSheets, function (sh) {
      if (ownSheet(sh)) return;
      var rules; try { rules = sh.cssRules; } catch (e) { return; }
      eachRule(rules, function (r) {
        if (r.type !== 1) return;
        for (var i = 0; i < r.style.length; i++) add(r.style.getPropertyValue(r.style[i]));
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[style],[fill],[stroke]'), function (el) {
      add((el.getAttribute('style') || '') + ' ' + (el.getAttribute('fill') || '') + ' ' + (el.getAttribute('stroke') || ''));
    });
    return Object.keys(count).map(function (h) { return { hex: h, count: count[h] }; })
      .sort(function (a, b) { return b.count - a.count; }).slice(0, 16);
  }

  function ruleCss(rules, map) {
    var s = '';
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.type === 1) {
        var d = '';
        for (var j = 0; j < r.style.length; j++) {
          var name = r.style[j], val = r.style.getPropertyValue(name), rep = replaceColors(val, map);
          if (rep !== val) d += name + ':' + rep + ' !important;';
        }
        if (d) s += r.selectorText + '{' + d + '}';
      } else if (r.type === 4 || r.type === 12) {
        var inner = ruleCss(r.cssRules, map);
        if (inner) s += (r.type === 4 ? '@media ' : '@supports ') + r.conditionText + '{' + inner + '}';
      }
    }
    return s;
  }
  function applyColors(map) {
    var st = document.getElementById('cms-colors');
    if (!map || !Object.keys(map).length) { if (st) st.remove(); return; }
    var css = '';
    Array.prototype.forEach.call(document.styleSheets, function (sh) {
      if (ownSheet(sh)) return;
      var rules; try { rules = sh.cssRules; } catch (e) { return; }
      css += ruleCss(rules, map);
    });
    if (!st) { st = document.createElement('style'); st.id = 'cms-colors'; document.head.appendChild(st); }
    st.textContent = css;
    // inline style / SVG presentation attributes
    Array.prototype.forEach.call(document.querySelectorAll('[style],[fill],[stroke]'), function (el) {
      ['style', 'fill', 'stroke'].forEach(function (a) {
        var v = el.getAttribute(a);
        if (!v) return;
        var rep = replaceColors(v, map);
        if (rep !== v) { snapAttr(el, a); el.setAttribute(a, rep); }
      });
    });
  }

  /* ---------- fonts ---------- */
  function loadFont(f) {
    if (!f || !FAMILY.test(f.family || '') || !FONT_URL.test(f.url || '')) return false;
    var id = 'cms-font-' + f.family.replace(/\W/g, '_');
    if (!document.getElementById(id)) {
      var l = document.createElement('link');
      l.id = id; l.rel = 'stylesheet'; l.href = f.url;
      document.head.appendChild(l);
    }
    return true;
  }
  var BODY_SEL = 'body,p,li,a,span,button,input,textarea,select,label,td,th,small,strong,em,b,blockquote,div';
  var NOT_ICON = ':not([class*="icon"]):not([class*="fa-"]):not(i)';
  function applyFonts(fonts) {
    var st = document.getElementById('cms-fonts');
    fonts = fonts || {};
    var css = '';
    if (loadFont(fonts.body)) css += BODY_SEL.split(',').map(function (s) { return s + NOT_ICON; }).join(',') + '{font-family:"' + fonts.body.family + '",sans-serif!important}';
    if (loadFont(fonts.heading)) css += 'h1,h2,h3,h4,h5,h6,h1 *,h2 *,h3 *,h4 *,h5 *,h6 *{font-family:"' + fonts.heading.family + '",sans-serif!important}';
    if (!css) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = 'cms-fonts'; document.head.appendChild(st); }
    st.textContent = css;
  }

  /* ---------- snapshots (so edits can be undone live in the editor) ---------- */
  function snapOf(el) {
    var s = touched.get(el);
    if (!s) { s = { attrs: {}, nodes: {}, children: null, style: {} }; touched.set(el, s); }
    return s;
  }
  function snapAttr(el, name) {
    var s = snapOf(el);
    if (!(name in s.attrs)) s.attrs[name] = el.getAttribute(name);
  }
  function snapChildren(el) {
    var s = snapOf(el);
    if (!s.children) s.children = Array.prototype.map.call(el.childNodes, function (n) { return n.cloneNode(true); });
  }
  function snapStyle(el, prop) {
    var s = snapOf(el);
    if (!(prop in s.style)) s.style[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
  }
  // Many sites reveal elements on scroll by adding a class (is-visible, aos-animate…) to the elements that
  // existed at load. A copy made later is never observed by that script, so it would stay invisible.
  // Mirror the original's class list onto the copy, and as a last resort un-hide copies after a few seconds.
  function mirrorClasses(a, b) {
    var pairs = [];
    (function walk(x, y) {
      pairs.push([x, y]);
      for (var i = 0; i < x.children.length && i < y.children.length; i++) walk(x.children[i], y.children[i]);
    })(a, b);
    if (window.MutationObserver) {
      pairs.forEach(function (p) {
        var mo = new MutationObserver(function () {
          var cls = p[0].getAttribute('class');
          if (cls !== p[1].getAttribute('class')) cls == null ? p[1].removeAttribute('class') : p[1].setAttribute('class', cls);
        });
        mo.observe(p[0], { attributes: true, attributeFilter: ['class'] });
        mirrors.push(mo);
      });
    }
    var REVEAL = /reveal|fade|anim|aos|appear|enter|in-view|scroll/i;
    function unhide(y) {
      if (!y.isConnected || !REVEAL.test(y.getAttribute('class') || '')) return;
      if (getComputedStyle(y).opacity === '0' && !isHidden(y)) { y.style.setProperty('opacity', '1', 'important'); y.style.setProperty('transform', 'none', 'important'); }
    }
    if (window.IntersectionObserver) {       // the page's own observer never saw the copy, so watch it ourselves
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { setTimeout(function () { unhide(en.target); }, 350); io.unobserve(en.target); } });
      }, { threshold: 0.05 });
      pairs.forEach(function (p) { if (REVEAL.test(p[1].getAttribute('class') || '')) io.observe(p[1]); });
      mirrors.push({ disconnect: function () { io.disconnect(); } });
    }
    setTimeout(function () { pairs.forEach(function (p) { unhide(p[1]); }); }, 2500);
  }
  function revertLayout() {
    mirrors.forEach(function (mo) { mo.disconnect(); });
    mirrors = [];
    Array.prototype.forEach.call(document.querySelectorAll('[' + CID + ']'), function (c) { if (c.parentNode) c.parentNode.removeChild(c); });
    origOrder.forEach(function (nodes, p) {
      var known = new Set(nodes);
      var extras = Array.prototype.filter.call(p.childNodes, function (n) { return !known.has(n); });   // added later by the page's own JS
      nodes.forEach(function (n) { if (n.parentNode) p.appendChild(n); });    // also puts back elements that were dragged to another parent
      extras.forEach(function (n) { p.appendChild(n); });
    });
    origOrder.clear();
    layoutDone = {};
  }
  function revertAll() {
    revertLayout();
    touched.forEach(function (s, el) {
      if (el === editingEl) return;
      Object.keys(s.attrs).forEach(function (a) { s.attrs[a] == null ? el.removeAttribute(a) : el.setAttribute(a, s.attrs[a]); });
      Object.keys(s.nodes).forEach(function (i) { if (el.childNodes[i]) el.childNodes[i].nodeValue = s.nodes[i]; });
      if (s.children) { while (el.firstChild) el.removeChild(el.firstChild); s.children.forEach(function (c) { if (c.nodeType === 1 && c.hasAttribute(CID)) return; el.appendChild(c.cloneNode(true)); }); }   // added picture slots are not part of the original
      Object.keys(s.style).forEach(function (p) { s.style[p][0] ? el.style.setProperty(p, s.style[p][0], s.style[p][1]) : el.style.removeProperty(p); });
    });
    touched.clear();
  }

  /* ---------- applying edits ---------- */
  function setStyle(el, prop, val) { snapStyle(el, prop); el.style.setProperty(prop, val, 'important'); }
  /* Font sizes: exact px on wide screens, and a separate size (or an automatic gentle shrink) on phones.
   * Rules live in one stylesheet keyed by a data attribute, so a media query can be used. */
  var szRules = [], szCount = 0, szEl = null;
  function szFlush() {
    if (!szEl || !szEl.parentNode) { szEl = document.createElement('style'); szEl.id = 'cms-kit-sizes'; (document.head || document.documentElement).appendChild(szEl); }
    szEl.textContent = szRules.join('\n');
  }
  function sizeRules(el, spec) {
    if (spec.fs == null && spec.fsm == null) return;
    snapAttr(el, 'data-cms-sz');
    var id = el.getAttribute('data-cms-sz');
    if (!id) { id = String(++szCount); el.setAttribute('data-cms-sz', id); }
    var sel = '[data-cms-sz="' + id + '"]';
    if (spec.fs != null) szRules.push(sel + '{font-size:' + spec.fs + 'px!important}');
    var m = null;
    if (spec.fsm != null) m = spec.fsm + 'px';
    else if (spec.fs != null && spec.fs > 18) m = 'clamp(' + Math.max(16, Math.round(spec.fs * 0.6)) + 'px,' + (spec.fs / 7.67).toFixed(3) + 'vw,' + spec.fs + 'px)';
    if (m) szRules.push('@media (max-width:767px){' + sel + '{font-size:' + m + '!important}}');
  }
  function applyEl(el, spec) {
    if (spec.t != null) { snapChildren(el); setText(el, spec.t); }
    if (spec.n) {
      Object.keys(spec.n).forEach(function (i) {
        var node = el.childNodes[i];
        if (node && node.nodeType === 3) { var s = snapOf(el); if (!(i in s.nodes)) s.nodes[i] = node.nodeValue; node.nodeValue = spec.n[i]; }
      });
    }
    if (spec.src != null) {
      var u = resolveSrc(spec.src);
      if (u) {
        snapAttr(el, 'src'); snapAttr(el, 'srcset');
        el.setAttribute('src', u); el.removeAttribute('srcset');
        if (el.parentNode && el.parentNode.tagName === 'PICTURE') {
          Array.prototype.forEach.call(el.parentNode.querySelectorAll('source'), function (so) { snapAttr(so, 'srcset'); so.removeAttribute('srcset'); });
        }
      }
    }
    if (spec.bgimg != null) { var b = resolveSrc(spec.bgimg); if (b) setStyle(el, 'background-image', 'url("' + b.replace(/"/g, '%22') + '")'); }
    if (spec.alt != null) { snapAttr(el, 'alt'); el.setAttribute('alt', spec.alt); }
    if (spec.href != null && safeHref(spec.href)) { snapAttr(el, 'href'); el.setAttribute('href', spec.href); }
    if (spec.color) setStyle(el, 'color', spec.color);
    if (spec.bgc) setStyle(el, 'background-color', spec.bgc);
    if (spec.font && loadFont(spec.font)) setStyle(el, 'font-family', '"' + spec.font.family + '", sans-serif');
    // Text formatting. Font size scales down with the viewport so big headings don't overflow on phones.
    sizeRules(el, spec);
    if (spec.b != null) setStyle(el, 'font-weight', spec.b ? '700' : '400');
    if (spec.fw != null) setStyle(el, 'font-weight', String(spec.fw));
    if (spec.i != null) setStyle(el, 'font-style', spec.i ? 'italic' : 'normal');
    if (spec.u != null || spec.st != null) {
      var deco = (spec.u ? 'underline ' : '') + (spec.st ? 'line-through' : '');
      setStyle(el, 'text-decoration', deco.trim() || 'none');
    }
    if (spec.al) setStyle(el, 'text-align', spec.al);
    if (spec.lh != null) setStyle(el, 'line-height', String(spec.lh / 10));
    if (spec.ls != null) setStyle(el, 'letter-spacing', spec.ls + 'px');
    if (spec.mt != null) setStyle(el, 'margin-top', spec.mt + 'px');
    applyShape(el, spec);
  }

  /* Boxes and pictures: corner radius, shadow, border, and (pictures) a cut-out shape, crop ratio and focal point. */
  var SHADOWS = ['none', '0 2px 10px rgba(0,0,0,.12)', '0 8px 24px rgba(0,0,0,.18)', '0 16px 48px rgba(0,0,0,.28)'];
  var CLIPS = {
    circle: 'circle(closest-side at 50% 50%)', arch: 'inset(0 round 999px 999px 0 0)',
    triangle: 'polygon(50% 0, 100% 100%, 0 100%)', diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
    pentagon: 'polygon(50% 0, 100% 38%, 82% 100%, 18% 100%, 0 38%)', hexagon: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)',
    star: 'polygon(50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)'
  };
  var SHAPE_RADIUS = { rounded: '24px', blob: '63% 37% 54% 46% / 55% 48% 52% 45%' };
  function applyShape(el, spec) {
    var isImg = el.tagName === 'IMG';
    // size and spacing
    if (spec.cols != null) { snapAttr(el, 'data-cms-cols'); el.setAttribute('data-cms-cols', String(spec.cols)); ensureColsStyle(); }
    if (spec.gap != null) setStyle(el, 'gap', spec.gap + 'px');
    if (spec.pad != null) setStyle(el, 'padding', spec.pad + 'px');
    if (spec.mb != null) setStyle(el, 'margin-bottom', spec.mb + 'px');
    if (spec.w != null) { setStyle(el, 'box-sizing', 'border-box'); setStyle(el, 'width', spec.w + '%'); if (spec.w < 100) { setStyle(el, 'margin-left', 'auto'); setStyle(el, 'margin-right', 'auto'); } }
    if (spec.mh != null) setStyle(el, 'min-height', spec.mh + 'px');
    if (spec.dx != null || spec.dy != null) setStyle(el, 'translate', 'calc(' + (spec.dx || 0) + ' * 100vw / 1200) calc(' + (spec.dy || 0) + ' * 100vw / 1200)');   // free move: the element keeps its place in the page, only its picture is shifted (scales with the screen)
    if (spec.z != null) { if (getComputedStyle(el).position === 'static') setStyle(el, 'position', 'relative'); setStyle(el, 'z-index', String(spec.z)); }
    if (spec.colw && el.hasAttribute('data-cms-cols') && spec.colw.split(':').length === (+el.getAttribute('data-cms-cols') || 0)) {
      ensureColsStyle(); snapAttr(el, 'data-cms-cw'); el.setAttribute('data-cms-cw', '1');
      setStyle(el, '--cms-cw', spec.colw.split(':').map(function (n) { return 'minmax(0,' + n + 'fr)'; }).join(' '));
    }
    if (spec.rad != null) { setStyle(el, 'border-radius', spec.rad + 'px'); if (!isImg && spec.rad > 0) setStyle(el, 'overflow', 'hidden'); }
    if (spec.sh != null) setStyle(el, 'box-shadow', SHADOWS[spec.sh] || 'none');
    if (spec.bw != null) setStyle(el, 'border', spec.bw ? spec.bw + 'px solid ' + (spec.bc || '#47454D') : 'none');
    else if (spec.bc) setStyle(el, 'border-color', spec.bc);
    if (!isImg) return;
    if (spec.shape && spec.shape !== 'none') {
      if (CLIPS[spec.shape]) setStyle(el, 'clip-path', CLIPS[spec.shape]);
      else if (SHAPE_RADIUS[spec.shape]) setStyle(el, 'border-radius', SHAPE_RADIUS[spec.shape]);
      setStyle(el, 'object-fit', 'cover');
    }
    if (spec.ar && spec.ar !== 'orig') { setStyle(el, 'aspect-ratio', spec.ar.replace(':', ' / ')); setStyle(el, 'height', 'auto'); setStyle(el, 'object-fit', 'cover'); }
    if (spec.fx != null || spec.fy != null) { setStyle(el, 'object-position', (spec.fx != null ? spec.fx : 50) + '% ' + (spec.fy != null ? spec.fy : 50) + '%'); setStyle(el, 'object-fit', 'cover'); }
  }

  /* ---------- layout operations: duplicate / move / hide ---------- */
  var SKIP_SIBLING = /^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT)$/;
  function visibleSibling(el, dir) {
    var s = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
    while (s && (SKIP_SIBLING.test(s.tagName) || s.hasAttribute('data-cms-ui'))) s = dir < 0 ? s.previousElementSibling : s.nextElementSibling;
    return s;
  }
  function remember(p) { if (!origOrder.has(p)) origOrder.set(p, Array.prototype.slice.call(p.childNodes)); }
  function isHidden(el) { return el.hasAttribute('data-cms-hidden') || el.style.getPropertyValue('display') === 'none'; }
  /* ---------- adding elements (a fixed list of safe templates; the page's own styling is reused) ---------- */
  var REVEAL_TOKEN = /reveal|fade|aos|animate|appear|in-view|^is-/i;
  function cleanClass(c) { return String(c || '').split(/\s+/).filter(function (x) { return x && !REVEAL_TOKEN.test(x); }).join(' '); }
  function shown(e) { return !!(e.offsetWidth || e.offsetHeight) && !e.closest('[data-cms-ui]') && !e.hasAttribute(CID); }
  // The closest existing element of a kind, preferring one in the same section, so the new one looks native.
  function findModel(selector, near, avoid) {
    var scope = near.closest('section, main') || document.body;
    var pick = function (root) {
      var list = Array.prototype.filter.call(root.querySelectorAll(selector), function (e) { return shown(e) && !(avoid && e.closest(avoid)); });
      return list[0] || null;
    };
    return pick(scope) || pick(document.body);
  }
  function blockOf(el) {
    while (el.parentElement && el !== document.body) {
      var d = getComputedStyle(el).display;
      if (d === 'inline' || d === 'contents') el = el.parentElement; else break;
    }
    return el;
  }
  // An existing "card" (a box with its own background / border / shadow and some text) to copy the look from.
  function findCard(near) {
    var look = function (root) {
      var list = root.querySelectorAll('div[class], article[class], li[class]');
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (!shown(c) || c.closest('nav, footer, header')) continue;
        var w = c.offsetWidth, hh = c.offsetHeight;
        if (w < 160 || w > 700 || hh < 80 || hh > 700) continue;
        if (c.querySelector('iframe, video, form, section') || !c.querySelector('h2, h3, h4, p')) continue;
        var cs = getComputedStyle(c);
        if (!/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) || parseFloat(cs.borderTopWidth) > 0 || (cs.boxShadow && cs.boxShadow !== 'none')) return c;
      }
      return null;
    };
    return look(near.closest('section, main') || document.body) || look(document.body);
  }
  var BTN_SEL = 'a.btn, a[class*="btn"], a[class*="button"], a[class*="cta"], button[class*="btn"], button[class*="button"]';
  function make(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  // A content box: copies the look of an existing card (or a clean default) and holds a heading and a paragraph.
  function makeBox(model, standalone) {
    var box = make('div', model ? cleanClass(model.className) : '');
    if (!model) box.setAttribute('style', 'padding:24px;background:#fff;border:1px solid rgba(0,0,0,.12);border-radius:16px' + (standalone ? ';margin:16px 0' : ''));
    var hm = model && model.querySelector('h2, h3, h4'), pm = model && model.querySelector('p');
    box.appendChild(make(hm ? hm.tagName.toLowerCase() : 'h3', hm ? cleanClass(hm.className) : '', 'כותרת הקופסה'));
    box.appendChild(make('p', pm ? cleanClass(pm.className) : '', 'כאן כותבים את תוכן הקופסה.'));
    return box;
  }
  // Columns: attribute-driven rules, so the page collapses to one column on phones (inline styles cannot do media queries).
  function ensureColsStyle() {
    if (document.getElementById('cms-cols')) return;
    var st = document.createElement('style'); st.id = 'cms-cols';
    st.textContent = '[data-cms-cols]{display:grid !important;gap:24px !important;align-items:stretch}' +
      '[data-cms-cols="1"]{grid-template-columns:minmax(0,1fr) !important}[data-cms-cols="2"]{grid-template-columns:repeat(2,minmax(0,1fr)) !important}' +
      '[data-cms-cols="3"]{grid-template-columns:repeat(3,minmax(0,1fr)) !important}[data-cms-cols="4"]{grid-template-columns:repeat(4,minmax(0,1fr)) !important}' +
      '@media (min-width:721px){[data-cms-cw]{grid-template-columns:var(--cms-cw) !important}}' +
      '@media (max-width:720px){[data-cms-cols]{grid-template-columns:minmax(0,1fr) !important}}';
    document.head.appendChild(st);
  }
  /* HTML sections written by the editor's chat: the Worker already sanitised them; this rebuilds them again from the
   * same allow-lists (tags, attributes, style properties) so nothing else can reach the page. */
  var H_TAGS = { SECTION: 1, DIV: 1, SPAN: 1, P: 1, H2: 1, H3: 1, H4: 1, H5: 1, UL: 1, OL: 1, LI: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, BR: 1, HR: 1, BLOCKQUOTE: 1, FIGURE: 1, FIGCAPTION: 1, SMALL: 1, A: 1, Q: 1, CITE: 1, TIME: 1 };
  var H_DROP = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, SVG: 1, MATH: 1, NOSCRIPT: 1, TEMPLATE: 1, TEXTAREA: 1, TITLE: 1, SELECT: 1, OPTION: 1, HEAD: 1, LINK: 1, META: 1, BASE: 1, AUDIO: 1, VIDEO: 1, CANVAS: 1, IMG: 1, PICTURE: 1, FORM: 1, INPUT: 1, BUTTON: 1 };
  var H_PROPS = /^(color|background|background-color|font-size|font-weight|font-style|line-height|letter-spacing|text-align|text-decoration|text-transform|margin(-top|-bottom|-left|-right|-inline|-block)?|padding(-top|-bottom|-left|-right|-inline|-block)?|border(-top|-bottom|-left|-right)?(-color|-width|-style)?|border-radius|box-shadow|display|flex|flex-direction|flex-wrap|flex-grow|justify-content|align-items|align-self|gap|row-gap|column-gap|grid-template-columns|width|max-width|min-width|min-height|max-height|height|aspect-ratio|opacity|list-style|direction|white-space|position|overflow|quotes)$/;
  function hStyle(css) {
    return String(css || '').split(';').map(function (d) {
      var i = d.indexOf(':'); if (i < 1) return '';
      var prop = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim().replace(/\s*!important\s*$/i, '');
      if (!H_PROPS.test(prop) || !val || val.length > 200 || /url\s*\(|expression|javascript|@import|\\|<|>|behavior|-moz-binding|image-set|attr\s*\(/i.test(val)) return '';
      if (prop === 'display' && !/^(block|inline|inline-block|flex|inline-flex|grid)$/.test(val)) return '';
      if (prop === 'position' && val !== 'relative') return '';
      if (prop === 'overflow' && val !== 'hidden') return '';
      return prop + ':' + val;
    }).filter(Boolean).join(';');
  }
  function hHref(v) {
    v = String(v || '').trim();
    return (!/[\s\u0000-\u001f]/.test(v) && v.length < 500 && (/^(https?:\/\/|mailto:|tel:)/i.test(v) || /^#[\w-]*$/.test(v) || /^\/(?!\/)[\w.\/?=&%#-]*$/.test(v))) ? v : null;
  }
  function cleanHtml(html) {
    var doc;
    try { doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html'); } catch (e) { return null; }
    var count = 0;
    function build(src, depth) {
      var out = document.createDocumentFragment();
      Array.prototype.forEach.call(src.childNodes, function (n) {
        if (n.nodeType === 3) { out.appendChild(document.createTextNode(n.nodeValue)); return; }
        if (n.nodeType !== 1) return;
        var tag = n.tagName;
        if (H_DROP[tag]) return;
        if (!H_TAGS[tag] || depth > 12 || ++count > 400) { out.appendChild(build(n, depth)); return; }
        var el = document.createElement(tag.toLowerCase());
        var c = n.getAttribute('class'); if (c && /^[\w -]{1,200}$/.test(c)) el.setAttribute('class', c);
        var st = hStyle(n.getAttribute('style')); if (st) el.setAttribute('style', st);
        if (tag === 'A') { var h = hHref(n.getAttribute('href')); if (h) { el.setAttribute('href', h); el.setAttribute('rel', 'noopener'); } }
        var dir = n.getAttribute('dir'); if (dir === 'rtl' || dir === 'ltr') el.setAttribute('dir', dir);
        var tl = n.getAttribute('title'); if (tl && tl.length < 200) el.setAttribute('title', tl);
        var al = n.getAttribute('aria-label'); if (al && al.length < 200) el.setAttribute('aria-label', al);
        if (n.hasAttribute('data-cms-todo')) el.setAttribute('data-cms-todo', '');
        el.appendChild(build(n, depth + 1));
        out.appendChild(el);
      });
      return out;
    }
    var frag = build(doc.body, 0), kids = Array.prototype.filter.call(frag.childNodes, function (n) { return n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()); });
    if (kids.length === 1 && kids[0].nodeType === 1 && /^(SECTION|DIV)$/.test(kids[0].tagName)) return kids[0];
    var wrap = document.createElement('div'); wrap.appendChild(frag); return wrap;
  }

  var AVATAR_SRC = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e4e1e8"/><circle cx="50" cy="38" r="18" fill="#a9a4b3"/><path d="M14 100c0-24 16-38 36-38s36 14 36 38z" fill="#a9a4b3"/></svg>');
  function buildAdded(op, after) {
    var t = op.type, target = blockOf(after), el, m;
    if (t === 'button' || t === 'file') {
      m = findModel(BTN_SEL, after, 'nav, footer');
      el = make('a', m ? cleanClass(m.className) : '', t === 'file' ? 'הורדת קובץ' : 'לחצו כאן');
      el.setAttribute('href', '#');
      if (t === 'file') el.setAttribute('download', '');
      if (!m) el.setAttribute('style', 'display:inline-block;padding:10px 22px;border-radius:8px;background:#47454D;color:#fff;text-decoration:none;font-weight:700;margin:8px 0');
      if (after.matches('a, button')) target = after;          // next to an existing button, in the same row
    } else if (t === 'text') {
      var inList = target.parentNode && /^(UL|OL)$/.test(target.parentNode.tagName);
      m = findModel(inList ? 'li' : 'p', after, 'nav, footer, header');
      el = make(inList ? 'li' : 'p', m ? cleanClass(m.className) : '', 'טקסט חדש');
    } else if (t === 'heading') {
      m = findModel('h2, h3', after);
      el = make(m ? m.tagName.toLowerCase() : 'h2', m ? cleanClass(m.className) : '', 'כותרת חדשה');
    } else if (t === 'avatar') {
      var sz = (op.p && op.p.size) || 56, shp = (op.p && op.p.shape) || 'circle';
      el = document.createElement('img');
      el.setAttribute('alt', '');
      el.setAttribute('src', AVATAR_SRC);
      el.setAttribute('data-cms-todo', '');
      el.setAttribute('style', 'display:inline-block;vertical-align:middle;width:' + sz + 'px;height:' + sz + 'px;object-fit:cover;margin-inline-end:12px;border-radius:' + (shp === 'circle' ? '50%' : shp === 'rounded' ? '16%' : '0'));
      if (!/^(IMG|BR|HR|INPUT)$/.test(after.tagName)) { el.setAttribute(CID, op.id); el.setAttribute('data-cms-add', t); return { el: el, target: after, inside: true }; }
    } else if (t === 'image') {
      el = document.createElement('img');
      el.setAttribute('alt', '');
      el.setAttribute('style', 'display:block;max-width:100%;height:auto;margin:16px auto');
    } else if (t === 'box') {
      el = makeBox(findCard(after), true);
    } else if (t === 'cols' && op.p && op.p.n >= 2 && op.p.n <= 4) {
      // a row of N equal boxes (stacks on narrow screens); the row itself is a grid whose columns and gap can be changed later
      el = make('div', '');
      el.setAttribute('data-cms-cols', String(op.p.n));
      el.setAttribute('style', 'margin:16px 0');
      ensureColsStyle();
      m = findCard(after);
      for (var ci = 0; ci < op.p.n; ci++) el.appendChild(makeBox(m, false));
    } else if (t === 'html' && op.p && typeof op.p.html === 'string') {
      el = cleanHtml(op.p.html);
      if (!el) return null;
    } else if (t === 'divider') {
      m = findModel('hr', after);
      el = make('hr', m ? cleanClass(m.className) : '');
      if (!m) el.setAttribute('style', 'border:0;border-top:1px solid rgba(0,0,0,.2);margin:24px 0');
    } else if (t === 'video' && op.p && op.p.provider === 'file') {
      var vsrc = resolveSrc(op.p.src);
      if (!vsrc) return null;
      el = make('div', '');
      el.setAttribute('style', 'position:relative;width:100%;max-width:800px;margin:16px auto');
      el.setAttribute('data-cms-vid', 'file:' + op.p.src);
      var vv = document.createElement('video');
      vv.setAttribute('src', vsrc);
      vv.setAttribute('controls', '');
      vv.setAttribute('playsinline', '');
      vv.setAttribute('preload', 'metadata');
      vv.setAttribute('style', 'display:block;width:100%;height:auto;border-radius:12px;background:#000');
      el.appendChild(vv);
    } else if (t === 'video' && op.p) {
      var src = op.p.provider === 'vimeo' ? 'https://player.vimeo.com/video/' + op.p.vid : 'https://www.youtube-nocookie.com/embed/' + op.p.vid;
      el = make('div', '');
      el.setAttribute('style', 'position:relative;width:100%;max-width:800px;aspect-ratio:16/9;margin:16px auto');
      el.setAttribute('data-cms-vid', op.p.provider + ':' + op.p.vid);
      var f = document.createElement('iframe');
      f.setAttribute('src', src);
      f.setAttribute('title', 'סרטון');
      f.setAttribute('loading', 'lazy');
      f.setAttribute('allow', 'accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen');
      f.setAttribute('allowfullscreen', '');
      f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      f.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;border:0');
      el.appendChild(f);
    } else return null;
    el.setAttribute(CID, op.id);
    el.setAttribute('data-cms-add', t);
    return { el: el, target: target };
  }

  function doOp(op) {
    if (op.op === 'add') {
      var base = resolve(op.after);
      if (!base || !base.parentNode) return false;
      if (q('[' + CID + '="' + op.id + '"]')) return true;
      var made = buildAdded(op, base);
      if (!made || !made.target.parentNode) return false;
      if (made.inside) { remember(made.target); made.target.insertBefore(made.el, made.target.firstChild); return true; }
      remember(made.target.parentNode);
      made.target.parentNode.insertBefore(made.el, op.before ? made.target : made.target.nextSibling);
      return true;
    }
    if (op.op === 'dup') {
      var src = resolve(op.src);
      if (!src || !src.parentNode) return false;
      if (q('[' + CID + '="' + op.id + '"]')) return true;
      remember(src.parentNode);
      var c = src.cloneNode(true);
      [c].concat(Array.prototype.slice.call(c.querySelectorAll('*'))).forEach(function (n) {
        n.removeAttribute(STAMP); n.removeAttribute('id'); n.removeAttribute('data-cms-sel');
        n.removeAttribute('data-cms-hover'); n.removeAttribute('contenteditable'); n.removeAttribute('data-cms-hidden');
      });
      c.setAttribute(CID, op.id);
      src.parentNode.insertBefore(c, src.nextSibling);
      mirrorClasses(src, c);
      return true;
    }
    var el = resolve(op.key);
    if (op.op === 'remove' && (!el || !el.parentNode)) return true;   // already gone
    if (!el || !el.parentNode) return false;
    if (op.op === 'show') return true;                        // handled by applyOptional(): the section is simply not hidden
    if (op.op === 'place') {
      var ref = resolve(op.ref);
      if (!ref || !ref.parentNode || ref === el || el.contains(ref)) return true;
      remember(el.parentNode); remember(ref.parentNode);
      ref.parentNode.insertBefore(el, op.before ? ref : ref.nextSibling);
      return true;
    }
    if (op.op === 'move') {
      var sib = visibleSibling(el, op.dir);
      if (!sib) return true;
      remember(el.parentNode);
      el.parentNode.insertBefore(el, op.dir < 0 ? sib : sib.nextSibling);
    } else if (op.op === 'remove') {
      // Deleted for good. In the editor it only disappears (so Ctrl+Z can bring it back); on the live site the node is really removed.
      if (EDIT) setStyle(el, 'display', 'none');
      else { remember(el.parentNode); el.parentNode.removeChild(el); }
    } else if (op.op === 'hide') {
      if (EDIT) { snapAttr(el, 'data-cms-hidden'); el.setAttribute('data-cms-hidden', ''); }   // dimmed, still clickable, so it can be shown again
      else setStyle(el, 'display', 'none');
    }
    return true;
  }
  /* Optional sections: ready-made blocks in the page marked data-cms-optional="label". They stay hidden until a "show" op turns them on. */
  var shownOptional = [];
  function applyOptional(ops) {
    shownOptional = [];
    ops.forEach(function (op) { if (op.op === 'show') { var e = resolve(op.key); if (e) shownOptional.push(e); } });
    Array.prototype.forEach.call(document.querySelectorAll('[data-cms-optional]'), function (el) {
      if (shownOptional.indexOf(el) >= 0) { if (el.hasAttribute('hidden')) { snapAttr(el, 'hidden'); el.removeAttribute('hidden'); } }
      else setStyle(el, 'display', 'none');
    });
  }
  function isOptionalOff(el) { return el.hasAttribute('data-cms-optional') && shownOptional.indexOf(el) < 0; }

  function applyLayout(ops) {
    ops.forEach(function (op, i) { if (!layoutDone[i] && doOp(op)) layoutDone[i] = true; });
  }


  /* ---------- site menu (edits.global.nav): hide / rename / reorder its items, add pages to it ----------
   * A "menu" is a <nav> (or role=navigation, or the header when the page has no nav) with 2+ text links, footers excluded.
   * Every link is an item with a stable key: the page file ("about.html"), an anchor ("#team") or the full address.
   * Everything is rebuilt on each apply, so removing a setting restores the original menu. */
  var NAVATTR = 'data-cms-nav';
  function pageOfHref(href) {
    if (!href || href.charAt(0) === '#') return null;
    try {
      var u = new URL(href, location.href);
      if (u.origin !== location.origin || u.hash || u.pathname.indexOf(SITE_BASE.pathname) !== 0) return null;
      var rel = u.pathname.slice(SITE_BASE.pathname.length);
      if (!rel || rel.charAt(rel.length - 1) === '/') rel += 'index.html';
      else if (!/\.[a-z0-9]+$/i.test(rel)) rel += '.html';
      return /\.html?$/i.test(rel) ? rel : null;
    } catch (e) { return null; }
  }
  function linkKey(a) {
    var raw = (a.getAttribute('href') || '').trim();
    if (!raw || /^\s*(javascript|data|vbscript):/i.test(raw)) return null;
    return pageOfHref(raw) || raw.slice(0, 300);
  }
  var linkText = function (a) { return (a.textContent || '').replace(/\s+/g, ' ').trim(); };
  function navMenus() {
    var found = [], cands = Array.prototype.slice.call(document.querySelectorAll('nav,[role="navigation"]'));
    if (!cands.length) cands = Array.prototype.slice.call(document.querySelectorAll('header'));
    cands.forEach(function (c) {
      if (c.closest('[data-cms-ui]') || c.closest('footer') || c.tagName === 'FOOTER') return;
      var links = Array.prototype.filter.call(c.querySelectorAll('a[href]'), function (a) { return !a.closest('[' + NAVATTR + '="added"]') && linkKey(a) && linkText(a); });
      if (links.length >= 2) found.push({ el: c, links: links });
    });
    return found;
  }
  // Other copies of menu links (a mobile drawer, a duplicate list in the header): same hide / rename / order, grouped by their list.
  function navMirrors(menus) {
    var keys = {}, groups = [];
    menus.forEach(function (m) { m.links.forEach(function (a) { keys[linkKey(a)] = 1; }); });
    Array.prototype.forEach.call(document.querySelectorAll('header a[href],[class*="menu"] a[href],[id*="menu"] a[href],[class*="drawer"] a[href],[class*="mobile"] a[href]'), function (a) {
      if (!linkText(a) || a.closest('footer') || a.closest('[data-cms-ui]') || a.closest('[' + NAVATTR + '="added"]')) return;
      if (menus.some(function (m) { return m.el.contains(a); })) return;
      var k = linkKey(a); if (!k || !keys[k]) return;
      var box = a.closest('ul,ol') || a.parentNode, g = groups.filter(function (x) { return x.el === box; })[0];
      if (!g) groups.push(g = { el: box, links: [], mirror: true });
      if (g.links.indexOf(a) < 0) g.links.push(a);
    });
    return groups;
  }
  function navItemOf(a, menu) {
    var li = a.closest('li');
    return li && menu.contains(li) && li.querySelectorAll('a[href]').length === 1 ? li : a;
  }
  // The menu as the site has it (before our changes), for the editor's pages panel: [{key,label,file}]
  function navItems() {
    var seen = {}, out = [];
    navMenus().forEach(function (m) {
      m.links.forEach(function (a) {
        var k = linkKey(a);
        if (!seen[k]) { seen[k] = 1; out.push({ key: k, label: linkText(a).slice(0, 40), file: pageOfHref(a.getAttribute('href')) }); }
      });
    });
    return out;
  }
  // Sets the visible text of a menu link: the longest text node inside it (keeps icons and spans); the old value is remembered.
  function setLinkText(a, label) {
    var best = null, w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT, null, false), n;
    while ((n = w.nextNode())) if (n.nodeValue.trim() && (!best || n.nodeValue.trim().length > best.nodeValue.trim().length)) best = n;
    if (!best) { a.textContent = label; return; }
    if (!a.__cmsRen) a.__cmsRen = [best, best.nodeValue];
    best.nodeValue = label;
  }
  function restoreLinkTexts() {
    Array.prototype.forEach.call(document.querySelectorAll('a'), function (a) { if (a.__cmsRen) { a.__cmsRen[0].nodeValue = a.__cmsRen[1]; a.__cmsRen = null; } });
  }
  // Puts the items of one group (same parent) into the wanted order, keeping every other sibling where it is.
  function permute(items, wanted) {
    var marks = items.map(function (it) { var c = document.createComment(''); it.parentNode.insertBefore(c, it); return c; });
    wanted.forEach(function (it, i) { marks[i].parentNode.insertBefore(it, marks[i]); });
    marks.forEach(function (c) { c.parentNode && c.parentNode.removeChild(c); });
  }
  var navOrig = [];                         // [parent, items in their original order] for groups we reordered
  function restoreNavOrder() {
    navOrig.forEach(function (g) {
      var cur = g[1].filter(function (it) { return it.parentNode === g[0]; });
      var inDom = Array.prototype.filter.call(g[0].children, function (c) { return cur.indexOf(c) >= 0; });
      if (inDom.length === cur.length) permute(inDom, cur);
    });
    navOrig = [];
  }
  function applyNav(nav) {
    restoreNavOrder();
    restoreLinkTexts();
    Array.prototype.forEach.call(document.querySelectorAll('[' + NAVATTR + '="added"]'), function (n) { n.parentNode && n.parentNode.removeChild(n); });
    Array.prototype.forEach.call(document.querySelectorAll('[' + NAVATTR + '="hidden"]'), function (n) { n.removeAttribute(NAVATTR); });
    var st = document.getElementById('cms-nav-css');
    nav = nav || {};
    var hide = nav.hide || [], add = nav.add || [], ren = nav.rename || {}, order = nav.order || [];
    if (!hide.length && !add.length && !Object.keys(ren).length && !order.length) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = 'cms-nav-css'; st.textContent = '[' + NAVATTR + '="hidden"]{display:none!important}'; (document.head || document.documentElement).appendChild(st); }
    function reorder(m) {                             // items that share a parent follow the saved order; every other sibling stays put
      if (!order.length) return;
      var groups = [];
      Array.prototype.forEach.call(m.mirror ? m.links : m.el.querySelectorAll('a[href]'), function (a) {
        var k = linkKey(a);
        if (!k || !linkText(a)) return;
        var it = navItemOf(a, m.el);
        var g = groups.filter(function (x) { return x.p === it.parentNode; })[0];
        if (!g) groups.push(g = { p: it.parentNode, items: [], keys: [] });
        if (g.items.indexOf(it) < 0) { g.items.push(it); g.keys.push(k); }
      });
      groups.forEach(function (g) {
        if (g.items.length < 2) return;
        var idx = g.keys.map(function (k, i) { var o = order.indexOf(k); return { it: g.items[i], o: o < 0 ? 1e6 + i : o }; });
        var wanted = idx.slice().sort(function (x, y) { return x.o - y.o; }).map(function (x) { return x.it; });
        if (wanted.some(function (it, i) { return it !== g.items[i]; })) { navOrig.push([g.p, g.items.slice()]); permute(g.items, wanted); }
      });
    }
    var menus = navMenus(), all = menus.concat(navMirrors(menus));
    all.forEach(function (m) {
      m.links.forEach(function (a) {
        var k = linkKey(a);
        if (hide.indexOf(k) >= 0) navItemOf(a, m.el).setAttribute(NAVATTR, 'hidden');
        if (ren[k] && typeof ren[k] === 'string') setLinkText(a, ren[k].slice(0, 40));
      });
      if (!m.mirror) {
        var have = {}; m.links.forEach(function (a) { have[linkKey(a)] = 1; });
        var plain = m.links.filter(function (a) { return !/(^|[\s_-])(btn|button|cta)([\s_-]|$)/i.test(a.className || ''); });      // a new item looks like a menu link, never like the call-to-action button
        var last = navItemOf((plain.length ? plain : m.links)[(plain.length ? plain : m.links).length - 1], m.el);
        add.forEach(function (it) {
          if (have[it.page] || !it.label || !safeHref(it.page)) return;
          var c = last.cloneNode(true), a = c.tagName === 'A' ? c : c.querySelector('a[href]');
          if (!a) return;
          [c].concat(Array.prototype.slice.call(c.querySelectorAll('*'))).forEach(function (n) {
            n.removeAttribute(STAMP); n.removeAttribute(CID); n.removeAttribute(NAVATTR); n.removeAttribute('id'); n.removeAttribute('aria-current');
            if (n.className && typeof n.className === 'string') n.className = n.className.replace(/(^|\s)[\w-]*(active|current|selected)[\w-]*/gi, ' ').trim();
          });
          a.setAttribute('href', new URL(it.page, SITE_BASE).href);
          a.__cmsRen = null; setLinkText(a, it.label);
          c.setAttribute(NAVATTR, 'added');
          last.parentNode.insertBefore(c, last.nextSibling);
          last = c; have[it.page] = 1;
        });
      }
      reorder(m);
    });
  }

  /* ---------- search / sharing settings of the page (edits.pages[page].seo): title, description, share image, noindex ----------
   * The editor's server also writes these into the page file on publish (so crawlers that do not run scripts see them);
   * the kit keeps the live page and the editor preview in step. */
  var origTitle = null;
  function seoMeta(attr, name, content) {
    var m = document.head.querySelector('meta[' + attr + '="' + name + '"]');
    if (!content) { if (m && m.hasAttribute('data-cms-seo')) m.remove(); else if (m && m.__cmsSeoOrig != null) { m.setAttribute('content', m.__cmsSeoOrig); m.__cmsSeoOrig = null; } return; }
    if (!m) { m = document.createElement('meta'); m.setAttribute(attr, name); m.setAttribute('data-cms-seo', ''); document.head.appendChild(m); }
    else if (!m.hasAttribute('data-cms-seo') && m.__cmsSeoOrig == null) m.__cmsSeoOrig = m.getAttribute('content') || '';
    m.setAttribute('content', content);
  }
  function applySeo(seo) {
    if (!document.head) return;
    seo = seo || {};
    if (origTitle == null) origTitle = document.title;
    document.title = seo.title || origTitle;
    var img = seo.image ? resolveSrc(seo.image) : '';
    seoMeta('name', 'description', seo.desc);
    seoMeta('property', 'og:title', seo.title);
    seoMeta('property', 'og:description', seo.desc);
    seoMeta('property', 'og:image', img);
    seoMeta('name', 'twitter:card', img ? 'summary_large_image' : '');
    seoMeta('name', 'robots', seo.noindex ? 'noindex, nofollow' : '');
  }

  function applyAll(revert) {
    applying = true;
    if (observer) observer.disconnect();
    try {
      if (revert) revertAll();
      var pg = (edits.pages || {})[pageKey] || {};
      applyLayout(pg.layout || []);
      applyOptional(pg.layout || []);
      var els = pg.els || {};
      szRules = [];
      Object.keys(els).forEach(function (p) {
        var el = resolve(p);
        if (el && el !== editingEl) applyEl(el, els[p]);
      });
      applyColors((edits.global || {}).colors);
      applyFonts((edits.global || {}).fonts);
      applyNav((edits.global || {}).nav);
      applySeo(pg.seo);
    } finally {
      szFlush();
      applying = false;
      if (observer) observe();
    }
    if (EDIT) sendSections();
  }

  /* ---------- keep applying while the page renders itself with JS ---------- */
  var observer = null, obsTimer, obsUntil = Date.now() + (EDIT ? 20000 : 8000);
  function observe() { if (Date.now() < obsUntil) observer.observe(document.documentElement, { childList: true, subtree: true }); }
  if (window.MutationObserver) {
    observer = new MutationObserver(function () {
      if (applying) return;
      clearTimeout(obsTimer);
      obsTimer = setTimeout(function () { applyAll(false); }, 80);
    });
  }

  /* ---------- boot ---------- */
  function domReady() {
    return document.readyState !== 'loading' ? Promise.resolve() : new Promise(function (r) { document.addEventListener('DOMContentLoaded', r); });
  }

  if (!EDIT) {
    Promise.all([
      fetch(new URL('edits.json', CMS_BASE).href, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
      domReady()
    ]).then(function (res) {
      if (res[0] && res[0].v === 1) edits = res[0];
      stampAll();
      applyAll(false);
      reveal();
      if (observer) observe();
    });
    return;
  }

  /* ================== EDIT MODE (inside the admin iframe) ================== */
  var ui = document.createElement('style');
  ui.id = 'cms-ui';
  ui.setAttribute('data-cms-ui', '');
  ui.textContent = '[data-cms-hover]{outline:2px dashed #B85150!important;outline-offset:2px;cursor:pointer!important}' +
    '[data-cms-sel]{outline:3px solid #B85150!important;outline-offset:2px;box-shadow:0 0 0 6px rgba(184,81,80,.18)!important}' +
    '[contenteditable]{outline:3px solid #47454D!important;outline-offset:2px;cursor:text!important}' +
    '[data-cms-hidden]{opacity:.28!important;outline:2px dashed #837D82!important;outline-offset:2px}' +
    '[data-cms-sel][data-cms-add]{cursor:grab!important}' +
    'iframe{pointer-events:none!important}';
  document.head.appendChild(ui);

  var hoverEl = null, selEl = null;

  function send(msg) { parent.postMessage(msg, ADMIN); }

  function caretNode(x, y) {
    var node = null;
    if (document.caretRangeFromPoint) { var r = document.caretRangeFromPoint(x, y); node = r && r.startContainer; }
    else if (document.caretPositionFromPoint) { var p = document.caretPositionFromPoint(x, y); node = p && p.offsetNode; }
    if (!node || node.nodeType !== 3 || !node.nodeValue.trim()) return null;
    var range = document.createRange(); range.selectNodeContents(node);
    var rects = range.getClientRects();
    for (var i = 0; i < rects.length; i++) {
      var q = rects[i];
      if (x >= q.left - 3 && x <= q.right + 3 && y >= q.top - 3 && y <= q.bottom + 3) return node;
    }
    return null;
  }

  function unitAt(ev) {
    var t = ev.target;
    if (!(t instanceof Element) || t.closest('[data-cms-ui]') || t === document.documentElement) return null;
    var node = caretNode(ev.clientX, ev.clientY);
    if (node) {
      var par = node.parentElement;
      if (isTextOnly(par)) return { kind: 'text', el: par };
      return { kind: 'node', el: par, idx: Array.prototype.indexOf.call(par.childNodes, node) };
    }
    var img = t.closest('img');
    if (img) return { kind: 'image', el: img };
    for (var e = t, i = 0; e && i < 4; e = e.parentElement, i++) {
      var bg = getComputedStyle(e).backgroundImage;
      if (bg && bg !== 'none' && /url\(/.test(bg)) return { kind: 'bg', el: e };
    }
    if (t.tagName !== 'BODY' && isTextOnly(t)) return { kind: 'text', el: t };
    return { kind: 'box', el: t };
  }

  function describe(u) {
    var el = u.el, cs = getComputedStyle(el), a = el.closest('a');
    var info = {
      kind: u.kind, key: pathOf(el), idx: u.idx, tag: el.tagName.toLowerCase(), page: pageKey,
      color: cssColorToHex(cs.color), bgc: cssColorToHex(cs.backgroundColor),
      font: (cs.fontFamily || '').split(',')[0].replace(/["']/g, '').trim(),
      fs: Math.round(parseFloat(cs.fontSize)) || 16, b: (parseInt(cs.fontWeight, 10) || 400) >= 600, i: cs.fontStyle === 'italic',
      u: /underline/.test(cs.textDecorationLine), st: /line-through/.test(cs.textDecorationLine),
      al: /^(left|right|center|justify)$/.test(cs.textAlign) ? cs.textAlign : 'right',
      canUp: !!visibleSibling(el, -1), canDown: !!visibleSibling(el, 1),
      clone: el.getAttribute(CID) || null, hidden: isHidden(el),
      disp: cs.display, cols: +el.getAttribute('data-cms-cols') || 0, gap: Math.round(parseFloat(cs.columnGap)) || 0, pad: Math.round(parseFloat(cs.paddingTop)) || 0,
      mb: Math.round(parseFloat(cs.marginBottom)) || 0, mh: Math.round(parseFloat(cs.minHeight)) || 0,
      w: el.parentElement && el.parentElement.clientWidth ? Math.min(100, Math.round(el.offsetWidth / el.parentElement.clientWidth * 100)) : 100,
      rad: Math.round(parseFloat(cs.borderTopLeftRadius)) || 0, bw: Math.round(parseFloat(cs.borderTopWidth)) || 0, bc: cssColorToHex(cs.borderTopColor),
      added: el.getAttribute('data-cms-add') || null, vid: el.getAttribute('data-cms-vid') || null,
      kids: +el.getAttribute('data-cms-cols') ? Array.prototype.filter.call(el.children, function (c) { return !c.closest('[data-cms-ui]') && !isHidden(c) && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE'; }).map(pathOf) : null
    };
    if (u.kind === 'text') info.text = getText(el);
    if (u.kind === 'node') info.text = el.childNodes[u.idx].nodeValue;
    if (u.kind === 'image') { info.src = el.getAttribute('src') || ''; info.alt = el.getAttribute('alt') || ''; info.currentSrc = el.currentSrc || el.src; }
    if (u.kind === 'bg') { var m = getComputedStyle(el).backgroundImage.match(/url\(["']?([^"')]+)/); info.currentSrc = m ? m[1] : ''; }
    if (a) { info.href = a.getAttribute('href') || ''; info.linkKey = pathOf(a); }
    return info;
  }

  // programmatic = selection requested by the editor (e.g. from the structure list), not a click on the page
  function select(u, programmatic) {
    if (selEl) selEl.removeAttribute('data-cms-sel');
    selEl = u ? u.el : null;
    if (selEl) selEl.setAttribute('data-cms-sel', '');
    send({ type: 'cms-select', unit: u ? describe(u) : null, programmatic: !!programmatic });
  }

  var editWs = '';
  /* Remember typed text locally at once, so the page's own re-apply of the (older) saved edits cannot flash the old text back while the editor syncs. */
  function localText(el, v) {
    var pgs = edits.pages = edits.pages || {}, pg = pgs[pageKey] = pgs[pageKey] || {}, els = pg.els = pg.els || {}, k = pathOf(el);
    els[k] = Object.assign({}, els[k], { t: v });
  }
  function stopEditing(commit) {
    if (!editingEl) return;
    var el = editingEl;
    el.style.whiteSpace = editWs;
    if (!el.getAttribute('style')) el.removeAttribute('style');
    el.removeAttribute('contenteditable');
    editingEl = null;
    if (commit) { var v = getText(el); localText(el, v); if (v.indexOf('\n') >= 0) setText(el, v); send({ type: 'cms-text', key: pathOf(el), value: v }); }   // typed line breaks become <br>
  }

  document.addEventListener('mouseover', function (e) {
    var u = unitAt(e);
    if (hoverEl) hoverEl.removeAttribute('data-cms-hover');
    hoverEl = u && u.el !== selEl ? u.el : null;
    if (hoverEl) hoverEl.setAttribute('data-cms-hover', '');
  }, true);

  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-cms-ui]')) return;
    if (editingEl && editingEl.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    stopEditing(true);
    select(unitAt(e));
  }, true);

  document.addEventListener('dblclick', function (e) {
    var u = unitAt(e);
    if (!u || u.kind !== 'text') return;
    e.preventDefault();
    select(u);
    startEditing(u);
  }, true);

  function startEditing(u) {
    editingEl = u.el;
    editWs = u.el.style.whiteSpace;
    u.el.style.whiteSpace = 'pre-wrap';                       // so a typed line break is visible while editing
    u.el.setAttribute('contenteditable', 'plaintext-only');
    if (u.el.contentEditable !== 'plaintext-only') u.el.setAttribute('contenteditable', 'true');
    u.el.focus();
    var r = document.createRange(); r.selectNodeContents(u.el);
    var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }

  /* Keyboard shortcuts: forwarded to the editor, which knows what the selection can do (Delete, Ctrl+D/C/V, Alt+arrows, Esc, Ctrl+Z/Y/S).
   * Enter on a selected text starts typing in it. Nothing is intercepted while typing in the page or in a field. */
  document.addEventListener('keydown', function (e) {
    if (editingEl || e.isComposing) return;
    if (e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    var k = e.key, mod = e.ctrlKey || e.metaKey, low = k.length === 1 ? k.toLowerCase() : k;
    if (k === 'Enter' && !mod && !e.altKey && selEl && kindOf(selEl) === 'text') { e.preventDefault(); e.stopImmediatePropagation(); startEditing({ kind: 'text', el: selEl }); return; }
    var always = mod && /^[szy]$/.test(low);
    var withSel = !!selEl && ((mod && /^[dcv]$/.test(low)) || k === 'Delete' || k === 'Backspace' || k === 'Escape' || (e.altKey && /^Arrow(Up|Down)$/.test(k)));
    if (!always && !withSel) return;
    e.preventDefault();
    send({ type: 'cms-key', key: low, ctrl: mod, shift: e.shiftKey, alt: e.altKey });
  }, true);

  document.addEventListener('input', function () {
    if (editingEl) { localText(editingEl, getText(editingEl)); send({ type: 'cms-text', key: pathOf(editingEl), value: getText(editingEl), live: true }); }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!editingEl) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); stopEditing(true); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!document.execCommand('insertLineBreak')) document.execCommand('insertText', false, '\n'); }   // Enter = new line; Esc / Ctrl+Enter / click away = done
  }, true);
  document.addEventListener('beforeinput', function (e) {      // phone keyboards: Enter arrives as an input event, not always as a keydown
    if (editingEl && e.inputType === 'insertParagraph') { e.preventDefault(); if (!document.execCommand('insertLineBreak')) document.execCommand('insertText', false, '\n'); }
  }, true);
  document.addEventListener('focusout', function (e) { if (editingEl && e.target === editingEl) stopEditing(true); }, true);
  document.addEventListener('submit', function (e) { e.preventDefault(); }, true);

  window.addEventListener('message', function (e) {
    if (e.origin !== ADMIN || e.source !== parent || !e.data) return;
    var d = e.data;
    if (d.type === 'cms-edits') {
      edits = d.edits && d.edits.v === 1 ? d.edits : edits;
      assets = d.assets || {};
      obsUntil = Date.now() + 20000;
      applyAll(true);
      if (selEl) send({ type: 'cms-select', unit: describeSelected(), refresh: true });
    } else if (d.type === 'cms-begin-edit') {
      if (selEl && kindOf(selEl) === 'text') startEditing({ kind: 'text', el: selEl });
    } else if (d.type === 'cms-deselect') {
      select(null);
    } else if (d.type === 'cms-select-key') {
      var t = resolve(String(d.key));
      if (t) { select({ kind: kindOf(t), el: t }, true); t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    } else if (d.type === 'cms-select-parent') {
      var par = selEl && selEl.parentElement;
      if (par && par !== document.body && par !== document.documentElement) select({ kind: kindOf(par), el: par }, true);
    } else if (d.type === 'cms-drag') {
      showDropLine(dropTarget(+d.x, +d.y)); edgeScroll(+d.y);
    } else if (d.type === 'cms-drag-end') {
      var dt = d.drop ? dropTarget(+d.x, +d.y) : null;
      showDropLine(null);
      send({ type: 'cms-drop-result', reqId: d.reqId, key: dt ? dt.key : null, before: dt ? dt.before : false });
    } else if (d.type === 'cms-outline') {
      send({ type: 'cms-outline-result', reqId: d.reqId, outline: outline() });
    } else if (d.type === 'cms-subtree-map') {
      send({ type: 'cms-subtree-map-result', reqId: d.reqId, pairs: subtreeMap(String(d.src), String(d.id)) });
    }
  });
  /* Drag & drop from the editor: the editor reports the pointer position over the page; we say where a new element would land (before/after a block) and draw a line there. */
  var dropLineEl = null;
  function dropTarget(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el || el.closest('[data-cms-ui]')) return null;
    var secs = listSections(), b;
    if (el === document.documentElement || el === document.body) {
      if (!secs.length) return null;
      var last = resolve(secs[secs.length - 1].key);
      return last ? { el: last, key: secs[secs.length - 1].key, before: false } : null;
    }
    b = blockOf(el);
    if (!b || b === document.body) return null;
    var r = b.getBoundingClientRect();
    return { el: b, key: pathOf(b), before: y < r.top + r.height / 2 };
  }
  /* while dragging near the top/bottom edge of the page the page scrolls by itself, so far-away places can be reached */
  var edgeTimer = null, edgeDy = 0;
  function edgeScroll(y) {
    edgeDy = y < 70 && y >= 0 ? -16 : (y > innerHeight - 70 && y <= innerHeight + 5 ? 16 : 0);
    if (edgeDy && !edgeTimer) edgeTimer = setInterval(function () { if (!edgeDy) { clearInterval(edgeTimer); edgeTimer = null; return; } window.scrollBy(0, edgeDy); }, 30);
    if (!edgeDy && edgeTimer) { clearInterval(edgeTimer); edgeTimer = null; }
  }
  function showDropLine(t) {
    if (!t) { if (dropLineEl) dropLineEl.style.display = 'none'; edgeScroll(-100); return; }
    if (!dropLineEl) {
      dropLineEl = document.createElement('div');
      dropLineEl.setAttribute('data-cms-ui', '');
      dropLineEl.style.cssText = 'position:fixed;height:4px;border-radius:2px;background:#ff7a1a;box-shadow:0 0 0 2px rgba(255,122,26,.25);z-index:2147483646;pointer-events:none';
      document.documentElement.appendChild(dropLineEl);
    }
    var r = t.el.getBoundingClientRect();
    dropLineEl.style.cssText += ';display:block;left:' + Math.max(0, r.left) + 'px;width:' + Math.max(40, Math.min(r.width, innerWidth - Math.max(0, r.left))) + 'px;top:' + ((t.before ? r.top : r.bottom) - 2) + 'px';
  }
  /* Moving an element that was added in the editor: press on it while it is selected and drag it to another place; it lands before/after the block under the pointer. */
  var mv = null, swallowClick = false;
  document.addEventListener('pointerdown', function (e) {
    if (e.button === 0 && selEl && e.target.closest && e.target.closest('[data-cms-drag]')) { mv = { x: e.clientX, y: e.clientY, on: false, any: true }; e.preventDefault(); return; }
    if (e.button !== 0 || editingEl || !selEl || !selEl.hasAttribute(CID) || !selEl.contains(e.target)) return;
    mv = { x: e.clientX, y: e.clientY, on: false };
  }, true);
  document.addEventListener('mousedown', function (e) {       // no text selection while dragging an added element
    if (e.button === 0 && !editingEl && selEl && selEl.hasAttribute(CID) && selEl.contains(e.target)) e.preventDefault();
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!mv) return;
    if (!mv.on) { if (Math.hypot(e.clientX - mv.x, e.clientY - mv.y) < 6) return; mv.on = true; }
    e.preventDefault();
    var t = dropTarget(e.clientX, e.clientY);
    mv.t = t && !selEl.contains(t.el) ? t : null;
    showDropLine(mv.t); edgeScroll(e.clientY);
  }, true);
  document.addEventListener('pointerup', function (e) {
    if (!mv) return;
    var m = mv; mv = null; showDropLine(null);
    if (!m.on) return;
    var t2 = dropTarget(e.clientX, e.clientY); m.t = t2 && !selEl.contains(t2.el) ? t2 : null;      // re-evaluated: the page may have scrolled meanwhile
    swallowClick = true; setTimeout(function () { swallowClick = false; }, 0);
    if (m.t && selEl) send(m.any ? { type: 'cms-move-el', key: pathOf(selEl), ref: m.t.key, before: m.t.before } : { type: 'cms-move-added', id: selEl.getAttribute(CID), key: m.t.key, before: m.t.before });
  }, true);
  document.addEventListener('click', function (e) { if (swallowClick) { e.preventDefault(); e.stopPropagation(); } }, true);
  var lastUnit = null;
  function kindOf(el) { return el.tagName === 'IMG' ? 'image' : (isTextOnly(el) ? 'text' : 'box'); }
  function describeSelected() {
    if (!selEl) return null;
    return lastUnit && lastUnit.el === selEl ? describe(lastUnit) : describe({ kind: kindOf(selEl), el: selEl });
  }

  // Top-level sections of the page (what the editor shows in its "Structure" list).
  function listSections() {
    var all = Array.prototype.slice.call(document.querySelectorAll('section, header, footer, nav'))
      .filter(function (el) { return !el.closest('[data-cms-ui]') && !isOptionalOff(el); });
    return all.filter(function (el) { return !all.some(function (o) { return o !== el && o.contains(el); }); }).map(function (el) {
      var h = el.querySelector('h1,h2,h3');
      var NAMES = { nav: 'תפריט עליון', footer: 'תחתית האתר', header: 'ראש הדף', section: 'קטע' };
      var label = (h && getText(h)) || el.getAttribute('aria-label') || NAMES[el.tagName.toLowerCase()] || el.tagName.toLowerCase();
      return { key: pathOf(el), label: label.slice(0, 48), tag: el.tagName.toLowerCase(), clone: el.getAttribute(CID) || null,
        hidden: isHidden(el), up: !!visibleSibling(el, -1), down: !!visibleSibling(el, 1) };
    });
  }
  function listOptional() {
    return Array.prototype.map.call(document.querySelectorAll('[data-cms-optional]'), function (el) {
      return { key: pathOf(el), label: String(el.getAttribute('data-cms-optional') || 'קטע').slice(0, 48), shown: shownOptional.indexOf(el) >= 0 };
    });
  }
  // texts that still carry the "replace me" marker and were never edited, inside visible sections
  function todoCount() {
    var els = ((edits.pages || {})[pageKey] || {}).els || {};
    return Array.prototype.filter.call(document.querySelectorAll('[data-cms-todo]'), function (el) {
      if (el.closest('[data-cms-optional]') && isOptionalOff(el.closest('[data-cms-optional]'))) return false;
      var e = els[pathOf(el)];
      return !(e && (e.t != null || e.n || e.src));
    }).length;
  }
  // A compact description of the page for the editor's chat: what can be edited and how the site's own sections look.
  function outline() {
    var els = [], seen = 0;
    var all = document.body.querySelectorAll('h1,h2,h3,h4,h5,p,li,a,button,span,blockquote,figcaption,small,td,th,label,summary');
    Array.prototype.forEach.call(all, function (el) {
      if (els.length >= 150 || el.closest('[data-cms-ui],nav script,script,style,svg') || !isTextOnly(el)) return;
      var t = getText(el).replace(/\s+/g, ' ').trim();
      if (!t || !el.offsetWidth && !el.offsetHeight) return;
      var cs = getComputedStyle(el);
      els.push({ key: pathOf(el), tag: el.tagName.toLowerCase(), text: t.slice(0, 90), fs: Math.round(parseFloat(cs.fontSize)) || 0, b: (parseInt(cs.fontWeight, 10) || 400) >= 600 });
    });
    function compact(el) {
      var c = el.cloneNode(true);
      Array.prototype.forEach.call(c.querySelectorAll('script,style,svg,img,picture,video,iframe,noscript'), function (n) { n.parentNode.removeChild(n); });
      [c].concat(Array.prototype.slice.call(c.querySelectorAll('*'))).forEach(function (n) {
        Array.prototype.slice.call(n.attributes).forEach(function (a) { if (!/^(class|style|dir|lang|href)$/.test(a.name)) n.removeAttribute(a.name); });
      });
      return c.outerHTML.replace(/\s+/g, ' ').replace(/> </g, '><');
    }
    var secs = listSections().filter(function (x) { return x.tag === 'section'; }).map(function (x) { return resolve(x.key); }).filter(Boolean);
    var samples = secs.map(compact).filter(function (h) { return h.length > 80; }).sort(function (a, b) { return Math.abs(a.length - 1800) - Math.abs(b.length - 1800); }).slice(0, 2).map(function (h) { return h.slice(0, 3500); });
    return { elements: els, samples: samples };
  }
  var sectionsTimer;
  function sendSections() { clearTimeout(sectionsTimer); sectionsTimer = setTimeout(function () { send({ type: 'cms-sections', sections: listSections(), optional: listOptional(), todo: todoCount() }); }, 30); }

  // Pairs [original key, clone key] for a duplicated block, so the editor can copy existing edits to the copy.
  function subtreeMap(srcKey, id) {
    var a = resolve(srcKey), b = resolve('@' + id), pairs = [];
    (function walk(x, y) {
      if (!x || !y) return;
      pairs.push([pathOf(x), pathOf(y)]);
      for (var i = 0; i < x.children.length && i < y.children.length; i++) walk(x.children[i], y.children[i]);
    })(a, b);
    return pairs;
  }
  var origSelect = select;
  select = function (u, programmatic) { lastUnit = u; origSelect(u, programmatic); };

  /* ---------- floating toolbar on the selected element: drag handle, duplicate, up, down, delete ---------- */
  var tb = null;
  function toolbar() {
    if (tb) return tb;
    tb = document.createElement('div');
    tb.setAttribute('data-cms-ui', '');
    tb.style.cssText = 'position:fixed;z-index:2147483645;display:none;gap:2px;padding:3px;background:#2b2b2b;border-radius:9px;box-shadow:0 4px 14px rgba(0,0,0,.35);font:600 14px/1 system-ui,Arial;direction:rtl;user-select:none';
    [['drag', '✥', 'גרירה למקום אחר בסדר הדף'], ['free', '✣', 'הזזה חופשית: גררו לכל מקום (האלמנט נשאר במקומו בקוד)'], ['dup', '⎘', 'שכפול האלמנט'], ['up', '↑', 'הזזה למעלה'], ['down', '↓', 'הזזה למטה'], ['del', '🗑', 'מחיקה']].forEach(function (b) {
      var x = document.createElement('button');
      x.type = 'button'; x.textContent = b[1]; x.title = b[2]; x.setAttribute('aria-label', b[2]); x.setAttribute('data-act', b[0]);
      x.style.cssText = 'all:unset;box-sizing:border-box;width:30px;height:28px;display:grid;place-items:center;color:#fff;border-radius:6px;cursor:' + (b[0] === 'drag' ? 'grab' : 'pointer');
      if (b[0] === 'drag') x.setAttribute('data-cms-drag', '');
      if (b[0] === 'free') { x.setAttribute('data-cms-free', ''); x.style.cursor = 'move'; }
      x.addEventListener('mouseenter', function () { x.style.background = '#B85150'; });
      x.addEventListener('mouseleave', function () { x.style.background = ''; });
      x.addEventListener('mousedown', function (e) { e.preventDefault(); });
      if (b[0] !== 'drag' && b[0] !== 'free') x.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); send({ type: 'cms-action', action: b[0] }); });
      tb.appendChild(x);
    });
    document.documentElement.appendChild(tb);
    return tb;
  }
  function placeToolbar() {
    var t = toolbar();
    if (!selEl || editingEl || !selEl.isConnected || !(selEl.offsetWidth || selEl.offsetHeight)) { t.style.display = 'none'; return; }
    var r = selEl.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) { t.style.display = 'none'; return; }
    t.style.display = 'flex';
    var w = t.offsetWidth || 160, top = r.top - 38 >= 4 ? r.top - 38 : Math.min(innerHeight - 36, r.bottom + 6);
    t.style.top = top + 'px';
    t.style.left = Math.max(4, Math.min(innerWidth - w - 4, r.right - w)) + 'px';
  }
  setInterval(placeToolbar, 100);

  /* ---------- free move: drag the ✣ handle to shift the selected element anywhere; the value is stored relative to a 1200px-wide screen ---------- */
  var fm = null;
  function specOfSel() { var pg = (edits.pages || {})[pageKey] || {}; return ((pg.els || {})[pathOf(selEl)]) || {}; }
  document.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || !selEl || !e.target.closest || !e.target.closest('[data-cms-free]')) return;
    var sp = specOfSel();
    fm = { x: e.clientX, y: e.clientY, dx0: sp.dx || 0, dy0: sp.dy || 0, dx: sp.dx || 0, dy: sp.dy || 0, on: false };
    e.preventDefault();
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!fm) return;
    if (!fm.on && Math.hypot(e.clientX - fm.x, e.clientY - fm.y) < 4) return;
    fm.on = true; e.preventDefault();
    var k = 1200 / Math.max(320, innerWidth), clamp = function (v) { return Math.max(-1200, Math.min(1200, Math.round(v))); };
    fm.dx = clamp(fm.dx0 + (e.clientX - fm.x) * k); fm.dy = clamp(fm.dy0 + (e.clientY - fm.y) * k);
    setStyle(selEl, 'translate', 'calc(' + fm.dx + ' * 100vw / 1200) calc(' + fm.dy + ' * 100vw / 1200)');
    placeToolbar();
  }, true);
  document.addEventListener('pointerup', function () {
    if (!fm) return;
    var m = fm; fm = null;
    if (m.on && selEl) { swallowClick = true; setTimeout(function () { swallowClick = false; }, 0); send({ type: 'cms-free-move', key: pathOf(selEl), dx: m.dx, dy: m.dy }); }
  }, true);

  /* ---------- columns: drag the dividers between the columns of the selected row to resize them ---------- */
  var colBars = [], colDrag = null;
  function colLayout() {
    if (!selEl || editingEl || !selEl.isConnected || !+selEl.getAttribute('data-cms-cols') || innerWidth <= 720) return null;
    var kids = Array.prototype.filter.call(selEl.children, function (c) { return !c.hasAttribute('data-cms-ui') && c.offsetWidth && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE'; });
    if (kids.length < 2) return null;
    var top0 = kids[0].getBoundingClientRect().top, row = kids.filter(function (c) { return Math.abs(c.getBoundingClientRect().top - top0) < 8; });
    if (row.length < 2 || row.length !== +selEl.getAttribute('data-cms-cols')) return null;
    return row.map(function (c) { var r = c.getBoundingClientRect(); return { el: c, r: r }; }).sort(function (a, b) { return a.r.left - b.r.left; });
  }
  function placeColBars() {
    var cl = colLayout();
    if (!cl) { colBars.forEach(function (b) { b.style.display = 'none'; }); return; }
    for (var i = 0; i < cl.length - 1; i++) {
      var bar = colBars[i];
      if (!bar) {
        bar = colBars[i] = document.createElement('div');
        bar.setAttribute('data-cms-ui', ''); bar.setAttribute('data-cms-colbar', String(i)); bar.title = 'גררו כדי לשנות את רוחב העמודות';
        bar.style.cssText = 'position:fixed;z-index:2147483644;width:14px;margin-left:-7px;cursor:col-resize;display:flex;align-items:center;justify-content:center;touch-action:none';
        bar.innerHTML = '<span style="width:4px;height:44px;max-height:80%;border-radius:3px;background:#B85150;box-shadow:0 0 0 2px #fff"></span>';
        document.documentElement.appendChild(bar);
      }
      var a = cl[i].r, b2 = cl[i + 1].r, top = Math.min(a.top, b2.top), bottom = Math.max(a.bottom, b2.bottom);
      bar.style.display = 'flex'; bar.style.left = ((a.right + b2.left) / 2) + 'px'; bar.style.top = top + 'px'; bar.style.height = Math.max(40, bottom - top) + 'px';
    }
    for (var j = cl.length - 1; j < colBars.length; j++) colBars[j].style.display = 'none';
  }
  setInterval(placeColBars, 100);
  document.addEventListener('pointerdown', function (e) {
    var bar = e.target.closest && e.target.closest('[data-cms-colbar]');
    if (e.button !== 0 || !bar) return;
    var cl = colLayout(); if (!cl) return;
    var i = +bar.getAttribute('data-cms-colbar'), total = cl.reduce(function (s, c) { return s + c.r.width; }, 0);
    colDrag = { i: i, x: e.clientX, cols: cl, total: total, w: cl.map(function (c) { return c.r.width; }), pcts: null };
    e.preventDefault();
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!colDrag) return;
    e.preventDefault();
    var d = colDrag, min = d.total * 0.08, dx = e.clientX - d.x, w = d.w.slice();
    dx = Math.max(-(w[d.i] - min), Math.min(w[d.i + 1] - min, dx));
    w[d.i] += dx; w[d.i + 1] -= dx;
    var pct = w.map(function (x) { return Math.round(x / d.total * 100); });
    pct[pct.length - 1] += 100 - pct.reduce(function (s, x) { return s + x; }, 0);       // whole percentages that add up to 100
    d.pcts = pct;
    var byDom = d.cols.map(function (c, k) { return { idx: Array.prototype.indexOf.call(selEl.children, c.el), p: pct[k] }; }).sort(function (x, y) { return x.idx - y.idx; }).map(function (x) { return x.p; });
    d.colw = byDom.join(':');
    ensureColsStyle(); snapAttr(selEl, 'data-cms-cw'); selEl.setAttribute('data-cms-cw', '1');
    setStyle(selEl, '--cms-cw', byDom.map(function (n) { return 'minmax(0,' + n + 'fr)'; }).join(' '));
    placeColBars(); placeToolbar();
  }, true);
  document.addEventListener('pointerup', function () {
    if (!colDrag) return;
    var d = colDrag; colDrag = null;
    if (d.colw && selEl) { swallowClick = true; setTimeout(function () { swallowClick = false; }, 0); send({ type: 'cms-col-widths', key: pathOf(selEl), colw: d.colw }); }
  }, true);
  var origSelect2 = select;
  select = function (u, programmatic) { origSelect2(u, programmatic); placeToolbar(); };      // hide / move it at once, not at the next tick

  domReady().then(function () {
    stampAll();
    palette = scanPalette();
    var h1 = document.querySelector('h1,h2');
    send({
      type: 'cms-ready', page: pageKey, title: (document.title || '').slice(0, 80), nav: navItems(), palette: palette, version: KIT_VERSION, sections: listSections(), optional: listOptional(), todo: todoCount(),
      fonts: {
        heading: h1 ? getComputedStyle(h1).fontFamily.split(',')[0].replace(/["']/g, '').trim() : '',
        body: getComputedStyle(document.body).fontFamily.split(',')[0].replace(/["']/g, '').trim()
      }
    });
  });
})();
