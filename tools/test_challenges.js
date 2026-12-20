#!/usr/bin/env node
/* Unit tests for the weekly-challenge card (phase C), plus the week keys of the real history.
 *
 *   node tools/test_challenges.js                       -> "CHALLENGES TESTS OK" or the failures
 *   GYM_SRC=/path/to/static/gym node tools/test_challenges.js
 *
 * The clock is pinned to 2026-12-10 (a Thursday, week starting Mon 7 Dec) wherever the card asks
 * "is this the current week". Covers the week key (Sunday 23:30, the BST change, year boundaries),
 * the date range wording, the ranked lines, the shared group total, the private / empty / no-friends
 * states and HTML escaping. The real-data copy is imported through gym_api's existing Hevy importer
 * (like tools/test_focus.js) and every workout date is bucketed into its Monday week and printed.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');
const NOW = '2026-12-10';                       // Thursday of the week that starts on Mon 7 Dec 2026

const win = {navigator: {languages: ['en-GB']}};   // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'challenges.js']) new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
const C = win.Challenges;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- 1. week keys come from the date strings, never from epoch ms ---------- */
const KEYS = [
  ['2026-12-07', '2026-12-07'],       // Monday
  ['2026-12-10', '2026-12-07'],       // Thursday
  ['2026-12-13', '2026-12-07'],       // Sunday: a 23:30 session still belongs to the week that started 6 days earlier
  ['2026-12-14', '2026-12-14'],       // the next Monday starts a new week
  ['2026-10-19', '2026-10-19'],       // the week of the BST change
  ['2026-10-25', '2026-10-19'],       // Sunday the clocks went back: still the same week
  ['2026-10-26', '2026-10-26'],
  ['2026-01-01', '2025-12-29'],       // New Year's Day 2026 falls in the week from Mon 29 Dec 2025
  ['2028-02-29', '2028-02-28']        // leap day
];
KEYS.forEach(([d, want]) => eq(C.weekOf(d), want, 'week key of ' + d));
eq(C.weekOf(C.weekOf('2026-12-13')), '2026-12-07', 'week key is stable (a Monday maps to itself)');
KEYS.forEach(([d]) => {
  const mon = C.weekOf(d), days = [0, 1, 2, 3, 4, 5, 6].map(n => C.addDays(mon, n));
  ok(days.indexOf(d) >= 0 && days.every(x => C.weekOf(x) === mon), 'week of ' + d + ' is seven days, all in that week');
});

/* ---------- 2. calendar arithmetic across months, years and the BST change ---------- */
eq(C.addDays('2026-12-31', 1), '2027-01-01', 'addDays over New Year');
eq(C.addDays('2026-01-01', -1), '2025-12-31', 'addDays backwards over New Year');
eq(C.addDays('2026-10-24', 1), '2026-10-25', 'addDays over the autumn clock change');
eq(C.addDays('2026-03-28', 1), '2026-03-29', 'addDays over the spring clock change');
eq(C.addDays('2026-12-07', 6), '2026-12-13', 'a week ends on Sunday');

/* ---------- 3. the date range wording ---------- */
eq(C.range('2026-12-07', C.addDays('2026-12-07', 6)), '7–13 Dec', 'range inside one month');
eq(C.range('2026-12-28', C.addDays('2026-12-28', 6)), '28 Dec – 3 Jan', 'range across New Year');
eq(C.range('2026-06-29', C.addDays('2026-06-29', 6)), '29 Jun – 5 Jul', 'range across a month end');

/* ---------- 4. the card: ranked lines + one shared total, you named "You" ---------- */
const ME = {id: 'me', name: 'Alex Doe', mine: true, shared: true, lv: 30, workouts: 3, sets: 42, streak: true, balance: 12};
const ALICE = {id: 'a', name: 'Alice', mine: false, shared: true, lv: 12, workouts: 4, sets: 54, streak: true, balance: 3};
const BOB = {id: 'b', name: 'Bob', mine: false, shared: true, lv: 8, workouts: 2, sets: 30, streak: false, balance: null};
const RANK = {workouts: ['a', 'me', 'b'], sets: ['a', 'me', 'b'], streak: ['me', 'a'], balance: ['a', 'me']};
function data(week, people, rank, group) {
  return {ok: true, week: week, people: people, rank: rank || RANK,
    group: group || {workouts: 9, sets: 126, volume: 21000}};
}

const v = C.view(data('2026-12-07', [ME, ALICE, BOB]), NOW);
eq(v.hidden, false, 'card: shown with friends');
eq(v.isCurrent, true, 'card: week of 7 Dec is this week on 10 Dec');
eq(v.when, '7–13 Dec', 'card: shows the week it covers');
eq(v.button, 'Last week', 'card: offers last week while on this week');
eq(v.headline, '<b>9</b> workouts · <b>126</b> sets · <b>21,000</b> kg together', 'card: one shared group total');
eq(v.rows.map(r => r.label), ['Workouts', 'Sets', 'Week streak', 'Balance'], 'card: four ranked lines');
eq(v.rows[0].text, 'Alice 4 · You 3 · Bob 2', 'card: workouts ranked, you named "You"');
eq(v.rows[1].text, 'Alice 54 · You 42 · Bob 30', 'card: sets ranked');
eq(v.rows[2].text, 'You · Alice', 'card: streak kept, no numbers');
eq(v.rows[3].text, 'Alice 3 apart · You 12 apart', 'card: balance shown as the gap between the groups');
eq(v.note, '', 'card: nothing to explain when everyone is in');
ok(v.rows.every(r => r.mine), 'card: your own line is marked');

const past = C.view(data('2026-11-30', [ME, ALICE]), NOW);
eq([past.isCurrent, past.button, past.when], [false, 'This week', '30 Nov – 6 Dec'], 'card: a past week can go back to this week');

/* you are 4th: still see your score instead of a name you don't know */
const FOURTH = {id: 'me', name: 'Me', mine: true, shared: true, workouts: 1, sets: 9, streak: false, balance: null};
const four = C.view(data('2026-12-07', [ALICE, BOB, {id: 'c', name: 'Cleo', shared: true, workouts: 2, sets: 8}, FOURTH],
  {workouts: ['a', 'b', 'c', 'me'], sets: ['a', 'b', 'c', 'me'], streak: [], balance: []}), NOW);
eq(four.rows[0].text, 'Alice 4 · Bob 2 · Cleo 2 · You 1', 'card: your line is added when you are outside the top three');

/* ---------- 5. hidden / empty / private states (progressive disclosure, no blame) ---------- */
const alone = C.view(data('2026-12-07', [ME], {workouts: ['me'], sets: ['me'], streak: [], balance: []}, {workouts: 3, sets: 42, volume: 9000}), NOW);
eq([alone.hidden, C.html(alone)], [true, ''], 'card: hidden with no friends');
const quiet = C.view(data('2026-12-07', [ME, ALICE], {workouts: [], sets: [], streak: [], balance: []}, {workouts: 0, sets: 0, volume: 0}), NOW);
eq(quiet.rows, [], 'card: nobody trained this week -> no ranked lines');
eq(quiet.headline, '', 'card: no group total to show');
eq(quiet.note, 'No workouts logged this week yet — the first one starts it.', 'card: encouraging empty week');
const priv = Object.assign({}, ME, {shared: false, workouts: undefined, sets: undefined, streak: undefined, balance: undefined});
const PV = data('2026-12-07', [priv, ALICE], {workouts: ['a'], sets: ['a'], streak: ['a'], balance: ['a']}, {workouts: 4, sets: 54, volume: 9000});
win.Social = {sharing: function () { return false; }};        // the local "Share my stats" switch
const pv = C.view(PV, NOW);
eq(pv.note, 'Your stats are private, so you have no score. Turn on Share my stats in your Profile to join in.', 'card: private stats explained without blame');
eq(pv.rows.length, 4, 'card: friends still rank when you are private');
win.Social = {sharing: function () { return true; }};         // shares, but no snapshot has arrived yet
eq(C.view(PV, NOW).note, 'Your week hasn’t reached the server yet — it shows after the next sync.', 'card: an unsent week is not blamed on privacy');
delete win.Social;

/* ---------- 6. names are escaped (a friend cannot inject markup) ---------- */
const EVIL = {id: 'x', name: 'Evil<b>x</b>', shared: true, workouts: 1, sets: 1, streak: false, balance: null};
const evil = C.view(data('2026-12-07', [ME, EVIL], {workouts: ['x', 'me'], sets: ['x', 'me'], streak: [], balance: []}, {workouts: 4, sets: 43, volume: 100}), NOW);
const out = C.html(evil);
ok(out.indexOf('<b>x</b>') < 0 && out.indexOf('Evil&lt;b&gt;x&lt;/b&gt;') >= 0, 'card: friend names are escaped');

/* ---------- 7. the real-data copy: every workout date lands in its Monday week ---------- */
const real = realDays();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const days = real.days;
  const weeks = {};
  let bad = 0;
  days.forEach(x => {
    const mon = C.weekOf(x.d);
    if (!mon || mon > x.d || x.d > C.addDays(mon, 6)) bad++;
    weeks[mon] = (weeks[mon] || 0) + 1;
  });
  ok(days.length > 20, 'real data: workouts found (' + days.length + ')');
  eq(bad, 0, 'real data: every date sits inside its own Monday week');
  eq(Object.keys(weeks).reduce((a, k) => a + weeks[k], 0), days.length, 'real data: every workout counted once');
  const keys = Object.keys(weeks).sort().reverse().slice(0, 8);
  keys.forEach(k => {
    const rows = days.filter(x => C.weekOf(x.d) === k);
    console.log('  week ' + k + ' (' + C.range(k, C.addDays(k, 6)) + '): ' + rows.length + ' workout' + (rows.length === 1 ? '' : 's') + ', ' +
      rows.reduce((a, x) => a + (x.s || 0), 0) + ' sets, ' + rows.reduce((a, x) => a + (x.v || 0), 0) + ' kg');
  });
  const sunday = days.filter(x => C.weekOf(x.d) !== x.d).length;
  console.log('real data: ' + days.length + ' workouts in ' + Object.keys(weeks).length + ' Monday weeks (' +
    sunday + ' not on a Monday, all keyed to their own week)');
}

console.log(fails ? 'CHALLENGES TESTS FAILED (' + fails + ')' : 'CHALLENGES TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */
function realDays() {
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
    'out = [{"d": w["date_str"], "s": w["total_sets"], "v": w["total_volume_kg"]}',
    '       for w in (gym_api._workout_json("real|" + t + "|" + s, "hevy", rs) for (t, s), rs in groups.items())]',
    'print("DAYS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('DAYS') === 0).pop();
  if (!line) return {error: 'importer printed no DAYS line'};
  try { return {days: JSON.parse(line.slice(4))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
