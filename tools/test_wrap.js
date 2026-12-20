#!/usr/bin/env node
/* Unit tests for GymCore.wrap (the Wrap-up engine). No dependencies, no browser.
 *
 *   node tools/test_wrap.js           -> "WRAP TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_wrap.js
 *
 * The clock is pinned (2026-12-08 10:00 local) so every period is fixed. Fixtures are synthetic
 * sessions in the same shape the app stores: {start, end, title, exercises: {name: [{weight_kg, reps}]}}.
 * Covers the handoff's acceptance fixtures a-h plus the wording rules (no blame words, max lengths).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const code = fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8');
const win = {};
new Function('window', code)(win);            // gymcore.js ends with (function (global) {...})(window)
const G = win.GymCore;
const seenWraps = [];                         // every wrap-up built below, for the Italian check at the end
const wrap = function (o) { const r = G.wrap(o); if (r && r.available) seenWraps.push(r); return r; };

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function has(list, id) { return list.some(x => x.id === id); }
function ids(list) { return list.map(x => x.id); }

/* ---------- fixtures ---------- */

const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();      // Tue 8 Dec 2026, 10:00 local

function session(dateISO, exercises, hour) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour || 18, 0, 0).getTime();
  return {start: start, end: start + 60 * 60000, title: 'E2E ' + dateISO, exercises: exercises};
}
function sets(list) { return list.map(x => ({weight_kg: x[0], reps: x[1], set_type: 'normal'})); }
/* a run of sets at one weight, optionally all rated the same RPE */
function wsets(reps, rpe, w) {
  return reps.map(function (r) {
    var x = {weight_kg: w == null ? 60 : w, reps: r, set_type: 'normal'};
    if (rpe != null) x.rpe = rpe;
    return x;
  });
}
function weekOf(list) { return wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: list})); }
function topOf(tg) { return Math.max.apply(null, tg.map(function (x) { return x.w; })); }
const BENCH = w => ({'Bench Press (Barbell)': sets([[w, 5], [w, 5]])});
const ROW = w => ({'Bent Over Row (Barbell)': sets([[w || 60, 8], [w || 60, 8]])});
const SQUAT = w => ({'Squat (Barbell)': sets([[w || 90, 5], [w || 90, 5]])});

/* Four complete weeks before the wrap week: 3 workouts each (Mon push / Wed pull / Fri legs), rising
 * weights so nothing looks stalled, then a flat last two weeks so only the wrap week's rep PR is new. */
const HISTORY = [];
[['2026-11-02', '2026-11-04', '2026-11-06', 65, 55, 80],
  ['2026-11-09', '2026-11-11', '2026-11-13', 67.5, 57.5, 85],
  ['2026-11-16', '2026-11-18', '2026-11-20', 70, 60, 90],
  ['2026-11-23', '2026-11-25', '2026-11-27', 70, 60, 90]].forEach(w => {
  HISTORY.push(session(w[0], BENCH(w[3])), session(w[1], ROW(w[4])), session(w[2], SQUAT(w[5])));
});

/* (a) normal week: 3 workouts, one rep PR on the bench (70x8 beats 70x5's e1RM, same weight) */
const WEEK_A = HISTORY.concat([
  session('2026-11-30', {'Bench Press (Barbell)': sets([[70, 8], [70, 5]])}),
  session('2026-12-02', ROW()),
  session('2026-12-04', SQUAT())
]);

/* (b) legs left out: three push-only sessions */
const WEEK_B = HISTORY.concat([
  session('2026-11-30', BENCH(70)), session('2026-12-02', BENCH(70)), session('2026-12-04', BENCH(70))
]);

/* (d) stalled bench: 85x5 long ago, then five sessions at 80 in the last four weeks */
const BENCH_D = HISTORY.concat([
  session('2026-11-05', {'Bench Press (Barbell)': sets([[85, 5], [85, 5]])}),
  session('2026-11-10', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-11-18', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-11-25', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-12-01', {'Bench Press (Barbell)': sets([[80, 3]])}),
  session('2026-12-04', {
    'Bench Press (Barbell)': sets([[80, 4]]),
    'Squat (Barbell)': sets([[80, 5], [80, 5], [80, 5]])
  })
]);

/* (f) a training year: only 2026 data, two workouts */
const YEAR_F = [session('2026-03-10', BENCH(70)), session('2026-07-15', SQUAT())];

const BASE = {sessions: HISTORY, now: NOW, bodyweight: 80, sex: 'male'};

/* ---------- (a) normal week ---------- */
const a = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: WEEK_A}));
eq(a.kind, 'week', 'a: kind');
eq(a.offset, 0, 'a: offset');
eq(a.partial, false, 'a: week is never partial');
eq(a.start, '2026-11-30', 'a: start is the Monday of the last complete week');
eq(a.end, '2026-12-06', 'a: end is the Sunday of the last complete week');
eq(a.label, '30 Nov \u2013 6 Dec 2026', 'a: label');
eq(a.available, true, 'a: available');
eq(a.canOlder, true, 'a: can browse older periods');
eq(a.totals.workouts, 3, 'a: workouts');
eq(a.totals.sets, 6, 'a: sets');
eq(a.totals.reps, 39, 'a: reps');
eq(a.totals.volume, 2770, 'a: volume (kg)');
eq(a.totals.minutes, 180, 'a: minutes');
eq(a.totals.cardio_minutes, 0, 'a: no cardio');
eq(a.totals.active_days, 3, 'a: active days');
eq(a.prev.workouts, 3, 'a: previous week workouts');
eq(a.prev.volume, 2560, 'a: previous week volume');
eq(a.prs.length, 1, 'a: exactly one PR (rep PR, weight unchanged)');
eq(a.prs[0].ex, 'Bench Press (Barbell)', 'a: PR exercise');
eq(a.prs[0].kind, 'e1rm', 'a: PR kind');
eq(a.prs[0].date, '2026-11-30', 'a: PR date');
eq(a.best_workout && a.best_workout.date, '2026-12-02', 'a: best workout by volume is the row day');
eq(a.best_workout.volume, 960, 'a: best workout volume');
eq(a.top_exercises.length, 3, 'a: top exercises capped at 3');
eq(a.top_exercises.map(x => x.sets), [2, 2, 2], 'a: each exercise got 2 work sets');
eq(a.groups, {push: 2, pull: 2, legs: 2, core: 2}, 'a: muscle-group credit');
eq(a.muscles.chest, 2, 'a: chest sets');
eq(a.muscles.lower_back, 2, 'a: lower back (row 1 + squat 1)');
eq(a.by_sub.length, 7, 'a: seven day buckets');
eq(a.by_sub.map(x => x.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], 'a: Mon..Sun labels');
eq(a.by_sub.map(x => x.workouts), [1, 0, 1, 0, 1, 0, 0], 'a: workouts per day');
eq(a.by_sub[0].sets, 2, 'a: Monday has the two bench sets');
eq(a.streak_weeks, 5, 'a: five weeks in a row');
eq(a.fav_day, null, 'a: favourite day is year-only');
eq(a.lifts_up, [], 'a: lifts-that-went-up is month/year only');
eq(a.rpe_avg, null, 'a: nothing rated');
ok(typeof a.level.start === 'number' && typeof a.level.end === 'number', 'a: level numbers');
ok(has(a.good, 'prs'), 'a: prs in good ' + JSON.stringify(ids(a.good)));
ok(has(a.good, 'consistency'), 'a: consistency in good ' + JSON.stringify(ids(a.good)));
ok(a.good.length <= 4, 'a: good capped at 4');
ok(a.improve.length <= 3, 'a: improve capped at 3');
ok(!has(a.improve, 'restart'), 'a: not an empty period');
const aPrs = a.good.filter(x => x.id === 'prs')[0];
eq(aPrs.text, '1 new personal record \u2014 Bench Press (Barbell) 70 kg \u00d7 8.', 'a: PR wording');
const aCon = a.good.filter(x => x.id === 'consistency')[0];
eq(aCon.text, '3 workouts, right on your usual rhythm.', 'a: consistency wording');

/* ---------- (b) legs neglected ---------- */
const b = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: WEEK_B}));
ok(has(b.improve, 'legs'), 'b: legs in improve ' + JSON.stringify(ids(b.improve)));
const bLegs = b.improve.filter(x => x.id === 'legs')[0];
ok(/^Legs got 0 of 6 sets\. One leg day next week would even things out\.$/.test(bLegs.text), 'b: legs wording: ' + bLegs.text);
eq(b.groups.legs, 0, 'b: no leg sets');

/* ---------- (c) empty week after active weeks ---------- */
const c = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: HISTORY}));
eq(c.available, true, 'c: available (there is history)');
eq(c.totals.workouts, 0, 'c: no workouts in the week');
eq(c.good, [], 'c: no "went well" cards for an empty week');
eq(ids(c.improve), ['restart'], 'c: restart insight');
ok(/^A quiet week \u2014 one short session next week gets the ball rolling again\.$/.test(c.improve[0].text), 'c: restart wording: ' + c.improve[0].text);

/* ---------- (c2) light week after 3-a-week rhythm: focus on frequency, never also "consistency" ---------- */
const LIGHT = [];
['2026-11-03', '2026-11-05', '2026-11-07', '2026-11-10', '2026-11-12', '2026-11-14', '2026-11-17', '2026-11-19', '2026-11-21',
 '2026-11-24', '2026-11-26', '2026-11-28', '2026-12-02'].forEach(d => LIGHT.push(session(d, Object.assign({}, BENCH(60), ROW(), SQUAT()))));
const c2 = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: LIGHT}));
eq(c2.totals.workouts, 1, 'c2: one workout');
ok(has(c2.improve, 'frequency'), 'c2: frequency in focus ' + JSON.stringify(ids(c2.improve)));
ok(!has(c2.good, 'consistency'), 'c2: no "on your usual rhythm" in a light week ' + JSON.stringify(ids(c2.good)));
/* cardio-only week: credit the cardio, still nudge back to lifting */
const CARD = HISTORY.concat([{start: new Date(2026, 11, 3, 8).getTime(), end: new Date(2026, 11, 3, 9).getTime(), title: 'Cardio',
  exercises: {'Treadmill': [{weight_kg: 0, reps: 0, duration_seconds: 2400, distance_km: 5, set_type: 'normal'}]}}]);
const c3 = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: CARD}));
ok(has(c3.good, 'cardio') && has(c3.improve, 'restart'), 'c3: cardio-only week ' + JSON.stringify([ids(c3.good), ids(c3.improve)]));
const yLong = wrap(Object.assign({}, BASE, {kind: 'year', offset: 0, sessions: LIGHT}));
ok(yLong.longest_streak_weeks >= 5, 'c3: longest streak inside the year (' + yLong.longest_streak_weeks + ')');

/* ---------- (d) stalled bench ---------- */
const d = wrap(Object.assign({}, BASE, {kind: 'week', offset: 0, sessions: BENCH_D}));
ok(has(d.improve, 'stalled'), 'd: stalled in improve ' + JSON.stringify(ids(d.improve)));
const dStall = d.improve.filter(x => x.id === 'stalled')[0];
eq(dStall.text, 'Bench Press (Barbell) has held around 80 kg. Try one more rep at the same weight before going heavier.', 'd: stalled wording');

/* ---------- (e) week rollover around Monday 00:00 ---------- */
const eMon = wrap({kind: 'week', offset: 0, now: new Date(2026, 11, 7, 0, 1).getTime(), sessions: []});
eq([eMon.start, eMon.end], ['2026-11-30', '2026-12-06'], 'e: Monday 00:01 shows the week that just ended');
const eSun = wrap({kind: 'week', offset: 0, now: new Date(2026, 11, 6, 23, 59).getTime(), sessions: []});
eq([eSun.start, eSun.end], ['2026-11-23', '2026-11-29'], 'e: Sunday 23:59 still shows the previous week');
const eBack = wrap({kind: 'week', offset: 1, now: NOW, sessions: WEEK_A});
eq([eBack.start, eBack.end], ['2026-11-23', '2026-11-29'], 'e: offset 1 is the week before');
eq(eBack.prev.workouts, 3, 'e: offset 1 previous period');
eq(eBack.total_sets_placeholder, undefined, 'e: no stray fields');

/* ---------- (f) year: partial "so far" then the finished year ---------- */
const fNow = wrap({kind: 'year', offset: 0, now: NOW, sessions: YEAR_F});
eq(fNow.partial, true, 'f: 2025 has no data, so 2026 is shown "so far"');
eq(fNow.label, '2026 so far', 'f: partial year label');
eq([fNow.start, fNow.end], ['2026-01-01', '2026-12-08'], 'f: partial year range');
eq(fNow.totals.workouts, 2, 'f: partial year workouts');
eq(fNow.by_sub.length, 12, 'f: twelve month buckets');
eq(fNow.by_sub[0].label, 'Jan', 'f: month labels');
eq(fNow.by_sub[0].workouts, 0, 'f: January is empty');
eq(fNow.by_sub[2].workouts, 1, 'f: March has the bench session');
eq(fNow.by_sub[11].workouts, 0, 'f: December has nothing yet');
ok(fNow.fav_day === null || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(fNow.fav_day) >= 0, 'f: favourite day is a weekday');
const fNextYear = wrap({kind: 'year', offset: 0, now: new Date(2027, 0, 2, 10, 0).getTime(), sessions: YEAR_F});
eq(fNextYear.partial, false, 'f: on 2 Jan 2027 the 2026 wrap is final');
eq(fNextYear.label, '2026', 'f: final year label');
eq([fNextYear.start, fNextYear.end], ['2026-01-01', '2026-12-31'], 'f: final year range');
eq(fNextYear.available, true, 'f: final year available');
const fPrev = wrap({kind: 'year', offset: 1, now: new Date(2027, 0, 2, 10, 0).getTime(), sessions: YEAR_F});
eq(fPrev.label, '2025', 'f: offset 1 backs up another year');
eq(fPrev.available, false, 'f: 2025 has no training, so it is unavailable');

/* ---------- (g) no data at all ---------- */
['week', 'month', 'year'].forEach(function (kind) {
  const g = wrap({kind: kind, offset: 0, now: NOW, sessions: [], bodyweight: 80});
  eq(g.available, false, 'g: ' + kind + ' unavailable with no sessions');
  eq(g.good, [], 'g: ' + kind + ' no good insights');
  eq(g.improve, [], 'g: ' + kind + ' no focus insights');
  eq(g.totals.workouts, 0, 'g: ' + kind + ' zero workouts');
  eq(g.canOlder, false, 'g: ' + kind + ' nothing older');
});

/* ---------- month shape + deltas ---------- */
const m = wrap(Object.assign({}, BASE, {kind: 'month', offset: 0, sessions: HISTORY.concat([
  session('2026-11-03', BENCH(70)), session('2026-11-17', ROW(60)), session('2026-11-24', SQUAT(90))
])}));
eq([m.start, m.end], ['2026-11-01', '2026-11-30'], 'm: last complete month');
eq(m.label, 'Nov 2026', 'm: month label');
eq(m.by_sub.length, 5, 'm: November has five 7-day buckets');
eq(m.by_sub.map(x => x.label), ['1', '8', '15', '22', '29'], 'm: bucket labels are day numbers');
eq(m.by_sub.map(x => x.workouts), [4, 3, 4, 4, 0], 'm: workouts per bucket');
eq(m.totals.workouts, 15, 'm: all November workouts counted');
eq(m.partial, false, 'm: months are never partial');
const mBack = wrap(Object.assign({}, BASE, {kind: 'month', offset: 1, sessions: HISTORY}));
eq(mBack.label, 'Oct 2026', 'm: offset 1 is the month before');

/* ---------- (r) ready to go up: the coach's own target() decides (never reimplemented) ---------- */
const BENCH_NAME = 'Bench Press (Barbell)', ROW_NAME = 'Bent Over Row (Barbell)';
function benchWeek(reps, rpe, date) { return weekOf([session(date || '2026-11-30', {[BENCH_NAME]: wsets(reps, rpe)})]); }
function targetTop(name, list) {
  const tg = G.target(name, list, G.step(name));
  const top = topOf(tg), entry = tg.filter(x => x.w === top)[0];
  return {tg: tg, top: top, reps: entry ? entry.r : null, why: tg.why};
}

/* r1: reps hit at RPE 7 -> the coach adds one step (60 -> 60.5) */
const R1 = benchWeek([8, 8, 8], 7), r1t = targetTop(BENCH_NAME, wsets([8, 8, 8], 7));
eq(R1.ready_up.length, 1, 'r1: ready');
eq(R1.ready_up[0].to, r1t.top, "r1: to is target()'s top weight");
ok(r1t.top > 60, 'r1: target() adds weight (60 -> ' + r1t.top + ')');
eq([R1.ready_up[0].from, R1.ready_up[0].to, R1.ready_up[0].reps, R1.ready_up[0].rpe, R1.ready_up[0].date],
  [60, 60.5, r1t.reps, 7, '2026-11-30'], 'r1: from/to/reps/rpe/date');
eq(R1.ready_up[0].why, r1t.why, 'r1: why is target()\'s reason');
ok(R1.ready_up[0].to > R1.ready_up[0].from, 'r1: to > from');

/* r2: "felt easy" at RPE 5 -> double step (60 -> 61) */
const R2 = benchWeek([8, 8, 8], 5);
eq(R2.ready_up.length, 1, 'r2: ready');
eq([R2.ready_up[0].from, R2.ready_up[0].to], [60, 61], 'r2: double step');

/* r3: reps hit but RPE 9 -> tough, repeat the weight, not ready */
const R3 = benchWeek([8, 8, 8], 9);
eq(R3.ready_up, [], 'r3: RPE 9 is not ready');

/* r4: reps not hit (8,7,6) -> not ready even at RPE 7 */
const R4 = benchWeek([8, 7, 6], 7);
eq(R4.ready_up, [], 'r4: reps short of the goal is not ready');

/* r5: unrated but all reps hit -> ready with rpe null, sorted after rated lifts */
const R5 = weekOf([session('2026-11-30', {
  [BENCH_NAME]: wsets([8, 8, 8], null),                       // unrated, would sort first by name
  [ROW_NAME]: wsets([12, 12, 12], 6, 50)                      // rated RPE 6, accessory goal 12
})]);
eq(R5.ready_up.length, 2, 'r5: two lifts ready');
eq(R5.ready_up.map(x => x.name), [ROW_NAME, BENCH_NAME], 'r5: rated lifts come before unrated ones');
eq(R5.ready_up[0].rpe, 6, 'r5: rated row keeps its RPE');
eq(R5.ready_up[1].rpe, null, 'r5: unrated bench has rpe null');
eq(R5.ready_up[1].to, 60.5, 'r5: unrated still gets the coach step');

/* r6: same lift twice in the week: the LATEST session wins (RPE 9.5 there) */
const R6 = weekOf([
  session('2026-11-30', {[BENCH_NAME]: wsets([8, 8, 8], 7)}),
  session('2026-12-03', {[BENCH_NAME]: wsets([8, 8, 8], 9.5)})
]);
eq(R6.ready_up, [], 'r6: latest session decides (tough repeat, not ready)');

/* r7: a cardio-only week has nothing to bump */
const R7 = weekOf([{start: new Date(2026, 11, 2, 8).getTime(), end: new Date(2026, 11, 2, 9).getTime(),
  title: 'Cardio', exercises: {'Treadmill': [{weight_kg: 0, reps: 0, duration_seconds: 2400, distance_km: 5, set_type: 'normal'}]}}]);
eq(R7.ready_up, [], 'r7: cardio-only week');

/* r8: month and year wraps carry ready_up too */
const R8m = wrap(Object.assign({}, BASE, {kind: 'month', offset: 0, sessions: [
  session('2026-11-10', {[BENCH_NAME]: wsets([8, 8, 8], 7)})]}));
ok(Array.isArray(R8m.ready_up), 'r8: month ready_up is an array');
eq(R8m.ready_up.map(x => [x.name, x.from, x.to]), [[BENCH_NAME, 60, 60.5]], 'r8: month finds the lift');
const R8y = wrap(Object.assign({}, BASE, {kind: 'year', offset: 0, sessions: [
  session('2026-03-10', {'Squat (Barbell)': wsets([8, 8, 8], 7)}),
  session('2026-11-24', {[BENCH_NAME]: wsets([8, 8, 8], 7)})]}));
ok(Array.isArray(R8y.ready_up), 'r8: year ready_up is an array');
eq(R8y.ready_up.map(x => [x.name, x.from, x.to]), [[BENCH_NAME, 60, 60.5]], 'r8: year finds the recent lift, skips one last done in March');
eq(R8y.ready_up[0].done_reps, 8, 'r8: done_reps = reps actually done at the top weight');

/* ---------- (p) stage 2: ramp / pyramid sets ---------- */
function rampSets(pairs, rpe) {
  return pairs.map(function (p) {
    var x = {weight_kg: p[0], reps: p[1], set_type: 'normal'};
    if (rpe != null) x.rpe = rpe;
    return x;
  });
}
function rampWeek(pairs, rpe, date) {
  return weekOf([session(date || '2026-11-30', {[BENCH_NAME]: rampSets(pairs, rpe)})]);
}
function tgOf(name, list) {
  return G.target(name, list, G.step(name)).map(function (x) { return [x.w, x.r]; });
}

/* p1: 40x12, 50x10, 60x8 at RPE 8 -> ready; every set +0.5, each set keeps its reps */
const P1R = rampSets([[40, 12], [50, 10], [60, 8]], 8), P1 = rampWeek([[40, 12], [50, 10], [60, 8]], 8);
eq(tgOf(BENCH_NAME, P1R), [[40.5, 12], [50.5, 10], [60.5, 8]], 'p1: ramp shifted as a whole, reps kept');
eq(P1.ready_up.map(x => [x.from, x.to, x.reps, x.ramp]), [[60, 60.5, 8, true]], 'p1: ready ramp row');
eq(P1.ready_up[0] && P1.ready_up[0].why, 'Felt hard \u00b7 ramp \u00b7 add 0.5 kg to every set', 'p1: why names the ramp');

/* p2: 50x10, 55x8, 60x6 at RPE 7 -> ready: a ramp's top set is judged against 6 reps */
const P2 = rampWeek([[50, 10], [55, 8], [60, 6]], 7);
eq(P2.ready_up.map(x => [x.from, x.to, x.reps, x.ramp]), [[60, 60.5, 6, true]], 'p2: 6 reps at the top is the ramp goal');
eq(P2.ready_up[0] && P2.ready_up[0].why, 'Felt moderate \u00b7 ramp \u00b7 add 0.5 kg to every set', 'p2: why');

/* p3: same ramp but the top set got 5 reps -> not ready, +2 reps on the top set only */
const P3R = rampSets([[50, 10], [55, 8], [60, 5]], 7), P3 = rampWeek([[50, 10], [55, 8], [60, 5]], 7);
eq(P3.ready_up, [], 'p3: below the ramp goal is not ready');
eq(tgOf(BENCH_NAME, P3R), [[50, 10], [55, 8], [60, 7]], 'p3: +2 reps on the top set only');
eq(G.target(BENCH_NAME, P3R, 0.5).why, 'Felt moderate \u00b7 ramp \u00b7 more in the tank \u00b7 +2 reps on the top set', 'p3: why');

/* p4: the ramp at goal but RPE 9 -> not ready, the same ramp repeats */
const P4R = rampSets([[50, 10], [55, 8], [60, 6]], 9), P4 = rampWeek([[50, 10], [55, 8], [60, 6]], 9);
eq(P4.ready_up, [], 'p4: a tough ramp is not ready');
eq(tgOf(BENCH_NAME, P4R), [[50, 10], [55, 8], [60, 6]], 'p4: the ramp repeats to own it');
eq(G.target(BENCH_NAME, P4R, 0.5).why, 'Felt very hard \u00b7 ramp \u00b7 repeat it to own it', 'p4: why');

/* p5: straight 60x8,8,8 at RPE 7 is unchanged by this stage (regression) */
const P5R = wsets([8, 8, 8], 7, 60), P5 = benchWeek([8, 8, 8], 7);
eq(tgOf(BENCH_NAME, P5R), [[60.5, 7], [60.5, 7], [60.5, 7]], 'p5: straight sets add one step; a 0.8% jump gives back 1 rep');
/* rep drop scales with the jump: <=2.5% -> 1, <=5% -> 2, bigger -> 4 (floor = bottom of the range) */
const flyS = [8, 8, 8].map(() => ({weight_kg: 10, reps: 15, set_type: 'normal', rpe: 7}));
eq(tgOf('Lateral Raise (Dumbbell)', flyS), [[10.5, 13], [10.5, 13], [10.5, 13]], 'repdrop: 5% jump gives back 2 reps');
const db8 = [8, 8, 8].map(() => ({weight_kg: 8, reps: 15, set_type: 'normal', rpe: 7}));
eq(tgOf('Lateral Raise (Dumbbell)', db8), [[8.5, 11], [8.5, 11], [8.5, 11]], 'repdrop: 6% jump gives back 4 reps');
eq(G.target('Lateral Raise (Dumbbell)', db8, 0.5).why, 'Felt moderate \u00b7 add 0.5 kg', 'repdrop: why unchanged');
eq(G.target(BENCH_NAME, P5R, 0.5).ramp, false, 'p5: straight sets are not a ramp');
eq(P5.ready_up.map(x => [x.from, x.to, x.ramp]), [[60, 60.5, false]], 'p5: card row says it is not a ramp');
eq(P5.ready_up[0] && P5.ready_up[0].why, 'Felt moderate \u00b7 add 0.5 kg', 'p5: why unchanged');

/* p6: drop sets (60, 55, 50) never count as a ramp: today's +2 reps on the heavy set */
const P6R = rampSets([[60, 5], [55, 5], [50, 5]], 7), P6 = rampWeek([[60, 5], [55, 5], [50, 5]], 7);
eq(G.target(BENCH_NAME, P6R, 0.5).ramp, false, 'p6: weights going down are not a ramp');
eq(tgOf(BENCH_NAME, P6R), [[60, 7], [55, 5], [50, 5]], 'p6: drop sets keep the straight-set rule');
eq(P6.ready_up, [], 'p6: nothing to bump for drop sets');

/* p7: ramp felt easy (RPE 5) -> double step on every set */
const P7R = rampSets([[40, 12], [50, 10], [60, 8]], 5);
eq(tgOf(BENCH_NAME, P7R), [[41, 12], [51, 10], [61, 8]], 'p7: easy ramp shifts two steps');
eq(G.target(BENCH_NAME, P7R, 0.5).why, 'Felt easy \u00b7 ramp \u00b7 add 1 kg to every set', 'p7: why says felt easy');

/* p8: ramp top set very heavy (RPE 9.5, 4 reps) -> drop the top set ~10%, keep the lighter sets */
const P8R = rampSets([[50, 10], [55, 8], [60, 4]], 9.5);
eq(tgOf(BENCH_NAME, P8R), [[50, 10], [55, 8], [54, 6]], 'p8: only the top set drops');
eq(G.target(BENCH_NAME, P8R, 0.5).why, 'Felt very hard \u00b7 ramp \u00b7 too heavy \u00b7 drop the top set to 54 kg for more reps', 'p8: why');

/* p9: the ramp rule applies to accessories too (goal 8 instead of 12) */
const P9 = weekOf([session('2026-11-30', {
  [ROW_NAME]: rampSets([[30, 14], [40, 10], [50, 8]], 8)
})]);
eq(P9.ready_up.map(x => [x.name, x.from, x.to, x.reps, x.ramp]), [[ROW_NAME, 50, 50.5, 8, true]], 'p9: accessory ramp ready at 8 reps');

/* p10: the python twin (gym_api._target) gives identical weights, reps and reasons */
const PY_FIXTURES = [
  [BENCH_NAME, P1R, 0.5], [BENCH_NAME, rampSets([[50, 10], [55, 8], [60, 6]], 7), 0.5],
  [BENCH_NAME, P3R, 0.5], [BENCH_NAME, P4R, 0.5], [BENCH_NAME, P5R, 0.5], [BENCH_NAME, P6R, 0.5],
  [BENCH_NAME, P7R, 0.5], [BENCH_NAME, P8R, 0.5], [ROW_NAME, rampSets([[30, 14], [40, 10], [50, 8]], 8), 0.5],
  [ROW_NAME, wsets([12, 12, 12], null, 50), 0.5], [BENCH_NAME, wsets([8, 8, 8], 9, 60), 0.5],
  [BENCH_NAME, wsets([8, 7, 6], 7, 60), 0.5]
];
const PY_SCRIPT = [
  'import json, sys',
  'sys.path.insert(0, ' + JSON.stringify(path.resolve(SRC, '..', '..')) + ')',
  'import gym_api',
  'fix = json.loads(sys.stdin.read())',
  'out = []',
  'for name, sets, step in fix:',
  '    t, why = gym_api._target(name, sets, step)',
  '    out.append({"target": t, "why": why})',
  'print("PYTARGET" + json.dumps(out, ensure_ascii=False))'
].join('\n');
function pyTargets() {
  const {spawnSync} = require('child_process');
  const r = spawnSync('python3', ['-c', PY_SCRIPT], {input: JSON.stringify(PY_FIXTURES), encoding: 'utf8'});
  if (r.status !== 0) return {error: (r.stderr || r.error || '').toString().split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('PYTARGET') === 0).pop();
  if (!line) return {error: 'no PYTARGET line in: ' + (r.stdout || '').trim()};
  try { return {rows: JSON.parse(line.slice(8))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
const py = pyTargets();
if (py.error && process.env.GYM_PUBLIC_TESTS) console.log('SKIP p10: python twin is owner-only (' + py.error.split('\n').pop() + ')');
else ok(!py.error, 'p10: python twin runs (' + (py.error || '') + ')');
if (!py.error) {
  PY_FIXTURES.forEach(function (f, i) {
    const js = G.target(f[0], f[1], f[2]);
    const jt = js.map(function (x) { return [x.w, x.r]; });
    const pt = (py.rows[i] && py.rows[i].target || []).map(function (x) { return [x.w, x.r]; });
    eq(pt, jt, 'p10: python target matches JS for fixture ' + (i + 1) + ' (' + JSON.stringify(jt) + ')');
    eq(py.rows[i] && py.rows[i].why, js.why, 'p10: python why matches JS for fixture ' + (i + 1));
  });
}

/* ---------- wording rules across every scenario ---------- */
const BANNED = /\b(missed|skipped|failed|lazy|bad|poor|only)\b|should have/i;
const SCENARIOS = [
  ['week', 0, WEEK_A], ['week', 0, WEEK_B], ['week', 0, HISTORY], ['week', 0, BENCH_D],
  ['week', 1, WEEK_A], ['month', 0, WEEK_A], ['month', 1, HISTORY], ['year', 0, YEAR_F],
  ['week', 0, [session('2026-11-30', {[BENCH_NAME]: P1R})]],
  ['week', 0, [session('2026-12-01', {[BENCH_NAME]: P3R})]]
];
let texts = 0;
SCENARIOS.forEach(function (s) {
  const r = wrap(Object.assign({}, BASE, {kind: s[0], offset: s[1], sessions: s[2]}));
  r.good.concat(r.improve).forEach(function (ins) {
    texts++;
    ok(!!ins.id && !!ins.text && !!ins.title && !!ins.icon, 'w: insight has id/icon/title/text (' + s[0] + ' ' + s[1] + ')');
    ok(!BANNED.test(ins.text), 'w: no blame words in (' + s[0] + ' ' + ins[1] + '): ' + ins.text);
    ok(!BANNED.test(ins.title), 'w: no blame words in title: ' + ins.title);
    ok(ins.id !== 'none' || (r.improve.length === 1), 'w: "none" only fires alone');
  });
  ok(r.good.length <= 4, 'w: max 4 good insights (' + s[0] + ')');
  ok(r.improve.length <= 3, 'w: max 3 focus insights (' + s[0] + ')');
});
ok(texts > 20, 'w: scanned a decent number of insights (' + texts + ')');

/* every string the "Ready to go up" card can show: static copy + the engine fields it prints */
const CARD_COPY = ['Ready to go up', 'You hit your reps and it felt manageable. Try this next time.',
  'Not rated', '+N more lifts ready', 'Rate your sets (RPE) for sharper suggestions.',
  'Nothing to bump yet. Hit your rep goal with the effort at Hard or easier and a lift shows up here.',
  'Ramp \u00b7 top set', 'every set +0.5 kg'];
let readyTexts = 0;
CARD_COPY.forEach(function (s) { readyTexts++; ok(!BANNED.test(s), 'r: card copy clean: ' + s); });
SCENARIOS.forEach(function (s) {
  const r = wrap(Object.assign({}, BASE, {kind: s[0], offset: s[1], sessions: s[2]}));
  ok(Array.isArray(r.ready_up), 'r: ready_up is always an array (' + s[0] + ' ' + s[1] + ')');
  r.ready_up.forEach(function (x) {
    readyTexts++;
    ok(!BANNED.test(x.name), 'r: no blame words in a lift name: ' + x.name);
    ok(!BANNED.test(x.why), 'r: no blame words in why: ' + x.why);
    ok(x.to > x.from && x.reps != null && x.date, 'r: ready row is complete: ' + JSON.stringify(x));
    ok(typeof x.ramp === 'boolean', 'r: every ready row says whether it is a ramp: ' + JSON.stringify(x));
  });
});
ok(readyTexts > CARD_COPY.length, 'r: scanned ready rows from real scenarios (' + readyTexts + ')');

/* t1-t4: in-set coach tip on a ramp plan follows the plan (never suggests less than the planned next weight) */
{
  const rex = () => ({name: BENCH_NAME, step: 0.5, target: [{w: 40, r: 12}, {w: 50, r: 10}, {w: 60, r: 8}],
    done: [{w: 40, r: 12}, {w: 50, r: 10}, {w: 60, r: 8}]});
  eq(G.coachTip(rex(), 0, 5), null, 't1: easy ramp set -> follow the plan (no "try 41 kg")');
  eq(G.coachTip(rex(), 1, 9).w, 55, 't2: tough mid-ramp -> halfway to the next planned weight');
  eq(G.coachTip(rex(), 1, 10).w, 50, 't3: very tough mid-ramp -> stay');
  const st = {name: BENCH_NAME, step: 0.5, target: [{w: 60, r: 8}, {w: 60, r: 8}], done: [{w: 60, r: 8}]};
  eq(G.coachTip(st, 0, 5).w, 61, 't4: straight sets unchanged (easy -> +2 steps)');
  [[0, 9], [1, 9], [1, 10]].forEach(([k, r]) => { const t = G.coachTip(rex(), k, r);
    ok(!BANNED.test(t.text) && !BANNED.test(t.short), 't: no blame words: ' + t.text); });
}

/* ---------- review-friendly summary ---------- */
console.log('wrap: ' + a.label + ' \u00b7 ' + a.totals.workouts + ' workouts, ' + a.totals.sets + ' sets, ' +
  a.totals.volume + ' kg \u00b7 good=[' + ids(a.good).join(',') + '] focus=[' + ids(a.improve).join(',') + ']');
/* ---------- every insight the fixtures produced, shown in Italian (wrap.js builds it from x.data) ---------- */
{
  const w2 = {navigator: {languages: ['it-IT']}, localStorage: {getItem: () => null, setItem() {}}, GymCore: G,
    esc: t => String(t), mname: m => m};
  global.document = {getElementById: () => null};
  for (const f of ['i18n.js', 'lang.js', 'wrap.js'])
    new Function('window', 'I18n', 'localStorage', fs.readFileSync(path.join(SRC, f), 'utf8'))(w2, w2.I18n, w2.localStorage);
  w2.I18n.use('it');
  const idsSeen = {};
  seenWraps.forEach(function (r) {
    r.good.concat(r.improve).forEach(function (x) {
      const t = w2.Wrap._ins(x, r);
      idsSeen[x.id] = 1;
      ok(t.text && t.text !== x.text && !/[{}]/.test(t.text) && t.title && !/^ins\./.test(t.title),
        'Italian insight ' + x.id + ' (' + r.kind + '): ' + t.title + ' / ' + t.text);
    });
  });
  const wk = {kind: 'week', totals: {workouts: 3}}, mo = {kind: 'month', totals: {workouts: 9}};
  [[{id: 'effort', title: 'Feels easier', text: 'x', data: {name: 'Bench Press (Barbell)', weight: 60, reps: 8, from: {date: '2026-10-05', rpe: 9}, to: {date: '2026-12-01', rpe: 7}}}, wk, /Panca piana \(bilanciere\).*60\u00a0?kg/],
   [{id: 'ratings', title: 'Best rated', text: 'x', data: {count: 4, avg: 4.25, best: {title: 'Push', date: '2026-12-02', stars: 5}}}, wk, /Push.*5 su 5.*4 sessioni.*4,3/],
   [{id: 'volume_up', title: 'More volume', text: 'x', data: {pct: 12}}, mo, /12% in più del mese scorso/],
   [{id: 'showed_up', title: 'You showed up', text: 'x', data: {workouts: 1}}, wk, /1 allenamento questa settimana/],
   [{id: 'pull_push', title: 'Push / pull', text: 'x', data: {push: 14, pull: 6}}, mo, /6 serie di trazione contro 14.*ogni settimana il prossimo mese/],
   [{id: 'cardio', title: 'Cardio too', text: 'x', data: {minutes: 45}}, wk, /45 minuti di cardio oltre ai pesi/]
  ].forEach(function (c) { const t = w2.Wrap._ins(c[0], c[1]); ok(c[2].test(t.text), 'Italian ' + c[0].id + ': ' + t.text); });
  ok(Object.keys(idsSeen).length >= 10, 'the fixtures cover most insights (' + Object.keys(idsSeen).sort().join(' ') + ')');
  if (process.argv.indexOf('-v') > 0) console.log(Object.keys(idsSeen).sort().join(' '));
}

console.log(fails ? 'WRAP TESTS FAILED (' + fails + ')' : 'WRAP TESTS OK');
process.exit(fails ? 1 : 0);
