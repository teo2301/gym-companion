/* Sollevo - shared data/engine layer (plain ES5, no dependencies).
 * Port of gym_progress.py / gym_api.py / gym_muscles.py + coaching.py standards.
 * Works on a phone with no server: all inputs are plain objects/arrays.
 */
(function (global) {
'use strict';

/* ---------- canonical constants ---------- */

var LEVELS = ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'];

var MUSCLES = {
  chest: 'Chest', front_delts: 'Front delts', side_delts: 'Side delts', rear_delts: 'Rear delts',
  biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms', abs: 'Abs', obliques: 'Obliques',
  traps: 'Traps', upper_back: 'Upper back', lats: 'Lats', lower_back: 'Lower back',
  glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', adductors: 'Adductors', calves: 'Calves'
};

// Official male 18-39 bodyweight standards (coaching.py).
var STRENGTH_STANDARDS = {
  'Bench Press (Barbell)': [0.50, 0.75, 1.00, 1.50, 2.00],
  'Squat (Barbell)': [0.75, 1.25, 1.50, 2.25, 2.75],
  'Deadlift (Barbell)': [1.00, 1.50, 2.00, 2.50, 3.00],
  'Romanian Deadlift (Barbell)': [0.75, 1.20, 1.60, 2.10, 2.60],
  'Overhead Press (Barbell)': [0.35, 0.55, 0.75, 1.00, 1.25],
  'Bent Over Row (Barbell)': [0.50, 0.75, 1.00, 1.35, 1.75],
  'Bench Press - Close Grip (Barbell)': [0.40, 0.65, 0.90, 1.30, 1.70]
};
// Logged weight is the ADDED plate; the rating uses total (bodyweight + plate).
var BODYWEIGHT_LOADED = {
  'Pull Up (Weighted)': [1.00, 1.20, 1.45, 1.75, 2.10],
  'Chin Up': [1.00, 1.20, 1.45, 1.75, 2.10]
};
// Approximate standards for the dumbbell/machine/cable lifts (gym_progress.py).
var APPROX = {
  'Bench Press (Dumbbell)': [0.20, 0.30, 0.42, 0.58, 0.75],
  'Incline Bench Press (Dumbbell)': [0.18, 0.27, 0.38, 0.52, 0.68],
  'Shoulder Press (Dumbbell)': [0.13, 0.22, 0.32, 0.45, 0.60],
  'Lateral Raise (Dumbbell)': [0.05, 0.09, 0.14, 0.20, 0.27],
  'Rear Delt Reverse Fly (Dumbbell)': [0.04, 0.08, 0.12, 0.18, 0.25],
  'Face Pull': [0.20, 0.33, 0.48, 0.66, 0.85],
  'Bicep Curl (Dumbbell)': [0.10, 0.16, 0.24, 0.33, 0.43],
  'Hammer Curl (Dumbbell)': [0.11, 0.18, 0.26, 0.36, 0.46],
  'Preacher Curl (Dumbbell)': [0.08, 0.13, 0.20, 0.28, 0.37],
  'Triceps Pushdown': [0.25, 0.42, 0.62, 0.85, 1.10],
  'Triceps Rope Pushdown': [0.22, 0.38, 0.56, 0.78, 1.00],
  'Lat Pulldown - Close Grip (Cable)': [0.50, 0.75, 1.00, 1.30, 1.60],
  'Iso-Lateral Row (Machine)': [0.40, 0.70, 1.00, 1.40, 1.80],
  'Seated Cable Row - Bar Grip': [0.45, 0.70, 1.00, 1.35, 1.70],
  'Leg Extension (Machine)': [0.50, 0.80, 1.15, 1.60, 2.05],
  'Lying Leg Curl (Machine)': [0.30, 0.50, 0.75, 1.00, 1.30],
  'Leg Press Horizontal (Machine)': [1.00, 1.70, 2.50, 3.40, 4.30],
  'Bulgarian Split Squat (Dumbbell)': [0.12, 0.25, 0.40, 0.58, 0.78],
  'Seated Calf Raise': [0.50, 0.90, 1.35, 1.85, 2.40],
  'Shrug (Barbell)': [0.75, 1.05, 1.45, 1.95, 2.45]
};

/* ExRx women 18-39 absolute kg benchmarks (Beginner/Novice/Intermediate/Advanced/Elite).
 * Checked row by row (all 24 values, 4 lifts x 6 bodyweights) against exrx.net/Testing/WeightLifting/{Bench,Squat,Deadlift,Press}StandardsKg,
 * "Adult Women", Ages 18-39, on 2026-11-28: exact match. The 100 kg row is ExRx's "90+" row. Odd-looking rows (e.g. deadlift at 44 kg)
 * are ExRx's own values. Rows are interpolated by bodyweight.
 * These are rough population benchmarks, not predictions or medical advice. */
var FEMALE_ABS = [
  {bw:44, bench:[22.5,30,35,42.5,52.5], squat:[20,37.5,45,60,75], deadlift:[25,47.5,50,80,105], press:[15,17.5,22.5,30,40]},
  {bw:52, bench:[27.5,35,37.5,50,62.5], squat:[25,45,52.5,67.5,87.5], deadlift:[30,55,62.5,90,115], press:[17.5,22.5,27.5,35,45]},
  {bw:60, bench:[32.5,40,42.5,57.5,67.5], squat:[27.5,50,60,77.5,95], deadlift:[35,62.5,72.5,100,125], press:[17.5,25,30,40,50]},
  {bw:75, bench:[37.5,42.5,52.5,65,85], squat:[32.5,57.5,67.5,90,115], deadlift:[40,72.5,85,117.5,145], press:[22.5,30,35,47.5,62.5]},
  {bw:90, bench:[40,52.5,60,75,95], squat:[37.5,67.5,80,105,132.5], deadlift:[45,87.5,97.5,130,160], press:[25,35,40,52.5,67.5]},
  {bw:100, bench:[42.5,55,62.5,80,100], squat:[40,72.5,85,110,137.5], deadlift:[50,90,105,137.5,165], press:[27.5,37.5,42.5,57.5,72.5]}
];
var FEMALE_KEYS = {
  'Bench Press (Barbell)': 'bench', 'Squat (Barbell)': 'squat', 'Deadlift (Barbell)': 'deadlift',
  'Overhead Press (Barbell)': 'press'
};
// Variants keep their own men's row and take the women/men gap of the main lift they derive from.
var FEMALE_RELATED = {'Romanian Deadlift (Barbell)': 'deadlift', 'Bench Press - Close Grip (Barbell)': 'bench'};
// The women's table only spans these bodyweights; outside it the RATIO to bodyweight is held steady
// (holding the absolute kg steady made light lifters' bars too high and heavy lifters' too low).
var FEMALE_BW_MIN = 44, FEMALE_BW_MAX = 100;
var MALE_KEYS = {bench: 'Bench Press (Barbell)', squat: 'Squat (Barbell)',
  deadlift: 'Deadlift (Barbell)', press: 'Overhead Press (Barbell)'};
// The four main barbell lifts, in the order the standards use them (phase S: the trophy wall's 1RM tiles).
var MAIN_LIFTS = [MALE_KEYS.bench, MALE_KEYS.squat, MALE_KEYS.deadlift, MALE_KEYS.press];

var MUSCLE_LIFTS = {
  chest: ['Bench Press (Barbell)', 'Bench Press (Dumbbell)', 'Incline Bench Press (Dumbbell)'],
  front_delts: ['Overhead Press (Barbell)', 'Shoulder Press (Dumbbell)'],
  side_delts: ['Lateral Raise (Dumbbell)'],
  rear_delts: ['Rear Delt Reverse Fly (Dumbbell)', 'Face Pull'],
  triceps: ['Bench Press - Close Grip (Barbell)', 'Triceps Pushdown', 'Triceps Rope Pushdown'],
  biceps: ['Bicep Curl (Dumbbell)', 'Hammer Curl (Dumbbell)', 'Preacher Curl (Dumbbell)', 'Chin Up'],
  lats: ['Pull Up (Weighted)', 'Chin Up', 'Lat Pulldown - Close Grip (Cable)'],
  upper_back: ['Bent Over Row (Barbell)', 'Iso-Lateral Row (Machine)', 'Seated Cable Row - Bar Grip'],
  traps: ['Shrug (Barbell)', 'Bent Over Row (Barbell)'],
  lower_back: ['Romanian Deadlift (Barbell)', 'Deadlift (Barbell)'],
  quads: ['Squat (Barbell)', 'Leg Press Horizontal (Machine)', 'Leg Extension (Machine)', 'Bulgarian Split Squat (Dumbbell)'],
  glutes: ['Squat (Barbell)', 'Romanian Deadlift (Barbell)', 'Bulgarian Split Squat (Dumbbell)'],
  hamstrings: ['Romanian Deadlift (Barbell)', 'Lying Leg Curl (Machine)'],
  calves: ['Seated Calf Raise']
};

var EXACT = {
  'Bench Press (Barbell)': [['chest'], ['front_delts', 'triceps']],
  'Bench Press (Dumbbell)': [['chest'], ['front_delts', 'triceps']],
  'Decline Bench Press (Barbell)': [['chest'], ['triceps', 'front_delts']],
  'Incline Bench Press (Dumbbell)': [['chest', 'front_delts'], ['triceps']],
  'Incline Bench Press (Smith Machine)': [['chest', 'front_delts'], ['triceps']],
  'Bench Press - Close Grip (Barbell)': [['triceps', 'chest'], ['front_delts']],
  'Smith Machine Close Grip Bench': [['triceps', 'chest'], ['front_delts']],
  'Butterfly (Pec Deck)': [['chest'], ['front_delts']],
  'Cable Fly Crossovers': [['chest'], ['front_delts']],
  'Push Up': [['chest'], ['triceps', 'front_delts', 'abs']],
  'Diamond Push Up': [['triceps', 'chest'], ['front_delts']],
  'Shoulder Press (Dumbbell)': [['front_delts'], ['side_delts', 'triceps']],
  'Overhead Press (Barbell)': [['front_delts'], ['side_delts', 'triceps', 'abs']],
  'Lateral Raise (Dumbbell)': [['side_delts'], ['traps']],
  'Rear Delt Reverse Fly (Dumbbell)': [['rear_delts'], ['upper_back']],
  'Rear Delt Reverse Fly (Machine)': [['rear_delts'], ['upper_back']],
  'Face Pull': [['rear_delts', 'upper_back'], ['traps', 'side_delts']],
  'Shrug (Barbell)': [['traps'], ['forearms']],
  'Bent Over Row (Barbell)': [['upper_back', 'lats'], ['rear_delts', 'biceps', 'lower_back']],
  'Iso-Lateral Row (Machine)': [['upper_back', 'lats'], ['rear_delts', 'biceps']],
  'Seated Cable Row - Bar Grip': [['upper_back', 'lats'], ['rear_delts', 'biceps']],
  'Low Cable Pulls': [['upper_back', 'lats'], ['biceps', 'rear_delts']],
  'Lat Pulldown - Close Grip (Cable)': [['lats'], ['biceps', 'upper_back']],
  'Pull Up': [['lats'], ['biceps', 'upper_back', 'forearms']],
  'Pull Up (Weighted)': [['lats'], ['biceps', 'upper_back', 'forearms']],
  'Chin Up': [['lats', 'biceps'], ['upper_back']],
  'Bicep Curl (Dumbbell)': [['biceps'], ['forearms']],
  'Bicep Curl (Barbell)': [['biceps'], ['forearms']],
  'Hammer Curl (Dumbbell)': [['biceps', 'forearms'], []],
  'Preacher Curl (Dumbbell)': [['biceps'], ['forearms']],
  'Behind the Back Curl (Cable)': [['biceps'], ['forearms']],
  'Skullcrusher (Dumbbell)': [['triceps'], []],
  'Triceps Pushdown': [['triceps'], []],
  'Triceps Rope Pushdown': [['triceps'], []],
  'Squat (Barbell)': [['quads', 'glutes'], ['adductors', 'lower_back', 'hamstrings']],
  'Leg Press Horizontal (Machine)': [['quads', 'glutes'], ['adductors']],
  'Bulgarian Split Squat (Dumbbell)': [['quads', 'glutes'], ['adductors', 'hamstrings']],
  'Lunge (Dumbbell)': [['quads', 'glutes'], ['adductors', 'hamstrings']],
  'Leg Extension (Machine)': [['quads'], []],
  'Leg Extension Plates': [['quads'], []],
  'Lying Leg Curl (Machine)': [['hamstrings'], ['calves']],
  'Romanian Deadlift (Barbell)': [['hamstrings', 'glutes'], ['lower_back', 'forearms', 'traps']],
  'Cable Pull Through': [['glutes', 'hamstrings'], ['lower_back']],
  'Seated Calf Raise': [['calves'], []],
  'Standing Calf Raise (Barbell)': [['calves'], []],
  'Calf Press (Machine)': [['calves'], []],
  'Calf Extension (Machine)': [['calves'], []],
  'Crunch': [['abs'], ['obliques']],
  'Crunch (Machine)': [['abs'], ['obliques']],
  'Plank': [['abs'], ['obliques', 'lower_back']]
};
var RULES = [
  ['close grip bench|dip', ['triceps', 'chest'], ['front_delts']],
  ['incline.*(press|bench)', ['chest', 'front_delts'], ['triceps']],
  ['bench|chest press|push ?up', ['chest'], ['front_delts', 'triceps']],
  ['fly|pec deck|crossover', ['chest'], ['front_delts']],
  ['lateral raise|upright row', ['side_delts'], ['traps']],
  ['rear delt|reverse fly|face pull', ['rear_delts'], ['upper_back']],
  ['shoulder press|overhead press|military|arnold', ['front_delts'], ['side_delts', 'triceps']],
  ['shrug', ['traps'], []],
  ['pulldown|pull ?up|chin ?up', ['lats'], ['biceps', 'upper_back']],
  ['row|cable pull', ['upper_back', 'lats'], ['rear_delts', 'biceps']],
  ['deadlift|good morning|hyperextension|back extension', ['hamstrings', 'glutes', 'lower_back'], ['traps']],
  ['hip thrust|glute|pull through|kickback', ['glutes'], ['hamstrings']],
  ['leg curl|hamstring', ['hamstrings'], []],
  ['leg extension', ['quads'], []],
  ['squat|leg press|lunge|step up|hack', ['quads', 'glutes'], ['adductors']],
  ['adductor|adduction', ['adductors'], []],
  ['calf', ['calves'], []],
  ['hammer', ['biceps', 'forearms'], []],
  ['curl', ['biceps'], ['forearms']],
  ['tricep|skull|pushdown|kickback', ['triceps'], []],
  ['wrist|grip|farmer', ['forearms'], []],
  ['crunch|sit ?up|leg raise|plank|ab ', ['abs'], ['obliques']],
  ['twist|woodchop|side bend', ['obliques'], ['abs']]
];
for (var ri = 0; ri < RULES.length; ri++) RULES[ri][0] = new RegExp(RULES[ri][0], 'i');

var MUSCLE_GROUP_KEYWORDS = [
  ['Legs', ['squat', 'leg press', 'leg extension', 'leg curl', 'lunge', 'calf', 'split squat']],
  ['Back', ['row', 'pulldown', 'pull up', 'pull-up', 'chin up', 'cable pull']],
  ['Shoulders', ['shoulder press', 'overhead press', 'lateral raise', 'rear delt', 'shrug', 'face pull']],
  ['Arms', ['curl', 'tricep', 'triceps', 'skullcrusher', 'pushdown']],
  ['Chest', ['bench', 'butterfly', 'pec deck', 'fly', 'push up', 'push-up', 'diamond push up']],
  ['Core', ['crunch', 'plank']],
  ['Cardio', ['treadmill', 'cycling', 'bike', 'run']]
];
var COMPOUND = /squat|deadlift|bench press|overhead press|shoulder press|row \(barbell\)|bent over row|pull ?up|chin ?up|\bdip|leg press|hip thrust|lunge/i;
var HINGE = /deadlift|\brdl\b|romanian|good morning/i;
var SKIP_TITLES = /cardio/i;
var REST_COMPOUND = 120, REST_ACCESSORY = 90;
var FIELDS = ['title', 'start_time', 'end_time', 'description', 'exercise_title', 'superset_id',
  'exercise_notes', 'set_index', 'set_type', 'weight_kg', 'reps', 'distance_km', 'duration_seconds', 'rpe'];
/* Set tags (phase B). set_type is one of SET_TYPES; every calculation keeps checking only
 * `=== 'warmup'`, so failure, rest-pause, back-off and drop sets count exactly like normal ones.
 * Anything unrecognised (an old export, Hevy's own names) becomes 'normal' here, once. */
var SET_TYPES = ['normal', 'warmup', 'failure', 'restpause', 'backoff', 'drop'];
var SET_TAG = {warmup: 'W', failure: 'F', restpause: 'RP', backoff: 'B', drop: 'D'};
function setTag(t) {
  var s = String(t == null ? '' : t).toLowerCase().replace(/[^a-z]+/g, '');
  if (s === 'warmup' || s === 'warm') return 'warmup';
  if (s === 'failure' || s === 'fail') return 'failure';
  if (s === 'restpause') return 'restpause';
  if (s === 'backoff' || s === 'backoffset') return 'backoff';
  if (s === 'drop' || s === 'dropset') return 'drop';
  return 'normal';
}
/* the editor's tap cycle: normal -> warmup -> failure -> rest-pause -> back-off -> drop -> normal */
function nextSetTag(t) {
  return SET_TYPES[(SET_TYPES.indexOf(setTag(t)) + 1) % SET_TYPES.length];
}
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var PUSH = {chest: 1, front_delts: 1, side_delts: 1, triceps: 1};
var PULL = {lats: 1, upper_back: 1, rear_delts: 1, biceps: 1};
// Muscle-group trend charts: every muscle in exactly one group (same table as gym_progress.GROUP_OF)
var GROUPS = ['push', 'pull', 'legs', 'core'];
var GROUP_OF = {chest: 'push', front_delts: 'push', side_delts: 'push', triceps: 'push',
  lats: 'pull', upper_back: 'pull', rear_delts: 'pull', biceps: 'pull', traps: 'pull', forearms: 'pull',
  quads: 'legs', hamstrings: 'legs', glutes: 'legs', calves: 'legs', adductors: 'legs',
  abs: 'core', obliques: 'core', lower_back: 'core'};
// Per set, each group counts once: 1 if a primary muscle is in it, else 0.5 if only a secondary is.
function groupCredit(mm) {
  var out = {};
  GROUPS.forEach(function (g) {
    var inG = function (m) { return GROUP_OF[m] === g; };
    if (mm.primary.some(inG)) out[g] = 1; else if (mm.secondary.some(inG)) out[g] = 0.5;
  });
  return out;
}
var UPPER = {chest: 1, front_delts: 1, side_delts: 1, triceps: 1, lats: 1, upper_back: 1, rear_delts: 1, biceps: 1, traps: 1};
var LOWER = {quads: 1, hamstrings: 1, glutes: 1, calves: 1, adductors: 1};

/* ---------- small helpers ---------- */

function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function r1(x) { return Math.round(x * 10) / 10; }
function r2(x) { return Math.round(x * 100) / 100; }
// Banker's rounding, matching Python's round() (canonical engine) on exact .5 values.
function rnd(x) {
  var f = Math.floor(x), d = x - f;
  if (Math.abs(d - 0.5) < 1e-9) return f % 2 ? f + 1 : f;
  return Math.round(x);
}
function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function keys(o) { return o ? Object.keys(o) : []; }
function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function fmtKg(x) { return String(r2(num(x))); }
// A "just today" exercise note (phase W): one line, at most 300 characters (as gym_api._clean_note).
function cleanNote(t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 300); }

/* ---------- weight units (kg | lb) ----------
 * Everything is STORED in kg (CSV weight_kg, sessions, backups, snapshots, the server). 'lb' only changes what
 * is shown and typed, and rounds the coach's targets to 2.5 lb (5 lb for warm-ups) so it says "+5 lb", not
 * "+2.27 kg". Same rule in gym_api.py (_UNIT). One pound = 0.45359237 kg exactly. */
var UNIT = 'kg', LB = 0.45359237;
function setUnit(u) { UNIT = u === 'lb' ? 'lb' : 'kg'; return UNIT; }
function unit() { return UNIT; }
function unitLabel() { return UNIT; }
function kgOfLb(lb) { return r2(num(lb) * LB); }
// kg -> the number shown: kg to 0.01 (as fmtKg), lb to 0.1 (stored kg has 2 decimals, so a typed 135 lb
// comes back as 134.99..135.01 and must still read 135).
function toUnit(kg) { return UNIT === 'lb' ? Math.round(num(kg) / LB * 10) / 10 : r2(num(kg)); }
function fromUnit(v) { return UNIT === 'lb' ? kgOfLb(v) : r2(num(v)); }
function wNum(kg) { return String(toUnit(kg)); }
function wTxt(kg) { return wNum(kg) + ' ' + UNIT; }
// Totals (volume): whole numbers in the shown unit.
function volUnit(kg) { return Math.round(UNIT === 'lb' ? num(kg) / LB : num(kg)); }
function pad2(n) { return ('0' + n).slice(-2); }
function dateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function appDate(ms) {
  var d = new Date(ms);
  return pad2(d.getDate()) + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function parseAppDate(s) {
  var m = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}),\s*(\d{1,2}):(\d{2})/.exec(String(s || '').trim());
  if (!m) return 0;
  var mi = MONTHS.indexOf(m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase());
  if (mi < 0) return 0;
  return new Date(+m[3], mi, +m[1], +m[4], +m[5]).getTime();
}
function weekStart(ms) {
  // Monday-based weeks, like Python's weekday() (getDay() is 0 on Sunday)
  var d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime();
}
function setW(x) { return num(has(x, 'weight_kg') ? x.weight_kg : x.w, 0); }
function setR(x) { return num(has(x, 'reps') ? x.reps : x.r, 0); }
function setSec(x) { return num(has(x, 'duration_seconds') ? x.duration_seconds : x.sec, 0); }
function isTimedSet(x) { return !!x && setR(x) <= 0 && setSec(x) > 0 && !isCardioSet(x); }
function asArray(v) { return Array.isArray(v) ? v : []; }

/* ---------- plan primitives ---------- */

// Estimated 1RM (Epley), rounded like gym_api._e1rm.
// rounded like Python's round(x, 1) (half to even), so records and PRs match the server exactly
function e1rm(w, r) { w = num(w); r = num(r); return w <= 0 || r <= 0 ? 0 : pyRound(w * (1 + r / 30) * 10) / 10; }
// Exact key for "this weight" in the rep-record maps (0.5 kg steps, so ×1000 is always whole).
// Written as a string, the same as Python's, so `best.reps` serialises identically for both engines.
function wkey(w) { return String(Math.round(num(w) * 1000)); }

function step(name) {   // 0.5 kg for every exercise (progression + +/- buttons), owner request 2026-12-08
  return UNIT === 'lb' ? 2.5 * LB : 0.5;   // lb: 2.5 lb (1.134 kg), so targets land on whole plate jumps
}
function goalReps(name) { return COMPOUND.test(String(name || '')) ? 8 : 12; }

// Working weights from a 1RM: rows at 95, 90 ... 50% of `base`, each {pct, kg, reps}. `reps` is the whole number
// from inverted Epley at that percentage (r = 30*(base/w - 1), the same formula as e1rm()); the weight is then that
// rep count rounded to step(name), so e1rm(kg, reps) lands back within one step of the base. Whole reps only hit so
// many weights, so a row can sit a step or two off its exact percentage - that is the "≈" in the card. A tiny base
// can give two equal weights: the repeat is dropped, so the table always gets lighter.
function percentTable(base, name) {
  base = num(base);
  if (!(base > 0)) return [];
  var st = num(step(name)) || 0.5, out = [], pct, reps, w;
  for (pct = 95; pct >= 50; pct -= 5) {
    reps = Math.max(1, pyRound(30 * (100 / pct - 1)));
    w = roundTo(base / (1 + reps / 30), st);
    if (out.length && w >= out[out.length - 1].kg) continue;
    out.push({pct: pct, kg: w, reps: reps});
  }
  return out;
}

// The 1RM a percentage table is built from: the best session of the last 8 weeks, else the best ever.
// `sessions` are {date, e1rm} points (as GymCore.history returns them). Returns {kg, date, recent} or null.
function percentBase(sessions, now) {
  var cut = dateStr(new Date((now || Date.now()) - 56 * 864e5)), best = null, pts = asArray(sessions), i, v;
  for (i = 0; i < pts.length; i++) {
    v = pts[i] ? num(pts[i].e1rm) : 0;
    if (v > 0 && String(pts[i].date || '') >= cut && (!best || v > best.kg)) best = {kg: v, date: pts[i].date, recent: true};
  }
  if (best) return best;
  for (i = 0; i < pts.length; i++) {
    v = pts[i] ? num(pts[i].e1rm) : 0;
    if (v > 0 && (!best || v > best.kg)) best = {kg: v, date: pts[i].date, recent: false};
  }
  return best;
}

/* ---------- the e1RM trend (phase L) ----------
 * One least-squares fit of an exercise's estimated 1RM over its last 8 sessions, shared by the Progress
 * projection and the lift goals so the two can never disagree. `pts` is the exercise history as
 * GymCore.history returns it ({date, e1rm}, oldest first). Returns null with fewer than 4 usable sessions.
 * `perDay` is kg per day from the first fitted session (`from` is kg on that day), `today` counts days from
 * it, `gap` is days since the last fitted session and `fitNow` is where the line sits today. */
function e1rmFit(pts, now) {
  var P = asArray(pts).filter(function (p) { return p && num(p.e1rm) > 0; }).slice(-8);
  if (P.length < 4) return null;
  now = now || Date.now();
  var t0 = new Date(P[0].date + 'T12:00:00').getTime(), n = P.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
  var X = P.map(function (p) { return (new Date(p.date + 'T12:00:00').getTime() - t0) / 864e5; });
  P.forEach(function (p, i) { sx += X[i]; sy += p.e1rm; sxx += X[i] * X[i]; sxy += X[i] * p.e1rm; });
  var den = n * sxx - sx * sx; if (!den) return null;
  var b = (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;     // kg per day, kg at the first session
  var today = (now - t0) / 864e5;
  return {perDay: b, from: a, t0: t0, today: today, fitNow: a + b * today,
    best: Math.max.apply(null, P.map(function (p) { return p.e1rm; })),
    gap: today - X[n - 1], perMonth: Math.round(10 * b * 30.44) / 10};
}

/* The Progress projection: where the trend reaches the next strength level (or 3 months out), or null when
 * there is nothing worth promising (fewer than 4 sessions, a flat or falling line, no recent session, or a
 * target the person has already beaten). `levels` = [{level, kg}] from the standards. */
function projection(pts, levels, now) {
  now = now || Date.now();
  var F = e1rmFit(pts, now);
  if (!F || !(F.perDay > 0) || F.gap > 120) return null;        // falling/flat, or no recent sessions
  var fitNow = F.fitNow, best = F.best;
  var next = (levels || []).filter(function (l) { return l.kg > Math.max(fitNow, best); })[0], days, target, level = null;
  if (next && (next.kg - fitNow) / F.perDay <= 365) { target = next.kg; level = next.level; days = (next.kg - fitNow) / F.perDay; }
  else { days = 91; target = Math.round(2 * (fitNow + F.perDay * days)) / 2; }
  if (target <= best) return null;                              // nothing new to promise
  return {perMonth: F.perMonth, target: target, level: level, date: new Date(now + Math.ceil(days) * 864e5)};
}

// Effort words for an RPE (1-10), on the same 1-5 scale the phone and watch pick from (Easy = 6 ... Max = 10); the
// cut-offs follow the coach rules below (6 = easy, 8.5 = still adds weight, 9 = tough). As gym_api._effort_word.
var EFFORT_WORDS = ['Easy', 'Moderate', 'Hard', 'Very hard', 'Max'];
function effortLevel(rpe) { return rpe <= 6 ? 1 : rpe <= 7.5 ? 2 : rpe <= 8.5 ? 3 : rpe <= 9.5 ? 4 : 5; }
function effortWord(rpe) { return EFFORT_WORDS[effortLevel(rpe) - 1]; }
function feltWords(rpe) { return effortLevel(rpe) === 5 ? 'All-out' : 'Felt ' + effortWord(rpe).toLowerCase(); }
// Average effort rating (RPE 1-10) of the rated sets, to the nearest 0.5; null when nothing was rated (as gym_api._rpe_of).
function rpeOf(sets) {
  var vals = [];
  asArray(sets).forEach(function (x) {
    var v = x && x.rpe != null && x.rpe !== '' ? Number(x.rpe) : NaN;
    if (isFinite(v) && v >= 1 && v <= 10) vals.push(v);
  });
  if (!vals.length) return null;
  return pyRound(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length * 2) / 2;
}

// Coach: double progression steered by RPE, exactly as gym_api._target (see the rules there).
// Returns the target array; `why` and `ramp` (set by set) are available as hidden properties.
// A ramp walks up in weight across its work sets (40x12, 50x10, 60x8): its top set is meant to be
// heavy, so it is judged against the bottom of the rep range and every set moves up together.
function target(name, lastSets, stepSize, ctx) {
  var work = asArray(lastSets).filter(function (s) { return (s.set_type || 'normal') !== 'warmup'; });
  if (!work.length) work = asArray(lastSets);
  var out, why, ramp = false;
  function fin() {
    // Load context (phase V): after 6+ weeks off, or training again the day after, start lighter with
    // the same sets and reps. Only when the caller supplies ctx, so pure target() calls are unchanged.
    if (ctx && out && out.length) {
      var gap = num(ctx.gapDays, -1), f = 0, pre = '', s0 = num(stepSize) || 0.5;
      if (gap >= 42) { f = 0.9; pre = 'after ' + Math.round(gap / 7) + ' weeks off · start about 10% lighter'; }
      else if (ctx.backToBack || (gap >= 0 && gap <= 1)) { f = 0.85; pre = 'back to back · about 15% lighter today'; }
      if (f > 0 && out.some(function (s) { return num(s.w) > 0; })) {
        out = out.map(function (s) {
          var z = {w: num(s.w) > 0 ? Math.max(s0, roundTo(num(s.w) * f, s0)) : s.w, r: s.r};
          if (s.sec != null) z.sec = s.sec;
          return z;
        });
        why = pre + (why ? ' · ' + why : '');
      }
    }
    Object.defineProperty(out, 'why', {value: why, writable: true, configurable: true});
    Object.defineProperty(out, 'ramp', {value: ramp, writable: true, configurable: true});
    Object.defineProperty(out, 'target', {value: out});
    return out;
  }
  if (!work.length) { out = []; why = ''; return fin(); }
  var top = 0, i;
  for (i = 0; i < work.length; i++) top = Math.max(top, setW(work[i]));
  // timed holds: add five seconds (ten once the hold is a minute or more) to every set
  if (isTimed(name) || work.some(isTimedSet)) {
    var secs = work.map(setSec).filter(function (v) { return v > 0; });
    if (secs.length) {
      var inc = Math.max.apply(null, secs) >= 60 ? 10 : 5;
      out = work.map(function (s) { return {w: 0, r: 0, sec: Math.min(600, (setSec(s) || Math.max.apply(null, secs)) + inc)}; });
      why = '+' + inc + ' s each set';
      return fin();
    }
  }
  if (top <= 0) {
    out = work.map(function (s) { return {w: 0, r: setR(s) + 1}; });
    why = '+1 rep each set';
    return fin();
  }
  var low = COMPOUND.test(String(name || '')) ? 6 : 8;
  // ramp: at least 2 work sets, never lighter in set order, and heavier at least once
  if (work.length >= 2) {
    ramp = true;
    var rose = false;
    for (i = 1; i < work.length; i++) {
      var dw = setW(work[i]) - setW(work[i - 1]);
      if (dw < 0) { ramp = false; break; }
      if (dw > 0) rose = true;
    }
    ramp = ramp && rose;
  }
  var goal = ramp ? low : goalReps(name);
  var atTop = work.filter(function (s) { return setW(s) === top; });
  var step = num(stepSize);
  var rpe = rpeOf(atTop), felt = rpe === null ? '' : feltWords(rpe) + ' · ';
  var hit = atTop.every(function (s) { return setR(s) >= goal; });
  var minR = Math.min.apply(null, atTop.map(setR));
  function others(s) { return {w: setW(s), r: setR(s)}; }
  function moreReps(n) {
    return work.map(function (s) {
      var x = setR(s);
      if (setW(s) !== top) return others(s);
      return ramp ? {w: top, r: x + n}                       // ramp: lift the top set only, no goal cap
        : {w: top, r: Math.min(x + n, Math.max(goal, x))};
    });
  }
  if (hit && (rpe === null || rpe <= 8.5)) {
    var inc = rpe !== null && rpe <= 6 ? step * 2 : step, reps = Math.max(low, minR - repDrop(top, inc));
    if (ramp) {                                              // keep the shape: every set +inc, same reps
      out = work.map(function (s) { return {w: upBy(setW(s), inc, step), r: setR(s)}; });
      why = felt + 'ramp · add ' + wTxt(inc) + ' to every set';
    } else {
      out = work.map(function (s) { return setW(s) === top ? {w: upBy(top, inc, step), r: reps} : others(s); });
      why = felt + 'add ' + wTxt(inc);
    }
  } else if (hit) {
    if (ramp) {                                              // tough: run the same ramp again to own it
      out = work.map(function (s) { return {w: setW(s), r: setR(s)}; });
      why = felt + 'ramp · repeat it to own it';
    } else {
      out = work.map(function (s) { return setW(s) === top ? {w: top, r: setR(s)} : others(s); });
      why = felt + 'tough · repeat ' + wTxt(top) + ' to own it';
    }
  } else if (rpe !== null && rpe >= 9.5 && minR < low && dropTo(top, step) > 0) {
    var nw = dropTo(top, step);
    out = work.map(function (s) { return setW(s) === top ? {w: nw, r: low} : others(s); });
    why = felt + (ramp ? 'ramp · too heavy · drop the top set to ' : 'too heavy · drop to ') +
      wTxt(nw) + ' for more reps';
  } else if (rpe !== null && rpe <= 7) {
    out = moreReps(2);
    why = felt + (ramp ? 'ramp · more in the tank · +2 reps on the top set' : 'more in the tank · +2 reps at ' + wTxt(top));
  } else {
    out = moreReps(1);
    why = felt + (ramp ? 'ramp · +1 rep on the top set' : '+1 rep at ' + wTxt(top));
  }
  return fin();
}

// Reps to give back after adding weight, scaled to the jump (as gym_api._rep_drop): <=2.5% -> 1, <=5% -> 2, bigger -> 4.
function repDrop(top, inc) { return inc <= top * 0.025 + 1e-9 ? 1 : inc <= top * 0.05 + 1e-9 ? 2 : 4; }
function dropTo(w, step) { var nw = roundTo(w * 0.9, step); return nw >= w ? upBy(w, -step, step) : nw; }   // ~10% lighter
// w + inc; in lb it snaps to the 2.5 lb grid, so a weight logged in kg (60 kg = 132.3 lb) + 2.5 lb reads 135 lb
function upBy(w, inc, step) { return UNIT === 'lb' ? roundTo(w + inc, step) : r2(w + inc); }

// In-session coach line after rating a set: what to do on the NEXT set of the same exercise.
// Returns {text, short, w, r} (short = watch-sized; w/r = the suggested next set) or null when "same again" is right.
function coachTip(ex, setIndex, rpe, opts) {
  var d = asArray(ex && ex.done)[setIndex]; rpe = Number(rpe);
  if (!d || !isFinite(rpe) || isCardioSet(d)) return null;
  opts = opts || {};
  var tg = asArray(ex.target), t = tg[Math.min(setIndex, tg.length - 1)] || {w: d.w, r: d.r};
  // lb follows the setting even mid-workout (a session started in kg carries ex.step 0.5)
  var step = UNIT === 'lb' ? 2.5 * LB : (num(ex.step) || 0.5), w = num(d.w), r = num(d.r), want = num(t.r) || r;
  var low = COMPOUND.test(String(ex.name || '')) ? 6 : 8, nw;
  var nameS = String(ex.name || ''), more = setIndex + 1 < tg.length;
  // Injured region (phase V): stricter build-up where an injured flag is still active on this exercise.
  var prim = (ex.muscles && asArray(ex.muscles.primary)) || [], inj = asArray(opts.injuries);
  var hurt = null, q;
  for (q = 0; q < prim.length; q++) if (inj.indexOf(prim[q]) >= 0) { hurt = prim[q]; break; }
  var cautious = !!opts.off || !!hurt;
  if (more && w > 0 && hurt && rpe >= 8 && !isTimed(nameS))
    return {text: 'Coming back on ' + hurt.replace(/_/g, ' ') + ' · keep the rest at 3 in reserve', short: 'Injured area · rest RIR 3', w: w, r: Math.max(1, r - 2)};
  // Build-up rule (phase V): a high-rep set rated near failure where that rep range is new for the lift,
  // and high-rep hinges in general, keep the rest of today's sets at 3 in reserve. A low-readiness day
  // (or an injured region above) moves the line from very hard to hard.
  if (more && w > 0 && rpe >= (cautious ? 8 : 9) && !isTimed(nameS)) {
    var usual = usualReps(ex), nr = Math.max(1, r - (cautious ? 3 : 2)), hinge = HINGE.test(nameS);
    var newRange = usual > 0 && r >= Math.max(6, usual * 1.6) && r >= usual + 3;
    if (newRange || (hinge && r >= 8)) {
      var hname = /rdl|romanian/i.test(nameS) ? 'RDL' : /good morning/i.test(nameS) ? 'good mornings' : 'deadlift';
      return newRange
        ? {text: 'New rep range · keep the rest at 3 in reserve', short: 'New range · keep 3 in reserve', w: w, r: nr}
        : {text: 'Hard set of ' + r + ' on ' + hname + ' · keep the rest at 3 in reserve', short: 'Hard ' + r + ' · rest at 3 in reserve', w: w, r: nr};
    }
  }
  // Low-readiness day: keep the plan steady and add one more rep in reserve.
  if (opts.off && more && w > 0 && rpe >= 8 && !isTimed(nameS))
    return {text: 'Feeling off today · keep ' + wTxt(w) + ' next set', short: 'Off today · same weight', w: w, r: Math.max(1, r - 1)};
  // mid-ramp (the next planned set is heavier): follow the plan, only soften the jump when it got hard
  var nx = tg[setIndex + 1], nxW = nx ? num(nx.w) : 0;
  if (w > 0 && nxW > w) {
    if (rpe >= 9.5) return {text: 'Very tough \u00b7 stay at ' + wTxt(w) + ' next set', short: 'Tough \u00b7 stay ' + wTxt(w), w: w, r: num(nx.r) || r};
    nw = roundTo(w + (nxW - w) / 2, step);
    if (rpe >= 8.5 && nw > w && nw < nxW)
      return {text: 'Getting tough \u00b7 go to ' + wTxt(nw) + ', not ' + wNum(nxW), short: 'Tough \u00b7 ' + wTxt(nw) + ' next', w: nw, r: num(nx.r) || r};
    return null;
  }
  if (w > 0 && r >= want && rpe <= 6 && !opts.off) return {text: 'Felt easy · try ' + wTxt(upBy(w, 2 * step, step)) + ' next set', short: 'Easy · try ' + wTxt(upBy(w, 2 * step, step)), w: upBy(w, 2 * step, step), r: r};
  if (w > 0 && rpe >= 9.5 && r < Math.min(want, low) && dropTo(w, step) > 0) {
    nw = dropTo(w, step);
    return {text: 'Too heavy · drop to ' + wTxt(nw) + ' and aim for ' + want + ' reps', short: 'Heavy · ' + wTxt(nw) + ' × ' + want, w: nw, r: want};
  }
  if (r < want && rpe <= 7) return {text: 'More in the tank · go for ' + want + ' reps', short: 'Go for ' + want + ' reps', w: w, r: want};
  if (rpe >= 9 && r >= want) return {text: 'Tough set · keep ' + wTxt(w) + ', a rep less is fine', short: 'Tough · keep ' + wTxt(w), w: w, r: Math.max(1, r - 1)};
  return null;
}

// Median working reps of the lift's last session (0 when unknown): the "usual" rep range.
function usualReps(ex) {
  var ls = asArray(ex && ex.last).map(setR).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
  return ls.length >= 2 ? ls[Math.floor(ls.length / 2)] : 0;
}
function clockTxt(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); }

/* Pre-set check (phase V): one plain line shown while setting up the next set, never blocking.
 *  - weight jump: the draft implies an e1RM more than 10% (compound) / 5% (isolation) above the
 *    lift's 8-week best, and at least 2.5 kg above its top weight. Guidelines suggest 2-10% steps.
 *  - short rest: under 2:00 on heavy compound sets (<=6 reps) or under 1:00 otherwise, and the draft
 *    set is harder than the last one (heavier, +2 reps at the same weight, or last set rated 9-10).
 * Returns {kind:'jump'|'rest', text} or null. Pure; supersets and timed/cardio sets are skipped. */
function setCheck(ex, draft, now) {
  if (!ex || !draft || isTimedSet(draft) || ex.cardio) return null;
  var nameS = String(ex.name || ''), w = num(draft.w), r = num(draft.r);
  if (!(w > 0) || !(r > 0)) return null;
  var rec = ex.recent;
  if (rec && num(rec.e1rm) > 0) {
    var lim = COMPOUND.test(nameS) ? 0.10 : 0.05, imp = e1rm(w, r);
    if (imp > num(rec.e1rm) * (1 + lim) && w - num(rec.top) >= 2.5) {
      var pct = Math.round((imp / num(rec.e1rm) - 1) * 100);
      return {kind: 'jump', text: '+' + pct + '% over your 8-week best on this · guidelines suggest steps of 2–10%'};
    }
  }
  if (ex.ss || !(now > 0)) return null;
  var done = asArray(ex.done), last = null;
  for (var i = done.length - 1; i >= 0; i--) { if (num(done[i].t) > 0 && !isCardioSet(done[i])) { last = done[i]; break; } }
  if (!last) return null;
  var lw = setW(last), lr = setR(last), el = (num(now) - num(last.t)) / 1000;
  if (el < 0 || el >= 3600) return null;
  var need = (COMPOUND.test(nameS) && lr <= 6) ? 120 : 60, desc = '';
  if (w > lw + 1e-9) desc = wTxt(r2(w - lw)) + ' heavier than your last set';
  else if (Math.abs(w - lw) < 1e-9 && r >= lr + 2) desc = '+' + (r - lr) + ' reps at the same weight';
  else if (Number(last.rpe) >= 9 && (w > lw - 1e-9 && r >= lr)) desc = 'last set was rated ' + effortLevel(Number(last.rpe)) + '/5';
  if (!desc || el >= need) return null;
  return {kind: 'rest', text: 'Only ' + clockTxt(el) + ' of ' + clockTxt(need) + ' rest · ' + desc};
}

/* Daily check-in (phase V): single questions compared with the person's own recent baseline, never
 * one combined score. log: {"YYYY-MM-DD": {energy: 1-5, soreness: 1-5}}; items are 1 low .. 5 good.
 * Needs at least 3 earlier days for a baseline; "off" when energy or soreness sits a full point or more
 * under the median of the previous 14 days. Returns {off, energy, soreness, baseEnergy, baseSoreness}. */
function checkinState(log, day) {
  log = log && typeof log === 'object' ? log : {};
  var today = has(log, day) ? log[day] : null;
  var keys = Object.keys(log).filter(function (k) { return k < day && log[k]; }).sort().slice(-14);
  function base(item) {
    var v = keys.map(function (k) { return num(log[k][item]); }).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    return v.length >= 3 ? v[Math.floor(v.length / 2)] : 0;
  }
  var e = today ? num(today.energy) : 0, s = today ? num(today.soreness) : 0, be = base('energy'), bs = base('soreness');
  return {off: !!(today && ((e > 0 && be > 0 && e < be - 0.5) || (s > 0 && bs > 0 && s < bs - 0.5))),
    energy: e, soreness: s, baseEnergy: be, baseSoreness: bs};
}

/* ---------- multi-week programs ----------
 * programTarget(ex, week, program, opts) returns the sets for one exercise in a 1-based week
 * ({w, r} repeated). programRuleAt returns 'deload' on deload weeks, else ex.rule.
 * Rules: linear, double, pct, deload. Mirror of gym_api.program_target / program_rule_at.
 * opts: {e1rm (kg, 0 when unknown), step (kg; defaults to step(ex.name))}. Weight is rounded once,
 * after any deload reduction, with roundTo(x, step); never negative. */
function programRuleAt(ex, week, program) {
  program = program || {};
  week = Math.max(1, Math.floor(num(week, 1)));
  var every = num(program.deloadEvery, 0);
  if (every > 0 && week % every === 0) return 'deload';
  var rule = ex && ex.rule;
  return rule === 'double' || rule === 'pct' || rule === 'linear' ? rule : 'linear';
}
function programTarget(ex, week, program, opts) {
  ex = ex || {}; program = program || {}; opts = opts || {};
  week = Math.max(1, Math.floor(num(week, 1)));
  var st = num(opts.step);
  if (!(st > 0)) st = num(step(ex.name)) || 0.5;
  var rule = programRuleAt(ex, week, program);
  var real = rule === 'deload' ? (ex.rule === 'double' || ex.rule === 'pct' || ex.rule === 'linear' ? ex.rule : 'linear') : rule;
  var sets = Math.max(1, Math.min(10, Math.round(num(ex.sets, 3))));
  var reps = Math.max(1, Math.min(30, Math.round(num(ex.reps, 5))));
  var start = Math.max(0, num(ex.start, 0));
  var inc = Math.max(0, num(ex.inc, 0));
  var w, r;
  if (real === 'double') {
    var top = Math.max(reps, Math.min(30, Math.round(num(ex.repsTop, reps))));
    var span = top - reps + 1, cyc = Math.floor((week - 1) / span), pos = (week - 1) % span;
    w = start + inc * cyc;
    r = reps + pos;
  } else if (real === 'pct') {
    var pct = num(ex.pct, 70) + num(ex.incPct, 0) * (week - 1);
    var e1 = Math.max(0, num(opts.e1rm, 0));
    w = e1 > 0 ? e1 * pct / 100 : start;
    r = reps;
  } else {
    w = start + inc * (week - 1);
    r = reps;
  }
  if (rule === 'deload') {
    sets = Math.max(1, sets - 1);
    w = w * (num(program.deloadPct, 60) || 60) / 100;
  }
  w = Math.max(0, roundTo(w, st));
  r = Math.max(1, Math.min(30, Math.round(r)));
  var out = [];
  for (var i = 0; i < sets; i++) out.push({w: w, r: r});
  return out;
}
function programDefaults() { return {weeks: 8, deloadEvery: 4, deloadPct: 60}; }

/* ---------- next-time plan (phase N) ---------- */
/* Which planned set is next after `done` logged sets. The live workout picks its draft from here and
 * the Next time list (nextplan.js) uses the same function, so there is one copy of the pick.
 * `ex` is a live/plan exercise: {target:[{w,r}], done:[...]}. */
function planSet(ex) {
  var t = asArray(ex && ex.target), d = asArray(ex && ex.done), n = d.length;
  if (t.length) return t[Math.min(n, t.length - 1)];
  if (n) return d[n - 1];
  return {w: 20, r: 10};
}

/* The coach's decision for the NEXT session with this exercise, read from the one rule book:
 * target() (the same call the wrap-up's `ready_up` and buildPlan's plan use; never reimplemented).
 * Returns {name, kind, text, w, r, from, reps, ramp, why, sets} or null when there is nothing to plan from.
 * kind: 'up' (+X kg), 'reps' (same weight, +N reps), 'down' (drop to X kg) or 'hold' (same again). */
function plannedNext(name, lastSets, stepSize) {
  var work = workSets(asArray(lastSets));
  if (!work.length) return null;
  var tg = asArray(target(name, work, stepSize == null ? step(name) : stepSize));
  if (!tg.length) return null;
  if (isTimed(name) || work.some(isTimedSet)) {
    var topS = null, planS = null, q;
    for (q = 0; q < work.length; q++) { x = setSec(work[q]); if (x > 0) topS = topS === null ? x : Math.max(topS, x); }
    for (q = 0; q < tg.length; q++) { x = num(tg[q].sec); if (x > 0) planS = planS === null ? x : Math.max(planS, x); }
    var rising = planS !== null && topS !== null && planS > topS;
    return {name: name, kind: rising ? 'up' : 'hold',
      text: rising ? '+' + (planS - topS) + ' s' : 'same again',
      w: 0, r: 0, sec: planS, from: 0, reps: 0, timed: true, ramp: false, why: tg.why || '',
      sets: tg.map(function (s) { return {w: 0, r: 0, sec: num(s.sec)}; })};
  }
  var topW = 0, topR = null, planW = 0, planR = null, i, x;
  for (i = 0; i < work.length; i++) topW = Math.max(topW, setW(work[i]));
  for (i = 0; i < work.length; i++) {
    x = work[i];
    if (setW(x) === topW) topR = topR === null ? setR(x) : Math.min(topR, setR(x));
  }
  for (i = 0; i < tg.length; i++) planW = Math.max(planW, num(tg[i].w));
  for (i = 0; i < tg.length; i++) {
    x = tg[i];
    if (num(x.w) === planW) planR = planR === null ? num(x.r) : Math.min(planR, num(x.r));
  }
  var kind, text, diff;
  if (planW > topW + 1e-9) {
    kind = 'up'; diff = r2(planW - topW);
    text = '+' + wTxt(diff) + (tg.ramp ? ' on every set' : '');
  } else if (planW < topW - 1e-9) {
    kind = 'down'; text = 'drop to ' + wTxt(planW);
  } else if (planR !== null && topR !== null && planR > topR) {
    kind = 'reps'; diff = planR - topR;
    text = 'same weight, +' + diff + (diff === 1 ? ' rep' : ' reps');
  } else {
    kind = 'hold'; text = 'same again';
  }
  return {name: name, kind: kind, text: text, w: r2(planW), r: planR, from: r2(topW), reps: topR,
    ramp: !!tg.ramp, why: tg.why || '',
    sets: tg.map(function (s) { return {w: num(s.w), r: num(s.r)}; })};
}

// Python's round() is round-half-to-even (8.5 -> 8); match it so warm-ups equal the server's.
function pyRound(v) {
  var f = Math.floor(v);
  if (Math.abs(v - f - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(v);
}
function roundTo(x, s) { return r2(pyRound(x / s) * s); }
// Ramp-up sets for heavier compounds only; never counted as working sets.
function warmup(name, targetSets) {
  var n = String(name || '').toLowerCase(), t = asArray(targetSets);
  if (!COMPOUND.test(name) || !t.length) return [];
  var top = 0;
  t.forEach(function (s) { top = Math.max(top, setW(s)); });
  var sets = [], lb = UNIT === 'lb';
  // lb: a 45 lb bar and 5 lb jumps (10 lb on machines) instead of 20 kg / 2.5 / 2 / 5 kg
  var bar = lb ? kgOfLb(45) : 20, bb = lb ? 5 * LB : 2.5, db = lb ? 5 * LB : 2, mc = lb ? 10 * LB : 5;
  if (n.indexOf('barbell') >= 0 || n.indexOf('smith') >= 0) {
    if (top < 40) return [];
    sets = [[bar, 10], [roundTo(top * 0.5, bb), 5], [roundTo(top * 0.7, bb), 3], [roundTo(top * 0.85, bb), 2]];
  } else if (n.indexOf('dumbbell') >= 0) {
    if (top < 16) return [];
    sets = [[roundTo(top * 0.5, db), 8], [roundTo(top * 0.75, db), 4]];
  } else if (n.indexOf('machine') >= 0 || n.indexOf('press') >= 0) {
    if (top < 40) return [];
    sets = [[roundTo(top * 0.5, mc), 8], [roundTo(top * 0.75, mc), 4]];
  } else return [];
  var out = [], seen = {}, k;
  for (k = 0; k < sets.length; k++) {
    var w = sets[k][0];
    if (w < top && !seen[w] && (!out.length || w > out[out.length - 1].w)) {
      seen[w] = 1; out.push({w: w, r: sets[k][1]});
    }
  }
  return out;
}

/* ---------- muscle mapping ---------- */

// User-defined exercises override the keyword rules with their chosen muscle map.
function customMap(custom) {
  var out = {}, i, c, n;
  if (Array.isArray(custom)) {
    for (i = 0; i < custom.length; i++) {
      c = custom[i]; n = typeof c === 'string' ? c : (c && c.name);
      if (n) out[n] = typeof c === 'string' ? {} : c;
    }
  } else if (custom && typeof custom === 'object') out = custom;
  return out;
}
/* i18n-keys: tip.face_pull tip.hanging_knee_raise tip.russian_twist tip.pallof_press tip.burpee tip.med_ball_rotational_scoop_toss tip.single_arm_landmine_press tip.4_way_isometric_neck_holds tip.med_ball_slam tip.med_ball_chest_pass tip.landmine_rotation tip.plate_neck_curl tip.plate_neck_extension tip.band_punches tip.box_jump tip.trap_bar_jump tip.farmer_s_carry */
// Preset exercise library (exercises.json), loaded by the store. Checked after EXACT and before the
// keyword RULES, same order as gym_muscles.muscles_for.
var PRESETS = {}, PRESET_NAMES = [], CARDIO = {}, TIMED = {}, SPRINT = {};
function isCardio(name) { return has(CARDIO, name); }
function isSprint(name) { return has(SPRINT, String(name || '')); }
/* Dumbbell lifts are logged per dumbbell (one hand), and their standards are per dumbbell too: display only. */
function perDumbbell(name) {
  var n = String(name || '');
  return /\(dumbbell\)/i.test(n) || (has(PRESETS, n) && PRESETS[n].equipment === 'dumbbell');
}
// Timed holds (plank, side plank): logged in seconds, never as weight x reps.
var TIMED_RE = /\bplank\b|wall ?sit|dead ?hang|hollow ?hold|isometric/i;
function isTimed(name) { return has(TIMED, String(name || '')) || TIMED_RE.test(String(name || '')); }
function setPresets(list) {
  PRESETS = {}; PRESET_NAMES = []; CARDIO = {}; TIMED = {}; SPRINT = {};
  asArray(list).forEach(function (x) {
    if (!x || !x.name || !asArray(x.primary).length) return;
    PRESETS[x.name] = {primary: asArray(x.primary).slice(), secondary: asArray(x.secondary).slice(), equipment: x.equipment || '', yt: x.yt || '', tip: x.tip || ''};
    if (x.cardio) CARDIO[x.name] = 1;
    if (x.sprint) SPRINT[x.name] = 1;
    if (x.timed) TIMED[x.name] = 1;
    PRESET_NAMES.push(x.name);
  });
  return PRESET_NAMES.length;
}
/* How-to search (YouTube): the curated English phrase in exercises.json (`yt`); in Italian the shown Italian
 * name without the equipment brackets plus "tecnica". Anything without a preset (custom exercises) uses its name. */
function howToQuery(name, lang, shown) {
  var n = String(name || '');
  if (lang === 'it') return (String(shown || n).replace(/ \(.*\)$/, '')).trim() + ' tecnica';
  if (has(PRESETS, n) && PRESETS[n].yt) return PRESETS[n].yt;
  return n.replace(/ \(.*\)$/, '').trim() + ' technique';
}
function howToUrl(name, lang, shown) {
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(howToQuery(name, lang, shown));
}
/* Full preset library for the Focus card: name, equipment and muscles (cardio flagged). */
function exerciseDb() {
  return PRESET_NAMES.map(function (n) {
    var p = PRESETS[n];
    return {name: n, primary: p.primary.slice(), secondary: p.secondary.slice(),
      equipment: p.equipment || '', cardio: !!CARDIO[n]};
  });
}
function musclesFor(name, custom) {
  var cm = customMap(custom)[name];
  if (cm && ((asArray(cm.primary).length) || (asArray(cm.secondary).length)))
    return {primary: asArray(cm.primary).slice(), secondary: asArray(cm.secondary).slice()};
  if (has(EXACT, name)) return {primary: EXACT[name][0].slice(), secondary: EXACT[name][1].slice()};
  if (has(PRESETS, name)) return {primary: PRESETS[name].primary.slice(), secondary: PRESETS[name].secondary.slice()};
  var n = String(name || '').toLowerCase(), i;
  for (i = 0; i < RULES.length; i++) if (RULES[i][0].test(n)) return {primary: RULES[i][1].slice(), secondary: RULES[i][2].slice()};
  return {primary: [], secondary: []};
}
/* Swap choices (phase X), ranked the same way as gym_api._alternatives: exercises you have done AND the preset
 * library, cardio only for cardio and holds only for holds. Tier 0 = same main muscle, 1 = the main muscles
 * overlap, 2 = one's main muscle is the other's secondary. Within a tier: done in the last 8 weeks (opts.recent
 * = {name: true}), then done before, then never done; then by name. */
function alternatives(name, allNames, custom, opts) {
  opts = opts || {};
  var me = musclesFor(name, custom), mine = me.primary;
  if (!mine.length) return [];
  var recent = opts.recent || {}, done = {}, seen = {}, rows = [], cardio = isCardio(name), timed = isTimed(name);
  asArray(allNames).forEach(function (n) { done[n] = 1; });
  asArray(allNames).concat(PRESET_NAMES).forEach(function (o) {
    if (o === name || seen[o]) return;
    seen[o] = 1;
    if (isCardio(o) !== cardio || isTimed(o) !== timed) return;
    var m = musclesFor(o, custom), p = m.primary;
    if (!p.length) return;
    var tier = p[0] === mine[0] ? 0
      : (p.indexOf(mine[0]) >= 0 || mine.indexOf(p[0]) >= 0) ? 1
      : (m.secondary.indexOf(mine[0]) >= 0 || me.secondary.indexOf(p[0]) >= 0) ? 2 : -1;
    if (tier < 0) return;
    rows.push([tier, recent[o] ? 0 : done[o] ? 1 : 2, o]);
  });
  rows.sort(function (a, b) { return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0); });
  return rows.slice(0, opts.max || 40).map(function (r) { return r[2]; });
}
/* Equipment of an exercise: a custom exercise's choice, the preset's, else the "(Barbell)" in its name. */
function equipmentOf(name, custom) {
  var c = customMap(custom)[name];
  if (c && c.equipment) return String(c.equipment).toLowerCase().replace(/_/g, ' ');
  if (has(PRESETS, name) && PRESETS[name].equipment) return PRESETS[name].equipment;
  var m = /\(([^)]+)\)\s*$/.exec(String(name || '')), t = m ? m[1].toLowerCase() : '';
  return /smith/.test(t) ? 'smith machine' : /barbell/.test(t) ? 'barbell' : /dumbbell/.test(t) ? 'dumbbell'
    : /cable/.test(t) ? 'cable' : /machine/.test(t) ? 'machine' : /kettlebell/.test(t) ? 'kettlebell'
    : /bodyweight|assisted|weighted/.test(t) ? 'bodyweight' : 'other';
}
/* A sensible start for a swapped-in exercise you have never done (as gym_api._swap_start): the best set of the
 * lift it replaces (today's sets first, else its plan) scaled by equipment (dumbbells are per hand), one side vs
 * both and compound vs isolation, then 10% under that. Same reps. Bodyweight starts with no added weight. */
var SWAP_K = {barbell: 1, 'ez bar': 0.85, 'trap bar': 1, 'smith machine': 0.95, machine: 0.9, plate: 0.9,
  cable: 0.6, dumbbell: 0.4, kettlebell: 0.35, other: 0.6};
var ONE_SIDE = /single|one arm|one-arm|bulgarian|split squat|lunge|pistol|step up/i;
// swap only: the big movements (machine and cable presses / rows / pulldowns too), so a chest press isn't halved
var SWAP_BIG = /squat|deadlift|press|row|pull ?up|chin ?up|pull-?down|\bdip|thrust|lunge|good morning|hack/i;
var SWAP_HINGE = /romanian|stiff.?leg|good morning/i;   // not HINGE: that one is the coach's
function neverDone(info) { return !(info && info.best && num(info.best.e1rm) > 0) && !asArray(info && info.last).length; }
function swapStart(from, info, custom) {
  // the best set to scale from: today's sets, else the lift's best (history or starting level) at today's planned
  // reps, else its plan, but only if the lift has really been done (a never-done plan is just 20 kg x 10)
  var to = info.name, k, top = null, reps = 0, best = from.best || {};
  var tg = asArray(from.target).filter(function (d) { return setW(d) > 0 && setR(d) > 0; });
  var src = asArray(from.done).filter(function (d) { return !isCardioSet(d) && setW(d) > 0 && setR(d) > 0; });
  if (!src.length && num(best.w) > 0 && num(best.r) > 0) { top = {w: num(best.w), r: num(best.r)}; reps = tg.length ? setR(tg[0]) : num(best.r); }
  else if (!src.length && !neverDone(from)) src = tg;
  for (k = 0; k < src.length; k++) if (!top || e1rm(setW(src[k]), setR(src[k])) > e1rm(setW(top), setR(top))) top = src[k];
  if (top && !reps) reps = setR(top);
  var fe = equipmentOf(from.name, custom), te = equipmentOf(to, custom);
  if (!top || isTimed(to) || isCardio(to) || fe === 'bodyweight') return info;
  var w = 0, st = step(to);
  if (te !== 'bodyweight') {
    var f = (has(SWAP_K, te) ? SWAP_K[te] : 0.6) / (has(SWAP_K, fe) ? SWAP_K[fe] : 0.6);
    if (ONE_SIDE.test(to) && !ONE_SIDE.test(from.name)) f = f * 0.5;
    else if (ONE_SIDE.test(from.name) && !ONE_SIDE.test(to)) f = f * 2;
    if (SWAP_BIG.test(from.name) && !SWAP_BIG.test(to)) f = f * 0.5;
    else if (!SWAP_BIG.test(from.name) && SWAP_BIG.test(to)) f = f * 1.5;
    if (/deadlift/i.test(from.name) && !SWAP_HINGE.test(from.name) && SWAP_HINGE.test(to)) f = f * 0.75;      // RDLs run lighter
    else if (SWAP_HINGE.test(from.name) && /deadlift/i.test(to) && !SWAP_HINGE.test(to)) f = f / 0.75;
    w = roundTo(e1rm(setW(top), setR(top)) * f * 0.9 / (1 + reps / 30), st);
    if (w < st) w = r2(st);
  }
  var out = clone(info), n = Math.max(1, asArray(info.target).length || 3);
  out.target = [];
  for (k = 0; k < n; k++) out.target.push({w: w, r: reps});
  out.warmup = warmup(to, out.target);
  out.why = 'estimated from ' + from.name + ' \u00b7 adjust after the first set';
  return out;
}
function classify(name) {
  var n = String(name || '').toLowerCase(), g, i;
  for (i = 0; i < MUSCLE_GROUP_KEYWORDS.length; i++) {
    g = MUSCLE_GROUP_KEYWORDS[i];
    for (var j = 0; j < g[1].length; j++) if (n.indexOf(g[1][j]) >= 0) return g[0];
  }
  return 'Other';
}

/* ---------- strength rating / progress ---------- */

function femaleKg(key, bw, i) {
  var rows = FEMALE_ABS, a = rows[0], b = rows[rows.length - 1], k;
  for (k = 0; k < rows.length; k++) if (bw <= rows[k].bw) {
    b = rows[k]; a = rows[k === 0 ? 0 : k - 1]; break;
  }
  if (bw >= b.bw) a = b;
  if (a === b) return a[key][i];
  var f = (bw - a.bw) / (b.bw - a.bw);
  return a[key][i] + (b[key][i] - a[key][i]) * f;
}
function median(v) {
  var s = v.slice().sort(function (a, b) { return a - b; });
  return s[Math.floor(s.length / 2)];
}
/* Scale the approximate tables by the median of the four official women's/men's gaps at
 * this bodyweight and rung. Keeps machines/dumbbells on the same scale without inventing
 * per-exercise female norms. */
function femaleFactor(bw, i) {
  var bc = clamp(bw, FEMALE_BW_MIN, FEMALE_BW_MAX);
  var vals = ['bench', 'squat', 'deadlift', 'press'].map(function (k) {
    var male = STRENGTH_STANDARDS[MALE_KEYS[k]][i] * bc;
    return male > 0 ? femaleKg(k, bc, i) / male : 1;
  });
  return clamp(median(vals), .35, 1.25);
}
function standardsFor(name, bw, sex) {
  var loaded = has(BODYWEIGHT_LOADED, name);
  var base = (loaded ? BODYWEIGHT_LOADED[name] : null) || STRENGTH_STANDARDS[name] || APPROX[name];
  if (!base || sex !== 'female' || !(bw > 0)) return base;
  var fk = FEMALE_KEYS[name], rk = FEMALE_RELATED[name], bc = clamp(bw, FEMALE_BW_MIN, FEMALE_BW_MAX);
  return base.map(function (r, i) {
    if (fk) return r2(femaleKg(fk, bc, i) / bc);
    if (rk) return r2(r * femaleKg(rk, bc, i) / (STRENGTH_STANDARDS[MALE_KEYS[rk]][i] * bc));
    // Bodyweight-loaded lifts rate total (bodyweight + added) over bodyweight, so the ratio can never
    // drop below 1.0: scale only the added-load part. Scaling the whole ratio would rate a bare
    // bodyweight rep as Intermediate and hide the lower levels.
    if (loaded) return r2(1 + (r - 1) * femaleFactor(bw, i));
    return r2(r * femaleFactor(bw, i));
  });
}
function rateLift(name, e1rmKg, bw, sex) {
  var e = num(e1rmKg), w = num(bw), out;
  if (w <= 0 || e <= 0) return null;
  var loaded = has(BODYWEIGHT_LOADED, name);
  var th = standardsFor(name, w, sex);
  if (!th) return null;
  var total = loaded ? e + w : e, ratio = bwRatio(name, e, w), idx = -1, i;
  for (i = 0; i < th.length; i++) if (ratio >= th[i]) idx = i;
  var nextLevel = idx + 1 < th.length ? LEVELS[idx + 1] : null;
  var floor = idx >= 0 ? th[idx] : 0;
  var progress = idx + 1 < th.length ? (ratio - floor) / (th[idx + 1] - floor) : 1;
  var kg = idx + 1 < th.length ? (th[idx + 1] - ratio) * w : 0;
  out = {
    exercise: name, e1rm: e, total_kg: total, bodyweight_loaded: loaded, ratio: ratio,
    level: idx >= 0 ? LEVELS[idx] : 'Untrained', level_index: idx, next_level: nextLevel,
    next_ratio: idx + 1 < th.length ? th[idx + 1] : null, kg_to_next: Math.max(0, kg),
    progress_in_level: clamp(progress, 0, 1), thresholds: th,
    approx: has(APPROX, name) && !has(STRENGTH_STANDARDS, name) && !loaded
  };
  return out;
}
function score(r) { return r.level_index >= 0 ? r.level_index + r.progress_in_level : r.progress_in_level - 1; }

/* ---------- strength per kg bodyweight (phase T) ---------- */

/* The ratio the strength standards rate against: a bodyweight-loaded lift counts the added plate plus the
 * lifter, every other lift counts on its own. One copy — rateLift and the per-bodyweight chart both read it. */
function bwRatio(name, e1rmKg, bwKg) {
  var e = num(e1rmKg), w = num(bwKg);
  if (!(e > 0) || !(w > 0)) return null;
  return (has(BODYWEIGHT_LOADED, name) ? e + w : e) / w;
}
/* The latest weigh-in on the log (the fallback bodyweight when no weigh-in sits near a session). */
function latestWeighIn(log) {
  var best = null, L = asArray(log), i, x;
  for (i = 0; i < L.length; i++) {
    x = L[i];
    if (!x || !x.date || !(num(x.kg) > 0)) continue;
    if (!best || String(x.date) > best.date) best = {kg: num(x.kg), date: String(x.date)};
  }
  return best;
}
/* The weigh-in nearest `date` within `days` days (a tie goes to the earlier one), else null. */
function weighInNear(log, date, days) {
  var t = date ? new Date(String(date) + 'T12:00:00').getTime() : NaN;
  if (!isFinite(t)) return null;
  var L = asArray(log), limit = (days == null ? 14 : num(days)) * 86400000;
  var best = null, gap = Infinity, i, x, g;
  for (i = 0; i < L.length; i++) {
    x = L[i];
    if (!x || !x.date || !(num(x.kg) > 0)) continue;
    g = Math.abs(new Date(String(x.date) + 'T12:00:00').getTime() - t);
    if (!isFinite(g)) continue;
    if (g < gap || (g === gap && best && String(x.date) < best.date)) { best = {kg: num(x.kg), date: String(x.date)}; gap = g; }
  }
  if (!best || gap > limit) return null;
  best.days = Math.round(gap / 86400000);
  return best;
}
/* The e1RM chart's "÷ bodyweight" series: one point per session, divided by the bodyweight written
 * nearest that session (within `days`). A session with no weigh-in nearby uses the current weight and is
 * marked approx. Bodyweight-loaded lifts use bwRatio, so the points line up with the standards' ratios. */
function perBodyweight(series, weighIns, opts) {
  opts = opts || {};
  var days = opts.days == null ? 14 : num(opts.days), cur = num(opts.bodyweight);
  var last = latestWeighIn(weighIns), fallback = cur > 0 ? cur : (last ? last.kg : 0), out = [];
  asArray(series).forEach(function (s) {
    if (!s || !s.date || !(num(s.e1rm) > 0)) return;
    var n = weighInNear(weighIns, s.date, days), bw = n ? n.kg : fallback;
    var ratio = bwRatio(opts.name, s.e1rm, bw);
    if (ratio == null) return;
    out.push({date: s.date, e1rm: num(s.e1rm), bw: bw, ratio: r2(ratio), approx: !n,
      bwDate: n ? n.date : null, pr: !!s.pr});
  });
  return out;
}
/* The Strength card's one line: the lift that best represents the person (a main lift first, then the
 * highest-rated muscle), its e1RM ÷ bodyweight, and the same lift about `weeks` ago when there is history
 * for it. Reuses bwRatio (the standards' own ratio) — no new formula, nothing stored. */
function bwStrength(levels, sessions, weighIns, opts) {
  opts = opts || {};
  var now = opts.now == null ? Date.now() : num(opts.now), cur = num(opts.bodyweight);
  var mains = {}, pick = null, m, x, c;
  MAIN_LIFTS.forEach(function (n) { mains[n] = 1; });
  for (m in (levels || {})) {
    if (!has(levels, m)) continue;
    x = levels[m];
    if (!x || !x.lift || !(num(x.e1rm) > 0)) continue;
    c = {lift: x.lift, level: x.level, e1rm: num(x.e1rm), date: x.date || null,
      score: num(x.score), main: has(mains, x.lift) ? 1 : 0};
    if (!pick || c.main > pick.main || (c.main === pick.main && c.score > pick.score)) pick = c;
  }
  if (!pick) return null;
  var last = latestWeighIn(weighIns), noBw = !(cur > 0);
  var bw = noBw ? (last ? last.kg : 0) : cur, ratio = bwRatio(pick.lift, pick.e1rm, bw);
  if (ratio == null) return null;
  var out = {lift: pick.lift, level: pick.level, e1rm: pick.e1rm, date: pick.date, bw: bw,
    ratio: r2(ratio), loaded: has(BODYWEIGHT_LOADED, pick.lift), approx: noBw, then: null};
  var weeks = opts.weeks == null ? 12 : num(opts.weeks);
  var span = (opts.span == null ? 4 : num(opts.span)) * 7 * 86400000;   // 4 weeks of sessions around the 12-week mark
  var hist = exerciseHistory(pick.lift, {sessions: sessions || []}).sessions;
  if (weeks > 0 && hist.length > 1) {
    var ref = dateStr(new Date(now - weeks * 7 * 86400000)), from = dateStr(new Date(now - weeks * 7 * 86400000 - span));
    var i, best = null;
    for (i = 0; i < hist.length; i++)
      if (hist[i].date <= ref && hist[i].date >= from && (!best || hist[i].e1rm > best.e1rm)) best = hist[i];
    if (best) {
      var n = weighInNear(weighIns, best.date, 14), bwThen = n ? n.kg : bw;
      var rThen = bwRatio(pick.lift, best.e1rm, bwThen);
      if (rThen != null) out.then = {ratio: r2(rThen), date: best.date, e1rm: best.e1rm, bw: bwThen, approx: !n};
    }
  }
  return out;
}

function bestEntry(v) {
  if (Array.isArray(v)) return {e: num(v[0]), w: num(v[1]), r: num(v[2]), date: v[3] || '0000-01-01'};
  if (v && typeof v === 'object') return {e: num(has(v, 'e1rm') ? v.e1rm : v.est_1rm), w: num(v.w), r: num(v.r), date: v.date || v.date_str || '0000-01-01'};
  return {e: num(v), w: 0, r: 0, date: '0000-01-01'};
}
function bestsUntil(sessions, until, seedBests) {
  var best = {}, name, v, i, j, s, sets, x, e;
  for (name in (seedBests || {})) {
    if (!has(seedBests, name)) continue;
    v = bestEntry(seedBests[name]);
    if (v.e > 0 && (!best[name] || v.e > best[name][0])) best[name] = [v.e, v.w, v.r, v.date];
  }
  for (i = 0; i < sessions.length; i++) {
    s = sessions[i];
    if (until != null && s.start > until) break;
    for (name in s.exercises) {
      if (!has(s.exercises, name)) continue;
      sets = s.exercises[name];
      for (j = 0; j < sets.length; j++) {
        x = sets[j];
        if (x.set_type === 'warmup' || setR(x) <= 0) continue;
        e = e1rm(setW(x), setR(x));
        if (e > (best[name] ? best[name][0] : 0)) best[name] = [e, setW(x), setR(x), s.date_str];
      }
    }
  }
  return best;
}
function muscleLevels(bests, bw, custom, sex) {
  var out = {}, m, lifts, cands, i, r, official, b, name, info, be, cm, extra = {};
  cm = customMap(custom);
  // A custom lift with a reference max can rate its main muscle using that muscle's yardstick.
  // Unrated custom lifts never reach this list, so they only affect volume/history.
  for (name in cm) {
    if (!has(cm, name) || !has(bests, name)) continue;
    info = cm[name]; be = bestEntry(bests[name]);
    if (be.e <= 0 || !asArray(info && info.primary).length) continue;
    for (i = 0; i < info.primary.length; i++) {
      m = info.primary[i]; lifts = MUSCLE_LIFTS[m];
      if (!lifts || !lifts.length || !has(MUSCLE_LIFTS, m)) continue;
      r = rateLift(lifts[0], be.e, bw, sex);
      if (!r) continue;
      r.exercise = name; r.approx = true; r.score = r2(score(r));
      r.w = be.w; r.r = be.r; r.date = be.date;
      (extra[m] || (extra[m] = [])).push(r);
    }
  }
  for (m in MUSCLE_LIFTS) {
    if (!has(MUSCLE_LIFTS, m)) continue;
    lifts = MUSCLE_LIFTS[m]; cands = [];
    for (i = 0; i < lifts.length; i++) {
      if (!has(bests, lifts[i])) continue;
      be = bestEntry(bests[lifts[i]]);
      r = rateLift(lifts[i], be.e, bw, sex);
      if (!r) continue;
      r.score = r2(score(r)); r.w = be.w; r.r = be.r; r.date = be.date;
      cands.push(r);
    }
    if (extra[m]) cands = cands.concat(extra[m]);
    official = cands.filter(function (c) { return !c.approx; });
    cands = official.length ? official : cands;  // official standards win over approximate ones
    if (!cands.length) continue;
    b = cands[0];
    for (i = 1; i < cands.length; i++) if (cands[i].score > b.score) b = cands[i];
    out[m] = {level: b.level, level_index: b.level_index, score: b.score, lift: b.exercise,
      e1rm: r1(b.e1rm), w: b.w, r: b.r, date: b.date, next_level: b.next_level,
      kg_to_next: r1(b.kg_to_next), progress: r2(b.progress_in_level), approx: b.approx};
  }
  return out;
}
function overall(levels) {
  var vals = keys(levels).map(function (m) { return num(levels[m].score); });
  if (!vals.length) return {score: 0, lv: 1, xp: 0, tier: 'Untrained', tier_index: -1};
  var sc = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
  var ti = sc >= 0 ? clamp(Math.floor(sc), -1, 4) : -1;
  var raw = sc * 10;
  var lv = clamp((raw >= 0 ? Math.floor(raw) : Math.ceil(raw)) + 1, 1, 50);
  var xp = r2(raw - (raw >= 0 ? Math.floor(raw) : Math.ceil(raw)));
  return {score: Math.round(sc * 1000) / 1000, lv: lv, xp: xp, tier: ti >= 0 ? LEVELS[ti] : 'Untrained', tier_index: ti};
}

/* ---------- Progress screen data (mirrors gym_api.stats) */
// Effort rating (RPE 1-10) of one set, or null when it wasn't rated (as gym_api._set_rpe).
function setRpe(x) {
  var v = x && x.rpe != null && x.rpe !== '' ? Number(x.rpe) : NaN;
  return isFinite(v) && v >= 1 && v <= 10 ? v : null;
}
function stats(sessions, bodyweights) {
  sessions = normalizeSessions(sessions);
  var workouts = [], ex = {}, order = [], prs = [], repBest = {}, i, name;
  for (i = 0; i < sessions.length; i++) {
    var s = sessions[i];
    if (SKIP_TITLES.test(s.title)) continue;
    var sets = 0, reps = 0, vol = 0;
    for (name in s.exercises) {
      if (!has(s.exercises, name)) continue;
      var ss = s.exercises[name];
      if (!ss || !ss.length || !isStrength(ss)) continue;
      var work = workSets(ss), v = 0, top = null, topE = -1, heavy = 0, j, x, e;
      var rb = repBest[name] || (repBest[name] = {}), thisW = {}, thisWk = [];
      for (j = 0; j < work.length; j++) {
        x = work[j]; sets++; reps += setR(x); v += setW(x) * setR(x);
        e = e1rm(setW(x), setR(x));
        if (top === null || e > topE || (e === topE && setW(x) > setW(top))) { top = x; topE = e; }
        if (setW(x) > heavy) heavy = setW(x);
        // rep record: the best rep count at exactly this weight in this workout (one event per weight per workout)
        var wk = wkey(setW(x)), wr = setR(x);
        if (num(setW(x)) > 0 && wr > 0) {
          if (!has(thisW, wk)) { thisW[wk] = {w: setW(x), r: wr, x: x}; thisWk.push(wk); }
          else if (wr > thisW[wk].r) { thisW[wk] = {w: setW(x), r: wr, x: x}; }
        }
      }
      vol += v;
      var r = ex[name];
      if (!r) { r = ex[name] = {name: name, sessions: 0, first_date: s.date_str, last_date: null, best_e1rm: 0, best_e1rm_date: null,
        heaviest: 0, heaviest_date: null, best_volume: 0, total_reps: 0, total_volume: 0}; order.push(name); }
      var isE = r.sessions && topE > r.best_e1rm && r.best_e1rm > 0;
      if (isE)
        prs.push({date: s.date_str, ex: name, kind: 'e1rm', w: setW(top), r: setR(top), e1rm: topE, rpe: setRpe(top)});
      var isW = false, hs = null;
      if (r.sessions && heavy > r.heaviest && r.heaviest > 0) {
        isW = true;
        var hr = 0;
        hs = null;
        for (j = 0; j < work.length; j++) if (setW(work[j]) === heavy && (hs === null || setR(work[j]) > hr)) { hr = setR(work[j]); hs = work[j]; }
        prs.push({date: s.date_str, ex: name, kind: 'weight', w: heavy, r: hr, e1rm: topE, rpe: setRpe(hs)});
      }
      // rep records (phase M): more reps than ever at a weight that was lifted in an earlier workout.
      // The set that just earned the e1RM / heaviest record keeps that one kind, like the live markPr's priority.
      for (j = 0; j < thisWk.length; j++) {
        var kw = thisWk[j], cw = thisW[kw], was = rb[kw];
        if (was != null && cw.r > num(was) && !(isE && cw.x === top) && !(isW && cw.x === hs))
          prs.push({date: s.date_str, ex: name, kind: 'reps', w: cw.w, r: cw.r, e1rm: e1rm(cw.w, cw.r), rpe: setRpe(cw.x)});
        rb[kw] = Math.max(was == null ? 0 : num(was), cw.r);
      }
      if (topE > r.best_e1rm) { r.best_e1rm = topE; r.best_e1rm_date = s.date_str; }
      if (heavy > r.heaviest) { r.heaviest = heavy; r.heaviest_date = s.date_str; }
      r.best_volume = Math.max(r.best_volume, pyRound(v));
      r.sessions++; r.last_date = s.date_str;
      for (j = 0; j < work.length; j++) r.total_reps += setR(work[j]);
      r.total_volume += pyRound(v);
    }
    if (sets) workouts.push({date: s.date_str, title: s.title, minutes: num(s.duration_min) || 0, sets: sets, reps: reps, volume: pyRound(vol)});
  }
  var exercises = order.map(function (n) { return ex[n]; }).sort(function (a, b) {
    return (b.sessions - a.sessions) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
  return {workouts: workouts, exercises: exercises, prs: prs, bodyweight: asArray(bodyweights).slice()};
}

/* ---------- session normalisation (live CSV shapes -> one shape) ---------- */

// warmList = the planned warm-up sets that warmDone indexes into (live sessions); as gym_api._write_csv
function canonSets(raw, warmDone, warmList, name) {
  var out = [], i, x;
  for (i = 0; i < asArray(raw).length; i++) {
    x = raw[i];
    var cs = {weight_kg: setW(x), reps: setR(x), set_type: setTag(x.set_type),
      distance_km: num(has(x, 'distance_km') ? x.distance_km : x.km),
      set_index: has(x, 'set_index') ? num(x.set_index) : i,
      duration_seconds: num(has(x, 'duration_seconds') ? x.duration_seconds : x.sec), rpe: has(x, 'rpe') ? x.rpe : null,
      t: x.t || null, pr: x.pr || null};
    if (isCardioSet(x)) { cs.mode = x.mode; cs.kmh = num(x.kmh); cs.kcal = num(x.kcal); cs.inc = num(x.inc); }
    if (name && isTimed(name)) cs.timed = 1;
    out.push(cs);
  }
  var wd = asArray(warmDone).slice().sort(function (a, b) { return a - b; });
  for (i = 0; i < wd.length; i++) {
    var k = +wd[i], w = asArray(warmList)[k];
    if (w) out.push({weight_kg: setW(w), reps: setR(w), set_type: 'warmup', distance_km: 0,
      set_index: k, duration_seconds: 0, rpe: null, t: null, pr: null});
  }
  return out;
}
function normalizeSession(s) {
  if (!s) return null;
  var start = num(has(s, 'start') ? s.start : (has(s, 'started') ? s.started : parseAppDate(s.start_time)), 0);
  if (!start && s.date_str) start = new Date(s.date_str + 'T00:00:00').getTime() || 0;
  var end = num(has(s, 'end') ? s.end : (has(s, 'ended') ? s.ended : parseAppDate(s.end_time)), 0);
  var title = s.title || s.routine || 'Workout';
  var ex = {}, name, sets, notes = {};
  if (Array.isArray(s.exercises)) {
    for (var i = 0; i < s.exercises.length; i++) {
      var e = s.exercises[i];
      if (!e || !e.name) continue;
      ex[e.name] = canonSets(e.done || [], e.warm_done || [], e.warmup || [], e.name);
      if (cleanNote(e.session_note) && !e.cardio) notes[e.name] = cleanNote(e.session_note);   // phase W
    }
  } else {
    keys(s.exNotes).forEach(function (n) { if (cleanNote(s.exNotes[n])) notes[n] = cleanNote(s.exNotes[n]); });
    for (name in (s.exercises || {})) {
      if (!has(s.exercises, name)) continue;
      ex[name] = canonSets(s.exercises[name], null, null, name);
    }
  }
  var totalSets = 0, volume = 0;
  for (name in ex) {
    if (!has(ex, name)) continue;
    sets = ex[name]; totalSets += sets.length;
    for (var j = 0; j < sets.length; j++) volume += sets[j].weight_kg * sets[j].reps;
  }
  return {
    id: s.id || null, start: start, end: end,
    date_str: s.date_str || dateStr(new Date(start || Date.now())),
    title: title, day: s.day || new Date(start || Date.now()).toLocaleString('en-GB', {weekday: 'long'}),
    exercises: ex, notes: notes, total_sets: has(s, 'total_sets') ? num(s.total_sets) : totalSets,
    total_volume_kg: has(s, 'total_volume_kg') ? num(s.total_volume_kg) : volume,
    duration_min: has(s, 'duration_min') ? num(s.duration_min) : (end && start ? rnd((end - start) / 60000) : 0),
    live: Array.isArray(s.exercises) ? s : null
  };
}
function normalizeSessions(sessions) {
  return asArray(sessions).map(normalizeSession).filter(function (s) { return !!s; })
    .sort(function (a, b) { return a.start - b.start; });
}
function isStrength(sets) {
  var i, work = false;
  for (i = 0; i < sets.length; i++) {
    if (isCardioSet(sets[i]) || num(sets[i].distance_km) > 0) return false;
    if (setR(sets[i]) > 0) work = true;
    else if (sets[i].timed && setSec(sets[i]) > 0) work = true;   // a timed hold (marked by canonSets)
  }
  return work;
}
function workSets(sets) {
  var w = sets.filter(function (s) { return s.set_type !== 'warmup'; });
  return w.length ? w : sets;
}

/* ---------- workout history search (phase V) ----------
 * The one copy of "find a workout": Recent workouts -> See all and the calendar's Table view both
 * ask this. A plain case-insensitive substring match on the workout title, its notes and every
 * exercise name (the canonical session map, a list of names, or an editor's [{name}] rows).
 * search(items, q, opts) returns copies of the matching items newest first, at most `max` (50 by
 * default); each copy carries `hit` = {field: 'title'|'exercise'|'notes', text} so a list can say
 * why it matched. An empty query matches nothing. Nothing is stored, sorted or recomputed.
 */
function searchText(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();
}
function searchNames(s) {
  var ex = s && s.exercises, out = [], i, n;
  if (Array.isArray(ex)) {
    for (i = 0; i < ex.length; i++) {
      var e = ex[i];
      if (typeof e === 'string') { if (e) out.push(e); }
      else if (e && e.name) out.push(String(e.name));
    }
  } else if (ex && typeof ex === 'object') {
    for (n in ex) if (has(ex, n) && n) out.push(String(n));
  }
  return out;
}
function searchStart(s) {
  var x = num(s && s.start);
  if (!x) {
    var d = s && (s.date || s.date_str);
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(d))) x = new Date(String(d) + 'T12:00:00').getTime() || 0;
  }
  return x;
}
function search(items, q, opts) {
  opts = opts || {};
  var max = opts.max == null ? 50 : Math.max(0, Math.round(num(opts.max)));
  var needle = searchText(q), out = [];
  if (!needle || !max) return out;
  asArray(items).forEach(function (s) {
    if (!s) return;
    var hit = null, title = String(s.title || '');
    if (searchText(title).indexOf(needle) >= 0) hit = {field: 'title', text: title};
    if (!hit) {
      var names = searchNames(s);
      for (var i = 0; i < names.length && !hit; i++) {
        if (searchText(names[i]).indexOf(needle) >= 0) hit = {field: 'exercise', text: names[i]};
      }
    }
    if (!hit && s.note && searchText(s.note).indexOf(needle) >= 0) hit = {field: 'notes', text: String(s.note)};
    if (!hit) return;
    var copy = {}, k;
    for (k in s) if (has(s, k)) copy[k] = s[k];
    copy.hit = hit;
    out.push(copy);
  });
  out.sort(function (a, b) { return searchStart(b) - searchStart(a); });
  return out.slice(0, max);
}

/* ---------- week streaks (phase S) -----------------------------------------
 * The trophy wall shows the longest run of weeks with any work, and the achievements read the same
 * weeks, so the rule lives here once. `weekTrained` = that week has a muscle with sets logged;
 * `longestStreak(weeks)` returns {weeks, from, to} with the first and last week keys of the best run. */
function weekTrained(week) {
  var s = (week && week.sets) || {}, k;
  for (k in s) if (has(s, k) && num(s[k]) > 0) return true;
  return false;
}
function longestStreak(weeks) {
  var best = {weeks: 0, from: null, to: null}, run = 0, start = null, i, w, list = asArray(weeks);
  for (i = 0; i < list.length; i++) {
    w = list[i];
    if (weekTrained(w)) {
      if (!run) start = w.week;
      run++;
      if (run > best.weeks) best = {weeks: run, from: start, to: w.week};
    } else run = 0;
  }
  return best;
}

/* ---------- workout ratings (phase R) ---------------------------------------
 * A session you enjoyed: one small map {<start_time>: 1-5}. It is keyed by the workout's start time,
 * so an edit that keeps the start keeps the rating and a deleted workout takes it with it.
 * Device-local: never written into the Hevy CSV, never in the friends snapshot. */
function ratingKey(start) { var v = Math.round(num(start)); return v > 0 ? String(v) : ''; }
function cleanRatings(raw) {
  var out = {}, src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  Object.keys(src).forEach(function (k) {
    var ks = ratingKey(k), v = Math.round(num(src[k]));
    if (ks && v >= 1 && v <= 5) out[ks] = v;
  });
  return out;
}
function ratingOf(ratings, start) {
  var k = ratingKey(start), v = ratings && typeof ratings === 'object' ? Math.round(num(ratings[k])) : 0;
  return v >= 1 && v <= 5 ? v : 0;
}
/* Pure: returns a NEW map with the rating set (stars 0/null removes it). */
function setRating(ratings, start, stars) {
  var out = cleanRatings(ratings), k = ratingKey(start), v = Math.round(num(stars));
  if (!k) return out;
  if (v >= 1 && v <= 5) out[k] = v; else delete out[k];
  return out;
}
/* The rated sessions in [from, to] (local date strings; either may be omitted), newest first.
 * Unrated sessions are left out, so an average is never dragged down by "not rated". */
function ratedSessions(sessions, ratings, from, to) {
  sessions = normalizeSessions(sessions);
  var out = [], i;
  for (i = 0; i < sessions.length; i++) {
    var s = sessions[i], v = ratingOf(ratings, s.start);
    if (!v || (from && s.date_str < from) || (to && s.date_str > to)) continue;
    out.push({start: s.start, date: s.date_str, title: s.title, stars: v});
  }
  return out.sort(function (a, b) { return b.start - a.start; });
}
function ratingAvg(list) {
  var t = 0, i;
  list = asArray(list);
  for (i = 0; i < list.length; i++) t += num(list[i].stars);
  return list.length ? t / list.length : null;
}

function bodyWeek(sessions, days, custom) {
  days = days || 7;
  var now = Date.now(), out = {}, m, i, name, sets, mm, n, k, age, d;
  for (m in MUSCLES) if (has(MUSCLES, m)) out[m] = {sets: 0, days_since: null};
  sessions = normalizeSessions(sessions);
  for (i = 0; i < sessions.length; i++) {
    age = (now - sessions[i].start) / 86400000;
    for (name in sessions[i].exercises) {
      if (!has(sessions[i].exercises, name)) continue;
      sets = sessions[i].exercises[name];
      if (!isStrength(sets)) continue;
      mm = musclesFor(name, custom); n = workSets(sets).length;
      for (k = 0; k < mm.primary.length; k++) {
        m = mm.primary[k];
        if (!has(out, m)) continue;
        if (age <= days) out[m].sets += n;
        d = age > 0 ? Math.floor(age) : Math.ceil(age);   // Python int(age)
        if (out[m].days_since === null || d < out[m].days_since) out[m].days_since = d;
      }
      for (k = 0; k < mm.secondary.length; k++) {
        m = mm.secondary[k];
        if (!has(out, m)) continue;
        if (age <= days) out[m].sets += n * 0.5;
        d = age > 0 ? Math.floor(age) : Math.ceil(age);
        if (out[m].days_since === null || d < out[m].days_since) out[m].days_since = d;
      }
    }
  }
  for (m in out) if (has(out, m)) out[m].sets = r1(out[m].sets);
  return out;
}
function weekStats(sessions) {
  var monday = weekStart(Date.now()), wk = [], last = null, i;
  sessions = normalizeSessions(sessions);
  for (i = 0; i < sessions.length; i++) {
    if (sessions[i].start >= monday && !SKIP_TITLES.test(sessions[i].title)) wk.push(sessions[i]);
    if (!SKIP_TITLES.test(sessions[i].title) && (!last || sessions[i].start > last.start)) last = sessions[i];
  }
  var out = {workouts: wk.length,
    sets: wk.reduce(function (a, s) { return a + num(s.total_sets); }, 0),
    volume: rnd(wk.reduce(function (a, s) { return a + num(s.total_volume_kg); }, 0)),
    last_date: last ? last.date_str : null, last_title: last ? last.title : null};
  var r = weekRhythm(sessions.filter(function (s) { return !SKIP_TITLES.test(s.title); }), monday, wk.length);
  for (var k in r) if (has(r, k)) out[k] = r[k];
  return out;
}
// Weekly averages over COMPLETE Mon-Sun weeks, only weeks since the first workout. Mirrors gym_api._week_rhythm.
function weekRhythm(counted, monday, thisWeek) {
  var weeks = [], k, i;
  for (k = 12; k >= 1; k--) {
    var d0 = new Date(monday); d0.setDate(d0.getDate() - 7 * k);
    var d1 = new Date(d0); d1.setDate(d1.getDate() + 7);
    var ss = counted.filter(function (s) { return s.start >= d0.getTime() && s.start < d1.getTime(); });
    weeks.push({week: dateStr(d0), workouts: ss.length, sets: ss.reduce(function (a, s) { return a + num(s.total_sets); }, 0)});
  }
  var first = null;
  for (i = 0; i < counted.length; i++) if (first === null || counted[i].start < first) first = counted[i].start;
  var firstWeek = first === null ? null : dateStr(new Date(weekStart(first)));
  function avg(n, key) {
    var span = weeks.slice(-n).filter(function (w) { return firstWeek !== null && w.week >= firstWeek; });
    return span.length ? Math.round(10 * span.reduce(function (a, w) { return a + w[key]; }, 0) / span.length) / 10 : null;
  }
  var streak = thisWeek ? 1 : 0;
  for (i = weeks.length - 1; i >= 0 && weeks[i].workouts; i--) streak++;
  return {avg_workouts_4w: avg(4, 'workouts'), avg_workouts_12w: avg(12, 'workouts'), avg_sets_4w: avg(4, 'sets'),
    streak_weeks: streak, best_week: weeks.reduce(function (m, w) { return Math.max(m, w.workouts); }, 0), weeks: weeks};
}

// Full progress object (same shape as /api/gym/progress).
function progress(opts) {
  opts = opts || {};
  var sessions = normalizeSessions(opts.sessions);
  var sex = opts.sex === 'female' || opts.sex === 'male' ? opts.sex : null;
  var bw = num(opts.bodyweight) > 0 ? num(opts.bodyweight) : (sex === 'female' ? 65 : 75);
  var seed = opts.seedBests || {}, custom = opts.custom;
  var now = Date.now();
  var levels = muscleLevels(bestsUntil(sessions, null, seed), bw, custom, sex);
  var ov = overall(levels), weeks = [], sets, m, i, j;
  if (sessions.length) {
    var wk = weekStart(sessions[0].start), end, guard = 0;
    while (wk <= now && guard++ < 800) {
      end = wk + 7 * 86400000; sets = {};
      var groups = {push: 0, pull: 0, legs: 0, core: 0}, gc, g;
      for (i = 0; i < sessions.length; i++) {
        if (sessions[i].start < wk || sessions[i].start >= end) continue;
        for (m in sessions[i].exercises) {
          var setsFor = sessions[i].exercises[m];
          if (!isStrength(setsFor)) continue;
          var mm = musclesFor(m, custom), n = workSets(setsFor).length, k;
          for (k = 0; k < mm.primary.length; k++) sets[mm.primary[k]] = (sets[mm.primary[k]] || 0) + n;
          for (k = 0; k < mm.secondary.length; k++) sets[mm.secondary[k]] = (sets[mm.secondary[k]] || 0) + n * 0.5;
          gc = groupCredit(mm);
          for (g in gc) if (has(gc, g)) groups[g] += n * gc[g];
        }
      }
      for (m in sets) if (has(sets, m)) sets[m] = r1(sets[m]);
      var sc = overall(muscleLevels(bestsUntil(sessions, end, seed), bw, custom, sex));
      for (g in groups) if (has(groups, g)) groups[g] = r1(groups[g]);
      weeks.push({week: dateStr(new Date(wk)), sets: sets, groups: groups, score: sc.score, lv: sc.lv});
      wk = end;
    }
  }
  var then = muscleLevels(bestsUntil(sessions, now - 30 * 86400000, seed), bw, custom, sex);
  var gains = keys(levels).map(function (x) {
    return {muscle: x, gain: levels[x].score - (then[x] ? then[x].score : levels[x].score)};
  }).sort(function (a, b) { return b.gain - a.gain; });
  var most = gains.length && gains[0].gain > 0.05 ? {muscle: gains[0].muscle, gain: r2(gains[0].gain)} : null;
  var recent = {};
  for (i = Math.max(0, weeks.length - 4); i < weeks.length; i++)
    for (m in weeks[i].sets) if (has(weeks[i].sets, m)) recent[m] = (recent[m] || 0) + weeks[i].sets[m];
  function sumSet(map) {
    return Object.keys(map).reduce(function (a, x) { return a + (recent[x] || 0); }, 0);
  }
  var weakest = null, strongest = null;
  keys(levels).forEach(function (x) {
    if (weakest === null || levels[x].score < levels[weakest].score) weakest = x;
    if (strongest === null || levels[x].score > levels[strongest].score) strongest = x;
  });
  return {bodyweight: bw, muscles: levels, overall: ov, weeks: weeks, most_improved: most,
    balance: {push: rnd(sumSet(PUSH)), pull: rnd(sumSet(PULL)), upper: rnd(sumSet(UPPER)), lower: rnd(sumSet(LOWER))},
    weakest: weakest, strongest: strongest, levels: LEVELS,
    benchmarks: {sex: sex || 'unisex', source: sex === 'female' ? 'ExRx women 18-39 (estimate)' : 'men\'s 18-39 bodyweight table (estimate)'}};
}

/* ---------- effort trend per lift (phase U) ----------
 * "The same weight feels easier". One rule for the exercise sheet and the wrap-up:
 * effortSets(sessions, name) gives a lift's rated work sets (warm-ups and unrated sets out, as
 * GymCore.history's `sets` carry them too); effortTrend(rows, opts) compares each weight rated in
 * the window with the latest time that same weight (within one 0.5 kg step) was rated at least
 * four weeks earlier. One row per weight, newest first, and only when the effort word changed, so a
 * row always reads something like "Hard in Oct -> Moderate now".
 * opts = {step, now, from, to, days (28), max (3)}
 * Returns [{w, reps, from:{date, x, rpe, word, month}, to:{...}, easier, harder, days}].
 */
function effortSets(sessions, name) {
  var all = normalizeSessions(sessions), out = [], i, j, ws, rpe;
  for (i = 0; i < all.length; i++) {
    ws = all[i].exercises[name];
    if (!ws || !isStrength(ws)) continue;
    ws = workSets(ws);
    for (j = 0; j < ws.length; j++) {
      rpe = setRpe(ws[j]);
      if (rpe === null || setW(ws[j]) <= 0 || setR(ws[j]) <= 0) continue;
      out.push({date: all[i].date_str, x: all[i].start, w: setW(ws[j]), r: setR(ws[j]), rpe: rpe});
    }
  }
  return out;
}
function effortTrend(rows, opts) {
  opts = opts || {};
  var stepKg = num(opts.step) > 0 ? num(opts.step) : 0.5;
  var gap = num(opts.days) > 0 ? num(opts.days) : 28;
  var now = opts.now == null ? Date.now() : num(opts.now);
  var from = opts.from == null ? 0 : num(opts.from);
  var to = opts.to == null ? now : num(opts.to);
  var max = opts.max == null ? 3 : Math.max(0, Math.round(num(opts.max)));
  var DAY = 86400000, i, j, o, key, seen = {}, out = [];
  var all = asArray(rows).map(function (r) {
    var x = r && r.x != null ? num(r.x) : (r && r.date ? new Date(String(r.date) + 'T12:00:00').getTime() : NaN);
    return {x: x, date: r && r.date, w: num(r.w), r: Math.round(num(r.r)), rpe: setRpe(r)};
  }).filter(function (r) { return r.x > 0 && r.w > 0 && r.rpe !== null; })
    .sort(function (a, b) { return a.x - b.x; });
  /* one observation per session and weight: the average effort there, and the most reps */
  var obs = [], byKey = {}, a;
  for (i = 0; i < all.length; i++) {
    o = all[i];
    key = (o.date || dateStr(new Date(o.x))) + '|' + Math.round(o.w / stepKg);
    a = byKey[key];
    if (!a) { a = byKey[key] = {x: o.x, date: o.date || dateStr(new Date(o.x)), w: o.w, reps: 0, sum: 0, n: 0}; obs.push(a); }
    a.sum += o.rpe; a.n++; if (o.r > a.reps) a.reps = o.r; if (o.w > a.w) a.w = o.w;
  }
  obs.forEach(function (v) { v.rpe = pyRound(v.sum / v.n * 2) / 2; });
  /* newest rated weight first; "then" = the latest rating of that weight 4+ weeks before it */
  for (i = obs.length - 1; i >= 0; i--) {
    a = obs[i];
    if (a.x < from || a.x > to) continue;
    key = Math.round(a.w / stepKg);
    if (has(seen, key)) continue;
    seen[key] = 1;
    var then = null;
    for (j = 0; j < obs.length; j++) {
      o = obs[j];
      if (o.x > a.x - gap * DAY) break;
      if (Math.abs(o.w - a.w) > stepKg + 1e-9) continue;
      if (!then || o.x > then.x) then = o;
    }
    if (!then) continue;
    var lvThen = effortLevel(then.rpe), lvNow = effortLevel(a.rpe);
    if (lvThen === lvNow) continue;
    out.push({w: r1(a.w), reps: a.reps,
      from: {date: then.date, x: then.x, rpe: then.rpe, word: effortWord(then.rpe), month: MONTHS[parseInt(then.date.slice(5, 7), 10) - 1]},
      to: {date: a.date, x: a.x, rpe: a.rpe, word: effortWord(a.rpe), month: MONTHS[parseInt(a.date.slice(5, 7), 10) - 1]},
      easier: lvNow < lvThen, harder: lvNow > lvThen, days: Math.round((a.x - then.x) / DAY)});
    if (out.length >= max) break;
  }
  return out;
}

/* ---------- shared training insights (Wrap-up + Focus card) ----------
 * One place for the muscle/group maths both screens need. Warm-ups are always excluded and a secondary
 * muscle earns half a set, exactly like the body map (progress() weeks).
 * insights(sessions, {from, to, custom, seedBests, stallFrom, stallTo})
 *   from / to       ms bounds of the muscles + groups window (default: the last 4 weeks)
 *   stallFrom / to  ms bounds used for stalled lifts (default: the same window)
 * Returns {workouts, weeks, groups, muscles, perMuscleWeekly, weekSets, ratios, stalled, easier}.
 * `stalled` rows are {ex, sessions, best (e1RM before the window), top_w}, hardest first.
 * `easier` rows are lifts whose latest rating in the window at a weight beat the effort word from
 * 4+ weeks before: {ex, w, reps, from:{date,x,rpe,word,month}, to:{...}, days}, newest first.
 */
function insights(sessions, opts) {
  opts = opts || {};
  var all = normalizeSessions(sessions);
  var custom = opts.custom, seed = opts.seedBests || {};
  var to = opts.to == null ? Date.now() : num(opts.to, Date.now());
  var from = opts.from == null ? to - 28 * 86400000 : num(opts.from, to - 28 * 86400000);
  var stallTo = opts.stallTo == null ? to : num(opts.stallTo, to);
  var stallFrom = opts.stallFrom == null ? from : num(opts.stallFrom, from);
  var DAY = 86400000, i, j, m, g, name, mm, n, gc, s, idx;
  var inWin = [], workouts = 0;
  // warm-ups never count here; unlike workSets(), an all-warm-up exercise must stay at zero
  function workOnly(list) { return asArray(list).filter(function (x) { return x.set_type !== 'warmup'; }); }

  for (i = 0; i < all.length; i++) {
    s = all[i];
    if (s.start < from || s.start > to) continue;
    inWin.push(s);
    if (!SKIP_TITLES.test(s.title)) workouts++;
  }

  /* group credit + per-muscle sets (primary 1, secondary 0.5) */
  var groups = {push: 0, pull: 0, legs: 0, core: 0}, muscles = {}, totalsByMuscle = {};
  for (i = 0; i < inWin.length; i++) {
    for (name in inWin[i].exercises) {
      if (!has(inWin[i].exercises, name) || !isStrength(inWin[i].exercises[name])) continue;
      mm = musclesFor(name, custom); n = workOnly(inWin[i].exercises[name]).length;
      if (!n) continue;
      for (j = 0; j < mm.primary.length; j++) {
        m = mm.primary[j];
        muscles[m] = (muscles[m] || 0) + n;
        totalsByMuscle[m] = (totalsByMuscle[m] || 0) + n;
      }
      for (j = 0; j < mm.secondary.length; j++) {
        m = mm.secondary[j];
        muscles[m] = (muscles[m] || 0) + n * 0.5;
        totalsByMuscle[m] = (totalsByMuscle[m] || 0) + n * 0.5;
      }
      gc = groupCredit(mm);
      for (g in gc) if (has(gc, g)) groups[g] += n * gc[g];
    }
  }
  for (m in muscles) if (has(muscles, m)) muscles[m] = r1(muscles[m]);
  for (g in groups) if (has(groups, g)) groups[g] = r1(groups[g]);

  /* weekly buckets (Monday-based, local time), oldest first, one row per muscle */
  var weekFrom = weekStart(from), weekTo = weekStart(to), weeks = [], w;
  for (w = weekFrom; w <= weekTo; w = w + 7 * DAY) weeks.push(w);
  if (!weeks.length) weeks.push(weekTo);
  var weekSets = {};
  for (m in MUSCLES) if (has(MUSCLES, m)) {
    weekSets[m] = [];
    for (i = 0; i < weeks.length; i++) weekSets[m].push(0);
  }
  for (i = 0; i < inWin.length; i++) {
    idx = Math.round((weekStart(inWin[i].start) - weekFrom) / (7 * DAY));
    if (idx < 0 || idx >= weeks.length) continue;
    for (name in inWin[i].exercises) {
      if (!has(inWin[i].exercises, name) || !isStrength(inWin[i].exercises[name])) continue;
      mm = musclesFor(name, custom); n = workOnly(inWin[i].exercises[name]).length;
      if (!n) continue;
      for (j = 0; j < mm.primary.length; j++) if (has(weekSets, mm.primary[j])) weekSets[mm.primary[j]][idx] += n;
      for (j = 0; j < mm.secondary.length; j++) if (has(weekSets, mm.secondary[j])) weekSets[mm.secondary[j]][idx] += n * 0.5;
    }
  }
  var perMuscleWeekly = {};
  for (m in MUSCLES) if (has(MUSCLES, m)) perMuscleWeekly[m] = r1((totalsByMuscle[m] || 0) / weeks.length);

  /* balanced-training ratios, compared with the person's own training only */
  var upperSets = 0, lowerSets = 0;
  for (m in UPPER) if (has(UPPER, m)) upperSets += totalsByMuscle[m] || 0;
  for (m in LOWER) if (has(LOWER, m)) lowerSets += totalsByMuscle[m] || 0;
  function ratio(a, b) { return {a: r1(a), b: r1(b), value: b > 0 ? r2(a / b) : null}; }
  var ratios = {
    push_pull: ratio(groups.push, groups.pull),
    quad_ham: ratio(totalsByMuscle.quads || 0, totalsByMuscle.hamstrings || 0),
    upper_lower: ratio(upperSets, lowerSets)
  };

  /* stalled lifts: >=3 sessions in the stall window and no e1RM above the earlier best */
  var stalledBy = {};
  for (i = 0; i < all.length; i++) {
    s = all[i];
    if (s.start < stallFrom || s.start > stallTo) continue;
    for (name in s.exercises) {
      if (!has(s.exercises, name) || !isStrength(s.exercises[name])) continue;
      var ws = workOnly(s.exercises[name]);
      if (!ws.length) continue;
      var rec = stalledBy[name] || (stalledBy[name] = {sessions: 0, best: 0, top_w: 0});
      rec.sessions++;
      for (j = 0; j < ws.length; j++) {
        rec.best = Math.max(rec.best, e1rm(setW(ws[j]), setR(ws[j])));
        rec.top_w = Math.max(rec.top_w, setW(ws[j]));
      }
    }
  }
  var beforeWin = bestsUntil(all, stallFrom - 1, seed), stalled = [];
  keys(stalledBy).forEach(function (nm) {
    var r = stalledBy[nm], prior = beforeWin[nm] ? num(beforeWin[nm][0]) : 0;
    if (r.sessions < 3 || prior <= 0 || r.best > prior + 1e-9) return;
    stalled.push({ex: nm, sessions: r.sessions, best: r1(prior), top_w: r1(r.top_w)});
  });
  stalled.sort(function (a, b) {
    return (b.sessions - a.sessions) || (a.ex < b.ex ? -1 : a.ex > b.ex ? 1 : 0);
  });

  /* effort trend (phase U): lifts that felt easier at the same weight than 4+ weeks earlier.
   * Only the recent side of the comparison has to be inside the window; the "then" side can be older. */
  var ratedNames = {};
  for (i = 0; i < inWin.length; i++) {
    for (name in inWin[i].exercises) {
      if (!has(inWin[i].exercises, name) || has(ratedNames, name) || !isStrength(inWin[i].exercises[name])) continue;
      ratedNames[name] = 1;
    }
  }
  var easier = [];
  keys(ratedNames).forEach(function (nm) {
    var trend = effortTrend(effortSets(all, nm), {step: step(nm), now: to, from: from, to: to, max: 1});
    if (!trend.length || !trend[0].easier) return;
    var row = trend[0];
    easier.push({ex: nm, w: row.w, reps: row.reps, from: row.from, to: row.to, days: row.days});
  });
  easier.sort(function (a, b) { return (b.to.x - a.to.x) || (a.ex < b.ex ? -1 : a.ex > b.ex ? 1 : 0); });

  return {workouts: workouts, weeks: weeks.length, groups: groups, muscles: muscles,
    totalsByMuscle: totalsByMuscle, perMuscleWeekly: perMuscleWeekly, weekSets: weekSets,
    ratios: ratios, stalled: stalled, easier: easier};
}

/* ---------- Wrap-up (week / month / year) ----------
 * One pure, deterministic summary for the Wrap-up screen. Every input (including `now`) arrives through
 * opts so tools/test_wrap.js can pin the clock. Shapes mirror progress()/stats() so the screen can reuse
 * their helpers: totals follow stats() (strength workouts only), groups/muscles follow progress() weeks.
 * opts = {kind:'week'|'month'|'year', offset, now, sessions, bodyweights, custom, sex, bodyweight, seedBests}
 * Periods are local time; weeks are Monday-based (weekStart). offset 0 = the last COMPLETE period.
 * A year only counts as complete once its last workout exists; otherwise the wrap shows "YEAR so far".
 */
function wrap(opts) {
  opts = opts || {};
  var kind = opts.kind === 'month' || opts.kind === 'year' ? opts.kind : 'week';
  var offset = clamp(num(opts.offset, 0), 0, 200);
  var now = opts.now == null ? Date.now() : num(opts.now, Date.now());
  var sessions = normalizeSessions(opts.sessions);
  var custom = opts.custom, seed = opts.seedBests || {};
  var sex = opts.sex === 'female' || opts.sex === 'male' ? opts.sex : null;
  var bw = num(opts.bodyweight) > 0 ? num(opts.bodyweight) : (sex === 'female' ? 65 : 75);
  var DAY = 86400000, st = stats(sessions), i, j, k, m, g, mm, n, name, gc;
  var norm = kind === 'week' ? 'week' : kind;

  function dayStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function dayEnd(ms) { var d = new Date(ms); d.setHours(23, 59, 59, 999); return d.getTime(); }
  function shiftDays(ms, days) { var d = new Date(ms); d.setDate(d.getDate() + days); return d.getTime(); }
  function ds(ms) { return dateStr(new Date(ms)); }
  function isWorkoutSession(s) { return !SKIP_TITLES.test(s.title); }
  function isStrengthSession(s) { return isWorkoutSession(s); }
  function hasWorkouts(a, b) {
    for (var q = 0; q < sessions.length; q++) {
      var s = sessions[q];
      if (s.start >= a && s.start <= b && isStrengthSession(s)) return true;
    }
    return false;
  }
  function weekLabel(a, b) {
    var da = new Date(a), db = new Date(b);
    var sameMonth = da.getMonth() === db.getMonth() && da.getFullYear() === db.getFullYear();
    if (sameMonth) return da.getDate() + '\u2013' + db.getDate() + ' ' + MONTHS[db.getMonth()] + ' ' + db.getFullYear();
    if (da.getFullYear() === db.getFullYear())
      return da.getDate() + ' ' + MONTHS[da.getMonth()] + ' \u2013 ' + db.getDate() + ' ' + MONTHS[db.getMonth()] + ' ' + db.getFullYear();
    return da.getDate() + ' ' + MONTHS[da.getMonth()] + ' ' + da.getFullYear() + ' \u2013 ' +
      db.getDate() + ' ' + MONTHS[db.getMonth()] + ' ' + db.getFullYear();
  }
  /* The period `off` steps before the current one; {start,end} in ms (end = last ms of the last day). */
  function periodFor(off) {
    var start, end, partial = false, label;
    if (kind === 'week') {
      var mon = shiftDays(weekStart(now), -7 * (off + 1));
      start = mon; end = dayEnd(shiftDays(mon, 6)); label = weekLabel(start, end);
    } else if (kind === 'month') {
      var base = new Date(now); base.setDate(1); base.setHours(0, 0, 0, 0);
      var mo = new Date(base.getFullYear(), base.getMonth() - 1 - off, 1);
      start = mo.getTime(); end = dayEnd(new Date(mo.getFullYear(), mo.getMonth() + 1, 0).getTime());
      label = MONTHS[mo.getMonth()] + ' ' + mo.getFullYear();
    } else {
      var cy = new Date(now).getFullYear(), lastY = cy - 1;
      var lastStart = new Date(lastY, 0, 1).getTime(), lastEnd = dayEnd(new Date(lastY, 11, 31).getTime());
      if (off === 0 && !hasWorkouts(lastStart, lastEnd)) {      // no training yet last year -> the year so far
        start = new Date(cy, 0, 1).getTime(); end = dayEnd(now); partial = true; label = cy + ' so far';
      } else {
        var yy = lastY - off;
        start = new Date(yy, 0, 1).getTime(); end = dayEnd(new Date(yy, 11, 31).getTime()); label = String(yy);
      }
    }
    return {start: start, end: end, partial: partial, label: label};
  }

  var P = periodFor(offset), PREV = periodFor(offset + 1);
  var startStr = ds(P.start), endStr = ds(P.end);
  function sumOf(L, key) { return L.reduce(function (a, w) { return a + num(w[key]); }, 0); }
  function totalsFor(p) {
    var a = ds(p.start), b = ds(p.end);
    var L = st.workouts.filter(function (w) { return w.date >= a && w.date <= b; });
    return {workouts: L.length, sets: sumOf(L, 'sets'), volume: rnd(sumOf(L, 'volume')), minutes: rnd(sumOf(L, 'minutes'))};
  }

  /* ---- totals (strength workouts via stats, cardio from every interval, like progress) */
  var PW = st.workouts.filter(function (w) { return w.date >= startStr && w.date <= endStr; });
  var totals = {workouts: PW.length, sets: rnd(sumOf(PW, 'sets')), reps: rnd(sumOf(PW, 'reps')),
    volume: rnd(sumOf(PW, 'volume')), minutes: rnd(sumOf(PW, 'minutes')),
    cardio_minutes: 0, cardio_km: 0, active_days: 0};
  var cardioSec = 0, cardioKm = 0, days = {}, periodSessions = [];
  for (i = 0; i < sessions.length; i++) {
    var sess = sessions[i];
    if (sess.start < P.start || sess.start > P.end) continue;
    periodSessions.push(sess); days[sess.date_str] = 1;
    for (name in sess.exercises) {
      if (!has(sess.exercises, name)) continue;
      var csets = asArray(sess.exercises[name]);
      for (j = 0; j < csets.length; j++) {
        var km = num(csets[j].distance_km), sec = num(csets[j].duration_seconds);
        if (km > 0 || sec > 0) { cardioKm += km; cardioSec += sec; }
      }
    }
  }
  totals.cardio_minutes = rnd(cardioSec / 60);
  totals.cardio_km = r1(cardioKm);
  totals.active_days = keys(days).length;
  var prevTotals = totalsFor(PREV);

  /* ---- records, best session, exercise mix */
  // Lift records only for the wrap-up (phase M: rep records live in their own Progress filter, never in these counts)
  var prs = st.prs.filter(function (p) { return (p.kind === 'e1rm' || p.kind === 'weight') && p.date >= startStr && p.date <= endStr; })
    .map(function (p) { return {date: p.date, ex: p.ex, kind: p.kind, w: p.w, r: p.r, e1rm: p.e1rm}; });
  var bestWorkout = null;
  PW.forEach(function (w) {
    if (!bestWorkout || w.volume > bestWorkout.volume) bestWorkout = {date: w.date, title: w.title, volume: w.volume, sets: w.sets};
  });
  var exSets = {};
  for (i = 0; i < periodSessions.length; i++) {
    var exs = periodSessions[i].exercises;
    for (name in exs) {
      if (!has(exs, name) || !isStrength(exs[name])) continue;
      exSets[name] = (exSets[name] || 0) + workSets(exs[name]).length;
    }
  }
  var topExercises = keys(exSets).map(function (nm) { return {name: nm, sets: exSets[nm]}; })
    .sort(function (a, b) { return (b.sets - a.sets) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); })
    .slice(0, 3);

  /* ---- muscle-group credit + heat map (shared with the Focus card) */
  var IN = insights(sessions, {from: P.start, to: P.end, custom: custom, seedBests: seed,
    stallFrom: P.end - 28 * DAY, stallTo: P.end});
  var groups = IN.groups, muscles = IN.muscles;

  /* ---- level before/after + lifts that went up */
  function levelAt(until) { return overall(muscleLevels(bestsUntil(sessions, until, seed), bw, custom, sex)).lv; }
  var level = {start: levelAt(P.start - 1), end: levelAt(P.end)};
  var liftsUp = [];
  if (kind !== 'week') {
    var before = bestsUntil(sessions, P.start - 1, seed), byEnd = bestsUntil(sessions, P.end, seed), firstIn = {};
    periodSessions.slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (ps) {
      for (var nm in ps.exercises) {
        if (!has(ps.exercises, nm) || has(firstIn, nm) || !isStrength(ps.exercises[nm])) continue;
        firstIn[nm] = workSets(ps.exercises[nm]).reduce(function (a, x) { return Math.max(a, e1rm(setW(x), setR(x))); }, 0);
      }
    });
    keys(byEnd).forEach(function (nm) {
      // first time in this period (e.g. your first year): compare with the first session that had the lift
      var f = before[nm] ? num(before[nm][0]) : num(firstIn[nm]), t = num(byEnd[nm][0]);
      if (f > 0 && t > f + 1e-9) liftsUp.push({name: nm, from: r1(f), to: r1(t), gain: t - f});
    });
    liftsUp.sort(function (a, b) { return (b.gain - a.gain) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    liftsUp = liftsUp.slice(0, 3).map(function (x) { return {name: x.name, from: x.from, to: x.to}; });
  }

  /* ---- sub-period bars: week -> 7 days, month -> 7-day chunks, year -> 12 months */
  function bucket(label, a, b) {
    var L = PW.filter(function (w) { return w.date >= a && w.date <= b; });
    return {label: label, workouts: L.length, sets: rnd(sumOf(L, 'sets'))};
  }
  var bySub = [];
  if (kind === 'week') {
    var DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    for (i = 0; i < 7; i++) { var dstr = ds(shiftDays(P.start, i)); bySub.push(bucket(DOW[i], dstr, dstr)); }
  } else if (kind === 'month') {
    for (i = 0; i < 5; i++) {
      var bs = shiftDays(P.start, i * 7);
      if (bs > P.end) break;
      var be = shiftDays(P.start, i * 7 + 6); if (be > P.end) be = P.end;
      bySub.push(bucket(String(new Date(bs).getDate()), ds(bs), ds(be)));
    }
  } else {
    var yNum = new Date(P.start).getFullYear();
    for (i = 0; i < 12; i++) {
      var ms = new Date(yNum, i, 1).getTime();
      if (ms > P.end) break;
      var me = new Date(yNum, i + 1, 0).getTime(); if (me > P.end) me = P.end;
      bySub.push(bucket(MONTHS[i], ds(ms), ds(me)));
    }
  }

  /* ---- streak (weekly), favourite weekday, average effort */
  var streakWeeks = 0, wk = weekStart(P.end);
  for (k = 0; k < 600; k++) {
    var we = wk + 7 * DAY, hit = false;
    for (i = 0; i < sessions.length; i++) {
      if (sessions[i].start >= wk && sessions[i].start < we && isStrengthSession(sessions[i])) { hit = true; break; }
    }
    if (!hit) break;
    streakWeeks++; wk = shiftDays(wk, -7);
  }
  var longest = 0, run = 0;
  for (wk = weekStart(P.start); wk <= P.end; wk = shiftDays(wk, 7)) {
    var wkEnd = shiftDays(wk, 7), got = false;
    for (i = 0; i < sessions.length; i++)
      if (sessions[i].start >= wk && sessions[i].start < wkEnd && isStrengthSession(sessions[i])) { got = true; break; }
    run = got ? run + 1 : 0; if (run > longest) longest = run;
  }
  var favDay = null;
  if (kind === 'year' && PW.length) {
    var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], cnt = [0, 0, 0, 0, 0, 0, 0];
    PW.forEach(function (w) { cnt[new Date(w.date + 'T12:00:00').getDay()]++; });
    var bestIdx = -1, order = [1, 2, 3, 4, 5, 6, 0];
    for (i = 0; i < order.length; i++) if (bestIdx < 0 || cnt[order[i]] > cnt[bestIdx]) bestIdx = order[i];
    favDay = WD[bestIdx];
  }
  var rated = [];
  for (i = 0; i < periodSessions.length; i++) {
    var rexs = periodSessions[i].exercises;
    for (name in rexs) {
      if (!has(rexs, name) || !isStrength(rexs[name])) continue;
      workSets(rexs[name]).forEach(function (x) { if (x.rpe != null && x.rpe !== '') rated.push(x); });
    }
  }
  var rpeAvg = rpeOf(rated);

  /* ---- session ratings (phase R): your favourite session, once three or more are rated ---- */
  var ratedList = ratedSessions(periodSessions, opts.ratings, startStr, endStr);
  var ratedBest = null;
  ratedList.forEach(function (x) {
    if (!ratedBest || x.stars > ratedBest.stars || (x.stars === ratedBest.stars && x.start > ratedBest.start)) ratedBest = x;
  });
  var ratedMean = ratingAvg(ratedList);
  function shortDay(days) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(days))
      ? parseInt(days.slice(8, 10), 10) + ' ' + MONTHS[parseInt(days.slice(5, 7), 10) - 1] : String(days);
  }

  /* ---- insights: encouraging "what went well" + next-step "focus" */
  var available = false;
  for (i = 0; i < sessions.length; i++) if (sessions[i].start <= P.end) { available = true; break; }
  var canOlder = false;
  for (i = 0; i < sessions.length; i++) if (sessions[i].start < P.start && isStrengthSession(sessions[i])) { canOlder = true; break; }

  var prev4 = [];
  for (i = 1; i <= 4; i++) prev4.push(totalsFor(periodFor(offset + i)));
  var avg4 = prev4.reduce(function (a, x) { return a + x.workouts; }, 0) / 4;
  function f1(v) { return String(r1(v)); }
  function pluralCount(c, one, many) { return c + ' ' + (c === 1 ? one : many); }
  function insight(id, icon, title, text, data) { return {id: id, icon: icon, title: title, text: text, data: data || {}}; }

  var good = [], improve = [];
  // week: 'next week'; month/year: a weekly habit reads better than 'one leg day next year'
  var nextW = kind === 'week' ? 'next week' : 'each week next ' + norm;
  var thin = kind === 'week' ? (avg4 > 0 && totals.workouts < avg4 - 1) : (avg4 > 0 && totals.workouts < avg4 * 0.75);
  if (available && totals.workouts === 0) {
    if (totals.cardio_minutes >= 1)
      good.push(insight('cardio', '🏃', 'Cardio', totals.cardio_minutes + ' minutes of cardio kept you moving.',
        {minutes: totals.cardio_minutes, km: totals.cardio_km}));
    improve.push(insight('restart', '🌱', 'A fresh start',
      'A quiet ' + norm + ' \u2014 one short session next ' + norm + ' gets the ball rolling again.', {}));
  } else if (available) {
    /* -- what went well, in priority order, max 4 */
    if (prs.length) {
      var lead = prs.slice().sort(function (a, b) { return (num(b.e1rm) - num(a.e1rm)) || (a.ex < b.ex ? -1 : 1); })[0];
      var leadTxt = lead.ex + ' ' + wTxt(lead.w) + ' \u00d7 ' + lead.r;
      good.push(insight('prs', '🏆', prs.length === 1 ? 'New record' : 'New records',
        prs.length === 1 ? '1 new personal record \u2014 ' + leadTxt + '.' : pluralCount(prs.length, 'new personal record', 'new personal records') + ' \u2014 ' + leadTxt + ' led the way.',
        {count: prs.length, best: lead}));
    }
    /* same weight, less effort (phase U): a lift rated easier than it was 4+ weeks ago */
    if (IN.easier.length) {
      var ez = IN.easier[0];
      good.push(insight('effort', '🪶', 'Feels easier',
        ez.ex + ' felt easier this ' + norm + ' \u2014 ' + wTxt(ez.w) + ' \u00d7 ' + ez.reps + ': ' +
        ez.from.word + ' in ' + ez.from.month + ' \u2192 ' + ez.to.word + ' now.',
        {name: ez.ex, weight: r1(ez.w), reps: ez.reps,
          from: {date: ez.from.date, rpe: ez.from.rpe}, to: {date: ez.to.date, rpe: ez.to.rpe}}));
    }
    /* session ratings (phase R): your favourite session, once three or more are rated (never for fewer) */
    if (ratedList.length >= 3 && ratedBest) {
      good.push(insight('ratings', '⭐', 'Best rated',
        ratedBest.title + ' on ' + shortDay(ratedBest.date) + ' was your favourite \u2014 ' + ratedBest.stars + ' out of 5. ' +
        'Your ' + ratedList.length + ' rated sessions average ' + (Math.round(ratedMean * 10) / 10).toFixed(1) + '.',
        {count: ratedList.length, avg: r1(ratedMean), best: ratedBest}));
    }
    if (totals.workouts >= 1 && avg4 > 0 && !thin && totals.workouts >= avg4 - 0.5) {
      good.push(insight('consistency', '📅', 'Consistency',
        pluralCount(totals.workouts, 'workout', 'workouts') +
          (totals.workouts > avg4 ? (avg4 >= 1 ? ', above your usual ' + f1(avg4) + '.' : ', well above your usual rhythm.')
            : ', right on your usual rhythm.'),
        {workouts: totals.workouts, usual: r1(avg4)}));
    }
    if (streakWeeks >= 3) {
      good.push(insight('streak', '🔥', 'Streak',
        pluralCount(streakWeeks, 'week', 'weeks') + ' in a row with training. That habit is paying off.', {weeks: streakWeeks}));
    }
    if (num(prevTotals.volume) > 0 && totals.volume >= num(prevTotals.volume) * 1.10) {
      var pct = Math.round(100 * (totals.volume / num(prevTotals.volume) - 1));
      good.push(insight('volume_up', '📈', 'More volume', 'Lifted ' + pct + '% more than last ' + norm + '.',
        {volume: totals.volume, prev: prevTotals.volume, pct: pct}));
    }
    if (level.end > level.start) {
      good.push(insight('level_up', '⭐', 'Level up', 'Level ' + level.start + ' \u2192 ' + level.end + '.', level));
    }
    var gTotal = groups.push + groups.pull + groups.legs;
    if (gTotal > 0 && groups.legs >= 0.30 * gTotal && groups.push >= 0.20 * gTotal && groups.pull >= 0.20 * gTotal) {
      good.push(insight('balanced', '⚖️', 'Balanced', 'Nicely balanced \u2014 push, pull and legs all got work.', {groups: groups}));
    }
    if (totals.cardio_minutes >= 30) {
      good.push(insight('cardio', '🏃', 'Cardio too', totals.cardio_minutes + ' minutes of cardio on top of lifting.',
        {minutes: totals.cardio_minutes, km: totals.cardio_km}));
    }
    if (!good.length && totals.workouts >= 1) {
      good.push(insight('showed_up', '💪', 'You showed up',
        'You trained ' + pluralCount(totals.workouts, 'time', 'times') + ' this ' + norm + ' \u2014 every session counts.', {workouts: totals.workouts}));
    }
    good = good.slice(0, 4);

    /* -- focus for next period, in priority order, max 3 */
    if (thin) {
      improve.push(insight('frequency', '🎯', 'A steady rhythm',
        'A lighter ' + norm + '. Aim for ' + Math.max(1, Math.round(avg4)) + ' sessions next ' + norm + ' to get back to your rhythm.',
        {workouts: totals.workouts, usual: r1(avg4)}));
    }
    if (gTotal >= 6 && groups.legs < 0.25 * gTotal) {
      improve.push(insight('legs', '🦵', 'Leg day',
        'Legs got ' + Math.round(groups.legs) + ' of ' + Math.round(gTotal) + ' sets. One leg day ' + nextW + ' would even things out.',
        {legs: groups.legs, total: gTotal}));
    }
    if (Math.max(groups.push, groups.pull) >= 10 && (groups.pull < 0.7 * groups.push || groups.push < 0.7 * groups.pull)) {
      improve.push(insight('pull_push', '🔁', 'Push / pull',
        groups.push > groups.pull
          ? 'Pulling ' + Math.round(groups.pull) + ' sets vs pushing ' + Math.round(groups.push) + ' \u2014 add a row or pull-up ' + nextW + ' to balance your shoulders.'
          : 'Pushing ' + Math.round(groups.push) + ' sets vs pulling ' + Math.round(groups.pull) + ' \u2014 add an overhead press or push-ups ' + nextW + ' to balance your shoulders.',
        {push: groups.push, pull: groups.pull}));
    }
    /* stalled lift: >=3 sessions in the last 4 weeks to the period end, no e1RM above the earlier best */
    var stalled = IN.stalled[0] || null;
    if (stalled) {
      improve.push(insight('stalled', '⏸️', 'A nudge',
        stalled.ex + ' has held around ' + wTxt(stalled.top_w > 0 ? stalled.top_w : stalled.best) +
          '. Try one more rep at the same weight before going heavier.',
        {name: stalled.ex, weight: r1(stalled.top_w), e1rm: r1(stalled.best)}));
    }
    var allLevels = muscleLevels(bestsUntil(sessions, null, seed), bw, custom, sex), weakest = null;
    keys(allLevels).forEach(function (nm) { if (weakest === null || allLevels[nm].score < allLevels[weakest].score) weakest = nm; });
    if (weakest && !(num(muscles[weakest]) > 0)) {
      var wname = String(MUSCLES[weakest] || weakest).toLowerCase(), isPl = /s$/.test(wname);
      improve.push(insight('weakest', '🧩', 'Biggest opportunity',
        'Your ' + wname + (isPl ? ' are' : ' is') + ' your biggest opportunity \u2014 a couple of sets ' + nextW + ' will move ' + (isPl ? 'them' : 'it') + ' up.',
        {muscle: weakest}));
    }
    if (rpeAvg !== null && rpeAvg >= 9) {
      improve.push(insight('recovery', '😮‍💨', 'Recovery',
        'Sessions felt very hard on average. ' + (kind === 'week' ? 'A slightly easier week' : 'An easier week or two') + ' can help you come back stronger.',
        {rpe: rpeAvg}));
    }
    if (!improve.length) {
      improve.push(insight('none', '✅', 'All good', 'Nothing to fix \u2014 keep doing exactly what you\u2019re doing.', {}));
    }
    improve = improve.slice(0, 3);
  }

  /* ---- ready to go up: lifts the coach would add weight to next time.
   * Same rules as the in-app next-session target (target()), never reimplemented here: when its top
   * weight is above what the latest session used, the coach's "add X kg" branch fired. A ramp
   * (40x12, 50x10, 60x8) carries `ramp:true` so the card can say every set moves up.
   * Rated lifts first (lowest RPE = easiest), then unrated, then by name. Empty array when none. */
  var latestBy = {};
  for (i = 0; i < periodSessions.length; i++) {
    var rp = periodSessions[i], rpex = rp.exercises;
    for (name in rpex) {
      if (!has(rpex, name) || !isStrength(rpex[name])) continue;
      latestBy[name] = rp;                                  // chronological, so the latest session wins
    }
  }
  function byName(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  var readyUp = [];
  // month/year: only lifts still in rotation (latest session in the period's last 28 days)
  var recentFrom = kind === 'week' ? startStr : ds(shiftDays(Math.min(P.end, now), -27));
  keys(latestBy).forEach(function (nm) {
    if (latestBy[nm].date_str < recentFrom) return;
    var rset = workSets(latestBy[nm].exercises[nm]), tg = target(nm, rset, step(nm));
    var topW = 0, toW = 0, q, entry = null;
    for (q = 0; q < rset.length; q++) topW = Math.max(topW, setW(rset[q]));
    for (q = 0; q < tg.length; q++) toW = Math.max(toW, num(tg[q].w));
    if (!(toW > topW)) return;
    for (q = 0; q < tg.length; q++) if (num(tg[q].w) === toW) { entry = tg[q]; break; }
    var atTop = rset.filter(function (x) { return setW(x) === topW; });
    readyUp.push({name: nm, from: topW, to: toW, reps: entry ? num(entry.r) : null,
      done_reps: atTop.length ? Math.min.apply(null, atTop.map(setR)) : null,
      rpe: rpeOf(atTop), ramp: !!tg.ramp, date: latestBy[nm].date_str, why: tg.why || ''});
  });
  readyUp.sort(function (a, b) {
    if (a.rpe !== null && b.rpe !== null) return (a.rpe - b.rpe) || byName(a.name, b.name);
    if (a.rpe !== null) return -1;
    if (b.rpe !== null) return 1;
    return byName(a.name, b.name);
  });

  return {kind: kind, offset: offset, partial: P.partial, start: startStr, end: endStr, label: P.label,
    available: available, canOlder: canOlder,
    totals: totals, prev: prevTotals,
    prs: prs, best_workout: bestWorkout, top_exercises: topExercises,
    groups: groups, muscles: muscles, level: level, lifts_up: liftsUp, by_sub: bySub,
    streak_weeks: streakWeeks, longest_streak_weeks: longest, fav_day: favDay, rpe_avg: rpeAvg,
    ratings: {count: ratedList.length, avg: ratedList.length ? r1(ratedMean) : null, best: ratedBest},
    ready_up: readyUp, good: good, improve: improve};
}

/* ---------- history + plan ---------- */

function exerciseHistory(name, ctx) {
  ctx = ctx || {};
  var sessions = normalizeSessions(ctx.sessions), pts = [], best = 0, i, j, sets, work, top, e, pr;
  for (i = 0; i < sessions.length; i++) {
    sets = sessions[i].exercises[name];
    if (!sets || !isStrength(sets)) continue;
    work = workSets(sets); top = work[0];
    for (j = 1; j < work.length; j++) if (e1rm(setW(work[j]), setR(work[j])) > e1rm(setW(top), setR(top)) ||
        (e1rm(setW(work[j]), setR(work[j])) === e1rm(setW(top), setR(top)) && setW(work[j]) > setW(top))) top = work[j];
    e = e1rm(setW(top), setR(top)); pr = e > best && best > 0; best = Math.max(best, e);
    pts.push({date: sessions[i].date_str, e1rm: e, w: setW(top), r: setR(top), pr: pr,
      volume: rnd(work.reduce(function (a, x) { return a + setW(x) * setR(x); }, 0)),
      sets: work.map(function (x) { return {w: setW(x), r: setR(x), rpe: setRpe(x)}; }),   // rpe: phase U effort trend
      note: sessions[i].notes[name] || ''});                                                 // phase W: that day's note
  }
  var names = {}, all, recent = {}, cut = dateStr(new Date(num(ctx.now, Date.now()) - 56 * 864e5));
  sessions.forEach(function (s) { Object.keys(s.exercises).forEach(function (n) { names[n] = 1; if (s.date_str >= cut) recent[n] = true; }); });
  asArray(ctx.custom).forEach(function (c) { var n = typeof c === 'string' ? c : (c && c.name); if (n) names[n] = 1; });
  all = Object.keys(names).sort();
  return {name: name, sessions: pts, muscles: musclesFor(name, ctx.custom),
    note: (ctx.notes && ctx.notes[name]) || '', alternatives: alternatives(name, all, ctx.custom, {recent: recent})};
}

function routineConfig(v) {
  var out = {templates: {}, hidden: []}, i;
  if (Array.isArray(v)) {
    for (i = 0; i < v.length; i++) if (v[i] && v[i].name && !v[i]['delete']) out.templates[v[i].name] = asArray(v[i].exercises);
    return out;
  }
  if (!v || typeof v !== 'object') return out;
  if (v.templates && typeof v.templates === 'object') {
    for (i = 0; i < Object.keys(v.templates).length; i++) { var n = Object.keys(v.templates)[i]; out.templates[n] = asArray(v.templates[n]); }
    out.hidden = asArray(v.hidden).slice();
  } else {
    for (i = 0; i < Object.keys(v).length; i++) { var k = Object.keys(v)[i]; out.templates[k] = asArray(v[k]); }
  }
  return out;
}
function customNames(custom) {
  return asArray(custom).map(function (c) { return typeof c === 'string' ? c : (c && c.name); })
    .filter(function (n) { return !!n; });
}

/* Supersets (phase G). A routine exercise is either a plain name or {name, ss}: `ss` is the group
 * letter (A, B, ...) shared by the exercises done back to back. One normaliser for both shapes, and
 * one place that decides where a set goes next, so the phone and gym_api._apply stay identical. */
function supersetLetter(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 1);
}
function routineItem(x) {
  if (typeof x === 'string') return {name: x.trim(), ss: ''};
  if (x && typeof x === 'object' && x.name) return {name: String(x.name).trim(), ss: supersetLetter(x.ss)};
  return {name: '', ss: ''};
}
function routineItems(list) {
  return asArray(list).map(routineItem).filter(function (x) { return !!x.name; });
}
function ssOf(ex) { return ex ? supersetLetter(ex.ss) : ''; }
// Indices of the exercises in one group, in routine order. A letter with fewer than 2 members is solo.
function supersetGroup(exs, letter) {
  var out = [], i;
  if (!letter) return out;
  for (i = 0; i < asArray(exs).length; i++) if (ssOf(exs[i]) === letter) out.push(i);
  return out;
}
// Live card label: "Superset A · 2 of 3" -> {letter, index, count}; null when this is not a group.
function supersetInfo(exs, i) {
  var letter = ssOf(asArray(exs)[i]), g = supersetGroup(exs, letter);
  if (g.length < 2 || g.indexOf(i) < 0) return null;
  return {letter: letter, index: g.indexOf(i) + 1, count: g.length};
}
// The next station in this round: the next group member (after i, wrapping) that still has a set
// left in the round just logged. null when the round is finished.
function ssRoundNext(exs, members, i, round) {
  var n = members.length, k, j, e;
  for (k = 1; k < n; k++) {
    j = members[(members.indexOf(i) + k) % n];
    e = exs[j];
    if (asArray(e.done).length < round && asArray(e.done).length < asArray(e.target).length) return j;
  }
  return null;
}
// The group's rest is the longest rest of its members (the engine rule from the phase G spec).
function ssRest(exs, members) {
  var secs = 0, k;
  for (k = 0; k < members.length; k++) secs = Math.max(secs, num(exs[members[k]].rest));
  return secs || REST_ACCESSORY;
}
// CSV superset_id: group numbers in order of first appearance (Hevy writes "0", "1", ...; solo rows '').
function supersetIds(exs) {
  var ids = {}, next = 0, i, letter, g;
  exs = asArray(exs);
  for (i = 0; i < exs.length; i++) {
    letter = ssOf(exs[i]);
    if (!letter || has(ids, letter)) continue;
    g = supersetGroup(exs, letter);
    if (g.length < 2) continue;
    ids[letter] = String(next++);
  }
  return ids;
}

// Same shape as /api/gym/plan.
function buildPlan(opts) {
  opts = opts || {};
  var sessions = normalizeSessions(opts.sessions);
  var notes = opts.notes || {}, cfg = routineConfig(opts.routines);
  var custom = customNames(opts.custom), seed = opts.seedBests || {};
  var lastBy = {}, bestBy = {}, weightsBy = {}, recentBy = {}, i, j, name, sets, work, x, e, b, tr, tg;
  var nowMs = typeof opts.now === 'number' ? opts.now : (opts.now ? new Date(opts.now).getTime() : 0);
  var refMs = nowMs, s0, k0;
  for (i = 0; i < sessions.length; i++) refMs = Math.max(refMs, num(sessions[i].start));
  // recent (8-week) best per lift: the baseline for the off-plan weight-jump line
  for (i = 0; i < sessions.length; i++) {
    s0 = num(sessions[i].start);
    if (!(refMs > 0) || s0 < refMs - 56 * 86400000) continue;
    for (name in sessions[i].exercises) {
      if (!has(sessions[i].exercises, name)) continue;
      work = workSets(sessions[i].exercises[name]);
      if (!work.length) continue;
      b = recentBy[name] || (recentBy[name] = {e1rm: 0, top: 0});
      for (j = 0; j < work.length; j++) {
        x = work[j]; k0 = e1rm(setW(x), setR(x));
        if (k0 > b.e1rm) b.e1rm = k0;
        if (setW(x) > b.top) b.top = setW(x);
      }
    }
  }
  for (name in seed) {
    if (!has(seed, name)) continue;
    var v = bestEntry(seed[name]);
    if (v.e > 0) {
      bestBy[name] = {e1rm: v.e, w: v.w, r: v.r, max_w: v.w, reps: {}};
      if (num(v.w) > 0 && num(v.r) > 0) bestBy[name].reps[wkey(v.w)] = num(v.r);
    }
  }
  for (i = 0; i < sessions.length; i++) {
    for (name in sessions[i].exercises) {
      if (!has(sessions[i].exercises, name)) continue;
      sets = sessions[i].exercises[name];
      if (!isStrength(sets)) continue;
      work = workSets(sets);
      lastBy[name] = {date: sessions[i].date_str, sets: work, note: sessions[i].notes[name] || ''};
      if (!weightsBy[name]) weightsBy[name] = [];
      for (j = 0; j < work.length; j++) {
        x = work[j]; weightsBy[name].push(setW(x));
        b = bestBy[name] || (bestBy[name] = {e1rm: 0, w: 0, r: 0, max_w: 0, reps: {}});
        e = e1rm(setW(x), setR(x));
        if (e > b.e1rm) { b.e1rm = e; b.w = setW(x); b.r = setR(x); }
        b.max_w = Math.max(b.max_w, setW(x));
        // rep records (phase M): best reps per weight over every earlier set, so the live markPr can see it
        if (num(setW(x)) > 0 && setR(x) > 0) {
          if (!b.reps) b.reps = {};
          b.reps[wkey(setW(x))] = Math.max(num(b.reps[wkey(setW(x))]), setR(x));
        }
      }
    }
  }
  function exInfo(n) { var info = exInfo0(n); return isCardio(n) ? cardioInfo(info) : info; }
  function exInfo0(n) {
    var last = lastBy[n] || {date: null, sets: []}, st = step(n), tctx;
    if (nowMs && last.date) {
      var ld = new Date(last.date + 'T00:00:00').getTime(), nd = new Date(dateStr(new Date(nowMs)) + 'T00:00:00').getTime();
      if (ld > 0 && nd > 0) tctx = {gapDays: Math.round((nd - ld) / 86400000)};
    }
    tr = target(n, last.sets, st, tctx); tg = asArray(tr);
    var why = tr.why || '', timed = isTimed(n);
    if (!tg.length) { tg = timed ? [{w: 0, r: 0, sec: 30}, {w: 0, r: 0, sec: 30}, {w: 0, r: 0, sec: 30}] : [{w: 20, r: 10}, {w: 20, r: 10}, {w: 20, r: 10}]; why = 'new exercise'; }
    return {name: n, timed: timed,
      last: last.sets.map(function (s) { return {w: setW(s), r: setR(s), sec: setSec(s)}; }),
      last_date: last.date, target: tg, why: why, step: st, warmup: timed ? [] : warmup(n, tg),
      rest: COMPOUND.test(n) ? REST_COMPOUND : REST_ACCESSORY,
      best: bestBy[n] || {e1rm: 0, w: 0, r: 0, max_w: 0, reps: {}},
      recent: recentBy[n] || {e1rm: 0, top: 0},
      group: classify(n), muscles: musclesFor(n, custom), note: notes[n] || '', tip: has(PRESETS, n) ? (PRESETS[n].tip || '') : '',
      last_note: last.note || ''};                                   // phase W: last session's "just today" note
  }
  var byTitle = {}, titles = [], k;
  for (i = 0; i < sessions.length; i++) {
    if (SKIP_TITLES.test(sessions[i].title)) continue;
    if (!byTitle[sessions[i].title]) { byTitle[sessions[i].title] = []; titles.push(sessions[i].title); }
    byTitle[sessions[i].title].push(sessions[i]);
  }
  var routines = [], tnames = titles.concat(Object.keys(cfg.templates).filter(function (t) { return titles.indexOf(t) < 0; }));
  for (i = 0; i < tnames.length; i++) {
    var title = tnames[i];
    if (cfg.hidden.indexOf(title) >= 0) continue;
    var ss = byTitle[title] || [], latest = ss.length ? ss[ss.length - 1] : null;
    if (ss.length < 2 && !has(cfg.templates, title)) continue;
    var items = has(cfg.templates, title) ? routineItems(cfg.templates[title]) :
      Object.keys(latest.exercises).filter(function (n) { return isStrength(latest.exercises[n]); })
        .map(function (n) { return {name: n, ss: ''}; });
    routines.push({name: title, count: ss.length, last_date: latest ? latest.date_str : null,
      last_volume: latest ? rnd(latest.total_volume_kg) : null,
      last_minutes: latest ? latest.duration_min : null,
      custom: has(cfg.templates, title), exercises: items.map(function (it) {
        var info = exInfo(it.name);
        if (it.ss) info.ss = it.ss;          // the live session copies it, so the engine knows the group
        return info;
      })});
  }
  routines.sort(function (a, b) { return (b.last_date || '9999').localeCompare(a.last_date || '9999'); });
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var recent = routines.filter(function (r) {
    if (!r.last_date || r.count < 3) return false;
    var d = new Date(r.last_date + 'T00:00:00');
    return (today.getTime() - d.getTime()) / 86400000 <= 42;
  });
  var done = routines.filter(function (r) { return r.last_date; });   // a routine you have actually done
  var suggested = recent.length ? recent.slice().sort(function (a, b) { return (a.last_date || '').localeCompare(b.last_date || ''); })[0].name :
    (done.length ? done.slice().sort(function (a, b) { return (a.last_date || '').localeCompare(b.last_date || ''); })[0].name :
      (routines.length ? routines[0].name : null));
  var inRoutines = [];   // exercises listed in your routines (not the routine names themselves)
  Object.keys(cfg.templates).forEach(function (t) {
    inRoutines = inRoutines.concat(routineItems(cfg.templates[t]).map(function (it) { return it.name; }));
  });
  var catalogue = Object.keys(lastBy).concat(custom, inRoutines, Object.keys(notes), PRESET_NAMES);
  var seen = {};
  catalogue = catalogue.filter(function (n) { if (!n || seen[n]) return false; seen[n] = 1; return true; });
  catalogue.sort(function (a, b) {
    // used most first, then everything else you've touched, then the preset library A-Z (as gym_api)
    var d = (weightsBy[b] ? weightsBy[b].length : 0) - (weightsBy[a] ? weightsBy[a].length : 0);
    var pa = has(lastBy, a) ? 0 : 1, pb = has(lastBy, b) ? 0 : 1;
    return d || (pa - pb) || (a < b ? -1 : a > b ? 1 : 0);
  });
  var lifter = null;
  try { lifter = progress(opts).overall; } catch (err) { /* progress is optional */ }
  return {routines: routines, suggested: suggested, exercises: catalogue.map(exInfo),
    body: bodyWeek(sessions, 7, custom), week: weekStats(sessions), lifter: lifter,
    muscle_names: MUSCLES, generated: Date.now()};
}

/* ---------- live-session operations ---------- */

/* ---------- cardio (mirrors gym_api: _cardio_entry, _cardio_summary, _cardio_notes) */
var CARDIO_MODES = ['sprint', 'jog', 'run', 'walk'];
function clampN(v, lo, hi) { v = parseFloat(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo; }
function cardioEntry(o, t) {
  o = o || {};
  var e = {w: 0, r: 0, t: t, pr: null, sec: pyRound(clampN(o.sec, 0, 36000)),
    km: pyRound(clampN(o.km, 0, 200) * 100) / 100, kmh: pyRound(clampN(o.kmh, 0, 60) * 10) / 10,
    inc: pyRound(clampN(o.inc, 0, 30) * 10) / 10,
    kcal: pyRound(clampN(o.kcal, 0, 5000)), mode: CARDIO_MODES.indexOf(o.mode) >= 0 ? o.mode : 'run'};
  if (o.sk && ['iv', 'dl', 'tt', 'fr'].indexOf(o.sk) >= 0) {   // sprint-style entry (interval / distance / time trial / free)
    e.sk = o.sk;
    if (o.sk !== 'iv') e.sec = Math.round(clampN(o.sec, 0, 36000) * 10) / 10;
    if (o.sk === 'iv') { e.on = pyRound(clampN(o.on, 0, 3600)); e.off = pyRound(clampN(o.off, 0, 3600)); e.rounds = pyRound(clampN(o.rounds, 0, 100)); e.rd = pyRound(clampN(o.rd, 0, 100)); }
    if (o.sk === 'dl' || o.sk === 'tt') e.m = pyRound(clampN(o.m, 0, 100000));
  }
  return e;
}
function isCardioSet(d) { return !!d && CARDIO_MODES.indexOf(d.mode) >= 0; }
/* Sprint personal records from saved sessions: fastest distance rep/time trial per distance, and the most
 * completed rounds per work/rest protocol. Pure; skips malformed rows. */
function sprintRecords(sessions) {
  var dist = {}, prot = {};
  asArray(sessions).forEach(function (s) {
    var start = num(s.started != null ? s.started : (s.start != null ? s.start : s.start_time), 0);
    var date = s.date_str || (start ? dateStr(new Date(start)) : '');
    var exs = Array.isArray(s.exercises) ? s.exercises : Object.keys(s.exercises || {}).map(function (n) { return {name: n, done: s.exercises[n]}; });
    var sess = {};
    exs.forEach(function (e) {
      if (!e) return;
      asArray(e.done).forEach(function (d) {
        if (!d || d.sk == null || d.mode !== 'sprint') return;
        if ((d.sk === 'dl' || d.sk === 'tt') && num(d.m) >= 10 && num(d.sec) > 0) {
          var m = Math.round(num(d.m)), k = String(m), c = {m: m, sec: Math.round(num(d.sec) * 10) / 10, date: date, ex: e.name || ''};
          if (!dist[k] || c.sec < dist[k].sec) dist[k] = c;
        } else if (d.sk === 'iv' && num(d.on) > 0 && num(d.rd) > 0) {
          // rounds add up within one exercise of one session (a repeating timer saves each round on its own)
          var pk = Math.round(num(d.on)) + '/' + Math.round(num(d.off));
          var sp = sess[pk] || (sess[pk] = {on: Math.round(num(d.on)), off: Math.round(num(d.off)), rd: 0, date: date, ex: e.name || ''});
          sp.rd += Math.round(num(d.rd));
        }
      });
      Object.keys(sess).forEach(function (pk) { if (!prot[pk] || sess[pk].rd > prot[pk].rd) prot[pk] = sess[pk]; });
      sess = {};
    });
  });
  return {
    dist: Object.keys(dist).map(function (k) { return dist[k]; }).sort(function (a, b) { return a.m - b.m; }),
    protocols: Object.keys(prot).map(function (k) { return prot[k]; }).sort(function (a, b) { return b.rd - a.rd || (a.on - b.on); })
  };
}
function cardioSummary(exs) {
  var ints = [], names = [], modes = {};
  asArray(exs).forEach(function (e) {
    asArray(e.done).forEach(function (d) { if (isCardioSet(d)) { ints.push(d); if (names.indexOf(e.name) < 0) names.push(e.name); modes[d.mode] = 1; } });
  });
  if (!ints.length) return null;
  var sec = ints.reduce(function (a, d) { return a + d.sec; }, 0);
  return {intervals: ints.length, seconds: sec, minutes: pyRound(sec / 60),
    km: pyRound(ints.reduce(function (a, d) { return a + d.km; }, 0) * 100) / 100,
    kcal: ints.reduce(function (a, d) { return a + d.kcal; }, 0), modes: Object.keys(modes).sort(), exercises: names};
}
function fmtG(x) { return String(Math.round(num(x) * 1e6) / 1e6); }      // like Python "%g" for these values
function cardioNotes(d) { return 'mode=' + d.mode + '; speed=' + fmtG(d.kmh) + ' km/h; kcal=' + d.kcal + (d.inc > 0 ? '; incline=' + fmtG(d.inc) + '%' : ''); }
function cardioInfo(info) {
  var c = clone(info); c.cardio = true; c.target = []; c.warmup = []; c.why = 'cardio'; c.step = 0; c.last = [];
  if (has(SPRINT, info.name)) c.sprint = true;
  return c;
}

function summary(s) {
  s = s || {};
  var sets = [], i, j, e, d, hr = s.hr_log || [], end = num(s.ended != null ? s.ended : s.end, Date.now());
  if (Array.isArray(s.exercises)) {
    for (i = 0; i < s.exercises.length; i++) {
      e = s.exercises[i];
      for (j = 0; j < asArray(e.done).length; j++) {
        d = e.done[j]; if (isCardioSet(d)) continue;          // strength sets only
        sets.push({ex: e.name, w: num(d.w), r: num(d.r), pr: d.pr || null});
      }
    }
  } else {
    Object.keys(s.exercises || {}).forEach(function (name) {
      asArray(s.exercises[name]).forEach(function (d) {
        if (d.set_type === 'warmup' || isCardioSet(d)) return;
        sets.push({ex: name, w: setW(d), r: setR(d), pr: d.pr || null});
      });
    });
  }
  var vol = sets.reduce(function (a, x) { return a + x.w * x.r; }, 0);
  var start = num(s.started != null ? s.started : s.start, end);
  return {minutes: rnd((end - start) / 60000), sets: sets.length, volume: rnd(vol),
    prs: sets.filter(function (x) { return !!x.pr; }).map(function (x) { return {ex: x.ex, w: x.w, r: x.r, kind: x.pr}; }),
    last_volume: s.last_volume == null ? null : s.last_volume,
    hr_avg: hr.length ? rnd(hr.reduce(function (a, b) { return a + num(b); }, 0) / hr.length) : null,
    hr_max: hr.length ? Math.max.apply(null, hr.map(num)) : null,
    exercises_done: Array.isArray(s.exercises) ? s.exercises.filter(function (e) { return asArray(e.done).length > 0; }).length :
      Object.keys(s.exercises || {}).filter(function (n) { return asArray(s.exercises[n]).length > 0; }).length,
    cardio: Array.isArray(s.exercises) ? cardioSummary(s.exercises) :
      cardioSummary(Object.keys(s.exercises || {}).map(function (n) { return {name: n, done: s.exercises[n]}; }))};
}
function markPr(ex, w, r) {
  var best = ex.best || {}, prior = asArray(ex.done), bestE = num(best.e1rm), bestW = num(best.max_w), i, v;
  for (i = 0; i < prior.length; i++) {
    v = e1rm(num(prior[i].w), num(prior[i].r));
    if (v > bestE) bestE = v;
    bestW = Math.max(bestW, num(prior[i].w));
  }
  if (w > 0 && num(best.e1rm) > 0 && e1rm(w, r) > bestE) return 'e1rm';
  if (w > 0 && num(best.max_w) > 0 && w > bestW) return 'weight';
  // rep record (phase M): more reps than ever at this exact weight, which must have been lifted before
  var wk = wkey(w), repMap = best.reps || {}, was = has(repMap, wk) ? num(repMap[wk]) : null, rn = num(r);
  for (i = 0; i < prior.length; i++) {
    if (wkey(prior[i].w) !== wk) continue;
    was = was == null ? num(prior[i].r) : Math.max(was, num(prior[i].r));
  }
  if (num(w) > 0 && rn > 0 && was != null && rn > was) return 'reps';
  return null;
}
function newExercise(name, ctx) {
  ctx = ctx || {};
  var notes = typeof ctx.notes === 'function' ? (ctx.notes() || {}) : (ctx.notes || {});
  var custom = typeof ctx.custom === 'function' ? (ctx.custom() || []) : (ctx.custom || []);
  var info = customMap(custom)[name] || {}, ref = info.ref_max || {}, tg, best, timed = isTimed(name);
  if (timed) {
    tg = [{w: 0, r: 0, sec: 30}, {w: 0, r: 0, sec: 30}, {w: 0, r: 0, sec: 30}];
    best = {e1rm: 0, max_w: 0, reps: {}};
  } else if (num(ref.w) > 0 && num(ref.r) > 0) {
    tg = [{w: num(ref.w), r: num(ref.r)}, {w: num(ref.w), r: num(ref.r)}, {w: num(ref.w), r: num(ref.r)}];
    best = {e1rm: e1rm(ref.w, ref.r), w: num(ref.w), r: num(ref.r), max_w: num(ref.w), reps: {}};
    best.reps[wkey(ref.w)] = num(ref.r);
  } else {
    var w0 = UNIT === 'lb' ? kgOfLb(45) : 20;    // a never-done exercise: 20 kg / 45 lb (as gym_api._start_w)
    tg = [{w: w0, r: 10}, {w: w0, r: 10}, {w: w0, r: 10}]; best = {e1rm: 0, max_w: 0, reps: {}};
  }
  var out = {name: name, timed: timed, last: [], target: tg, why: !timed && ref.w > 0 ? 'reference max' : 'new exercise',
    warmup: timed ? [] : warmup(name, tg), step: step(name), rest: COMPOUND.test(name) ? REST_COMPOUND : REST_ACCESSORY,
    best: best, group: classify(name), muscles: musclesFor(name, custom), note: notes[name] || '', tip: has(PRESETS, name) ? (PRESETS[name].tip || '') : ''};
  return isCardio(name) ? cardioInfo(out) : out;
}

// Port of gym_api._apply. Returns a NEW state; never mutates the input.
/* Save as you go: every op is stored the moment it happens, but a workout only reaches the history when it
 * is finished. A workout left open (no new set for `idleMs`, default 3 h) is finished for the person, ending
 * at their last activity (+1 min), not at the moment they reopen the app: so an evening session found the
 * next morning still lasts 50 min, on the right day. Returns null while the workout is still going, else
 * {sets, last, end}; sets === 0 means nothing was logged (nothing to save). */
var STALE_MS = 3 * 3600e3;
function staleLive(s, nowMs, idleMs) {
  if (!s || s.finished || !num(s.started)) return null;
  var last = num(s.started), sets = 0;
  asArray(s.exercises).forEach(function (e) {
    asArray(e && e.done).forEach(function (d) { sets++; if (num(d && d.t) > last) last = num(d.t); });
    if (e && e.timer && num(e.timer.run_since) > last) last = num(e.timer.run_since);   // a cardio timer left running
  });
  if (num(nowMs, Date.now()) - last < (num(idleMs) || STALE_MS)) return null;
  return {sets: sets, last: last, end: last + 60000};
}

var MAX_SETS = 20;          // add_set stops here (an exercise's planned + logged sets)
function applyOp(state, op, ctx) {
  var st = clone(state || {version: 0, session: null});
  ctx = ctx || {};
  if (Array.isArray(op)) {
    for (var q = 0; q < op.length; q++) st = applyOp(st, op[q], ctx);
    return st;
  }
  if (!op || !op.op) return st;
  var kind = op.op, t = num(op.t, 0) || (typeof ctx.now === 'function' ? ctx.now() : Date.now());
  var s = st.session, exs, i, ex, info, plan, k, wd, secs, bpm, nxt;
  function getPlan() {
    if (typeof ctx.plan !== 'function') return null;
    var p = ctx.plan();
    return p && !p.then ? p : null;
  }
  if (kind === 'start') {
    if (s && !s.finished) return st;      // never clobber a workout in progress
    plan = getPlan(); exs = asArray(op.exercises);
    if (!exs.length && plan) {
      var r = asArray(plan.routines).filter(function (x) { return x.name === op.routine; })[0];
      if (r) exs = asArray(r.exercises);
    }
    var routine = op.routine || 'Workout', lastvol = null;
    if (!plan) plan = getPlan();
    if (plan) {
      var rr = asArray(plan.routines).filter(function (x) { return x.name === routine; })[0];
      if (rr) lastvol = rr.last_volume;
    }
    st.session = {id: op.sid || op.id || uid(), routine: routine, started: t,
      exercises: exs.map(function (e) { var z = clone(e); z.done = asArray(e.done).slice(); z.warm_done = asArray(e.warm_done).slice(); return z; }),
      current: 0, rest_until: null, rest_total: 0, hr: null, hr_log: [], last_volume: lastvol, finished: false};
    return st;
  }
  if (kind === 'close') {
    if (s && s.finished) st.session = null;
    return st;
  }
  if (!s || s.finished) return st;
  exs = s.exercises || (s.exercises = []);
  i = op.ex == null ? s.current : num(op.ex, -1);
  ex = exs[i] && typeof i === 'number' && i >= 0 && i < exs.length ? exs[i] : null;
  if (kind === 'log' && ex) {
    ex.done = asArray(ex.done);
    var w = num(op.w), r = num(op.r), hold = num(op.sec);
    if ((isTimed(ex.name) || hold > 0) && !(r > 0 && w > 0)) {
      var tg0 = asArray(ex.target), tsec = tg0.length ? num(tg0[Math.min(ex.done.length, tg0.length - 1)].sec) : 0;
      ex.done.push({w: 0, r: 0, sec: Math.max(1, Math.min(600, pyRound(hold || tsec || 30))), t: t, pr: null});
    }
    else
      ex.done.push({w: w, r: r, t: t, pr: markPr(ex, w, r)});
    delete ex.tip;                 // the coach tip was about this set; it is done now
    s.current = i;
    secs = num(op.rest, ex.rest || REST_ACCESSORY);
    s.rest_until = t + secs * 1000; s.rest_total = secs;
    // Superset rule (phase G): the next station in this round comes with no rest; the last one starts
    // the group's rest and goes back to the first member with sets left. Solo exercises are unchanged.
    var ssLet = ssOf(ex), members = supersetGroup(exs, ssLet), round = ex.done.length, nj = null, left = null, m, ssHandled = false, groupDone = false;
    if (members.length > 1) {
      ssHandled = true;
      nj = ssRoundNext(exs, members, i, round);
      if (nj !== null) {
        s.current = nj; s.rest_until = null; s.rest_total = 0;
      } else {
        secs = num(op.rest, ssRest(exs, members));
        s.rest_until = t + secs * 1000; s.rest_total = secs;
        for (m = 0; m < members.length; m++) {
          if (asArray(exs[members[m]].done).length < asArray(exs[members[m]].target).length) { left = members[m]; break; }
        }
        if (left !== null) s.current = left; else groupDone = true;
      }
    }
    if ((!ssHandled || groupDone) && ex.done.length >= asArray(ex.target).length) {
      nxt = null;
      var order = [];
      for (k = i + 1; k < exs.length; k++) order.push(k);
      for (k = 0; k < i; k++) order.push(k);
      for (k = 0; k < order.length; k++) {
        var oi = order[k], oe = exs[oi];
        if (asArray(oe.done).length < asArray(oe.target).length) { nxt = oi; break; }
      }
      if (nxt !== null) s.current = nxt;
    }
  } else if (kind === 'ctimer' && ex) {          // cardio timer start/pause/reset (no op per second)
    var tm = ex.timer || (ex.timer = {run_since: null, acc: 0});
    if (op.action === 'start' && !tm.run_since) tm.run_since = t;
    else if (op.action === 'pause' && tm.run_since) { tm.acc = num(tm.acc) + Math.max(0, t - tm.run_since); tm.run_since = null; }
    else if (op.action === 'reset') { tm.acc = 0; tm.run_since = null; }
    s.current = i;
  } else if (kind === 'clog' && ex) {             // log one cardio interval; the timer starts again from zero
    ex.done = asArray(ex.done); ex.done.push(cardioEntry(op, t));
    ex.timer = {run_since: null, acc: 0}; s.current = i; s.rest_until = null;
  } else if (kind === 'undo' && ex && asArray(ex.done).length) {
    ex.done.pop(); s.current = i; s.rest_until = null;
  } else if (kind === 'add_set' && ex && !ex.cardio) {
    // One more set than planned: a copy of the last set done (else the last planned one). Sets already logged
    // past the plan count first. The rest keeps running; the exercise becomes current. Same in gym_api._apply.
    var addT = asArray(ex.target).slice(), addD = asArray(ex.done);
    if (Math.max(addT.length, addD.length) < MAX_SETS) {
      var base = addD.length && addD.length >= addT.length ? addD[addD.length - 1] : addT[addT.length - 1];
      var ns = base ? {w: num(base.w), r: num(base.r)} : {w: 0, r: 10};
      if (base && num(base.sec) > 0) ns.sec = num(base.sec);
      while (addT.length < addD.length) addT.push(clone(ns));
      addT.push(ns); ex.target = addT; s.current = i;
    }
  } else if (kind === 'del_set' && ex) {
    // Remove logged set i (any one, not only the last). Later sets' PR flags are checked again without it.
    // Current exercise and rest are left alone. Same in gym_api._apply.
    k = num(op.i, -1);
    var delD = asArray(ex.done);
    if (k >= 0 && k < delD.length) {
      delD.splice(k, 1); ex.done = delD;
      if (!ex.cardio) {
        for (var dj2 = k; dj2 < delD.length; dj2++) {
          if (!isTimedSet(delD[dj2])) delD[dj2].pr = markPr({best: ex.best, done: delD.slice(0, dj2)}, num(delD[dj2].w), num(delD[dj2].r));
        }
      }
    }
  } else if (kind === 'drop_set' && ex) {
    // Take back a planned set that is not done yet (never below one). If that completes the current
    // exercise, move on as after its last set.
    var dropT = asArray(ex.target).slice(), dropN = asArray(ex.done).length;
    if (dropT.length > 1 && dropT.length > dropN) {
      dropT.pop(); ex.target = dropT;
      if (s.current === i && dropN >= dropT.length) {
        for (k = 1; k < exs.length; k++) {
          var dj = (i + k) % exs.length;
          if (asArray(exs[dj].done).length < asArray(exs[dj].target).length) { s.current = dj; break; }
        }
      }
    }
  } else if (kind === 'edit' && ex) {
    k = num(op.i, -1);
    if (k >= 0 && k < asArray(ex.done).length) {
      var d = ex.done[k];
      if (op.sec != null) {                            // a timed hold (plank): time only, never weight x reps
        d.w = 0; d.r = 0;
        d.sec = Math.max(1, Math.min(600, pyRound(num(op.sec, d.sec) || 30)));
      } else { d.w = num(op.w, d.w); d.r = num(op.r, d.r); }
      d.pr = markPr({best: ex.best, done: ex.done.slice(0, k)}, num(d.w), num(d.r));
    }
  } else if (kind === 'rate' && ex) {             // how hard a set felt, 1-10 (phone only); tip = coach line for the watch
    k = num(op.i, -1);
    if (k >= 0 && k < asArray(ex.done).length) {
      var rv = op.rpe == null || op.rpe === '' ? NaN : Number(op.rpe);
      if (isFinite(rv)) ex.done[k].rpe = Math.max(1, Math.min(10, pyRound(rv * 2) / 2)); else delete ex.done[k].rpe;
      var tip = String(op.tip || '').slice(0, 100);
      if (tip) ex.tip = tip; else delete ex.tip;
    }
  } else if (kind === 'warm' && ex) {
    k = num(op.i, -1); wd = ex.warm_done || (ex.warm_done = []);
    if (wd.indexOf(k) >= 0) wd.splice(wd.indexOf(k), 1);
    else if (k >= 0 && k < asArray(ex.warmup).length) {
      wd.push(k); s.rest_until = t + 60000; s.rest_total = 60;
    }
  } else if (kind === 'swap' && ex && op.name) {
    plan = getPlan();
    info = plan && asArray(plan.exercises).filter(function (e) { return e.name === op.name; })[0];
    info = info || (typeof ctx.newExercise === 'function' ? ctx.newExercise(op.name) : newExercise(op.name, ctx));
    info = clone(info);
    if (neverDone(info)) info = swapStart(ex, info, typeof ctx.custom === 'function' ? ctx.custom() : ctx.custom);   // phase X
    info.swapped_from = ex.swapped_from || ex.name;     // the done screen offers to keep the swap in the routine
    if (asArray(ex.done).length) { info.done = []; exs.splice(i + 1, 0, info); s.current = i + 1; }
    else { info.done = []; exs[i] = info; }
  } else if (kind === 'note') {
    for (k = 0; k < exs.length; k++) if (exs[k].name === op.name) exs[k].note = op.text || '';
  } else if (kind === 'snote' && ex && !ex.cardio) {            // phase W: a note for today only (as gym_api)
    ex.session_note = cleanNote(op.text);
  } else if (kind === 'move_ex' && ex) {
    var mj = i + (op.dir < 0 ? -1 : 1);
    if (mj >= 0 && mj < exs.length) {
      var mt = exs[i]; exs[i] = exs[mj]; exs[mj] = mt;
      if (s.current === i) s.current = mj; else if (s.current === mj) s.current = i;
      s.rest_until = null;
    }
  } else if (kind === 'del_ex' && ex && exs.length > 1) {
    exs.splice(i, 1);
    if (s.current === i) s.current = Math.min(i, exs.length - 1);
    else if (s.current > i) s.current = s.current - 1;
    s.rest_until = null;
  } else if (kind === 'select' && ex) {
    s.current = i;
  } else if (kind === 'rest') {
    secs = num(op.secs, 90); s.rest_until = t + secs * 1000; s.rest_total = secs;
  } else if (kind === 'rest_add' && s.rest_until) {
    secs = num(op.secs, 30); s.rest_until += secs * 1000; s.rest_total += secs;
  } else if (kind === 'rest_skip') {
    s.rest_until = null;
  } else if (kind === 'add_ex' && op.name) {
    plan = getPlan();
    info = plan && asArray(plan.exercises).filter(function (e) { return e.name === op.name; })[0];
    info = info || (typeof ctx.newExercise === 'function' ? ctx.newExercise(op.name) : newExercise(op.name, ctx));
    info.done = [];
    if (op.at === 'start') { exs.unshift(clone(info)); s.current = 0; }
    else { exs.push(clone(info)); s.current = exs.length - 1; }
  } else if (kind === 'hr') {
    bpm = num(op.bpm);
    if (bpm > 30 && bpm < 230) { s.hr = {bpm: bpm, t: t}; s.hr_log = asArray(s.hr_log); s.hr_log.push(bpm); }
  } else if (kind === 'finish') {
    s.ended = t; s.summary = summary(s); s.finished = true; s.rest_until = null;
  } else if (kind === 'discard') {
    st.session = null;
  }
  return st;
}

/* ---------- Hevy-compatible CSV ---------- */

function quoteCsv(v) {
  var s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvRows(session) {
  if (!session) return [];
  var start = num(has(session, 'started') ? session.started : (has(session, 'start') ? session.start : parseAppDate(session.start_time)), Date.now());
  var end = num(has(session, 'ended') ? session.ended : (has(session, 'end') ? session.end : parseAppDate(session.end_time)), Date.now());
  var title = session.routine || session.title || 'Workout';
  var s0 = appDate(start), s1 = appDate(end), rows = [], i, j, k, e, warm, d, kind, gids = {};
  if (Array.isArray(session.exercises)) {
    gids = supersetIds(session.exercises);            // phase G: group number per superset letter
    for (i = 0; i < session.exercises.length; i++) {
      e = session.exercises[i]; d = asArray(e.done);
      if (!d.length) continue;
      warm = asArray(e.warm_done).slice().sort(function (a, b) { return a - b; }).filter(function (w) { return w < asArray(e.warmup).length; })
        .map(function (w) { return {d: e.warmup[w], kind: 'warmup'}; });
      k = 0;
      warm.concat(d.map(function (x) { return {d: x, kind: setTag(x.set_type)}; })).forEach(function (row) {
        var out = {title: title, start_time: s0, end_time: s1, description: 'Sollevo',
          exercise_title: e.name, superset_id: gids[ssOf(e)] || '', exercise_notes: cleanNote(e.session_note), set_index: k++, set_type: row.kind,
          weight_kg: fmtKg(row.d.w), reps: num(row.d.r), distance_km: '', duration_seconds: '',
          rpe: row.kind !== 'warmup' && row.d.rpe != null && row.d.rpe !== '' ? fmtG(row.d.rpe) : ''};
        if (isCardioSet(row.d)) {       // Hevy-style cardio row, as gym_api._write_csv
          out.weight_kg = ''; out.reps = ''; out.distance_km = row.d.km ? fmtG(row.d.km) : '';
          out.duration_seconds = row.d.sec ? String(row.d.sec) : ''; out.exercise_notes = cardioNotes(row.d);
        } else if (isTimedSet(row.d)) { // timed hold (plank): seconds only, as gym_api._write_csv
          out.weight_kg = ''; out.reps = ''; out.duration_seconds = String(row.d.sec);
        }
        rows.push(out);
      });
    }
  } else {
    var sup = session.supersets || {};                // edited sessions keep the letters in a small map
    var exn = session.exNotes || {};                  // ... and today's notes (phase W)
    var names = Object.keys(session.exercises || {});
    gids = supersetIds(names.map(function (n) { return {name: n, ss: sup[n]}; }));
    for (i = 0; i < names.length; i++) {
      var name = names[i]; k = 0;
      asArray(session.exercises[name]).forEach(function (x) {
        var hold = isTimedSet(x);
        rows.push({title: title, start_time: s0, end_time: s1, description: 'Sollevo',
          exercise_title: name, superset_id: gids[supersetLetter(sup[name])] || '', exercise_notes: isCardioSet(x) ? '' : cleanNote(exn[name]), set_index: k++,
          set_type: setTag(x.set_type),
          weight_kg: hold ? '' : fmtKg(setW(x)), reps: hold ? '' : setR(x), distance_km: '',
          duration_seconds: hold ? String(setSec(x)) : '', rpe: ''});
      });
    }
  }
  return rows;
}
function csv(sessions) {
  var lines = [FIELDS.join(',')], seen = {}, i, j, row, s, key;
  for (i = 0; i < asArray(sessions).length; i++) {
    s = sessions[i];
    var rows = csvRows(s);
    if (!rows.length) continue;
    // Hevy treats (title, start_time) as the identity of a workout - skip replays.
    key = rows[0].title + '|' + rows[0].start_time;
    if (seen[key]) continue;
    seen[key] = 1;
    for (j = 0; j < rows.length; j++) {
      row = rows[j];
      lines.push(FIELDS.map(function (f) { return quoteCsv(row[f]); }).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

global.GymCore = {
  MUSCLES: MUSCLES, LEVELS: LEVELS, MUSCLE_LIFTS: MUSCLE_LIFTS, APPROX: APPROX, MAIN_LIFTS: MAIN_LIFTS, perDumbbell: perDumbbell,
  STRENGTH_STANDARDS: STRENGTH_STANDARDS, BODYWEIGHT_LOADED: BODYWEIGHT_LOADED, FIELDS: FIELDS,
  UPPER: UPPER, LOWER: LOWER,
  FEMALE_ABS: FEMALE_ABS, standardsFor: standardsFor,
  setUnit: setUnit, unit: unit, unitLabel: unitLabel, toUnit: toUnit, fromUnit: fromUnit, wNum: wNum, wTxt: wTxt,
  volUnit: volUnit, kgOfLb: kgOfLb, LB: LB,
  e1rm: e1rm, step: step, goalReps: goalReps, percentTable: percentTable, percentBase: percentBase, target: target, warmup: warmup, rpeOf: rpeOf, effortWord: effortWord, coachTip: coachTip, setCheck: setCheck, usualReps: usualReps, checkinState: checkinState,
  projection: projection, e1rmFit: e1rmFit,
  planSet: planSet, plannedNext: plannedNext,
  programTarget: programTarget, programRuleAt: programRuleAt, programDefaults: programDefaults,
  musclesFor: musclesFor, alternatives: alternatives, equipmentOf: equipmentOf, swapStart: swapStart, classify: classify, setPresets: setPresets,
  presets: function () { return PRESET_NAMES.slice(); }, exerciseDb: exerciseDb, howToQuery: howToQuery, howToUrl: howToUrl,
  rateLift: rateLift, score: score, muscleLevels: muscleLevels, overall: overall, progress: progress,
  bwRatio: bwRatio, weighInNear: weighInNear, latestWeighIn: latestWeighIn, perBodyweight: perBodyweight, bwStrength: bwStrength,
  bodyWeek: bodyWeek, weekStats: weekStats, history: exerciseHistory, buildPlan: buildPlan,
  effortSets: effortSets, effortTrend: effortTrend,
  summary: summary, staleLive: staleLive, cleanNote: cleanNote, STALE_MS: STALE_MS, newExercise: newExercise, markPr: markPr, applyOp: applyOp, isSprint: isSprint, stats: stats, wrap: wrap,
  insights: insights, weekStart: weekStart,
  isCardio: isCardio, isTimed: isTimed, isTimedSet: isTimedSet, setSec: setSec,
  cardioEntry: cardioEntry, cardioSummary: cardioSummary, cardioNotes: cardioNotes, sprintRecords: sprintRecords,
  routineItem: routineItem, routineItems: routineItems, supersetLetter: supersetLetter,
  ssOf: ssOf, supersetGroup: supersetGroup, supersetInfo: supersetInfo, supersetIds: supersetIds,
  SET_TYPES: SET_TYPES, SET_TAG: SET_TAG, setTag: setTag, nextSetTag: nextSetTag,
  csvRows: csvRows, csv: csv, normalizeSession: normalizeSession, normalizeSessions: normalizeSessions,
  isStrength: isStrength, workSets: workSets, weekTrained: weekTrained, longestStreak: longestStreak,
  search: search,
  ratingKey: ratingKey, cleanRatings: cleanRatings, ratingOf: ratingOf, setRating: setRating,
  ratedSessions: ratedSessions, ratingAvg: ratingAvg
};
})(window);
