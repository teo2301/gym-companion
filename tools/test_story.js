#!/usr/bin/env node
/* Unit tests for the year story cards (phase O): the Year tab of the wrap-up can open a full-screen
 * deck, and every number on it is picked from the wrap the screen already shows
 * (GymCore.wrap({kind:'year'})). Nothing is stored and no maths is added.
 *
 *   node tools/test_story.js            -> "STORY TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_story.js
 *
 * Acceptance: each card's number matches the wrap it came from on fixtures and on the real-data copy
 * (imported through gym_api's existing Hevy importer, like tools/test_trophy.js); the deck is only
 * offered from 10 workouts; the real-data deck is printed for review.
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
for (const f of ['gymcore.js', 'story.js']) {
  new Function('window', fs.readFileSync(path.join(SRC, f), 'utf8'))(win);
}
const G = win.GymCore, S = win.Story;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function card(list, id) { return list.filter(function (c) { return c.id === id; })[0] || null; }
function kg(w) { return String(Math.round(w * 10) / 10); }
function r1(v) { return Math.round(v * 10) / 10; }

/* ---------- fixtures (the shape the app stores) ---------- */

const BENCH = 'Bench Press (Barbell)', ROW = 'Bent Over Row (Barbell)', SQUAT = 'Squat (Barbell)';
function session(dateISO, exercises, minutes) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, 18, 0, 0).getTime();
  return {start: start, end: start + (minutes || 60) * 60000, title: 'Story ' + dateISO, exercises: exercises};
}
function set(w, r, type) { return {weight_kg: w, reps: r, set_type: type || 'normal'}; }

/* Twelve 2025 sessions: March holds three consecutive weeks (the long streak and the busiest
 * month), every lift rises a little, and March's squat is the heaviest weight of the year. */
const HISTORY = [
  session('2025-01-10', {[BENCH]: [set(70, 8)], [ROW]: [set(60, 10)], [SQUAT]: [set(90, 5)]}, 55),
  session('2025-02-14', {[BENCH]: [set(72.5, 8)], [ROW]: [set(62.5, 10)], [SQUAT]: [set(92.5, 5)]}, 58),
  session('2025-03-07', {[BENCH]: [set(75, 8)], [ROW]: [set(65, 10)], [SQUAT]: [set(95, 5)]}, 62),
  session('2025-03-14', {[BENCH]: [set(77.5, 8)], [ROW]: [set(67.5, 10)], [SQUAT]: [set(97.5, 5)]}, 65),
  session('2025-03-21', {[BENCH]: [set(80, 8)], [ROW]: [set(70, 10)], [SQUAT]: [set(100, 5)]}, 70),
  session('2025-05-09', {[BENCH]: [set(82.5, 8)], [ROW]: [set(72.5, 10)], [SQUAT]: [set(102.5, 5)]}, 64),
  session('2025-06-13', {[BENCH]: [set(85, 8)], [ROW]: [set(75, 10)], [SQUAT]: [set(105, 5)]}, 66),
  session('2025-08-08', {[BENCH]: [set(87.5, 8)], [ROW]: [set(77.5, 10)], [SQUAT]: [set(107.5, 5)]}, 61),
  session('2025-09-12', {[BENCH]: [set(90, 8)], [ROW]: [set(80, 10)], [SQUAT]: [set(110, 5)]}, 69),
  session('2025-10-10', {[BENCH]: [set(92.5, 8)], [ROW]: [set(82.5, 10)], [SQUAT]: [set(112.5, 5)]}, 63),
  session('2025-11-14', {[BENCH]: [set(95, 8)], [ROW]: [set(85, 10)], [SQUAT]: [set(115, 5)]}, 67),
  session('2025-12-12', {[BENCH]: [set(97.5, 8)], [ROW]: [set(87.5, 10)], [SQUAT]: [set(117.5, 5)]}, 71)
];
const SESSIONS = G.normalizeSessions(HISTORY);
const NOW = new Date(2026, 5, 1, 12, 0, 0).getTime();       // the year wrap is then 2025
const Y = G.wrap({kind: 'year', now: NOW, sessions: SESSIONS});
const DECK = S.cards(Y);

/* ---------- the gate: ten workouts in the year ---------- */
eq([Y.kind, Y.label, Y.totals.workouts, Y.available], ['year', '2025', 12, true], 'fixture year wrap: 2025, twelve workouts');
eq(S.MIN_WORKOUTS, 10, 'the plan\'s ten-workout minimum is the one constant');
ok(S.ready(Y), 'a year with 12 workouts is ready for the deck');
const NINE = G.wrap({kind: 'year', now: NOW, sessions: G.normalizeSessions(HISTORY.slice(0, 9))});
eq([NINE.totals.workouts, S.ready(NINE)], [9, false], 'nine workouts: cards are built, the deck is not offered');
ok(S.cards(NINE).length >= 5, 'nine workouts: the cards are still there for the wrap itself');
eq([S.ready(G.wrap({kind: 'month', now: NOW, sessions: SESSIONS})), S.ready(null), S.ready({})], [false, false, false],
  'only a year wrap can open the deck');
eq(S.cards(G.wrap({kind: 'week', now: NOW, sessions: SESSIONS})), [], 'a week wrap has no story cards');

/* ---------- the deck: one card per number, in the plan's order ---------- */
eq(DECK.map(function (c) { return c.id; }),
  ['workouts', 'volume', 'biggest', 'month', 'muscle', 'level', 'streak', 'bestpr'],
  'eight cards in the plan\'s order');

const T = Y.totals;
eq([card(DECK, 'workouts').value, card(DECK, 'workouts').unit],
  [String(T.workouts), 'workouts'], 'workouts card: the year\'s workout count');
ok(card(DECK, 'workouts').line.indexOf(T.sets + ' sets') === 0, 'workouts card: the set count leads the line');
ok(/ \d+ h of training/.test(card(DECK, 'workouts').line), 'workouts card: the time in hours: ' + card(DECK, 'workouts').line);
eq(card(DECK, 'workouts').line.indexOf(String(T.active_days) + ' days in the gym') > 0, true,
  'workouts card: the active days are named');
eq(card(DECK, 'workouts').loud, true, 'the workout count is the one accented card');
DECK.filter(function (c) { return c.id !== 'workouts' && c.art; }).forEach(function (c) {
  ok(!c.loud, 'only the first card is accented (' + c.id + ')');
});

eq([card(DECK, 'volume').value, card(DECK, 'volume').unit], [kg(T.volume / 1000), 'tonnes'],
  'volume card: kg / 1000, in tonnes');
ok(card(DECK, 'volume').line.indexOf(String(T.reps) + ' reps') === 0, 'volume card: the rep count leads the line');

const heavyPR = Y.prs.filter(function (p) { return p.w > 0; })
  .sort(function (a, b) { return (b.w - a.w) || (b.e1rm - a.e1rm); })[0];
eq([card(DECK, 'biggest').value, card(DECK, 'biggest').unit], [kg(heavyPR.w), 'kg'],
  'heaviest lift: the biggest weight in the year\'s PRs');
ok(card(DECK, 'biggest').line.indexOf('Squat \u00b7 5 reps') === 0, 'heaviest lift: the lift and reps, no equipment suffix');
ok(card(DECK, 'biggest').line.indexOf('2025') > 0, 'heaviest lift: it carries the date');

const busiest = Y.by_sub.filter(function (b) { return b.workouts > 0; })
  .sort(function (a, b) { return (b.workouts - a.workouts) || (b.sets - a.sets); })[0];
eq([card(DECK, 'month').value, card(DECK, 'month').unit], [String(busiest.workouts), 'workouts'],
  'best month: the highest workout count');
eq(card(DECK, 'month').line, 'March \u00b7 ' + busiest.sets + ' sets', 'best month: the whole month name and its sets');

const topMuscle = Object.keys(Y.muscles).sort(function (a, b) { return Y.muscles[b] - Y.muscles[a]; })[0];
eq([card(DECK, 'muscle').value, card(DECK, 'muscle').unit], [String(Math.round(Y.muscles[topMuscle])), 'sets'],
  'most trained: the muscle with the most sets');
eq(card(DECK, 'muscle').art.kind, 'map', 'most trained: the body map art');
eq(Object.keys(card(DECK, 'muscle').art.fills), [topMuscle], 'most trained: only that muscle is lit');
ok(card(DECK, 'muscle').line.indexOf(G.MUSCLES[topMuscle] + ' got the most work') === 0, 'most trained: it names the muscle');
eq(card(DECK, 'muscle').share.muscles, {[topMuscle]: 1}, 'most trained: the shared picture carries that muscle');

eq([card(DECK, 'level').value, card(DECK, 'level').unit], [Y.level.start + ' \u2192 ' + Y.level.end, ''],
  'level: start and end, as the year card says');
eq(card(DECK, 'level').art.kind, 'level', 'level: the character art at both levels');
eq([card(DECK, 'level').art.from.lv, card(DECK, 'level').art.to.lv], [Y.level.start, Y.level.end],
  'level: the two numbers the characters stand for');
eq(card(DECK, 'level').art.to.tier, Math.floor((Y.level.end - 1) / 10),
  'level: the character tier is the level\'s own ten-level band');
ok(card(DECK, 'level').art.to.tier >= 0 && card(DECK, 'level').art.to.tier <= 4, 'level: the tier stays within the five pictures');
ok(card(DECK, 'level').line.indexOf('\u2192') > 0 || card(DECK, 'level').line.indexOf('A steady year') === 0,
  'level: the line says which tier went to which: ' + card(DECK, 'level').line);

eq([card(DECK, 'streak').value, card(DECK, 'streak').unit], [String(Y.longest_streak_weeks), 'weeks'],
  'streak: the longest run of trained weeks');
ok(Y.longest_streak_weeks >= 2, 'fixture: the three March weeks are a real streak');

const bestPR = Y.prs.slice().sort(function (a, b) { return b.e1rm - a.e1rm; })[0];
eq([card(DECK, 'bestpr').value, card(DECK, 'bestpr').unit], [kg(bestPR.e1rm), 'kg est.'],
  'best lift: the highest estimated 1RM in the year\'s PRs');
ok(card(DECK, 'bestpr').line.indexOf('Squat') === 0 && card(DECK, 'bestpr').line.indexOf('\u00d7 5') > 0,
  'best lift: the lift, weight and reps: ' + card(DECK, 'bestpr').line);

/* ---------- cards drop out instead of showing a zero ---------- */
const THIN = {kind: 'year', available: true, label: '2024',
  totals: {workouts: 10, sets: 100, reps: 900, volume: 800, minutes: 500, active_days: 10},
  prs: [], by_sub: [{label: 'Jan', workouts: 0, sets: 0}], muscles: {}, level: {start: 3, end: 3},
  longest_streak_weeks: 1};
const THIN_CARDS = S.cards(THIN);
eq(THIN_CARDS.map(function (c) { return c.id; }), ['workouts', 'level'],
  'under 1 tonne, no PRs, no month, no muscles and no streak: only those cards');
eq([card(THIN_CARDS, 'level').value, card(THIN_CARDS, 'level').unit], ['3', 'level'], 'a steady level is one number');
eq(card(THIN_CARDS, 'level').line, 'A steady year at Beginner', 'a steady level says so without an arrow');
eq(card(THIN_CARDS, 'level').share.title, 'Level 3', 'a steady level shares as one level');

/* ---------- sharing + markup ---------- */
DECK.forEach(function (c) {
  ok(!!c.kicker, 'card ' + c.id + ' has a kicker');
  ok(!!c.share && !!c.share.title && !!c.share.text, 'card ' + c.id + ' can be shared as a picture');
  ok(!!S.html(c), 'card ' + c.id + ' has markup');
});
const H = S.html({id: 'x', kicker: 'a<b', value: '1', unit: 'u', line: '<i>', art: null});
 eq(H, '<article class="stcard" data-id="x"><div class="stkick">a&lt;b</div>' +
  '<div class="stbig">1<span class="stunit">u</span></div><p class="stline">&lt;i&gt;</p></article>',
  'html: every field is escaped');
ok(S.html(DECK[0]).indexOf('class="stcard loud"') > 0, 'html: the first card is the loud one');

/* a horizontal drag: 40 px is the line between a swipe and a tap */
eq([S.swipeDelta(-120), S.swipeDelta(120), S.swipeDelta(39), S.swipeDelta(-40), S.swipeDelta(null), S.swipeDelta('x')],
  [1, -1, 0, 1, 0, 0], 'swipeDelta: left is next, right is previous, 40 px minimum');

/* ---------- static guards: wired into the app, the build, the help and Back ---------- */
function read(rel) { return fs.readFileSync(path.join(SRC, rel), 'utf8'); }
function readTool(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
ok(read('index.html').indexOf('<script src="story.js"></script>') >= 0, 'index.html loads story.js');
ok(readTool('tools/build.sh').indexOf('story.js') >= 0, 'tools/build.sh ships story.js');
ok(read('sw-public.js').indexOf("'story.js'") >= 0, 'sw-public.js caches story.js');
ok(read('design.css').indexOf('Year story cards (phase O)') >= 0, 'design.css has the phase O block');
ok(read('wrap.js').indexOf('storyLaunch') >= 0 && read('wrap.js').indexOf('Story.open(D') >= 0,
  'the wrap-up Year tab offers the deck');
ok(read('progress.js').indexOf("on('story') && window.Story") >= 0, 'Android Back closes the deck');
ok(read('index.html').indexOf("cur === 'story'") >= 0, 'a live re-render does not pull the deck away');
ok((read('index.html') + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')).indexOf('Play your year') >= 0, 'Help mentions Play your year');

/* ---------- real-data copy: each card equals the wrap it reads ---------- */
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
  const yearNow = new Date(2027, 0, 15, 12, 0, 0).getTime();     // the export runs to Dec 2026
  const RY = G.wrap({kind: 'year', now: yearNow, sessions: sessions});
  const RD = S.cards(RY);

  ok(S.ready(RY), 'real data: the year has ' + RY.totals.workouts + ' workouts, so the deck is offered');
  eq(RD.length, 8, 'real data: all eight cards have data');
  eq(RD.map(function (c) { return c.id; }), DECK.map(function (c) { return c.id; }), 'real data: the same eight cards');
  eq(card(RD, 'workouts').value, String(RY.totals.workouts), 'real data: workouts card');
  eq(card(RD, 'volume').value, kg(RY.totals.volume / 1000), 'real data: tonnes lifted');
  eq(card(RD, 'bestpr').value, kg(RY.prs.slice().sort(function (a, b) { return b.e1rm - a.e1rm; })[0].e1rm),
    'real data: best lift equals the PR list');
  eq(card(RD, 'streak').value, String(RY.longest_streak_weeks), 'real data: longest streak');

  console.log('real data (' + sessions.length + ' workouts, ' + RY.label + '): ' + RD.length + ' cards');
  RD.forEach(function (c) {
    console.log('  ' + (c.kicker + '                ').slice(0, 18) + ' ' + (c.value + '          ').slice(0, 10) +
      ' ' + (c.unit + '        ').slice(0, 9) + ' ' + c.line);
  });
}

console.log(fails ? 'STORY TESTS FAILED (' + fails + ')' : 'STORY TESTS OK');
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
    'print("STORY" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('STORY') === 0; }).pop();
  if (!line) return {error: 'the importer printed no STORY line'};
  try { return {rows: JSON.parse(line.slice(5))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
