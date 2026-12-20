#!/usr/bin/env node
/* Unit tests for Achieve (phase D: achievements, weekly quests, the "This week" card, the first-run
 * sheet's rules and the free hairstyles). No dependencies, no browser.
 *
 *   node tools/test_achieve.js            -> "ACHIEVE TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_achieve.js
 *
 * The clock is pinned (Mon 7 Dec 2026 / Thu 10 Dec 2026) so the week and the streak are fixed.
 * Covers: 26 unique definitions (24 from phase D + the phase L goal achievement + phase P's challenge
 * completion), derive-don't-store (deleting a workout re-locks), no toast flood on
 * the first run, quests stable inside a week and different the next, the Focus-card muscle quest,
 * progress from logged sets only, the card's hidden/visible states, hair locks, and the real-data
 * run (imported through gym_api's existing Hevy importer, like tools/test_focus.js).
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
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'gymcache.js', 'focus.js', 'challenges.js', 'achieve.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const G = win.GymCore, A = win.Achieve, F = win.Focus;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- fixtures (the shapes the app stores) ---------- */
const NOW = new Date(2026, 11, 10, 10, 0, 0).getTime();      // Thursday, week of Mon 7 Dec 2026
const MONDAY = new Date(2026, 11, 7, 9, 0, 0).getTime();

function session(dateISO, exercises, hour, minutes) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour || 18, 0, 0).getTime();
  return {start: start, end: start + (minutes || 60) * 60000, title: 'Test ' + dateISO, exercises: exercises};
}
function sets(pairs, type) {
  return pairs.map(x => ({weight_kg: x[0], reps: x[1], set_type: type || 'normal'}));
}
const BENCH = w => ({'Bench Press (Barbell)': sets([[w, 5], [w, 5]])});
const ROW = w => ({'Bent Over Row (Barbell)': sets([[w, 8]])});
const SQUAT = w => ({'Squat (Barbell)': sets([[w, 5], [w, 5]])});
const CALF = (n, w) => ({'Standing Calf Raise (Barbell)': sets(Array.from({length: n}, () => [w || 60, 12]))});

const dates = ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09',
  '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-08'];
const TEN = dates.map(d => session(d, Object.assign({}, BENCH(60), ROW(60), SQUAT(80))));

/* ---------- 1. the definitions are data: 26 rows, four groups, unique ids ---------- */
eq(A.DEFS.length, 26, 'definition count');
eq(A.GROUPS, ['consistency', 'strength', 'exploration', 'level'], 'four groups');
const ids = A.DEFS.map(d => d.id);
eq(ids.length, new Set(ids).size, 'ids are unique');
ok(A.DEFS.every(d => d.title && d.desc && typeof d.test === 'function' && A.GROUPS.indexOf(d.group) >= 0),
  'every definition has a title, a description, a group and a test');
eq(A.GROUPS.map(g => A.DEFS.filter(d => d.group === g).length), [7, 7, 6, 6], 'six per group, plus the phase L goal and phase P challenge rows');

/* ---------- 2. derived, not stored: deleting a workout re-locks ---------- */
const ten = A.compute(TEN, {now: NOW, exDb: DB});
ok(ten.earned.indexOf('workouts_10') >= 0, '10 workouts earns "10 workouts"');
ok(ten.earned.indexOf('workouts_50') < 0, '10 workouts does not earn "50 workouts"');
const nine = A.compute(TEN.slice(0, 9), {now: NOW, exDb: DB});
ok(nine.earned.indexOf('workouts_10') < 0, 'deleting one workout re-locks "10 workouts"');
ok(nine.earned.indexOf('first_workout') >= 0, 'the first-workout achievement stays');
ok(ten.count === ten.earned.length && ten.list.filter(d => d.earned).length === ten.count, 'count matches the earned list');
eq(ten.list.filter(d => d.earned).map(d => d.id), ten.earned, 'list order = earned order');

/* ---------- 3. first run: ONE sheet (or nothing), never a toast per achievement ---------- */
const many = A.changes(ten.earned, null);
eq([many.firstRun, many.fresh], [true, []], 'first run on an account with history: sheet, no toasts');
const one = A.changes(['first_workout'], null);
eq([one.firstRun, one.seed, one.fresh], [false, true, []], 'a brand-new account is seeded quietly');
const none = A.changes([], null);
eq([none.firstRun, none.seed], [false, true], 'no history: nothing at all');
eq(A.changes(ten.earned, ten.earned).fresh, [], 'already seen: no fresh ids');
eq(A.changes(ten.earned, ten.earned.slice(0, -1)).fresh, [ten.earned[ten.earned.length - 1]], 'one new id is the only toast');
const back = A.changes(ten.earned, ['workouts_100', 'not_a_real_id']);
ok(back.fresh.length > 0 && back.fresh.indexOf('workouts_100') < 0, 'ids that are no longer earned are ignored');

/* ---------- 4. strength rows use the existing standards (Intermediate = 1x bodyweight) ---------- */
const strong = A.compute(TEN, {now: NOW, exDb: DB, bodyweight: 70, sex: 'male'});
ok(strong.earned.indexOf('bench_bw') >= 0, '70 kg bench at 70 kg bodyweight earns "Bench bodyweight"');
ok(strong.earned.indexOf('squat_150') < 0, '80 kg squat at 70 kg is not 1.5x yet');
const heavy = A.compute(TEN, {now: NOW, exDb: DB, bodyweight: 50, sex: 'male'});
ok(heavy.earned.indexOf('squat_150') >= 0, '80 kg squat at 50 kg bodyweight earns "Squat 1.5x"');
const st = G.stats(G.normalizeSessions(TEN), []);
eq(strong.ctx.workouts, st.workouts.length, 'ctx.workouts is GymCore.stats workouts');
eq(strong.ctx.prs, st.prs.length, 'ctx.prs is GymCore.stats PRs');
eq(strong.ctx.exercises, st.exercises.length, 'ctx.exercises is GymCore.stats exercises');
const prog = G.progress({sessions: TEN, bodyweight: 70, sex: 'male'});
eq(strong.ctx.lv, prog.overall.lv, 'ctx.lv is the level the app shows');
eq(strong.ctx.tier, prog.overall.tier, 'ctx.tier is the tier the app shows');
eq(strong.ctx.musclesTrained, 12, 'coverage counts primary and secondary muscles');
ok(strong.earned.indexOf('ex_10') < 0 && strong.earned.indexOf('core_work') < 0, 'exploration rows need the exercises/core');
eq(A.badge(0).name, 'Getting started', 'badge at 0');
eq(A.badge(3).name, 'Building habits', 'badge at 3');
eq(A.badge(6).name, 'Consistent', 'badge at 6');
eq(A.badge(99).name, 'Seasoned', 'badge never runs out');

/* ---------- 5. quests: three, fixed for the Monday week, one from the Focus card ---------- */
const q1 = A.compute(TEN, {now: NOW, exDb: DB, bodyweight: 60}).quests;
eq(q1.length, 3, 'three quests');
eq(new Set(q1.map(q => q.kind)).size, 3, 'three different quest kinds');
const focus = F.compute(TEN, DB, NOW);
const muscleQ = q1.filter(q => q.kind === 'muscle_sets')[0];
ok(!!muscleQ, 'one quest is the muscle quest');
eq(muscleQ && muscleQ.muscle, focus.under[0].muscle, 'the muscle quest uses Focus.compute()\'s top under-trained muscle');
eq(muscleQ && muscleQ.title, '6 sets for ' + focus.under[0].name.toLowerCase(), 'quest title names the muscle');
const sameWeek = A.compute(TEN, {now: MONDAY + 2 * 86400000, exDb: DB, bodyweight: 60}).quests;
eq(sameWeek.map(q => q.id), q1.map(q => q.id), 'quests are stable inside the week (reopen never re-rolls)');
const nextWeek = A.compute(TEN, {now: daysAfter(7), exDb: DB, bodyweight: 60}).quests;
ok(nextWeek.every(q => q.id !== q1[0].id), 'next week has new quest ids');
ok(nextWeek.map(q => q.id).join('|') !== q1.map(q => q.id).join('|'), 'next week picks a different set');
/* and the rotation does not get stuck: four weeks use more than three kinds */
let kinds = {};
for (let w = 0; w < 6; w++) {
  A.compute(TEN, {now: daysAfter(w * 7), exDb: DB, bodyweight: 60}).quests.forEach(q => { kinds[q.kind] = 1; });
}
ok(Object.keys(kinds).length >= 4, 'the seeded rotation visits most quest kinds over six weeks');

/* progress comes from this week's logged sets only. The fixture covers every muscle well
 * (all over 10 sets a week) so calves stay the one under-trained muscle and its quest keeps
 * the same muscle while sets are added. */
function repeat(n, w, r) { return Array.from({length: n}, () => ({weight_kg: w, reps: r})); }
const COVER = {
  'Bench Press (Barbell)': repeat(10, 60, 5), 'Shoulder Press (Dumbbell)': repeat(10, 20, 8),
  'Lateral Raise (Dumbbell)': repeat(10, 10, 12), 'Face Pull': repeat(10, 20, 15),
  'Bent Over Row (Barbell)': repeat(10, 60, 8), 'Lat Pulldown - Close Grip (Cable)': repeat(10, 50, 10),
  'Hammer Curl (Dumbbell)': repeat(10, 12, 10), 'Crunch': repeat(10, 0, 15), 'Plank': repeat(10, 0, 60),
  'Squat (Barbell)': repeat(20, 80, 5), 'Leg Extension (Machine)': repeat(10, 40, 12),
  'Lying Leg Curl (Machine)': repeat(10, 30, 10)
};
const coverDates = ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-02'];
const COVERED = coverDates.map(d => session(d, JSON.parse(JSON.stringify(COVER))));
const covered = A.compute(COVERED, {now: NOW, exDb: DB, bodyweight: 70});
const calfQ = covered.quests.filter(q => q.kind === 'muscle_sets')[0];
eq(calfQ.muscle, 'calves', 'coverage fixture: calves is the one under-trained muscle');
eq([calfQ.progress, calfQ.done], [0, false], 'no calf sets this week yet');
const withCalves = A.compute(COVERED.concat([session('2026-12-07', CALF(6), 9, 20)]), {now: NOW, exDb: DB, bodyweight: 70});
const calfQ2 = withCalves.quests.filter(q => q.kind === 'muscle_sets')[0];
eq(calfQ2.muscle, 'calves', 'the same muscle quest stays after logging calf sets');
eq(withCalves.ctx.weekSetsFor.calves, 6, 'this week\'s logged calf sets are counted');
eq([calfQ2.progress, calfQ2.done], [6, true], '6 logged sets finishes the muscle quest');
eq(calfQ.progress, Math.round(covered.ctx.weekSetsFor[calfQ.muscle] * 10) / 10, 'quest progress is the engine\'s per-muscle weekly count');
const oldCalf = A.compute(COVERED.concat([session('2026-11-20', CALF(9))]), {now: NOW, exDb: DB, bodyweight: 70});
eq(oldCalf.ctx.weekSetsFor.calves, 0, 'sets from an earlier week do not count');
/* warm-ups never count towards a quest */
const warm = A.compute(COVERED.concat([session('2026-12-07', {'Standing Calf Raise (Barbell)': sets(Array.from({length: 8}, () => [40, 15]), 'warmup')}, 9, 20)]),
  {now: NOW, exDb: DB, bodyweight: 70});
eq(warm.ctx.weekSetsFor.calves, 0, 'warm-up calf sets do not count towards the quest');
eq(warm.quests.filter(q => q.kind === 'muscle_sets')[0].done, false, 'warm-ups cannot finish a quest');

/* ---------- 6. the Home card: hidden without history, three rows + See all with it ---------- */
const doc = fakeDom();
A.renderCard(doc.el, A.compute([], {now: NOW, exDb: DB}));
eq(doc.el.style.display, 'none', 'no history: the card hides itself');
A.renderCard(doc.el, ten);
eq(doc.el.style.display, '', 'history: the card shows');
const cardText = doc.text();
ok(cardText.indexOf('This week') === 0, 'card starts with "This week"');
ok(ten.quests.every(q => cardText.indexOf(q.title) >= 0), 'every quest title is on the card');
eq(doc.count('twrow'), 3, 'three quest rows');
ok(cardText.indexOf('See all') >= 0, 'one See all button');

/* ---------- 7. hairstyles are free: no style is gated by achievements any more ---------- */
win.Lifter = {hairs: () => [{id: 'short'}, {id: 'buzz'}, {id: 'fade'}, {id: 'afro'}], hair: () => 'short'};
eq(A.hairLocks(0), {}, 'no hairstyle is locked at zero achievements');
win.Lifter = {hairs: () => [{id: 'short'}, {id: 'buzz'}, {id: 'fade'}, {id: 'afro'}], hair: () => 'fade'};
eq(A.hairLocks(24), {}, 'and none is locked later either');

/* ---------- 8. real data copy: import with gym_api's existing importer, then print ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  /* gym_api._workout_json gives {name, sets:[{w,r,type}]}: map it to the store shape, then normalise */
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const realNow = new Date(2026, 11, 10, 12, 0, 0).getTime();
  const rr = A.compute(sessions, {now: realNow, exDb: DB});
  ok(rr && rr.count > 0 && rr.count <= 26, 'real data: a sensible achievement count (' + (rr && rr.count) + ')');
  eq(rr.quests.length, 3, 'real data: three quests');
  eq(rr.ctx.lv, G.progress({sessions: sessions}).overall.lv, 'real data: level matches GymCore.progress');
  ok(rr.earned.every(id => ids.indexOf(id) >= 0), 'real data: every earned id is a definition');
  const titles = A.titles(rr.earned);
  console.log('real data (' + sessions.length + ' sessions): ' + rr.count + '/26 earned — ' + titles.join(', '));
  console.log('real quests: ' + rr.quests.map(q => q.title + ' (' + q.progress + '/' + q.target + (q.done ? ', done' : '') + ')').join('; '));
  console.log('real badge: ' + A.badge(rr.count).name + ' · top 3: ' + A.titles(A.top(rr.earned)).join(', '));
}

console.log(fails ? 'ACHIEVE TESTS FAILED (' + fails + ')' : 'ACHIEVE TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

/* a fixed clock for "next week" without touching the real Date */
function daysAfter(n) { return NOW + n * 86400000; }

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
    'print("ACH" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('ACH') === 0).pop();
  if (!line) return {error: 'importer printed no ACH line'};
  try { return {rows: JSON.parse(line.slice(3))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* a tiny DOM good enough for Achieve.renderCard (createElement + textContent + style) */
function fakeDom() {
  function El(tag) { this.tag = tag; this.children = []; this.className = ''; this.style = {}; this.attrs = {}; this._t = ''; }
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._t + this.children.map(c => c.textContent).join(''); },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {set: function () { this._t = ''; this.children = []; }});
  const el = new El('div');
  el.style.display = '';
  global.document = {createElement: function (t) { return new El(t); }, getElementById: function () { return null; }};
  return {
    el: el,
    text: function () { return el.textContent; },
    count: function (cls) {
      let n = 0;
      (function walk(x) {
        if ((' ' + x.className + ' ').indexOf(' ' + cls + ' ') >= 0) n++;
        x.children.forEach(walk);
      })(el);
      return n;
    }
  };
}
