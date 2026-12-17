#!/usr/bin/env node
/* Unit tests for multi-week programs (phase Prg): engine rules + deload + rounding, sanitizer,
 * built-in library validity, cloning, run advancement, targets/startDay, and backup/restore wiring.
 * No browser needed: programs.js only touches the DOM when UI functions are called.
 *
 *   GYM_SRC=/path/to/static/gym node tools/test_programs.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const win = {};
win.navigator = {languages: ['en-GB']};
win.localStorage = {
  _d: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};
win.fetch = function () { return Promise.resolve({ok: false}); };   // no exercises.json offline

for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'programs.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
}
const G = win.GymCore, P = win.Programs;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

async function main() {
  G.setUnit('kg');
  const noDeload = {weeks: 8, deloadEvery: 0, deloadPct: 60};
  const deload4 = {weeks: 8, deloadEvery: 4, deloadPct: 60};

  /* ---------- 1. engine: linear ---------- */
  const linear = {name: 'Squat (Barbell)', sets: 3, reps: 5, rule: 'linear', start: 40, inc: 2.5};
  eq(G.programTarget(linear, 1, noDeload), [{w: 40, r: 5}, {w: 40, r: 5}, {w: 40, r: 5}], 'linear week 1');
  eq(G.programTarget(linear, 4, noDeload)[0], {w: 47.5, r: 5}, 'linear week 4 adds inc each week');
  eq(G.programTarget(linear, 10, noDeload)[0], {w: 62.5, r: 5}, 'linear formula works beyond program weeks');
  eq(G.programTarget({name: 'x', sets: 2, reps: 8, rule: 'linear', start: 0, inc: 0}, 5, noDeload), [{w: 0, r: 8}, {w: 0, r: 8}], 'start 0, inc 0');
  eq(G.programTarget({name: 'x', sets: 99, reps: 0, rule: 'linear', start: -10, inc: -5}, 2, noDeload).length, 10, 'sets clamp 1..10 in engine');
  eq(G.programTarget({name: 'x', sets: 2, reps: 0, rule: 'linear', start: -10, inc: -5}, 2, noDeload)[0], {w: 0, r: 1}, 'never negative, reps at least 1');

  /* ---------- 2. engine: double progression ---------- */
  const dbl = {name: 'Bench Press (Barbell)', sets: 3, reps: 8, repsTop: 12, rule: 'double', start: 40, inc: 2.5};
  eq(G.programTarget(dbl, 1, noDeload)[0], {w: 40, r: 8}, 'double week 1');
  eq(G.programTarget(dbl, 3, noDeload)[0], {w: 40, r: 10}, 'double climbs reps at the same weight');
  eq(G.programTarget(dbl, 5, noDeload)[0], {w: 40, r: 12}, 'double reaches repsTop');
  eq(G.programTarget(dbl, 6, noDeload)[0], {w: 42.5, r: 8}, 'double resets reps and adds inc after the range');
  eq(G.programTarget(dbl, 11, noDeload)[0], {w: 45, r: 8}, 'double second cycle');
  const dblMissing = {name: 'x', sets: 2, reps: 8, rule: 'double', start: 40, inc: 2.5};
  eq(G.programTarget(dblMissing, 1, noDeload)[0], {w: 40, r: 8}, 'double missing repsTop starts at reps');
  eq(G.programTarget(dblMissing, 3, noDeload)[0], {w: 45, r: 8}, 'double missing repsTop advances weight every week');
  const dblLow = {name: 'x', sets: 2, reps: 8, repsTop: 5, rule: 'double', start: 40, inc: 2.5};
  eq(G.programTarget(dblLow, 2, noDeload)[0], {w: 42.5, r: 8}, 'repsTop below reps behaves like repsTop = reps');

  /* ---------- 3. engine: percent ---------- */
  const pct = {name: 'Squat (Barbell)', sets: 4, reps: 5, rule: 'pct', start: 60, inc: 0, pct: 75, incPct: 2.5};
  eq(G.programTarget(pct, 1, noDeload, {e1rm: 100})[0], {w: 75, r: 5}, 'pct week 1 uses e1rm');
  eq(G.programTarget(pct, 2, noDeload, {e1rm: 100})[0], {w: 77.5, r: 5}, 'pct adds incPct pct points a week');
  eq(G.programTarget(pct, 3, noDeload, {e1rm: 137.5})[0], {w: 110, r: 5}, 'pct 80% of 137.5');
  eq(G.programTarget(pct, 2, noDeload, {e1rm: 0})[0], {w: 60, r: 5}, 'pct without 1RM uses start');
  eq(G.programTarget(pct, 5, noDeload)[0], {w: 60, r: 5}, 'pct with missing opts uses start unchanged by week');
  const pctNoInc = {name: 'x', sets: 1, reps: 5, rule: 'pct', start: 50, pct: 80};
  eq(G.programTarget(pctNoInc, 3, noDeload, {e1rm: 100})[0], {w: 80, r: 5}, 'incPct defaults to 0');
  eq(G.programTarget({name: 'x', sets: 1, reps: 5, rule: 'pct', start: 50}, 1, noDeload, {e1rm: 100})[0], {w: 70, r: 5}, 'pct defaults to 70');
  const pctPts = G.programTarget(pct, 4, noDeload, {e1rm: 100});
  eq(pctPts.length, 4, 'pct keeps sets');

  /* ---------- 4. engine: deload + programRuleAt ---------- */
  eq(G.programRuleAt(linear, 3, deload4), 'linear', 'rule week 3');
  eq(G.programRuleAt(linear, 4, deload4), 'deload', 'rule deload week 4');
  eq(G.programRuleAt(linear, 8, deload4), 'deload', 'rule deload week 8');
  eq(G.programRuleAt(linear, 4, noDeload), 'linear', 'deloadEvery 0 never deloads');
  eq(G.programRuleAt(dbl, 4, deload4), 'deload', 'rule deload on double');
  eq(G.programRuleAt(pct, 0, deload4), 'pct', 'week 0 clamps to week 1');
  eq(G.programRuleAt(pct, -5, deload4), 'pct', 'negative week clamps to week 1');
  eq(G.programRuleAt(pct, 8, deload4), 'deload', 'week 8 deload');
  eq(G.programTarget(linear, 4, deload4), [{w: 28.5, r: 5}, {w: 28.5, r: 5}], 'deload week 4: 60% weight, one set fewer');
  eq(G.programTarget(linear, 8, deload4), [{w: 34.5, r: 5}, {w: 34.5, r: 5}], 'deload week 8');
  eq(G.programTarget(linear, 3, deload4)[0], {w: 45, r: 5}, 'week 3 is not a deload');
  eq(G.programTarget({name: 'x', sets: 1, reps: 5, rule: 'linear', start: 40, inc: 5}, 4, deload4), [{w: 33, r: 5}], 'deload never drops below one set');
  eq(G.programTarget(pct, 4, deload4, {e1rm: 100})[0], {w: 49.5, r: 5}, 'pct deload week 4 (82.5 x 0.6)');
  eq(G.programTarget(dbl, 4, deload4)[0], {w: 24, r: 11}, 'double deload keeps reps and scales weight');
  eq(G.programTarget(linear, 4, {deloadEvery: 4})[0], {w: 28.5, r: 5}, 'deloadPct defaults to 60');
  eq(G.programTarget(linear, 4, {deloadEvery: 4, deloadPct: 40})[0], {w: 19, r: 5}, 'deloadPct 40%');
  eq(G.programTarget(linear, 4, {deloadEvery: 4, deloadPct: 80})[0], {w: 38, r: 5}, 'deloadPct 80%');

  /* rounding once, custom step, lb */
  eq(G.programTarget({name: 'x', sets: 1, reps: 5, rule: 'linear', start: 41, inc: 0}, 1, noDeload, {step: 2.5})[0].w, 40, 'custom step 2.5 rounds 41 -> 40');
  eq(G.programTarget({name: 'x', sets: 1, reps: 5, rule: 'linear', start: 41.25, inc: 0}, 1, noDeload, {step: 2.5})[0].w, 40, 'rounds to custom step half-even');
  G.setUnit('lb');
  const lbStep = 2.5 * G.LB;
  eq(G.programTarget({name: 'Squat (Barbell)', sets: 1, reps: 5, rule: 'linear', start: 40, inc: 2.5}, 1, noDeload)[0].w,
    Math.round(Math.round(40 / lbStep) * lbStep * 100) / 100, 'lb default step rounds to 2.5 lb');
  G.setUnit('kg');
  eq(G.programTarget({name: 'x', sets: 1, reps: 5, rule: 'linear', start: 41, inc: 0}, 1, noDeload)[0].w, 41, 'kg default step 0.5 keeps 41');
  eq(G.programDefaults(), {weeks: 8, deloadEvery: 4, deloadPct: 60}, 'programDefaults');

  /* ---------- 5. sanitizer ---------- */
  eq(P.clean(null), null, 'clean null -> null');
  eq(P.clean({}), null, 'clean empty -> null');
  eq(P.clean({name: '   ', days: [{name: 'A', exercises: [{name: 'Squat', sets: 3, reps: 5, rule: 'linear'}]}]}), null, 'clean empty name -> null');
  eq(P.clean({name: 'X', days: []}), null, 'clean no days -> null');
  eq(P.clean({name: 'X', days: [{name: 'A', exercises: [{name: 'Squat', rule: 'wat', sets: 3, reps: 5}]}]}), null, 'clean unknown rule drops exercise, empty program -> null');
  const messy = P.clean({
    id: '  u_test  ', name: '  Big   Plan  ', weeks: 99, deloadEvery: -3, deloadPct: 12,
    days: Array.from({length: 9}, (_, di) => ({
      name: di === 0 ? '' : '  D' + di,
      exercises: Array.from({length: di === 0 ? 14 : 1}, (_, ei) => ({
        name: 'Squat (Barbell)', sets: di === 0 && ei === 0 ? 99 : 3, reps: di === 0 && ei === 0 ? 0 : 5,
        rule: 'linear', start: -4, inc: -2, junk: 1
      }))
    }))
  });
  eq([messy.id, messy.name, messy.weeks, messy.deloadEvery, messy.deloadPct], ['u_test', 'Big Plan', 16, 0, 40], 'clean trims/clamps program fields');
  eq(messy.days.length, 7, 'clean keeps at most 7 days');
  eq(messy.days[0].exercises.length, 12, 'clean keeps at most 12 exercises a day');
  ok(messy.days[0].name.length > 0, 'clean gives an empty day name a fallback');
  eq([messy.days[0].exercises[0].sets, messy.days[0].exercises[0].reps, messy.days[0].exercises[0].start, messy.days[0].exercises[0].inc],
    [10, 1, 0, 0], 'clean clamps exercise ranges and drops junk');
  ok(!('junk' in messy.days[0].exercises[0]), 'clean drops unknown exercise fields');
  const high = P.clean({name: 'Y', weeks: 0, deloadEvery: 99, deloadPct: 999, days: [
    {name: 'A', exercises: [
      {name: 'A', sets: 3, reps: 10, repsTop: 4, rule: 'double', start: 'abc', inc: 'x'},
      {name: 'B', sets: 3, reps: 5, rule: 'pct', pct: 999, incPct: -2},
      {name: '', sets: 3, reps: 5, rule: 'linear'},
      {name: 'C', sets: 3, reps: 5, rule: 'linear'},
      {name: 'D', sets: 3, reps: 5, rule: 'wat'}
    ]}
  ]});
  eq([high.weeks, high.deloadEvery, high.deloadPct], [1, 12, 80], 'clean clamps weeks/deload high');
  eq(high.days[0].exercises.length, 3, 'clean drops empty names and unknown rules');
  eq(high.days[0].exercises[0], {name: 'A', sets: 3, reps: 10, rule: 'double', start: 0, inc: 0, repsTop: 10}, 'double cleans repsTop >= reps and NaN fallbacks');
  eq(high.days[0].exercises[1], {name: 'B', sets: 3, reps: 5, rule: 'pct', start: 0, inc: 0, pct: 100, incPct: 0}, 'pct clamps pct/incPct');
  eq(high.days[0].exercises[2].name, 'C', 'valid exercise after dropped ones kept');
  const nanCl = P.clean({name: 'N', weeks: 'abc', deloadEvery: 'no', deloadPct: 55, days: [{name: 'A', exercises: [
    {name: 'X', sets: 'abc', reps: 0, rule: 'pct', pct: 'abc', incPct: 'abc'}
  ]}]});
  eq([nanCl.weeks, nanCl.deloadEvery, nanCl.deloadPct], [8, 4, 55], 'clean NaN program numbers fall back to defaults');
  eq(nanCl.days[0].exercises[0], {name: 'X', sets: 3, reps: 1, rule: 'pct', start: 0, inc: 0, pct: 70, incPct: 0}, 'clean NaN exercise numbers fall back to defaults');
  eq(P.clean(P.clean(messy)), messy, 'clean is idempotent');
  eq(P.clean({name: 'Z', days: [{name: 'Empty', exercises: []}, {name: 'Kept', exercises: [{name: 'Squat', sets: 2, reps: 3, rule: 'linear'}]}]}).days.length, 1, 'clean drops empty days');
  eq(P.cleanRun({pid: 'u_1', week: 99, day: 99, finished: true}), {pid: 'u_1', week: 16, day: 6, finished: true}, 'cleanRun clamps and keeps finished');
  eq(P.cleanRun({pid: '', week: 1, day: 0}), null, 'cleanRun needs pid');

  /* ---------- 6. built-in library validity ---------- */
  const lib = P.library();
  eq(lib.map(p => p.id), ['b_foundation', 'b_double', 'b_strength', 'b_boxing'], 'built-ins with stable ids');
  eq([lib[0].name, lib[2].name], ['Foundation Linear', 'Percent Strength'], 'built-in names translated via keys');
  ok(P.descOf(lib[0]).length > 10 && P.descOf(lib[1]).length > 10 && P.descOf(lib[2]).length > 10, 'built-in descriptions translated via keys');
  eq(lib.map(p => p.weeks), [8, 8, 8, 8], 'built-ins are 8 weeks');
  eq(lib.map(p => p.days.length), [3, 3, 4, 3], 'built-ins have 3/3/4/3 days');
  eq(lib.map(p => p.deloadEvery), [4, 4, 4, 4], 'built-ins deload every 4th week');
  eq(lib.map(p => p.deloadPct), [60, 60, 60, 60], 'built-ins deload at 60%');
  ok(lib[0].days.every(d => d.exercises.some(e => e.rule === 'linear') && d.exercises.some(e => e.rule === 'double')), 'foundation: linear compounds + double accessories');
  ok(lib[1].days.every(d => d.exercises.every(e => e.rule === 'double')), 'double: every exercise is double progression');
  ok(lib[2].days.some(d => d.exercises.some(e => e.rule === 'pct')), 'strength: percent main lifts');
  ok(lib[2].days.some(d => d.exercises.some(e => e.rule === 'double')), 'strength: double accessories');
  const dbNames = new Set(DB.map(e => e.name));
  const names = new Set();
  lib.forEach(p => {
    const c = P.clean(p);
    ok(!!c, 'built-in ' + p.id + ' is valid under clean');
    eq([c.id, c.weeks, c.days.length], [p.id, p.weeks, p.days.length], 'built-in ' + p.id + ' survives clean');
    p.days.forEach(d => d.exercises.forEach(e => {
      names.add(e.name);
      ok(dbNames.has(e.name), 'built-in exercise exists in exercises.json: ' + e.name);
    }));
  });
  ok(names.size >= 20, 'built-ins cover a broad set of presets (' + names.size + ')');

  /* ---------- 7. clone + advance + targets ---------- */
  const copy = P.clone(lib[0]);
  ok(/^u_/.test(copy.id) && copy.id !== lib[0].id, 'clone creates a new user id');
  eq(copy.name, 'Foundation Linear (copy)', 'clone default name uses prg.copyName');
  eq([copy.weeks, copy.deloadEvery, copy.deloadPct], [lib[0].weeks, lib[0].deloadEvery, lib[0].deloadPct], 'clone keeps program values');
  eq(copy.days.map(d => d.exercises.map(e => [e.name, e.sets, e.reps, e.rule])),
    lib[0].days.map(d => d.exercises.map(e => [e.name, e.sets, e.reps, e.rule])), 'clone keeps days and exercises');
  copy.days[0].exercises[0].sets = 9;
  eq(P.library()[0].days[0].exercises[0].sets, 3, 'clone is independent of the built-in');
  const copy2 = P.clone('b_strength');
  eq([/^u_/.test(copy2.id), copy2.name], [true, 'Percent Strength (copy)'], 'clone accepts a built-in id');
  ok(P.clone(null) === null, 'clone null -> null');

  const prog = {id: 'u_p', weeks: 2, days: [
    {name: 'A', exercises: [{name: 'Squat (Barbell)', sets: 1, reps: 5, rule: 'linear'}]},
    {name: 'B', exercises: [{name: 'Squat (Barbell)', sets: 1, reps: 5, rule: 'linear'}]},
    {name: 'C', exercises: [{name: 'Squat (Barbell)', sets: 1, reps: 5, rule: 'linear'}]}
  ]};
  eq(P.advance(prog, {pid: 'u_p', week: 1, day: 0}), {pid: 'u_p', week: 1, day: 1}, 'advance next day');
  eq(P.advance(prog, {pid: 'u_p', week: 1, day: 1}), {pid: 'u_p', week: 1, day: 2}, 'advance third day');
  eq(P.advance(prog, {pid: 'u_p', week: 1, day: 2}), {pid: 'u_p', week: 2, day: 0}, 'advance wraps to next week');
  eq(P.advance(prog, {pid: 'u_p', week: 2, day: 2}), {pid: 'u_p', week: 2, day: 2, finished: true}, 'advance marks finished after the last day');
  eq(P.advance(prog, {pid: 'u_p', week: 2, day: 2, finished: true}), {pid: 'u_p', week: 2, day: 2, finished: true}, 'finished run stays finished');

  const tg = P.targets(lib[2], 1, 0, n => n === 'Squat (Barbell)' ? 100 : 0);
  eq(tg[0], {name: 'Squat (Barbell)', rule: 'pct', target: [{w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}], ex: lib[2].days[0].exercises[0]}, 'targets computes pct main lift');
  const tgDeload = P.targets(lib[2], 4, 0, n => n === 'Squat (Barbell)' ? 100 : 0);
  eq([tgDeload[0].rule, tgDeload[0].target.length, tgDeload[0].target[0].w], ['deload', 4, 49.5], 'targets marks and computes deload week');

  /* ---------- 8. startDay builds explicit exercises, advances programRun ---------- */
  let captured = null;
  const sets = [];
  win.plan = null;
  win.Store = {
    data: {},
    get(k) { return Promise.resolve(this.data[k]); },
    set(k, v) { this.data[k] = v; sets.push([k, v]); return Promise.resolve(v); },
    plan() { return Promise.resolve({exercises: DB.map(e => ({name: e.name, best: {e1rm: e.name === 'Squat (Barbell)' ? 100 : 0}}))}); }
  };
  win.op = function (payload) { captured = payload; return Promise.resolve({version: 1, session: {finished: false}}); };
  const res = await P.startDay(lib[2], 1, 0, n => n === 'Squat (Barbell)' ? 100 : 0);
  eq(res.ok, true, 'startDay ok');
  ok(captured && captured.op === 'start' && /Percent Strength/.test(captured.routine) && /W1/.test(captured.routine), 'startDay calls op start with routine name + W1');
  eq(captured.exercises.length, 3, 'startDay builds the day exercises explicitly');
  eq(captured.exercises[0].name, 'Squat (Barbell)', 'first exercise kept');
  eq(captured.exercises[0].target, [{w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}, {w: 75, r: 5}], 'first exercise target from programTarget');
  eq([captured.exercises[0].done, captured.exercises[0].why, captured.exercises[0].ss], [[], '', ''], 'exercise done/why/ss initialised');
  ok(Array.isArray(captured.exercises[0].warmup) && Array.isArray(captured.exercises[0].muscles.primary) && captured.exercises[0].best, 'exercise info carries warmup/muscles/best');
  eq(win.Store.data.programRun, {pid: 'b_strength', week: 1, day: 1}, 'startDay stores the advanced programRun');
  eq(res.run, {pid: 'b_strength', week: 1, day: 1}, 'startDay returns the advanced run');

  /* ---------- 9. backup / restore wiring (public store) ---------- */
  new Function('window', fs.readFileSync(path.join(SRC, 'gymstore.js'), 'utf8'))(win);
  const Store = await win.GymStore.create({mode: 'public'});
  const user = P.clone('b_foundation');
  user.name = 'My Foundation';
  await Store.set('programs', [user]);
  await Store.set('programRun', {pid: user.id, week: 2, day: 1});
  const bk = await Store.backupData();
  eq(bk.programs.length, 1, 'backup carries user programs');
  eq(bk.programs[0].name, 'My Foundation', 'backup keeps user program values');
  eq(bk.programRun, {pid: user.id, week: 2, day: 1}, 'backup carries programRun');
  await Store.set('programs', []);
  await Store.set('programRun', null);
  const rr = await Store.restore(bk, 'replace');
  eq(rr.counts.programs, 1, 'restore counts programs');
  eq((await Store.get('programs'))[0].name, 'My Foundation', 'restore replace brings programs back');
  eq(await Store.get('programRun'), {pid: user.id, week: 2, day: 1}, 'restore replace brings programRun back');
  await Store.set('programRun', null);
  const other = P.clone('b_double'); other.name = 'Phone Plan';
  await Store.set('programs', [other]);
  await Store.restore(bk, 'merge');
  const merged = await Store.get('programs');
  eq(merged.map(p => p.name).sort(), ['My Foundation', 'Phone Plan'], 'merge unions programs by id');
  eq(await Store.get('programRun'), {pid: user.id, week: 2, day: 1}, 'merge takes the backup run when the phone has none');
  await Store.restore({schemaVersion: 1, sessions: [], seedBests: {}, routines: {templates: {}, hidden: []}}, 'replace');
  eq(await Store.get('programs'), [], 'old backup without programs restores as empty');
  eq(await Store.get('programRun'), null, 'old backup without programRun restores as null');

  /* ---------- 10. app wiring guards ---------- */
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  ok(html.indexOf('<script src="programs.js"></script>') >= 0, 'index.html loads programs.js');
  ok(html.indexOf('programs.js') < html.indexOf('nav.js'), 'programs.js loads before nav.js');
  ok(html.indexOf('id="programsBtn"') >= 0, 'Home has the #programsBtn entry');
  ok(/Programs\.wire\(\)/.test(html), 'index.html wires Programs after boot');
  const build = fs.readFileSync(path.join(ROOT, 'tools', 'build.sh'), 'utf8');
  ok(build.indexOf('programs.js') >= 0, 'tools/build.sh ships programs.js');
  const sw = fs.readFileSync(path.join(SRC, 'sw-public.js'), 'utf8');
  ok(sw.indexOf("'programs.js'") >= 0, 'sw-public.js caches programs.js');

  if (fails) { console.log('PROGRAMS TESTS FAILED (' + fails + ')'); process.exit(1); }
  console.log('PROGRAMS TESTS OK');
}

main().catch(function (e) { console.error(e); process.exit(1); });
