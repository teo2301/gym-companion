/* Sollevo injury / sore flags (phase H). Facts only: nothing here diagnoses anything, and the
 * routines are never changed — a flag only changes what the app suggests next.
 *
 * Stored (Store key `injuries`): [{muscle, level: 'sore'|'injured', since, note, asked}]
 *   sore     clears itself after 3 days
 *   injured  stays until it is cleared
 *
 * Pure maths (no DOM, no Store):  Injury.list(raw, now)   -> active flags, derived fields
 *                                 Injury.map(raw, now)    -> {muscle: flag}
 *                                 Injury.mark/keep/clear  -> a new stored array
 *                                 Injury.rankSwaps(names, raw, now, primaryOf)
 * Draw:  Injury.renderLine(el, flags, now)   the weekly "still sore?" line on Home
 *        Injury.hatch(el, raw, now)         the hatched overlay on the body map
 *        Injury.sheet(muscle)               Mark sore / Mark injured / Still / Clear
 * Home wiring: Injury.start() / Injury.refresh() read Store and redraw.
 */
(function (global) {
'use strict';

var DAY = 86400000, SORE_DAYS = 3, ASK_DAYS = 7, NOTE_MAX = 120;
var NS = 'http://www.w3.org/2000/svg';

var state = {raw: [], flags: [], loaded: false};

function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function core() { return global.GymCore; }
function muscles() { var c = core(); return (c && c.MUSCLES) || {}; }
function muscleName(m) { var M = muscles(), en = String(M[m] || m); return global.I18n ? global.I18n.tOr('muscle.' + m, en) : en; }
function isValid(m) { return !!has(muscles(), m); }
function byName(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
  });
}
function nowMs(now) { return now == null ? Date.now() : num(now, Date.now()); }
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }
function age(days) { return T('injm.age', {n: Math.max(0, days)}); }

/* ---------- pure: one stored row -> {muscle, level, since, note, asked} (or null) ---------- */
function entry(x, now) {
  if (!x || typeof x !== 'object' || !isValid(x.muscle)) return null;
  var since = num(x.since, 0);
  if (!since || since > now) since = now;            // a missing or future date must never look expired
  return {
    muscle: x.muscle,
    level: x.level === 'injured' ? 'injured' : 'sore',
    since: since,
    note: x.note ? String(x.note).slice(0, NOTE_MAX) : '',
    asked: Math.max(0, num(x.asked, 0))
  };
}
function expired(e, now) { return e.level === 'sore' && now - e.since >= SORE_DAYS * DAY; }

/* Active flags: one row per muscle, sore self-cleared, sorted by name. Adds name/days/asks for drawing. */
function list(raw, now) {
  var nowMs_ = nowMs(now), src = asArray(raw), seen = {}, out = [], i, e;
  for (i = 0; i < src.length; i++) {
    e = entry(src[i], nowMs_);
    if (!e || seen[e.muscle]) continue;
    seen[e.muscle] = 1;
    if (expired(e, nowMs_)) continue;
    e.name = muscleName(e.muscle);
    e.days = Math.max(0, Math.floor((nowMs_ - e.since) / DAY));
    e.asks = e.days > 0 && !(e.asked && nowMs_ - e.asked < ASK_DAYS * DAY);   // the question, about once a week
    out.push(e);
  }
  out.sort(byName);
  return out;
}
/* What is worth writing back: unknown muscles and expired sore flags are dropped. */
function stored(raw, now) {
  return list(raw, now).map(function (e) {
    return {muscle: e.muscle, level: e.level, since: e.since, note: e.note, asked: e.asked};
  });
}
function map(raw, now) {
  var flags = list(raw, now), out = {}, i;
  for (i = 0; i < flags.length; i++) out[flags[i].muscle] = flags[i];
  return out;
}

/* The first primary muscle that carries a flag, or null (the live-workout chip). */
function chipFor(primary, raw, now) {
  var m = map(arguments.length > 1 && raw !== undefined ? raw : state.raw, now), p = asArray(primary), i;
  for (i = 0; i < p.length; i++) if (has(m, p[i])) return p[i];
  return null;
}

/* ---------- pure: changes ---------- */
function pick2(raw, now, muscle) {          // the current row for one muscle (post-expiry)
  var flags = list(raw, now), i;
  for (i = 0; i < flags.length; i++) if (flags[i].muscle === muscle) return flags[i];
  return null;
}
function mark(raw, muscle, level, now, note) {
  var t = nowMs(now);
  if (!isValid(muscle)) return stored(raw, t);
  var prev = pick2(raw, t, muscle);
  var out = stored(raw, t).filter(function (e) { return e.muscle !== muscle; });
  if (level === 'sore' || level === 'injured') {
    out.push({muscle: muscle, level: level, since: prev ? prev.since : t,   // changing the level keeps the start date
      note: note == null ? (prev ? prev.note : '') : String(note).slice(0, NOTE_MAX), asked: 0});
  }
  return out;
}
function keep(raw, muscle, now) {           // "still sore / still injured": remembered, not re-dated
  var t = nowMs(now);
  return stored(raw, t).map(function (e) {
    if (e.muscle !== muscle) return e;
    return {muscle: e.muscle, level: e.level, since: e.since, note: e.note, asked: t};
  });
}
function clear(raw, muscle, now) {
  return stored(raw, now).filter(function (e) { return e.muscle !== muscle; });
}

/* Alternatives ranked so the ones whose main muscles avoid every flag come first (stable otherwise). */
function rankSwaps(names, raw, now, primaryOf) {
  var m = map(raw, now), keepFirst = [], rest = [];
  asArray(names).forEach(function (n) {
    var p = asArray(primaryOf ? primaryOf(n) : []);
    var bad = p.some(function (x) { return has(m, x); });
    (bad ? rest : keepFirst).push(n);
  });
  return keepFirst.concat(rest);
}

/* ---------- drawing: the weekly line on Home ---------- */
function node(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
function renderLine(el, flags, now) {
  if (!el) return;
  el.innerHTML = '';
  flags = asArray(flags);
  if (!flags.length) { el.style.display = 'none'; return; }
  el.style.display = '';
  var box = node('div', 'injline');
  var anyInjured = flags.some(function (f) { return f.level === 'injured'; });
  var anySore = flags.some(function (f) { return f.level === 'sore'; });
  box.appendChild(node('div', 'injh', anyInjured && anySore ? T('injm.stillBoth') : anyInjured ? T('injm.stillInjured') : T('injm.stillSore')));
  flags.forEach(function (f) {
    var b = node('button', 'injrow');
    b.setAttribute('type', 'button');
    b.setAttribute('data-inj', f.muscle);
    var t = node('div', 'injt');
    t.appendChild(node('b', null, f.name));
    t.appendChild(node('span', null, T(f.level === 'injured' ? 'injm.rowInjured' : 'injm.rowSore', {age: age(f.days)})));
    b.appendChild(t);
    b.appendChild(node('span', 'injq', f.asks ? T(f.level === 'injured' ? 'injm.stillInjured' : 'injm.stillSore') : T('injm.update')));
    b.onclick = function () { if (global.buzz) global.buzz(8); sheet(f.muscle); };
    box.appendChild(b);
  });
  el.appendChild(box);
}

/* ---------- drawing: hatched overlay on a body map ---------- */
function hatch(el, raw, now) {
  if (!el || !el.querySelector) return;
  var svg = el.querySelector('svg');
  if (!svg) return;
  var old = svg.querySelectorAll('path.mhatch'), i;
  for (i = 0; i < old.length; i++) if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
  var m = map(arguments.length > 1 && raw !== undefined ? raw : state.raw, now);
  if (!Object.keys(m).length) return;
  var defs = svg.querySelector('defs');
  if (!defs) { defs = document.createElementNS(NS, 'defs'); svg.insertBefore(defs, svg.firstChild); }
  var pid = 'injHatch_' + String(el.id || 'map').replace(/[^A-Za-z0-9_-]/g, '');
  if (!svg.querySelector('#' + pid)) {
    var pat = document.createElementNS(NS, 'pattern');
    pat.setAttribute('id', pid);
    pat.setAttribute('width', '7');
    pat.setAttribute('height', '7');
    pat.setAttribute('patternUnits', 'userSpaceOnUse');
    pat.setAttribute('patternTransform', 'rotate(45)');
    var ln = document.createElementNS(NS, 'line');
    ln.setAttribute('x1', '0'); ln.setAttribute('y1', '0'); ln.setAttribute('x2', '0'); ln.setAttribute('y2', '7');
    ln.setAttribute('stroke', 'rgba(255,255,255,.55)');
    ln.setAttribute('stroke-width', '2');
    pat.appendChild(ln);
    defs.appendChild(pat);
  }
  var regs = svg.querySelectorAll('path.mreg');
  for (i = 0; i < regs.length; i++) {
    if (!has(m, regs[i].getAttribute('data-m'))) continue;
    var c = regs[i].cloneNode(true);
    c.setAttribute('class', 'mhatch');
    c.setAttribute('fill', 'url(#' + pid + ')');
    c.removeAttribute('data-m');
    c.removeAttribute('style');
    regs[i].parentNode.insertBefore(c, regs[i].nextSibling);
  }
}

/* ---------- the muscle sheet (Mark sore / Mark injured / Still / Clear) ---------- */
function sheet(muscle, now) {
  var t = nowMs(now);
  return load().then(function (raw) {
    var cur = pick2(raw, t, muscle);
    var html = '<h2 style="margin:0 0 4px;font-size:24px">' + esc(muscleName(muscle)) + '</h2>' +
      '<p class="sub" style="margin-bottom:12px">' + (cur
        ? TH(cur.level === 'injured' ? 'injm.curInjured' : 'injm.curSore', {age: age(cur.days)}) +
          (cur.note ? ' \u00b7 ' + esc(cur.note) : '')
        : TH('injm.notMarked')) + '</p>' +
      '<div class="injopts">' +
      '<button class="injopt' + (cur && cur.level === 'sore' ? ' on' : '') + '" data-lvl="sore" type="button">' + TH('injm.markSore') + '</button>' +
      '<button class="injopt' + (cur && cur.level === 'injured' ? ' on' : '') + '" data-lvl="injured" type="button">' + TH('injm.markInjured') + '</button>' +
      '</div>' +
      (cur ? '<button class="injopt wide" data-keep="1" type="button">' +
        TH(cur.level === 'injured' ? 'injm.stillInjured' : 'injm.stillSore') + '</button>' : '') +
      '<input class="txt" id="injNote" maxlength="120" autocomplete="off" placeholder="' + TH('injm.notePh') + '" value="' +
        esc(cur ? cur.note : '') + '">' +
      '<button class="ghost" id="injClear"' + (cur ? '' : ' disabled') + '>' + TH('injm.clear') + '</button>' +
      '<p class="sub" style="margin-top:12px;line-height:1.45">' + TH('injm.footer') + '</p>';
    if (!global.openSheet) return;
    global.openSheet(html);
    var noteEl = document.getElementById('injNote');
    var at = function () { return Date.now(); };
    function save(next) {
      return global.Store.set('injuries', next).then(function () {
        if (global.closeSheet) global.closeSheet();
        if (global.toastOk) global.toastOk(T(cur ? 'injm.updated' : 'injm.marked', {name: muscleName(muscle).toLowerCase()}));
        return refresh();
      }).catch(function () { if (global.toast) global.toast(T('goals.couldNotSave')); });
    }
    Array.prototype.forEach.call(document.querySelectorAll('#sheetBody [data-lvl]'), function (b) {
      b.onclick = function () {
        if (global.buzz) global.buzz(12);
        save(mark(raw, muscle, b.getAttribute('data-lvl'), at(), noteEl ? noteEl.value : ''));
      };
    });
    var k = document.querySelector('#sheetBody [data-keep]');
    if (k) k.onclick = function () { if (global.buzz) global.buzz(8); save(keep(raw, muscle, at())); };
    var c = document.getElementById('injClear');
    if (c) c.onclick = function () { if (global.buzz) global.buzz(8); save(clear(raw, muscle, at())); };
  });
}

/* ---------- Store wiring ---------- */
function load() {
  if (!global.Store || !global.Store.get) return Promise.resolve(state.raw);
  return global.Store.get('injuries').then(function (v) {
    state.raw = stored(v, Date.now());
    state.flags = list(state.raw, Date.now());
    state.loaded = true;
    return state.raw;
  }).catch(function () { return state.raw; });
}

function refresh() {
  return load().then(function () {
    if (global.renderBody) { try { global.renderBody(); } catch (e) {} }
    if (global.Focus && global.Focus.refresh) global.Focus.refresh();
    if (global.Achieve && global.Achieve.refresh) global.Achieve.refresh();
  });
}

global.Injury = {
  SORE_DAYS: SORE_DAYS,
  list: list, map: map, stored: stored, mark: mark, keep: keep, clear: clear,
  rankSwaps: rankSwaps, chipFor: chipFor,
  renderLine: renderLine, hatch: hatch, sheet: sheet,
  load: load, refresh: refresh, start: refresh,
  active: function () { return state.flags; },
  raw: function () { return state.raw; }
};
})(window);
