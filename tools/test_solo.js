#!/usr/bin/env node
/* Unit tests for solo challenges (phase P). No dependencies, no browser.
 *
 *   node tools/test_solo.js            -> "SOLO TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_solo.js
 *
 * Covers: the stored shape (known kind, whole target, both dates, one row per content, typos refused),
 * the windows in local calendar days (today, Monday-to-Sunday week, month end, a workout at 23:59 and
 * one at 00:01), progress worked out from logged sets only (reps/sets/workouts/volume, warm-ups out,
 * a muscle's secondary sets at 0.5, cardio sessions as workouts), the four states (active, done, ended,
 * upcoming) and their wording, deleting a workout lowering the number again, the achievement it feeds,
 * the shared Home "This week" card (a ring row, still at most three) and a backup round trip.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

/* one window for every file, like the page: solo.js and achieve.js see the same GymCore */
const win = {navigator: {languages: ['en-GB']}};   // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'solo.js', 'achieve.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
}
const G = win.GymCore, Solo = win.Solo, A = win.Achieve;
const DB = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(DB);

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- fixtures (the shapes the app stores) ---------- */
const NOW = new Date(2026, 11, 10, 10, 0, 0).getTime();       // Thu 10 Dec 2026, week of Mon 7 Dec
const TODAY = '2026-12-10';

function session(dateISO, exercises, hour, minutes) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const start = new Date(y, m - 1, d, hour == null ? 18 : hour, minutes || 0, 0).getTime();
  return {start: start, end: start + 3600000, title: 'Test ' + dateISO, exercises: exercises};
}
function repeat(n, w, r, type) {
  return Array.from({length: n}, () => ({weight_kg: w, reps: r, set_type: type || 'normal'}));
}
const BENCH = w => ({'Bench Press (Barbell)': repeat(2, w, 5)});
const SQUAT = w => ({'Squat (Barbell)': repeat(3, w, 5)});
const CARDIO = () => ({'Rowing Machine': [{distance_km: 2, duration_seconds: 900}]});

function ch(kind, target, from, to, extra) {
  return Object.assign({kind: kind, target: target, from: from, to: to}, extra || {});
}
function val(list, sessions) { return Solo.measure(list, sessions)[0].value; }

async function main() {
/* ---------- 1. the stored shape ---------- */
const messy = [
  ch('reps', 20, TODAY, TODAY, {ex: 'Pull Up'}),                 // good
  ch('reps', 20, TODAY, TODAY),                                  // no exercise
  ch('nonsense', 5, TODAY, TODAY, {ex: 'Bench Press (Barbell)'}), // unknown kind
  ch('workouts', 0, TODAY, TODAY),                               // no target
  ch('workouts', -3, '2026-12-01', '2026-12-31'),                // negative target
  ch('sets', 10, '2026-12-13', '2026-12-07', {muscle: 'chest'}), // end before start
  ch('sets', 10, '07/12/2026', '2026-12-13', {muscle: 'chest'}), // not ISO
  ch('sets', 10, '2026-12-07', '2026-12-13', {muscle: 'not_a_muscle'}),
  ch('sets', 10, '2026-12-07', '2026-12-13', {muscle: 'chest'}),  // good
  ch('volume', 5000, '2026-01-01', '2027-12-31')                 // longer than a year
];
const clean = Solo.clean(messy);
eq(clean.length, 2, 'junk rows are dropped');
eq(clean.map(r => r.kind), ['reps', 'sets'], 'oldest window first');
ok(clean.every(r => typeof r.id === 'string' && r.id.length > 4), 'every row gets an id');
const byKind = k => clean.filter(r => r.kind === k)[0];
eq(byKind('reps').ex, 'Pull Up', 'the exercise is kept for a reps challenge');
eq(byKind('sets').muscle, 'chest', 'the muscle is kept for a sets challenge');
ok(byKind('reps').ex !== undefined && byKind('reps').muscle === undefined, 'a kind only keeps the field it reads');

/* the id is the content: the same challenge made twice is one row, with the newer target */
const twice = Solo.clean([ch('workouts', 8, '2026-12-01', '2026-12-31'), ch('workouts', 12, '2026-12-01', '2026-12-31')]);
eq(twice.length, 1, 'the same kind + window is one challenge');
eq(twice[0].target, 12, 'the latest target wins');

/* ---------- 2. the windows are local calendar days ---------- */
const W = k => Solo.windowOf(k, NOW);
eq(W('today'), {from: TODAY, to: TODAY}, 'today is one day');
eq(W('week'), {from: '2026-12-07', to: '2026-12-13'}, 'the week runs Monday to Sunday');
eq(W('month'), {from: '2026-12-01', to: '2026-12-31'}, 'the month is the 1st to the last day');
eq(Solo.windowOf('month', new Date(2026, 1, 10, 9).getTime()), {from: '2026-02-01', to: '2026-02-28'}, 'February ends on the 28th');
eq(Solo.windowOf('month', new Date(2028, 1, 10, 9).getTime()).to, '2028-02-29', 'a leap February ends on the 29th');
eq(Solo.windowOf('week', new Date(2026, 11, 13, 23, 30).getTime()).from, '2026-12-07', 'a Sunday night still belongs to that Monday');
eq(Solo.windowOf('week', new Date(2026, 11, 14, 0, 10).getTime()).from, '2026-12-14', 'Monday 00:10 starts the next week');
eq(Solo.rangeText('2026-12-07', '2026-12-13'), '7\u201313 Dec', 'a same-month window reads as one range');

/* ---------- 3. progress: logged sets only ---------- */
const todaySets = [
  session('2026-12-10', Object.assign({}, BENCH(80), CARDIO())),        // 2 bench sets, 10 reps, 1600 kg
  session('2026-12-09', Object.assign({}, BENCH(80), SQUAT(100))),      // 2 bench + 3 squat sets
  session('2026-12-10', {'Bench Press (Barbell)': repeat(3, 40, 10, 'warmup')}),   // warm-ups never count
  session('2026-11-30', BENCH(80))                                     // out of the week window
];
/* local midnight edges: 23:59 yesterday and 00:01 today */
const edge = [
  session('2026-12-09', BENCH(60), 23, 59),
  session('2026-12-10', BENCH(60), 0, 1)
];
eq(val([ch('reps', 100, TODAY, TODAY, {ex: 'Bench Press (Barbell)'})], edge), 10, 'today starts at local midnight (00:01 counts, 23:59 does not)');
eq(val([ch('reps', 100, '2026-12-09', '2026-12-09', {ex: 'Bench Press (Barbell)'})], edge), 10, '23:59 belongs to the day it was logged');

eq(val([ch('reps', 100, TODAY, TODAY, {ex: 'Bench Press (Barbell)'})], todaySets), 10, 'reps of that lift today, warm-ups excluded');
eq(val([ch('reps', 100, TODAY, TODAY, {ex: 'Squat (Barbell)'})], todaySets), 0, 'another lift does not count');
eq(val([ch('sets', 100, '2026-12-08', '2026-12-14')], todaySets), 7, 'all working sets in the window (2 + 2 bench and 3 squat)');
eq(val([ch('volume', 10000, '2026-12-08', '2026-12-14')], todaySets), 800 + 800 + 1500, 'volume = weight x reps of the working sets');
eq(val([ch('workouts', 10, '2026-12-08', '2026-12-14')], todaySets), 3, 'three sessions in the window (last week\'s is out)');
eq(val([ch('sets', 100, TODAY, TODAY)], todaySets), 2, 'an exercise logged with warm-ups only adds nothing');
eq(val([ch('workouts', 10, '2026-12-08', '2026-12-14')], [session('2026-12-09', CARDIO())]), 1, 'a cardio session is a workout');

/* a muscle challenge uses the body map's weighting: primary 1, secondary 0.5 */
const chestRow = ch('sets', 100, '2026-12-10', '2026-12-10', {muscle: 'chest'});
const benchMus = G.musclesFor('Bench Press (Barbell)');
const perSet = benchMus.primary.indexOf('chest') >= 0 ? 1 : benchMus.secondary.indexOf('chest') >= 0 ? 0.5 : 0;
eq(val([chestRow], [session('2026-12-10', BENCH(80))]), 2 * perSet, 'muscle sets follow musclesFor() (primary 1, secondary 0.5)');
eq(val([chestRow], [session('2026-12-10', SQUAT(100))]), 0, 'another muscle\'s sets do not count towards chest');

/* month end: 31 Jan 23:30 is January, 1 Feb 00:30 is not */
const monthEnd = [session('2026-01-31', BENCH(60), 23, 30), session('2026-02-01', BENCH(60), 0, 30)];
eq(val([ch('workouts', 9, '2026-01-01', '2026-01-31')], monthEnd), 1, 'the last day of January includes its late session');
eq(val([ch('workouts', 9, '2026-02-01', '2026-02-28')], monthEnd), 1, 'the 1st of February starts a new window');

/* deleting a workout takes the progress back down (derived, never stored) */
const withNine = [session('2026-12-08', BENCH(70)), session('2026-12-09', BENCH(80))];
const week = ch('workouts', 3, '2026-12-07', '2026-12-13');
eq(val([week], withNine), 2, 'two workouts in the week');
eq(val([week], withNine.slice(0, 1)), 1, 'deleting one lowers the count');

/* ---------- 4. the four states + wording ---------- */
const goal = ch('workouts', 2, '2026-12-07', '2026-12-13');
const active = Solo.status(goal, withNine, NOW);
eq([active.state, active.value, active.pct], ['done', 2, 1], 'a reached target inside its window is done');
eq(active.text, 'Done', 'done reads Done');
const running = Solo.status(ch('workouts', 4, '2026-12-07', '2026-12-13'), withNine, NOW);
eq([running.state, running.done], ['active', false], 'short of the target but still running');
eq(running.text, '3 days left', 'the days left count from today to the last day');
eq(Solo.status(ch('workouts', 4, '2026-12-07', '2026-12-10'), withNine, NOW).text, 'Ends today', 'the last day reads Ends today');
eq(Solo.status(ch('workouts', 4, '2026-12-07', '2026-12-10'), withNine, NOW).state, 'active', 'the last day is still active');
const ended = Solo.status(ch('workouts', 4, '2026-12-01', '2026-12-07'), withNine, NOW);
eq([ended.state, ended.ended, ended.text], ['ended', true, 'Ended'], 'after the window: ended, in plain words');
const past = [session('2026-12-05', BENCH(70))];
const doneAfterEnd = Solo.status(ch('workouts', 1, '2026-12-01', '2026-12-07'), past, NOW);
eq([doneAfterEnd.state, doneAfterEnd.text], ['done', 'Done'], 'a window that was reached stays done');
const later = Solo.status(ch('workouts', 2, '2026-12-14', '2026-12-20'), withNine, NOW);
eq([later.state, later.text], ['upcoming', 'Starts 14 Dec'], 'a future window says when it starts');
eq(later.when, '14\u201320 Dec', 'the row shows its window');
eq(active.detail, '2 of 2 workouts', 'progress reads "x of y workouts"');
eq(Solo.status(ch('reps', 30, TODAY, TODAY, {ex: 'Bench Press (Barbell)'}),
  [session('2026-12-10', BENCH(60))], NOW).detail, '10 of 30 reps', 'reps wording');
eq(Solo.status(ch('sets', 10, '2026-12-10', '2026-12-10'), todaySets, NOW).detail, '2 of 10 sets', 'sets wording');
eq(Solo.status(ch('volume', 5000, '2026-12-08', '2026-12-14'), todaySets, NOW).detail, '3,100 of 5,000 kg', 'volume wording with thousands');
eq(Solo.title(ch('sets', 12, TODAY, TODAY, {muscle: 'chest'})), '12 sets for chest', 'a muscle challenge names the muscle');
eq(Solo.title(ch('reps', 1, TODAY, TODAY, {ex: 'Pull Up'})), '1 rep of Pull Up', 'singular wording');

/* the whole list in one pass agrees with one challenge at a time (the Home card reads rowsFor) */
const other = ch('workouts', 9, '2026-11-30', '2026-12-07');
const both = Solo.rowsFor([goal, other], withNine, NOW);
eq(both.map(r => r.value), [Solo.status(other, withNine, NOW).value, Solo.status(goal, withNine, NOW).value],
  'rowsFor() matches status() for every row');

/* ---------- 5. writing one: refusals, then the store ---------- */
eq(Solo.templates().length, 4, 'four starting points');
eq(Solo.templates().map(t => t.window), ['today', 'month', 'week', 'custom'], 'each template has its own window');
const bad = [
  [{kind: 'reps', target: 10, from: TODAY, to: TODAY}, 'Pick an exercise'],
  [{kind: 'workouts', target: 0, from: TODAY, to: TODAY}, 'Set a target'],
  [{kind: 'workouts', target: 5, from: '2026-12-13', to: '2026-12-07'}, 'The end date should come after the start'],
  [{kind: 'nope', target: 5, from: TODAY, to: TODAY}, 'Pick what to count'],
  [{kind: 'workouts', target: 5, from: '', to: TODAY}, 'Pick both dates']
];
for (const [row, want] of bad) {
  const res = await Solo.add([], row);
  eq([res.ok, res.error], [false, want], 'refused: ' + want);
}
let stored = [];
win.Store = {
  get: k => Promise.resolve(k === 'soloChallenges' ? stored : null),
  set: (k, v) => { if (k === 'soloChallenges') stored = v; return Promise.resolve(v); },
  sessions: () => Promise.resolve(withNine)
};
const added = await Solo.add([], {kind: 'workouts', target: 2, from: '2026-12-07', to: '2026-12-13'});
ok(added.ok && added.rows.length === 1, 'a valid challenge is saved');
eq((await Solo.load()).length, 1, 'it comes back from the store');

/* ---------- 6. on Home: a ring row inside the one "This week" card ---------- */
ok(/stroke-dashoffset="0\.0"/.test(Solo.ringHtml(1, true)), 'a full ring hides its gap');
ok(/stroke-dashoffset="56\.5"/.test(Solo.ringHtml(0, false)), 'an empty ring is a full circle of gap');
ok(/stroke-dashoffset="28\.3"/.test(Solo.ringHtml(0.5, false)), 'half way is half the gap');
ok(/stroke-dashoffset="0\.0"/.test(Solo.ringHtml(2, true)), 'pct is clamped to 1');
ok(/stroke-dashoffset="56\.5"/.test(Solo.ringHtml(-1, false)), 'pct is clamped to 0');
ok(Solo.ringHtml(1, true).indexOf('fg on') > 0, 'only a reached target turns the ring to the accent');

const doc = fakeDom();
await Solo.ensure(NOW);
eq(Solo.rows().length, 1, 'ensure() filled the card cache');
eq(Solo.rows()[0].state, 'done', 'the saved challenge is done on this history');
eq(Solo.cardRows().length, 1, 'one row for the card');
eq(Solo.cardRows()[0].kind, 'solo', 'it is marked as a solo challenge row');
const data = A.compute(withNine, {now: NOW, exDb: DB, challenges: await Solo.load()});
A.renderCard(doc.el, data);
eq(doc.el.style.display, '', 'the card shows');
ok(doc.text().indexOf('This week') === 0, 'the card still starts with "This week"');
ok(doc.text().indexOf('2 workouts') >= 0, 'the challenge title is on the card');
eq(doc.count('solrow'), 1, 'one solo row');
ok(doc.count('twrow') <= 3, 'the card still holds at most three rows');
eq(doc.count('soringwrap'), 1, 'the row carries a progress ring');

/* ended challenges leave Home but stay in the sheet */
await win.Store.set('soloChallenges', [ch('workouts', 99, '2026-11-01', '2026-11-30')]);
await Solo.ensure(NOW);
eq(Solo.rows()[0].state, 'ended', 'an old window is ended');
eq(Solo.cardRows().length, 0, 'an ended challenge does not sit on Home');
const block = Solo.sheetBlock();
ok(block.indexOf('Solo challenges') > 0 && block.indexOf('scNew') > 0, 'the See all sheet has the group and its button');
ok(block.indexOf('99 workouts') > 0, 'the ended challenge is still listed in the sheet');

/* ---------- 7. the achievement it feeds (derived, so deleting re-locks it) ---------- */
const chal = [ch('workouts', 2, '2026-12-07', '2026-12-13')];
const earnedWith = A.compute(withNine, {now: NOW, exDb: DB, challenges: chal});
const earnedWithout = A.compute(withNine.slice(0, 1), {now: NOW, exDb: DB, challenges: chal});
ok(earnedWith.earned.indexOf('challenge_done') >= 0, 'reaching a challenge earns "Challenge complete"');
ok(earnedWithout.earned.indexOf('challenge_done') < 0, 'deleting the workout that did it re-locks the achievement');
ok(A.compute(withNine, {now: NOW, exDb: DB, challenges: []}).earned.indexOf('challenge_done') < 0, 'no challenge, no achievement');
eq(earnedWith.ctx.challengesDone, 1, 'the context carries the finished count');
eq(A.DEFS.length, 26, '26 definitions (24 + the goal one + the challenge one)');
/* the stored cache hears a changed target, not just a new challenge */
stored = [{id: 'w|2026-12-07|2026-12-13', kind: 'workouts', target: 2, from: '2026-12-07', to: '2026-12-13'}];
ok((await A.load()).earned.indexOf('challenge_done') >= 0, 'A.load() sees the stored challenge');
stored = [{id: 'w|2026-12-07|2026-12-13', kind: 'workouts', target: 9, from: '2026-12-07', to: '2026-12-13'}];
ok((await A.load()).earned.indexOf('challenge_done') < 0, 'raising the target recomputes the achievement');

/* ---------- 8. static guards: it ships, it is backed up, it is never shared ---------- */
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const readRoot = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
ok(read('gymstore.js').indexOf("'soloChallenges'") > 0, 'soloChallenges is in the store KEYS');
ok(read('gymstore.js').indexOf('soloChallenges: \'gymSoloChallenges\'') > 0, 'and has a localStorage key');
ok(/soloChallenges: asArray\(v\[12\]\)/.test(read('gymstore.js')), 'a backup carries the challenges');
ok(/next\.soloChallenges = asArray\(pick\('soloChallenges'/.test(read('gymstore.js')), 'a restore brings them back');
ok(!/soloChallenges/.test(read('social.js')), 'challenges are never in the friends snapshot');
ok(read('index.html').indexOf('<script src="solo.js"></script>') > 0, 'index.html loads solo.js');
ok(readRoot('tools/build.sh').indexOf('solo.js') > 0, 'the public build ships solo.js');
ok(read('sw-public.js').indexOf("'solo.js'") > 0, 'the service worker caches solo.js');
ok(/Solo challenges/.test(read('index.html') + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')), 'Help explains solo challenges');
ok(/Solo challenges|solo challenges/.test(read('design.css')), 'design.css has its own commented block');

/* ---------- 9. real data copy: the same engine on the owner's history, printed ---------- */
const real = realSessions();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const storeRows = real.rows.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
    title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({
      weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))}));
  const sessions = G.normalizeSessions(storeRows);
  const last = sessions[sessions.length - 1];
  const realNow = new Date(last.date_str + 'T20:00:00').getTime();
  const today = last.date_str;
  const lastLift = Object.keys(last.exercises).filter(n => G.isStrength(last.exercises[n]))
    .sort((a, b) => last.exercises[b].length - last.exercises[a].length)[0];
  const top = lastLift || 'Bench Press (Barbell)';
  const wk = Solo.windowOf('week', realNow), mo = Solo.windowOf('month', realNow);
  const rows = [
    ch('reps', 20, today, today, {ex: top}),
    ch('workouts', 3, wk.from, wk.to),
    ch('sets', 20, wk.from, wk.to, {muscle: 'chest'}),
    ch('volume', 20000, mo.from, mo.to)
  ];
  const out = Solo.rowsFor(rows, sessions, realNow);
  ok(out.every(r => Number.isFinite(r.value) && r.value >= 0), 'real data: every value is a number');
  ok(out[1].value <= 7, 'real data: "this week" is a plausible count');
  ok(Solo.completed(rows, sessions) >= 0, 'real data: completed() runs');
  console.log('real data (' + sessions.length + ' sessions, last ' + today + '):');
  out.forEach(r => console.log('  ' + r.title + ' \u2014 ' + r.detail + ' (' + r.when + ', ' + r.text + ')'));
  const rr = A.compute(sessions, {now: realNow, exDb: DB, challenges: rows});
  console.log('  achievements: ' + rr.count + '/' + A.DEFS.length +
    (rr.earned.indexOf('challenge_done') >= 0 ? ' \u00b7 Challenge complete earned' : '') +
    ' \u00b7 finished challenges: ' + Solo.completed(rows, sessions));
}

console.log(fails ? 'SOLO TESTS FAILED (' + fails + ')' : 'SOLO TESTS OK');
process.exit(fails ? 1 : 0);
}

main().catch(err => { console.log('FAIL ' + (err && err.stack || err)); process.exit(1); });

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
    'print("SOL" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('SOL') === 0).pop();
  if (!line) return {error: 'importer printed no SOL line'};
  try { return {rows: JSON.parse(line.slice(3))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}

/* a tiny DOM good enough for Solo.rowNode + Achieve.renderCard */
function fakeDom() {
  function El(tag) { this.tag = tag; this.children = []; this.className = ''; this.style = {}; this.attrs = {}; this._t = ''; }
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._t + this.children.map(c => c.textContent).join(''); },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {
    get: function () { return this._t; },
    set: function (v) { this._t = String(v); this.children = []; }
  });
  const el = new El('div');
  el.style.display = '';
  global.document = {createElement: function (t) { return new El(t); }, getElementById: function () { return null; }};
  return {
    el: el,
    text: function () { return el.textContent; },
    count: function (cls) {
      let n = 0;
      (function walk(x) {
        if ((' ' + x.className + ' ').indexOf(' ' + cls + ' ') >= 0) n++;
        x.children.forEach(walk);
      })(el);
      return n;
    }
  };
}
