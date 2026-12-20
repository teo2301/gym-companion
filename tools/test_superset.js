#!/usr/bin/env node
/* Unit tests for supersets (phase G). No dependencies, no browser.
 *
 *   node tools/test_superset.js           -> "SUPERSET TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_superset.js
 *
 * The engine rule (gymcore.applyOp, mirrored by gym_api._apply):
 *   after a set on exercise i in group g, the next group member with a set left in this round becomes
 *   current with NO rest; after the last member of the round, the group's rest (the longest rest of its
 *   members) starts and current goes to the first member with sets left; when the whole group is done the
 *   old "next unfinished exercise" search runs. Exercises without `ss` behave exactly as before.
 * Checked here: every rule on fixtures, a group of one = solo, undo/select, 30 random non-superset op
 * sequences byte-identical to the baseline engine, and the real-data CSV export (identical) plus the
 * export -> Python importer -> _set_rows round trip that keeps superset_id. The 40-sequence JS/Python
 * parity run lives in tools/test_superset.py (one runner for both engines).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');
const BASE_SRC = path.join(BASELINE, 'gym_src');

const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;

let BASE = null;
if (fs.existsSync(path.join(BASE_SRC, 'gymcore.js'))) {
  const bwin = {};
  new Function('window', fs.readFileSync(path.join(BASE_SRC, 'gymcore.js'), 'utf8'))(bwin);
  BASE = bwin.GymCore;
}

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- engine helpers ---------- */
function ex(name, ss, sets, rest) {
  return {name: name, ss: ss || '', done: [], warm_done: [],
    target: Array.from({length: sets}, function () { return {w: 50, r: 8}; }), rest: rest || 90};
}
function apply(exs, ops, t0) {
  let st = {version: 0, session: null};
  st = G.applyOp(st, {op: 'start', sid: 'test', routine: 'Test', t: t0 || 1000, exercises: exs});
  ops.forEach(function (o) { st = G.applyOp(st, o); });
  return st.session;
}
/* only the fields the rule touches, so a comparison is about behaviour and not JSON key order */
function pick(s) {
  return {current: s.current, rest_until: s.rest_until, rest_total: s.rest_total,
    exercises: s.exercises.map(function (e) {
      return {name: e.name, ss: e.ss || '', done: e.done.map(function (x) { return {w: x.w, r: x.r, pr: x.pr || null}; })};
    })};
}
function log(i, t, w, r) { return {op: 'log', ex: i, w: w || 50, r: r || 8, t: t}; }
function at(s, i, rest, total) {
  eq([s.current, s.rest_until, s.rest_total], [i, rest, total], 'engine: current/rest after the set');
}

/* ---------- 1. a solo workout behaves exactly as before ---------- */
{
  const s = apply([ex('Solo', '', 2, 100)], [log(0, 2000), log(0, 3000)]);
  at(s, 0, 3000 + 100000, 100);
  eq(s.exercises[0].done.length, 2, 'solo: both sets logged');
  ok(s.rest_until !== null, 'solo: a rest still starts after every set');
}
{
  // the old rule: finishing a target moves on to the next unfinished exercise
  const s = apply([ex('A', '', 1, 90), ex('B', '', 2, 90)], [log(0, 2000)]);
  at(s, 1, 2000 + 90000, 90);
}

/* ---------- 2. a superset: next station, no rest; last station rests ---------- */
{
  const exs = [ex('A', 'A', 2, 90), ex('B', 'A', 2, 120), ex('C', 'A', 2, 150)];
  // A1 -> B, B1 -> C, C1 -> rest = the longest member (150 s) and back to A; A2 -> B, no rest
  at(apply(exs, [log(0, 2000)]), 1, null, 0);
  at(apply(exs, [log(0, 2000), log(1, 3000)]), 2, null, 0);
  const s3 = apply(exs, [log(0, 2000), log(1, 3000), log(2, 4000)]);
  at(s3, 0, 4000 + 150000, 150);                        // the round is done: group rest, start over at A
  eq(s3.exercises.map(function (e) { return e.done.length; }), [1, 1, 1], 'superset: one set each in the first round');
  at(apply(exs, [log(0, 2000), log(1, 3000), log(2, 4000), log(0, 5000)]), 1, null, 0);
}
{
  const s = apply([ex('A', 'A', 2, 90), ex('B', 'A', 2, 120)], [log(0, 2000)]);
  at(s, 1, null, 0);
  eq(s.rest_total, 0, 'superset: A -> B is a hand-off, not a rest');
}
{
  // three stations, one set each: only the last one of the round starts the rest, then the group is done
  const exs = [ex('A', 'A', 1, 90), ex('B', 'A', 1, 120), ex('C', 'A', 1, 150)];
  const s = apply(exs, [log(0, 2000), log(1, 3000)]);
  at(s, 2, null, 0);
  const s2 = apply(exs, [log(0, 2000), log(1, 3000), log(2, 4000)]);
  at(s2, 2, 4000 + 150000, 150);                        // whole group done: rest starts, nothing else to move to
}

/* ---------- 3. unequal set counts ---------- */
{
  // A has 2 sets, B has 3: after B's 2nd set there is nothing left for A in that round, so B gets a rest
  const exs = [ex('A', 'A', 2, 90), ex('B', 'A', 3, 120)];
  const s = apply(exs, [log(0, 2000), log(1, 3000), log(0, 4000), log(1, 5000)]);
  at(s, 1, 5000 + 120000, 120);                         // back on B with a rest between its own 2nd and 3rd set
  eq(s.exercises.map(function (e) { return e.done.length; }), [2, 2], 'unequal: A done, B still going');
  const s2 = apply(exs, [log(0, 2000), log(1, 3000), log(0, 4000), log(1, 5000), log(1, 6000)]);
  at(s2, 1, 6000 + 120000, 120);                        // group done -> the old search keeps B (nothing else left)
}

/* ---------- 4. the whole group done -> the old "next unfinished" search ---------- */
{
  const exs = [ex('A', 'A', 1, 90), ex('B', 'A', 1, 120), ex('Solo', '', 2, 90)];
  const s = apply(exs, [log(0, 2000), log(1, 3000)]);
  at(s, 2, 3000 + 120000, 120);                         // group finished, rest = group rest, then Solo
  eq(s.exercises[2].done.length, 0, 'group done: nothing extra was logged');
}

/* ---------- 5. a letter on a single exercise is solo (a half-removed group) ---------- */
{
  const solo = apply([ex('A', '', 2, 90), ex('B', '', 3, 90)], [log(0, 2000), log(0, 3000)]);
  const lone = apply([ex('A', 'A', 2, 90), ex('B', '', 3, 90)], [log(0, 2000), log(0, 3000)]);
  const noSs = function (s) { const p = pick(s); p.exercises.forEach(function (e) { delete e.ss; }); return p; };
  eq(noSs(lone), noSs(solo), 'group of one: identical to the same exercise without a letter');
}

/* ---------- 6. undo and select ---------- */
{
  const exs = [ex('A', 'A', 2, 90), ex('B', 'A', 2, 120)];
  const s = apply(exs, [log(0, 2000), {op: 'undo', ex: 1, t: 3000}]);
  at(s, 1, null, 0);                                    // undo clears the rest, keeps the current station
  eq(s.exercises[1].done.length, 0, 'undo: the set was removed');
  const s2 = apply(exs, [{op: 'select', ex: 1, t: 2000}, log(1, 3000)]);
  at(s2, 0, null, 0);                                   // B was the first station of the round: A is still due
}

/* ---------- 7. CSV ids + routine normalising ---------- */
{
  const exs = [ex('A', 'A', 1), ex('B', 'A', 1), ex('Solo', '', 1), ex('C', 'B', 1), ex('D', 'B', 1)];
  eq(G.supersetIds(exs), {A: '0', B: '1'}, 'csv ids: group numbers in order of first appearance');
  eq(G.supersetIds([ex('A', 'A', 1), ex('Solo', '', 1)]), {}, 'csv ids: a lone letter writes no id');
  eq(G.supersetInfo(exs, 1), {letter: 'A', index: 2, count: 2}, 'label: Superset A · 2 of 2');
  eq(G.supersetInfo(exs, 2), null, 'label: a solo exercise has no bracket');
  eq(G.routineItems(['Curl', {name: 'Bench', ss: 'a'}, {name: 'Row', ss: 'ZZ'}, null]),
    [{name: 'Curl', ss: ''}, {name: 'Bench', ss: 'A'}, {name: 'Row', ss: 'Z'}], 'routine: names and {name, ss}');
  const plan = G.buildPlan({sessions: [], routines: {templates: {Push: ['Curl', {name: 'Bench', ss: 'A'}, {name: 'Row', ss: 'A'}]}, hidden: []}});
  eq(plan.routines[0].exercises.map(function (e) { return e.ss || ''; }), ['', 'A', 'A'], 'plan: the group letter reaches the routine');
}

/* ---------- 8. 30 random non-superset sequences: byte-identical to the baseline engine ---------- */
if (!BASE) {
  console.log('baseline engine missing at ' + BASE_SRC + ': baseline comparison skipped');
} else {
  let seed = 20261211;
  function rnd(n) { seed = (seed * 48271) % 2147483647; return seed % n; }
  function baseApply(exs, ops) {
    let st = {version: 0, session: null};
    st = BASE.applyOp(st, {op: 'start', sid: 'test', routine: 'Test', t: 1000, exercises: JSON.parse(JSON.stringify(exs))});
    ops.forEach(function (o) { st = BASE.applyOp(st, o); });
    return pick(st.session);
  }
  let bad = 0;
  for (let q = 0; q < 30; q++) {
    const n = 2 + rnd(3), exs = [];
    for (let i = 0; i < n; i++) exs.push(ex({name: 'E' + i, ss: '', sets: 1 + rnd(4), rest: [60, 90, 120][rnd(3)]}));
    const ops = [];
    let t = 2000;
    for (let k = 0; k < 6 + rnd(8); k++) {
      t += 1000;
      const r = rnd(10), i = rnd(n);
      if (r < 6) ops.push(log(i, t));
      else if (r < 8) ops.push({op: 'undo', ex: i, t: t});
      else if (r < 9) ops.push({op: 'rest_add', secs: 30, t: t});
      else ops.push({op: 'select', ex: i, t: t});
    }
    const mine = pick(apply(JSON.parse(JSON.stringify(exs)), ops)), base = baseApply(exs, ops);
    if (JSON.stringify(mine) !== JSON.stringify(base)) { bad++; if (bad < 3) console.log('  differing sequence ' + q + ': ' + JSON.stringify(ops)); }
  }
  eq(bad, 0, 'baseline: 30 random non-superset op sequences are byte-identical to the old engine');
  console.log('baseline: 30 random non-superset sequences match ' + path.basename(BASE_SRC) + ' exactly');
}

/* ---------- 9. real-data copy: CSV export unchanged, ss round-trips ---------- */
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
    'print("SUPERSET" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('SUPERSET') === 0; }).pop();
  if (!line) return {error: 'importer printed no SUPERSET line'};
  try { return {rows: JSON.parse(line.slice(8))}; } catch (e) { return {error: 'bad JSON: ' + e.message}; }
}
function liveOf(w) {          // app session shape used by csv(): exercises with done + optional ss
  return {started: w.start, ended: w.start + (w.duration_min || 0) * 60000, routine: w.title,
    exercises: w.exercises.map(function (e) {
      return {name: e.name, ss: e.ss || '', warm_done: [], warmup: [],
        done: e.sets.map(function (x) {
          if (x.type === 'cardio') return {w: 0, r: 0, set_type: 'normal', mode: x.mode || 'run', sec: x.sec || 0, km: x.km || 0, kmh: x.kmh || 0, kcal: x.kcal || 0};
          return {w: x.w, r: x.r, set_type: x.type, km: 0, sec: 0};
        })};
    })};
}
function csvRoundTrip(text) {
  const script = [
    'import csv, io, json, sys',
    'sys.path.insert(0, ' + JSON.stringify(path.resolve(SRC, '..', '..')) + ')',
    'import gym_api',
    'rows = list(csv.DictReader(io.StringIO(sys.stdin.read())))',
    'groups = {}',
    'for r in rows:',
    '    if not (r.get("start_time") or "").strip(): continue',
    '    groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)',
    'out = [gym_api._workout_json("rt|" + t + "|" + s, "companion", rs) for (t, s), rs in groups.items()]',
    'again = []',
    'for w in out:',
    '    ex = [{"name": e["name"], "ss": e.get("ss", ""), "sets": e["sets"]} for e in w["exercises"]]',
    '    rows2 = gym_api._set_rows(w["title"], "1 Jan 2026, 10:00", "1 Jan 2026, 11:00", "",',
    '                              [(e["name"], [(x["w"], x["r"], x["type"], None) for x in e["sets"] if x["type"] != "cardio"]) for e in ex],',
    '                              {e["name"]: e["ss"] for e in ex if e["ss"]})',
    '    again.append({"ex": [{"name": e["name"], "ss": e.get("ss", ""), "n": len(e["sets"])} for e in ex],',
    '                  "ids": sorted({r["superset_id"] for r in rows2 if r["superset_id"]})})',
    'print("RT" + json.dumps(again))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {input: text, encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('RT') === 0; }).pop();
  if (!line) return {error: 'round trip printed no RT line'};
  try { return {rows: JSON.parse(line.slice(2))}; } catch (e) { return {error: 'bad JSON: ' + e.message}; }
}

const real = realWorkouts();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const workouts = real.rows.map(liveOf);
  const plainWorkouts = JSON.parse(JSON.stringify(workouts));
  plainWorkouts.forEach(function (w) { w.exercises.forEach(function (e) { delete e.ss; }); });
  function csvLine(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line.charAt(i);
      if (q) { if (c === '"' && line.charAt(i + 1) === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  }
  const ID_COL = G.FIELDS.indexOf('superset_id');
  const plainRows = G.csv(plainWorkouts).split('\r\n').filter(Boolean).map(csvLine);
  ok(plainRows.length > 50, 'real data: the export has every workout row (' + (plainRows.length - 1) + ')');
  ok(plainRows.slice(1).every(function (r) { return r[ID_COL] === ''; }), 'real data: with no superset every superset_id is empty');

  const ssCount = workouts.filter(function (w) { return w.exercises.some(function (e) { return e.ss; }); }).length;
  ok(ssCount >= 1, 'real data: the Hevy superset rows come back with a group letter (' + ssCount + ' workout(s))');
  const w0 = workouts.filter(function (w) { return w.exercises.some(function (e) { return e.ss; }); })[0];
  eq(w0.exercises.filter(function (e) { return e.ss; }).length, 2, 'real data: both members share one letter');

  // the ids only touch superset_id: every other column stays exactly as the plain export wrote it
  const withIds = G.csv(workouts);
  const rowsOf = function (text) { return text.split('\r\n').filter(Boolean).map(csvLine); };
  const a = rowsOf(withIds), b = rowsOf(G.csv(plainWorkouts));
  eq(a.length, b.length, 'real data: the new ids did not add or remove rows');
  let colDiff = 0, idRows = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i][ID_COL] !== b[i][ID_COL]) { colDiff++; if (a[i][ID_COL] !== '') idRows++; }
    for (let j = 0; j < a[i].length; j++) if (j !== ID_COL && a[i][j] !== b[i][j]) { colDiff = 9999; break; }
  }
  ok(colDiff < 9999, 'real data: only the superset_id column changes');
  eq(idRows, 6, 'real data: the 6 rows of the one superset carry an id');
  eq(Array.from(new Set(rowsOf(withIds).slice(1).map(function (r) { return r[ID_COL]; }).filter(Boolean))), ['0'],
    'real data: one superset -> the one id Hevy wrote');

  const rt = csvRoundTrip(withIds);
  if (rt.error) ok(false, 'round trip: ' + rt.error);
  else {
    const w1 = rt.rows.filter(function (x) { return x.ids.length; })[0];
    ok(!!w1, 'round trip: the superset ids survive export -> import -> re-export');
    ok(w1 && w1.ex.some(function (e) { return e.ss === 'A'; }), 'round trip: the importer reads the letter back');
    eq(rt.rows.length, real.rows.length, 'round trip: every workout came back');
  }
  console.log('real data: ' + real.rows.length + ' workouts, ' + ssCount + ' with a superset; CSV changes only superset_id');
}

console.log(fails ? 'SUPERSET TESTS FAILED (' + fails + ')' : 'SUPERSET TESTS OK');
process.exit(fails ? 1 : 0);
