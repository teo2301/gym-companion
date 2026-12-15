// Changing sets during a live workout: op add_set (one more set than planned, from the phone or the watch),
// op drop_set (take back a planned set not done yet) and op del_set (remove any logged set). gym_api._apply
// mirrors this (tools/test_addset.py).
//   GYM_SRC=/path/to/static/gym node tools/test_addset.js
const fs = require('fs'), path = require('path');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const w = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(w);
const G = w.GymCore;
let fails = 0;
function check(c, m) { if (!c) { fails++; console.log('FAIL ' + m); } }

const ex = (name, sets, extra) => Object.assign({name: name, rest: 90, done: [], warm_done: [],
  target: Array.from({length: sets}, () => ({w: 60, r: 8}))}, extra || {});
function run(exs, ops) {
  let st = G.applyOp({version: 0, session: null}, {op: 'start', sid: 't', routine: 'T', t: 1000, exercises: exs});
  ops.forEach(o => { st = G.applyOp(st, Object.assign({t: 2000}, o)); });
  return st.session;
}
const log = (i, w, r, t) => ({op: 'log', ex: i, w: w, r: r, t: t});

// the everyday case: 3 planned sets done, the workout has moved on, one more of the first exercise
let s = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), log(0, 62.5, 8, 3000), log(0, 62.5, 7, 4000)]);
check(s.current === 1 && s.rest_until === 4000 + 90000, 'after the last planned set the workout moves on, resting');
s = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), log(0, 62.5, 8, 3000), log(0, 62.5, 7, 4000), {op: 'add_set', ex: 0, t: 5000}]);
check(s.exercises[0].target.length === 4, 'add_set: 4 sets planned now');
check(JSON.stringify(s.exercises[0].target[3]) === JSON.stringify({w: 62.5, r: 7}), 'the new set copies the last one done: ' + JSON.stringify(s.exercises[0].target[3]));
check(s.current === 0, 'add_set brings the exercise back up');
check(s.rest_until === 4000 + 90000, 'the rest keeps running');
check(G.planSet(s.exercises[0]).w === 62.5, 'the steppers start at the copied weight');
// log it: done, and the workout moves on again
s = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), log(0, 60, 8, 4000), {op: 'add_set', ex: 0}, log(0, 60, 6, 6000)]);
check(s.exercises[0].done.length === 4 && s.current === 1, 'the extra set is logged and the workout moves on');

// before any set: a copy of the last planned set, and the plan grows by one
s = run([ex('Bench', 3), ex('Row', 2)], [{op: 'add_set', ex: 1}]);
check(s.exercises[1].target.length === 3 && s.current === 1, 'add_set on a not-started exercise: 3 planned, it is current');

// sets already logged past the plan (phone: Log set on a finished exercise) count before the new one
s = run([ex('Bench', 2)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), log(0, 60, 8, 4000), {op: 'add_set', ex: 0}]);
check(s.exercises[0].target.length === 4, 'logged past the plan: 3 done -> 4 planned, got ' + s.exercises[0].target.length);

// timed holds copy the seconds, cardio never gets sets
s = run([ex('Plank', 2, {target: [{w: 0, r: 0, sec: 45}, {w: 0, r: 0, sec: 45}]})], [{op: 'log', ex: 0, w: 0, r: 0, sec: 50}, {op: 'add_set', ex: 0}]);
check(s.exercises[0].target[2].sec === 45, 'timed: copies the planned hold');
s = run([ex('Plank', 1, {target: [{w: 0, r: 0, sec: 45}]})], [{op: 'log', ex: 0, w: 0, r: 0, sec: 50}, {op: 'add_set', ex: 0}]);
check(s.exercises[0].target[1].sec === 50 && s.exercises[0].target[1].r === 0, 'timed: copies the hold just done');
s = run([{name: 'Treadmill', cardio: true, done: []}], [{op: 'add_set', ex: 0}]);
check(!s.exercises[0].target, 'cardio: add_set does nothing');

// a cap, and bad indexes
let ops = []; for (let k = 0; k < 30; k++) ops.push({op: 'add_set', ex: 0});
check(run([ex('Bench', 3)], ops).exercises[0].target.length === 20, 'add_set stops at 20 sets');
s = run([ex('Bench', 3)], [{op: 'add_set', ex: 5}, {op: 'add_set', ex: -1}]);
check(s.exercises[0].target.length === 3, 'a bad index changes nothing');
s = run([ex('Bench', 3)], [{op: 'add_set'}]);
check(s.exercises[0].target.length === 4, 'no index: the current exercise');

// drop_set: a planned set not done yet goes; never below one; never a done set
s = run([ex('Bench', 3)], [{op: 'drop_set', ex: 0}]);
check(s.exercises[0].target.length === 2, 'drop_set: 3 -> 2');
s = run([ex('Bench', 1)], [{op: 'drop_set', ex: 0}]);
check(s.exercises[0].target.length === 1, 'drop_set: never below one set');
s = run([ex('Bench', 2)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), {op: 'drop_set', ex: 0}]);
check(s.exercises[0].target.length === 2, 'drop_set: a done set stays planned');
// mis-tap: add then drop is the same as nothing
const a = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000)]);
const b = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), {op: 'add_set', ex: 0}, {op: 'drop_set', ex: 0}]);
check(JSON.stringify(a) === JSON.stringify(b), 'add_set then drop_set undoes it');
// dropping the last open set of the current exercise moves on like logging it would
s = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), {op: 'drop_set', ex: 0}]);
check(s.exercises[0].target.length === 2 && s.current === 1, 'drop_set completing the exercise moves on, current ' + s.current);
s = run([ex('Bench', 3), ex('Row', 3)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), {op: 'select', ex: 1}, {op: 'drop_set', ex: 0}]);
check(s.current === 1, 'drop_set on another exercise leaves current alone');

// del_set: any logged set goes (not only the last); later PR flags are checked again without it
const best = {e1rm: 110, max_w: 100, reps: {}};
const three = [log(0, 100, 5, 2000), log(0, 102.5, 5, 3000), log(0, 102.5, 4, 4000)];
s = run([ex('Squat', 3, {best: best})], three.concat([{op: 'del_set', ex: 0, i: 1}]));
check(s.exercises[0].done.length === 2 && s.exercises[0].done[1].r === 4, 'del_set removes the middle set');
const never = run([ex('Squat', 3, {best: best})], [three[0], three[2]]);
check(JSON.stringify(s.exercises[0].done.map(d => d.pr)) === JSON.stringify(never.exercises[0].done.map(d => d.pr)),
  'PR flags as if the set was never logged: ' + JSON.stringify(s.exercises[0].done.map(d => d.pr)) + ' vs ' + JSON.stringify(never.exercises[0].done.map(d => d.pr)));
check(run([ex('Squat', 3, {best: best})], three).exercises[0].done[2].pr !== s.exercises[0].done[1].pr, 'the check is not vacuous: the flag changed');
check(s.current === 0 && s.exercises[0].target.length === 3, 'del_set leaves current and the plan alone');
s = run([ex('Squat', 2)], [log(0, 100, 5, 2000), {op: 'del_set', ex: 0, i: 3}, {op: 'del_set', ex: 0, i: -1}]);
check(s.exercises[0].done.length === 1, 'del_set: a bad index changes nothing');
s = run([ex('Plank', 2, {target: [{w: 0, r: 0, sec: 45}, {w: 0, r: 0, sec: 45}]})],
  [{op: 'log', ex: 0, w: 0, r: 0, sec: 40}, {op: 'log', ex: 0, w: 0, r: 0, sec: 50}, {op: 'del_set', ex: 0, i: 0}]);
check(s.exercises[0].done.length === 1 && s.exercises[0].done[0].sec === 50 && s.exercises[0].done[0].pr === null, 'del_set on a timed hold');

// summary / progress count the extra set
s = run([ex('Bench', 1)], [log(0, 100, 5, 2000), {op: 'add_set', ex: 0}, log(0, 100, 5, 3000), {op: 'finish', t: 4000}]);
check(s.summary.sets === 2 && s.summary.volume === 1000, 'summary counts the extra set: ' + JSON.stringify(s.summary));

if (fails) { console.log('ADDSET TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('ADDSET TESTS OK');
