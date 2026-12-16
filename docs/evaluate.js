/* Sollevo — workout evaluation (phase W).
 *
 * The calm read of a finished session, on the done screen: what went well, what can improve, which
 * lifts earned more next time and which should stay, and how today's work moved the goals the person
 * set (the training goal from onboarding plus up to three lift goals).
 *
 * Everything is DERIVED from the session the phone already has: live.exercises (done/target/last/best),
 * live.summary (volume, last_volume, PRs) and the stored `goal` / `liftGoals` lists. Nothing new is
 * stored, so editing or deleting the workout changes the evaluation with it. The weight advice is not
 * new maths either: it is GymCore.plannedNext(), the same rule book that draws Next time and plans the
 * next session. The training goal only chooses which facts to lead with, never a different target.
 *
 * Pure:  Evaluate.analyze({exercises, summary, goal, liftGoals}) -> result|null
 * Draw:  Evaluate.mount(el, live)
 * Done:  hooked from renderSummary() in index.html (computed again if the sheet is reopened)
 */
(function (global) {
'use strict';

var MAX_WELL = 3, MAX_IMPROVE = 3, MAX_NAMES = 4, MAX_GOALS = 3;
var DAY = 86400000;
var GOAL_NAMES = {strength: 'Strength', muscle: 'Muscle & tone', core: 'Core & mobility', general: 'General fitness'};
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* Translation (lang.js is loaded before this module in the app). Stored data stays English. */
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TL(k, en) { return global.I18n ? global.I18n.tOr(k, en) : en; }
function exn(n) { return global.I18n && global.I18n.exName ? global.I18n.exName(n) : n; }
function coachTx(s) { return global.I18n && global.I18n.tx ? global.I18n.tx(s, 'coach.') : s; }
function lnum(v) {          // a shown decimal in the locale (2.5 / 2,5), no grouping, as the old String(n)
  return global.I18n ? global.I18n.num(v, {maximumFractionDigits: 1, useGrouping: false}) : String(v);
}
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function round1(v) { return Math.round(num(v) * 10) / 10; }
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function fmtKg(v) { var n = round1(cvv(v)); return lnum(n === Math.round(n) ? Math.round(n) : n); }   // shown unit
function fmt(v) {
  var n = Math.round(num(v));
  if (global.I18n) return global.I18n.num(n, {maximumFractionDigits: 0});
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function pad(n) { return ('0' + n).slice(-2); }
function ds(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function day(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
function niceDate(iso) {
  var d = new Date(String(iso) + 'T12:00:00');
  if (isNaN(d.getTime())) return String(iso);
  if (global.I18n && global.I18n.lang() !== 'en') return global.I18n.date(d, {day: 'numeric', month: 'short'});
  return d.getDate() + ' ' + MONTHS[d.getMonth()];
}
function daysUntil(iso, now) {
  var t = new Date(String(iso) + 'T12:00:00').getTime();
  return isNaN(t) ? null : Math.ceil((day(t) - day(now == null ? Date.now() : now)) / DAY);
}
function dateOk(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d == null ? '' : d)); }
function esc(t) { return global.esc ? global.esc(t) : String(t == null ? '' : t); }

function doneSets(ex) {
  return asArray(ex && ex.done).filter(function (x) { return x && x.type !== 'warmup'; });
}
function targetRows(ex) { return asArray(ex && ex.target); }
function isTimed(ex) {
  return !!(ex && (ex.timed || (global.GymCore && global.GymCore.isTimed && global.GymCore.isTimed(ex.name))));
}
function setSec(x) {
  if (global.GymCore && global.GymCore.setSec) return global.GymCore.setSec(x);
  return num(has(x, 'duration_seconds') ? x.duration_seconds : x.sec, 0);
}
function setReps(x) { return num(has(x, 'reps') ? x.reps : x.r, 0); }
function setKg(x) { return num(has(x, 'weight_kg') ? x.weight_kg : x.w, 0); }
function e1rm(w, r) {
  if (global.GymCore && global.GymCore.e1rm) return global.GymCore.e1rm(w, r);
  w = num(w); r = num(r);
  return w > 0 && r > 0 ? Math.round(w * (1 + r / 30) * 10) / 10 : 0;
}
function bestE1rm(sets) {
  var best = 0;
  asArray(sets).forEach(function (x) { best = Math.max(best, e1rm(setKg(x), setReps(x))); });
  return best;
}
function rateOf(x) {
  var v = x && x.rpe != null && x.rpe !== '' ? Number(x.rpe) : NaN;
  return isFinite(v) && v >= 1 && v <= 10 ? v : null;
}
function firstName(name) { return String(name || '').replace(/ \(.*\)$/, ''); }
function nameList(names, max) {
  var n = asArray(names).slice(0, max || MAX_NAMES);
  if (!n.length) return '';
  if (n.length === 1) return n[0];
  if (global.I18n && global.I18n.list) return global.I18n.list(n);     // "a, b and c" / "a, b e c"
  return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}

/* One exercise's facts: planned vs done, misses, effort, volume, and what the coach would do next. */
function exerciseFacts(ex, now) {
  var timed = isTimed(ex), done = doneSets(ex), target = targetRows(ex);
  var planned = Math.max(target.length, done.length), missed = 0, missedSets = [];
  var rated = 0, rpeSum = 0, hard = 0, easy = 0, volume = 0;
  for (var i = 0; i < done.length; i++) {
    var d = done[i];
    volume += setKg(d) * setReps(d);
    var r = rateOf(d);
    if (r != null) { rated++; rpeSum += r; if (r >= 9.5) hard++; else if (r <= 6) easy++; }
    var t = target[Math.min(i, target.length - 1)];
    if (t) {
      if (timed ? (num(t.sec) > 0 && setSec(d) < num(t.sec)) : (num(t.r) > 0 && setReps(d) < num(t.r))) {
        missed++; missedSets.push(i);
      }
    }
  }
  var prior = num(ex && ex.best && ex.best.e1rm);
  var best = bestE1rm(done);
  var next = null;
  if (global.GymCore && global.GymCore.plannedNext && done.length) {
    try { next = global.GymCore.plannedNext(ex.name, done, ex.step); } catch (e) { next = null; }
  }
  return {name: ex.name, short: firstName(exn(ex.name)), timed: timed, done: done, target: target,
    planned: planned, logged: done.length, missed: missed, missedSets: missedSets,
    rated: rated, avgRpe: rated ? rpeSum / rated : null, hard: hard, easy: easy, volume: volume,
    prior: prior, best: best, next: next};
}

/* Stored lift goals -> valid rows, newest per exercise, at most three (mirrors Goals.clean). */
function cleanGoals(list, now) {
  var by = {}, out = [];
  asArray(list).forEach(function (r) {
    if (!r || typeof r.ex !== 'string' || !r.ex.trim()) return;
    var kg = Math.round(num(r.kg) * 100) / 100;   // as goals.js: 2 decimals (225 lb = 102.06 kg)
    if (!(kg > 0) || kg > 500) return;
    if (!dateOk(r.by) || !dateOk(r.set)) return;
    var row = {ex: r.ex.trim().slice(0, 60), kg: kg, by: String(r.by), set: String(r.set)};
    if (!by[row.ex] || row.set >= by[row.ex].set) by[row.ex] = row;
  });
  Object.keys(by).forEach(function (k) { out.push(by[k]); });
  out.sort(function (a, b) { return a.set < b.set ? -1 : a.set > b.set ? 1 : 0; });
  return out.slice(0, MAX_GOALS);
}

/* The goal lines for this session: only goals whose lift was trained today. */
function goalLines(goals, facts, now) {
  var by = {}, out = [];
  facts.forEach(function (f) { by[f.name] = f; });
  asArray(goals).forEach(function (g) {
    var f = by[g.ex];
    if (!f || !f.logged || !(f.best > 0)) return;
    var left = f.best >= g.kg - 1e-9 ? 0 : round1(g.kg - f.best);
    var days = daysUntil(g.by, now);
    if (!left) {
      out.push({name: f.short, done: true, text: T('eva.goal.reached', {name: f.short, kg: fmtKg(f.best), unit: U()})});
      return;
    }
    var gv = {name: f.short, kg: fmtKg(f.best), unit: U(), goal: fmtKg(g.kg), date: niceDate(g.by), left: fmtKg(left),
      prior: fmtKg(f.prior), days: days == null ? 0 : Math.max(0, days)};
    var txt = T(days != null ? 'eva.goal.nowDays' : 'eva.goal.now', gv);
    if (f.prior > 0 && f.best > f.prior + 1e-9) txt = T('eva.goal.up', gv);
    out.push({name: f.short, done: false, text: txt});
  });
  return out.slice(0, MAX_GOALS);
}

/* The one call the done screen and the tests use. */
function analyze(input) {
  input = input || {};
  var now = input.now == null ? Date.now() : input.now;
  var exs = asArray(input.exercises).filter(function (e) { return e && e.name && !e.cardio; });
  var facts = exs.map(function (e) { return exerciseFacts(e, now); }).filter(function (f) { return f.planned > 0 || f.logged > 0; });
  if (!facts.length) return null;                       // cardio-only or empty: the cardio card speaks for itself

  var s = input.summary || {};
  var goal = has(GOAL_NAMES, input.goal) ? input.goal : null;
  var totalPlanned = 0, totalDone = 0, missedTotal = 0, missing = 0;
  var rated = 0, rpeSum = 0, hard = 0, easy = 0, volume = 0, loggedVol = 0;
  var skipped = [], missedLines = [], up = [], steady = [], ease = [];
  facts.forEach(function (f) {
    totalPlanned += f.planned; totalDone += f.logged;
    missedTotal += f.missed; missing += Math.max(0, f.planned - f.logged);
    rated += f.rated; if (f.avgRpe != null) rpeSum += f.avgRpe * f.rated;
    hard += f.hard; easy += f.easy; volume += f.volume;
    if (f.target.length && !f.logged) skipped.push(f.short);
    if (f.missed) {
      missedLines.push(T(f.timed ? 'eva.missed.hold' : 'eva.missed.reps', {name: f.short, n: f.missed}));
    }
    if (f.next) {
      if (f.next.kind === 'up') up.push({name: f.short, text: f.next.text});
      else if (f.next.kind === 'down') ease.push({name: f.short, text: f.next.text});
      else steady.push({name: f.short, text: f.next.text});
    }
  });
  var avgRpe = rated ? rpeSum / rated : null;
  var vol = num(s.volume, volume);
  var lastVol = s.last_volume == null ? null : num(s.last_volume);
  var volDelta = lastVol > 0 && vol > 0 ? (vol - lastVol) / lastVol * 100 : null;
  var allDone = totalPlanned > 0 && totalDone >= totalPlanned && missedTotal === 0;
  var prNames = [];
  asArray(s.prs).forEach(function (p) {
    var n = p && p.ex ? firstName(exn(p.ex)) : '';
    if (n && prNames.indexOf(n) < 0) prNames.push(n);
  });

  var goals = goalLines(cleanGoals(input.liftGoals, now), facts, now);
  var reached = goals.filter(function (g) { return g.done; });

  /* ---------- what went well: the facts worth leading with ---------- */
  var well = [];
  var volTxt = fmt(cvv(vol));
  if (prNames.length) well.push(T('eva.well.pr', {names: nameList(prNames, 2)}));
  if (allDone) well.push(T('eva.well.allDone', {n: totalDone}));
  else if (totalDone > 0 && totalPlanned > 0) well.push(T('eva.well.someDone', {done: totalDone, planned: totalPlanned}));
  if (reached.length) well.push(T('eva.well.goalReached', {names: nameList(reached.map(function (g) { return g.name; }), 2), n: reached.length}));
  if (volDelta != null && volDelta >= 5) well.push(T('eva.well.volUp', {pct: String(Math.round(volDelta)), vol: volTxt, unit: U()}));
  else if (volDelta != null && Math.abs(volDelta) < 5 && vol > 0) well.push(T('eva.well.volSteady', {vol: volTxt, unit: U()}));
  if (rated >= 2 && hard === 0 && avgRpe != null && avgRpe <= 8.5) well.push(T('eva.well.effort', {rpe: lnum(round1(avgRpe))}));
  if (goal === 'strength' && up.length) well.push(T('eva.well.ready', {n: up.length}));
  if (goal === 'muscle' && allDone) well.push(T('eva.well.fullVolume'));
  if (goal === 'core') {
    var core = facts.filter(function (f) { return /plank|crunch|leg raise|abs|core|dead bug/i.test(f.name); });
    if (core.length) well.push(T('eva.well.core', {n: core.length}));
  }
  if (!well.length) well.push(T('eva.well.logged'));

  /* ---------- what can improve: plain, specific, never a scolding ---------- */
  var improve = [];
  missedLines.slice(0, 2).forEach(function (t) { improve.push(t); });
  if (hard >= 2) improve.push(T('eva.imp.hard', {n: hard}));
  if (skipped.length) improve.push(T('eva.imp.notLogged', {names: nameList(skipped)}));
  else if (missing > 0 && !allDone) improve.push(T('eva.imp.missing', {n: missing}));
  if (volDelta != null && volDelta <= -5) improve.push(T('eva.imp.volDown', {pct: String(Math.round(Math.abs(volDelta)))}));
  if (rated < totalDone / 2 && totalDone >= 2) improve.push(T('eva.imp.rate', {rated: rated, done: totalDone}));
  if (!improve.length) improve.push(T('eva.imp.none'));

  /* The training goal always gets a line of its own, so the cap on the two lists can never hide it. */
  var note = '';
  if (goal === 'muscle' && missing > 0) note = T('eva.note.muscle');
  else if (goal === 'strength' && !up.length) note = T('eva.note.strength');
  else if (goal === 'core') note = T('eva.note.core');

  /* ---------- the headline: one calm sentence ---------- */
  var headline;
  if (prNames.length) headline = T('eva.head.pr');
  else if (goal === 'strength' && up.length) headline = T('eva.head.strength', {n: up.length});
  else if (allDone && volDelta != null && volDelta >= 5) headline = T('eva.head.allMore');
  else if (allDone) headline = T('eva.head.all');
  else if (totalDone >= totalPlanned * 0.6) headline = T('eva.head.most');
  else headline = T('eva.head.logged');

  /* i18n-keys: profile.goal.strength profile.goal.muscle profile.goal.core profile.goal.general */
  return {
    headline: headline,
    goalName: goal ? TL('profile.goal.' + goal, GOAL_NAMES[goal]) : '',
    note: note,
    well: well.slice(0, MAX_WELL),
    improve: improve.slice(0, MAX_IMPROVE),
    more: up,
    steady: steady,
    ease: ease,
    goals: goals,
    counts: {planned: totalPlanned, done: totalDone, missed: missedTotal, missing: missing,
      rated: rated, hard: hard, easy: easy, avgRpe: avgRpe, volume: vol, lastVolume: lastVol, volDelta: volDelta}
  };
}

/* ---------- drawing ---------- */

function section(title, items) {
  if (!items || !items.length) return '';
  return '<div class="we-sec"><div class="we-k">' + esc(title) + '</div>' +
    items.map(function (t) { return '<div class="we-item">' + esc(t) + '</div>'; }).join('') + '</div>';
}
function nameRow(k, names, extra) {
  if (!names.length) return '';
  var shown = names.slice(0, MAX_NAMES);
  return '<div class="we-nrow"><span class="we-nk">' + esc(k) + '</span><span class="we-nv">' +
    esc(names.length > shown.length ? T('eva.andMore', {list: nameList(shown), n: names.length - shown.length}) : nameList(shown)) +
    (extra ? ' · ' + esc(extra) : '') + '</span></div>';
}
function html(r) {
  if (!r) return '';
  var more = r.more.map(function (x) { return x.name + ' ' + coachTx(x.text); });   // engine text is English; shown translated
  var steady = r.steady.map(function (x) { return x.name; });
  var ease = r.ease.map(function (x) { return x.name; });
  return '<div class="we">' +
    '<div class="we-h"><b>' + esc(T('eva.title')) + '</b>' + (r.goalName ? '<small>' + esc(T('eva.goalLabel', {goal: r.goalName})) + '</small>' : '') + '</div>' +
    '<p class="we-lead">' + esc(r.headline) + '</p>' +
    (r.note ? '<p class="we-goalnote">' + esc(r.note) + '</p>' : '') +
    section(T('eva.sec.well'), r.well) +
    section(T('eva.sec.improve'), r.improve) +
    ((more.length || steady.length || ease.length) ? '<div class="we-sec"><div class="we-k">' + esc(T('eva.sec.next')) + '</div>' +
      nameRow(T('eva.row.more'), more) + nameRow(T('eva.row.same'), steady) + nameRow(T('eva.row.ease'), ease) + '</div>' : '') +
    (r.goals.length ? '<div class="we-sec"><div class="we-k">' + esc(T('eva.sec.goals')) + '</div>' +
      r.goals.map(function (g) { return '<div class="we-item">' + esc(g.text) + '</div>'; }).join('') + '</div>' : '') +
    '<p class="we-note">' + esc(T('eva.footer')) + '</p>' +
    '</div>';
}

function mount(el, live) {
  if (!el) return Promise.resolve(null);
  live = live || {};
  var summary = live.summary || {};
  var Store = global.Store;
  var get = Store && Store.get ? function (k) {
    try { return Promise.resolve(Store.get(k)).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); }
  } : function () { return Promise.resolve(null); };
  return Promise.all([get('goal'), get('liftGoals')]).then(function (v) {
    var out = analyze({exercises: live.exercises, summary: summary, goal: v[0] || null, liftGoals: v[1] || []});
    el.innerHTML = out ? html(out) : '';
    el.style.display = out ? '' : 'none';
    return out;
  }).catch(function () {
    var out = null;
    try { out = analyze({exercises: live.exercises, summary: summary}); } catch (e) { out = null; }
    el.innerHTML = out ? html(out) : '';
    el.style.display = out ? '' : 'none';
    return out;
  });
}

global.Evaluate = {analyze: analyze, mount: mount, html: html, cleanGoals: cleanGoals, exerciseFacts: exerciseFacts};
})(window);
