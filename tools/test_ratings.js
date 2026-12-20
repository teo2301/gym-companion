#!/usr/bin/env node
/* Unit tests for workout ratings (phase R). No dependencies, no browser.
 *
 *   node tools/test_ratings.js              -> "RATINGS TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_ratings.js
 *
 * Covers the store shape ({start_time: 1-5}), a real backup round trip (through GymStore with a
 * localStorage shim: replace restores, merge keeps this phone's choice), deleting a workout dropping
 * its rating, the averages ignoring unrated sessions, the "3+ rated" wrap-up line (and that it stays
 * quiet below three), the wording in Progress, and the static guards (CSV/snapshot untouched).
 * The real-data copy is rated on its real weeks and the resulting wrap line is printed for review.
 * The clock is pinned for the fixtures (Tue 8 Dec 2026, 10:00 local), like tools/test_wrap.js.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

const CORE = fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8');
const STORE = fs.readFileSync(path.join(SRC, 'gymstore.js'), 'utf8');
const win = {};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js']) new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
new Function('window', CORE)(win);
new Function('window', fs.readFileSync(path.join(SRC, 'ratings.js'), 'utf8'))(win);
const G = win.GymCore, R = win.Ratings;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();          // Tue 8 Dec 2026, 10:00 local
function session(dateISO, title, hour, w) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour || 18, 0, 0).getTime();
  return {start: start, end: start + 60 * 60000, title: title,
    exercises: {'Squat (Barbell)': [{weight_kg: w || 90, reps: 5, set_type: 'normal'}]}};
}
const W = [session('2026-11-30', 'Lower A'), session('2026-12-02', 'Upper A'), session('2026-12-04', 'Lower B')];
function key(s) { return G.ratingKey(s.start); }

/* ---------- 1. the map: keys, cleaning, get/set, never mutated ---------- */
eq(G.ratingKey(1765000000000), '1765000000000', 'key: a start time becomes its string');
eq(G.ratingKey('1765000000123.4'), '1765000000123', 'key: a fractional start rounds to whole ms');
eq(G.ratingKey(0) + '|' + G.ratingKey(null) + '|' + G.ratingKey('x') + '|' + G.ratingKey(-5), '|||',
  'key: no start time means no key');
eq(G.cleanRatings({'1000': 4, '2000': 5, '3000': 0, '4000': 6, '5000': 'bad', '6000': '3.6', '7000': 'three'}),
  {'1000': 4, '2000': 5, '6000': 4}, 'clean: keeps only whole stars 1-5, rounds a numeric string');
eq(G.cleanRatings(null), {}, 'clean: no map -> empty');
eq(G.cleanRatings([1, 2, 3]), {}, 'clean: an array is not a map');
eq(G.ratingOf({'1000': 4}, 1000), 4, 'of: a saved rating is found by its start time');
eq(G.ratingOf({'1000': 4}, '1000'), 4, 'of: a numeric string start works too');
eq(G.ratingOf({'1000': 9}, 1000) + G.ratingOf({'1000': 4}, 999), 0, 'of: an out-of-range value / another workout -> 0');
const before = {'1000': 2};
eq(G.setRating(before, 1000, 5), {'1000': 5}, 'set: replaces the rating');
eq(G.setRating(before, 2000, 3), {'1000': 2, '2000': 3}, 'set: adds a new workout');
eq(G.setRating(before, 1000, 0), {}, 'set: 0 clears it (tap the same star again)');
eq(G.setRating(before, 1000, null), {}, 'set: no stars clears it');
eq(G.setRating(before, 0, 5), before, 'set: without a start time nothing changes');
eq(before, {'1000': 2}, 'set: the input map is never mutated (the store gets a new object)');
eq(R.of({'1000': 3}, 1000), 3, 'Ratings.of: the module uses the engine rules');

/* ---------- 2. listed sessions, averages, wording ---------- */
const rated = G.ratedSessions(W, {[key(W[0])]: 5, [key(W[2])]: 4, '42': 5}, null, null);
eq(rated.map(x => x.title), ['Lower B', 'Lower A'], 'list: only rated sessions, newest first');
eq(rated[0].date, '2026-12-04', 'list: carries the local date');
eq(G.ratedSessions(W, {[key(W[0])]: 5, [key(W[2])]: 4}, '2026-12-01', '').map(x => x.title), ['Lower B'],
  'list: the period start filters');
eq(G.ratedSessions(W, {[key(W[0])]: 5, [key(W[2])]: 4}, '', '2026-12-03').map(x => x.title), ['Lower A'],
  'list: the period end filters');
eq(G.ratedSessions(W, {[key(W[0])]: 5}, null, null)[0].stars, 5, 'list: the star count is kept');
eq(G.ratedSessions([{start: NOW, started: NOW, title: 'Raw', exercises: {}}], {[String(NOW)]: 4}, null, null).length, 1,
  'list: a raw stored session (with `started`) is normalized');
eq(G.ratingAvg([{stars: 5}, {stars: 4}]), 4.5, 'avg: mean of the rated sessions');
eq(G.ratingAvg([]), null, 'avg: nothing rated -> null (never 0)');
eq(R.summary(rated), {count: 2, avg: 4.5}, 'summary: count + 1-decimal average');
eq(R.summary([]), {count: 0, avg: 0}, 'summary: an empty list is quiet');
eq(R.line(R.summary(rated)), 'Session rating <b>4.5 / 5</b> from 2 rated sessions.',
  'line: the Progress wording (plural)');
eq(R.line({count: 1, avg: 4}), 'Session rating <b>4.0 / 5</b> from 1 rated session.', 'line: one rated session reads singular');
eq(R.line({count: 0, avg: 0}), '', 'line: nothing rated -> no line at all');
eq(R.stars(4), '\u2605\u2605\u2605\u2605\u2606', 'stars: four filled, one empty');
eq(R.stars(0) + '|' + R.stars(9) + '|' + R.stars('3'), '\u2606\u2606\u2606\u2606\u2606|\u2605\u2605\u2605\u2605\u2605|\u2605\u2605\u2605\u2606\u2606',
  'stars: 0 is empty, 9 clamps to five, a string works');

/* ---------- 3. wrap-up: "Best rated" only once 3+ are rated ---------- */
function wrapWeek(ratings) {
  return G.wrap({kind: 'week', offset: 0, now: NOW, sessions: W, ratings: ratings});
}
let w0 = wrapWeek(undefined);
eq(w0.ratings, {count: 0, avg: null, best: null}, 'wrap: no ratings -> a quiet summary');
ok(!w0.good.some(x => x.id === 'ratings'), 'wrap: no rating line when nothing is rated');

let w2 = wrapWeek({[key(W[0])]: 5, [key(W[1])]: 3});
eq([w2.ratings.count, w2.ratings.avg], [2, 4], 'wrap: the summary counts rated sessions');
ok(!w2.good.some(x => x.id === 'ratings'), 'wrap: stays quiet with only two rated sessions');

let w3 = wrapWeek({[key(W[0])]: 5, [key(W[1])]: 3, [key(W[2])]: 4});
const li = w3.good.filter(x => x.id === 'ratings')[0];
ok(!!li, 'wrap: three rated sessions add the Best rated line');
eq(li && li.title, 'Best rated', 'wrap: the line is titled "Best rated"');
eq(li && li.text, 'Lower A on 30 Nov was your favourite \u2014 5 out of 5. Your 3 rated sessions average 4.0.',
  'wrap: the wording names the best session, its date and the average');
eq([w3.ratings.count, w3.ratings.avg], [3, 4], 'wrap: the return value carries count + average');
eq(w3.ratings.best && [w3.ratings.best.title, w3.ratings.best.stars], ['Lower A', 5], 'wrap: and the best session');

/* a tie goes to the later session; a rating outside the period is ignored */
const tie = wrapWeek({[key(W[0])]: 5, [key(W[1])]: 5, [key(W[2])]: 4, '42': 1});
eq(tie.ratings.best.title, 'Upper A', 'wrap: two equal top ratings -> the later session');
eq(tie.ratings.count, 3, 'wrap: a rating from another week never counts');
const outside = wrapWeek({[key(W[0])]: 5, [key(W[1])]: 5, [key(W[2])]: 5});
eq(outside.good.filter(x => x.id === 'ratings').length, 1, 'wrap: one line, never two');

/* unrated sessions never drag the average down */
const mixed = G.wrap({kind: 'week', offset: 0, now: NOW, ratings: {[key(W[0])]: 5, [key(W[1])]: 4, [key(W[2])]: 3},
  sessions: W.concat([session('2026-12-05', 'Unrated')])});
eq(mixed.ratings.count, 3, 'wrap: an unrated session is left out of the count');
eq(mixed.totals.workouts, 4, 'wrap: but it still counts as a workout');

/* ---------- 4. a real backup round trip through the store ---------- */
function memWindow() {
  const ls = {};
  const w = {localStorage: {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(ls, k) ? ls[k] : null; },
    setItem: function (k, v) { ls[k] = String(v); },
    removeItem: function (k) { delete ls[k]; }
  }};
  new Function('window', CORE)(w);
  return w;
}
const START = W[0].start;
function rawSession() {
  return {id: 'w1', started: START, ended: START + 3600000, title: 'Lower A',
    exercises: {'Squat (Barbell)': [{weight_kg: 90, reps: 5, set_type: 'normal'}]}};
}

(async function () {
  const w = memWindow();
  w.fetch = function () { return Promise.resolve({ok: false}); };       // no exercises.json offline
  w.localStorage.setItem('gymLocalSessions', JSON.stringify([rawSession()]));
  new Function('window', STORE)(w);                                    // gymstore without IndexedDB -> memory store
  const Store = await w.GymStore.create({mode: 'public'});

  await Store.set('workoutRatings', {[String(START)]: 5, '999': 9, abc: 3});
  const bk = await Store.backupData();
  eq(bk.workoutRatings, {[String(START)]: 5}, 'backup: carries the valid ratings only');
  eq(bk.settings.workoutRatings, null, 'backup: carried once, at the top level');
  eq(bk.schemaVersion, 1, 'backup: the format version is unchanged (an old backup still restores)');

  await Store.set('workoutRatings', {});
  await Store.restore(bk, 'replace');
  eq(await Store.get('workoutRatings'), {[String(START)]: 5}, 'restore (replace): the rating comes back');

  await Store.set('workoutRatings', {[String(START)]: 2});
  await Store.restore(bk, 'merge');
  eq(await Store.get('workoutRatings'), {[String(START)]: 2}, 'restore (merge): this phone\u2019s rating wins');

  await Store.restore({schemaVersion: 1, sessions: [], seedBests: {}, routines: {templates: {}, hidden: []}}, 'replace');
  eq(await Store.get('workoutRatings'), {}, 'restore: an old backup (no ratings) restores as empty, never a crash');

  await Store.restore(bk, 'replace');                    // the session (and its rating) are back
  await Store.set('workoutRatings', {[String(START)]: 5});
  const del = await Store.deleteWorkout('w1');
  eq(del, {ok: true}, 'delete: the workout is removed');
  eq(await Store.get('workoutRatings'), {}, 'delete: its rating goes with it');
  eq((await Store.workouts()).length, 0, 'delete: nothing left in history');

  /* ---------- 5. guards on the app files ---------- */
  ok(/var KEYS = \[[^\]]*'workoutRatings'/.test(STORE), 'gymstore: workoutRatings is a stored key (backup + settings)');
  ok(/workoutRatings: 'gymWorkoutRatings'/.test(STORE), 'gymstore: it has a localStorage name for the private build');
  ok(/kvGet\('workoutRatings'\)/.test(STORE.slice(STORE.indexOf('store.backupData'), STORE.indexOf('store.restore'))),
    'gymstore: a backup carries the ratings');
  ok(/next\.workoutRatings = core\(\)\.cleanRatings/.test(STORE), 'gymstore: replace restores them');
  ok(/this phone's wins/.test(STORE) || /rtIn\[k\]/.test(STORE), 'gymstore: merge keeps this phone\u2019s rating');
  const social = fs.readFileSync(path.join(SRC, 'social.js'), 'utf8');
  ok(social.indexOf('workoutRatings') < 0, 'social.js: ratings are never in the friends snapshot');
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  ok(/<script src="ratings\.js"><\/script>/.test(html), 'index.html: ratings.js is loaded');
  ok(html.indexOf('ratings.js') < html.indexOf('progress.js'), 'index.html: ratings.js loads before progress.js');
  ok(/id="doneRate"/.test(html), 'index.html: the done screen has the stars mount');
  ok(/Ratings\.mountDone\(\$\('doneRate'\), live\)/.test(html), 'index.html: renderSummary draws the stars');
  const css = fs.readFileSync(path.join(SRC, 'design.css'), 'utf8');
  ok(/Workout rating \(phase R\)/.test(css) && /\.rtsb\{[^}]*height:44px/.test(css), 'design.css: the stars are 44px targets');
  const build = fs.readFileSync(path.join(ROOT, 'tools', 'build.sh'), 'utf8');
  ok(build.indexOf('ratings.js') >= 0, 'build.sh lists ratings.js');
  const sw = fs.readFileSync(path.join(SRC, 'sw-public.js'), 'utf8');
  ok(sw.indexOf("'ratings.js'") >= 0, 'sw-public.js caches ratings.js');

  /* ---------- 6. real-data copy: the real weeks, printed ---------- */
  const real = realWorkouts();
  if (real.error) {
    (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
  } else {
    const sessions = G.normalizeSessions(real.rows.map(function (x) {
      return {start: x.start, end: x.start + (x.duration_min || 0) * 60000, title: x.title,
        exercises: x.exercises.map(function (e) {
          return {name: e.name, done: e.sets.map(function (s) {
            return {weight_kg: s.w, reps: s.r, set_type: s.type, distance_km: s.km, duration_seconds: s.sec};
          })};
        })};
    })).filter(function (s) { return !/^Cardio$/i.test(s.title); });
    ok(sessions.length > 10, 'real data: sessions parsed (' + sessions.length + ')');

    // the week with the most workouts, so the printed line has something real to say
    const weeks = {};
    sessions.forEach(function (s) {
      const d = new Date(s.start); d.setHours(0, 0, 0, 0);
      const mon = new Date(d); mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7);
      const k = String(mon.getTime());
      (weeks[k] = weeks[k] || []).push(s);
    });
    const pick = Object.keys(weeks).map(function (k) { return weeks[k]; })
      .filter(function (l) { return l.length >= 3; })
      .sort(function (a, b) { return b[b.length - 1].start - a[a.length - 1].start; })[0]
      || Object.keys(weeks).map(function (k) { return weeks[k]; })
        .sort(function (a, b) { return (b.length - a.length) || (b[b.length - 1].start - a[a.length - 1].start); })[0];
    const stars = [5, 4, 3], ratings = {};
    pick.slice(0, 3).forEach(function (s, i) { ratings[G.ratingKey(s.start)] = stars[i]; });
    const monday = new Date(pick[pick.length - 1].start); monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    const nowReal = monday.getTime() + 7 * 86400000 + 3600000;        // Tue after that week
    const wReal = G.wrap({kind: 'week', offset: 0, now: nowReal, sessions: sessions, ratings: ratings});
    const lineReal = wReal.good.filter(function (x) { return x.id === 'ratings'; })[0];
    const ratedReal = G.ratedSessions(sessions, ratings, wReal.start, wReal.end);
    console.log('ratings: ' + SessionsTxt(ratedReal) + ' rated in ' + wReal.label +
      ' \u00b7 ' + R.line(R.summary(ratedReal)).replace(/<[^>]+>/g, ''));
    if (lineReal) console.log('wrap: ' + lineReal.title + ' \u2014 ' + lineReal.text);
    else console.log('wrap: quiet (' + ratedReal.length + ' rated in that week, needs 3)');
    ok(wReal.ratings.count === ratedReal.length, 'real data: the wrap summary matches the rated sessions in the period');
    ok(!lineReal || /out of 5/.test(lineReal.text), 'real data: the line reads in plain words');
  }

  function SessionsTxt(list) {
    return list.map(function (x) { return x.date + ' ' + x.title + ' ' + x.stars + '/5'; }).join(', ');
  }

  if (fails) { console.log('\n' + fails + ' failure(s)'); process.exit(1); }
  console.log('RATINGS TESTS OK');
})().catch(function (e) { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });

/* ---------- the real-data copy, through the app's own importer ---------- */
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
    'print("RATINGS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('RATINGS') === 0; }).pop();
  if (!line) return {error: 'the importer printed no RATINGS line'};
  try { return {rows: JSON.parse(line.slice(7))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
