#!/usr/bin/env node
/* Unit tests for the next-time plan (phase N). No dependencies, no browser.
 *
 *   node tools/test_next.js            -> "NEXT TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_next.js
 *
 * Covers GymCore.plannedNext (the four decisions: +kg, +rep, drop, same again; ramps; warm-ups
 * ignored; nothing logged) and GymCore.planSet (the pick the live workout makes). The acceptance
 * check simulates the routine being started next: the planned sets go through planSet with 0, 1, 2
 * logged sets, exactly as the live screen picks its draft, and must equal plannedNext's own sets.
 * NextPlan.compute/render run on a tiny fake DOM. The real-data copy is imported through gym_api's
 * existing Hevy importer and the plan for the latest workout is printed.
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
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
new Function('window', fs.readFileSync(path.join(SRC, 'nextplan.js'), 'utf8'))(win);
const G = win.GymCore, NextPlan = win.NextPlan;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const BENCH = 'Bench Press (Barbell)';
const LRAISE = 'Lateral Raise (Dumbbell)';
function sets(pairs, type) { return pairs.map(x => ({weight_kg: x[0], reps: x[1], set_type: type || 'normal'})); }

/* ---------- 1. the four decisions (target() is the rule book) ---------- */
/* hit the rep goal, nothing rated -> the smallest step up */
const up = G.plannedNext(BENCH, sets([[80, 8], [80, 8]]), G.step(BENCH));
eq(up.kind, 'up', 'up: kind');
eq(up.text, '+0.5 kg', 'up: 80x8x2 -> +0.5 kg');
eq(up.w, 80.5, 'up: planned top weight');
eq(up.from, 80, 'up: the weight it came from');
ok(up.r < 8, 'up: reps come down a little with the extra weight (' + up.r + ')');
eq(up.sets.length, 2, 'up: both sets are planned');

/* under the rep goal -> same weight, one more rep */
const rep = G.plannedNext(BENCH, sets([[80, 5], [80, 5]]), G.step(BENCH));
eq(rep.kind, 'reps', 'reps: kind');
eq(rep.text, 'same weight, +1 rep', 'reps: 80x5 -> +1 rep');
eq(rep.w, 80, 'reps: same weight');
eq(rep.r, 6, 'reps: one more than the top set');

/* rated all-out at a weight that cannot reach the bottom of the range -> drop */
const down = G.plannedNext(BENCH, sets([[80, 5], [80, 4]]).map(s => Object.assign(s, {rpe: 10})), G.step(BENCH));
eq(down.kind, 'down', 'down: kind');
eq(down.text, 'drop to 72 kg', 'down: ~10% lighter');
eq(down.w, 72, 'down: planned top weight');
eq(down.r, 6, 'down: back to the bottom of the compound range');

/* rated tough but the goal was met -> repeat it to own it */
const hold = G.plannedNext(BENCH, sets([[80, 8], [80, 8]]).map(s => Object.assign(s, {rpe: 9})), G.step(BENCH));
eq(hold.kind, 'hold', 'hold: kind');
eq(hold.text, 'same again', 'hold: tough but hit -> same again');
eq([hold.w, hold.r], [80, 8], 'hold: same weight and reps');

/* a ramp (40x12, 50x10, 60x8) moves every set up together and says so */
const ramp = G.plannedNext(BENCH, sets([[40, 12], [50, 10], [60, 8]]), G.step(BENCH));
ok(ramp.ramp, 'ramp: flagged as a ramp');
eq(ramp.kind, 'up', 'ramp: kind');
eq(ramp.text, '+0.5 kg on every set', 'ramp: wording');
eq(ramp.sets, [{w: 40.5, r: 12}, {w: 50.5, r: 10}, {w: 60.5, r: 8}], 'ramp: every set +0.5 kg, same reps');

/* accessory (non-compound) keeps its 12-rep goal, and +2 reps when it felt easy but the goal was missed */
const easy = G.plannedNext(LRAISE, sets([[12, 10], [12, 10]]).map(s => Object.assign(s, {rpe: 7})), G.step(LRAISE));
eq(easy.kind, 'reps', 'easy: more in the tank -> reps');
eq(easy.text, 'same weight, +2 reps', 'easy: two more reps at RPE 7');
eq(easy.r, 12, 'easy: 10 -> the 12-rep goal');
eq(G.step(LRAISE), 0.5, 'easy: dumbbell step is 0.5 kg');

/* ---------- 2. warm-ups are ignored, and there is nothing to plan without sets ---------- */
const warm = G.plannedNext(BENCH, [{weight_kg: 40, reps: 10, set_type: 'warmup'}, {weight_kg: 80, reps: 8}, {weight_kg: 80, reps: 8}], G.step(BENCH));
eq(warm.text, '+0.5 kg', 'warm-up: the warm-up set does not hide the work sets');
eq(warm.from, 80, 'warm-up: top work weight, not the warm-up');
eq(warm.sets.length, 2, 'warm-up: only work sets are planned');
eq(G.plannedNext(BENCH, []), null, 'no sets: nothing to plan');
eq(G.plannedNext(BENCH, null), null, 'null sets: nothing to plan');
eq(NextPlan.compute([{name: '', done: sets([[80, 8]])}]).rows, [], 'a row without an exercise name is left out');
/* an all-warm-up set is planned like target() does it: the engine falls back to every set, so the
   plan can never disagree with the coach the workout screen would use */
const onlyWarm = G.plannedNext(BENCH, [{weight_kg: 40, reps: 10, set_type: 'warmup'}], G.step(BENCH));
ok(!!onlyWarm && onlyWarm.w > 40, 'all-warm-up: falls back to the same rule as target()');
eq(onlyWarm.w, G.target(BENCH, [{w: 40, r: 10}], 0.5)[0].w, 'all-warm-up: matches target()');

/* ---------- 3. the acceptance check: starting that routine next picks the same sets ---------- */
const FIX = [
  ['80x8 x2', BENCH, sets([[80, 8], [80, 8]])],
  ['80x5 x2', BENCH, sets([[80, 5], [80, 5]])],
  ['all-out', BENCH, sets([[80, 5], [80, 4]]).map(s => Object.assign(s, {rpe: 10}))],
  ['tough', BENCH, sets([[80, 8], [80, 8]]).map(s => Object.assign(s, {rpe: 9}))],
  ['ramp', BENCH, sets([[40, 12], [50, 10], [60, 8]])],
  ['accessory easy', LRAISE, sets([[12, 10], [12, 10]]).map(s => Object.assign(s, {rpe: 7}))],
  ['one set', BENCH, sets([[70, 7]])],
  ['warm-up first', BENCH, sets([[40, 10]], 'warmup').concat(sets([[90, 5], [90, 4]]))]
];
FIX.forEach(([label, name, done]) => {
  const p = G.plannedNext(name, done, G.step(name));
  ok(!!p, 'simulated next: ' + label + ' has a plan');
  if (!p) return;
  /* starting the routine next builds the live card from target() on these sets (buildPlan does it),
     then nextTarget -> GymCore.planSet picks the set for each logged set count */
  const next = {name: name, done: [], target: G.target(name, done, G.step(name))};
  for (let n = 0; n < p.sets.length; n++) {
    const picked = G.planSet(Object.assign({}, next, {done: done.slice(0, n)}));
    eq({w: picked.w, r: picked.r}, p.sets[Math.min(n, p.sets.length - 1)],
      'simulated next: ' + label + ' set ' + (n + 1) + ' is what the live card would pick');
  }
});
/* planSet keeps its old fallbacks (the live screen relied on them before phase N) */
eq(G.planSet({target: [], done: [{w: 60, r: 9}]}), {w: 60, r: 9}, 'planSet: last set when there is no target');
eq(G.planSet({target: [], done: []}), {w: 20, r: 10}, 'planSet: 20 kg x 10 for a brand-new exercise');
eq(G.planSet({target: [{w: 60, r: 8}, {w: 65, r: 6}], done: [{}, {}, {}]}), {w: 65, r: 6}, 'planSet: past the last set it stays on the last one');

/* ---------- 4. the list: order, skips, and plain wording ---------- */
const EXS = [
  {name: BENCH, done: sets([[80, 8], [80, 8]]), step: 0.5},
  {name: 'Running', cardio: true, done: []},
  {name: 'Squat (Barbell)', done: []},
  {name: LRAISE, done: sets([[12, 10], [12, 10]]).map(s => Object.assign(s, {rpe: 7}))}
];
const res = NextPlan.compute(EXS);
eq(res.rows.map(r => r.name), [BENCH, LRAISE], 'list: workout order, cardio and unlogged lifts left out');
eq(res.count, 2, 'list: count');
eq(res.done, 4, 'list: the whole session is still counted');
eq(NextPlan.compute([]).rows, [], 'list: empty workout = no rows');
eq(NextPlan.compute(null).count, 0, 'list: no workout = no rows');

/* every wording is one of the four plain shapes the spec names */
const TEXT = /^(\+\d+(\.\d+)? kg( on every set)?|same weight, \+\d+ reps?|drop to \d+(\.\d+)? kg|same again)$/;
FIX.forEach(([label, name, done]) => {
  const p = G.plannedNext(name, done, G.step(name));
  ok(p && TEXT.test(p.text), 'wording: ' + label + ' reads "' + (p && p.text) + '"');
});

/* ---------- 5. drawing (tiny fake DOM) ---------- */
function fakeEl(tag) {
  return {
    tag: tag, children: [], className: '', style: {}, attrs: {}, textContent: '', type: '',
    classList: {list: [], add(c) { this.list.push(c); }, toggle(c, on) {
      const i = this.list.indexOf(c); if (on && i < 0) this.list.push(c); if (!on && i >= 0) this.list.splice(i, 1);
    }},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    querySelectorAll() { return []; }
  };
}
global.document = {createElement: fakeEl, getElementById: () => null};
function rowsIn(el) {
  let out = [];
  (function walk(n) {
    if (n.className === 'nprow') out.push(n);
    (n.children || []).forEach(walk);
  })(el);
  return out;
}
const mount = fakeEl('div');
NextPlan.render(mount, res);
eq(rowsIn(mount).length, 2, 'render: one row per planned lift');
eq(rowsIn(mount)[0].children[0].textContent, BENCH, 'render: the exercise name');
eq(rowsIn(mount)[1].children[1].textContent, 'same weight, +2 reps', 'render: the plan text');
eq(mount.style.display, '', 'render: card shown');
const empty = fakeEl('div');
NextPlan.render(empty, NextPlan.compute([]));
eq(empty.style.display, 'none', 'render: hidden when there is nothing to plan');

/* a long session starts short: four rows, one "Show all" button that opens them */
const many = [];
for (let i = 0; i < 6; i++) many.push({name: BENCH, done: sets([[80 - i, 8], [80 - i, 8]]), step: 0.5});
const big = NextPlan.mount(fakeEl('div'), many);
eq(big.rows.length, 6, 'long list: six plans');
const box = fakeEl('div');
NextPlan.render(box, big);
const list = box.children[0].children[1];
eq(list.classList.list, ['npclip'], 'long list: clipped to four rows first');
const more = box.children[0].children[2];
eq(more.textContent, 'Show all 6', 'long list: one text button');
more.onclick();
eq(list.classList.list, ['npclip', 'npopen'], 'long list: the button opens them');
eq(more.textContent, 'Show less', 'long list: and closes again');
more.onclick();
eq(list.classList.list, ['npclip'], 'long list: back to short');
/* five rows: one hidden row is not worth a button, so nothing is clipped */
const five = NextPlan.compute(many.slice(0, 5));
const box5 = fakeEl('div');
NextPlan.render(box5, five);
eq(box5.children[0].children.length, 2, 'five rows: heading + list, no button');

/* ---------- 6. static guards: the app is wired to the new file ---------- */
const index = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
ok(index.indexOf('id="nextPlan"') >= 0, 'index.html: #nextPlan mount point on the done screen');
ok(index.indexOf('NextPlan.mount(') >= 0, 'index.html: renderSummary fills the list');
ok(index.indexOf('<script src="nextplan.js">') >= 0, 'index.html: nextplan.js is loaded');
ok(/function nextTarget\(ex\) \{ return GymCore\.planSet\(ex\); \}/.test(index), 'index.html: nextTarget uses the shared planSet');
ok((index + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')).indexOf('a <b>Next time</b> list') >= 0, 'index.html: Help mentions the Next time list');
ok(fs.readFileSync(path.join(ROOT, 'tools/build.sh'), 'utf8').indexOf('nextplan.js') >= 0, 'build.sh lists nextplan.js');
ok(fs.readFileSync(path.join(SRC, 'sw-public.js'), 'utf8').indexOf('nextplan.js') >= 0, 'sw-public.js SHELL lists nextplan.js');

/* ---------- 7. real data copy: the plan for the latest workout, printed ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const last = sessions[sessions.length - 1];
  ok(!!last, 'real data: a latest workout');
  if (last) {
    const exs = Object.keys(last.exercises).map(n => ({name: n, done: last.exercises[n], step: G.step(n)}));
    const rr = NextPlan.compute(exs);
    ok(rr.count >= 1, 'real data: the latest workout has a plan for at least one lift');
    rr.rows.forEach(p => ok(TEXT.test(p.text), 'real data wording for ' + p.name + ': ' + p.text));
    console.log('real data: ' + last.title + ' (' + last.date_str + ') -> ' + rr.count + ' of ' + exs.length + ' lifts');
    rr.rows.forEach(p => console.log('  ' + p.name + '  ' + p.from + ' kg x' + p.reps + '  ->  ' + p.text));
  }
  /* every session plans without throwing, and the pick agrees with the plan for each of them */
  let checked = 0;
  sessions.forEach(s => Object.keys(s.exercises).forEach(n => {
    const done = s.exercises[n];
    const p = G.plannedNext(n, done, G.step(n));
    if (!p) return;
    checked++;
    const picked = G.planSet({target: G.target(n, done, G.step(n)), done: []});
    ok(picked.w === p.sets[0].w && picked.r === p.sets[0].r, 'real data agreement: ' + n + ' on ' + s.date_str);
  }));
  ok(checked > 20, 'real data: ' + checked + ' lift sessions planned');
}

console.log(fails ? 'NEXT TESTS FAILED (' + fails + ')' : 'NEXT TESTS OK');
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
    'print("NEXT" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('NEXT') === 0).pop();
  if (!line) return {error: 'importer printed no NEXT line'};
  try { return {rows: JSON.parse(line.slice(4))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
