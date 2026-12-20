#!/usr/bin/env node
/* Unit tests for the % of max table (phase I). No dependencies, no browser.
 *
 *   node tools/test_percent.js            -> "PERCENT TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_percent.js
 *
 * Covers GymCore.percentTable (rows 95% -> 50%, step-rounded weights, inverted-Epley reps, the round trip
 * e1rm(kg, reps) = base +- one step, monotonic weights, tiny bases) and GymCore.percentBase (best of the last
 * 8 weeks, else all-time, with its date). The clock is pinned (2026-12-08 10:00 local). The real-data copy is
 * imported through gym_api's existing Hevy importer and the tables for the most-logged lifts are printed.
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

/* ---------- 1. table shape: 95 -> 50% in 5% steps, one row each ---------- */
const step = G.step('Bench Press (Barbell)');
eq(step, 0.5, 'step: 0.5 kg');
const t100 = G.percentTable(100, 'Bench Press (Barbell)');
eq(t100.map(r => r.pct), [95, 90, 85, 80, 75, 70, 65, 60, 55, 50], 'table: 95% down to 50% in 5% steps');
eq(t100.map(r => r.reps), [2, 3, 5, 8, 10, 13, 16, 20, 25, 30], 'table: inverted Epley reps for each step');
eq(t100.map(r => r.kg), [94, 91, 85.5, 79, 75, 70, 65, 60, 54.5, 50], 'table: 100 kg base, rounded to 0.5 kg');

/* every row round-trips through the app's own e1rm() within one step (the handoff's acceptance test) */
function roundTrip(base, name) {
  const rows = G.percentTable(base, name), st = G.step(name);
  let worst = 0;
  rows.forEach(r => {
    const back = G.e1rm(r.kg, r.reps);
    worst = Math.max(worst, Math.abs(back - base));
    ok(Math.abs(back - base) <= st + 0.06, 'round trip ' + base + ' kg @ ' + r.pct + '%: e1rm(' + r.kg + ', ' + r.reps + ') = ' + back);
    ok(r.reps >= 1 && r.reps <= 40, 'reps in range at ' + r.pct + '% (' + r.reps + ')');
    ok(Math.abs(r.kg / st - Math.round(r.kg / st)) < 1e-9, 'weight lands on a step at ' + r.pct + '% (' + r.kg + ')');
  });
  ok(worst <= st + 0.06, 'worst round-trip error for ' + base + ' kg is ' + worst.toFixed(3) + ' (<= one ' + st + ' kg step)');
  return rows;
}
roundTrip(100, 'Bench Press (Barbell)');
[20.5, 47.5, 62.5, 82.5, 112.5, 137, 165, 205.5, 250].forEach(b => roundTrip(b, 'Squat (Barbell)'));
roundTrip(12.5, 'Lateral Raise (Dumbbell)');
roundTrip(3, 'Lateral Raise (Dumbbell)');

/* weights only ever go down and reps only go up, so the card reads like a ramp */
[100, 112.5, 47.5, 205.5, 12.5].forEach(b => {
  const rows = G.percentTable(b, 'Bench Press (Barbell)');
  for (let i = 1; i < rows.length; i++) {
    ok(rows[i].kg < rows[i - 1].kg, 'monotonic weights at ' + b + ' kg (' + rows[i].pct + '%)');
    ok(rows[i].reps > rows[i - 1].reps, 'rising reps at ' + b + ' kg (' + rows[i].pct + '%)');
    ok(rows[i].pct < rows[i - 1].pct, 'percentages keep falling at ' + b + ' kg (' + rows[i].pct + '%)');
  }
});

/* 95% is heavier than the base's own 90% row: the top row can never exceed the base */
ok(G.percentTable(100, 'x')[0].kg < 100, 'the top row stays under the 1RM');
/* tiny bases: whole reps can land on the same weight, so the repeat is dropped rather than shown twice */
const tiny = G.percentTable(3, 'Lateral Raise (Dumbbell)');
eq(tiny.map(r => r.kg), [3, 2.5, 2, 1.5], 'tiny base: no duplicate weights (3 kg e1RM)');
ok(tiny.length < G.percentTable(100, 'x').length, 'tiny base: repeated weights are dropped');
/* nothing to show without a base */
eq(G.percentTable(0, 'x'), [], 'table: no base = no rows');
eq(G.percentTable(-5, 'x'), [], 'table: negative base = no rows');
eq(G.percentTable('', 'x'), [], 'table: blank base = no rows');

/* ---------- 2. the base: last 8 weeks first, else all-time, with its date ---------- */
const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();          // Tue 8 Dec 2026, 10:00 local
const H = [
  {date: '2026-06-10', e1rm: 140},                              // old best, outside the window
  {date: '2026-10-20', e1rm: 120},
  {date: '2026-11-17', e1rm: 132.5},
  {date: '2026-12-02', e1rm: 127.5}
];
eq(G.percentBase(H, NOW), {kg: 132.5, date: '2026-11-17', recent: true}, 'base: best of the last 8 weeks beats an older 140');
eq(G.percentBase(H, new Date(2027, 2, 1, 10, 0, 0).getTime()), {kg: 140, date: '2026-06-10', recent: false}, 'base: falls back to all-time');
eq(G.percentBase([{date: '2026-10-13', e1rm: 100}], NOW), {kg: 100, date: '2026-10-13', recent: true}, 'base: 56 days ago is still in the window');
eq(G.percentBase([{date: '2026-10-12', e1rm: 100}], NOW).recent, false, 'base: 57 days ago is outside the window');
eq(G.percentBase([], NOW), null, 'base: no sessions = null');
eq(G.percentBase([{date: '2026-12-01', e1rm: 0}, {date: '2026-11-01', e1rm: null}], NOW), null, 'base: empty sessions are ignored');
ok(G.percentBase([{date: '2026-12-01', e1rm: 80}, {date: '2026-12-01', e1rm: 90}], NOW).kg === 90, 'base: a tie on the same day takes the best');

/* the card wording pieces: whole reps only, and the percentage label is the row identity */
ok(t100.every(r => r.reps === Math.round(r.reps)), 'table: reps are whole numbers');

/* ---------- 3. real data copy: build the table for the most-logged lifts and print it ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  /* gym_api._workout_json gives {name, sets:[{w,r,type}]}: map it to the store shape, then normalise */
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const counts = {};
  sessions.forEach(s => Object.keys(s.exercises || {}).forEach(n => {
    if (G.isStrength(s.exercises[n])) counts[n] = (counts[n] || 0) + 1;
  }));
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 3);
  ok(top.length >= 1, 'real data: strength exercises found');
  const seen = [];
  top.forEach(name => {
    const h = G.history(name, {sessions: sessions});
    const base = G.percentBase(h.sessions, NOW);
    ok(!!base, 'real data: ' + name + ' has a base');
    if (!base) return;
    const rows = G.percentTable(base.kg, name);
    ok(rows.length >= 3, 'real data: ' + name + ' has a table');
    rows.forEach(r => ok(Math.abs(G.e1rm(r.kg, r.reps) - base.kg) <= G.step(name) + 0.06,
      'real data round trip ' + name + ' @ ' + r.pct + '%'));
    seen.push(name + ' (' + counts[name] + ' sessions): base ' + base.kg + ' kg on ' + base.date +
      (base.recent ? ' [8 weeks]' : ' [all time]') + ' -> ' +
      rows.map(r => r.pct + '% ' + r.kg + 'kg x' + r.reps).join(' | '));
  });
  seen.forEach(l => console.log('real data ' + l));
}

console.log(fails ? 'PERCENT TESTS FAILED (' + fails + ')' : 'PERCENT TESTS OK');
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
    'print("PERCENT" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('PERCENT') === 0).pop();
  if (!line) return {error: 'importer printed no PERCENT line'};
  try { return {rows: JSON.parse(line.slice(7))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
