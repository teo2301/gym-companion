#!/usr/bin/env node
/* Workout evaluation (phase W): the done-screen read of a session.
 *
 *   node tools/test_evaluate.js        -> "EVALUATE TESTS OK"
 *   GYM_SRC=/path/to/static/gym node tools/test_evaluate.js
 *
 * Pure only: the engine's own target/plannedNext rules, the training goal, lift goals, timed holds,
 * and the calm wording. No DOM and no Store.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {navigator: {languages: ['en-GB']}};          // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'evaluate.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const G = win.GymCore, E = win.Evaluate;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function has(hay, needle) { return hay.some(function (t) { return String(t).indexOf(needle) >= 0; }); }

const T = function (s) { return {w: 0, r: 0, sec: s, t: 1}; };
const S = function (w, r, rpe) { var x = {w: w, r: r, t: 1}; if (rpe != null) x.rpe = rpe; return x; };

/* ---------- a strong strength session ---------- */
const strong = {
  exercises: [
    {name: 'Bench Press (Barbell)', step: 0.5, best: {e1rm: 90}, last: [{w: 80, r: 8}], target: [{w: 80, r: 8}, {w: 80, r: 8}, {w: 80, r: 8}],
      done: [S(80, 8, 8), S(80, 8, 8), S(80, 8, 8)]},
    {name: 'Squat (Barbell)', step: 0.5, best: {e1rm: 120}, last: [{w: 100, r: 8}], target: [{w: 100, r: 8}, {w: 100, r: 8}, {w: 100, r: 8}],
      done: [S(100, 8, 8), S(100, 8, 8), S(100, 8, 8)]},
    {name: 'Plank', timed: true, step: 0.5, best: {e1rm: 0}, last: [], target: [{w: 0, r: 0, sec: 60}, {w: 0, r: 0, sec: 60}, {w: 0, r: 0, sec: 60}],
      done: [T(70), T(70), T(70)]}
  ],
  summary: {volume: 4320, last_volume: 4000, sets: 9, prs: [{ex: 'Bench Press (Barbell)', w: 80, r: 8, kind: 'e1rm'}]},
  goal: 'strength',
  liftGoals: [{ex: 'Bench Press (Barbell)', kg: 110, by: '2027-03-01', set: '2026-01-01'}],
  now: new Date('2026-12-11T18:00:00').getTime()
};
const a = E.analyze(strong);
ok(!!a, 'a strength session gets an evaluation');
eq(a && a.goalName, 'Strength', 'the training goal is carried in');
ok(a && has(a.well, 'New best on Bench Press'), 'PR goes in what went well');
ok(a && has(a.well, 'All 9 planned sets done'), 'completion goes in what went well');
ok(a && has(a.well, 'Volume up 8%'), 'volume up is named');
eq(a && a.more.map(function (x) { return x.name; }).join('|'), 'Bench Press|Squat|Plank',
  'every lift that earned more (including the hold) is in Ready for more');
ok(a && a.steady.length === 0 && a.ease.length === 0, 'nothing needs to stay after a clean session');
ok(a && a.goals.length === 1 && /101\.3 kg/.test(a.goals[0].text) && /110 kg goal/.test(a.goals[0].text),
  'the lift goal reads as now vs target: ' + (a && JSON.stringify(a.goals)));
ok(a && a.headline.indexOf('Personal bests') === 0, 'PR leads the headline');

/* a timed hold alone must not be judged as reps, and gets "more time" not "more weight" */
eq(a.more.filter(function (x) { return x.name === 'Plank'; }).length, 1, 'a plank is in Ready for more');
eq(a.more.filter(function (x) { return x.name === 'Bench Press'; })[0].text, '+0.5 kg', 'a lift carries the coach text');

/* ---------- a hard, incomplete session ---------- */
const hard = {
  exercises: [
    {name: 'Bench Press (Barbell)', step: 0.5, best: {e1rm: 100}, last: [{w: 80, r: 8}], target: [{w: 80, r: 8}, {w: 80, r: 8}, {w: 80, r: 8}],
      done: [S(80, 8, 10), S(80, 4, 10)]},
    {name: 'Hammer Curl (Dumbbell)', step: 0.5, best: {e1rm: 20}, last: [], target: [{w: 16, r: 12}, {w: 16, r: 12}, {w: 16, r: 12}], done: []}
  ],
  summary: {volume: 1120, last_volume: 1400, sets: 2, prs: []},
  goal: 'muscle',
  liftGoals: [],
  now: new Date('2026-12-11T18:00:00').getTime()
};
const b = E.analyze(hard);
ok(b && has(b.improve, '2 sets at max effort'), 'hard sets are named');
ok(b && has(b.improve, 'Bench Press — 1 set under target reps'), 'a missed target set is named');
ok(b && has(b.improve, 'Not logged: Hammer Curl'), 'a skipped exercise is named, not just counted');
ok(b && /planned sets/.test(b.note || ''), 'the muscle goal changes the advice');
eq(b && b.goalName, 'Muscle & tone', 'the muscle goal is carried in');
ok(b && b.ease.length === 1 && b.ease[0].name === 'Bench Press', 'a lift that needs to ease off is separate from a hold');
ok(b && b.well.length <= 3 && b.improve.length <= 3, 'both lists are capped at three');

/* a strength goal with no earned jumps says to own the weights */
const noJump = E.analyze({
  exercises: [{name: 'Bench Press (Barbell)', step: 0.5, best: {e1rm: 100}, target: [{w: 80, r: 8}], done: [S(80, 8, 10)]}],
  summary: {volume: 640, last_volume: 640, sets: 1, prs: []}, goal: 'strength', now: Date.now()
});
ok(noJump && /own these weights/.test(noJump.note || ''), 'strength goal + no jump gives the own-it line');

/* ---------- goals ---------- */
const goals = E.cleanGoals([
  {ex: 'Bench Press (Barbell)', kg: 100, by: '2027-01-01', set: '2026-01-01'},
  {ex: 'Bench Press (Barbell)', kg: 110, by: '2027-02-01', set: '2026-06-01'},
  {ex: 'Squat (Barbell)', kg: 0, by: '2027-01-01', set: '2026-01-01'},
  {ex: '', kg: 100, by: '2027-01-01', set: '2026-01-01'}
], Date.now());
eq(goals.length, 1, 'cleanGoals keeps one valid goal per lift');
eq(goals[0].kg, 110, 'the newest goal for a lift wins');
const reached = E.analyze({
  exercises: [{name: 'Bench Press (Barbell)', step: 0.5, best: {e1rm: 90}, target: [{w: 80, r: 8}], done: [S(80, 8)]}],
  summary: {volume: 640, last_volume: 0, sets: 1, prs: []}, goal: null,
  liftGoals: [{ex: 'Bench Press (Barbell)', kg: 100, by: '2027-01-01', set: '2026-01-01'}], now: Date.now()
});
ok(reached && has(reached.well, 'reached your Bench Press goal'), 'a reached lift goal is celebrated in plain words');
ok(reached && reached.goals.length === 1 && reached.goals[0].done, 'the goal line is marked done');

/* ---------- cardio-only and empty sessions have no card ---------- */
eq(E.analyze({exercises: [{name: 'Treadmill', cardio: true, done: [{w: 0, r: 0, sec: 600, mode: 'run'}]}], summary: {}}), null,
  'a cardio-only session is left to the cardio card');
eq(E.analyze({}), null, 'an empty session has no evaluation');

/* ---------- exact-zero stalls stay calm ---------- */
const flat = E.analyze({
  exercises: [{name: 'Squat (Barbell)', step: 0.5, best: {e1rm: 120}, target: [{w: 100, r: 8}], done: [S(100, 8, 8)]}],
  summary: {volume: 800, last_volume: 800, sets: 1, prs: []}, goal: 'general', now: Date.now()
});
ok(flat && has(flat.well, 'Volume held steady'), 'flat volume is stated without a negative');
ok(flat && !has(flat.improve, 'Volume'), 'flat volume is not an improvement item');
ok(flat && flat.improve.length === 1 && /No obvious gaps/.test(flat.improve[0]), 'a clean session says no obvious gaps');

console.log(fails ? 'EVALUATE TESTS FAILED (' + fails + ')' : 'EVALUATE TESTS OK');
process.exit(fails ? 1 : 0);
