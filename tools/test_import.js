// Import from another app (phase Z): every known export and a generic CSV turn into the right sessions, in kg,
// with names matched to Sollevo's library; duplicates are skipped; 1000 rows parse well under 2 s.
//   GYM_SRC=/path/to/static/gym node tools/test_import.js
const fs = require('fs'), path = require('path');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const FIX = path.join(__dirname, 'fixtures', 'import');
const w = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(w);
new Function('window', fs.readFileSync(path.join(SRC, 'importer.js'), 'utf8'))(w);
const G = w.GymCore, I = w.Importer;
G.setPresets(JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises);
let fails = 0;
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.log('FAIL ' + m + '\n  got  ' + JSON.stringify(a) + '\n  want ' + JSON.stringify(b)); } }
function ok(c, m) { if (!c) { fails++; console.log('FAIL ' + m); } }
const rd = f => I.read(fs.readFileSync(path.join(FIX, f), 'utf8'));
const sets = s => Object.keys(s.exercises).reduce((a, n) => a + s.exercises[n].length, 0);
const known = G.presets();

// Hevy / Sollevo's own CSV
let f = rd('hevy.csv'), S = I.sessions(f);
eq([f.format, f.needsUnit, f.unit], ['hevy', false, 'kg'], 'hevy detected, kg, no question');
eq(S.map(s => [s.title, s.date_str, Math.round((s.end - s.start) / 60000), sets(s)]), [['Push A', '2026-12-02', 65, 6], ['Legs', '2026-12-04', 50, 2]], 'hevy sessions');
eq(S[0].exercises['Bench Press (Barbell)'].map(x => [x.weight_kg, x.reps, x.set_type, x.rpe]), [[40, 10, 'warmup', null], [80, 8, 'normal', 8], [80, 7, 'failure', 10]], 'hevy sets, tags, RPE');
eq(S[1].exercises['Squat (Barbell)'][1].set_type, 'drop', 'hevy dropset -> drop');
eq(S[0].exercises.Plank[0].duration_seconds, 60, 'timed hold kept as seconds');
eq([S[0].exercises.Treadmill[0].distance_km, S[0].exercises.Treadmill[0].duration_seconds], [1.5, 600], 'cardio row kept');
eq(S[0].exNotes, {'Bench Press (Barbell)': 'Seat 3'}, 'exercise notes come along');
f = rd('hevy_lbs.csv'); S = I.sessions(f);
eq([f.unit, S[0].exercises['Bench Press (Barbell)'].map(x => x.weight_kg)], ['lb', [61.23, 102.06]], 'hevy in pounds -> kg');

// Strong (comma and semicolon), unit asked
for (const file of ['strong.csv', 'strong_semicolon.csv']) {
  f = rd(file); S = I.sessions(f, {unit: 'lb'});
  eq([f.format, f.needsUnit], ['strong', true], file + ': strong detected, unit asked');
  eq(S.map(s => [s.title, s.date_str, Math.round((s.end - s.start) / 60000), sets(s)]), [['Evening Workout', '2026-11-20', 65, 5], ['Morning Workout', '2026-11-22', 45, 2]], file + ': sessions + durations');
  eq(S[0].exercises['Bench Press (Barbell)'].map(x => [x.weight_kg, x.set_type]), [[43.09, 'warmup'], [61.23, 'normal'], [61.23, 'normal']], file + ': W = warm-up, lb -> kg');
  eq(S[1].exercises['Squat (Barbell)'][1].set_type, 'drop', file + ': D = drop');
  eq(S[0].exercises['Pull Up'][0].weight_kg, 0, file + ': bodyweight set');
}
eq(I.sessions(rd('strong.csv'), {unit: 'kg'})[0].exercises['Bench Press (Barbell)'][1].weight_kg, 135, 'strong in kg stays');

// FitNotes: a unit per row, one session per day
f = rd('fitnotes.csv'); S = I.sessions(f);
eq([f.format, f.needsUnit], ['fitnotes', false], 'fitnotes detected, unit from the rows');
eq(S.map(s => [s.date_str, sets(s)]), [['2026-10-01', 4], ['2026-10-03', 1]], 'fitnotes: a session per day');
eq(S[0].exercises['Barbell Squat'][0].weight_kg, 102.06, 'fitnotes lbs row -> kg');
let M = I.matchNames(['Flat Barbell Bench Press', 'Barbell Squat', 'Dumbbell Lateral Raise', 'Deadlift'], known);
eq(['Flat Barbell Bench Press', 'Barbell Squat', 'Dumbbell Lateral Raise', 'Deadlift'].map(n => M[n].to),
  ['Bench Press (Barbell)', 'Squat (Barbell)', 'Lateral Raise (Dumbbell)', 'Deadlift (Barbell)'], 'fitnotes names matched');

// JEFIT: the exercise log section, sets packed as 135x8
f = rd('jefit.csv'); S = I.sessions(f, {unit: 'lb'});
eq([f.format, f.needsUnit], ['jefit', true], 'jefit detected');
eq(S.map(s => [s.date_str, sets(s)]), [['2026-09-10', 5], ['2026-09-12', 1]], 'jefit sessions');
eq(S[0].exercises['Barbell Bench Press'].map(x => [x.weight_kg, x.reps]), [[61.23, 8], [61.23, 8], [65.77, 6]], 'jefit sets');
M = I.matchNames(['Barbell Bench Press', 'Cable Crossover'], known);
eq(M['Barbell Bench Press'].to, 'Bench Press (Barbell)', 'jefit bench matched');
ok(M['Cable Crossover'].guesses.indexOf('Cable Fly Crossovers') >= 0, 'cable crossover: the fly is among the guesses ' + JSON.stringify(M['Cable Crossover']));

// a CSV nobody knows: guessed mapping, day-first dates, an unknown exercise
f = rd('generic.csv');
eq(f.format, 'generic', 'generic file');
const mp = {date: 'When', exercise: 'Movement', weight: 'Kilos', reps: 'Count', notes: 'Comment'};
S = I.sessions(f, {mapping: mp, unit: 'kg'});
eq(S.map(s => [s.date_str, sets(s)]), [['2026-11-13', 3], ['2026-11-14', 1]], 'generic: 13/11 is day-first');
M = I.matchNames(['Bench Press', 'Squat', 'Zercher Carry Thing'], known);
eq([M['Bench Press'].to, M.Squat.to, M['Zercher Carry Thing'].to], ['Bench Press (Barbell)', 'Squat (Barbell)', null], 'plain names prefer the barbell; nonsense stays unmatched');
S = I.sessions(f, {mapping: mp, unit: 'kg', names: {'Bench Press': 'Bench Press (Barbell)'}});
ok(S[0].exercises['Bench Press (Barbell)'] && S[0].exercises['Zercher Carry Thing'], 'chosen names are applied, own names kept');

// duplicates: the same start minute + title, or the same day with the same sets
const hevy = I.sessions(rd('hevy.csv'));
let d = I.dedupe(hevy, []);
eq([d.fresh.length, d.dupes], [2, 0], 'nothing to skip on a fresh phone');
d = I.dedupe(hevy, [Object.assign({}, hevy[0], {title: 'Push A'})]);
eq([d.fresh.length, d.dupes], [1, 1], 'same start + title is skipped');
d = I.dedupe(hevy, [{title: 'Renamed', start: hevy[1].start + 3600e3, date_str: hevy[1].date_str, exercises: hevy[1].exercises}]);
eq([d.fresh.length, d.dupes], [1, 1], 'same day + same sets is skipped even if renamed');
d = I.dedupe(hevy.concat(hevy), []);
eq([d.fresh.length, d.dupes], [2, 2], 'a file with the same workout twice imports it once');

// the imported shape is one Sollevo already reads: normalise, CSV out, history
const norm = G.normalizeSessions(hevy);
eq(norm.map(s => s.total_sets), [6, 2], 'imported sessions normalise');
ok(G.csv(hevy).indexOf('Seat 3') > 0, 'imported notes go back out in the CSV');

// 1000+ rows, timed
let big = '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"\n';
for (let i = 0; i < 1200; i++) {
  const day = new Date(2024, 0, 1 + Math.floor(i / 12)), dd = String(day.getDate()).padStart(2, '0');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][day.getMonth()];
  big += `"W","${dd} ${mon} ${day.getFullYear()}, 18:00","${dd} ${mon} ${day.getFullYear()}, 19:00","","Bench Press (Barbell)","","",${i % 12},"normal",${60 + i % 7},8,"","",""\n`;
}
const t0 = Date.now();
f = I.read(big); S = I.sessions(f); d = I.dedupe(S, []);
const ms = Date.now() - t0;
eq([S.length, d.fresh.length], [100, 100], '1200 rows -> 100 workouts');
ok(ms < 2000, '1200 rows in under 2 s, took ' + ms + ' ms');

if (fails) { console.log('IMPORT TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('IMPORT TESTS OK (1200 rows in ' + ms + ' ms)');
