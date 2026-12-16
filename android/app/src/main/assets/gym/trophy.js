/* Sollevo trophy wall (phase S): one screen of all-time bests, worked out from the engines
 * that already hold every number. Nothing is stored and nothing is recomputed from scratch: the
 * tiles read GymCore.stats (heaviest lift, best 1RM per main lift, longest workout), GymCore.progress's
 * weeks (biggest week, longest streak) and, for "most reps in a set", the same logged sets the live
 * engine and the PR list read.
 *
 * The wall is reachable from Progress and from My profile; a friend's profile opens it read-only from
 * the shared snapshot, so only the tiles that snapshot can support are shown (no per-set rep tile,
 * since the snapshot never carries whole sets). A tap opens that exercise or that workout; a week,
 * streak or month tile lists the workouts inside it.
 *
 * Pure:  Trophy.compute({stats, prog, sessions}, {now})  -> {tiles, workouts, empty}
 *        Trophy.fromSnapshot(snapshot)                   -> the same shape, read-only-friendly
 * Screen: Trophy.open({back}), Trophy.openSnapshot(snap, {name, mine, readOnly, back})
 */
(function (global) {
'use strict';

function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }     // plain text
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }    // HTML: values escaped
function exName(n) { return global.I18n ? global.I18n.exName(n) : n; }   // stored English -> shown in the language
var MAIN_LABELS = {
  'Bench Press (Barbell)': T('tro.main.bench'),
  'Squat (Barbell)': T('tro.main.squat'),
  'Deadlift (Barbell)': T('tro.main.deadlift'),
  'Overhead Press (Barbell)': T('tro.main.press')
};
var GROUPS = [['strength', T('tro.group.strength')], ['training', T('tro.group.training')]];
var state = {data: null, readOnly: false, back: null};

function q(id) { return document.getElementById(id); }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function pad(n) { return ('0' + n).slice(-2); }
function ds(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function esc(t) {
  return global.esc ? global.esc(t) : String(t == null ? '' : t).replace(/[&<>"]/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
  });
}
function fmt(n) {
  if (global.I18n) return global.I18n.num(Math.round(num(n)), {maximumFractionDigits: 0});   // 8,000 / 8000 (it)
  return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function kg(w) {
  var v = Math.round(cvv(w) * 10) / 10;
  return global.I18n ? global.I18n.num(v, {maximumFractionDigits: 1, useGrouping: false}) : String(v);   // 102.5 / 102,5
}
function niceDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return '';
  return new Date(dateStr + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'});
}
function monthLabel(monthKey) {
  var y = +monthKey.slice(0, 4), m = +monthKey.slice(5, 7);
  if (!(y && m)) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {month: 'long', year: 'numeric'});
}
/* Monday of the week a workout date falls in, as a date string (the same local-time week GymCore uses). */
function weekKey(dateStr) {
  return ds(global.GymCore.weekStart(new Date(dateStr + 'T12:00:00').getTime()));
}
function weekEnd(key) {
  var d = new Date(key + 'T12:00:00');
  d.setDate(d.getDate() + 6);
  return ds(d.getTime());
}
function monthEnd(key) {
  var y = +key.slice(0, 4), m = +key.slice(5, 7);
  return ds(new Date(y, m, 0, 12, 0, 0).getTime());
}
function mainLabel(name) {
  return MAIN_LABELS[name] || String(exName(name) || '').replace(/\s*\([^)]*\)\s*$/, '');
}

/* ---------- the numbers (each one comes from an existing engine) ---------- */

function weeksOf(ws) {
  var map = {}, list = [];
  ws.forEach(function (w) {
    var k = weekKey(w.date), b = map[k];
    if (!b) { b = map[k] = {key: k, workouts: 0, sets: 0, volume: 0}; list.push(b); }
    b.workouts++; b.sets += num(w.sets); b.volume += num(w.volume);
  });
  return list;
}
function monthsOf(ws) {
  var map = {}, list = [];
  ws.forEach(function (w) {
    var k = String(w.date || '').slice(0, 7), b = map[k];
    if (!k) return;
    if (!b) { b = map[k] = {key: k, workouts: 0, sets: 0, volume: 0}; list.push(b); }
    b.workouts++; b.sets += num(w.sets); b.volume += num(w.volume);
  });
  return list;
}
function bestBy(list, fn) {
  var best = null;
  list.forEach(function (x) { if (!best || fn(x) > fn(best)) best = x; });
  return best;
}

/* Most reps in one working set. The public app keeps every set on the phone, so it reads the sets
 * themselves; the owner/server mode has only the stats payload, which is why the rep-record list
 * (phase M) is the fallback there. Warm-ups never count, exactly like every other total. */
function repSet(src) {
  var G = global.GymCore, best = null;
  if (asArray(src.sessions).length) {
    var sessions = G.normalizeSessions(src.sessions);
    sessions.forEach(function (s) {
      var name, sets, work, j, x, r;
      for (name in s.exercises) {
        if (!has(s.exercises, name) || !G.isStrength(s.exercises[name])) continue;
        sets = s.exercises[name];
        work = G.workSets(sets);
        for (j = 0; j < work.length; j++) {
          x = work[j]; r = num(has(x, 'reps') ? x.reps : x.r);
          if (r > 0 && (!best || r > best.r)) best = {ex: name, r: r, w: num(has(x, 'weight_kg') ? x.weight_kg : x.w), date: s.date_str};
        }
      }
    });
    return best;
  }
  asArray((src.stats || {}).prs).forEach(function (p) {
    if (!p || p.kind !== 'reps') return;
    if (num(p.r) > 0 && (!best || num(p.r) > best.r))
      best = {ex: p.ex, r: num(p.r), w: num(p.w), date: p.date};
  });
  return best;
}

function tile(id, group, label, value, unit, caption, extra) {
  var t = {id: id, group: group, label: label, value: value, unit: unit, caption: caption, kind: null};
  if (extra) { for (var k in extra) if (has(extra, k)) t[k] = extra[k]; }
  return t;
}

function compute(src, opts) {
  var G = global.GymCore;
  src = src || {};
  if (!G || !G.stats) return null;
  var st = src.stats, prog = src.prog;
  var sessions = asArray(src.sessions);
  /* Accept a raw history too (tests and the Home-less profile path): build the same payload. */
  if (!st && sessions.length) {
    var norm = G.normalizeSessions(sessions);
    st = G.stats(norm, []);
    prog = prog || G.progress({sessions: norm});
  }
  st = st || {};
  prog = prog || {};
  var exs = asArray(st.exercises), ws = asArray(st.workouts), weeks = asArray(prog.weeks);
  var tiles = [];

  /* strength: the heaviest lift of any kind, then one best estimate per main lift */
  var heavy = null;
  exs.forEach(function (x) { if (num(x.heaviest) > 0 && (!heavy || num(x.heaviest) > num(heavy.heaviest))) heavy = x; });
  if (heavy) {
    tiles.push(tile('heaviest', 'strength', T('tro.heaviest'), kg(heavy.heaviest), U(),
      exName(heavy.name) + ' \u00b7 ' + niceDate(heavy.heaviest_date),
      {kind: 'exercise', ex: heavy.name, date: heavy.heaviest_date}));
  }
  var byName = {};
  exs.forEach(function (x) { byName[x.name] = x; });
  var mains = (G.MAIN_LIFTS || []).slice();
  mains.forEach(function (name) {
    var x = byName[name];
    if (!x || !(num(x.best_e1rm) > 0)) return;
    tiles.push(tile('e1rm:' + name, 'strength', mainLabel(name), kg(x.best_e1rm), U(),
      T('tro.cap.bestEst', {date: niceDate(x.best_e1rm_date)}),
      {kind: 'exercise', ex: name, date: x.best_e1rm_date}));
  });
  var rep = repSet({sessions: sessions, stats: st});
  if (rep) {
    tiles.push(tile('reps', 'strength', T('tro.reps'), String(rep.r), T('common.reps'),
      exName(rep.ex) + (rep.w > 0 ? ' \u00b7 ' + kg(rep.w) + ' ' + U() : '') + ' \u00b7 ' + niceDate(rep.date),
      {kind: 'exercise', ex: rep.ex, date: rep.date}));
  }

  /* training: one long session, one big week, one long streak, one busy month */
  var longW = bestBy(ws.filter(function (w) { return num(w.minutes) > 0; }), function (w) { return num(w.minutes); });
  if (longW) {
    tiles.push(tile('longest', 'training', T('tro.longest'), String(Math.round(num(longW.minutes))), 'min',
      longW.title + ' \u00b7 ' + niceDate(longW.date),
      {kind: 'workout', workout: {date: longW.date, title: longW.title}, date: longW.date}));
  }
  var week = bestBy(weeksOf(ws).filter(function (b) { return b.workouts > 0; }), function (b) { return b.volume + b.sets * 1e-6; });
  if (week) {
    var vol = Math.round(week.volume), val, unit;
    if (vol > 0) { val = fmt(cvv(vol)); unit = U(); } else { val = fmt(week.sets); unit = T('tro.unit.sets'); }
    tiles.push(tile('week', 'training', T('tro.week'), val, unit,
      T('tro.cap.week', {n: fmt(week.sets), date: niceDate(week.key)}),
      {kind: 'period', from: week.key, to: weekEnd(week.key), date: week.key}));
  }
  var streak = G.longestStreak ? G.longestStreak(weeks) : null;
  if (streak && streak.weeks >= 2) {
    tiles.push(tile('streak', 'training', T('tro.streak'), String(streak.weeks), T('tro.unit.weeks', {n: streak.weeks}),
      T('tro.cap.streak', {from: niceDate(streak.from), to: niceDate(streak.to)}),
      {kind: 'period', from: streak.from, to: weekEnd(streak.to), date: streak.from}));
  }
  var month = bestBy(monthsOf(ws), function (b) { return b.workouts; });
  if (month) {
    tiles.push(tile('month', 'training', T('tro.month'), String(month.workouts), T('tro.unit.workouts'),
      monthLabel(month.key),
      {kind: 'period', from: month.key + '-01', to: monthEnd(month.key), date: month.key + '-01'}));
  }

  return {tiles: tiles, workouts: ws, count: ws.length, empty: !tiles.length};
}
function fromSnapshot(snap) { return compute(snap || {}, {}); }

/* ---------- app data ---------- */

function load() {
  var S = global.Store;
  if (!S || !S.stats) return Promise.resolve({tiles: [], workouts: [], count: 0, empty: true});
  var sessionsP = S.sessions ? S.sessions().catch(function () { return []; }) : Promise.resolve(null);
  var progP = S.progress ? S.progress().catch(function () { return null; }) : Promise.resolve(null);
  return Promise.all([S.stats(), progP, sessionsP]).then(function (v) {
    return compute({stats: v[0], prog: v[1] || {}, sessions: v[2] || []}, {});
  });
}
/* The profile card only appears once there is something on the wall. */
function has() {
  var S = global.Store;
  if (!S || !S.workouts) return Promise.resolve(false);
  return S.workouts().then(function (l) { return asArray(l).length > 0; }).catch(function () { return false; });
}

/* ---------- drawing ---------- */

function tileNode(t, lead) {
  var n = document.createElement(t.kind && !state.readOnly ? 'button' : 'div');
  n.className = 'trwtile' + (lead ? ' lead' : '');
  n.setAttribute('data-tile', t.id);
  n.innerHTML = '<span class="trwl">' + esc(t.label) + '</span>' +
    '<span class="trwv">' + esc(t.value) + '<i>' + esc(t.unit) + '</i></span>' +
    '<span class="trwc">' + esc(t.caption) + '</span>';
  if (n.tagName === 'BUTTON') {
    n.type = 'button';
    n.onclick = function () { if (global.buzz) buzz(); openTile(t); };
  }
  return n;
}
function render(el, data, opts) {
  if (!el) return;
  opts = opts || {};
  state.readOnly = !!opts.readOnly;
  el.innerHTML = '';
  if (!data || !data.tiles || !data.tiles.length) {
    var p = document.createElement('p');
    p.className = 'trwempty';
    p.textContent = T(opts.readOnly ? 'tro.emptyShared' : 'tro.empty');
    el.appendChild(p);
    return;
  }
  GROUPS.forEach(function (g) {
    var list = data.tiles.filter(function (t) { return t.group === g[0]; });
    if (!list.length) return;
    var sec = document.createElement('div');
    sec.className = 'trwsec';
    var h = document.createElement('div');
    h.className = 'trwsech';
    h.textContent = g[1];
    sec.appendChild(h);
    var grid = document.createElement('div');
    grid.className = 'trwgrid';
    list.forEach(function (t, i) { grid.appendChild(tileNode(t, g[0] === 'strength' && i === 0)); });
    sec.appendChild(grid);
    el.appendChild(sec);
  });
}

/* A week / streak / month tile: the workouts inside it, newest first. */
function openPeriod(t) {
  if (!state.data || !global.openSheet) return;
  var list = asArray(state.data.workouts).filter(function (w) { return w.date >= t.from && w.date <= t.to; })
    .slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  global.openSheet('<h2 style="margin:0 0 2px;font-size:22px">' + esc(t.label) + '</h2>' +
    '<p class="trwsub">' + TH('tro.periodSub', {cap: t.caption, n: list.length}) + '</p>' +
    (list.length ? list.map(function (w) {
      return '<div class="trwpr" data-wdate="' + esc(w.date) + '" data-wtitle="' + esc(w.title) + '">' +
        '<div><b>' + esc(w.title) + '</b><small>' + TH('tro.rowSub', {date: niceDate(w.date), n: Math.round(num(w.sets))}) + '</small></div>' +
        '<span class="v">' + (num(w.volume) > 0 ? fmt(cvv(w.volume)) : '\u2013') + '<small>' + U() + '</small></span></div>';
    }).join('') : '<p class="trwempty">' + TH('tro.noWorkouts') + '</p>') +
    '<button class="twbtn" id="trwDone">' + TH('common.done') + '</button>');
  var box = q('sheetBody');
  if (box) Array.prototype.forEach.call(box.querySelectorAll('[data-wdate]'), function (row) {
    row.onclick = function () {
      if (global.buzz) buzz();
      openWorkout(row.getAttribute('data-wdate'), row.getAttribute('data-wtitle'));
    };
  });
  var b = q('trwDone');
  if (b) b.onclick = function () { if (global.closeSheet) closeSheet(); };
}

/* Open the workout a tile or a period row points at (matched by date + title, the two things the
 * stats payload carries; the editor needs the store's id). */
function openWorkout(date, title) {
  var S = global.Store;
  if (!S || !S.workouts || !global.workoutEditor) return;
  S.workouts().then(function (list) {
    var hit = null, same = null;
    asArray(list).forEach(function (w) {
      if (w.date_str !== date) return;
      if (!same) same = w;
      if (!hit && w.title === title) hit = w;
    });
    hit = hit || same;
    if (!hit) { if (global.toast) toast(T('tro.notFound')); return; }
    if (global.closeSheet) closeSheet();
    global.workoutEditor(hit.id);
  }).catch(function () { if (global.toast) toast(T('tro.cantOpen')); });
}

function openTile(t) {
  if (t.kind === 'exercise') {
    if (global.Progress && global.Progress.exercise) return global.Progress.exercise(t.ex);
    return;
  }
  if (t.kind === 'workout') return openWorkout(t.workout.date, t.workout.title);
  if (t.kind === 'period') return openPeriod(t);
}

/* ---------- the screen ---------- */

function ensureScreen() {
  if (q('trophy')) return;
  var sec = document.createElement('section');
  sec.className = 'screen';
  sec.id = 'trophy';
  sec.innerHTML = '<div class="wrap"><div class="trwhead"><button class="trwback" id="trwBack" aria-label="' + TH('common.back') + '">\u2039</button>' +
    '<h1>' + TH('prog.trophyWall') + '</h1></div><p class="trwsub" id="trwSub"></p>' +
    '<div id="trwBody"><div class="skel" style="height:120px"></div></div></div>';
  var home = q('home');
  home.parentNode.insertBefore(sec, home.nextSibling);
  q('trwBack').onclick = function () { if (global.buzz) buzz(); close(); };
}
function visible() { var s = q('trophy'); return !!(s && s.classList.contains('on')); }
function close() {
  var back = state.back;
  state.back = null;
  if (global.show) global.show('home');
  if (typeof global.render === 'function') global.render();
  if (back) setTimeout(back, 250);
}
function paint(sub, promise) {
  state.data = null;
  q('trwSub').textContent = sub;
  q('trwBody').innerHTML = '<div class="skel" style="height:120px"></div>';
  q('trwBody').style.opacity = 0.6;
  global.show('trophy');
  return promise.then(function (data) {
    state.data = data;
    q('trwBody').style.opacity = 1;
    render(q('trwBody'), data, {readOnly: state.readOnly});
    return data;
  }).catch(function () {
    q('trwBody').style.opacity = 1;
    q('trwBody').innerHTML = '<p class="trwempty">' + TH('tro.loadErr') + '</p>';
    return null;
  });
}
function open(opts) {
  opts = opts || {};
  ensureScreen();
  state.readOnly = false;
  state.back = opts.back || null;
  paint(T('tro.sub'), load());
  return Promise.resolve();
}
function openSnapshot(snap, opts) {
  opts = opts || {};
  ensureScreen();
  state.readOnly = true;
  state.back = opts.back || null;
  var name = String(opts.name || T('prog.friend'));
  var sub = opts.mine ? T('tro.subMine') : T('tro.subFriend', {name: name});
  paint(sub, Promise.resolve(fromSnapshot(snap)));
  return Promise.resolve();
}

global.Trophy = {
  compute: compute, fromSnapshot: fromSnapshot, render: render, load: load, has: has,
  open: open, openSnapshot: openSnapshot, close: close, visible: visible,
  OPEN_WORKOUT: openWorkout,
  state: function () { return state.data; }
};
})(window);
