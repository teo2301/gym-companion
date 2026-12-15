/* Sollevo translations (phase 1: English + Italian).
 *
 * Messages live in lang/<code>.json (flat keys, ICU MessageFormat), a standard format any translation tool can read
 * and write. tools/i18n_tool.js packs them into lang.js (I18n.add calls) so the app loads them synchronously,
 * offline, from a plain <script> on every platform (PWA, Android assets, private server).
 *
 *   I18n.t('home.hello', {name: 'Ana'})       plain text (put it in textContent)
 *   I18n.h('help.units', {unit: '<x>'})        HTML: the message may hold <b>/<i>/<br>, every value is escaped
 *   I18n.num(2.5) -> "2.5" / "2,5"           I18n.date(d, {day: 'numeric', month: 'short'})
 *   I18n.apply(root)                          fills [data-i18n], [data-i18n-html] and [data-i18n-attr]
 *
 * ICU subset: {name}, {n, plural, =0 {…} one {# set} other {# sets}}, {x, select, a {…} other {…}}, '' for a
 * literal apostrophe and '{…}' to quote braces. A lone apostrophe (l'esercizio) stays as it is, the way ICU's
 * default apostrophe mode treats it.
 *
 * Language: Settings → Language ('auto' | 'en' | 'it'), kept in localStorage so the very first paint is already
 * translated, and mirrored into the Store ('lang') so backups carry it. A missing key falls back to English,
 * then to the key itself, and is reported once on the console.
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';

var LANGS = [{id: 'en', name: 'English', locale: 'en-GB'}, {id: 'it', name: 'Italiano', locale: 'it-IT'}];
var LS_KEY = 'sollevoLang';
var dicts = {}, cur = 'en', pref = 'auto', warned = {}, cache = {};

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function known(id) { return LANGS.some(function (l) { return l.id === id; }); }
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }

/** The best supported language for the browser's own list ("it-CH" -> it), English otherwise. */
function detect(list) {
  list = list || (g.navigator && (g.navigator.languages || [g.navigator.language])) || [];
  for (var i = 0; i < list.length; i++) {
    var base = String(list[i] || '').toLowerCase().split(/[-_]/)[0];
    if (known(base)) return base;
  }
  return 'en';
}
function readPref() {
  try { var v = g.localStorage && g.localStorage.getItem(LS_KEY); return v && (v === 'auto' || known(v)) ? v : 'auto'; }
  catch (e) { return 'auto'; }
}

/* ---------- ICU subset parser: message -> tree, cached per string */

// Node kinds: string | {v: name} | {v: name, k: 'plural'|'select', off: n, o: {sel: tree}} | {hash: true}
function parse(src) {
  var pos = 0;
  function msg(inPlural) {
    var out = [], text = '';
    function flush() { if (text) { out.push(text); text = ''; } }
    while (pos < src.length) {
      var c = src.charAt(pos);
      if (c === "'") {
        var nx = src.charAt(pos + 1);
        if (nx === "'") { text += "'"; pos += 2; continue; }
        if (nx === '{' || nx === '}' || (inPlural && nx === '#')) {   // quoted run up to the next lone '
          pos++;
          while (pos < src.length) {
            if (src.charAt(pos) === "'") {
              if (src.charAt(pos + 1) === "'") { text += "'"; pos += 2; continue; }
              pos++; break;
            }
            text += src.charAt(pos++);
          }
          continue;
        }
        text += c; pos++; continue;
      }
      if (c === '}') break;
      if (c === '#' && inPlural) { flush(); out.push({hash: true}); pos++; continue; }
      if (c === '{') { flush(); pos++; out.push(arg()); continue; }
      text += c; pos++;
    }
    flush();
    return out;
  }
  function ws() { while (/\s/.test(src.charAt(pos))) pos++; }
  function word() { ws(); var s = pos; while (pos < src.length && !/[\s,{}]/.test(src.charAt(pos))) pos++; return src.slice(s, pos); }
  function arg() {
    var name = word(); ws();
    if (src.charAt(pos) === '}') { pos++; return {v: name}; }
    if (src.charAt(pos) !== ',') throw new Error('bad argument ' + name);
    pos++;
    var kind = word(); ws();
    if (src.charAt(pos) === '}') { pos++; return {v: name, k: kind}; }    // {n, number}: formatted as a number
    if (src.charAt(pos) !== ',') throw new Error('bad ' + kind + ' in ' + name);
    pos++;
    var node = {v: name, k: kind, off: 0, o: {}};
    for (;;) {
      ws();
      if (src.charAt(pos) === '}') { pos++; break; }
      var sel = word();
      if (!sel) throw new Error('unterminated ' + kind + ' in ' + name);
      if (/^offset:/.test(sel)) { node.off = Number(sel.slice(7)) || 0; continue; }
      ws();
      if (src.charAt(pos) !== '{') throw new Error('missing {…} after ' + sel);
      pos++;
      node.o[sel] = msg(kind === 'plural' || kind === 'selectordinal');
      if (src.charAt(pos) !== '}') throw new Error('unterminated option ' + sel);
      pos++;
    }
    if (!has(node.o, 'other')) throw new Error(kind + ' ' + name + ' needs an other {…}');
    return node;
  }
  var tree = msg(false);
  if (pos < src.length) throw new Error('unexpected } at ' + pos);
  return tree;
}
function compiled(s) {
  if (!has(cache, s)) { try { cache[s] = parse(s); } catch (e) { cache[s] = [s]; warn('parse', s + ' (' + e.message + ')'); } }
  return cache[s];
}

var prCache = {};
function pluralCat(n, ord) {
  var k = cur + (ord ? ':o' : '');
  try { if (!prCache[k]) prCache[k] = new Intl.PluralRules(locale(), ord ? {type: 'ordinal'} : {}); return prCache[k].select(n); }
  catch (e) { return n === 1 ? 'one' : 'other'; }
}
function render(tree, vars, html, hashVal) {
  var out = '', i, n;
  for (i = 0; i < tree.length; i++) {
    n = tree[i];
    if (typeof n === 'string') out += n;
    else if (n.hash) out += fmtNum(hashVal);
    else if (!n.k || n.k === 'number') {
      var v = vars && has(vars, n.v) ? vars[n.v] : '{' + n.v + '}';
      v = typeof v === 'number' ? fmtNum(v) : String(v == null ? '' : v);
      out += html ? esc(v) : v;
    } else if (n.k === 'plural' || n.k === 'selectordinal') {
      var x = Number(vars && vars[n.v]) || 0, val = x - n.off;
      var opt = n.o['=' + x] || n.o[pluralCat(val, n.k === 'selectordinal')] || n.o.other;
      out += render(opt, vars, html, val);
    } else {
      var s = vars && has(vars, n.v) ? String(vars[n.v]) : 'other';
      out += render(n.o[s] || n.o.other, vars, html, hashVal);
    }
  }
  return out;
}

function warn(kind, key) {
  if (warned[kind + key]) return;
  warned[kind + key] = 1;
  if (g.console && console.warn) console.warn('i18n ' + kind + ': ' + key);
}
function raw(key) {
  var d = dicts[cur];
  if (d && has(d, key)) return d[key];
  if (dicts.en && has(dicts.en, key)) { if (cur !== 'en') warn('missing ' + cur, key); return dicts.en[key]; }
  warn('missing', key);
  return null;
}

/* ---------- public API */

function t(key, vars) { var s = raw(key); return s == null ? key : render(compiled(s), vars, false); }
function h(key, vars) { var s = raw(key); return s == null ? esc(key) : render(compiled(s), vars, true); }
function exists(key) { return raw(key) != null; }

function locale() { for (var i = 0; i < LANGS.length; i++) if (LANGS[i].id === cur) return LANGS[i].locale; return 'en-GB'; }
function fmtNum(n, opts) {
  if (typeof n !== 'number' || !isFinite(n)) return String(n);
  try { return n.toLocaleString(locale(), opts || {maximumFractionDigits: 2}); } catch (e) { return String(n); }
}
function date(d, opts) {
  if (!(d instanceof Date)) d = new Date(d);
  try { return d.toLocaleDateString(locale(), opts); } catch (e) { return d.toDateString(); }
}
function time(d, opts) {
  if (!(d instanceof Date)) d = new Date(d);
  try { return d.toLocaleTimeString(locale(), opts || {hour: '2-digit', minute: '2-digit', hour12: false}); } catch (e) { return ''; }
}
/** Locale-aware list: ["a","b","c"] -> "a, b and c" / "a, b e c". */
function list(a) {
  try { return new Intl.ListFormat(locale(), {style: 'long', type: 'conjunction'}).format(a); }
  catch (e) { return a.join(', '); }
}

/** Fill static markup: data-i18n (text), data-i18n-html (trusted message HTML), data-i18n-attr="aria-label:key;placeholder:key". */
function apply(root) {
  root = root || g.document;
  if (!root || !root.querySelectorAll) return;
  var els = root.querySelectorAll('[data-i18n],[data-i18n-html],[data-i18n-attr]'), i, el, k;
  for (i = 0; i < els.length; i++) {
    el = els[i];
    if ((k = el.getAttribute('data-i18n')) && exists(k)) el.textContent = t(k);
    if ((k = el.getAttribute('data-i18n-html')) && exists(k)) el.innerHTML = raw(k) == null ? '' : h(k);
    if ((k = el.getAttribute('data-i18n-attr'))) {
      k.split(';').forEach(function (pair) {
        var p = pair.split(':'), a = (p[0] || '').trim(), key = (p[1] || '').trim();
        if (a && key && exists(key)) el.setAttribute(a, t(key));
      });
    }
  }
}

function add(id, dict) { dicts[id] = dict || {}; cache = {}; }
function setLang(p) {
  pref = p === 'auto' || known(p) ? p : 'auto';
  try { if (g.localStorage) g.localStorage.setItem(LS_KEY, pref); } catch (e) {}
  use(pref === 'auto' ? detect() : pref);
  return cur;
}
function use(id) {
  cur = known(id) ? id : 'en';
  prCache = {};
  if (g.document && g.document.documentElement) g.document.documentElement.lang = cur;
}

pref = readPref();
use(pref === 'auto' ? detect() : pref);

g.I18n = {
  t: t, h: h, exists: exists, apply: apply, add: add,
  num: fmtNum, date: date, time: time, list: list,
  lang: function () { return cur; }, pref: function () { return pref; }, setLang: setLang, use: use,
  locale: locale, langs: function () { return LANGS.slice(); }, detect: detect, parse: parse,
  dict: function (id) { return dicts[id || cur] || {}; }
};
})(typeof window !== 'undefined' ? window : this);
