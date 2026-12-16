/* Sollevo "Focus areas" (phase A): what to nudge next, from the last 5 weeks of training.
 * Pure maths:  Focus.compute(sessions, exDb, now) -> result   (no DOM, no Store)
 * Read-only:   Focus.fromSnapshot(friendProfile, now) -> result (friend profile: no exercise picks)
 * Draw:        Focus.render(el, result, {readOnly})
 * Home wiring: Focus.refresh() reads Store.sessions() and fills #focusCard (public build only).
 * Uses GymCore.insights() for every set/ratio/stall calculation; nothing is recomputed here.
 */
(function (global) {
'use strict';

var DAY = 86400000;
var MOUNT = 'focusCard';

function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function weekStart(ms) { return global.GymCore.weekStart(ms); }
function ds(ms) {
  var d = new Date(ms), p = function (n) { return ('0' + n).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function r1(x) { return Math.round(num(x) * 10) / 10; }
function names() { return global.GymCore.MUSCLES; }
function muscleName(m) { var M = names(), en = String(M[m] || m); return global.I18n ? global.I18n.tOr('muscle.' + m, en) : en; }
function lowerName(m) { return muscleName(m).toLowerCase(); }
function byName(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function N(x) { return global.I18n ? global.I18n.num(x) : String(x); }
function exN(n) { return global.I18n && global.I18n.exName ? global.I18n.exName(n) : n; }

/* exercises.json rows, or an object keyed by name, -> one array */
function dbList(exDb) {
  var out = [], i, k;
  if (Array.isArray(exDb)) {
    for (i = 0; i < exDb.length; i++) if (exDb[i] && exDb[i].name) out.push(exDb[i]);
  } else if (exDb && typeof exDb === 'object') {
    for (k in exDb) if (has(exDb, k)) {
      var x = exDb[k] || {};
      out.push({name: k, primary: x.primary || [], secondary: x.secondary || [], equipment: x.equipment || '', cardio: !!x.cardio});
    }
  }
  return out;
}

/* ---- ranking helpers (shared by compute + the read-only friend view) ---- */

function underRows(perMuscleWeekly, pick, skip) {
  var M = names(), out = [], m, avg, ex;
  for (m in M) if (has(M, m)) {
    if (skip && has(skip, m)) continue;                // phase H: a flagged muscle is never told to do more work
    avg = perMuscleWeekly[m] == null ? 0 : num(perMuscleWeekly[m]);
    if (avg >= 10) continue;
    ex = pick ? pick(m) : null;
    if (pick && !ex) continue;                         // no exercise fits the gear this person uses
    out.push({muscle: m, name: muscleName(m), setsPerWeek: r1(avg), exercise: ex || ''});
  }
  out.sort(function (a, b) { return (a.setsPerWeek - b.setsPerWeek) || byName(a.name, b.name); });
  return out.slice(0, 2);
}

function overRows(perMuscleWeekly, weekSets, skip) {
  var M = names(), out = [], m, w, ok;
  for (m in M) if (has(M, m)) {
    if (skip && has(skip, m)) continue;
    w = weekSets[m] || [];
    if (w.length < 3) continue;
    w = w.slice(-3); ok = true;
    for (var i = 0; i < w.length; i++) if (num(w[i]) <= 22) { ok = false; break; }
    if (!ok) continue;
    out.push({muscle: m, name: muscleName(m), setsPerWeek: r1(perMuscleWeekly[m] || 0), weeks: w.slice()});
  }
  out.sort(function (a, b) { return (b.setsPerWeek - a.setsPerWeek) || byName(a.name, b.name); });
  return out.slice(0, 2);
}

var RATIO_DEFS = [
  {key: 'push_pull', label: 'Push to pull', a: 'pushing', b: 'pulling', aMore: 'more pushing than pulling', bMore: 'more pulling than pushing',
    lk: 'foc.r.pushPull', ak: 'foc.r.pushPullA', bk: 'foc.r.pushPullB'},
  {key: 'quad_ham', label: 'Quads to hamstrings', a: 'quad', b: 'hamstring', aMore: 'more quad work than hamstring work', bMore: 'more hamstring work than quad work',
    lk: 'foc.r.quadHam', ak: 'foc.r.quadHamA', bk: 'foc.r.quadHamB'},
  {key: 'upper_lower', label: 'Upper body to lower body', a: 'upper-body', b: 'lower-body', aMore: 'more upper-body work than lower-body work', bMore: 'more lower-body work than upper-body work',
    lk: 'foc.r.upperLower', ak: 'foc.r.upperLowerA', bk: 'foc.r.upperLowerB'}
];
function ratioDef(key) { for (var i = 0; i < RATIO_DEFS.length; i++) if (RATIO_DEFS[i].key === key) return RATIO_DEFS[i]; return null; }

function ratioRows(workouts, ratios) {
  if (num(workouts) < 4 || !ratios) return [];
  var out = [];
  RATIO_DEFS.forEach(function (d) {
    var r = ratios[d.key];
    if (!r) return;
    var a = num(r.a), b = num(r.b), v = r.value == null ? null : num(r.value), skew, dir;
    if (v == null) {
      if (a <= 0 && b <= 0) return;
      skew = 99; dir = a > 0 ? 'a' : 'b';
    } else if (v > 1.5) {
      skew = v; dir = 'a';
    } else if (v > 0 && v < 1 / 1.5) {
      skew = 1 / v; dir = 'b';
    } else return;
    out.push({key: d.key, label: d.label, value: v, a: r1(a), b: r1(b), direction: dir,
      text: dir === 'a' ? d.aMore : d.bMore});
  });
  out.sort(function (a, b) { return (b.value == null ? 99 : Math.max(b.value, 1 / b.value)) - (a.value == null ? 99 : Math.max(a.value, 1 / a.value)); });
  return out.slice(0, 2);
}

/* ---- full result from raw sessions ---- */
function compute(sessions, exDb, now, injuries) {
  var G = global.GymCore;
  if (!G || !G.insights || !G.weekStart) return null;
  var nowMs = now == null ? Date.now() : num(now, Date.now());
  var skip = (global.Injury && global.Injury.map) ? global.Injury.map(injuries, nowMs) : {};
  var from = weekStart(nowMs) - 4 * 7 * DAY;          // last 4 complete weeks + this one
  var inOpts = {from: from, to: nowMs, stallFrom: nowMs - 56 * DAY, stallTo: nowMs};
  var IN = global.GymCache ? global.GymCache.insights(sessions, inOpts) : G.insights(sessions, inOpts);
  var db = dbList(exDb), by = {}, usedEquip = {}, doneCount = {}, i, j, name, x, sets, inWin;

  for (i = 0; i < db.length; i++) by[db[i].name] = db[i];
  var all = G.normalizeSessions ? G.normalizeSessions(sessions) : [];
  for (i = 0; i < all.length; i++) {
    inWin = all[i];
    if (inWin.start < from || inWin.start > nowMs) continue;
    for (name in inWin.exercises) {
      if (!has(inWin.exercises, name)) continue;
      sets = inWin.exercises[name];
      for (j = 0; j < sets.length; j++) if (sets[j]) break;
      if (j >= sets.length) continue;
      x = by[name];
      if (x && !x.cardio) {
        doneCount[name] = (doneCount[name] || 0) + 1;
        if (x.equipment) usedEquip[x.equipment] = 1;
      }
    }
  }

  function pick(m) {
    var cands = db.filter(function (c) { return !c.cardio && (c.primary || []).indexOf(m) >= 0; });
    if (!cands.length) return null;
    var done = cands.filter(function (c) { return doneCount[c.name]; });
    if (done.length) cands = done;
    else if (Object.keys(usedEquip).length) {
      var usable = cands.filter(function (c) { return !c.equipment || has(usedEquip, c.equipment); });
      if (!usable.length) return null;                 // only suggest gear this person actually uses
      cands = usable;
    }
    cands.sort(function (a, b) {
      return ((doneCount[b.name] || 0) - (doneCount[a.name] || 0)) || byName(a.name, b.name);
    });
    return cands[0].name;
  }

  var result = {
    workouts: IN.workouts, weeks: IN.weeks, readOnly: false,
    empty: IN.workouts < 4,
    under: [], over: [], stalled: [], ratios: []
  };
  if (result.empty) return result;                     // one encouraging line instead of half-suggestions

  var byNameDb = by;
  function hitsFlag(name) {
    var mm = (G.musclesFor && G.musclesFor(name)) ? G.musclesFor(name) : (byNameDb[name] || {primary: []});
    var p = mm.primary || [];
    for (var k = 0; k < p.length; k++) if (has(skip, p[k])) return true;
    return false;
  }

  result.under = underRows(IN.perMuscleWeekly, pick, skip);
  result.over = overRows(IN.perMuscleWeekly, IN.weekSets, skip);
  result.stalled = IN.stalled.filter(function (s) { return !hitsFlag(s.ex); }).slice(0, 1).map(function (s) {
    return {exercise: s.ex, sessions: s.sessions,
      weight: r1(s.top_w > 0 ? s.top_w : s.best), e1rm: r1(s.best)};
  });
  result.ratios = ratioRows(IN.workouts, IN.ratios);
  return result;
}

/* ---- read-only result from a friend's profile snapshot (no exercise-level data) ---- */
function fromSnapshot(snap, now) {
  if (!snap) return null;
  var nowMs = now == null ? Date.now() : num(now, Date.now());
  var first = weekStart(nowMs) - 4 * 7 * DAY;
  var starts = [], i, w;
  for (w = first; w <= weekStart(nowMs); w = w + 7 * DAY) starts.push(w);
  var at = {}, M = names(), m;
  for (i = 0; i < starts.length; i++) at[ds(starts[i])] = i;

  var weekSets = {}, groupSets = [], totals = {};
  for (m in M) if (has(M, m)) {
    weekSets[m] = [];
    for (i = 0; i < starts.length; i++) weekSets[m].push(0);
  }
  for (i = 0; i < starts.length; i++) groupSets.push({push: 0, pull: 0, legs: 0, core: 0});
  var prog = snap.progress && snap.progress.prog;
  var weeks = (prog && prog.weeks) || [];
  for (i = 0; i < weeks.length; i++) {
    w = weeks[i];
    if (!w || at[w.week] == null) continue;
    var idx = at[w.week], sets = w.sets || {};
    for (m in sets) if (has(sets, m)) {
      if (has(weekSets, m)) weekSets[m][idx] += num(sets[m]);
      totals[m] = (totals[m] || 0) + num(sets[m]);
    }
    var gs = w.groups || {};
    groupSets[idx].push += num(gs.push);
    groupSets[idx].pull += num(gs.pull);
    groupSets[idx].legs += num(gs.legs);
    groupSets[idx].core += num(gs.core);
  }
  var perMuscleWeekly = {};
  for (m in M) if (has(M, m)) perMuscleWeekly[m] = r1((totals[m] || 0) / starts.length);

  var workouts = 0, fromStr = ds(starts[0]), toStr = ds(nowMs);
  (snap.days || []).forEach(function (d) { if (d && d.d >= fromStr && d.d <= toStr) workouts++; });

  var push = 0, pull = 0;
  for (i = 0; i < groupSets.length; i++) { push += groupSets[i].push; pull += groupSets[i].pull; }
  var upper = 0, lower = 0;
  for (m in totals) if (has(totals, m)) {
    if (has(global.GymCore, 'UPPER') && global.GymCore.UPPER[m]) upper += totals[m];
    if (has(global.GymCore, 'LOWER') && global.GymCore.LOWER[m]) lower += totals[m];
  }
  function pair(a, b) { return {a: r1(a), b: r1(b), value: b > 0 ? Math.round(a / b * 100) / 100 : null}; }
  var ratios = {
    push_pull: pair(push, pull),
    quad_ham: pair(totals.quads || 0, totals.hamstrings || 0),
    upper_lower: pair(upper, lower)
  };

  var result = {
    workouts: workouts, weeks: starts.length, readOnly: true,
    empty: workouts < 4,
    under: [], over: [], stalled: [], ratios: []
  };
  if (result.empty) return result;
  result.over = overRows(perMuscleWeekly, weekSets);
  result.ratios = ratioRows(workouts, ratios);
  return result;
}

/* ---- drawing ---- */
function node(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}

function render(el, result, opts) {
  opts = opts || {};
  if (!el) return;
  el.innerHTML = '';
  if (!result) { el.style.display = 'none'; return; }
  el.style.display = '';

  var card = node('div', 'focus');
  var head = node('div', 'focus-h');
  head.appendChild(node('b', null, T('foc.title')));
  head.appendChild(node('small', null, T('foc.weeks', {n: result.weeks || 5})));
  card.appendChild(head);

  if (result.empty) {
    card.appendChild(node('p', 'focus-empty', T('foc.empty')));
    el.appendChild(card);
    return;
  }

  function row(icon, main, meta) {
    var r = node('div', 'focus-row');
    var ic = node('div', 'focus-ic', icon);
    ic.setAttribute('aria-hidden', 'true');
    var t = node('div', 'focus-t');
    t.appendChild(node('b', null, main));
    if (meta) t.appendChild(node('span', null, meta));
    r.appendChild(ic); r.appendChild(t); card.appendChild(r);
  }

  result.under.forEach(function (x) {
    var main = opts.readOnly || result.readOnly
      ? T('foc.underRo', {ex: exN(x.exercise)})
      : T('foc.under', {ex: exN(x.exercise)});
    row('🎯', main, x.setsPerWeek ? T('foc.underMeta', {name: x.name, n: N(x.setsPerWeek)}) : T('foc.underNone', {name: x.name}));
  });
  result.over.forEach(function (x) {
    var main = opts.readOnly || result.readOnly
      ? T('foc.overRo', {muscle: lowerName(x.muscle)})
      : T('foc.over', {muscle: lowerName(x.muscle)});
    row('🌿', main, T('foc.overMeta', {n: N(x.setsPerWeek)}));
  });
  result.stalled.forEach(function (x) {
    row('⏸️', T('foc.stalled', {ex: exN(x.exercise), w: global.GymCore && global.GymCore.wTxt ? global.GymCore.wTxt(x.weight) : N(x.weight) + ' kg'}),
      T(opts.readOnly || result.readOnly ? 'foc.stalledRo' : 'foc.stalledTip'));
  });
  result.ratios.forEach(function (x) {
    var d = ratioDef(x.key);
    var main = (d ? T(d.lk) : x.label) + (x.value == null ? '' : ' ' + N(Math.round(x.value * 100) / 100) + ':1');
    row('⚖️', main, d ? T(x.direction === 'a' ? d.ak : d.bk) : x.text);
  });

  if (!card.querySelector('.focus-row')) {
    if (opts.readOnly || result.readOnly) { el.style.display = 'none'; return; }
    card.appendChild(node('p', 'focus-empty', T('foc.balanced')));
  }
  el.appendChild(card);
}

/* ---- Home wiring (public build: Store.sessions() exists) ---- */
var seq = 0;
function refresh() {
  var el = document.getElementById(MOUNT);
  if (!el) return;
  if (!global.Store || !global.Store.sessions || !global.GymCore || !global.GymCore.insights) {
    el.style.display = 'none';
    return;
  }
  var my = ++seq;
  var inj = global.Store.get ? global.Store.get('injuries') : Promise.resolve([]);
  Promise.all([global.Store.sessions(), inj]).then(function (v) {
    if (my !== seq || !document.getElementById(MOUNT)) return;
    var db = global.GymCore.exerciseDb ? global.GymCore.exerciseDb() : [];
    render(document.getElementById(MOUNT), compute(v[0], db, Date.now(), v[1]), {});
  }).catch(function () {
    if (my === seq) el.style.display = 'none';
  });
}

global.Focus = {compute: compute, fromSnapshot: fromSnapshot, render: render, refresh: refresh};
})(window);
