#!/usr/bin/env node
/* Unit tests for GymCore.insights + Focus (the Focus card, phase A). No dependencies, no browser.
 *
 *   node tools/test_focus.js            -> "FOCUS TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_focus.js
 *
 * The clock is pinned (2026-12-08 10:00 local) so the 5-week window is fixed:
 * Mon 2 Nov 2026 .. Tue 8 Dec 2026. Fixtures cover under-trained / over-trained / stalled / ratios,
 * the empty state and warm-ups being ignored. The real-data copy is imported through gym_api's
 * existing Hevy importer and the resulting Focus output is printed.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

const win = {};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js']) new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
new Function('window', fs.readFileSync(path.join(SRC, 'focus.js'), 'utf8'))(win);
const G = win.GymCore, Focus = win.Focus;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function names(list) { return list.map(x => x.name || x.muscle || x.exercise); }
function ids(list) { return list.map(x => x.key || x.muscle || x.exercise); }

/* ---------- fixtures (same shape the app stores) ---------- */
const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();
const FROM = G.weekStart(NOW) - 4 * 7 * 86400000;

function session(dateISO, exercises, hour) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour || 18, 0, 0).getTime();
  return {start: start, end: start + 60 * 60000, title: 'Test ' + dateISO, exercises: exercises};
}
function sets(pairs, type) {
  return pairs.map(x => ({weight_kg: x[0], reps: x[1], set_type: type || 'normal'}));
}
const BENCH = w => ({'Bench Press (Barbell)': sets([[w, 5], [w, 5]])});
const ROW = w => ({'Bent Over Row (Barbell)': sets([[w, 8], [w, 8]])});
const SQUAT = w => ({'Squat (Barbell)': sets([[w, 5], [w, 5]])});
const dates = ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-02'];

/* ---------- 1. under-trained: lowest 2 muscles, exercise from gear they use ---------- */
const UNDER = dates.map(d => session(d, Object.assign({}, BENCH(60), ROW(60), SQUAT(80))));
const u = Focus.compute(UNDER, DB, NOW);
eq(u.empty, false, 'under: not empty (5 workouts)');
eq(u.workouts, 5, 'under: 5 workouts in the window');
eq(u.under.length, 2, 'under: capped at 2');
eq(names(u.under), ['Abs', 'Calves'], 'under: lowest muscles ranked first (new boxing library adds a barbell abs pick)');
eq(u.under[0].exercise, 'Landmine Rotation', 'under: abs pick uses barbell (used in the window)');
eq(u.under[1].exercise, 'Standing Calf Raise (Barbell)', 'under: calves pick uses barbell');
ok(u.under.every(x => x.setsPerWeek < 10), 'under: every row is under 10 sets a week');
ok(u.under[0].setsPerWeek <= u.under[1].setsPerWeek, 'under: ranked lowest first');

/* the engine's per-muscle weekly average is the same maths the body map uses */
const iu = G.insights(UNDER, {from: FROM, to: NOW});
eq(iu.perMuscleWeekly.chest, 2, 'insights: chest 10 sets over 5 weeks = 2 a week');
eq(iu.perMuscleWeekly.calves, 0, 'insights: calves have no work sets');
eq(iu.weeks, 5, 'insights: window is 5 Monday weeks');
eq(iu.groups, {push: 10, pull: 10, legs: 10, core: 10}, 'insights: group credit once per exercise');

/* ---------- 2. warm-ups are ignored everywhere ---------- */
const WARM = dates.slice(0, 4).map(d => session(d, BENCH(60)));
WARM.push(session('2026-11-11', {'Standing Calf Raise (Barbell)': sets([[40, 15], [50, 12], [60, 10], [70, 8], [80, 6]], 'warmup')}));
const iw = G.insights(WARM, {from: FROM, to: NOW});
eq(iw.perMuscleWeekly.calves, 0, 'warm-up: calf warm-ups add no work sets');
eq(iw.weekSets.calves.reduce((a, b) => a + b, 0), 0, 'warm-up: every weekly calf bucket stays 0');
const w = Focus.compute(WARM, DB, NOW);
ok(names(w.under).indexOf('Calves') < 0, 'warm-up: calf warm-ups do not put calves in the top two');

/* ---------- 3. over-trained: >22 sets/week in each of the last 3 weeks ---------- */
const HEAVY = [];
['2026-11-23', '2026-11-25', '2026-11-30', '2026-12-02', '2026-12-07', '2026-12-08'].forEach(d => {
  const ex = {};
  ex['Bench Press (Barbell)'] = sets(Array.from({length: 12}, () => [60, 5]));
  HEAVY.push(session(d, ex, d === '2026-12-08' ? 9 : 18));
});
HEAVY.push(session('2026-12-01', ROW(60)));
const o = Focus.compute(HEAVY, DB, NOW);
eq(o.empty, false, 'over: 7 workouts is enough');
eq(o.over.length, 1, 'over: only chest goes over');
eq(o.over[0].muscle, 'chest', 'over: chest is the over-trained muscle');
eq(o.over[0].setsPerWeek, 14.4, 'over: 72 sets over 5 weeks = 14.4 a week');
eq(o.over[0].weeks.slice(-3), [24, 24, 24], 'over: 24 sets in each of the last 3 weeks');
ok(!names(o.under).includes('Chest'), 'over: chest is not also suggested for more work');

/* ---------- 4. stalled: >=3 sessions, no e1RM PR in 8 weeks ---------- */
const STALL = [
  session('2026-10-01', {'Bench Press (Barbell)': sets([[85, 5], [85, 5]]), 'Bent Over Row (Barbell)': sets([[60, 8]])}),
  session('2026-11-03', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]]), 'Bent Over Row (Barbell)': sets([[62.5, 8]])}),
  session('2026-11-10', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]]), 'Bent Over Row (Barbell)': sets([[65, 8]])}),
  session('2026-11-17', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]]), 'Bent Over Row (Barbell)': sets([[67.5, 8]])}),
  session('2026-11-24', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]]), 'Bent Over Row (Barbell)': sets([[70, 8]])}),
  session('2026-12-01', {'Bench Press (Barbell)': sets([[80, 5]]), 'Squat (Barbell)': sets([[90, 5]])}),
  session('2026-12-07', {'Squat (Barbell)': sets([[95, 5]])})
];
const s = Focus.compute(STALL, DB, NOW);
eq(s.stalled.length, 1, 'stalled: capped at one lift');
eq(s.stalled[0].exercise, 'Bench Press (Barbell)', 'stalled: bench is the flat lift');
eq(s.stalled[0].weight, 80, 'stalled: shows the weight held');
eq(s.stalled[0].sessions, 5, 'stalled: five bench sessions in 8 weeks');
ok(!ids(s.stalled).includes('Bent Over Row (Barbell)'), 'stalled: a lift still setting PRs is not stalled');
const si = G.insights(STALL, {from: FROM, to: NOW, stallFrom: NOW - 56 * 86400000, stallTo: NOW});
eq(si.stalled.map(x => [x.ex, x.sessions]), [['Bench Press (Barbell)', 5]], 'stalled: insights agrees');

/* ---------- 5. ratios, only with >=4 workouts, phrased against own training ---------- */
const RATIO = dates.slice(0, 4).map(d => session(d, {
  'Bench Press (Barbell)': sets([[60, 5], [60, 5], [60, 5], [60, 5]]),
  'Bent Over Row (Barbell)': sets([[60, 8]])
}));
const r = Focus.compute(RATIO, DB, NOW);
eq(r.workouts, 4, 'ratio: four workouts');
ok(ids(r.ratios).includes('push_pull'), 'ratio: push:pull flagged (' + JSON.stringify(ids(r.ratios)) + ')');
const pp = r.ratios.filter(x => x.key === 'push_pull')[0];
eq(pp.value, 4, 'ratio: 16 push / 4 pull = 4:1');
eq(pp.text, 'more pushing than pulling', 'ratio: direction in plain words');
ok(r.ratios.every(x => x.value == null || x.value > 1.5 || x.value < 1 / 1.5), 'ratio: only clear imbalances');
const few = Focus.compute(RATIO.slice(0, 3), DB, NOW);
eq(few.ratios, [], 'ratio: fewer than 4 workouts shows no ratios');
eq(few.empty, true, 'empty: fewer than 4 workouts is the empty state');

/* ---------- 6. empty state: one line, no half-suggestions ---------- */
const e = Focus.compute(RATIO.slice(0, 3), DB, NOW);
eq([e.empty, e.under, e.over, e.stalled, e.ratios], [true, [], [], [], []], 'empty: every list stays empty');
const doc = fakeDom();
Focus.render(doc.el, e, {});
eq(doc.text(), 'Focus areas5 weeksLog a few more workouts to see your focus areas.', 'empty: renders the one encouraging line');

/* ---------- 7. real data copy: import with gym_api's existing importer, then print ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  /* gym_api._workout_json gives {name, sets:[{w,r,type}]}: map it to the store shape, then normalise */
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const rr = Focus.compute(sessions, DB, new Date(2026, 11, 10, 12, 0, 0).getTime());
  ok(rr && rr.workouts > 0, 'real data: workouts found (' + (rr && rr.workouts) + ')');
  console.log('real data (' + sessions.length + ' workouts): empty=' + rr.empty +
    ' under=[' + rr.under.map(x => x.name + '→' + x.exercise + ' ' + x.setsPerWeek + '/wk').join('; ') + ']' +
    ' over=[' + rr.over.map(x => x.muscle + ' ' + x.weeks.join('/')).join('; ') + ']' +
    ' stalled=[' + rr.stalled.map(x => x.exercise + ' ' + x.weight + 'kg ' + x.sessions + 'x').join('; ') + ']' +
    ' ratios=[' + rr.ratios.map(x => x.key + ' ' + x.value).join('; ') + ']');
  /* the real data is full history: every exercise must map to a muscle, and nothing may overflow a week */
  ok(Object.keys(G.insights(sessions, {from: FROM, to: NOW}).perMuscleWeekly).length >= 18, 'real data: all muscles in the weekly table');
}

console.log(fails ? 'FOCUS TESTS FAILED (' + fails + ')' : 'FOCUS TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

function realSessions() {
  if (!fs.existsSync(CSV)) return {error: 'missing ' + CSV};
  const script = [
    'import csv, json, sys',
    'sys.path.insert(0, ' + JSON.stringify(path.resolve(SRC, '..', '..')) + ')',
    'import gym_api',
    'rows = list(csv.DictReader(open(' + JSON.stringify(CSV) + ', newline="")))',
    'groups = {}',
    'for r in rows:',
    '    if not (r.get("start_time") or "").strip(): continue',
    '    groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)',
    'out = [gym_api._workout_json("real|" + t + "|" + s, "hevy", rs) for (t, s), rs in groups.items()]',
    'print("FOCUS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('FOCUS') === 0).pop();
  if (!line) return {error: 'importer printed no FOCUS line'};
  try { return {rows: JSON.parse(line.slice(5))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* a tiny DOM good enough for Focus.render (textContent + appendChild + querySelector) */
function fakeDom() {
  function El(tag) { this.tag = tag; this.children = []; this.className = ''; this.style = {}; this.attrs = {}; this._t = ''; }
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
  El.prototype.querySelector = function (sel) {
    if (sel.charAt(0) !== '.') return null;
    const cls = sel.slice(1);
    for (let i = 0; i < this.children.length; i++) {
      const c = this.children[i];
      if ((' ' + c.className + ' ').indexOf(' ' + cls + ' ') >= 0) return c;
      const n = c.querySelector ? c.querySelector(sel) : null;
      if (n) return n;
    }
    return null;
  };
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._t + this.children.map(c => c.textContent).join(''); },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {set: function () { this._t = ''; this.children = []; }});
  const el = new El('div');
  global.document = {createElement: function (t) { return new El(t); }, getElementById: function () { return null; }};
  return {el: el, text: function () { return el.textContent; }};
}
