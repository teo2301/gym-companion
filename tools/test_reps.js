#!/usr/bin/env node
/* Unit tests for rep records (phase M): the new `reps` PR kind in GymCore.stats and the live GymCore.markPr.
 *
 *   node tools/test_reps.js           -> "REPS TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_reps.js
 *
 * A rep record = more reps than ever before at a weight that had already been lifted (warm-ups never count).
 * Acceptance: on the real-data copy every e1rm/weight PR stays byte-identical to the baseline engine, and the
 * new rep-record list is printed here for review. JS/Python markPr parity lives in tools/test_reps.py.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const BASE_SRC = path.join(BASELINE, 'gym_src');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- fixtures (same shape the app stores) ---------- */

function session(dateISO, exercises) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, 18, 0, 0).getTime();
  return {start: start, end: start + 60 * 60000, title: 'Reps ' + dateISO, exercises: exercises};
}
function set(w, r, type) { return {weight_kg: w, reps: r, set_type: type || 'normal'}; }
const BENCH = 'Bench Press (Barbell)';

/* One lift, one weight at a time, so each expected record is easy to read:
 *   W1  110x5  - first ever: no record of any kind
 *   W2  100x6  - first time at 100: no rep record
 *   W3  100x7  - more reps at a weight already lifted -> rep record
 *   W4  100x12 warm-up + 100x7 work - the warm-up is ignored, so no record
 *   W5  110x6  - e1RM record (and a rep record too, but e1RM wins)
 *   W6   90x8  - first time at 90: no rep record
 *   W7   90x9 + 90x8 - the second set is not better than the first
 */
const HISTORY = [
  session('2026-01-05', {[BENCH]: [set(110, 5), set(110, 5)]}),
  session('2026-01-12', {[BENCH]: [set(100, 6)]}),
  session('2026-01-19', {[BENCH]: [set(100, 7)]}),
  session('2026-01-26', {[BENCH]: [set(100, 12, 'warmup'), set(100, 7)]}),
  session('2026-02-02', {[BENCH]: [set(110, 6)]}),
  session('2026-02-09', {[BENCH]: [set(90, 8)]}),
  session('2026-02-16', {[BENCH]: [set(90, 9), set(90, 8)]})
];

const st = G.stats(G.normalizeSessions(HISTORY), []);
const kinds = st.prs.map(function (p) { return [p.date, p.kind, p.w, p.r]; });
eq(kinds, [
  ['2026-01-19', 'reps', 100, 7],
  ['2026-02-02', 'e1rm', 110, 6],
  ['2026-02-16', 'reps', 90, 9]
], 'fixtures: exactly the expected records (first-time weights and warm-ups never count)');

const repPr = st.prs.filter(function (p) { return p.kind === 'reps'; });
eq(repPr.length, 2, 'fixtures: two rep records');
eq(repPr[0].ex, BENCH, 'fixtures: rep record exercise');
eq(repPr[0].e1rm, 123.3, 'fixtures: rep record carries its e1RM');
ok(st.prs.every(function (p) { return ['e1rm', 'weight', 'reps'].indexOf(p.kind) >= 0; }), 'fixtures: only the three known kinds');

/* a warm-up-only session after a work set: workSets falls back to the sets, but the mixed workout above is enough */
const warmOnly = G.stats(G.normalizeSessions(HISTORY.concat([
  session('2026-02-23', {[BENCH]: [set(100, 20, 'warmup'), set(100, 6)]})
])), []);
eq(warmOnly.prs.filter(function (p) { return p.kind === 'reps'; }).length, 2, 'fixtures: a warm-up set at a higher rep count is not a rep record');

/* rep records at different weights are independent */
const multi = G.stats(G.normalizeSessions([
  session('2026-03-01', {[BENCH]: [set(110, 5), set(80, 8), set(60, 10)]}),
  session('2026-03-08', {[BENCH]: [set(80, 9), set(60, 11)]})
]), []);
eq(multi.prs.filter(function (p) { return p.kind === 'reps'; }).map(function (p) { return [p.w, p.r]; }),
  [[80, 9], [60, 11]], 'fixtures: each weight gets its own rep record, in workout order');

/* ---------- markPr (the live engine) ---------- */
function ex(best, done) { return {best: best, done: done || []}; }

eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), 100, 6), 'reps', 'markPr: 6 beats 5 at a weight lifted before');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), 100, 5), null, 'markPr: same reps is not a record');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), 100, 4), null, 'markPr: fewer reps is not a record');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), 120, 1), 'weight', 'markPr: a brand-new heavier weight is a weight record');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {}}), 100, 6), null, 'markPr: a weight lifted for the first time is never a rep record');
eq(G.markPr(ex({e1rm: 100, max_w: 100, reps: {'100000': 5}}), 100, 6), 'e1rm', 'markPr: an e1RM record keeps priority over a rep record');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {}}, [{w: 95, r: 8}]), 95, 9), 'reps', 'markPr: an earlier set in this session counts as "lifted before"');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {}}, [{w: 95, r: 9}]), 95, 9), null, 'markPr: it must be more than the session best too');
eq(G.markPr(ex({e1rm: 130, max_w: 110}, [{w: 95, r: 8}]), 95, 9), 'reps', 'markPr: an old plan without the reps map still works');
eq(G.markPr(ex({e1rm: 0, max_w: 0, reps: {}}), 0, 12), null, 'markPr: bodyweight sets (0 kg) are never rep records');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), 100, 0), null, 'markPr: zero reps is not a record');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'102500': 3}}), 102.5, 4), 'reps', 'markPr: half-kilo weights key exactly');
eq(G.markPr(ex({e1rm: 130, max_w: 110, reps: {'100000': 5}}), '100', '6'), 'reps', 'markPr: numeric strings behave like numbers');

/* ---------- buildPlan seeds the live engine with per-weight rep bests ---------- */
const plan = G.buildPlan({sessions: G.normalizeSessions(HISTORY), bodyweight: 80, sex: 'male',
  routines: {templates: {Push: [{name: BENCH, ss: ''}]}, hidden: []}});
const planEx = plan.routines.filter(function (r) { return r.name === 'Push'; })[0].exercises[0];
eq(planEx.best.reps, {'110000': 6, '100000': 7, '90000': 9}, 'plan: best.reps is the max reps at every weight ever lifted');
let live = G.applyOp({version: 0, session: null}, {op: 'start', sid: 'reps', routine: 'Push', t: 1000,
  exercises: [JSON.parse(JSON.stringify(planEx))]});
live = G.applyOp(live, {op: 'log', ex: 0, w: 100, r: 8, t: 2000});
eq(live.session.exercises[0].done[0].pr, 'reps', 'live: 100x8 is a rep record against the seeded 100x7');
live = G.applyOp(live, {op: 'log', ex: 0, w: 100, r: 8, t: 3000});
eq(live.session.exercises[0].done[1].pr, null, 'live: logging 100x8 again is not a new record');
live = G.applyOp(live, {op: 'log', ex: 0, w: 100, r: 9, t: 4000});
eq(live.session.exercises[0].done[2].pr, 'reps', 'live: 100x9 beats the session best');
eq(live.session.exercises[0].best.reps['100000'], 7, 'live: the seeded baseline is never mutated');

/* ---------- the suggested routine falls back to the least-recently done routine, not a never-done template ---------- */
(() => {
  const a = session('2026-12-06', [{name: BENCH, sets: [{w: 80, r: 5, type: 'normal'}]}]); a.title = 'Upper A';
  const b = session('2026-12-08', [{name: BENCH, sets: [{w: 82, r: 5, type: 'normal'}]}]); b.title = 'Upper B';
  const p = G.buildPlan({sessions: G.normalizeSessions([a, b]), bodyweight: 80,
    routines: {templates: {'Upper A': [BENCH], 'Upper B': [BENCH], Arms: [BENCH]}, hidden: []}});
  eq(p.suggested, 'Upper A', 'a never-done template (Arms) is not suggested over the least-recent routine you have done');
})();

/* ---------- real-data copy: every e1rm/weight PR is byte-identical to the baseline engine ---------- */
const real = realWorkouts();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  function norm(rows, timed) {
    return G.normalizeSessions(rows.map(function (w) {
      return {start: w.start, end: w.start + (w.duration_min || 0) * 60000, title: w.title,
        exercises: w.exercises.filter(function (e) { return !timed || !G.isTimed(e.name); }).map(function (e) {
          return {name: e.name, done: e.sets.map(function (x) {
            return {weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec};
          })};
        })};
    }));
  }
  const sessions = norm(real.rows, true);
  const cur = G.stats(sessions, []);

  if (!fs.existsSync(path.join(BASE_SRC, 'gymcore.js'))) {
    console.log('baseline engine missing at ' + BASE_SRC + ': baseline comparison skipped');
  } else {
    const bwin = {};
    new Function('window', fs.readFileSync(path.join(BASE_SRC, 'gymcore.js'), 'utf8'))(bwin);
    const B = bwin.GymCore;
    const base = B.stats(norm(real.rows, true), []);
    const lift = function (p) { return p.kind === 'e1rm' || p.kind === 'weight'; };
    eq(JSON.stringify(cur.prs.filter(lift)), JSON.stringify(base.prs), 'real data: every e1rm/weight PR is byte-identical to the baseline');
    eq(JSON.stringify(cur.workouts), JSON.stringify(base.workouts), 'real data: workout totals are byte-identical');
    eq(JSON.stringify(cur.exercises), JSON.stringify(base.exercises), 'real data: exercise records are byte-identical');

    // timed holds (plank) count as sets and get a record, but add no reps or volume (phase W)
    const all = G.stats(norm(real.rows, false), []);
    const plank = all.exercises.filter(function (x) { return x.name === 'Plank'; })[0];
    ok(!!plank && plank.sessions === 1 && plank.total_reps === 0 && plank.total_volume === 0,
      'real data: Plank is a timed exercise with one session and no reps or volume');
    eq(all.workouts.map(function (w) { return w.volume; }), base.workouts.map(function (w) { return w.volume; }),
      'real data: adding timed holds leaves every workout volume unchanged');
    ok(all.workouts.some(function (w) { return w.date === '2026-03-11' && w.sets === 15; }),
      'real data: the 3 plank holds count as 3 sets in their workout');
  }

  const reps = cur.prs.filter(function (p) { return p.kind === 'reps'; });
  const bad = [];
  reps.forEach(function (p) {
    if (!(p.w > 0 && p.r > 0)) bad.push([p.ex, p.w, p.r]);
  });
  eq(bad.length, 0, 'real data: every rep record has a weight and reps');
  ok(reps.every(function (p, i) { return i === 0 || reps[i - 1].date <= p.date; }), 'real data: rep records are in date order');
  ok(reps.length > 0, 'real data: the history does contain rep records (' + reps.length + ')');
  const kindsAll = cur.prs.reduce(function (a, p) { a[p.kind] = (a[p.kind] || 0) + 1; return a; }, {});
  console.log('real data (' + sessions.length + ' workouts): ' + cur.prs.length + ' records = ' +
    (kindsAll.e1rm || 0) + ' e1RM + ' + (kindsAll.weight || 0) + ' weight + ' + (kindsAll.reps || 0) + ' rep');
  console.log('  rep records (newest ' + Math.min(8, reps.length) + ' of ' + reps.length + '):');
  reps.slice(-8).forEach(function (p) {
    console.log('    ' + p.date + '  ' + p.ex + '  ' + p.w + ' kg × ' + p.r + '  (e1RM ' + p.e1rm + ' kg)');
  });
}

console.log(fails ? 'REPS TESTS FAILED (' + fails + ')' : 'REPS TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

function realWorkouts() {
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
    'print("REPS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('REPS') === 0; }).pop();
  if (!line) return {error: 'the importer printed no REPS line'};
  try { return {rows: JSON.parse(line.slice(4))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
