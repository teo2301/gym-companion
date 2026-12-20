#!/usr/bin/env node
/* Unit tests for the injury / sore flags (phase H). No dependencies, no browser.
 *
 *   node tools/test_injury.js            -> "INJURY TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_injury.js
 *
 * The clock is pinned (2026-12-08 10:00 local). Covers: sore auto-expiry after 3 days (injured never
 * expires), mark / keep / clear, the Focus card skipping flagged muscles, quests never targeting them,
 * the swap ranking, the Home line wording and the hatched body-map overlay. The real-data copy is
 * imported through gym_api's existing Hevy importer and Focus is printed with and without a chest flag.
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
function load(f) { new Function('window', fs.readFileSync(path.join(SRC, f), 'utf8'))(win); }
load('gymcore.js');
load('injury.js');
load('focus.js');
load('achieve.js');
const G = win.GymCore, Injury = win.Injury, Focus = win.Focus, Achieve = win.Achieve;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();
const DAY = 86400000;
const FROM = G.weekStart(NOW) - 4 * 7 * DAY;

/* ---------- 1. sore clears itself after 3 days; injured stays ---------- */
const raw = [
  {muscle: 'chest', level: 'sore', since: NOW - 2 * DAY - 3600000, note: 'left pec'},   // 2 days old: active
  {muscle: 'quads', level: 'sore', since: NOW - 3 * DAY},                              // exactly 3 days: expired
  {muscle: 'lats', level: 'sore', since: NOW - 9 * DAY},                               // long gone
  {muscle: 'lower_back', level: 'injured', since: NOW - 30 * DAY},                     // stays
  {muscle: 'not_a_muscle', level: 'sore', since: NOW},                                 // unknown id: dropped
  {muscle: 'chest', level: 'injured', since: NOW - 5 * DAY}                            // duplicate: first row wins
];
const L = Injury.list(raw, NOW);
eq(L.map(x => x.muscle), ['chest', 'lower_back'], 'list: only live flags, sorted by name');
eq(L[0].level, 'sore', 'list: first row per muscle wins');
eq(L[0].days, 2, 'list: age in whole days');
eq(L[1].days, 30, 'list: an injured flag does not expire');
eq(L[0].note, 'left pec', 'list: keeps the note');
const exp = Injury.stored(raw, NOW);
eq(exp.map(x => x.muscle), ['chest', 'lower_back'], 'stored: expired sore + unknown ids are dropped');
ok(exp.every(x => Object.keys(x).sort().join(',') === 'asked,level,muscle,note,since'), 'stored: only the five stored fields');

/* a missing / future date never looks expired, and a very long note is clipped */
const odd = Injury.list([{muscle: 'calves', level: 'sore'}, {muscle: 'abs', level: 'sore', since: NOW + DAY, note: 'x'.repeat(500)}], NOW);
eq(odd.map(x => [x.muscle, x.days, x.note.length]), [['abs', 0, 120], ['calves', 0, 0]], 'list: bad dates clamp to now, notes clip at 120');

/* ---------- 2. mark / keep / clear ---------- */
eq(Injury.stored(Injury.mark([], 'chest', 'sore', NOW), NOW), [{muscle: 'chest', level: 'sore', since: NOW, note: '', asked: 0}], 'mark: a new sore flag');
const upgraded = Injury.mark(raw, 'chest', 'injured', NOW, 'left pec');
const up = upgraded.filter(x => x.muscle === 'chest')[0];
eq([up.level, up.since, up.note], ['injured', NOW - 2 * DAY - 3600000, 'left pec'], 'mark: changing the level keeps the start date and note');
eq(Injury.mark(raw, 'chest', null, NOW).map(x => x.muscle), ['lower_back'], 'mark(null): the same as clearing');
eq(Injury.clear(raw, 'lower_back', NOW).map(x => x.muscle), ['chest'], 'clear: removes one muscle only');
const kept = Injury.keep(raw, 'lower_back', NOW).filter(x => x.muscle === 'lower_back')[0];
eq([kept.since, kept.asked], [NOW - 30 * DAY, NOW], 'keep: "still injured" only remembers it was asked');
eq(Injury.map(raw, NOW).chest.level, 'sore', 'map: muscle -> flag');
eq(Injury.chipFor(['chest', 'triceps'], raw, NOW), 'chest', 'chipFor: the first primary muscle that is flagged');
eq(Injury.chipFor(['biceps'], raw, NOW), null, 'chipFor: no flag, no chip');

/* ---------- 3. the swap ranking: other muscles first, stable otherwise ---------- */
const primaryOf = (n) => { const e = DB.filter(x => x.name === n)[0]; return (e && e.primary) || []; };
const alts = ['Bench Press (Dumbbell)', 'Chest Fly (Dumbbell)', 'Push Up', 'Cable Fly Crossovers'];
const ranked = Injury.rankSwaps(alts, [{muscle: 'chest', level: 'sore', since: NOW}], NOW, primaryOf);
eq(ranked, alts, 'rankSwaps: all chest alternatives stay (there is nothing else), order untouched');
const mixed = ['Bench Press (Barbell)', 'Push Up', 'Lateral Raise (Dumbbell)', 'Cable Fly Crossovers', 'Triceps Pushdown'];
const ranked2 = Injury.rankSwaps(mixed, [{muscle: 'chest', level: 'sore', since: NOW}], NOW, primaryOf);
eq(ranked2, ['Lateral Raise (Dumbbell)', 'Triceps Pushdown', 'Bench Press (Barbell)', 'Push Up', 'Cable Fly Crossovers'],
  'rankSwaps: non-chest options first, each group in its original order');
const flagged = ranked2.slice(0, 2).map(primaryOf).flat();
ok(flagged.indexOf('chest') < 0, 'rankSwaps: the first options never hit the flagged muscle');

/* ---------- fixtures for the engine tests ---------- */
function session(dateISO, exercises, hour) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour || 18, 0, 0).getTime();
  return {start: start, end: start + 60 * 60000, title: 'Test ' + dateISO, exercises: exercises};
}
function sets(pairs, type) { return pairs.map(x => ({weight_kg: x[0], reps: x[1], set_type: type || 'normal'})); }
const dates = ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-02'];
const UNDER = dates.map(d => session(d, {
  'Bench Press (Barbell)': sets([[60, 5], [60, 5]]),
  'Bent Over Row (Barbell)': sets([[60, 8], [60, 8]]),
  'Squat (Barbell)': sets([[80, 5], [80, 5]])
}));

/* ---------- 4. Focus card never tells a flagged muscle to do more work ---------- */
const plain = Focus.compute(UNDER, DB, NOW);
eq(plain.under.map(x => x.muscle), ['abs', 'calves'], 'focus: baseline under-trained muscles');
const soreCalves = Focus.compute(UNDER, DB, NOW, [{muscle: 'calves', level: 'sore', since: NOW - DAY}]);
ok(soreCalves.under.every(x => x.muscle !== 'calves'), 'focus: a sore muscle is not suggested for more sets');
eq(soreCalves.under.length, 2, 'focus: the card still fills its two rows');
eq(soreCalves.under[0].muscle, 'abs', 'focus: the next muscle moves up');
const expiredCalves = Focus.compute(UNDER, DB, NOW, [{muscle: 'calves', level: 'sore', since: NOW - 5 * DAY}]);
eq(expiredCalves.under.map(x => x.muscle), ['abs', 'calves'], 'focus: an expired sore flag stops counting');

/* over-trained: a heavy chest is skipped once chest is flagged */
const HEAVY = [];
['2026-11-23', '2026-11-25', '2026-11-30', '2026-12-02', '2026-12-07', '2026-12-08'].forEach(d => {
  HEAVY.push(session(d, {'Bench Press (Barbell)': sets(Array.from({length: 12}, () => [60, 5]))}, d === '2026-12-08' ? 9 : 18));
});
HEAVY.push(session('2026-12-01', {'Bent Over Row (Barbell)': sets([[60, 8]])}));
eq(Focus.compute(HEAVY, DB, NOW).over.map(x => x.muscle), ['chest'], 'focus: chest is over-trained before any flag');
eq(Focus.compute(HEAVY, DB, NOW, [{muscle: 'chest', level: 'injured', since: NOW - 10 * DAY}]).over, [],
  'focus: a flagged muscle is not asked to deload either');

/* stalled: a flagged muscle's lift is left out */
const STALL = [
  session('2026-10-01', {'Bench Press (Barbell)': sets([[85, 5], [85, 5]])}),
  session('2026-11-03', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-11-10', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-11-17', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-11-24', {'Bench Press (Barbell)': sets([[80, 5], [80, 5]])}),
  session('2026-12-01', {'Bench Press (Barbell)': sets([[80, 5]])}),
  session('2026-12-07', {'Squat (Barbell)': sets([[95, 5]])})
];
eq(Focus.compute(STALL, DB, NOW).stalled.map(x => x.exercise), ['Bench Press (Barbell)'], 'focus: bench stalls before any flag');
eq(Focus.compute(STALL, DB, NOW, [{muscle: 'chest', level: 'sore', since: NOW}]).stalled, [],
  'focus: a stalled lift for a sore muscle is not pushed');

/* ---------- 5. weekly quests never target a flagged muscle ---------- */
const qopts = {now: NOW, exDb: DB, seedBests: {}, bodyweight: 80};
const q0 = Achieve.compute(UNDER, qopts).quests;
const target = q0.filter(q => q.kind === 'muscle_sets')[0];
ok(!!target && !!target.muscle, 'quests: one muscle quest exists (' + JSON.stringify(target && target.muscle) + ')');
const q1 = Achieve.compute(UNDER, Object.assign({}, qopts, {injuries: [{muscle: target.muscle, level: 'sore', since: NOW}]})).quests;
const moved = q1.filter(q => q.kind === 'muscle_sets')[0];
ok(moved && moved.muscle !== target.muscle, 'quests: a flagged muscle is never the target (' + target.muscle + ' -> ' + (moved && moved.muscle) + ')');
eq(q1.length, 3, 'quests: still three');
eq(q1.filter(q => q.id === target.id), [], 'quests: the old id is gone');

/* ---------- 6. the Home line ---------- */
const doc = fakeDom();
Injury.renderLine(doc.el, Injury.list(raw, NOW), NOW);
const text = doc.text();
ok(/Still sore or injured\?/.test(text), 'line: asks once (weekly) about the flags');
ok(text.indexOf('Chest') >= 0 && text.indexOf('sore · 2 days') >= 0, 'line: muscle + age: ' + text);
ok(text.indexOf('Lower back') >= 0 && text.indexOf('marked injured · 30 days') >= 0, 'line: injured rows too');
ok(doc.el.style.display !== 'none', 'line: visible with flags');
const doc2 = fakeDom();
Injury.renderLine(doc2.el, [], NOW);
eq(doc2.el.style.display, 'none', 'line: hidden with no flags');
const asked = Injury.list([{muscle: 'chest', level: 'sore', since: NOW - 2 * DAY, asked: NOW - DAY}], NOW);
ok(!asked[0].asks, 'line: the question waits a week once it has been answered');

/* ---------- 7. the hatched body map ---------- */
const map = fakeMap(['chest', 'lats', 'quads']);
Injury.hatch(map.el, [{muscle: 'chest', level: 'sore', since: NOW}, {muscle: 'quads', level: 'injured', since: NOW}], NOW);
eq(map.hatched(), ['chest', 'quads'], 'hatch: only the flagged muscles get an overlay');
ok(map.regions().length === 3, 'hatch: the clickable regions are untouched');
Injury.hatch(map.el, [], NOW);
eq(map.hatched(), [], 'hatch: clearing the flags removes the overlay');

/* ---------- 8. real data copy: Focus with and without a chest flag ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const realNow = new Date(2026, 11, 10, 12, 0, 0).getTime();
  const before = Focus.compute(sessions, DB, realNow);
  ok(before && before.workouts > 0, 'real data: workouts found (' + (before && before.workouts) + ')');
  const flagM = before.under.length ? before.under[0].muscle : 'chest';
  const after = Focus.compute(sessions, DB, realNow, [{muscle: flagM, level: 'sore', since: realNow - DAY}]);
  ok(after.under.every(x => x.muscle !== flagM), 'real data: a flagged muscle is not suggested for more work');
  ok(after.over.every(x => x.muscle !== flagM), 'real data: a flagged muscle is not asked to deload');
  console.log('real data (' + sessions.length + ' workouts) before: under=[' + before.under.map(x => x.name).join('; ') + ']' +
    ' over=[' + before.over.map(x => x.muscle).join('; ') + '] stalled=[' + before.stalled.map(x => x.exercise).join('; ') + ']');
  console.log('real data with ' + flagM + ' flagged: under=[' + after.under.map(x => x.name).join('; ') + ']' +
    ' over=[' + after.over.map(x => x.muscle).join('; ') + '] stalled=[' + after.stalled.map(x => x.exercise).join('; ') + ']' +
    ' · ' + Injury.list([{muscle: flagM, level: 'sore', since: realNow - DAY}], realNow)[0].days + ' day old');
}

/* an unknown level is treated as sore, never as injured */
eq(Injury.list([{muscle: 'chest', level: 'bruised', since: NOW}], NOW)[0].level, 'sore', 'list: an unknown level falls back to sore');

console.log(fails ? 'INJURY TESTS FAILED (' + fails + ')' : 'INJURY TESTS OK');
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
    'print("INJ" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('INJ') === 0).pop();
  if (!line) return {error: 'importer printed no INJ line'};
  try { return {rows: JSON.parse(line.slice(3))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* a tiny DOM good enough for renderLine (textContent + appendChild + style + click handlers) */
function fakeDom() {
  function El(tag) { this.tag = tag; this.children = []; this.className = ''; this.style = {}; this._t = ''; }
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  El.prototype.setAttribute = function (k, v) { this[k] = v; };
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._t + this.children.map(c => c.textContent).join(' '); },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {set: function () { this._t = ''; this.children = []; }});
  global.document = {createElement: function (t) { return new El(t); }, getElementById: function () { return null; }};
  return {el: new El('div'), text: function () { return this.el.textContent; }};
}

/* a tiny SVG good enough for hatch (regions, a pattern defs, insertBefore) */
function fakeMap(muscles) {
  function mk(tag, attrs) {
    const n = {tag: tag, attrs: attrs || {}, children: [], parentNode: null,
      setAttribute: function (k, v) { this.attrs[k] = String(v); },
      getAttribute: function (k) { return this.attrs[k] == null ? null : this.attrs[k]; },
      removeAttribute: function (k) { delete this.attrs[k]; },
      appendChild: function (c) { c.parentNode = this; this.children.push(c); return c; }};
    Object.defineProperty(n, 'nextSibling', {get: function () {
      if (!this.parentNode || !this.parentNode.children) return null;
      const i = this.parentNode.children.indexOf(this);
      return i < 0 ? null : this.parentNode.children[i + 1] || null;
    }});
    return n;
  }
  const g = {children: [], insertBefore: function (c, ref) {
    const i = ref == null ? -1 : this.children.indexOf(ref);
    this.children.splice(i < 0 ? this.children.length : i, 0, c);
    c.parentNode = this;
    return c;
  }, removeChild: function (c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentNode = null;
    return c;
  }};
  const regs = muscles.map(m => {
    const p = mk('path', {'class': 'mreg', 'data-m': m, style: 'fill:#252a33'});
    p.cloneNode = function () {
      const c = mk('path', Object.assign({}, p.attrs));
      c.parentNode = p.parentNode;
      return c;
    };
    p.parentNode = g;
    g.children.push(p);
    return p;
  });
  const svg = {
    _defs: null, _pat: null,
    querySelector: function (sel) {
      if (sel === 'defs') return svg._defs;
      if (sel.charAt(0) === '#' && svg._pat) return sel === '#' + svg._pat.attrs.id ? svg._pat : null;
      return null;
    },
    querySelectorAll: function (sel) {
      if (sel === 'path.mreg') return g.children.filter(c => c.attrs['class'] === 'mreg');
      if (sel === 'path.mhatch') return g.children.filter(c => c.attrs['class'] === 'mhatch');
      return [];
    },
    insertBefore: function (c) { svg._defs = c; c.parentNode = svg; return c; }
  };
  global.document = {createElementNS: function (ns, t) {
    const n = mk(t);
    if (t === 'pattern') svg._pat = n;
    return n;
  }};
  return {
    el: {id: 'bodyMap', querySelector: function (sel) { return sel === 'svg' ? svg : null; }},
    regions: function () { return g.children.filter(c => c.attrs['class'] === 'mreg'); },
    hatched: function () {            // each overlay sits right after its region: report that muscle
      return g.children.filter(c => c.attrs['class'] === 'mhatch').map(c => {
        return g.children[g.children.indexOf(c) - 1].attrs['data-m'];
      });
    }
  };
}
