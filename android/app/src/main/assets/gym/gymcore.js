/* Gym Companion - shared data/engine layer (plain ES5, no dependencies).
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
var SKIP_TITLES = /cardio/i;
var REST_COMPOUND = 120, REST_ACCESSORY = 90;
var FIELDS = ['title', 'start_time', 'end_time', 'description', 'exercise_title', 'superset_id',
  'exercise_notes', 'set_index', 'set_type', 'weight_kg', 'reps', 'distance_km', 'duration_seconds', 'rpe'];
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
function asArray(v) { return Array.isArray(v) ? v : []; }

/* ---------- plan primitives ---------- */

// Estimated 1RM (Epley), rounded like gym_api._e1rm.
// rounded like Python's round(x, 1) (half to even), so records and PRs match the server exactly
function e1rm(w, r) { w = num(w); r = num(r); return w <= 0 || r <= 0 ? 0 : pyRound(w * (1 + r / 30) * 10) / 10; }

function step(name) {   // 0.5 kg for every exercise (progression + +/- buttons), owner request 2026-12-08
  return 0.5;
}
function goalReps(name) { return COMPOUND.test(String(name || '')) ? 8 : 12; }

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
function target(name, lastSets, stepSize) {
  var work = asArray(lastSets).filter(function (s) { return (s.set_type || 'normal') !== 'warmup'; });
  if (!work.length) work = asArray(lastSets);
  var out, why, ramp = false;
  function fin() {
    Object.defineProperty(out, 'why', {value: why, writable: true, configurable: true});
    Object.defineProperty(out, 'ramp', {value: ramp, writable: true, configurable: true});
    Object.defineProperty(out, 'target', {value: out});
    return out;
  }
  if (!work.length) { out = []; why = ''; return fin(); }
  var top = 0, i;
  for (i = 0; i < work.length; i++) top = Math.max(top, setW(work[i]));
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
  var rpe = rpeOf(atTop), felt = rpe === null ? '' : 'RPE ' + fmtKg(rpe) + ' · ';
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
      out = work.map(function (s) { return {w: r2(setW(s) + inc), r: setR(s)}; });
      why = felt + (rpe !== null && rpe <= 6 ? 'felt easy · ' : '') + 'ramp · add ' + fmtKg(inc) + ' kg to every set';
    } else {
      out = work.map(function (s) { return setW(s) === top ? {w: r2(top + inc), r: reps} : others(s); });
      why = felt + (rpe !== null && rpe <= 6 ? 'felt easy · ' : '') + 'add ' + fmtKg(inc) + ' kg';
    }
  } else if (hit) {
    if (ramp) {                                              // tough: run the same ramp again to own it
      out = work.map(function (s) { return {w: setW(s), r: setR(s)}; });
      why = felt + 'ramp · repeat it to own it';
    } else {
      out = work.map(function (s) { return setW(s) === top ? {w: top, r: setR(s)} : others(s); });
      why = felt + 'tough · repeat ' + fmtKg(top) + ' kg to own it';
    }
  } else if (rpe !== null && rpe >= 9.5 && minR < low && dropTo(top, step) > 0) {
    var nw = dropTo(top, step);
    out = work.map(function (s) { return setW(s) === top ? {w: nw, r: low} : others(s); });
    why = felt + (ramp ? 'ramp · too heavy · drop the top set to ' : 'too heavy · drop to ') +
      fmtKg(nw) + ' kg for more reps';
  } else if (rpe !== null && rpe <= 7) {
    out = moreReps(2);
    why = felt + (ramp ? 'ramp · more in the tank · +2 reps on the top set' : 'more in the tank · +2 reps at ' + fmtKg(top) + ' kg');
  } else {
    out = moreReps(1);
    why = felt + (ramp ? 'ramp · +1 rep on the top set' : '+1 rep at ' + fmtKg(top) + ' kg');
  }
  return fin();
}

// Reps to give back after adding weight, scaled to the jump (as gym_api._rep_drop): <=2.5% -> 1, <=5% -> 2, bigger -> 4.
function repDrop(top, inc) { return inc <= top * 0.025 + 1e-9 ? 1 : inc <= top * 0.05 + 1e-9 ? 2 : 4; }
function dropTo(w, step) { var nw = roundTo(w * 0.9, step); return nw >= w ? r2(w - step) : nw; }   // ~10% lighter

// In-session coach line after rating a set: what to do on the NEXT set of the same exercise.
// Returns {text, short, w, r} (short = watch-sized; w/r = the suggested next set) or null when "same again" is right.
function coachTip(ex, setIndex, rpe) {
  var d = asArray(ex && ex.done)[setIndex]; rpe = Number(rpe);
  if (!d || !isFinite(rpe) || isCardioSet(d)) return null;
  var tg = asArray(ex.target), t = tg[Math.min(setIndex, tg.length - 1)] || {w: d.w, r: d.r};
  var step = num(ex.step) || 0.5, w = num(d.w), r = num(d.r), want = num(t.r) || r;
  var low = COMPOUND.test(String(ex.name || '')) ? 6 : 8, nw;
  // mid-ramp (the next planned set is heavier): follow the plan, only soften the jump when it got hard
  var nx = tg[setIndex + 1], nxW = nx ? num(nx.w) : 0;
  if (w > 0 && nxW > w) {
    if (rpe >= 9.5) return {text: 'Very tough \u00b7 stay at ' + fmtKg(w) + ' kg next set', short: 'Tough \u00b7 stay ' + fmtKg(w) + ' kg', w: w, r: num(nx.r) || r};
    nw = roundTo(w + (nxW - w) / 2, step);
    if (rpe >= 8.5 && nw > w && nw < nxW)
      return {text: 'Getting tough \u00b7 go to ' + fmtKg(nw) + ' kg, not ' + fmtKg(nxW), short: 'Tough \u00b7 ' + fmtKg(nw) + ' kg next', w: nw, r: num(nx.r) || r};
    return null;
  }
  if (w > 0 && r >= want && rpe <= 6) return {text: 'Felt easy · try ' + fmtKg(r2(w + 2 * step)) + ' kg next set', short: 'Easy · try ' + fmtKg(r2(w + 2 * step)) + ' kg', w: r2(w + 2 * step), r: r};
  if (w > 0 && rpe >= 9.5 && r < Math.min(want, low) && dropTo(w, step) > 0) {
    nw = dropTo(w, step);
    return {text: 'Too heavy · drop to ' + fmtKg(nw) + ' kg and aim for ' + want + ' reps', short: 'Heavy · ' + fmtKg(nw) + ' kg × ' + want, w: nw, r: want};
  }
  if (r < want && rpe <= 7) return {text: 'More in the tank · go for ' + want + ' reps', short: 'Go for ' + want + ' reps', w: w, r: want};
  if (rpe >= 9 && r >= want) return {text: 'Tough set · keep ' + fmtKg(w) + ' kg, a rep less is fine', short: 'Tough · keep ' + fmtKg(w) + ' kg', w: w, r: Math.max(1, r - 1)};
  return null;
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
  var sets = [];
  if (n.indexOf('barbell') >= 0 || n.indexOf('smith') >= 0) {
    if (top < 40) return [];
    sets = [[20, 10], [roundTo(top * 0.5, 2.5), 5], [roundTo(top * 0.7, 2.5), 3], [roundTo(top * 0.85, 2.5), 2]];
  } else if (n.indexOf('dumbbell') >= 0) {
    if (top < 16) return [];
    sets = [[roundTo(top * 0.5, 2), 8], [roundTo(top * 0.75, 2), 4]];
  } else if (n.indexOf('machine') >= 0 || n.indexOf('press') >= 0) {
    if (top < 40) return [];
    sets = [[roundTo(top * 0.5, 5), 8], [roundTo(top * 0.75, 5), 4]];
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
// Preset exercise library (exercises.json), loaded by the store. Checked after EXACT and before the
// keyword RULES, same order as gym_muscles.muscles_for.
var PRESETS = {}, PRESET_NAMES = [], CARDIO = {};
function isCardio(name) { return has(CARDIO, name); }
function setPresets(list) {
  PRESETS = {}; PRESET_NAMES = []; CARDIO = {};
  asArray(list).forEach(function (x) {
    if (!x || !x.name || !asArray(x.primary).length) return;
    PRESETS[x.name] = {primary: asArray(x.primary).slice(), secondary: asArray(x.secondary).slice(), equipment: x.equipment || ''};
    if (x.cardio) CARDIO[x.name] = 1;
    PRESET_NAMES.push(x.name);
  });
  return PRESET_NAMES.length;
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
function alternatives(name, allNames, custom) {
  var mine = musclesFor(name, custom).primary;
  if (!mine.length) return [];
  return asArray(allNames).filter(function (other) {
    if (other === name) return false;
    var p = musclesFor(other, custom).primary;
    return p.length > 0 && p[0] === mine[0];
  });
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
  var total = loaded ? e + w : e, ratio = total / w, idx = -1, i;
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
function stats(sessions, bodyweights) {
  sessions = normalizeSessions(sessions);
  var workouts = [], ex = {}, order = [], prs = [], i, name;
  for (i = 0; i < sessions.length; i++) {
    var s = sessions[i];
    if (SKIP_TITLES.test(s.title)) continue;
    var sets = 0, reps = 0, vol = 0;
    for (name in s.exercises) {
      if (!has(s.exercises, name)) continue;
      var ss = s.exercises[name];
      if (!ss || !ss.length || !isStrength(ss)) continue;
      var work = workSets(ss), v = 0, top = null, topE = -1, heavy = 0, j, x, e;
      for (j = 0; j < work.length; j++) {
        x = work[j]; sets++; reps += setR(x); v += setW(x) * setR(x);
        e = e1rm(setW(x), setR(x));
        if (top === null || e > topE || (e === topE && setW(x) > setW(top))) { top = x; topE = e; }
        if (setW(x) > heavy) heavy = setW(x);
      }
      vol += v;
      var r = ex[name];
      if (!r) { r = ex[name] = {name: name, sessions: 0, first_date: s.date_str, last_date: null, best_e1rm: 0, best_e1rm_date: null,
        heaviest: 0, heaviest_date: null, best_volume: 0, total_reps: 0, total_volume: 0}; order.push(name); }
      if (r.sessions && topE > r.best_e1rm && r.best_e1rm > 0)
        prs.push({date: s.date_str, ex: name, kind: 'e1rm', w: setW(top), r: setR(top), e1rm: topE});
      if (r.sessions && heavy > r.heaviest && r.heaviest > 0) {
        var hr = 0; for (j = 0; j < work.length; j++) if (setW(work[j]) === heavy) hr = Math.max(hr, setR(work[j]));
        prs.push({date: s.date_str, ex: name, kind: 'weight', w: heavy, r: hr, e1rm: topE});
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
function canonSets(raw, warmDone, warmList) {
  var out = [], i, x;
  for (i = 0; i < asArray(raw).length; i++) {
    x = raw[i];
    var cs = {weight_kg: setW(x), reps: setR(x), set_type: x.set_type || 'normal',
      distance_km: num(has(x, 'distance_km') ? x.distance_km : x.km),
      set_index: has(x, 'set_index') ? num(x.set_index) : i,
      duration_seconds: num(has(x, 'duration_seconds') ? x.duration_seconds : x.sec), rpe: has(x, 'rpe') ? x.rpe : null,
      t: x.t || null, pr: x.pr || null};
    if (isCardioSet(x)) { cs.mode = x.mode; cs.kmh = num(x.kmh); cs.kcal = num(x.kcal); }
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
  var ex = {}, name, sets;
  if (Array.isArray(s.exercises)) {
    for (var i = 0; i < s.exercises.length; i++) {
      var e = s.exercises[i];
      if (!e || !e.name) continue;
      ex[e.name] = canonSets(e.done || [], e.warm_done || [], e.warmup || []);
    }
  } else {
    for (name in (s.exercises || {})) {
      if (!has(s.exercises, name)) continue;
      ex[name] = canonSets(s.exercises[name]);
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
    exercises: ex, total_sets: has(s, 'total_sets') ? num(s.total_sets) : totalSets,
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
  var i;
  for (i = 0; i < sets.length; i++) if (setR(sets[i]) > 0) break;
  if (i === sets.length) return false;
  for (i = 0; i < sets.length; i++) if (num(sets[i].distance_km) > 0) return false;
  return true;
}
function workSets(sets) {
  var w = sets.filter(function (s) { return s.set_type !== 'warmup'; });
  return w.length ? w : sets;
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
  var prs = st.prs.filter(function (p) { return p.date >= startStr && p.date <= endStr; })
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

  /* ---- muscle-group credit + heat map (same rules as progress() weeks) */
  var groups = {push: 0, pull: 0, legs: 0, core: 0}, muscles = {};
  for (i = 0; i < periodSessions.length; i++) {
    var pexs = periodSessions[i].exercises;
    for (name in pexs) {
      if (!has(pexs, name) || !isStrength(pexs[name])) continue;
      mm = musclesFor(name, custom); n = workSets(pexs[name]).length;
      for (k = 0; k < mm.primary.length; k++) { m = mm.primary[k]; muscles[m] = (muscles[m] || 0) + n; }
      for (k = 0; k < mm.secondary.length; k++) { m = mm.secondary[k]; muscles[m] = (muscles[m] || 0) + n * 0.5; }
      gc = groupCredit(mm);
      for (g in gc) if (has(gc, g)) groups[g] += n * gc[g];
    }
  }
  for (m in muscles) if (has(muscles, m)) muscles[m] = r1(muscles[m]);
  for (g in groups) if (has(groups, g)) groups[g] = r1(groups[g]);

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
      var leadTxt = lead.ex + ' ' + fmtKg(lead.w) + ' kg \u00d7 ' + lead.r;
      good.push(insight('prs', '🏆', prs.length === 1 ? 'New record' : 'New records',
        prs.length === 1 ? '1 new personal record \u2014 ' + leadTxt + '.' : pluralCount(prs.length, 'new personal record', 'new personal records') + ' \u2014 ' + leadTxt + ' led the way.',
        {count: prs.length, best: lead}));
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
    var wFrom = P.end - 28 * DAY, stalledBy = {};
    for (i = 0; i < sessions.length; i++) {
      var ssess = sessions[i];
      if (ssess.start < wFrom || ssess.start > P.end) continue;
      for (name in ssess.exercises) {
        if (!has(ssess.exercises, name) || !isStrength(ssess.exercises[name])) continue;
        var rec = stalledBy[name] || (stalledBy[name] = {sessions: 0, best: 0, top_w: 0});
        rec.sessions++;
        var ws = workSets(ssess.exercises[name]);
        for (j = 0; j < ws.length; j++) {
          rec.best = Math.max(rec.best, e1rm(setW(ws[j]), setR(ws[j])));
          rec.top_w = Math.max(rec.top_w, setW(ws[j]));
        }
      }
    }
    var beforeWin = bestsUntil(sessions, wFrom - 1, seed), stalled = null;
    keys(stalledBy).forEach(function (nm) {
      var r = stalledBy[nm], prior = beforeWin[nm] ? num(beforeWin[nm][0]) : 0;
      if (r.sessions < 3 || prior <= 0 || r.best > prior + 1e-9) return;
      if (!stalled || r.sessions > stalled.sessions || (r.sessions === stalled.sessions && nm < stalled.name))
        stalled = {name: nm, sessions: r.sessions, best: prior, top_w: r.top_w};
    });
    if (stalled) {
      improve.push(insight('stalled', '⏸️', 'A nudge',
        stalled.name + ' has held around ' + f1(stalled.top_w > 0 ? stalled.top_w : stalled.best) +
          ' kg. Try one more rep at the same weight before going heavier.',
        {name: stalled.name, weight: r1(stalled.top_w), e1rm: r1(stalled.best)}));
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
        'Sessions felt very hard (RPE ' + fmtKg(rpeAvg) + ' avg). ' + (kind === 'week' ? 'A slightly easier week' : 'An easier week or two') + ' can help you come back stronger.',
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
      sets: work.map(function (x) { return {w: setW(x), r: setR(x)}; })});
  }
  var names = {}, all;
  sessions.forEach(function (s) { Object.keys(s.exercises).forEach(function (n) { names[n] = 1; }); });
  asArray(ctx.custom).forEach(function (c) { var n = typeof c === 'string' ? c : (c && c.name); if (n) names[n] = 1; });
  all = Object.keys(names).sort();
  return {name: name, sessions: pts, muscles: musclesFor(name, ctx.custom),
    note: (ctx.notes && ctx.notes[name]) || '', alternatives: alternatives(name, all, ctx.custom)};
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

// Same shape as /api/gym/plan.
function buildPlan(opts) {
  opts = opts || {};
  var sessions = normalizeSessions(opts.sessions);
  var notes = opts.notes || {}, cfg = routineConfig(opts.routines);
  var custom = customNames(opts.custom), seed = opts.seedBests || {};
  var lastBy = {}, bestBy = {}, weightsBy = {}, i, j, name, sets, work, x, e, b, tr, tg;
  for (name in seed) {
    if (!has(seed, name)) continue;
    var v = bestEntry(seed[name]);
    if (v.e > 0) bestBy[name] = {e1rm: v.e, w: v.w, r: v.r, max_w: v.w};
  }
  for (i = 0; i < sessions.length; i++) {
    for (name in sessions[i].exercises) {
      if (!has(sessions[i].exercises, name)) continue;
      sets = sessions[i].exercises[name];
      if (!isStrength(sets)) continue;
      work = workSets(sets);
      lastBy[name] = {date: sessions[i].date_str, sets: work};
      if (!weightsBy[name]) weightsBy[name] = [];
      for (j = 0; j < work.length; j++) {
        x = work[j]; weightsBy[name].push(setW(x));
        b = bestBy[name] || (bestBy[name] = {e1rm: 0, w: 0, r: 0, max_w: 0});
        e = e1rm(setW(x), setR(x));
        if (e > b.e1rm) { b.e1rm = e; b.w = setW(x); b.r = setR(x); }
        b.max_w = Math.max(b.max_w, setW(x));
      }
    }
  }
  function exInfo(n) { var info = exInfo0(n); return isCardio(n) ? cardioInfo(info) : info; }
  function exInfo0(n) {
    var last = lastBy[n] || {date: null, sets: []}, st = step(n);
    tr = target(n, last.sets, st); tg = asArray(tr);
    var why = tr.why || '';
    if (!tg.length) { tg = [{w: 20, r: 10}, {w: 20, r: 10}, {w: 20, r: 10}]; why = 'new exercise'; }
    return {name: n,
      last: last.sets.map(function (s) { return {w: setW(s), r: setR(s)}; }),
      last_date: last.date, target: tg, why: why, step: st, warmup: warmup(n, tg),
      rest: COMPOUND.test(n) ? REST_COMPOUND : REST_ACCESSORY,
      best: bestBy[n] || {e1rm: 0, w: 0, r: 0, max_w: 0},
      group: classify(n), muscles: musclesFor(n, custom), note: notes[n] || ''};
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
    var names = has(cfg.templates, title) ? cfg.templates[title].slice() :
      Object.keys(latest.exercises).filter(function (n) { return isStrength(latest.exercises[n]); });
    routines.push({name: title, count: ss.length, last_date: latest ? latest.date_str : null,
      last_volume: latest ? rnd(latest.total_volume_kg) : null,
      last_minutes: latest ? latest.duration_min : null,
      custom: has(cfg.templates, title), exercises: names.map(exInfo)});
  }
  routines.sort(function (a, b) { return (b.last_date || '9999').localeCompare(a.last_date || '9999'); });
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var recent = routines.filter(function (r) {
    if (!r.last_date || r.count < 3) return false;
    var d = new Date(r.last_date + 'T00:00:00');
    return (today.getTime() - d.getTime()) / 86400000 <= 42;
  });
  var suggested = recent.length ? recent.slice().sort(function (a, b) { return (a.last_date || '').localeCompare(b.last_date || ''); })[0].name :
    (routines.length ? routines[0].name : null);
  var inRoutines = [];   // exercises listed in your routines (not the routine names themselves)
  Object.keys(cfg.templates).forEach(function (t) { inRoutines = inRoutines.concat(asArray(cfg.templates[t])); });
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
var CARDIO_MODES = ['sprint', 'jog', 'run'];
function clampN(v, lo, hi) { v = parseFloat(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo; }
function cardioEntry(o, t) {
  o = o || {};
  return {w: 0, r: 0, t: t, pr: null, sec: pyRound(clampN(o.sec, 0, 36000)),
    km: pyRound(clampN(o.km, 0, 200) * 100) / 100, kmh: pyRound(clampN(o.kmh, 0, 60) * 10) / 10,
    kcal: pyRound(clampN(o.kcal, 0, 5000)), mode: CARDIO_MODES.indexOf(o.mode) >= 0 ? o.mode : 'run'};
}
function isCardioSet(d) { return !!d && CARDIO_MODES.indexOf(d.mode) >= 0; }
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
function cardioNotes(d) { return 'mode=' + d.mode + '; speed=' + fmtG(d.kmh) + ' km/h; kcal=' + d.kcal; }
function cardioInfo(info) {
  var c = clone(info); c.cardio = true; c.target = []; c.warmup = []; c.why = 'cardio'; c.step = 0; c.last = [];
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
  return null;
}
function newExercise(name, ctx) {
  ctx = ctx || {};
  var notes = typeof ctx.notes === 'function' ? (ctx.notes() || {}) : (ctx.notes || {});
  var custom = typeof ctx.custom === 'function' ? (ctx.custom() || []) : (ctx.custom || []);
  var info = customMap(custom)[name] || {}, ref = info.ref_max || {}, tg, best;
  if (num(ref.w) > 0 && num(ref.r) > 0) {
    tg = [{w: num(ref.w), r: num(ref.r)}, {w: num(ref.w), r: num(ref.r)}, {w: num(ref.w), r: num(ref.r)}];
    best = {e1rm: e1rm(ref.w, ref.r), w: num(ref.w), r: num(ref.r), max_w: num(ref.w)};
  } else {
    tg = [{w: 20, r: 10}, {w: 20, r: 10}, {w: 20, r: 10}]; best = {e1rm: 0, max_w: 0};
  }
  var out = {name: name, last: [], target: tg, why: ref.w > 0 ? 'reference max' : 'new exercise',
    warmup: warmup(name, tg), step: step(name), rest: COMPOUND.test(name) ? REST_COMPOUND : REST_ACCESSORY,
    best: best, group: classify(name), muscles: musclesFor(name, custom), note: notes[name] || ''};
  return isCardio(name) ? cardioInfo(out) : out;
}

// Port of gym_api._apply. Returns a NEW state; never mutates the input.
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
    var w = num(op.w), r = num(op.r);
    ex.done.push({w: w, r: r, t: t, pr: markPr(ex, w, r)});
    delete ex.tip;                 // the coach tip was about this set; it is done now
    s.current = i;
    secs = num(op.rest, ex.rest || REST_ACCESSORY);
    s.rest_until = t + secs * 1000; s.rest_total = secs;
    if (ex.done.length >= asArray(ex.target).length) {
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
  } else if (kind === 'edit' && ex) {
    k = num(op.i, -1);
    if (k >= 0 && k < asArray(ex.done).length) {
      var d = ex.done[k];
      d.w = num(op.w, d.w); d.r = num(op.r, d.r);
      d.pr = markPr({best: ex.best, done: ex.done.slice(0, k)}, d.w, d.r);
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
    if (asArray(ex.done).length) { exs.splice(i + 1, 0, clone(info)); s.current = i + 1; }
    else { info.done = []; exs[i] = clone(info); }
  } else if (kind === 'note') {
    for (k = 0; k < exs.length; k++) if (exs[k].name === op.name) exs[k].note = op.text || '';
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
    info.done = []; exs.push(clone(info)); s.current = exs.length - 1;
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
  var s0 = appDate(start), s1 = appDate(end), rows = [], i, j, k, e, warm, d, kind;
  if (Array.isArray(session.exercises)) {
    for (i = 0; i < session.exercises.length; i++) {
      e = session.exercises[i]; d = asArray(e.done);
      if (!d.length) continue;
      warm = asArray(e.warm_done).slice().sort(function (a, b) { return a - b; }).filter(function (w) { return w < asArray(e.warmup).length; })
        .map(function (w) { return {d: e.warmup[w], kind: 'warmup'}; });
      k = 0;
      warm.concat(d.map(function (x) { return {d: x, kind: 'normal'}; })).forEach(function (row) {
        var out = {title: title, start_time: s0, end_time: s1, description: 'Gym Companion',
          exercise_title: e.name, superset_id: '', exercise_notes: '', set_index: k++, set_type: row.kind,
          weight_kg: fmtKg(row.d.w), reps: num(row.d.r), distance_km: '', duration_seconds: '',
          rpe: row.kind === 'normal' && row.d.rpe != null && row.d.rpe !== '' ? fmtG(row.d.rpe) : ''};
        if (isCardioSet(row.d)) {       // Hevy-style cardio row, as gym_api._write_csv
          out.weight_kg = ''; out.reps = ''; out.distance_km = row.d.km ? fmtG(row.d.km) : '';
          out.duration_seconds = row.d.sec ? String(row.d.sec) : ''; out.exercise_notes = cardioNotes(row.d);
        }
        rows.push(out);
      });
    }
  } else {
    for (i = 0; i < Object.keys(session.exercises || {}).length; i++) {
      var name = Object.keys(session.exercises)[i]; k = 0;
      asArray(session.exercises[name]).forEach(function (x) {
        rows.push({title: title, start_time: s0, end_time: s1, description: 'Gym Companion',
          exercise_title: name, superset_id: '', exercise_notes: '', set_index: k++,
          set_type: x.set_type === 'warmup' ? 'warmup' : 'normal',
          weight_kg: fmtKg(setW(x)), reps: setR(x), distance_km: '', duration_seconds: '', rpe: ''});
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
  MUSCLES: MUSCLES, LEVELS: LEVELS, MUSCLE_LIFTS: MUSCLE_LIFTS, APPROX: APPROX,
  STRENGTH_STANDARDS: STRENGTH_STANDARDS, BODYWEIGHT_LOADED: BODYWEIGHT_LOADED, FIELDS: FIELDS,
  FEMALE_ABS: FEMALE_ABS, standardsFor: standardsFor,
  e1rm: e1rm, step: step, goalReps: goalReps, target: target, warmup: warmup, rpeOf: rpeOf, coachTip: coachTip,
  musclesFor: musclesFor, alternatives: alternatives, classify: classify, setPresets: setPresets,
  presets: function () { return PRESET_NAMES.slice(); },
  rateLift: rateLift, score: score, muscleLevels: muscleLevels, overall: overall, progress: progress,
  bodyWeek: bodyWeek, weekStats: weekStats, history: exerciseHistory, buildPlan: buildPlan,
  summary: summary, newExercise: newExercise, applyOp: applyOp, stats: stats, wrap: wrap,
  isCardio: isCardio, cardioEntry: cardioEntry, cardioSummary: cardioSummary,
  csvRows: csvRows, csv: csv, normalizeSession: normalizeSession, normalizeSessions: normalizeSessions
};
})(window);
