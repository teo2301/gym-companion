#!/usr/bin/env node
/* Unit tests for set tags (phase B: set_type normal | warmup | failure | restpause | backoff | drop).
 * No dependencies, no browser.
 *
 *   node tools/test_settags.js           -> "SETTAGS TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_settags.js
 *
 * The engine rule: every calculation keeps checking only `=== 'warmup'`, so the new tags count exactly
 * like normal sets. Checked on the real-data copy: volume, set counts, PRs, levels and the three wraps
 * are computed, 20 random non-warm-up sets get random new tags, and everything is recomputed: the JSON
 * must be byte-identical. Also: the tag mapping (Hevy's "dropset" -> drop, unknown -> normal), the
 * editor's tap cycle, and CSV export -> the Python importer's round trip.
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

/* pinned clock: progress() reads Date.now() itself, so pin it for the whole run */
const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
Date.now = function () { return NOW; };
const FROM = G.weekStart(NOW) - 4 * 7 * 86400000;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function sorted(map) {   // {b:1,a:2} -> "a=2 b=1", so key order never matters
  return Object.keys(map || {}).sort().map(function (k) { return k + '=' + map[k]; }).join(' ');
}

/* ---------- 1. the tag vocabulary ---------- */
eq(G.SET_TYPES, ['normal', 'warmup', 'failure', 'restpause', 'backoff', 'drop'], 'tags: the six values in cycle order');
eq(Object.keys(G.SET_TAG).sort(), ['backoff', 'drop', 'failure', 'restpause', 'warmup'], 'tags: the five chips (normal shows the number)');

const MAP = [
  [undefined, 'normal'], [null, 'normal'], ['', 'normal'], ['normal', 'normal'], ['NORMAL', 'normal'], [' normal ', 'normal'],
  ['warmup', 'warmup'], ['Warm-up', 'warmup'], ['warm_up', 'warmup'],
  ['failure', 'failure'], ['Failure', 'failure'],
  ['restpause', 'restpause'], ['rest-pause', 'restpause'], ['rest pause', 'restpause'], ['Rest Pause', 'restpause'],
  ['backoff', 'backoff'], ['back-off', 'backoff'], ['back off', 'backoff'],
  ['drop', 'drop'], ['dropset', 'drop'], ['Drop Set', 'drop'], ['dropset ', 'drop'],
  ['cardio', 'normal'], ['assisted', 'normal'], ['0', 'normal'], ['???', 'normal']
];
MAP.forEach(function (c) {
  eq(G.setTag(c[0]), c[1], 'tag mapping: ' + JSON.stringify(c[0]) + ' -> ' + c[1]);
});

/* the editor's tap cycle: normal -> warmup -> failure -> restpause -> backoff -> drop -> normal */
const CYCLE = ['normal', 'warmup', 'failure', 'restpause', 'backoff', 'drop', 'normal'];
for (let i = 0; i < CYCLE.length - 1; i++) eq(G.nextSetTag(CYCLE[i]), CYCLE[i + 1], 'cycle: ' + CYCLE[i] + ' -> ' + CYCLE[i + 1]);
eq(G.nextSetTag(undefined), 'warmup', 'cycle: a plain set becomes warm-up first');
eq(G.nextSetTag('DROPSET'), 'normal', 'cycle: an imported dropset rolls back to normal');
eq(G.SET_TAG[G.nextSetTag('normal')], 'W', 'cycle: the warm-up chip is W');
eq(['failure', 'restpause', 'backoff', 'drop'].map(function (t) { return G.SET_TAG[t]; }), ['F', 'RP', 'B', 'D'], 'chips: F / RP / B / D');

/* ---------- 2. tags survive normalisation, and only warm-ups are excluded ---------- */
const T0 = new Date(2026, 11, 7, 18, 0, 0).getTime();
const TAGGED = {start: T0, end: T0 + 3600000, title: 'Tags', exercises: {'Squat (Barbell)': [
  {weight_kg: 60, reps: 8, set_type: 'warmup'},
  {weight_kg: 100, reps: 5, set_type: 'normal'},
  {weight_kg: 100, reps: 5, set_type: 'failure'},
  {weight_kg: 90, reps: 5, set_type: 'backoff'},
  {weight_kg: 80, reps: 5, set_type: 'restpause'},
  {weight_kg: 70, reps: 6, set_type: 'drop'},
  {weight_kg: 100, reps: 3, set_type: 'dropset'}
]}};
const norm = G.normalizeSession(TAGGED);
eq(norm.exercises['Squat (Barbell)'].map(function (x) { return x.set_type; }),
  ['warmup', 'normal', 'failure', 'backoff', 'restpause', 'drop', 'drop'], 'normalise: every tag kept, "dropset" folded to drop');
const stT = G.stats([TAGGED], []);
eq(stT.exercises[0].sessions, 1, 'stats: the workout counts');
eq(stT.workouts[0].sets, 6, 'stats: six work sets (the warm-up is the only exclusion)');
eq(stT.workouts[0].volume, 100 * 5 + 100 * 5 + 90 * 5 + 80 * 5 + 70 * 6 + 100 * 3, 'stats: tagged sets add their full volume');
eq(stT.workouts[0].reps, 5 + 5 + 5 + 5 + 6 + 3, 'stats: tagged sets add their full reps');

/* a single tagged set is the same as the same set tagged normal, value for value */
function one(tag) {
  const s = {start: T0, end: T0 + 60000, title: 'One', exercises: {'Bench Press (Barbell)': [{weight_kg: 80, reps: 5, set_type: tag}]}};
  return JSON.stringify({stats: G.stats([s], []), insights: G.insights(G.normalizeSessions([s]), {from: FROM, to: NOW}),
    wrap: G.wrap({kind: 'week', offset: 0, now: NOW, sessions: [s], bodyweight: 80})});
}
const base = one('normal');
['failure', 'restpause', 'backoff', 'drop'].forEach(function (t) { eq(one(t), base, 'identical maths: a ' + t + ' set counts exactly like a normal one'); });
ok(one('warmup') !== base, 'warm-up is still the one tag that changes the maths');

/* ---------- 3. CSV export keeps the tags ---------- */
const csvText = G.csv([TAGGED]);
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
const header = csvText.split('\r\n')[0];
const ti = header.split(',').indexOf('set_type');
const exported = csvText.split('\r\n').slice(1).filter(Boolean).map(function (l) { return csvLine(l)[ti]; });
eq(exported, ['warmup', 'normal', 'failure', 'backoff', 'restpause', 'drop', 'drop'], 'csv: every tag is written');
ok(csvText.indexOf(',dropset,') < 0, 'csv: the old Hevy name is never exported');

/* editor shape -> CSV: store wal (w/r/type) keeps the tag through workoutJson/editSets */
const storeSession = {start: T0, end: T0 + 600000, title: 'Store', exercises: {
  'Bench Press (Barbell)': [{weight_kg: 80, reps: 5, set_type: 'failure'}, {weight_kg: 70, reps: 8, set_type: 'drop'}],
  'Treadmill': [{weight_kg: 0, reps: 0, set_type: 'normal', distance_km: 5, duration_seconds: 1800}]}};
{
  var s2 = G.csv([storeSession]).split('\r\n').slice(1).filter(Boolean).map(csvLine);
  eq(s2.map(function (r) { return r[8]; }), ['failure', 'drop', 'normal'], 'csv: strength tags kept, cardio row stays normal');
}

/* ---------- 4. real-data copy: tag 20 sets, everything must be byte-identical ---------- */
function signature(sessions) {
  const bw = [{date: '2026-12-01', kg: 80}];
  const opt = {sessions: sessions, bodyweight: 80, sex: 'male', now: NOW};
  return JSON.stringify({
    stats: G.stats(sessions, bw),
    levels: (function () { const p = G.progress({sessions: sessions, bodyweight: 80, sex: 'male'}); return {overall: p.overall, muscles: p.muscles, weeks: p.weeks}; })(),
    insights: G.insights(sessions, {from: FROM, to: NOW}),
    week: G.wrap(Object.assign({kind: 'week', offset: 0}, opt)),
    month: G.wrap(Object.assign({kind: 'month', offset: 0}, opt)),
    year: G.wrap(Object.assign({kind: 'year', offset: 0}, opt))
  });
}
function typeCounts(sessions) {
  const out = {};
  sessions.forEach(function (s) {
    Object.keys(s.exercises).forEach(function (n) {
      s.exercises[n].forEach(function (x) { out[x.set_type] = (out[x.set_type] || 0) + 1; });
    });
  });
  return out;
}

const real = realRows();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const sessions = G.normalizeSessions(real.rows.map(function (w) {
    return {start: w.start, end: w.start + (w.duration_min || 0) * 60000, title: w.title,
      exercises: w.exercises.map(function (e) { return {name: e.name, done: e.sets.map(function (x) {
        return {weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}; })}; })};
  }));
  ok(sessions.length > 20, 'real data: workouts loaded (' + sessions.length + ')');
  const before = signature(sessions);
  const st = G.stats(sessions, [{date: '2026-12-01', kg: 80}]);
  const wk = G.wrap({kind: 'week', offset: 0, now: NOW, sessions: sessions, bodyweight: 80, sex: 'male'});
  const counts0 = typeCounts(sessions);
  ok(counts0.warmup >= 1, 'real data: has warm-up sets to ignore (' + counts0.warmup + ')');

  /* pick 20 random non-warm-up sets, deterministic pseudo-random so a failure is reproducible */
  const slots = [];
  sessions.forEach(function (s, si) {
    Object.keys(s.exercises).forEach(function (n) {
      s.exercises[n].forEach(function (x, xi) { if (x.set_type !== 'warmup') slots.push([si, n, xi]); });
    });
  });
  ok(slots.length >= 20, 'real data: enough non-warm-up sets (' + slots.length + ')');
  let seed = 20261210;
  function rnd(n) { seed = (seed * 48271) % 2147483647; return seed % n; }
  const picked = [];
  const pool = slots.slice();
  const NEW = ['failure', 'restpause', 'backoff', 'drop'];
  for (let k = 0; k < 20; k++) {
    const at = pool.splice(rnd(pool.length), 1)[0];
    const tag = NEW[rnd(NEW.length)];
    const set = sessions[at[0]].exercises[at[1]][at[2]];
    set.set_type = tag;
    picked.push(tag);
  }
  const counts1 = typeCounts(sessions);
  eq(counts1.normal, counts0.normal - 20, 'real data: 20 sets left "normal"');
  NEW.forEach(function (t) { eq(counts1[t] || 0, picked.filter(function (p) { return p === t; }).length, 'real data: ' + t + ' count went up by the tags applied'); });
  eq(counts1.warmup, counts0.warmup, 'real data: no warm-up was touched');

  const after = signature(sessions);
  eq(after.length, before.length, 'real data: the same output size');
  ok(after === before, 'real data: byte-identical volume, set counts, PRs, levels and wraps after tagging 20 sets');

  /* the round trip: export the tagged history, let the Python importer read it back */
  const rt = csvRoundTrip(sessions);
  if (rt.error) ok(false, 'csv round trip: ' + rt.error);
  else {
    const want = {};
    ['warmup', 'failure', 'restpause', 'backoff', 'drop'].forEach(function (t) { if (counts1[t]) want[t] = counts1[t]; });
    eq(sorted(rt.tags), sorted(want), 'csv round trip: the Python importer reads back every tag');
    ok(rt.rows > 0, 'csv round trip: rows imported (' + rt.rows + ')');
  }

  console.log('real data (' + sessions.length + ' workouts, ' + slots.length + ' work sets): sets=' + st.workouts.reduce(function (a, w) { return a + w.sets; }, 0) +
    ' volume=' + st.workouts.reduce(function (a, w) { return a + w.volume; }, 0) + ' kg prs=' + st.prs.length +
    ' level=' + G.progress({sessions: sessions, bodyweight: 80, sex: 'male'}).overall.lv +
    ' week=' + wk.label + ' (' + wk.totals.workouts + ' workouts, ' + wk.totals.sets + ' sets)');
  console.log('tagged 20 sets with ' + JSON.stringify(picked.reduce(function (a, t) { a[t] = (a[t] || 0) + 1; return a; }, {})) +
    ' -> stats/levels/insights/wrap JSON identical (' + before.length + ' chars)');
}

console.log(fails ? 'SETTAGS TESTS FAILED (' + fails + ')' : 'SETTAGS TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

/* real data through gym_api's existing Hevy importer (same path as the app's server history) */
function realRows() {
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
    'print("SETTAGS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('SETTAGS') === 0; }).pop();
  if (!line) return {error: 'importer printed no SETTAGS line'};
  try { return {rows: JSON.parse(line.slice(7))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* GymCore.csv(sessions) -> text -> gym_api._workout_json: the tags must come back unchanged */
function csvRoundTrip(sessions) {
  const text = G.csv(sessions);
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
    'tags = {}',
    'for w in out:',
    '    for e in w["exercises"]:',
    '        for x in e["sets"]:',
    '            if x["type"] != "cardio": tags[x["type"]] = tags.get(x["type"], 0) + 1',
    'print("ROUNDTRIP" + json.dumps({"tags": tags, "rows": len(rows)}))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {input: text, encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('ROUNDTRIP') === 0; }).pop();
  if (!line) return {error: 'importer printed no ROUNDTRIP line'};
  try {
    const got = JSON.parse(line.slice(9));
    const tags = {};
    Object.keys(got.tags).forEach(function (t) { if (['warmup', 'failure', 'restpause', 'backoff', 'drop'].indexOf(t) >= 0) tags[t] = got.tags[t]; });
    return {tags: tags, rows: got.rows};
  } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
