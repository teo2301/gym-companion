#!/usr/bin/env node
/* Unit tests for lift goals (phase L). No dependencies, no browser.
 *
 *   node tools/test_goals.js            -> "GOALS TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_goals.js
 *
 * Covers: the stored shape (three active at most, one goal per lift, typos refused), the derived
 * status (start = best e1RM on the day the goal was set; Done / Log 4 sessions / On pace / Behind),
 * a goal reached mid-workout (it turns Done, the sheet fires once, the achievement follows the
 * history and re-locks when that workout is deleted), the shared Home "This week" card (three rows,
 * goals ranked with the quests) and a backup round trip. Acceptance for the projection move:
 * GymCore.projection() must give byte-identical results to the copy that used to live in progress.js,
 * checked over seeded random series and over every exercise in the real-data copy (imported through
 * gym_api's existing Hevy importer).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

/* one window for every file, like the page: goals.js and achieve.js see the same GymCore */
const win = {};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'gymcache.js', 'goals.js', 'achieve.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const G = win.GymCore, Goals = win.Goals, A = win.Achieve;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

const NOW = new Date(2026, 11, 10, 10, 0, 0).getTime();       // Thu 10 Dec 2026
const BENCH = 'Bench Press (Barbell)';
const ROW = 'Bent Over Row (Barbell)';

/* ---------- 1. the stored shape ---------- */
async function main() {
const messy = [
  {ex: BENCH, kg: 100, by: '2027-03-01', set: '2026-10-27'},
  {ex: '  ', kg: 100, by: '2027-03-01', set: '2026-10-27'},        // no exercise
  {ex: ROW, kg: -5, by: '2027-03-01', set: '2026-10-27'},          // no target
  {ex: ROW, kg: 90, by: '03/01/2027', set: '2026-10-27'},          // date not ISO
  {ex: ROW, kg: 88, by: '2027-02-01', set: '2026-10-27', celebrated: '2026-12-01'},
  {ex: ROW, kg: 92.46, by: '2027-04-01', set: '2026-11-30'}        // a newer goal for the same lift
];
const clean = Goals.clean(messy);
eq(clean.length, 2, 'one row per lift, junk dropped');
eq(clean.map(r => r.ex), [BENCH, ROW], 'oldest goal first');
eq(clean[1].kg, 92.46, 'target kept to 0.01 kg (so a pound target such as 225 lb = 102.06 kg reads back exactly)');
eq(clean[1].set, '2026-11-30', 'the newest goal for a lift wins');
eq(Goals.clean([{ex: BENCH, kg: 100, by: '2027-03-01', set: '2026-10-27', celebrated: '2026-12-01'}])[0].celebrated,
  '2026-12-01', 'the celebration date survives a read');

/* ---------- 2. the derived status: start, done, waiting, on pace, behind ---------- */
/* a steady line: +14 kg of estimated 1RM over 98 days (about 4.3 kg a month) */
const PTS = [
  {date: '2026-09-01', e1rm: 80}, {date: '2026-09-15', e1rm: 82}, {date: '2026-09-29', e1rm: 84},
  {date: '2026-10-13', e1rm: 86}, {date: '2026-10-27', e1rm: 88}, {date: '2026-11-10', e1rm: 90},
  {date: '2026-11-24', e1rm: 92}, {date: '2026-12-08', e1rm: 94}
];
const goal = {ex: BENCH, kg: 100, by: '2027-03-01', set: '2026-10-27'};
const st = Goals.status(goal, PTS, NOW);
eq(st.start, 88, 'the bar starts at the best 1RM on the day the goal was set');
eq(st.best, 94, 'best e1RM since then');
eq(st.pace, 'on', 'a 4-week run at this rate reaches 100 kg before 1 Mar');
eq(st.text, 'On pace', 'on-pace wording');
eq(Math.round(st.pct * 100), 50, 'the bar is half way from 88 to 100');
ok(st.daysLeft > 0, 'days left counts down to the goal date');

const close = Goals.status(Object.assign({}, goal, {by: '2027-01-01'}), PTS, NOW);
eq(close.pace, 'behind', 'the same rate misses a 1 Jan date');
eq(close.text, 'Behind', 'behind wording');

const few = Goals.status(Object.assign({}, goal, {set: '2026-11-10'}), PTS, NOW);
eq([few.start, few.pace, few.setsSince], [90, 'waiting', 3], 'a fresh goal waits for 4 sessions');
eq(few.text, 'Log 4 sessions to see your pace', 'waiting wording is the plan\'s own sentence');

const done = Goals.status(Object.assign({}, goal, {kg: 94}), PTS, NOW);
eq([done.done, done.pace, done.text, done.reached], [true, 'done', 'Done', '2026-12-08'], 'reaching the target ends the goal');
eq(done.pct, 1, 'a done goal is a full bar');

/* a falling line is Behind, not a promise */
const falling = PTS.map((p, i) => ({date: p.date, e1rm: 94 - i * 2}));
eq(Goals.status(goal, falling, NOW).pace, 'behind', 'a falling trend reads Behind');

eq(Goals.suggest(PTS, BENCH), 99, 'a suggested target is 5% above the best, on the 0.5 kg step');
eq(Goals.suggest([], BENCH), null, 'no history, no suggestion');

/* ---------- 3. writing a goal: cap, replace, validation ---------- */
const fakeStore = {
  data: {},
  get(k) { return Promise.resolve(this.data[k]); },
  set(k, v) { this.data[k] = v; return Promise.resolve(v); },
  sessions() { return Promise.resolve(this.sessions_ || []); }
};
win.Store = fakeStore;

/* three is the most; a fourth lift is refused, replacing one of the three is allowed */
const three = [BENCH, ROW, 'Squat (Barbell)'].map((ex, i) => ({ex, kg: 100 + i, by: '2027-03-01', set: '2026-10-0' + (i + 1)}));
fakeStore.data.liftGoals = three;
let res = await Goals.setGoal(three, {ex: 'Deadlift (Barbell)', kg: 200, by: '2027-03-01'}, NOW);
eq([res.ok, res.error], [false, 'Three goals at a time \u2014 clear one first'], 'a fourth active goal is refused');
res = await Goals.setGoal(three, {ex: BENCH, kg: 105, by: '2027-04-01'}, NOW);
eq(res.ok, true, 'an existing goal can be changed');
eq([res.rows.filter(r => r.ex === BENCH).length, res.rows.filter(r => r.ex === BENCH)[0].kg], [1, 105], 'changed in place');
eq(res.rows.filter(r => r.ex === BENCH)[0].set, '2026-12-10', 'set = today, so the bar restarts from today');
res = await Goals.setGoal([], {ex: BENCH, kg: 100, by: '2026-12-10'}, NOW);
eq([res.ok, res.error], [false, 'Pick a date after today'], 'a date in the past is refused');
res = await Goals.setGoal([], {ex: BENCH, kg: 0, by: '2027-01-01'}, NOW);
eq([res.ok, res.error], [false, 'Enter a target weight'], 'no target is refused');

/* ---------- 4. a goal reached mid-workout: Done, one sheet, the achievement follows ---------- */
/* real sessions: two bench sessions a week apart, the second one reaching 100 kg */
function session(dateISO, name, pairs) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, 18, 0, 0).getTime();
  return {start, end: start + 3600000, title: 'Test ' + dateISO, date_str: dateISO,
    exercises: [{name, done: pairs.map(x => ({weight_kg: x[0], reps: x[1], set_type: 'normal'}))}]};
}
const sessions = [
  session('2026-11-24', BENCH, [[80, 5], [80, 5]]),
  session('2026-12-01', BENCH, [[85, 5]]),
  session('2026-12-08', BENCH, [[90, 5]])            // e1RM 105, over a 95 kg goal
];
fakeStore.sessions_ = sessions;
fakeStore.data.liftGoals = [{ex: BENCH, kg: 95, by: '2027-02-01', set: '2026-11-01'}];
const fired = [];
win.openSheet = function (html) { fired.push(html); };
win.closeSheet = function () {};
global.document = {getElementById: () => null, createElement: () => ({style: {}, children: [], appendChild() {}, setAttribute() {}}), querySelectorAll: () => []};
win.cur = 'home';
const rows = await Goals.ensure(NOW);
eq(rows.length, 1, 'one goal row');
eq([rows[0].st.done, rows[0].st.pace], [true, 'done'], 'the workout that hit the target turns the goal Done');
eq(rows[0].ratio, 1, 'a done goal sorts first');

const wait = ms => new Promise(r => setTimeout(r, ms));
await Goals.refresh();
await wait(700);                                     // the celebration sheet waits for a quiet moment
eq(fired.length, 1, 'the celebration sheet fires once');
ok(/Goal reached/.test(fired[0]) && /95/.test(fired[0]), 'it names the target');
for (let i = 0; i < 20 && !fakeStore.data.liftGoals[0].celebrated; i++) await wait(50);   // marked when it showed
const todayISO = (function () { const d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); })();
eq(fakeStore.data.liftGoals[0].celebrated, todayISO, 'the celebration date is stored, so it never repeats');
const again = await Goals.ensure();
eq(again[0].goal.celebrated, todayISO, 'a second read still sees it celebrated');

/* the achievement comes from the same history: deleting the session that reached it re-locks */
const withGoal = A.compute(sessions, {now: NOW, exDb: DB, goals: fakeStore.data.liftGoals});
ok(withGoal.earned.indexOf('goal_reached') >= 0, 'a reached goal earns the goal achievement');
const without = A.compute(sessions.slice(0, 1), {now: NOW, exDb: DB, goals: fakeStore.data.liftGoals});
ok(without.earned.indexOf('goal_reached') < 0, 'deleting the workout that reached it re-locks the achievement');
ok(A.compute(sessions, {now: NOW, exDb: DB, goals: []}).earned.indexOf('goal_reached') < 0, 'no goals, no achievement');

/* ---------- 5. the shared Home card: three rows, goals ranked with the quests ---------- */
const doc = fakeDom();
global.document = doc.doc;
win.cur = 'home';
const quests = A.compute([], {now: NOW, exDb: DB});
A.renderCard(doc.el, quests);
eq(doc.el.style.display, 'none', 'no history: no card');
const left = A.compute(sessions.concat([session('2026-12-03', ROW, [[60, 8]])]), {now: NOW, exDb: DB, goals: []});
await Goals.ensure(NOW);
A.renderCard(doc.el, left);
eq(doc.el.style.display, '', 'the card shows with history');
eq(doc.count('twrow'), 3, 'three rows in all, goals and quests together');
ok(doc.text().indexOf(BENCH) >= 0, 'the done goal is on the card');
ok(doc.text().indexOf('Done') >= 0, 'and it says Done');
/* the goal (ratio 1) outranks a quest with barely any progress: it is the first row */
const firstRowText = doc.el.children[0].children[1].textContent;
ok(firstRowText.indexOf(BENCH) >= 0, 'the done goal sorts above the quests (row one is the goal)');

/* ---------- 6. backup round trip (the store picks liftGoals up) ---------- */
const storeSrc = fs.readFileSync(path.join(SRC, 'gymstore.js'), 'utf8');
ok(/var KEYS = \[[^\]]*'liftGoals'[^\]]*\]/.test(storeSrc), 'liftGoals is in the store KEYS');
ok(/liftGoals: 'gymLiftGoals'/.test(storeSrc), 'liftGoals has its own local key');
ok(/liftGoals: asArray\(v\[11\]\)/.test(storeSrc), 'a backup carries the goals');
ok(/next\.liftGoals = asArray\(pick\('liftGoals', \[\]\)\)/.test(storeSrc), 'replace restores them');
ok(/glBy/.test(storeSrc) && /next\.liftGoals = Object\.keys\(glBy\)/.test(storeSrc), 'merge keeps one goal per lift');

/* ---------- 7. the projection move: byte-identical to the copy progress.js used to hold ---------- */
function legacyProjection(pts, levels, now) {
  var P = pts.filter(function (p) { return p.e1rm > 0; }).slice(-8);
  if (P.length < 4) return null;
  now = now || Date.now();
  var t0 = new Date(P[0].date + 'T12:00:00').getTime(), n = P.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
  var X = P.map(function (p) { return (new Date(p.date + 'T12:00:00').getTime() - t0) / 864e5; });
  P.forEach(function (p, i) { sx += X[i]; sy += p.e1rm; sxx += X[i] * X[i]; sxy += X[i] * p.e1rm; });
  var den = n * sxx - sx * sx; if (!den) return null;
  var b = (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;
  var today = (now - t0) / 864e5;
  if (!(b > 0) || today - X[n - 1] > 120) return null;
  var fitNow = a + b * today, best = Math.max.apply(null, P.map(function (p) { return p.e1rm; }));
  var next = (levels || []).filter(function (l) { return l.kg > Math.max(fitNow, best); })[0], days, target, level = null;
  if (next && (next.kg - fitNow) / b <= 365) { target = next.kg; level = next.level; days = (next.kg - fitNow) / b; }
  else { days = 91; target = Math.round(2 * (fitNow + b * days)) / 2; }
  if (target <= best) return null;
  return {perMonth: Math.round(10 * b * 30.44) / 10, target: target, level: level, date: new Date(now + Math.ceil(days) * 864e5)};
}
function same(a, b) {
  if (!a || !b) return a === b;
  return a.perMonth === b.perMonth && a.target === b.target && a.level === b.level &&
    a.date.getTime() === b.date.getTime();
}
/* seeded LCG so the series are random but repeatable */
let seed = 42;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function rdate(dayOffset) {
  const d = new Date(Date.UTC(2026, 0, 1) + dayOffset * 864e5);
  return d.toISOString().slice(0, 10);
}
const LEVELS = [{level: 'Novice', kg: 70}, {level: 'Intermediate', kg: 90}, {level: 'Advanced', kg: 115}];
let checked = 0, mismatches = 0;
for (let s = 0; s < 400; s++) {
  const n = 4 + Math.floor(rnd() * 9), base = 30 + rnd() * 120, slope = (rnd() - 0.35) * 0.5;
  let day = Math.floor(rnd() * 60);
  const pts = [];
  for (let i = 0; i < n; i++) {
    day += 3 + Math.floor(rnd() * 18);
    pts.push({date: rdate(day), e1rm: Math.round((base + slope * day + (rnd() - 0.5) * 4) * 10) / 10});
  }
  const now = Date.UTC(2026, 0, 1) + (day + Math.floor(rnd() * 130)) * 864e5;
  const a = legacyProjection(pts, LEVELS, now), b = G.projection(pts, LEVELS, now);
  checked++;
  if (!same(a, b)) {
    mismatches++;
    if (mismatches < 4) console.log('     mismatch at series ' + s + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b));
  }
}
eq(mismatches, 0, 'GymCore.projection matches the old progress.js copy on ' + checked + ' random series');

const fit = G.e1rmFit(PTS, NOW);
ok(fit && Math.abs(fit.perMonth - 4.3) < 0.2, 'the shared fit gives the expected monthly rate (' + (fit && fit.perMonth) + ' kg/month)');
eq(G.e1rmFit(PTS.slice(0, 3), NOW), null, 'fewer than 4 sessions: no fit');

/* ---------- 8. real data: print the goals that this history would show ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const realNow = new Date(2026, 11, 10, 12, 0, 0).getTime();
  const realSessions_ = G.normalizeSessions(real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))})));
  const byEx = {};
  realSessions_.forEach(s => Object.keys(s.exercises).forEach(n => { byEx[n] = (byEx[n] || 0) + 1; }));
  const name = Object.keys(byEx).sort((a, b) => byEx[b] - byEx[a])[0];
  const pts = G.history(name, {sessions: realSessions_}).sessions;
  const best = Math.max.apply(null, pts.map(p => p.e1rm));
  const mid = pts[Math.floor(pts.length / 2)];
  const realGoal = {ex: name, kg: Math.round(best * 1.08 * 2) / 2, by: '2027-03-01', set: mid.date};
  const rs = Goals.status(realGoal, pts, realNow);
  console.log('real data (' + realSessions_.length + ' workouts): ' + name + ' — ' + pts.length + ' sessions, best e1RM ' +
    Math.round(best * 10) / 10 + ' kg');
  console.log('  goal ' + rs.start + ' → ' + realGoal.kg + ' kg by 1 Mar: ' + rs.text +
    ' (' + Math.round(rs.pct * 100) + '% of the way, ' + rs.setsSince + ' sessions since it was set)');
  let projOk = 0, projDiff = 0;
  Object.keys(byEx).forEach(n => {
    const P = G.history(n, {sessions: realSessions_}).sessions;
    if (P.length < 4) return;
    const a = legacyProjection(P.map(p => ({date: p.date, e1rm: p.e1rm})), LEVELS, realNow);
    const b = G.projection(P.map(p => ({date: p.date, e1rm: p.e1rm})), LEVELS, realNow);
    projOk++;
    if (!same(a, b)) projDiff++;
  });
  eq(projDiff, 0, 'real data: projection identical on all ' + projOk + ' lifts with 4+ sessions');
}

console.log(fails ? 'GOALS TESTS FAILED (' + fails + ')' : 'GOALS TESTS OK');
process.exit(fails ? 1 : 0);
}

main().catch(function (e) {
  console.log('GOALS TESTS FAILED (exception: ' + (e && e.stack || e) + ')');
  process.exit(1);
});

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
    'print("GOALS" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('GOALS') === 0).pop();
  if (!line) return {error: 'importer printed no GOALS line'};
  try { return {rows: JSON.parse(line.slice(5))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* a tiny DOM good enough for Achieve.renderCard + Goals.cardRows */
function fakeDom() {
  function El(tag) { this.tag = tag; this.children = []; this.className = ''; this.style = {}; this.attrs = {}; this._t = ''; }
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._t + this.children.map(c => c.textContent).join(' '); },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {set: function () { this._t = ''; this.children = []; }});
  const el = new El('div');
  el.style.display = '';
  const doc = {createElement: t => new El(t), getElementById: () => null, querySelectorAll: () => []};
  return {
    el: el, doc: doc,
    text: () => el.textContent,
    count(cls) {
      let n = 0;
      (function walk(x) {
        if ((' ' + x.className + ' ').indexOf(' ' + cls + ' ') >= 0) n++;
        x.children.forEach(walk);
      })(el);
      return n;
    }
  };
}
