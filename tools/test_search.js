#!/usr/bin/env node
/* Unit tests for the workout history search (phase V). No dependencies, no browser.
 *
 *   node tools/test_search.js           -> "SEARCH TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_search.js
 *
 * Covers the one shared rule (GymCore.search): a case-insensitive substring match on a workout's
 * title, its exercise names and its notes, newest first, at most 50, with the field that matched.
 * Then the two callers: the "All workouts" sheet (Recent workouts → See all) and the calendar's
 * Table view. The real-data copy is read through the app's own importer (gym_data.read_sessions via
 * gym_api), and its matches are printed and cross-checked against a plain filter.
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
const search = G.search;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const BENCH = 'Bench Press (Barbell)';
const SQUAT = 'Squat (Barbell)';
const ROW = 'Bent Over Row (Barbell)';

function day(iso, h) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, h == null ? 18 : h, 0, 0).getTime();
}
function sets(list) { return list.map(x => ({weight_kg: x[0], reps: x[1], set_type: 'normal'})); }
/* the shape Store.sessions() / the app's history uses: exercises is a name -> sets map */
function session(iso, title, exercises, note) {
  const start = day(iso);
  const s = {id: 's-' + iso + '-' + title, start: start, end: start + 3600e3, date_str: iso, title: title, exercises: exercises};
  if (note) s.note = note;
  return s;
}

const PUSH = session('2026-11-02', 'Push', {[BENCH]: sets([[80, 5]])});
const PULL = session('2026-11-04', 'Pull', {[ROW]: sets([[60, 8]])}, 'Felt strong, good sleep');
const LEGS = session('2026-11-06', 'Legs', {[SQUAT]: sets([[100, 5]]), 'Leg Press (Machine)': sets([[140, 10]])});
const CARDIO = session('2026-11-08', 'Sunday run', {'Treadmill': sets([[0, 0]])}, 'easy 5k');
const SESSIONS = [PUSH, PULL, LEGS, CARDIO];

/* ---------- 1. the title ---------- */
{
  const r = search(SESSIONS, 'push');
  eq(r.map(x => x.id), [PUSH.id], 'title: "push" finds the Push workout');
  eq(r[0].hit, {field: 'title', text: 'Push'}, 'title: says it matched the title');
  eq(search(SESSIONS, 'PUSH').map(x => x.id), [PUSH.id], 'title: case-insensitive');
  eq(search(SESSIONS, 'us').map(x => x.id), [PUSH.id], 'title: a substring in the middle matches');
  eq(search(SESSIONS, 'sun').map(x => x.id), [CARDIO.id], 'title: "sun" finds "Sunday run"');
}

/* ---------- 2. the exercise names ---------- */
{
  const r = search(SESSIONS, 'bench');
  eq(r.map(x => x.id), [PUSH.id], 'exercise: "bench" finds the workout holding Bench Press');
  eq(r[0].hit, {field: 'exercise', text: BENCH}, 'exercise: says which exercise matched');
  eq(search(SESSIONS, 'leg press').map(x => x.id), [LEGS.id], 'exercise: a full name matches');
  eq(search(SESSIONS, 'machine').map(x => x.id), [LEGS.id], 'exercise: part of a name matches');
  eq(search(SESSIONS, 'squat').length, 1, 'exercise: one workout for Squat');
}

/* ---------- 3. the notes ---------- */
{
  const r = search(SESSIONS, 'sleep');
  eq(r.map(x => x.id), [PULL.id], 'notes: "sleep" finds the workout whose note says so');
  eq(r[0].hit, {field: 'notes', text: 'Felt strong, good sleep'}, 'notes: the whole note comes back');
  eq(search(SESSIONS, '5K').map(x => x.id), [CARDIO.id], 'notes: case-insensitive');
}

/* ---------- 4. nothing, and an empty query ---------- */
eq(search(SESSIONS, 'zumba'), [], 'no match: an unknown word returns nothing');
eq(search(SESSIONS, ''), [], 'empty: an empty query matches nothing');
eq(search(SESSIONS, '   '), [], 'empty: whitespace only matches nothing');
eq(search(SESSIONS, null), [], 'empty: null matches nothing');
eq(search([], 'push'), [], 'no match: an empty history returns nothing');
eq(search(null, 'push'), [], 'no match: a missing list returns nothing');
/* extra spaces inside the query are collapsed, so "bench   press" is the same as "bench press" */
eq(search(SESSIONS, 'bench   press').length, 1, 'query: repeated spaces are ignored');

/* ---------- 5. newest first, at most 50 ---------- */
{
  const many = [];
  for (let i = 0; i < 60; i++) {
    const d = new Date(2026, 0, 1 + i);
    const iso = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    many.push(session(iso, 'Day ' + (i + 1), {'Bench Press (Barbell)': sets([[60 + i, 5]])}));
  }
  const r = search(many, 'day');
  eq(r.length, 50, 'cap: at most 50 results');
  eq(r[0].title, 'Day 60', 'cap: the newest match is first');
  eq(r[49].title, 'Day 11', 'cap: the oldest of the 50 is day 11');
  ok(r.every((x, i) => i === 0 || r[i - 1].start >= x.start), 'cap: results run newest first');
  eq(search(many, 'day', {max: 5}).map(x => x.title), ['Day 60', 'Day 59', 'Day 58', 'Day 57', 'Day 56'], 'cap: max can be lowered');
  eq(search(many, 'day', {max: 0}), [], 'cap: max 0 returns nothing');
  /* the list is not reordered in place */
  eq(many[0].title, 'Day 1', 'cap: the caller\'s list keeps its own order');
}

/* ---------- 6. a title match wins over an exercise or note match ---------- */
{
  const both = session('2026-11-09', 'Bench day', {'Bench Press (Barbell)': sets([[80, 5]])}, 'bench again');
  const r = search([both], 'bench');
  eq(r[0].hit.field, 'title', 'order: the title is checked first');
  const ex = session('2026-11-09', 'Push', {'Bench Press (Barbell)': sets([[80, 5]])}, 'bench again');
  eq(search([ex], 'bench')[0].hit.field, 'exercise', 'order: an exercise name beats the note');
}

/* ---------- 7. the result is a copy (nothing is stored on the session) ---------- */
{
  const s = session('2026-11-02', 'Push', {[BENCH]: sets([[80, 5]])});
  const r = search([s], 'push');
  ok(r[0] !== s, 'copy: the result is not the stored session');
  ok(!('hit' in s), 'copy: the stored session gains no hit field');
  eq(s.hit, undefined, 'copy: the stored session is untouched');
  eq(r[0].title, s.title, 'copy: the copy keeps the workout fields');
}

/* ---------- 8. the other shapes the two callers pass ---------- */
{
  /* the calendar's rows: a date, a title, a note and a plain list of exercise names */
  const rows = [
    {date: '2026-11-02', title: 'Push', minutes: 60, volume: 4000, start: day('2026-11-02'), note: '', exercises: [BENCH, 'Cable Fly']},
    {date: '2026-11-04', title: 'Pull', minutes: 55, volume: 3000, start: day('2026-11-04'), note: 'logged later', exercises: []}
  ];
  eq(search(rows, 'cable').map(x => x.date), ['2026-11-02'], 'calendar rows: exercise names in a plain list');
  eq(search(rows, 'later').map(x => x.title), ['Pull'], 'calendar rows: the note');
  eq(search(rows, 'pull').map(x => x.title), ['Pull'], 'calendar rows: the title');
  /* an editor's exercise list ([{name, sets}]) is understood too */
  const ed = {date: '2026-11-06', title: 'Legs', exercises: [{name: SQUAT, sets: []}]};
  eq(search([ed], 'squat').map(x => x.title), ['Legs'], 'editor shape: [{name}] exercise rows');
  /* rows with only a date (no start) still sort newest first */
  const dated = [{date: '2026-01-02', title: 'a', exercises: []}, {date: '2026-03-04', title: 'a', exercises: []}];
  eq(search(dated, 'a').map(x => x.date), ['2026-03-04', '2026-01-02'], 'date only: sorted by the date string');
}

/* ---------- 9. UI wiring (static guards) ---------- */
{
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const cal = fs.readFileSync(path.join(SRC, 'calendar.js'), 'utf8');
  const prof = fs.readFileSync(path.join(SRC, 'profile.js'), 'utf8');
  const css = fs.readFileSync(path.join(SRC, 'design.css'), 'utf8');
  ok(/id="wFind"/.test(html) && /GymCore\.search\(raw\.length \? raw : list, text\)/.test(html), 'ui: the All workouts sheet has the search box and asks the engine');
  ok(/wl\.noMatch/.test(html) && /No workouts match/.test(require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')), 'ui: an empty result says No workouts match');
  ok(/GymCore\.search\(/.test(cal) && /data-calfind/.test(cal), 'ui: the calendar Table view searches too');
  ok(/exercises: \(names && names\[w\.id\]\) \|\| \[\]/.test(prof), 'ui: the calendar rows carry exercise names');
  ok(/Search workouts/.test(html + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')) && /search box/.test(html + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')), 'help: the Help screen mentions the search');
  ok(/\.wfind\{/.test(css) && /\.gcal \.cfind\{/.test(css), 'style: the search rules are in design.css');
}

/* ---------- 10. the real-data copy ---------- */
{
  const real = realSessions();
  if (real.error) {
    console.log('real data: ' + real.error);
  } else {
    const rows = real.rows;
    console.log('real data: ' + rows.length + ' workouts');
    ['squat', 'bench', 'press', 'legs', 'rdl'].forEach(function (q) {
      const r = search(rows, q);
      const titles = [];
      r.slice(0, 3).forEach(function (x) {
        titles.push(x.date_str + ' ' + x.title + ' [' + x.hit.field + ': ' + x.hit.text + ']');
      });
      console.log('  "' + q + '": ' + r.length + ' match(es)' + (titles.length ? ' — ' + titles.join(' | ') : ''));
      /* every result really contains the query in the field it names */
      r.forEach(function (x) {
        const hay = x.hit.field === 'title' ? x.title : x.hit.field === 'notes' ? (x.note || '') : x.hit.text;
        ok(String(hay).toLowerCase().indexOf(q) >= 0, 'real data: "' + q + '" only matches its own hit field');
        ok(r.length <= 50, 'real data: never more than 50');
      });
      /* the engine agrees with a plain scan of the same shape */
      const plain = rows.filter(function (s) {
        const hay = [s.title || ''].concat(Object.keys(s.exercises || {})).concat([s.note || '']).join('\n').toLowerCase();
        return hay.indexOf(q) >= 0;
      }).length;
      ok(r.length === Math.min(50, plain), 'real data: "' + q + '" matches the plain scan (' + plain + ')');
    });
    /* a query nothing can match */
    eq(search(rows, 'zzz-nothing-matches').length, 0, 'real data: an unknown word matches nothing');
    /* the newest match is first */
    const newest = search(rows, 'a');
    ok(newest.every((x, i) => i === 0 || newest[i - 1].date_str >= x.date_str), 'real data: results run newest first');
  }
}

console.log(fails ? 'SEARCH TESTS FAILED (' + fails + ')' : 'SEARCH TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

/* The real-data copy through the app's own importer (gym_data.read_sessions via gym_api), the same
 * path the owner app uses: the CSV is never parsed a second time here. */
function realSessions() {
  if (!fs.existsSync(CSV)) return {error: 'missing ' + CSV};
  const script = [
    'import json, sys',
    'from pathlib import Path',
    'sys.path.insert(0, ' + JSON.stringify(path.resolve(SRC, '..', '..')) + ')',
    'import gym_api',
    'import gym_data as gd',
    'gd.WORKOUT_CSV = Path(' + JSON.stringify(CSV) + ')',
    'gd.COMPANION_CSV = Path("/nonexistent/e2e-companion.csv")',
    'out = []',
    'for s in gd.read_sessions():',
    '    out.append({"id": s["title"] + "|" + s["date"].isoformat(), "title": s["title"],',
    '                "start": int(s["start"].timestamp() * 1000),',
    '                "date_str": s["date_str"],',
    '                "exercises": {k: [{"weight_kg": x["weight_kg"], "reps": x["reps"], "set_type": x["set_type"]}',
    '                                for x in v] for k, v in s["exercises"].items()}})',
    'print("FIND" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('FIND') === 0).pop();
  if (!line) return {error: 'importer printed no FIND line'};
  try { return {rows: JSON.parse(line.slice(4))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
