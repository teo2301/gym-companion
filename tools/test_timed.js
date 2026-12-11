#!/usr/bin/env node
/* Timed holds (plank): logged in seconds, never weight x reps.
 *
 *   node tools/test_timed.js           -> "TIMED TESTS OK"
 *   GYM_SRC=/path/to/static/gym node tools/test_timed.js
 *
 * Covers the one place the app decides what a timed exercise is, the seconds target, the live
 * log/edit ops, the CSV row shape and the Progress/plan totals. Cardio (a duration-only row with
 * no timed marker) must stay out, exactly as before.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- what counts as timed ---------- */
ok(G.isTimed('Plank'), 'Plank is timed by name');
ok(G.isTimed('Side Plank'), 'Side Plank is timed by name');
ok(!G.isTimed('Cycling'), 'Cycling is not a hold');
ok(!G.isTimed('Crunch'), 'Crunch stays reps');

/* ---------- the seconds target ---------- */
const T = function (s) { return {weight_kg: 0, reps: 0, set_type: 'normal', duration_seconds: s}; };
eq(G.target('Plank', [T(62), T(62), T(62)], 0.5).map(function (x) { return x.sec; }), [72, 72, 72],
  'a minute-plus hold adds 10 s per set');
eq(G.target('Plank', [T(20), T(20), T(20)], 0.5).map(function (x) { return x.sec; }), [25, 25, 25],
  'a short hold adds 5 s per set');
ok(G.target('Plank', [T(62)], 0.5).why.indexOf('10 s') >= 0, 'the target explains itself');

/* ---------- plan: last time in seconds, no weight/reps, no warm-ups ---------- */
function session(dateISO, exercises) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, 18, 0, 0).getTime();
  return {start: start, end: start + 45 * 60000, title: 'Abs', exercises: exercises};
}
const SESSIONS = [
  session('2026-12-01', {Plank: [T(62), T(62), T(62)], Crunch: [{weight_kg: 0, reps: 15, set_type: 'normal'}]}),
  session('2026-12-08', {Plank: [T(62), T(62), T(62)], Crunch: [{weight_kg: 0, reps: 18, set_type: 'normal'}]})
];
const plan = G.buildPlan({sessions: SESSIONS});
const abs = plan.routines.filter(function (r) { return r.name === 'Abs'; })[0];
const plank = abs && abs.exercises.filter(function (e) { return e.name === 'Plank'; })[0];
ok(!!plank, 'the Abs routine keeps Plank');
eq(plank && plank.timed, true, 'plan marks Plank timed');
eq(plank && plank.target.map(function (x) { return x.sec; }), [72, 72, 72], 'plan target is seconds');
eq(plank && plank.last.map(function (x) { return x.sec; }), [62, 62, 62], 'last time is seconds');
eq(plank && plank.warmup, [], 'a hold has no warm-up sets');
eq(plank && plank.why, '+10 s each set', 'plan says what to do');

/* ---------- stats: sets count, reps/volume do not ---------- */
const st = G.stats(G.normalizeSessions(SESSIONS), []);
const rec = st.exercises.filter(function (x) { return x.name === 'Plank'; })[0];
ok(!!rec && rec.sessions === 2, 'Plank gets an exercise record from holds');
eq(rec && rec.total_reps, 0, 'holds add no reps');
eq(rec && rec.total_volume, 0, 'holds add no volume');
eq(st.workouts.map(function (w) { return w.sets; }), [4, 4], 'each hold is a set alongside the crunch');
eq(st.workouts.map(function (w) { return w.volume; }), [0, 0], 'a bodyweight-only workout has no volume');

/* a duration-only row that is not a known hold (cardio) is left out, as before */
const cardio = G.stats(G.normalizeSessions([
  session('2026-12-09', {Cycling: [{weight_kg: 0, reps: 0, set_type: 'normal', duration_seconds: 600}]})
]), []);
eq(cardio.workouts, [], 'a duration-only cycling row is not a strength workout');
eq(cardio.exercises, [], 'a duration-only cycling row gets no strength record');

/* ---------- live ops: log and edit in seconds ---------- */
let live = {version: 0, session: {id: 'x', routine: 'Abs', started: 1, current: 0, finished: false,
  exercises: [{name: 'Plank', timed: true, target: [{w: 0, r: 0, sec: 30}], done: [],
    best: {e1rm: 0, max_w: 0, reps: {}}, rest: 90, step: 0.5}]}};
live = G.applyOp(live, {op: 'log', ex: 0, w: 0, r: 0, sec: 62});
eq(live.session.exercises[0].done[0], {w: 0, r: 0, sec: 62, t: live.session.exercises[0].done[0].t, pr: null},
  'log stores seconds, no weight or reps');
live = G.applyOp(live, {op: 'edit', ex: 0, i: 0, sec: 70});
eq([live.session.exercises[0].done[0].sec, live.session.exercises[0].done[0].w, live.session.exercises[0].done[0].r],
  [70, 0, 0], 'edit fixes the time only');
eq(G.summary(live.session).sets, 1, 'the summary counts the hold as a set');

/* a rep row logged on a hold before this fix can be turned into a time */
live = G.applyOp(live, {op: 'edit', ex: 0, i: 0, sec: 62});
eq(live.session.exercises[0].done[0].sec, 62, 'editing a rep-era plank set writes the time');

/* ---------- CSV: Hevy's duration columns, no weight/reps ---------- */
const row = G.csvRows(live.session)[0];
eq([row.weight_kg, row.reps, row.duration_seconds], ['', '', '62'], 'the CSV row is a timed hold');
eq([row.set_type, row.exercise_title], ['normal', 'Plank'], 'the CSV row keeps the set type and name');

console.log(fails ? 'TIMED TESTS FAILED (' + fails + ')' : 'TIMED TESTS OK');
process.exit(fails ? 1 : 0);
