// Save as you go: GymCore.staleLive decides when a workout left open is finished for the person, and the
// finish op then ends it at the last set (+1 min) in the stored session, not when the app was reopened.
//   GYM_SRC=/path/to/static/gym node tools/test_autosave.js
const fs = require('fs'), path = require('path');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const w = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(w);
const G = w.GymCore;
let fails = 0;
function check(c, m) { if (!c) { fails++; console.log('FAIL ' + m); } }

const H = 3600e3, T0 = Date.UTC(2026, 11, 14, 18, 0);   // 18:00 start
const ex = (done) => ({name: 'Bench Press (Barbell)', target: [{w: 60, r: 8}], done: done});
const sess = (exs, extra) => Object.assign({id: 's1', routine: 'Push', started: T0, exercises: exs, current: 0, finished: false}, extra || {});

check(G.staleLive(null, T0) === null, 'no workout -> nothing');
check(G.staleLive(sess([ex([])], {finished: true}), T0 + 10 * H) === null, 'a finished workout is left alone');
const going = sess([ex([{w: 60, r: 8, t: T0 + 50 * 60e3}])]);
check(G.staleLive(going, T0 + 2 * H) === null, '70 min after the last set it is still going');
const st = G.staleLive(going, T0 + 15 * H);
check(st && st.sets === 1 && st.last === T0 + 50 * 60e3 && st.end === T0 + 51 * 60e3, 'next morning: ends 1 min after the last set ' + JSON.stringify(st));
check(G.staleLive(going, T0 + 50 * 60e3 + G.STALE_MS - 1) === null && G.staleLive(going, T0 + 50 * 60e3 + G.STALE_MS) !== null, 'the 3 h edge');
const empty = G.staleLive(sess([ex([])]), T0 + 4 * H);
check(empty && empty.sets === 0, 'an empty workout left open is reported with 0 sets');
check(G.staleLive(sess([ex([])]), T0 + 2 * H) === null, 'an empty workout started 2 h ago is still going');
const cardio = sess([{name: 'Treadmill', cardio: true, done: [], timer: {run_since: T0 + 2.5 * H, acc: 0}}]);
check(G.staleLive(cardio, T0 + 4 * H) === null, 'a cardio timer started 1.5 h ago counts as activity');
const latest = sess([ex([{w: 60, r: 8, t: T0 + 10 * 60e3}]), ex([{w: 30, r: 10, t: T0 + 40 * 60e3}, {w: 30, r: 10, t: T0 + 45 * 60e3}])]);
check(G.staleLive(latest, T0 + 9 * H).last === T0 + 45 * 60e3, 'the latest set across exercises wins');

// the finish op honours the end time it is given: duration and date come out right
let state = {version: 1, session: going};
state = G.applyOp(state, {op: 'finish', id: 'f', t: st.end}, {plan: null});
check(state.session.finished && state.session.ended === st.end, 'finish ends at the given time');
check(state.session.summary && state.session.summary.minutes === 51, '51 min workout, got ' + (state.session.summary || {}).minutes);
state = G.applyOp(state, {op: 'close', id: 'c', t: st.end}, {plan: null});
check(state.session === null, 'close clears it after saving');

if (fails) { console.log('AUTOSAVE TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('AUTOSAVE TESTS OK');
