// Exercise notes (phase W), the device side: a live workout's "just today" note survives finishing, an edit
// (exNotes) and the CSV; History shows it and the next plan carries it once as last_note.
//   GYM_SRC=/path/to/static/gym node tools/test_notes.js
const fs = require('fs'), path = require('path');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const w = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(w);
const G = w.GymCore;
let fails = 0;
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.log('FAIL ' + m + '\n  got  ' + JSON.stringify(a) + '\n  want ' + JSON.stringify(b)); } }

const T = Date.UTC(2026, 11, 1, 18);
const live = {id: 'a', routine: 'Push', started: T, ended: T + 3600e3, finished: true, exercises: [
  {name: 'Bench Press (Barbell)', session_note: '  shoulder   clicky ', done: [{w: 60, r: 8, t: T + 60e3}]},
  {name: 'Lateral Raise (Dumbbell)', done: [{w: 10, r: 12, t: T + 120e3}]},
  {name: 'Treadmill', cardio: true, session_note: 'ignored', done: [{w: 0, r: 0, sec: 600, km: 1.5, kmh: 9, kcal: 80, mode: 'run'}]}]};
const edited = {id: 'b', title: 'Push', start: T + 7 * 864e5, end: T + 7 * 864e5 + 3600e3, date_str: '2026-12-08',
  exercises: {'Bench Press (Barbell)': [{weight_kg: 62.5, reps: 8}]}, exNotes: {'Bench Press (Barbell)': 'felt strong', Squat: 'no sets'}};

const n = G.normalizeSession(live);
eq(n.notes, {'Bench Press (Barbell)': 'shoulder clicky'}, 'live notes: cleaned, none for cardio or empty');
eq(G.normalizeSession(edited).notes, {'Bench Press (Barbell)': 'felt strong', Squat: 'no sets'}, 'edited notes come from exNotes');

const rows = G.csvRows(live);
eq(rows.filter(r => r.exercise_title === 'Bench Press (Barbell)').map(r => r.exercise_notes), ['shoulder clicky'], 'CSV: strength row carries the note');
eq(rows.filter(r => r.exercise_title === 'Lateral Raise (Dumbbell)').map(r => r.exercise_notes), [''], 'CSV: no note, empty cell');
eq(/^mode=run/.test(rows.filter(r => r.exercise_title === 'Treadmill')[0].exercise_notes), true, 'CSV: cardio keeps mode=...');
eq(G.csvRows(edited).map(r => r.exercise_notes), ['felt strong'], 'CSV: an edited workout writes its note');

const h = G.history('Bench Press (Barbell)', {sessions: [live, edited]});
eq(h.sessions.map(s => s.note), ['shoulder clicky', 'felt strong'], 'History: each session with its note');

const plan = G.buildPlan({sessions: [edited, live], routines: {templates: {Push: ['Bench Press (Barbell)', 'Lateral Raise (Dumbbell)']}}});
const ex = plan.exercises.filter(e => e.name === 'Bench Press (Barbell)')[0];
eq(ex.last_note, 'felt strong', 'Plan: the latest session\'s note becomes last_note');
eq(plan.exercises.filter(e => e.name === 'Lateral Raise (Dumbbell)')[0].last_note, '', 'Plan: no note, nothing to show');

// the op: snote sets, clears with empty text, and is ignored on cardio
let st = {version: 0, session: null};
st = G.applyOp(st, {op: 'start', id: 's', routine: 'X', t: T, exercises: [{name: 'Squat (Barbell)', target: [{w: 100, r: 5}], done: []}, {name: 'Treadmill', cardio: true, done: []}]}, {plan: null});
st = G.applyOp(st, {op: 'snote', ex: 0, text: 'belt on', t: T + 1}, {plan: null});
st = G.applyOp(st, {op: 'snote', ex: 1, text: 'x', t: T + 2}, {plan: null});
eq([st.session.exercises[0].session_note, st.session.exercises[1].session_note], ['belt on', undefined], 'snote on strength only');
st = G.applyOp(st, {op: 'snote', ex: 0, text: '   ', t: T + 3}, {plan: null});
eq(st.session.exercises[0].session_note, '', 'an empty note clears it');

if (fails) { console.log('NOTES TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('NOTES TESTS OK');
