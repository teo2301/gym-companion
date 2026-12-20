#!/usr/bin/env node
/* Unit tests for gym backgrounds (phase Q): a scene behind the character on Home, on the profile and
 * on shared workout pictures. The scenes and their art live in bg.js; the unlock rules are data in
 * achieve.js (Achieve.bgLocks), so this checks both sides agree on every scene.
 *
 *   node tools/test_bg.js            -> "BG TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_bg.js
 *
 * Acceptance: every scene is a well-formed, self-contained SVG in the 120x120 box; a locked scene
 * cannot be picked but a worn one is never taken away; the real copy's level is printed with the
 * scenes it has unlocked. Nothing is stored except the chosen id (charBg).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = process.env.GYM_BASELINE || path.join(ROOT, '.features_baseline');
const CSV = path.join(BASELINE, 'real_workout_data.csv');

const win = {};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'achieve.js', 'bg.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const G = win.GymCore, A = win.Achieve, B = win.GymBg;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- the scenes ---------- */
const IDS = B.list().map(function (s) { return s.id; });
eq(IDS[0], 'none', 'the first choice is Plain (no scene: the app as it was)');
eq(IDS.length, 8, 'Plain + the five level scenes + the two achievement scenes');
['garage', 'park', 'beach', 'rooftop', 'arena', 'summit', 'stage'].forEach(function (id) {
  ok(IDS.indexOf(id) >= 0, 'the scene list has ' + id);
});
eq(new Set(B.list().map(function (s) { return s.name; })).size, IDS.length, 'every scene has its own name');
eq(B.svg('none'), '', 'Plain draws nothing');
eq(B.svg('cafeteria'), '', 'an unknown scene draws nothing');
eq(B.css('none'), 'none', 'Plain has no background image');

const SVGS = {};
IDS.filter(function (id) { return id !== 'none'; }).forEach(function (id) {
  const s = B.svg(id);
  SVGS[id] = s;
  ok(s.indexOf('<svg ') === 0 && s.slice(-6) === '</svg>', id + ': a complete SVG');
  ok(s.indexOf('viewBox="0 0 120 120"') > 0, id + ': drawn in the 120x120 box the picker and the share card use');
  ok(s.indexOf('<script') < 0 && s.indexOf('onload') < 0 && s.indexOf('<image') < 0 && s.indexOf('url(') < 0,
    id + ': self-contained, no scripts, links or external images');
  ok((s.match(/href/g) || []).length === 0, id + ': no href (nothing to fetch offline)');
  ok(s.indexOf('var(--') < 0, id + ': theme-independent art (like the character sprites)');
  ok(/<rect /.test(s) && /<(path|circle) /.test(s), id + ': layers, not one flat box');
  ok((s.match(/#[0-9a-f]{6}/g) || []).length >= 4, id + ': a small palette');
  // every shape sits inside the box, so nothing is drawn off-canvas by mistake
  let bad = [];
  const rect = /<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g;
  let m;
  while ((m = rect.exec(s))) {
    const [x, y, w, h] = m.slice(1).map(Number);
    if (!(x >= -0.5 && y >= -0.5 && w > 0 && h > 0 && x + w <= 120.5 && y + h <= 120.5)) bad.push(m[0]);
  }
  const cir = /<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"/g;
  while ((m = cir.exec(s))) {
    const [cx, cy, r] = m.slice(1).map(Number);
    if (!(r > 0 && cx - r >= -0.5 && cy - r >= -0.5 && cx + r <= 120.5 && cy + r <= 120.5)) bad.push(m[0]);
  }
  eq(bad, [], id + ': every shape inside the 120x120 box');
});
eq(new Set(Object.keys(SVGS).map(function (k) { return SVGS[k]; })).size, 7, 'seven different scenes (no copy-paste art)');

/* a data URI the CSS and the canvas can both use */
const uri = B.css('garage');
ok(uri.indexOf("url('data:image/svg+xml;charset=utf-8,") === 0 && uri.slice(-2) === "')", 'the CSS value is a data URI');
ok(uri.indexOf('"') < 0, 'the data URI is encoded (it can sit inside a style attribute)');
ok(B.src('garage').indexOf('data:image/svg+xml') === 0 && B.src('none') === '', 'src: the picture itself');

/* ---------- picking: unknown = Plain, locked = refused ---------- */
[null, undefined, '', 'nonsense', 42, {}].forEach(function (v) {
  eq(B.clean(v), 'none', 'clean(' + JSON.stringify(v) + ') is Plain');
});
eq(B.clean('arena'), 'arena', 'clean keeps a real scene');
eq(B.clean('ARENA'), 'arena', 'a stored id in any case still finds its scene');
eq(B.choose('park', null), 'park', 'no lock list: an unlocked scene can be picked');
eq(B.choose('park', {park: {level: 10}}), null, 'a locked scene cannot be picked');
eq(B.choose('none', {park: {level: 10}}), 'none', 'Plain is always available');
eq(B.choose('nonsense', {}), 'none', 'an unknown id falls back to Plain');

/* ---------- what a lock says ---------- */
eq(B.lockText({level: 20}), 'Reach level 20 to unlock this scene', 'a level lock says the level');
eq(B.lockText({ach: 'streak_12', title: '12-week streak'}), 'Earn 12-week streak to unlock this scene',
  'an achievement lock names the achievement');
eq(B.lockText(null), '', 'no lock, no words');

/* ---------- the unlock rules (data in achieve.js) ---------- */
const lvl0 = A.bgLocks(0, []);
eq(Object.keys(lvl0).sort(), ['arena', 'beach', 'garage', 'park', 'rooftop', 'stage', 'summit'],
  'at level 1 every scene is still to earn (nothing is free except Plain)');
ok(IDS.indexOf('none') >= 0 && !lvl0.none, 'Plain is never locked');

eq(Object.keys(A.bgLocks(4, [])), Object.keys(lvl0), 'level 4: still nothing');
eq(A.bgLocks(5, []).garage, undefined, 'the garage opens at level 5');
ok(!!A.bgLocks(4, []).garage, 'level 4: the garage is still locked');
eq(A.bgLocks(9, {}).park, {level: 10}, 'level 9: the park still needs level 10');
eq([A.bgLocks(10, {}).park, A.bgLocks(20, {}).beach, A.bgLocks(30, {}).rooftop, A.bgLocks(40, {}).arena],
  [undefined, undefined, undefined, undefined], 'the five scenes open at 5 / 10 / 20 / 30 / 40');
eq(A.bgLocks(39, {}).arena, {level: 40}, 'level 39: the arena still needs level 40');
eq(A.bgLocks(50, []).summit, {ach: 'streak_12', title: '12-week streak'}, 'Summit needs the 12-week streak');
eq(A.bgLocks(50, ['streak_12']).summit, undefined, 'the streak opens Summit');
eq(A.bgLocks(50, ['streak_12']).stage, {ach: 'tier_advanced', title: 'Advanced tier'}, 'Big stage needs Advanced tier');
eq(A.bgLocks(50, ['streak_12', 'tier_advanced']), {}, 'level 50 with both achievements: everything is open');
eq(A.bgLocks(50, []).garage, undefined, 'level alone opens the level scenes');
// every rule points at a scene that exists, and at a real achievement id
const ruleIds = Object.keys(lvl0).sort();
eq(ruleIds, IDS.filter(function (id) { return id !== 'none'; }).sort(), 'one rule per scene and every scene has a rule');
ruleIds.forEach(function (id) {
  const lock = A.bgLocks(50, [])[id];
  if (!lock) return;
  ok(!!A.byId(lock.ach), id + ': the achievement it needs exists (' + lock.ach + ')');
  ok(!!lock.title, id + ': the lock can name it in plain words');
});

/* ---------- static guards: wired into the app, the store, the build and the share card ---------- */
function read(rel) { return fs.readFileSync(path.join(SRC, rel), 'utf8'); }
function readTool(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
ok(read('index.html').indexOf('<script src="bg.js"></script>') >= 0, 'index.html loads bg.js');
ok(read('index.html').indexOf('bgRow()') >= 0 && read('index.html').indexOf('wireBgRow()') >= 0,
  'Settings draws and wires the scene picker');
ok(read('index.html').indexOf('GymBg.home()') >= 0, 'Home re-applies the scene whenever the character is drawn');
ok((read('index.html') + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')).indexOf('Scene behind your character') >= 0, 'Help mentions the scene picker');   // text lives in lang/
ok(read('design.css').indexOf('Gym backgrounds (phase Q)') >= 0, 'design.css has the phase Q block');
ok(readTool('tools/build.sh').indexOf('bg.js') >= 0, 'tools/build.sh ships bg.js');
ok(read('sw-public.js').indexOf("'bg.js'") >= 0, 'sw-public.js caches bg.js');
ok(/KEYS = \[[^\]]*'charBg'/.test(read('gymstore.js')), 'charBg is in the store KEYS (so it is backed up)');
ok(read('gymstore.js').indexOf("charBg: 'gymCharBg'") >= 0, 'charBg has its localStorage name');
ok((read('gymstore.js').match(/pick\('charBg'/g) || []).length >= 2, 'both restore branches carry charBg');
ok(read('sharecard.js').indexOf('GymBg.paint') >= 0, 'the share card draws the chosen scene');
ok(read('sharecard.js').indexOf("card.bg === undefined") >= 0, 'a card can name its own scene (tests, Plain)');
ok(read('profile.js').indexOf('GymBg.head') >= 0, 'My profile head shows the scene');
ok(read('social.js').indexOf('GymBg.apply(pvFig') >= 0, 'the character card shows it (mine, or a friend\'s when shared)');
ok(read('social.js').indexOf('snap.bg = GymBg.current()') >= 0, 'a shared snapshot carries the scene only while sharing');
ok(read('achieve.js').indexOf('BG_AT') >= 0 && read('achieve.js').indexOf('bgLocks: bgLocks') >= 0,
  'the unlock rules live in achieve.js next to the hairstyle locks');

/* ---------- real-data copy: the level that opens scenes ---------- */
const real = realWorkouts();
if (real.error) {
  (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
} else {
  const sessions = G.normalizeSessions(real.rows.map(function (w) {
    return {start: w.start, end: w.start + (w.duration_min || 0) * 60000, title: w.title,
      exercises: w.exercises.map(function (e) {
        return {name: e.name, done: e.sets.map(function (x) {
          return {weight_kg: x.w, reps: x.r, set_type: x.type, distance_km: x.km, duration_seconds: x.sec};
        })};
      })};
  }));
  const prog = G.progress({sessions: sessions});
  const lv = prog.overall.lv, locks = A.bgLocks(lv, []);
  const names = {};
  B.list().forEach(function (s) { names[s.id] = s.name; });

  const open = IDS.filter(function (id) { return id !== 'none' && !locks[id]; });
  const shut = IDS.filter(function (id) { return id !== 'none' && locks[id]; });
  eq(open.length + shut.length, 7, 'real data: every scene is either open or locked');
  ok(open.length >= 1, 'real data: a lifter at level ' + lv + ' has at least one scene');

  console.log('real data (' + sessions.length + ' workouts, LV ' + lv + '): ' + open.length + ' of 7 scenes open');
  open.forEach(function (id) { console.log('  open    ' + names[id]); });
  shut.forEach(function (id) { console.log('  locked  ' + names[id] + ' \u2014 ' + B.lockText(locks[id])); });
  [['garage', 5], ['park', 10], ['beach', 20], ['rooftop', 30], ['arena', 40]].forEach(function (r) {
    eq(!locks[r[0]], lv >= r[1], 'real data: ' + r[0] + ' is ' + (lv >= r[1] ? 'open' : 'locked') + ' at LV ' + lv);
  });
}

console.log(fails ? 'BG TESTS FAILED (' + fails + ')' : 'BG TESTS OK');
process.exit(fails ? 1 : 0);

/* ---------- helpers ---------- */

function realWorkouts() {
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
    'print("BG" + json.dumps(out))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(function (l) { return l.indexOf('BG') === 0; }).pop();
  if (!line) return {error: 'the importer printed no BG line'};
  try { return {rows: JSON.parse(line.slice(2))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
