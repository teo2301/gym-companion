#!/usr/bin/env node
/* Unit tests for the trophy wall (phase S): one all-time-bests screen built only from the engines
 * that already hold each number (GymCore.stats, GymCore.progress weeks, GymCore.longestStreak and
 * the logged sets for the rep tile).
 *
 *   node tools/test_trophy.js            -> "TROPHY TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_trophy.js
 *
 * Acceptance: every tile equals the matching existing stat, on fixtures and on the real-data copy
 * (imported through gym_api's existing Hevy importer, like tools/test_reps.js). The real-data tiles
 * are printed for review. A friend's snapshot carries no whole sets, so it gets no rep tile.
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
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'trophy.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const G = win.GymCore, T = win.Trophy;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function tile(tiles, id) { return tiles.filter(function (t) { return t.id === id; })[0] || null; }
function kg(w) { return String(Math.round(w * 10) / 10); }

/* ---------- fixtures (the shape the app stores) ---------- */

const BENCH = 'Bench Press (Barbell)', SQUAT = 'Squat (Barbell)', DEAD = 'Deadlift (Barbell)',
  PRESS = 'Overhead Press (Barbell)', PUSH = 'Triceps Pushdown';
function session(dateISO, exercises, minutes) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, 18, 0, 0).getTime();
  return {start: start, end: start + (minutes || 60) * 60000, title: 'Trophy ' + dateISO, exercises: exercises};
}
function set(w, r, type) { return {weight_kg: w, reps: r, set_type: type || 'normal'}; }

const HISTORY = [
  session('2026-01-05', {[BENCH]: [set(100, 5)], [SQUAT]: [set(140, 5)], [DEAD]: [set(180, 3)],
    [PRESS]: [set(60, 5)], [PUSH]: [set(30, 20)]}, 60),
  session('2026-01-12', {[BENCH]: [set(102.5, 5)], [SQUAT]: [set(145, 5)], [DEAD]: [set(185, 3)],
    [PRESS]: [set(62.5, 5)], [PUSH]: [set(35, 25, 'warmup'), set(35, 25)]}, 95),
  session('2026-01-19', {[BENCH]: [set(105, 5)], [SQUAT]: [set(150, 5)], [DEAD]: [set(190, 3)], [PRESS]: [set(65, 5)]}, 45),
  session('2026-02-02', {[BENCH]: [set(100, 5)]}, 30),
  session('2026-02-09', {[PUSH]: [set(35, 30), set(45, 18)]}, 25)   // 35x30 is a rep record: 45x18 takes the e1RM
];
const SESSIONS = G.normalizeSessions(HISTORY);
const ST = G.stats(SESSIONS, []);
const PROG = G.progress({sessions: SESSIONS});

const d = T.compute({stats: ST, prog: PROG, sessions: SESSIONS}, {});
const tiles = d.tiles;

/* ---------- the tiles equal the engines' own numbers ---------- */
eq(tiles.map(function (t) { return t.id; }),
  ['heaviest', 'e1rm:' + BENCH, 'e1rm:' + SQUAT, 'e1rm:' + DEAD, 'e1rm:' + PRESS, 'reps',
    'longest', 'week', 'streak', 'month'], 'fixtures: all ten tiles, strength first');

const heavy = ST.exercises.filter(function (x) { return x.heaviest === Math.max.apply(null, ST.exercises.map(function (y) { return y.heaviest; })); })[0];
eq([tile(tiles, 'heaviest').value, tile(tiles, 'heaviest').unit], [kg(heavy.heaviest), 'kg'], 'heaviest lift: value from stats');
eq(tile(tiles, 'heaviest').caption, heavy.name + ' \u00b7 19 Jan 2026', 'heaviest lift: exercise and date');
eq(tile(tiles, 'heaviest').ex, DEAD, 'heaviest lift: taps through to the exercise');

[['e1rm:' + BENCH], ['e1rm:' + SQUAT], ['e1rm:' + DEAD], ['e1rm:' + PRESS]].forEach(function (r) {
  const x = ST.exercises.filter(function (e) { return e.name === r[0].slice(5); })[0];
  eq(tile(tiles, r[0]).value, kg(x.best_e1rm), 'best 1RM tile equals stats.best_e1rm for ' + x.name);
  eq(tile(tiles, r[0]).date, x.best_e1rm_date, 'best 1RM tile carries the date for ' + x.name);
});
eq(tile(tiles, 'e1rm:' + BENCH).label, 'Bench press', 'main lifts get short, sentence-case labels');

eq([tile(tiles, 'reps').value, tile(tiles, 'reps').unit], ['30', 'reps'], 'most reps: the highest rep count in a working set');
eq(tile(tiles, 'reps').caption, PUSH + ' \u00b7 35 kg \u00b7 9 Feb 2026', 'most reps: exercise, weight and date');
eq(tile(tiles, 'reps').ex, PUSH, 'most reps: taps through to the exercise');

const longW = ST.workouts.filter(function (w) { return w.minutes === Math.max.apply(null, ST.workouts.map(function (x) { return x.minutes; })); })[0];
eq([tile(tiles, 'longest').value, tile(tiles, 'longest').unit], [String(longW.minutes), 'min'], 'longest workout: value from stats');
eq(tile(tiles, 'longest').kind, 'workout', 'longest workout: taps through to the workout');

/* week buckets are the same local Monday weeks progress uses */
function wk(dateStr) {
  const t = new Date(dateStr + 'T12:00:00'); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() - (t.getDay() + 6) % 7);
  return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2);
}
const bucket = {};
ST.workouts.forEach(function (w) {
  const k = wk(w.date), b = bucket[k] || (bucket[k] = {sets: 0, volume: 0});
  b.sets += w.sets; b.volume += w.volume;
});
const big = Object.keys(bucket).map(function (k) { return {k: k, sets: bucket[k].sets, volume: bucket[k].volume}; })
  .sort(function (a, b) { return (b.volume - a.volume) || (b.sets - a.sets); })[0];
eq([Number(tile(tiles, 'week').value.replace(/,/g, '')), tile(tiles, 'week').unit], [big.volume, 'kg'], 'biggest week: volume from the workouts');
eq(tile(tiles, 'week').from, big.k, 'biggest week: the Monday of that week');
eq(tile(tiles, 'week').caption.indexOf(big.sets + ' sets'), 0, 'biggest week: the set count in its caption');
eq(tile(tiles, 'week').to, '2026-01-18', 'biggest week: the period ends on Sunday');

/* the longest run of trained weeks, counted independently of the engine */
let bestStreak = 0, run = 0;
PROG.weeks.forEach(function (w) {
  const any = Object.keys(w.sets || {}).some(function (m) { return w.sets[m] > 0; });
  run = any ? run + 1 : 0; if (run > bestStreak) bestStreak = run;
});
eq(tile(tiles, 'streak').value, String(bestStreak), 'longest streak: equals the run counted week by week');
eq(G.longestStreak(PROG.weeks).weeks, bestStreak, 'GymCore.longestStreak: same number as the tile');
eq([tile(tiles, 'streak').from, tile(tiles, 'streak').to], ['2026-01-05', '2026-01-25'], 'longest streak: the first week and the Sunday it ends');

const months = {};
ST.workouts.forEach(function (w) { const k = w.date.slice(0, 7); months[k] = (months[k] || 0) + 1; });
const busy = Object.keys(months).sort(function (a, b) { return months[b] - months[a] || (a < b ? -1 : 1); })[0];
eq([tile(tiles, 'month').value, tile(tiles, 'month').unit], [String(months[busy]), 'workouts'], 'busiest month: the highest workout count');
eq(tile(tiles, 'month').caption, 'January 2026', 'busiest month: named in the caption');
eq(tile(tiles, 'month').from + '..' + tile(tiles, 'month').to, '2026-01-01..2026-01-31', 'busiest month: the whole month for its sheet');

/* warm-up sets never count for the rep tile */
const WARM = G.normalizeSessions(HISTORY.concat([session('2026-02-16', {[PUSH]: [set(35, 50, 'warmup'), set(35, 10)]}, 20)]));
const warm = T.compute({stats: G.stats(WARM, []), prog: G.progress({sessions: WARM}), sessions: WARM});
eq(tile(warm.tiles, 'reps').value, '30', 'a 50-rep warm-up does not become the rep tile');

ok(Array.isArray(d.workouts) && d.workouts.length === ST.workouts.length, 'the result carries the workout list the period sheets read');

/* a one-week "streak" is not a trophy, and no history means no tiles at all */
const oneWeek = G.stats(G.normalizeSessions([session('2026-03-02', {[BENCH]: [set(80, 5)]}, 40)]), []);
const one = T.compute({stats: oneWeek, prog: G.progress({sessions: G.normalizeSessions([session('2026-03-02', {[BENCH]: [set(80, 5)]}, 40)])})});
eq(tile(one.tiles, 'streak'), null, 'a single trained week is not shown as a streak');
const empty = T.compute({stats: G.stats([], []), prog: G.progress({sessions: []})});
eq([empty.tiles.length, empty.empty], [0, true], 'no history: no tiles, so the screen shows the empty line');

/* ---------- friend snapshot: only the tiles it can support ---------- */
const SNAP = {stats: {workouts: ST.workouts, exercises: ST.exercises,
  prs: ST.prs.filter(function (p) { return p.kind !== 'reps'; })},
  prog: {weeks: PROG.weeks.map(function (w) { return {week: w.week, lv: w.lv, score: w.score, sets: w.sets, groups: w.groups}; })}};
const f = T.fromSnapshot(SNAP);
eq(tile(f.tiles, 'reps'), null, 'friend snapshot: no rep tile (a snapshot never carries whole sets)');
eq(f.tiles.map(function (t) { return t.id; }),
  ['heaviest', 'e1rm:' + BENCH, 'e1rm:' + SQUAT, 'e1rm:' + DEAD, 'e1rm:' + PRESS, 'longest', 'week', 'streak', 'month'],
  'friend snapshot: every other tile is supported');
f.tiles.forEach(function (t) {
  const home = tile(tiles, t.id);
  eq([t.value, t.unit, t.caption], [home.value, home.unit, home.caption], 'friend snapshot: ' + t.id + ' matches the owner tile');
});

/* the owner/server mode keeps no sets on the phone: the rep tile falls back to the phase M PR list */
const owner = T.compute({stats: ST, prog: PROG});
eq(tile(owner.tiles, 'reps').value, tile(tiles, 'reps').value, 'no local sets: the rep tile reads the rep-record list');

/* ---------- static guards: wired into the app, the build and the help ---------- */
function read(rel) { return fs.readFileSync(path.join(SRC, rel), 'utf8'); }
function readTool(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
ok(read('index.html').indexOf('<script src="trophy.js"></script>') >= 0, 'index.html loads trophy.js');
ok(readTool('tools/build.sh').indexOf('trophy.js') >= 0, 'tools/build.sh ships trophy.js');
ok(read('sw-public.js').indexOf("'trophy.js'") >= 0, 'sw-public.js caches trophy.js');
ok(read('design.css').indexOf('Trophy wall (phase S)') >= 0, 'design.css has the phase S block');
ok(read('progress.js').indexOf('pgTrophy') >= 0 && read('progress.js').indexOf("on('trophy')") >= 0, 'Progress opens the wall and Back leaves it');
ok(read('profile.js').indexOf('meTrophy') >= 0, 'My profile opens the wall');
ok(read('social.js').indexOf('pvTrophy') >= 0 && read('social.js').indexOf('Trophy.openSnapshot') >= 0, "a friend's profile opens it read-only");
ok(read('achieve.js').indexOf('GymCore.longestStreak') >= 0, 'achievements use the one longest-streak rule');
ok((read('index.html') + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')).indexOf('Trophy wall') >= 0, 'Help mentions the trophy wall');
eq(G.MAIN_LIFTS, [BENCH, SQUAT, DEAD, PRESS], 'GymCore.MAIN_LIFTS is the four barbell lifts');

/* ---------- real-data copy: every tile equals the matching stat ---------- */
const real = realWorkouts();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const sessions = G.normalizeSessions(real.rows.map(function (w) {
    return {start: w.start, end: w.start + (w.duration_min || 0) * 60000, title: w.title,
      exercises: w.exercises.map(function (e) {
        return {name: e.name, done: e.sets.map(function (x) {
          return {weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec};
        })};
      })};
  }));
  const st = G.stats(sessions, []);
  const prog = G.progress({sessions: sessions});
  const data = T.compute({stats: st, prog: prog, sessions: sessions}, {});

  const exMax = st.exercises.slice().sort(function (a, b) { return b.heaviest - a.heaviest; })[0];
  eq(tile(data.tiles, 'heaviest').value, kg(exMax.heaviest), 'real data: heaviest lift equals stats.exercises');
  eq(tile(data.tiles, 'heaviest').caption.indexOf(exMax.name + ' \u00b7 ') , 0, 'real data: heaviest lift names the exercise');
  G.MAIN_LIFTS.forEach(function (name) {
    const x = st.exercises.filter(function (e) { return e.name === name; })[0];
    if (!x) { ok(!tile(data.tiles, 'e1rm:' + name), 'real data: no 1RM tile when ' + name + ' was never logged'); return; }
    eq(tile(data.tiles, 'e1rm:' + name).value, kg(x.best_e1rm), 'real data: 1RM tile equals stats for ' + name);
    eq(tile(data.tiles, 'e1rm:' + name).date, x.best_e1rm_date, 'real data: 1RM date for ' + name);
  });

  let maxRep = 0, maxRepAt = null;
  sessions.forEach(function (s) {
    Object.keys(s.exercises).forEach(function (name) {
      if (!G.isStrength(s.exercises[name])) return;
      G.workSets(s.exercises[name]).forEach(function (x) {
        if (x.reps > maxRep) { maxRep = x.reps; maxRepAt = name; }
      });
    });
  });
  eq(tile(data.tiles, 'reps').value, String(maxRep), 'real data: most reps equals the highest rep count in the history');
  ok(tile(data.tiles, 'reps').caption.indexOf(maxRepAt + ' \u00b7 ') === 0, 'real data: most reps names the exercise');

  const longW = st.workouts.slice().sort(function (a, b) { return b.minutes - a.minutes; })[0];
  eq(tile(data.tiles, 'longest').value, String(Math.round(longW.minutes)), 'real data: longest workout equals stats.workouts');
  eq(tile(data.tiles, 'longest').date, longW.date, 'real data: longest workout date');

  const rb = {};
  st.workouts.forEach(function (w) {
    const k = wk(w.date), b = rb[k] || (rb[k] = {sets: 0, volume: 0});
    b.sets += w.sets; b.volume += w.volume;
  });
  const bigR = Object.keys(rb).map(function (k) { return {k: k, sets: rb[k].sets, volume: rb[k].volume}; })
    .sort(function (a, b) { return (b.volume - a.volume) || (b.sets - a.sets); })[0];
  eq([tile(data.tiles, 'week').from, Number(tile(data.tiles, 'week').value.replace(/,/g, ''))], [bigR.k, bigR.volume], 'real data: biggest week');
  eq(tile(data.tiles, 'week').caption.indexOf(bigR.sets + ' sets') , 0, 'real data: biggest week set count');

  let bestR = 0, r2 = 0;
  prog.weeks.forEach(function (w) {
    const any = Object.keys(w.sets || {}).some(function (m) { return w.sets[m] > 0; });
    r2 = any ? r2 + 1 : 0; if (r2 > bestR) bestR = r2;
  });
  eq(tile(data.tiles, 'streak').value, String(bestR), 'real data: longest streak equals a week-by-week count');

  const mb = {};
  st.workouts.forEach(function (w) { const k = w.date.slice(0, 7); mb[k] = (mb[k] || 0) + 1; });
  const busiest = Object.keys(mb).sort(function (a, b) { return mb[b] - mb[a] || (a < b ? -1 : 1); })[0];
  eq(tile(data.tiles, 'month').value, String(mb[busiest]), 'real data: busiest month equals stats.workouts');

  console.log('real data (' + sessions.length + ' workouts): ' + data.tiles.length + ' tiles');
  data.tiles.forEach(function (t) {
    console.log('  ' + (t.label + '                  ').slice(0, 24) + ' ' + (t.value + '        ').slice(0, 8) + ' ' +
      (t.unit + '      ').slice(0, 7) + ' ' + t.caption);
  });
}

console.log(fails ? 'TROPHY TESTS FAILED (' + fails + ')' : 'TROPHY TESTS OK');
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
    'print("TROPHY" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('TROPHY') === 0; }).pop();
  if (!line) return {error: 'the importer printed no TROPHY line'};
  try { return {rows: JSON.parse(line.slice(6))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
