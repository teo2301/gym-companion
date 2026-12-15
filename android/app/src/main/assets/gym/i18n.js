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
/** A translation when there is one, else the given text: for names that also exist outside lang/ (muscle names). */
function tOr(key, fallback, vars) { return (dicts.en && has(dicts.en, key)) || (dicts[cur] && has(dicts[cur], key)) ? t(key, vars) : fallback; }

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

/* ---------- phrases: English text built elsewhere, shown translated
 * The coach lines come from the workout engine (gymcore.js) and from the private server (gym_api.py), which must
 * agree word for word, and some are stored with the workout. So they stay English at the source and are
 * translated here, on screen: the text is split at " · ", each piece (or run of pieces) is matched against the
 * English templates under a key prefix ("coach."), and the values found are put into the same key in the current
 * language. Numbers in values follow the locale (2.5 kg -> 2,5 kg). A piece with no template stays English and
 * is remembered in I18n.missed (the tests run the engine through every rule and require it to stay empty). */
var pats = {}, missed = {};
function rxEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
/** A template -> its variants as [{re: source, names: [arg per capture group]}] (plural branches expanded). */
function variants(tree) {
  var out = [{re: '', names: [], lit: 0}];
  tree.forEach(function (n) {
    var add2;
    if (typeof n === 'string') add2 = [{re: rxEsc(n), names: [], lit: n.length}];
    else if (n.hash) add2 = [{re: '(\\d+(?:\\.\\d+)?)', names: ['#'], lit: 0}];
    else if (!n.k || n.k === 'number') add2 = [{re: '((?:(?! \u00b7 ).)+?)', names: [n.v], lit: 0}];   // a value never spans a " · "
    else if (n.k === 'plural') {
      add2 = [];
      Object.keys(n.o).forEach(function (sel) {
        variants(n.o[sel]).forEach(function (v) {
          var fixed = /^=\d+$/.test(sel);
          add2.push({re: v.re, lit: v.lit, names: v.names.map(function (x) { return x === '#' ? n.v : x; }), eq: fixed ? Number(sel.slice(1)) : null, pv: n.v});
        });
      });
    } else throw new Error('phrase templates support {x} and plural only');
    var next = [];
    out.forEach(function (a) { add2.forEach(function (b) {
      next.push({re: a.re + b.re, lit: a.lit + b.lit, names: a.names.concat(b.names), fix: (a.fix || []).concat(b.eq != null ? [[b.pv, b.eq]] : [])});
    }); });
    out = next;
  });
  return out;
}
function patterns(prefix) {
  if (pats[prefix]) return pats[prefix];
  var en = dicts.en || {}, list2 = [];
  Object.keys(en).forEach(function (k) {
    if (k.indexOf(prefix) !== 0) return;
    variants(parse(en[k])).forEach(function (v) {
      list2.push({key: k, rx: new RegExp('^' + v.re + '$', 'i'), names: v.names, fix: v.fix, weight: v.lit});
    });
  });
  list2.sort(function (a, b) { return b.weight - a.weight; });   // the most literal text first: "+1 rep at {w}" before "+{w}"
  return (pats[prefix] = list2);
}
function value(s) {
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  var m = /^(-?\d+(?:\.\d+)?)( ?[a-z%]+)$/i.exec(s);          // "2.5 kg", "30 s"
  return m ? fmtNum(Number(m[1])) + m[2].replace(' ', '\u00a0') : s;   // and never split "20,5 kg" over two lines
}
function matchPiece(text, prefix, map) {
  var p = patterns(prefix), i, m, args, j;
  for (i = 0; i < p.length; i++) {
    if (!(m = p[i].rx.exec(text))) continue;
    args = {};
    for (j = 0; j < p[i].names.length; j++) args[p[i].names[j]] = map ? map(value(m[j + 1]), p[i].names[j]) : value(m[j + 1]);
    (p[i].fix || []).forEach(function (f) { args[f[0]] = f[1]; });
    return {key: p[i].key, args: args};
  }
  return null;
}
/** map(value, argName): optional, to translate values too (a muscle named inside a coach line). */
function tx(text, prefix, map) {
  if (text == null || text === '') return text;
  text = String(text);
  if (cur === 'en') return text;
  var parts = text.split(' · '), out = [], i = 0, j, hit;
  while (i < parts.length) {
    hit = null;
    for (j = parts.length; j > i && !hit; j--) {
      var piece = parts.slice(i, j).join(' · '), mm = matchPiece(piece, prefix, map);
      if (mm) { hit = t(mm.key, mm.args); if (/^[A-Z]/.test(piece)) hit = hit.charAt(0).toUpperCase() + hit.slice(1); i = j; }
    }
    if (!hit) { missed[prefix + parts[i]] = 1; hit = parts[i]; i++; }
    out.push(hit);
  }
  return out.join(' · ');
}

/* ---------- exercise names: stored and synced in English (the key), shown in the language.
 * exn.<movement> + eqp.<equipment>: "Bench Press (Dumbbell)" -> exn.bench_press + eqp.dumbbell -> "Panca piana (manubri)".
 * The whole name is tried first (exn.<full name>) for the odd one that doesn't split. Unknown parts stay as typed, so
 * custom exercises and names imported from other apps keep working. */
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
var exCache = {};
function exName(name) {
  if (name == null || cur === 'en') return name;
  name = String(name);
  var ck = cur + '\u0000' + name;
  if (has(exCache, ck)) return exCache[ck];
  var d = dicts[cur] || {}, out = name, m;
  if (has(d, 'exn.' + slug(name))) out = t('exn.' + slug(name));
  else if ((m = /^(.*) \((.*)\)$/.exec(name))) {
    var b = has(d, 'exn.' + slug(m[1])) ? t('exn.' + slug(m[1])) : m[1];
    var q = has(d, 'eqp.' + slug(m[2])) ? t('eqp.' + slug(m[2])) : m[2];
    out = b + ' (' + q + ')';
  }
  return (exCache[ck] = out);
}
/** Does an exercise match a search? Its English name or its name in the current language. */
function exMatch(name, q) {
  q = String(q || '').toLowerCase();
  return String(name).toLowerCase().indexOf(q) >= 0 || String(exName(name)).toLowerCase().indexOf(q) >= 0;
}

function add(id, dict) { dicts[id] = dict || {}; cache = {}; pats = {}; exCache = {}; }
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
  t: t, h: h, exists: exists, tOr: tOr, apply: apply, add: add,
  num: fmtNum, date: date, time: time, list: list, tx: tx, exName: exName, exMatch: exMatch, missed: function () { return Object.keys(missed); },
  lang: function () { return cur; }, pref: function () { return pref; }, setLang: setLang, use: use,
  locale: locale, langs: function () { return LANGS.slice(); }, detect: detect, parse: parse,
  dict: function (id) { return dicts[id || cur] || {}; }
};
})(typeof window !== 'undefined' ? window : this);
