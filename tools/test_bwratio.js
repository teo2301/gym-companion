#!/usr/bin/env node
/* Unit tests for strength per kg bodyweight (phase T). No dependencies, no browser.
 *
 *   node tools/test_bwratio.js            -> "BW RATIO TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_bwratio.js
 *
 * Covers GymCore.bwRatio (the one ratio the standards rate against: a bodyweight-loaded lift counts the
 * added plate plus the lifter), GymCore.weighInNear (nearest weigh-in within 14 days, tie -> the earlier,
 * daylight-saving safe), GymCore.perBodyweight (the exercise chart's "÷ bodyweight" points, with today's
 * weight marked approx) and GymCore.bwStrength (the Strength card's line: a main lift first, then the
 * highest-rated muscle, plus the same lift ~12 weeks ago). The acceptance check is that every ratio equals
 * the standards' own `rateLift(...).ratio` for the same date and bodyweight.
 * The clock is pinned (2026-12-11 10:00 local). The real-data copy is imported through gym_api's existing
 * Hevy importer and the line + one chart are printed.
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
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function near(got, want, tol, msg) {
  if (!(Math.abs(got - want) <= tol)) { fails++; console.log('FAIL ' + msg + ' (got ' + got + ', want ' + want + ' +- ' + tol + ')'); }
}
const NOW = new Date(2026, 11, 11, 10, 0, 0).getTime();          // Fri 11 Dec 2026, 10:00 local

/* ---------- 1. one ratio: bench / bodyweight, loaded lifts count you as well ---------- */
near(G.bwRatio('Bench Press (Barbell)', 100, 80), 1.25, 1e-9, 'bench 100 kg at 80 kg bodyweight = 1.25');
near(G.bwRatio('Squat (Barbell)', 120, 60), 2, 1e-9, 'squat 120 kg at 60 kg = 2.0');
near(G.bwRatio('Pull Up (Weighted)', 20, 80), 1.25, 1e-9, 'loaded: 20 kg added at 80 kg = (20 + 80) / 80');
near(G.bwRatio('Chin Up', 0.0001, 90), 1.0000, 1e-4, 'loaded: a bare bodyweight rep is ~1.0');
eq(G.bwRatio('Bench Press (Barbell)', 0, 80), null, 'no e1RM = no ratio');
eq(G.bwRatio('Bench Press (Barbell)', -5, 80), null, 'negative e1RM = no ratio');
eq(G.bwRatio('Bench Press (Barbell)', 100, 0), null, 'no bodyweight = no ratio');
eq(G.bwRatio('Bench Press (Barbell)', '', ''), null, 'blank values = no ratio');

/* acceptance: the ratio IS the standards' ratio — every rated lift, every rung of bodyweight */
const bws = [44, 52, 60, 72.5, 75, 81.5, 90, 100];
['male', 'female', null].forEach(sex => {
  Object.keys(G.STRENGTH_STANDARDS).concat(Object.keys(G.BODYWEIGHT_LOADED), Object.keys(G.APPROX)).forEach(name => {
    bws.forEach(bw => {
      const r = G.rateLift(name, 75, bw, sex);
      ok(!!r, 'rateLift(' + name + ', ' + bw + ') rates');
      if (!r) return;
      near(G.bwRatio(name, 75, bw), r.ratio, 1e-12, 'bwRatio = rateLift.ratio for ' + name + ' at ' + bw + ' kg');
      if (r.bodyweight_loaded) near(r.total_kg, 75 + bw, 1e-9, 'loaded ' + name + ' rates added + bodyweight');
      else near(r.total_kg, 75, 1e-9, name + ' rates the lift alone');
    });
  });
});

/* ---------- 2. nearest weigh-in within 14 days (tie -> earlier, DST does not shift the day) ---------- */
const LOG = [{date: '2026-11-01', kg: 80}, {date: '2026-11-20', kg: 81}, {date: '2026-12-05', kg: 82.5}];
eq(G.weighInNear(LOG, '2026-11-20', 14), {kg: 81, date: '2026-11-20', days: 0}, 'same day: its own weigh-in');
eq(G.weighInNear(LOG, '2026-11-14', 14).date, '2026-11-20', 'nearest wins (6 days beats 13)');
eq(G.weighInNear(LOG, '2026-11-08', 14).date, '2026-11-01', 'nearest wins the other way (7 days beats 12)');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}], '2026-11-15', 14).days, 14, 'exactly 14 days still counts');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}], '2026-11-16', 14), null, '15 days is too far');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}], '2026-11-16', 21).days, 15, 'the window is a parameter');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}, {date: '2026-11-11', kg: 90}], '2026-11-06', 14).date,
  '2026-11-01', 'a tie goes to the earlier weigh-in');
/* the clocks change on Sun 25 Oct 2026: a 12-day gap must still read 12 days, not 11 or 13 */
eq(G.weighInNear([{date: '2026-10-20', kg: 84}], '2026-11-01', 14).days, 12, 'a BST->GMT week does not shift the day count');
eq(G.weighInNear([{date: '2026-03-28', kg: 84}], '2026-04-05', 14).days, 8, 'a GMT->BST week does not shift the day count');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}], '2026-11-01', 0), {kg: 80, date: '2026-11-01', days: 0}, 'a zero-day window still takes the same day');
eq(G.weighInNear([{date: '2026-11-01', kg: 80}], '2026-11-02', 0), null, 'a zero-day window takes nothing further away');
eq(G.weighInNear([null, {date: '2026-11-01'}, {date: '2026-11-01', kg: 0}, {kg: 80}, {date: 'bad', kg: 80},
  {date: '2026-11-01', kg: 80}], '2026-11-02', 14).kg, 80, 'bad rows are ignored');
eq(G.weighInNear([], '2026-11-02', 14), null, 'no weigh-ins = null');
eq(G.weighInNear(LOG, '', 14), null, 'no date = null');
eq(G.latestWeighIn(LOG), {kg: 82.5, date: '2026-12-05'}, 'the latest weigh-in on the log');
eq(G.latestWeighIn([{date: '2026-12-05', kg: 82.5}, {date: '2026-11-01', kg: 80}]).date, '2026-12-05', 'latest by date, not by order');

/* ---------- 3. the chart's points: e1RM ÷ the bodyweight of that session ---------- */
const SERIES = [
  {date: '2026-11-20', e1rm: 100, pr: false},
  {date: '2026-12-05', e1rm: 105, pr: true},
  {date: '2026-11-02', e1rm: 90, pr: false},          // nearest weigh-in is 1 Nov (1 day)
  {date: '2026-10-01', e1rm: 80, pr: false}            // no weigh-in within 14 days -> today's weight
];
const P = G.perBodyweight(SERIES, LOG, {name: 'Bench Press (Barbell)', bodyweight: 82.5, days: 14});
eq(P.length, 4, 'one point per session');
const byDate = {};
P.forEach(p => { byDate[p.date] = p; });
near(byDate['2026-11-20'].ratio, 1.23, 1e-9, '100 / 81 = 1.23');
eq([byDate['2026-11-20'].bw, byDate['2026-11-20'].approx, byDate['2026-11-20'].bwDate], [81, false, '2026-11-20'], 'point carries its weigh-in');
near(byDate['2026-12-05'].ratio, 1.27, 1e-9, '105 / 82.5 = 1.27');
near(byDate['2026-11-02'].ratio, 1.13, 1e-9, '90 / 80 (weigh-in one day away) = 1.13');
eq(byDate['2026-12-05'].pr, true, 'the PR marker passes through');
eq([byDate['2026-10-01'].bw, byDate['2026-10-01'].approx, byDate['2026-10-01'].bwDate], [82.5, true, null], 'far from any weigh-in: today’s weight, approx');
ok(P.every(p => Math.abs(p.ratio - (Math.round(p.ratio * 100) / 100)) < 1e-12), 'ratios are rounded to 2 dp');
/* acceptance: each point's ratio equals the standards' ratio at that point's own bodyweight */
P.forEach(p => near(p.ratio, Math.round(G.rateLift('Bench Press (Barbell)', p.e1rm, p.bw, 'male').ratio * 100) / 100, 1e-9,
  'chart point ' + p.date + ' equals rateLift at its bodyweight'));

/* no weigh-in near and no bodyweight: fall back to the latest weigh-in, still approx */
const L2 = G.perBodyweight([{date: '2025-01-01', e1rm: 100}], LOG, {name: 'Bench Press (Barbell)', bodyweight: 0});
eq([L2.length, L2[0].bw, L2[0].approx], [1, 82.5, true], 'no current weight: the latest weigh-in, marked approx');
eq(G.perBodyweight([{date: '2026-11-20', e1rm: 100}], [], {name: 'Bench Press (Barbell)', bodyweight: 0}), [],
  'no bodyweight anywhere: no points (the chart shows its prompt)');
eq(G.perBodyweight([], LOG, {name: 'Bench Press (Barbell)', bodyweight: 80}), [], 'no sessions: no points');
eq(G.perBodyweight([{date: '2026-11-20', e1rm: 0}, {date: '', e1rm: 100}, null], LOG, {name: 'Bench Press (Barbell)', bodyweight: 80}), [],
  'empty rows are dropped');
/* the bodyweight-loaded rule (added load only) carries into the chart */
const PL = G.perBodyweight([{date: '2026-12-05', e1rm: 20}], LOG, {name: 'Pull Up (Weighted)', bodyweight: 82.5});
near(PL[0].ratio, 1.24, 1e-9, 'loaded chart point = (20 + 82.5) / 82.5');
near(PL[0].ratio, Math.round(G.rateLift('Pull Up (Weighted)', 20, 82.5, 'male').ratio * 100) / 100, 1e-9,
  'loaded chart point equals the standards ratio (added load only)');

/* ---------- 4. the Strength card line: a main lift first, then the best-rated muscle ---------- */
const DAY = 864e5;
function storeSessions(list) {
  return G.normalizeSessions(list.map((s, i) => ({
    id: 'fx-' + i, start: new Date(s.date + 'T18:00:00').getTime(), end: new Date(s.date + 'T19:00:00').getTime(),
    title: s.title || 'Fixture',
    exercises: Object.keys(s.sets).map(name => ({name: name, done: s.sets[name].map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type || 'normal'}))}))
  })));
}
const FIX = storeSessions([
  {date: '2026-08-10', sets: {'Bench Press (Barbell)': [{w: 85, r: 5}], 'Leg Press Horizontal (Machine)': [{w: 180, r: 10}]}},
  {date: '2026-09-10', sets: {'Bench Press (Barbell)': [{w: 90, r: 5}], 'Leg Press Horizontal (Machine)': [{w: 190, r: 10}]}},
  {date: '2026-12-08', sets: {'Bench Press (Barbell)': [{w: 100, r: 5}], 'Leg Press Horizontal (Machine)': [{w: 220, r: 10}]}},
  {date: '2026-12-09', sets: {'Squat (Barbell)': [{w: 120, r: 5}]}}
]);
const WEST = [{date: '2026-08-12', kg: 84}, {date: '2026-09-08', kg: 83}, {date: '2026-12-01', kg: 80}];
const prog = G.progress({sessions: FIX, bodyweight: 80, sex: 'male'});
ok(!!prog.muscles.chest, 'fixture: chest is rated');
const line = G.bwStrength(prog.muscles, FIX, WEST, {bodyweight: 80, sex: 'male', now: NOW});
ok(!!line, 'bwStrength returns a line');
ok(G.MAIN_LIFTS.indexOf(line.lift) >= 0, 'a main lift is preferred (' + line.lift + ')');
const std = G.rateLift(line.lift, line.e1rm, 80, 'male');
near(line.ratio, Math.round(std.ratio * 100) / 100, 1e-9, 'the line’s ratio is the standards’ ratio at 80 kg');
eq(line.approx, false, 'the line uses the current bodyweight');
eq(line.loaded, false, 'barbell lifts are not bodyweight-loaded');
ok(!!line.then, 'a session around the 12-week mark gives a "was" value');
if (line.then) {
  eq(line.then.date, '2026-09-10', 'the "was" value comes from the session around 12 weeks back');
  near(line.then.ratio, Math.round((G.e1rm(90, 5) / 83) * 100) / 100, 1e-9, 'the "was" ratio uses the weigh-in near that session (83 kg)');
  eq(line.then.approx, false, 'the older point has its own weigh-in');
  ok(line.then.ratio < line.ratio, 'the line can show the ratio rising');
}
/* the "was" value only looks 4 weeks around the 12-week mark: a session 4 months old is not "recently" */
const old = storeSessions([
  {date: '2026-08-10', sets: {'Bench Press (Barbell)': [{w: 85, r: 5}]}},
  {date: '2026-12-08', sets: {'Bench Press (Barbell)': [{w: 100, r: 5}]}}
]);
const oldProg = G.progress({sessions: old, bodyweight: 80, sex: 'male'});
eq(G.bwStrength(oldProg.muscles, old, WEST, {bodyweight: 80, sex: 'male', now: NOW}).then, null,
  'a session far older than the 12-week mark gives no "was"');
/* no history at all: just the current ratio */
eq(G.bwStrength(prog.muscles, [], WEST, {bodyweight: 80, sex: 'male', now: NOW}).then, null, 'no sessions: no "was" clause');
/* no main lift logged: the highest-rated muscle's lift represents the person */
const LEG = storeSessions([{date: '2026-12-08', sets: {'Leg Press Horizontal (Machine)': [{w: 200, r: 10}]}}]);
const legProg = G.progress({sessions: LEG, bodyweight: 80, sex: 'male'});
const legLine = G.bwStrength(legProg.muscles, LEG, [], {bodyweight: 80, sex: 'male', now: NOW});
eq(legLine.lift, 'Leg Press Horizontal (Machine)', 'no main lift: the best muscle’s lift');
near(legLine.ratio, Math.round(G.rateLift('Leg Press Horizontal (Machine)', legLine.e1rm, 80, 'male').ratio * 100) / 100, 1e-9,
  'the fallback lift keeps the standards’ ratio');
/* bodyweight-loaded lifts keep the added-load rule */
const CHIN = storeSessions([{date: '2026-12-08', sets: {'Chin Up': [{w: 20, r: 6}]}}]);
const chinProg = G.progress({sessions: CHIN, bodyweight: 80, sex: 'male'});
const chinLine = G.bwStrength(chinProg.muscles, CHIN, [], {bodyweight: 80, sex: 'male', now: NOW});
eq(chinLine.lift, 'Chin Up', 'loaded fixture picks the chin up');
eq(chinLine.loaded, true, 'the line knows the lift is bodyweight-loaded');
near(chinLine.ratio, Math.round(G.rateLift('Chin Up', chinLine.e1rm, 80, 'male').ratio * 100) / 100, 1e-9,
  'loaded line = (added + you) / you, the standards’ ratio');
eq(G.bwStrength({}, FIX, WEST, {bodyweight: 80}), null, 'no rated muscles = no line');
eq(G.bwStrength(prog.muscles, FIX, [], {bodyweight: 0}), null, 'no bodyweight anywhere = no line');

/* ---------- 4b. dumbbell lifts are shown "per dumbbell" (display only, the ratio is unchanged) ---------- */
ok(G.perDumbbell('Shoulder Press (Dumbbell)'), 'perDumbbell: (Dumbbell) in the name');
ok(G.perDumbbell('bench press (dumbbell)'), 'perDumbbell: case-insensitive');
ok(!G.perDumbbell('Overhead Press (Barbell)'), 'perDumbbell: barbell is not');
ok(!G.perDumbbell('Shoulder Press (Machine)'), 'perDumbbell: machine is not');
ok(!G.perDumbbell(''), 'perDumbbell: blank is not');
G.setPresets([{name: 'Goblet Squat', equipment: 'dumbbell', primary: ['quads']}]);
ok(G.perDumbbell('Goblet Squat'), 'perDumbbell: preset with dumbbell equipment');
G.setPresets([]);
eq(G.bwRatio('Shoulder Press (Dumbbell)', 28.8, 75), 28.8 / 75, 'per-dumbbell ratio: one dumbbell over bodyweight');

/* ---------- 5. real data copy: the line and one chart, printed ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const rp = G.progress({sessions: sessions, bodyweight: 75, sex: 'male'});    // the copy has no weigh-ins
  const rl = G.bwStrength(rp.muscles, sessions, [], {bodyweight: 75, sex: 'male', now: NOW});
  ok(!!rl, 'real data: the Strength card line exists');
  if (rl) {
    const rstd = G.rateLift(rl.lift, rl.e1rm, 75, 'male');
    near(rl.ratio, Math.round(rstd.ratio * 100) / 100, 1e-9, 'real data: the line equals the standards’ ratio');
    console.log('real data line: ' + rl.lift + ' ' + rl.ratio.toFixed(2) + 'x bodyweight (' +
      (rl.loaded ? 'your weight plus the plate' : 'lift only') + ', ' + rl.level + ', e1RM ' + rl.e1rm + ' kg at ' +
      rl.bw + ' kg)' + (rl.then ? ' — was ' + rl.then.ratio.toFixed(2) + 'x on ' + rl.then.date : ' — no session 12 weeks back'));
  }
  /* the chart for the two most-logged lifts, including the weighted pull-up (an added-load lift) */
  const counts = {};
  sessions.forEach(s => Object.keys(s.exercises || {}).forEach(n => {
    if (G.isStrength(s.exercises[n])) counts[n] = (counts[n] || 0) + 1;
  }));
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 3);
  ['Pull Up (Weighted)'].forEach(n => { if (counts[n] && top.indexOf(n) < 0) top.push(n); });
  top.forEach(name => {
    const h = G.history(name, {sessions: sessions});
    const pts = G.perBodyweight(h.sessions, [], {name: name, bodyweight: 75, days: 14});
    ok(pts.length >= 1, 'real data: ' + name + ' has per-kg points');
    if (!pts.length) return;
    pts.forEach(p => {
      const st = G.rateLift(name, p.e1rm, p.bw, 'male');
      if (st) near(p.ratio, Math.round(st.ratio * 100) / 100, 1e-9, 'real data: ' + name + ' ' + p.date + ' equals the standards’ ratio');
      else near(p.ratio, Math.round((p.e1rm / p.bw) * 100) / 100, 1e-9, 'real data: ' + name + ' has no standard, plain e1RM ÷ bodyweight');
    });
    console.log('real data chart ' + name + (G.BODYWEIGHT_LOADED[name] ? ' (added load)' : '') + ' (' + pts.length +
      ' points): ' + pts.slice(-4).map(p => p.date + ' ' + p.ratio.toFixed(2) + 'x @' + p.bw + 'kg' + (p.approx ? ' (approx)' : '')).join(' | '));
  });
  console.log('real data: the copy has no weigh-ins, so every point above uses the 75 kg default (approx)');
}

console.log(fails ? 'BW RATIO TESTS FAILED (' + fails + ')' : 'BW RATIO TESTS OK');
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
    'print("BWRATIO" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('BWRATIO') === 0).pop();
  if (!line) return {error: 'importer printed no BWRATIO line'};
  try { return {rows: JSON.parse(line.slice(7))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
