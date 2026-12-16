#!/usr/bin/env node
/* Workout effectiveness card (cardio.js analyze): the "Next time" advice must know the week.
 *
 *   node tools/test_cardio.js        -> "CARDIO TESTS OK"
 *   GYM_SRC=/path/to/static/gym node tools/test_cardio.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {esc: function (t) { return String(t == null ? '' : t); }, MN: {quads: 'Quads', glutes: 'Glutes', hamstrings: 'Hamstrings', abs: 'Abs', obliques: 'Obliques', lower_back: 'Lower back'}};
win.document = global.document = {getElementById: function () { return null; }, createElement: function () { return {style: {}}; }, head: {appendChild: function () {}}};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'cardio.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const Cardio = win.Cardio;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log('FAIL ' + msg + '\n     got  ' + JSON.stringify(got) + '\n     want ' + JSON.stringify(want)); }
}
function has(txt, needle) { return String(txt || '').toLowerCase().indexOf(needle.toLowerCase()) >= 0; }

const S = function (w, r) { return {w: w, r: r, type: 'normal'}; };
function abs18() {
  return {exercises: [
    {name: 'Cable Crunch', sets: [S(30, 15), S(30, 15), S(30, 15)]},
    {name: 'Hanging Leg Raise', sets: [S(0, 12), S(0, 12), S(0, 12)]},
    {name: 'Plank', sets: [{w: 0, r: 0, sec: 60, type: 'normal'}, {w: 0, r: 0, sec: 60, type: 'normal'}, {w: 0, r: 0, sec: 60, type: 'normal'}]},
    {name: 'Russian Twist', sets: [S(10, 20), S(10, 20), S(10, 20)]},
    {name: 'Pallof Press', sets: [S(15, 12), S(15, 12), S(15, 12)]},
    {name: 'Dead Bug', sets: [S(0, 10), S(0, 10), S(0, 10)]}
  ], minutes: 45, prs: []};
}

/* legs were trained two days ago: never tell the person to include a leg exercise */
const withLegs = Cardio.analyze(abs18(), {bodyweight: 80, weekAvg: 2, week: {
  quads: {sets: 6, days_since: 2}, glutes: {sets: 4, days_since: 2}, hamstrings: {sets: 3, days_since: 2},
  abs: {sets: 9, days_since: 0}, obliques: {sets: 6, days_since: 0}}});
ok(!has(withLegs.next, 'include a leg exercise'), 'a leg day earlier in the week stops the leg suggestion');
ok(has(withLegs.next, 'legs were trained 2 days ago'), 'the advice names the leg day instead: ' + withLegs.next);
ok(withLegs.sets === 18, 'a timed hold counts as one of the working sets (18, not 15)');
ok(withLegs.score === 68 && withLegs.label === 'Solid', 'a 68 is Solid, not Strong: ' + withLegs.score + ' ' + withLegs.label);

/* the score bands: 60 solid, 70 strong, 80 a tier above, 90 excellent */
eq(Cardio.grade(59), 'Light', '59 is Light');
eq(Cardio.grade(60), 'Solid', '60 is Solid');
eq(Cardio.grade(69), 'Solid', '69 is Solid');
eq(Cardio.grade(70), 'Strong', '70 is Strong');
eq(Cardio.grade(79), 'Strong', '79 is Strong');
eq(Cardio.grade(80), 'Very strong', '80 is the tier above Strong');
eq(Cardio.grade(89), 'Very strong', '89 is Very strong');
eq(Cardio.grade(90), 'Excellent', '90 is Excellent');
eq(Cardio.grade(100), 'Excellent', '100 is Excellent');
ok(has(withLegs.benefits.join(' '), '18 working sets'), 'the benefits line counts the hold too');

/* no leg day in the week: the suggestion is still right */
const noLegs = Cardio.analyze(abs18(), {bodyweight: 80, weekAvg: 2, week: {
  abs: {sets: 9, days_since: 0}, obliques: {sets: 6, days_since: 0}}});
ok(has(noLegs.next, 'include a leg exercise'), 'with no leg day, the leg suggestion stays');

/* legs in this workout: say so plainly, do not tell them to add another */
const legsToday = Cardio.analyze({exercises: [{name: 'Squat (Barbell)', sets: [S(100, 8), S(100, 8), S(100, 8)]},
  {name: 'Leg Press Horizontal (Machine)', sets: [S(140, 10), S(140, 10), S(140, 10)]},
  {name: 'Romanian Deadlift (Barbell)', sets: [S(80, 10), S(80, 10), S(80, 10)]},
  {name: 'Standing Calf Raise (Barbell)', sets: [S(60, 15), S(60, 15), S(60, 15)]}], minutes: 50, prs: []},
  {bodyweight: 80, weekAvg: 2, week: null});
ok(has(legsToday.next, 'legs are in today'), 'legs in the session are acknowledged, not repeated');
ok(!has(legsToday.next, 'include a leg'), 'no contradicting leg advice when the session has legs');

/* a leg day 8 days ago is not "this week": the plan body map only holds 7 days anyway */
const old = Cardio.analyze(abs18(), {bodyweight: 80, weekAvg: 2, week: {
  quads: {sets: 0, days_since: 8}, abs: {sets: 9, days_since: 0}}});
ok(has(old.next, 'include a leg exercise'), 'a zero-set muscle with an old day is not counted as trained');

/* incline walk: a dedicated treadmill walk mode, with the incline raising the calorie estimate */
eq(Cardio.labels('Incline Walk (Treadmill)').walk, 'Walk', 'a treadmill has a Walk pace');
eq(Cardio.defaultMode('Incline Walk (Treadmill)'), 'walk', 'an incline walk starts on Walk, not Run');
eq(Cardio.defaultInc('Incline Walk (Treadmill)'), 5, 'an incline walk starts at a 5% incline');
const flat = Cardio.met('Treadmill', 'walk', 5, 0);
const hill = Cardio.met('Treadmill', 'walk', 5, 10);
ok(flat > 3 && flat < 4.5, 'flat 5 km/h walking is about 3.5 MET: ' + flat);
ok(hill > flat * 1.8, 'a 10% incline clearly raises the MET: ' + hill);
ok(Cardio.kcal('Treadmill', 'walk', 5, 1800, 80, 10) > Cardio.kcal('Treadmill', 'walk', 5, 1800, 80, 0),
  'an incline walk burns more than the same walk flat');
eq(win.GymCore.cardioEntry({mode: 'walk', inc: 7.5, sec: 600, km: 0.83, kmh: 5}, 0).inc, 7.5,
  'a logged walk keeps its incline (gymcore.cardioEntry)');
ok(has(win.GymCore.cardioNotes({mode: 'walk', kmh: 5, kcal: 90, inc: 7.5}), 'incline=7.5%'),
  'the CSV note keeps the incline: ' + win.GymCore.cardioNotes({mode: 'walk', kmh: 5, kcal: 90, inc: 7.5}));

console.log(fails ? 'CARDIO TESTS FAILED (' + fails + ')' : 'CARDIO TESTS OK');
process.exit(fails ? 1 : 0);
