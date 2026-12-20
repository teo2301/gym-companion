#!/usr/bin/env node
/* Unit tests for the load checks (phase V): gap / back-to-back plan changes, the ease-in and
 * high-rep hinge coach tips, and the pre-set jump / short-rest line. No dependencies, no browser.
 *
 *   node tools/test_loadcheck.js            -> "LOADCHECK TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_loadcheck.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const DAY = 86400000;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const BENCH = 'Bench Press (Barbell)';
const lastBench = [{w: 60, r: 8}, {w: 60, r: 8}, {w: 60, r: 8}];

/* ---------- 1. target() load context ---------- */
const base = G.target(BENCH, lastBench, 0.5);
eq(base.why, 'add 0.5 kg', 'target: no ctx unchanged (why)');
const gap = G.target(BENCH, lastBench, 0.5, {gapDays: 50});
eq(gap[0].w, Math.round(base[0].w * 0.9 * 2) / 2, 'gap: 10% lighter, rounded to step');
ok(/^after 7 weeks off · start about 10% lighter · /.test(gap.why), 'gap: why prefix (' + gap.why + ')');
eq(gap.length, base.length, 'gap: same number of sets');
const b2b = G.target(BENCH, lastBench, 0.5, {gapDays: 1});
eq(b2b[0].w, Math.round(base[0].w * 0.85 * 2) / 2, 'back to back: 15% lighter');
ok(/^back to back · about 15% lighter today · /.test(b2b.why), 'back to back: why prefix');
eq(G.target(BENCH, lastBench, 0.5, {gapDays: 5}).why, 'add 0.5 kg', 'gap 5 days: unchanged');

/* ---------- 2. coachTip build-up / hinge ---------- */
function ex(over) {
  return Object.assign({name: BENCH, target: [{w: 80, r: 8}, {w: 80, r: 8}, {w: 80, r: 8}],
    done: [{w: 80, r: 3, t: 1}, {w: 80, r: 3, t: 2}], step: 0.5,
    last: [{w: 80, r: 3}, {w: 80, r: 3}, {w: 80, r: 3}]}, over || {});
}
// rated on the first set of three: r=10 vs usual 3, rpe 9.5 -> new rep range
const e1 = ex();
e1.done[0].rpe = 9.5;
// coachTip reads the rated set at setIndex; the 10-rep set must be in done[di]
e1.done = [{w: 80, r: 10, t: 1}];
let tip = G.coachTip(e1, 0, 9.5);
ok(tip && /New rep range/.test(tip.text), 'ease-in: new rep range tip (' + (tip && tip.text) + ')');
ok(tip && tip.r === 8, 'ease-in: suggests 2 fewer reps');
// last set: no more sets coming -> no ease-in tip
const eLast = ex(); eLast.done = [{w: 80, r: 10, t: 1}]; eLast.target = [{w: 80, r: 8}];
tip = G.coachTip(eLast, 0, 9.5);
ok(!(tip && /New rep range/.test(tip.text)), 'ease-in: silent on the last set');
// usual reps already high -> not a new rep range
const eUsed = ex({last: [{w: 80, r: 10}, {w: 80, r: 10}, {w: 80, r: 10}]});
eUsed.done = [{w: 80, r: 10, t: 1}];
tip = G.coachTip(eUsed, 0, 9.5);
ok(!(tip && /New rep range/.test(tip.text)), 'ease-in: quiet when the rep range is familiar');
// high-rep hinge caution
const DL = 'Deadlift (Barbell)';
const eDl = ex({name: DL, last: [{w: 100, r: 8}, {w: 100, r: 8}, {w: 100, r: 8}]});
eDl.done = [{w: 100, r: 8, t: 1}];
tip = G.coachTip(eDl, 0, 9);
ok(tip && /Hard set of 8 on deadlift/.test(tip.text), 'hinge: high-rep hard set tip (' + (tip && tip.text) + ')');
ok(tip && tip.w === 100 && tip.r === 6, 'hinge: keeps weight, two fewer reps');
const eRdl = ex({name: 'RDL', last: [{w: 90, r: 12}, {w: 90, r: 12}]});
eRdl.done = [{w: 90, r: 12, t: 1}];
tip = G.coachTip(eRdl, 0, 9);
ok(tip && /on RDL/.test(tip.text), 'hinge: RDL named');
// easy high-rep hinge: no caution tip
const eEasy = ex({name: DL, last: [{w: 100, r: 8}, {w: 100, r: 8}]});
eEasy.done = [{w: 100, r: 10, t: 1}];
tip = G.coachTip(eEasy, 0, 6);
ok(!(tip && /keep the rest at 3/.test(tip.text)), 'hinge: quiet at 3 in reserve');

/* ---------- 3. setCheck: off-plan jump ---------- */
const exJ = {name: BENCH, recent: {e1rm: 100, top: 80}, done: []};
ok(!!G.setCheck(exJ, {w: 95, r: 5}, 0), 'jump: 110.8 vs 100 compound -> warning');
ok(!G.setCheck(exJ, {w: 85, r: 5}, 0), 'jump: 99.2 vs 100 -> quiet');
ok(!G.setCheck(exJ, {w: 82.5, r: 2}, 0), 'jump: +2.5 kg cap blocks tiny absolute jump');
const exIso = {name: 'Lateral Raise (Dumbbell)', recent: {e1rm: 20, top: 10}, done: []};
ok(!!G.setCheck(exIso, {w: 17.5, r: 10}, 0), 'jump: isolation >5% -> warning');
ok(!G.setCheck(exIso, {w: 10.5, r: 8}, 0), 'jump: isolation within 5% -> quiet');

/* ---------- 4. setCheck: short rest ---------- */
const NOW = 1000000000;
function exR(over) {
  return Object.assign({name: BENCH, recent: {e1rm: 0, top: 0},
    done: [{w: 60, r: 5, t: NOW - 45000}]}, over || {});
}
let w = G.setCheck(exR(), {w: 62.5, r: 5}, NOW);
ok(w && w.kind === 'rest' && /Only 0:45 of 2:00 rest/.test(w.text) && /2.5 kg heavier/.test(w.text),
  'rest: heavy compound under 2:00 & heavier (' + (w && w.text) + ')');
ok(!G.setCheck(exR(), {w: 62.5, r: 5}, NOW + 80000), 'rest: 2:05 rest -> quiet');
ok(!G.setCheck(exR(), {w: 60, r: 5}, NOW), 'rest: same weight and reps -> quiet');
w = G.setCheck(exR(), {w: 60, r: 7}, NOW);
ok(w && /\+2 reps at the same weight/.test(w.text), 'rest: +2 reps at same weight (' + (w && w.text) + ')');
ok(!G.setCheck(exR(), {w: 57.5, r: 5}, NOW), 'rest: going lighter -> quiet');
// last set rated 9-10 and not going lighter
w = G.setCheck(exR({done: [{w: 60, r: 5, t: NOW - 30000, rpe: 9.5}]}), {w: 60, r: 5}, NOW);
ok(w && /last set was rated 4\/5/.test(w.text), 'rest: hard last set, RPE 9.5 shown on the 1-5 effort scale (' + (w && w.text) + ')');
// accessory / high-rep: 1:00 threshold
const exCurl = {name: 'Bicep Curl (Dumbbell)', recent: {e1rm: 0, top: 0}, done: [{w: 10, r: 12, t: NOW - 45000}]};
w = G.setCheck(exCurl, {w: 12.5, r: 12}, NOW);
ok(w && /Only 0:45 of 1:00 rest/.test(w.text), 'rest: accessory 1:00 threshold (' + (w && w.text) + ')');
ok(!G.setCheck(exCurl, {w: 12.5, r: 12}, NOW + 20000), 'rest: 1:05 -> quiet');
// supersets have no rest by design
ok(!G.setCheck(exR({ss: 'A'}), {w: 65, r: 5}, NOW), 'rest: superset skipped');
// skip if the last set was long ago (rest timer reset / next exercise)
ok(!G.setCheck(exR({done: [{w: 60, r: 5, t: NOW - 4000000}]}), {w: 62.5, r: 5}, NOW), 'rest: over an hour ago skipped');

/* ---------- 5. buildPlan: recent 8-week best + gap context ---------- */
const nowT = new Date(2026, 5, 1, 12).getTime();
function sess(dayOffset, sets) {
  const t = nowT - dayOffset * DAY;
  return {title: 'Upper', start: t, end: t + 3600000, exercises: {[BENCH]: sets}};
}
const plan = G.buildPlan({now: nowT, sessions: [
  sess(60, [{weight_kg: 80, reps: 5, set_type: 'normal'}, {weight_kg: 80, reps: 5, set_type: 'normal'}, {weight_kg: 80, reps: 5, set_type: 'normal'}]),
  sess(5, [{weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}])
], bodyweight: 80, sex: 'male'});
const pb = plan.exercises.filter(function (x) { return x.name === BENCH; })[0];
ok(pb && pb.recent, 'plan: recent field present');
eq(pb.recent.top, 70, 'plan: recent top = 10-week-old 80 excluded, 5-day-old 70 kept');
ok(pb.recent.e1rm > 88 && pb.recent.e1rm < 90, 'plan: recent e1rm from the 8 reps at 70');
// 50-day gap triggers the lighter start in buildPlan
const planGap = G.buildPlan({now: nowT, sessions: [sess(50, [{weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}])],
  bodyweight: 80, sex: 'male'});
const pg = planGap.exercises.filter(function (x) { return x.name === BENCH; })[0];
ok(/^after 7 weeks off/.test(pg.why), 'plan: 50-day gap adds why prefix (' + pg.why + ')');
// no now -> pure behaviour preserved
const planOld = G.buildPlan({sessions: G.normalizeSessions([sess(400, [{weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}, {weight_kg: 70, reps: 8, set_type: 'normal'}])]),
  bodyweight: 80, sex: 'male'});
ok(!/weeks off/.test(planOld.exercises.filter(function (x) { return x.name === BENCH; })[0].why), 'plan: no now -> no gap scaling');

/* ---------- 6. daily check-in (single questions vs own baseline) ---------- */
const log = {'2026-06-01':{energy:4,soreness:4},'2026-06-02':{energy:4,soreness:4},'2026-06-03':{energy:3,soreness:5}};
ok(!G.checkinState(log, '2026-06-04').off, 'checkin: no today -> not off');
ok(!G.checkinState({'2026-06-04':{energy:1,soreness:1}}, '2026-06-04').off, 'checkin: under 3 earlier days -> no baseline, not off');
let st = G.checkinState(Object.assign({}, log, {'2026-06-04':{energy:4,soreness:4}}), '2026-06-04');
ok(!st.off && st.baseEnergy === 4 && st.baseSoreness === 4, 'checkin: at baseline is not off');
st = G.checkinState(Object.assign({}, log, {'2026-06-04':{energy:2,soreness:4}}), '2026-06-04');
ok(st.off && st.energy === 2, 'checkin: energy a full point under baseline -> off');
st = G.checkinState(Object.assign({}, log, {'2026-06-04':{energy:4,soreness:3}}), '2026-06-04');
ok(st.off, 'checkin: soreness a full point under baseline -> off');
// low-readiness day: hard build-up set keeps weight and one fewer rep; easy push suppressed
const eOff = ex(); eOff.done = [{w: 80, r: 10, t: 1}];
tip = G.coachTip(eOff, 0, 8.5, {off: true});
ok(tip && /New rep range/.test(tip.text) && tip.r === 7, 'off day: eager build-up at 8.5, 3 fewer reps (' + (tip && tip.text) + ')');
const eOff2 = ex(); eOff2.done = [{w: 80, r: 8, t: 1}]; eOff2.last = [{w: 80, r: 8}, {w: 80, r: 8}];
tip = G.coachTip(eOff2, 0, 8, {off: true});
ok(tip && /Feeling off today/.test(tip.text) && tip.r === 7, 'off day: keep same weight, one fewer rep');
const eEasyOff = ex(); eEasyOff.done = [{w: 80, r: 8, t: 1}];
tip = G.coachTip(eEasyOff, 0, 6, {off: true});
ok(!(tip && /Felt easy/.test(tip.text || '')), 'off day: no push to go heavier');
// injured region: stricter build-up at 8 even without a same-day check-in
const eInj = ex({name: BENCH, muscles: {primary: ['chest'], secondary: []}});
eInj.done = [{w: 80, r: 8, t: 1}];
tip = G.coachTip(eInj, 0, 8, {injuries: ['chest']});
ok(tip && /Coming back on chest/.test(tip.text) && tip.r === 6, 'injured region: cautious tip (' + (tip && tip.text) + ')');
tip = G.coachTip(eInj, 0, 8, {injuries: ['knees']});
ok(!(tip && /Coming back on/.test(tip.text || '')), 'injured region: unrelated muscle stays quiet');

if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
console.log('LOADCHECK TESTS OK');
