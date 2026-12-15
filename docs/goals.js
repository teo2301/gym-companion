/* Sollevo — lift goals (phase L).
 *
 * One stored list, `liftGoals`: at most three active goals per lifter.
 *   {ex, kg, by, set, celebrated}
 *     ex   the exercise name, as the app logs it
 *     kg   the target estimated 1RM in kg
 *     by   the day it should be reached (YYYY-MM-DD)
 *     set  the day the goal was set (the bar starts from the best 1RM on or before this day)
 *     celebrated  the day the "goal reached" sheet was shown (optional, keeps it to once)
 *
 * Everything else is derived, never stored: "Done" is simply best e1RM >= kg, the starting point
 * comes from history, and the pace is the same least-squares trend Progress uses (GymCore.e1rmFit).
 * So editing or deleting a workout can never leave a stale "Done" behind.
 *
 * Where it shows: the "Set goal" button on an exercise (Progress → exercise detail) writes it, and
 * Home's one "This week" card adds a goal row (ranked against the quests by how close it is to done).
 * That card is capped at three rows, so goals never make Home longer.
 *
 * Pure:  Goals.clean / Goals.status / Goals.rowsFor / Goals.suggest / Goals.label
 * Store: Goals.load / Goals.save / Goals.setGoal / Goals.clear
 * Draw:  Goals.cardRows (Home card rows), Goals.renderExercise (the exercise card), Goals.sheet
 * Home:  Goals.ensure() (loads + recomputes, called before the card draws), Goals.refresh()
 */
(function (global) {
'use strict';

var KEY = 'liftGoals';
var MAX = 3;                     // active goals: the Home card holds three rows in all
var DAY = 86400000;
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

var state = {rows: [], sig: null};

function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function pad(n) { return ('0' + n).slice(-2); }
function ds(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function day(iso) { return new Date(String(iso) + 'T12:00:00').getTime(); }
function dateOk(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d == null ? '' : d)); }
function round1(v) { return Math.round(v * 10) / 10; }
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function fmtKg(v) { return String(Math.round(cvv(v) * 10) / 10); }   // shown unit, to 0.1 (also an input value: keeps the dot)
function fmtKgD(v) { var x = Math.round(cvv(v) * 10) / 10; return global.I18n ? global.I18n.num(x) : String(x); }   // shown, not typed
function r2(v) { return Math.round(v * 100) / 100; }   // a goal's kg keeps 2 decimals, so 225 lb (102.06 kg) reads back as 225
function niceDate(iso) { var d = new Date(String(iso) + 'T12:00:00'); return global.I18n ? global.I18n.date(d, {day: 'numeric', month: 'short'}) : d.getDate() + ' ' + MONTHS[d.getMonth()]; }
function esc(t) { return global.esc ? global.esc(t) : String(t == null ? '' : t); }
/* Shown text in the language (lang/*.json, goals.*). The status words and errors stay English in the data
 * (tests and the stored list read them); L() swaps them on the way to the screen, English when no I18n. */
function L(k, en, v) { return global.I18n ? global.I18n.tOr(k, en, v) : en; }
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : esc(k); }
function EX(n) { return global.I18n ? global.I18n.exName(n) : n; }
/* i18n-keys: goals.pace.done goals.pace.waiting goals.pace.behind goals.pace.on goals.err.ex goals.err.kg goals.err.date
   goals.err.future goals.err.max goals.targetAriaKg goals.targetAriaLb */
function paceText(st) {
  return st.done && st.reached ? L('goals.doneReached', 'Done \u00b7 reached ' + niceDate(st.reached), {d: niceDate(st.reached)})
    : L('goals.pace.' + st.pace, st.text);
}
var ERRS = {'Pick an exercise first': 'ex', 'Enter a target weight': 'kg', 'Pick a date': 'date',
  'Pick a date after today': 'future', 'Three goals at a time \u2014 clear one first': 'max'};
function errText(e) { return ERRS[e] ? L('goals.err.' + ERRS[e], e) : e; }

/* ---------- the stored list ---------- */

/* Whole list -> clean rows, oldest goal first. A row needs a name, a positive target and both dates;
 * a duplicated exercise keeps its latest goal (one goal per lift, so "Change goal" just replaces it). */
function clean(list) {
  var by = {};
  (Array.isArray(list) ? list : []).forEach(function (r) {
    if (!r || typeof r.ex !== 'string' || !r.ex.trim()) return;
    var kg = r2(num(r.kg));
    if (!(kg > 0) || kg > 500) return;                      // a typo, not a target
    if (!dateOk(r.by) || !dateOk(r.set)) return;
    var row = {ex: r.ex.trim().slice(0, 60), kg: kg, by: String(r.by), set: String(r.set)};
    if (dateOk(r.celebrated)) row.celebrated = String(r.celebrated);
    var prev = by[row.ex];
    if (!prev || row.set >= prev.set) by[row.ex] = row;
  });
  return Object.keys(by).map(function (k) { return by[k]; })
    .sort(function (a, b) { return a.set < b.set ? -1 : a.set > b.set ? 1 : 0; });
}
function forExercise(list, ex) {
  var rows = clean(list);
  for (var i = 0; i < rows.length; i++) if (rows[i].ex === ex) return rows[i];
  return null;
}
function load() {
  if (!global.Store || !global.Store.get) return Promise.resolve([]);
  return global.Store.get(KEY).then(function (v) { return clean(v); }, function () { return []; });
}
function save(list) {
  var rows = clean(list);
  if (!global.Store || !global.Store.set) return Promise.resolve(rows);
  return global.Store.set(KEY, rows).then(function () { state.sig = null; return rows; });
}

/* ---------- the maths (history in, one status out) ---------- */

/* The bar starts at the best e1RM on or before the day the goal was set (so later goals on the same
 * lift start from where the last one ended); with no earlier session, the first session is the start. */
function startOf(setDate, pts) {
  var P = (Array.isArray(pts) ? pts : []).filter(function (p) { return p && num(p.e1rm) > 0; }), best = null;
  P.forEach(function (p) { if (p.date <= setDate && (!best || num(p.e1rm) > best.e1rm)) best = {date: p.date, e1rm: num(p.e1rm)}; });
  if (!best && P.length) best = {date: P[0].date, e1rm: num(P[0].e1rm)};
  return best;
}
/* best e1RM, first day it reached the target, and the pace: done | waiting | on | behind.
 * `waiting` is the plan's own wording: fewer than 4 sessions since the goal was set. */
function status(goal, pts, now) {
  now = now == null ? Date.now() : now;
  var P = (Array.isArray(pts) ? pts : []).filter(function (p) { return p && num(p.e1rm) > 0; });
  var start = startOf(goal.set, P), startKg = start ? start.e1rm : 0;
  var since = P.filter(function (p) { return p.date >= goal.set; });
  var best = startKg, reached = null;
  since.forEach(function (p) {
    if (num(p.e1rm) > best) best = num(p.e1rm);
    if (!reached && num(p.e1rm) >= goal.kg - 1e-9) reached = p.date;
  });
  var done = best >= goal.kg - 1e-9;
  var span = goal.kg - startKg;
  var pct = done ? 1 : span > 0 ? (best - startKg) / span : 0;
  pct = Math.max(0, Math.min(1, pct));
  var left = Math.round((day(goal.by) - day(ds(now))) / DAY);
  var pace, text;
  if (done) { pace = 'done'; text = 'Done'; }
  else if (since.length < 4) { pace = 'waiting'; text = 'Log 4 sessions to see your pace'; }
  else {
    var F = global.GymCore && global.GymCore.e1rmFit ? global.GymCore.e1rmFit(since, now) : null;
    if (!F || !(F.perDay > 0)) { pace = 'behind'; text = 'Behind'; }
    else {
      var fit = F.fitNow;
      pace = now + ((goal.kg - fit) / F.perDay) * DAY <= day(goal.by) ? 'on' : 'behind';
      text = pace === 'on' ? 'On pace' : 'Behind';
    }
  }
  return {start: startKg, best: best, reached: reached, done: done, pct: pct, pace: pace, text: text,
    daysLeft: left, setsSince: since.length};
}

/* A goal with its history and status, ready to draw. */
function row(goal, pts, now) {
  var st = status(goal, pts, now);
  return {goal: goal, pts: pts, st: st, ratio: st.pct, label: label(goal), detail: detail(goal, st)};
}
function label(goal) { return EX(goal.ex); }
/* "72.5 → 80 kg by 1 Mar" (plain words, arrows allowed: the app already uses them in the coach lines). */
function detail(goal, st) {
  return L('goals.detail', fmtKg(st.start) + ' \u2192 ' + fmtKg(goal.kg) + ' ' + U() + ' by ' + niceDate(goal.by),
    {from: fmtKgD(st.start), to: fmtKgD(goal.kg) + ' ' + U(), d: niceDate(goal.by)});
}
/* A starting target for the sheet: 5% above the best e1RM, on the app's 0.5 kg step, at least one step up. */
function suggest(pts, name) {
  var G = global.GymCore, st = 0.5, best = 0;
  if (G && G.step) st = num(G.step(name), 0.5) || 0.5;
  (Array.isArray(pts) ? pts : []).forEach(function (p) { if (num(p && p.e1rm) > best) best = num(p.e1rm); });
  if (!(best > 0)) return null;
  return Math.ceil(best * 1.05 / st) * st;
}

/* ---------- reading history: one pass of sessions, then GymCore.history per goal ---------- */

function canLoad() {
  return !!(global.Store && global.Store.sessions && global.Store.get && global.GymCore);
}
function history(goal, sessions) {
  var G = global.GymCore;
  var h = G && G.history ? G.history(goal.ex, {sessions: sessions}) : null;
  return (h && h.sessions) || [];
}
function build(goals, sessions, now) {
  return goals.map(function (g) { return row(g, history(g, sessions), now); });
}
function signature(goals, sessions) {
  var last = sessions && sessions.length ? (sessions[sessions.length - 1].date_str || sessions[sessions.length - 1].date || '') : '';
  return JSON.stringify(goals) + '|' + (sessions ? sessions.length : 0) + '|' + last;
}
/* Load the goals, work out every status off the workout history, and keep the rows for the Home card
 * (which draws synchronously). Cheap enough to redo on each Home render: three history passes at most. */
function ensure(now) {
  if (!canLoad()) { state.rows = []; return Promise.resolve(state.rows); }
  return Promise.all([load(), global.Store.sessions()]).then(function (v) {
    var goals = v[0], sessions = Array.isArray(v[1]) ? v[1] : [];
    var sig = signature(goals, sessions);
    if (sig === state.sig) return state.rows;
    state.sig = sig;
    state.rows = build(goals, sessions, now || Date.now());
    return state.rows;
  }).catch(function () { return state.rows; });
}

/* ---------- writing a goal ---------- */

function activeCount(list) { return clean(list).length; }

/* Add or replace the goal for one lift. `row` = {ex, kg, by}. Refuses a fourth active goal, a target
   that is not above the current best 1RM, and a date in the past. Resolves {ok, rows, error}. */
function setGoal(list, row, now) {
  now = now == null ? Date.now() : now;
  var rows = clean(list), ex = row && typeof row.ex === 'string' ? row.ex.trim() : '';
  var kg = r2(num(row && row.kg)), by = String((row && row.by) || '');
  if (!ex) return Promise.resolve({ok: false, error: 'Pick an exercise first', rows: rows});
  if (!(kg > 0)) return Promise.resolve({ok: false, error: 'Enter a target weight', rows: rows});
  if (!dateOk(by)) return Promise.resolve({ok: false, error: 'Pick a date', rows: rows});
  if (day(by) <= day(ds(now))) return Promise.resolve({ok: false, error: 'Pick a date after today', rows: rows});
  var have = forExercise(rows, ex);
  if (!have && rows.length >= MAX) return Promise.resolve({ok: false, error: 'Three goals at a time \u2014 clear one first', rows: rows});
  rows = rows.filter(function (r) { return r.ex !== ex; });
  rows.push({ex: ex, kg: kg, by: by, set: ds(now)});
  return save(rows).then(function (out) { return {ok: true, rows: out}; });
}
function clear(ex) {
  return load().then(function (rows) {
    return save(rows.filter(function (r) { return r.ex !== ex; }));
  });
}

/* ---------- drawing: Home's "This week" card ---------- */

function goalNode(r) {
  var el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  };
  var n = el('div', 'twrow glrow' + (r.st.done ? ' done' : ''));
  var ic = el('span', 'twq', '\uD83C\uDFAF');
  ic.setAttribute('aria-hidden', 'true');
  var t = el('div', 'twt');
  t.appendChild(el('b', null, r.label));
  t.appendChild(el('span', null, r.detail));
  t.appendChild(el('span', null, paceText(r.st)));
  var bar = el('span', 'twbar');
  var fill = el('i');
  fill.style.width = Math.max(2, Math.min(100, Math.round(100 * r.st.pct))) + '%';
  bar.appendChild(fill);
  n.appendChild(ic); n.appendChild(t); n.appendChild(bar);
  return n;
}
/* Rows for the shared Home card: {ratio, node}. Achieve sorts them against the quests and keeps three. */
function cardRows() {
  return state.rows.map(function (r) { return {ratio: r.ratio, kind: 'goal', node: goalNode(r)}; });
}
/* The full list in the "See all" sheet: one row per goal, tapping it opens that exercise. */
function sheetRows(rows) {
  return rows.map(function (r) {
    return '<button class="twlrow glsr" data-ex="' + esc(r.goal.ex) + '" type="button">' +
      '<span class="twq" aria-hidden="true">\uD83C\uDFAF</span>' +
      '<div class="twt"><b>' + esc(r.label) + '</b><span>' + esc(r.detail) + '</span>' +
      '<span>' + esc(paceText(r.st)) + '</span></div></button>';
  }).join('');
}
function wireSheetRows(root) {
  if (!root || !root.querySelectorAll) return;
  Array.prototype.forEach.call(root.querySelectorAll('.glsr'), function (b) {
    b.onclick = function () {
      if (global.buzz) global.buzz();
      if (global.closeSheet) global.closeSheet();
      var name = b.getAttribute('data-ex');
      if (name && global.Progress && global.Progress.exercise) global.Progress.exercise(name);
    };
  });
}

/* ---------- drawing: the exercise card ---------- */

function renderExercise(el, name, pts) {
  if (!el) return Promise.resolve();
  return load().then(function (rows) {
    var g = forExercise(rows, name);
    if (!g) {
      el.innerHTML = '<p class="pgsub">' + TH('goals.setIntro') + '</p>' +
        '<button class="twbtn" id="exGoalSet" type="button">' + TH('goals.setGoal') + '</button>';
      var b = document.getElementById('exGoalSet');
      if (b) b.onclick = function () { if (global.buzz) global.buzz(); sheet(name, pts); };
      return;
    }
    var st = status(g, pts);
    el.innerHTML = '<div class="glbig"><b>' + esc(fmtKgD(st.best)) + '</b><small>' + TH('goals.bestNow') + '</small>' +
      '<span>' + TH('goals.targetBy', {w: fmtKgD(g.kg) + ' ' + U(), d: niceDate(g.by)}) + '</span></div>' +
      '<div class="glbar"><i style="width:' + Math.max(2, Math.round(100 * st.pct)) + '%"></i></div>' +
      '<p class="pgsub">' + esc(paceText(st)) +
      (st.daysLeft >= 0 ? ' \u00b7 ' + esc(T('goals.daysLeft', {n: st.daysLeft})) : '') + '</p>' +
      '<div class="glacts"><button class="twbtn" id="exGoalSet" type="button">' + TH('goals.change') + '</button>' +
      '<button class="twbtn" id="exGoalClear" type="button">' + TH('goals.clear') + '</button></div>';
    var s = document.getElementById('exGoalSet'), c = document.getElementById('exGoalClear');
    if (s) s.onclick = function () { if (global.buzz) global.buzz(); sheet(name, pts); };
    if (c) c.onclick = function () {
      if (global.buzz) global.buzz();
      clear(name).then(function () {
        if (global.toastOk) global.toastOk(T('goals.cleared'));
        renderExercise(el, name, pts);
        refresh();
      });
    };
  }).catch(function () {});
}

/* ---------- the sheet: target + date ---------- */

function sheet(name, pts) {
  if (!global.openSheet) return Promise.resolve();
  return load().then(function (rows) {
    var g = forExercise(rows, name), st0 = g ? status(g, pts) : null;
    var base = suggest(pts, name);
    var kgv = g ? g.kg : base;
    if (!(kgv > 0)) { if (global.toast) global.toast(T('goals.logFirst', {name: EX(name)})); return; }
    var today = ds(Date.now());
    var byv = g ? g.by : ds(Date.now() + 56 * DAY);
    var step = U() === 'lb' ? 2.5 : 0.5;            // the input is in the shown unit
    global.openSheet('<h2 style="margin:0 0 4px;font-size:22px">' + TH('goals.sheetTitle', {name: EX(name)}) + '</h2>' +
      '<p class="sub" style="margin-bottom:10px">' + TH('goals.sheetIntro') + ' ' +
      (st0 ? TH('goals.startedFrom', {w: fmtKgD(st0.start) + ' ' + U(), d: niceDate(g.set)}) + ' ' : '') +
      TH('goals.atMost3') + '</p>' +
      '<label class="glf" for="glKg"><span>' + TH('goals.target1rm') + '</span><input class="txt num" id="glKg" type="number" inputmode="decimal" step="' + step +
        '" min="' + step + '" max="' + (U() === 'lb' ? 1100 : 500) + '" value="' + esc(fmtKg(kgv)) + '" aria-label="' + TH(U() === 'lb' ? 'goals.targetAriaLb' : 'goals.targetAriaKg') + '"></label>' +
      '<label class="glf" for="glBy"><span>' + TH('goals.by') + '</span><input class="txt num" id="glBy" type="date" min="' + today + '" value="' + esc(byv) + '" aria-label="' + TH('goals.byAria') + '"></label>' +
      '<p class="pgsub" id="glHint">' + esc(L('goals.err.future', 'Pick a date after today.')) + '</p>' +
      '<button class="log" id="glSave" type="button">' + TH('goals.save') + '</button>' +
      (g ? '<button class="twbtn" id="glClear" type="button">' + TH('goals.clearGoal') + '</button>' : ''));
    var saveB = document.getElementById('glSave'), clearB = document.getElementById('glClear');
    if (saveB) saveB.onclick = function () {
      var kgEl = document.getElementById('glKg'), byEl = document.getElementById('glBy');
      var kgv2 = U() === 'lb' ? r2(num(kgEl && kgEl.value) * 0.45359237) : r2(num(kgEl && kgEl.value)), byv2 = String((byEl && byEl.value) || '');
      if (global.buzz) global.buzz(12);
      setGoal(rows, {ex: name, kg: kgv2, by: byv2}).then(function (res) {
        if (!res.ok) {
          var hint = document.getElementById('glHint');
          if (hint) hint.textContent = errText(res.error);
          if (global.toast) global.toast(errText(res.error));
          return;
        }
        if (global.closeSheet) global.closeSheet();
        if (global.toastOk) global.toastOk(T('goals.saved'));
        refresh();
        if (global.Progress && global.Progress.exercise) global.Progress.exercise(name);   // reopen with the new card
      }).catch(function () { if (global.toast) global.toast(T('goals.couldNotSave')); });
    };
    if (clearB) clearB.onclick = function () {
      if (global.buzz) global.buzz();
      clear(name).then(function () {
        if (global.closeSheet) global.closeSheet();
        if (global.toastOk) global.toastOk(T('goals.cleared'));
        refresh();
        if (global.Progress && global.Progress.exercise) global.Progress.exercise(name);
      });
    };
  });
}

/* ---------- Home: recompute, celebrate a reached goal once ---------- */

function quiet(fn) {
  var tries = 0;
  var t = setInterval(function () {
    if (++tries > 40) { clearInterval(t); return; }               // give up quietly after ~20s
    var s = document.getElementById('sheet');
    if (s && s.classList.contains('on')) return;
    var lv = document.getElementById('lvup');
    if (lv && lv.classList.contains('on')) return;                // never under a level-up screen
    if (global.cur && global.cur !== 'home') return;
    if (global.live) return;                                     // never over a workout in progress
    clearInterval(t);
    fn();
  }, 500);
}
function celebrate(r) {
  if (!global.openSheet) return;
  global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('goals.reached') + '</h2>' +
    '<p class="sub" style="margin-bottom:10px">' + TH('goals.reachedText', {name: EX(r.goal.ex), w: fmtKgD(r.goal.kg) + ' ' + U(),
      d: niceDate(r.st.reached || ds(Date.now()))}) + '</p>' +
    '<button class="twbtn" id="glDone" type="button">' + TH('goals.done') + '</button>');
  var b = document.getElementById('glDone');
  if (b) b.onclick = function () { if (global.closeSheet) global.closeSheet(); };
}
/* Mark the goal's celebration as shown, so it happens once. It is marked when the sheet is actually
 * shown (not when it is queued), so a moment spent in a workout costs nothing and the next Home visit
 * tries again. */
function markCelebrated(ex) {
  return load().then(function (rows) {
    var any = false;
    rows.forEach(function (g) { if (g.ex === ex && !g.celebrated) { g.celebrated = ds(Date.now()); any = true; } });
    if (!any) return null;
    return save(rows).then(function () {
      state.sig = null;
      if (global.Achieve && global.Achieve.refresh) global.Achieve.refresh();
    });
  }).catch(function () {});
}

var celebrating = false;
function refresh() {
  return ensure().then(function (rows) {
    var fresh = rows.filter(function (r) { return r.st.done && !r.goal.celebrated; })[0];
    if (!fresh || celebrating) return null;
    celebrating = true;
    quiet(function () {
      celebrating = false;
      celebrate(fresh);
      markCelebrated(fresh.goal.ex);
    });
    return null;
  }).catch(function () {});
}

global.Goals = {
  KEY: KEY, MAX: MAX,
  clean: clean, forExercise: forExercise, load: load, save: save, setGoal: setGoal, clear: clear,
  startOf: startOf, status: status, row: row, detail: detail, label: label, suggest: suggest,
  build: build, cardRows: cardRows, sheetRows: sheetRows, wireSheetRows: wireSheetRows,
  renderExercise: renderExercise, sheet: sheet, ensure: ensure, refresh: refresh,
  rows: function () { return state.rows; }
};
})(window);
