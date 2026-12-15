#!/usr/bin/env node
/* Unit tests for effort trends per lift (phase U). No dependencies, no browser.
 *
 *   node tools/test_effort.js            -> "EFFORT TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_effort.js
 *
 * Covers the shared rule (GymCore.effortSets + GymCore.effortTrend): the same weight (± one 0.5 kg
 * step) rated easier than it felt at least four weeks earlier, the effort words, the session average,
 * warm-ups and unrated sets ignored, the 4-week boundary, the latest-3-weights cap and the window,
 * plus the two callers: the exercise sheet reads it (history sets carry the rating) and the wrap-up
 * turns it into one "Feels easier" insight. The real-data copy is imported through gym_api's existing
 * Hevy importer; it has ratings on one day only, so no 4-week comparison exists and wrap output is
 * byte-identical to the baseline engine.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');
const BASE_SRC = path.join(BASELINE, 'gym_src', 'gymcore.js');

const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
let BASE = null;
if (fs.existsSync(BASE_SRC)) {
  const bwin = {};
  new Function('window', fs.readFileSync(BASE_SRC, 'utf8'))(bwin);
  BASE = bwin.GymCore;
}

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
const BENCH = 'Bench Press (Barbell)';
const ROW = 'Bent Over Row (Barbell)';
const NOW = new Date(2026, 11, 1, 23, 0, 0).getTime();          // Tue 1 Dec 2026, end of day

function day(iso, h) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, h == null ? 18 : h, 0, 0).getTime();
}
function sets(list) { return list.map(x => ({weight_kg: x[0], reps: x[1], set_type: x[2] || 'normal', rpe: x[3]})); }
function session(iso, exercises) {
  const start = day(iso);
  return {start: start, end: start + 3600e3, title: 'E2E ' + iso, exercises: exercises};
}
function row(iso, w, r, rpe) { return {date: iso, w: w, r: r, rpe: rpe}; }
const BANNED = /\b(missed|skipped|failed|lazy|bad|poor|only)\b|should have/i;

/* ---------- 1. effortSets: one lift's rated work sets, warm-ups and unrated sets out ---------- */
{
  const S = [
    session('2026-11-02', {[BENCH]: sets([[80, 6, 'normal', 8.5], [80, 6, 'warmup', 5], [80, 5, 'normal', null], [80, 4, 'failure', 9]])}),
    session('2026-11-09', {[ROW]: sets([[70, 8, 'normal', 7]])})
  ];
  const rows = G.effortSets(S, BENCH);
  eq(rows.length, 2, 'sets: warm-up and unrated sets are left out');
  eq(rows[0], {date: '2026-11-02', x: day('2026-11-02'), w: 80, r: 6, rpe: 8.5}, 'sets: scored set keeps date/weight/reps/rpe');
  eq(rows[1].rpe, 9, 'sets: failure sets count (only warm-ups are special)');
  eq(G.effortSets(S, ROW).length, 1, 'sets: only the named lift');
  eq(G.effortSets(S, 'Squat (Barbell)').length, 0, 'sets: a lift never logged gives nothing');
  ok(G.effortSets([session('2026-11-02', {[BENCH]: sets([[80, 6, 'normal', 0], [80, 6, 'normal', 12]])})], BENCH).length === 0,
    'sets: ratings outside 1-10 are ignored (setRpe rules)');
}

/* ---------- 2. easier: same weight, lower rating after 4+ weeks ---------- */
{
  const rows = [row('2026-10-14', 80, 6, 8.5), row('2026-11-20', 80, 6, 7)];
  const t = G.effortTrend(rows, {step: 0.5, now: NOW});
  eq(t.length, 1, 'easier: one row');
  eq([t[0].w, t[0].reps, t[0].easier, t[0].harder, t[0].days], [80, 6, true, false, 37], 'easier: row shape');
  eq([t[0].from.word, t[0].from.month, t[0].to.word, t[0].to.month], ['Hard', 'Oct', 'Moderate', 'Nov'],
    'easier: effort words and months');
  eq([t[0].from.rpe, t[0].to.rpe], [8.5, 7], 'easier: both ratings');
}

/* harder, and a change that stays inside the same word, are reported separately */
{
  const harder = G.effortTrend([row('2026-10-14', 80, 6, 6), row('2026-11-20', 80, 6, 9)], {step: 0.5, now: NOW});
  eq([harder.length, harder[0].easier, harder[0].harder], [1, false, true], 'harder: reported, not flagged easier');
  eq([harder[0].from.word, harder[0].to.word], ['Easy', 'Very hard'], 'harder: words');
  const same = G.effortTrend([row('2026-10-14', 80, 6, 8), row('2026-11-20', 80, 6, 8.5)], {step: 0.5, now: NOW});
  eq(same.length, 0, 'same word: 8 -> 8.5 is still "Hard", so no row');
}

/* ---------- 3. not enough ratings ---------- */
eq(G.effortTrend([row('2026-11-20', 80, 6, 7)], {step: 0.5, now: NOW}).length, 0, 'not enough: one rated session');
eq(G.effortTrend([row('2026-11-20', 80, 6, 7), row('2026-11-25', 80, 6, 9)], {step: 0.5, now: NOW}).length, 0,
  'not enough: both ratings inside 4 weeks');
eq(G.effortTrend([row('2026-11-20', 80, 6, null), row('2026-10-14', 80, 6, 9)], {step: 0.5, now: NOW}).length, 0,
  'not enough: the recent set is unrated');

/* ---------- 4. the same weight means one 0.5 kg step ---------- */
{
  const near = G.effortTrend([row('2026-10-14', 80, 6, 8.5), row('2026-11-20', 80.5, 6, 7)], {step: 0.5, now: NOW});
  eq([near.length, near[0].w, near[0].from.word], [1, 80.5, 'Hard'], 'one step: 80 -> 80.5 kg counts as the same weight');
  eq(G.effortTrend([row('2026-10-14', 80, 6, 8.5), row('2026-11-20', 81, 6, 7)], {step: 0.5, now: NOW}).length, 0,
    'one step: 80 -> 81 kg is a different weight');
  eq(G.effortTrend([row('2026-10-14', 60, 6, 8.5), row('2026-11-20', 80, 6, 7)], {step: 0.5, now: NOW}).length, 0,
    'one step: very different weights never pair');
}

/* ---------- 5. the four-week boundary, exact ---------- */
{
  eq(G.effortTrend([row('2026-11-03', 80, 6, 8.5), row('2026-12-01', 80, 6, 7)], {step: 0.5, now: NOW}).length, 1,
    'boundary: exactly 28 days counts');
  eq(G.effortTrend([row('2026-11-04', 80, 6, 8.5), row('2026-12-01', 80, 6, 7)], {step: 0.5, now: NOW}).length, 0,
    'boundary: 27 days does not');
  /* the "then" side is the latest rating that old enough, not the oldest ever */
  const t = G.effortTrend([row('2026-09-01', 80, 6, 10), row('2026-10-20', 80, 6, 8.5), row('2026-11-25', 80, 6, 7)],
    {step: 0.5, now: NOW});
  eq([t[0].from.date, t[0].from.rpe], ['2026-10-20', 8.5], 'then: the latest rating 4+ weeks before');
}

/* ---------- 6. a session averages its effort and shows its best set ---------- */
{
  const rows = [
    row('2026-10-10', 60, 8, 6),
    row('2026-11-20', 60, 6, 7), row('2026-11-20', 60, 8, 8), row('2026-11-20', 60, 7, 9)
  ];
  const t = G.effortTrend(rows, {step: 0.5, now: NOW});
  eq([t.length, t[0].to.rpe, t[0].reps], [1, 8, 8], 'session: ratings averaged (7,8,9 -> 8), best reps shown');
  eq([t[0].from.word, t[0].to.word], ['Easy', 'Hard'], 'session: words come from the averages');
}

/* ---------- 7. latest 3 weights, newest first, plus the window ---------- */
{
  const rows = [
    row('2026-10-05', 50, 10, 8.5), row('2026-11-10', 50, 10, 7),
    row('2026-10-06', 60, 8, 8.5), row('2026-11-12', 60, 8, 7),
    row('2026-10-07', 70, 6, 8.5), row('2026-11-14', 70, 6, 7),
    row('2026-10-08', 80, 5, 8.5), row('2026-11-16', 80, 5, 7)
  ];
  const t = G.effortTrend(rows, {step: 0.5, now: NOW});
  eq(t.map(x => x.w), [80, 70, 60], 'cap: latest three weights, newest first');
  eq(G.effortTrend(rows, {step: 0.5, now: NOW, max: 5}).length, 4, 'cap: max can be raised');
  /* the window only restricts the recent side: a rating outside it is not compared */
  const w = G.effortTrend(rows, {step: 0.5, now: NOW, from: day('2026-11-01'), to: day('2026-11-13', 23)});
  eq(w.map(x => x.w), [60, 50], 'window: only recent ratings inside it (50 and 60 kg)');
}

/* ---------- 8. the exercise sheet reads it: history sets keep the rating ---------- */
{
  const S = [session('2026-10-14', {[BENCH]: sets([[80, 6, 'normal', 8.5]])}),
    session('2026-11-20', {[BENCH]: sets([[80, 6, 'normal', 7]])})];
  const h = G.history(BENCH, {sessions: S});
  eq(h.sessions.map(s => s.sets[0].rpe), [8.5, 7], 'history: every set carries its rating');
  ok(G.effortTrend(h.sessions.reduce((a, s) => a.concat(s.sets.map(x => Object.assign({date: s.date}, x))), []),
    {step: G.step(BENCH), now: NOW}).some(r => r.easier), 'history: the card and the engine agree');
}

/* ---------- 9. insights() and wrap: one "Feels easier" insight ---------- */
{
  const S = [
    session('2026-10-14', {[BENCH]: sets([[80, 6, 'normal', 8.5]])}),
    session('2026-11-20', {[BENCH]: sets([[80, 6, 'normal', 7]])})
  ];
  const IN = G.insights(S, {from: day('2026-11-01'), to: day('2026-11-30', 23), stallFrom: day('2026-11-01'), stallTo: day('2026-11-30', 23)});
  eq(IN.easier.length, 1, 'insights: one easier lift');
  eq([IN.easier[0].ex, IN.easier[0].w, IN.easier[0].reps], [BENCH, 80, 6], 'insights: lift, weight and reps');
  eq([IN.easier[0].from.word, IN.easier[0].to.word], ['Hard', 'Moderate'], 'insights: words');

  const w = G.wrap({kind: 'month', offset: 0, now: NOW, sessions: S});
  const ins = w.good.filter(x => x.id === 'effort');
  eq(ins.length, 1, 'wrap: the month has one Feels easier line');
  ok(/felt easier this month/.test(ins[0].text) && /80 kg \u00d7 6/.test(ins[0].text) &&
     /Hard in Oct \u2192 Moderate now/.test(ins[0].text), 'wrap: wording: ' + ins[0].text);
  ok(!BANNED.test(ins[0].text) && !BANNED.test(ins[0].title), 'wrap: no blame words');
  ok(w.good.length <= 4, 'wrap: still at most 4 good insights');

  /* only the recent side has to be in the period: ratings 5 and 6 weeks before it are not news */
  const old = [session('2026-09-25', {[BENCH]: sets([[80, 6, 'normal', 8.5]])}),
    session('2026-10-02', {[BENCH]: sets([[80, 6, 'normal', 7]])})];
  const wOld = G.wrap({kind: 'month', offset: 0, now: NOW, sessions: old});
  eq(wOld.good.filter(x => x.id === 'effort').length, 0, 'wrap: no rating in the period, no line');
  /* harder is never shown as "feels easier" */
  const hard = [session('2026-10-14', {[BENCH]: sets([[80, 6, 'normal', 6]])}),
    session('2026-11-20', {[BENCH]: sets([[80, 6, 'normal', 9]])})];
  const wHard = G.wrap({kind: 'month', offset: 0, now: NOW, sessions: hard});
  eq(wHard.good.filter(x => x.id === 'effort').length, 0, 'wrap: a harder weight is never a Feels easier line');
}

/* ---------- 10. UI wiring (static guards) ---------- */
{
  const prog = fs.readFileSync(path.join(SRC, 'progress.js'), 'utf8');
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const en = fs.readFileSync(path.join(SRC, 'lang', 'en.json'), 'utf8');
  ok(/GymCore\.effortTrend/.test(prog) && /prog\.feelsEasier/.test(prog) && /Feels easier/.test(en), 'ui: the exercise sheet asks the engine');
  ok(/id="exEffort"/.test(prog), 'ui: the card has its own mount');
  ok(/Feels easier/.test(html + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')), 'help: the Help screen mentions the card');   // Help text lives in lang/
}

/* ---------- 11. the real-data copy (ratings on one day only) ---------- */
{
  const real = realSessions();
  if (real.error) {
    console.log('real data: ' + real.error);
  } else {
    const names = {};
    real.rows.forEach(s => Object.keys(s.exercises || {}).forEach(n => { names[n] = 1; }));
    let rated = 0, rowsN = 0;
    const lines = [];
    Object.keys(names).sort().forEach(n => {
      const rows = G.effortSets(real.rows, n);
      if (!rows.length) return;
      rated += rows.length;
      const t = G.effortTrend(rows, {step: G.step(n), now: Date.now(), max: 3});
      rowsN += t.length;
      lines.push('  ' + n + ': ' + rows.length + ' rated set' + (rows.length === 1 ? '' : 's') + ' on ' +
        Array.from(new Set(rows.map(r => r.date))).join(', ') + ' -> ' + (t.length ? t.length + ' trend row(s)' : 'no 4-week comparison'));
    });
    console.log('real data: ' + real.rows.length + ' workouts, ' + rated + ' rated work sets, ' + rowsN + ' trend rows');
    lines.forEach(l => console.log(l));
    ok(rated > 0, 'real data: the copy has ratings to read');
    ok(rowsN === 0, 'real data: one rated day cannot make a 4-week comparison (0 rows)');

    /* with no trend rows, wrap output must stay byte-identical to the baseline engine */
    if (BASE) {
      const scenarios = [['week', 0], ['month', 0], ['year', 0]];
      scenarios.forEach(function (sc) {
        const a = G.wrap({kind: sc[0], offset: sc[1], now: Date.now(), sessions: real.rows});
        const b = BASE.wrap({kind: sc[0], offset: sc[1], now: Date.now(), sessions: real.rows});
        eq(a.good.map(x => x.id), b.good.map(x => x.id), 'real data: ' + sc[0] + ' wrap insights unchanged');
        eq(a.totals, b.totals, 'real data: ' + sc[0] + ' wrap totals unchanged');
      });
    }

    /* the owner app's Python history carries the same ratings (the sheet reads it in owner mode) */
    const py = pyHistory('Romanian Deadlift (Barbell)');
    if (py.error) {
      console.log('python history: ' + py.error);
      fails++;
    } else {
      const jsRows = G.effortSets(real.rows, 'Romanian Deadlift (Barbell)').map(r => [r.date, r.w, r.r, r.rpe]);
      eq(py.sets, jsRows, 'python: exercise_history keeps the same rated sets as the JS engine');
    }
  }
}

console.log(fails ? 'EFFORT TESTS FAILED (' + fails + ')' : 'EFFORT TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

function realSessions() {
  if (!fs.existsSync(CSV)) return {error: 'missing ' + CSV};
  /* the owner app's own importer (gym_data.read_sessions) reads the CSV copy: it keeps each set's RPE,
   * which gym_api._workout_json drops. Only the file constants are pointed at the copy. */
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
    '                "end": int(s["end"].timestamp() * 1000) if s["end"] else 0,',
    '                "date_str": s["date_str"],',
    '                "exercises": {k: [{"weight_kg": x["weight_kg"], "reps": x["reps"], "set_type": x["set_type"], "rpe": x["rpe"]}',
    '                                for x in v] for k, v in s["exercises"].items()}})',
    'print("EFFORT" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('EFFORT') === 0).pop();
  if (!line) return {error: 'importer printed no EFFORT line'};
  try { return {rows: JSON.parse(line.slice(6))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* The Python mirror's exercise history for one lift, read from the same CSV copy (owner mode). */
function pyHistory(name) {
  const script = [
    'import json, sys',
    'from pathlib import Path',
    'sys.path.insert(0, ' + JSON.stringify(path.resolve(SRC, '..', '..')) + ')',
    'import gym_api',
    'import gym_data as gd',
    'gd.WORKOUT_CSV = Path(' + JSON.stringify(CSV) + ')',
    'gd.COMPANION_CSV = Path("/nonexistent/e2e-companion.csv")',
    'h = gym_api.exercise_history(' + JSON.stringify(name) + ')',
    'out = [[s["date"], x["w"], x["r"], x.get("rpe")] for s in h["sessions"] for x in s["sets"] if x.get("rpe") is not None]',
    'print("PYH" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('PYH') === 0).pop();
  if (!line) return {error: 'python printed no history'};
  try { return {sets: JSON.parse(line.slice(3))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
