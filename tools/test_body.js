#!/usr/bin/env node
/* Unit tests for body measurements (phase K). No dependencies, no browser.
 *
 *   node tools/test_body.js            -> "BODY TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_body.js
 *
 * Covers what is easy to get wrong: range checks and rounding, a duplicated day merging into one row,
 * same-day overwrite (a later field never wipes an earlier one), the series/latest lookup, the recomp
 * wording (and when it must stay quiet), the sheet's validation and save, and two guards on the app
 * files: bodyLog is in the backup/restore lists and never in the friends snapshot. The real-data copy
 * gives real workout dates; measurements are spread over them and the printed series is read before release.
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
for (const f of ['i18n.js', 'lang.js', 'bodymeas.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const BM = win.BodyMeas;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

function dstr(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
const TODAY = dstr(new Date());
function shift(ds, days) {
  const d = new Date(ds + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return dstr(d);
}

/* ---------- 1. clean: validation, rounding, one row per day ---------- */
eq(BM.clean([{date: '2026-11-01', waist: 84.46, chest: '104,5'}]), [{date: '2026-11-01', waist: 84.5, chest: 104.5}],
  'clean: rounds to 0.1 cm and accepts a comma decimal');
eq(BM.clean([{date: '2026-11-01', waist: 20}]), [], 'clean: a waist of 20 cm is a typo, not a measurement');
eq(BM.clean([{date: '2026-11-01', waist: 250}]), [], 'clean: a waist of 250 cm is refused');
eq(BM.clean([{date: '2026-11-01', waist: 'abc'}]), [], 'clean: text is not a number');
eq(BM.clean([{date: '2026-11-01'}]), [], 'clean: a day with no measurement is dropped');
eq(BM.clean([{date: '1 Nov 2026', waist: 84}]), [], 'clean: a non-ISO date is dropped');
eq(BM.clean([{date: '2026-11-01', waist: 84, kg: 81}]), [{date: '2026-11-01', waist: 84}], 'clean: unknown keys are ignored');
eq(BM.clean([{date: '2026-11-01', arm: 14}]), [], 'clean: an arm of 14 cm is below the range');
eq(BM.clean([{date: '2026-11-01', arm: 38}, {date: '2026-11-01', arm: 39}]), [{date: '2026-11-01', arm: 39}],
  'clean: two rows for a day become one (the later value wins)');
eq(BM.clean([{date: '2026-11-02', thigh: 60}, {date: '2026-11-01', waist: 84}]).map(r => r.date), ['2026-11-01', '2026-11-02'],
  'clean: sorted oldest first');
eq(BM.clean(null), [], 'clean: no log -> empty');
eq(BM.clean([{date: '2026-11-01', hips: 98.04}]), [{date: '2026-11-01', hips: 98}], 'clean: hips round like the rest');

/* ---------- 2. merge: one entry a day, same-day overwrite, fields kept ---------- */
let L = [];
L = BM.merge(L, '2026-11-01', {waist: 86, chest: 104});
L = BM.merge(L, '2026-11-01', {waist: 85.4});
eq(L, [{date: '2026-11-01', waist: 85.4, chest: 104}], 'merge: logging again the same day updates the waist and keeps the chest');
L = BM.merge(L, '2026-11-01', {arm: 38});
eq(L[0], {date: '2026-11-01', waist: 85.4, chest: 104, arm: 38}, 'merge: a new field joins the same day');
L = BM.merge(L, '2026-10-01', {waist: 88});
eq(L.map(r => r.date), ['2026-10-01', '2026-11-01'], 'merge: an earlier day is inserted in order');
const same = BM.merge(L, '2026-11-03', {waist: 400});
eq(same.length, L.length, 'merge: an out-of-range value changes nothing');
eq(BM.merge(L, 'nope', {waist: 84}).length, L.length, 'merge: a bad date changes nothing');
eq(BM.merge([], '2026-11-01', {}).length, 0, 'merge: no values -> no row');

/* ---------- 3. series / latest ---------- */
const S = [
  {date: '2026-10-01', waist: 87.4, chest: 102},
  {date: '2026-10-15', chest: 104},
  {date: '2026-11-01', waist: 84.2, chest: 104.5}
];
eq(BM.series(S, 'waist'), [{date: '2026-10-01', v: 87.4}, {date: '2026-11-01', v: 84.2}], 'series: only the days with that measurement');
eq(BM.series(S, 'thigh'), [], 'series: a measurement never logged -> empty');
eq(BM.latest(S, 'chest'), {date: '2026-11-01', v: 104.5}, 'latest: the newest value');
eq(BM.latest([], 'waist'), null, 'latest: no log -> null');

/* ---------- 4. recomp wording ---------- */
eq(BM.recomp(S, 0, 4), 'Waist \u22123.2 cm while your lifter level held.', 'recomp: a smaller waist while the level held');
eq(BM.recomp(S, 2, 4), 'Waist \u22123.2 cm while your lifter level went up 2.', 'recomp: a smaller waist while the level went up');
eq(BM.recomp(S, -1, 4), 'Waist \u22123.2 cm while your lifter level held.', 'recomp: a dip is not mentioned (no blame)');
eq(BM.recomp(S, 2, 1), '', 'recomp: one level point -> no line');
eq(BM.recomp([{date: '2026-10-01', waist: 84}], 0, 4), '', 'recomp: one waist point -> no line');
eq(BM.recomp([{date: '2026-10-01', waist: 84}, {date: '2026-11-01', waist: 85}], 0, 4), '', 'recomp: a waist that grew gets no sentence');
eq(BM.recomp([{date: '2026-10-01', waist: 84}, {date: '2026-11-01', waist: 84}], 0, 4), '', 'recomp: no change -> no sentence');
eq(BM.recomp([{date: '2026-10-01', chest: 100}, {date: '2026-11-01', chest: 102}], 0, 4), '', 'recomp: chest only -> no waist line');
eq(BM.signed(-2.04, ' cm'), '\u22122.0 cm', 'signed: a loss uses a real minus sign');
eq(BM.signed(1.5, ' cm'), '+1.5 cm', 'signed: a gain is explicit');
eq(BM.signed(0, ' cm'), 'no change', 'signed: zero reads as words');

/* ---------- 5. guards on the app files ---------- */
const store = fs.readFileSync(path.join(SRC, 'gymstore.js'), 'utf8');
const social = fs.readFileSync(path.join(SRC, 'social.js'), 'utf8');
ok(/var KEYS = \[[^\]]*'bodyLog'/.test(store), 'gymstore: bodyLog is a stored key (backup + settings)');
ok(/bodyLog: 'gymBodyLog'/.test(store), 'gymstore: bodyLog has a localStorage name for the private build');
ok(/kvGet\('bodyLog'\)/.test(store.slice(store.indexOf('store.backupData'), store.indexOf('store.restore'))),
  'gymstore: a backup carries bodyLog');
ok(/pick\('bodyLog'/.test(store), 'gymstore: a restore reads bodyLog back (replace + merge)');
ok(social.indexOf('bodyLog') < 0, 'social.js: measurements are never in the friends snapshot');
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
ok(/<script src="bodymeas\.js"><\/script>/.test(html), 'index.html: bodymeas.js is loaded');
ok(html.indexOf('bodymeas.js') < html.indexOf('progress.js'), 'index.html: bodymeas.js loads before progress.js');

/* ---------- 6. the sheet: prefill, validation, save, same-day merge ---------- */
function fakeDom() {
  const els = {};
  function El(id) {
    this.id = id || ''; this.style = {}; this._html = ''; this.value = ''; this.onclick = null;
    this.classList = {toggle: function () {}, add: function () {}, remove: function () {}};
  }
  Object.defineProperty(El.prototype, 'innerHTML', {get: function () { return this._html; }, set: function (v) { this._html = String(v); }});
  return {els: els, El: El, doc: {getElementById: function (id) { return els[id] || (els[id] = new El(id)); }}};
}

(async function () {
  const env = fakeDom();
  globalThis.document = env.doc;
  let opened = '', closed = 0, toasts = [], saved = null;
  const existing = [{date: TODAY, waist: 90, hips: 100}];
  win.esc = t => String(t == null ? '' : t);
  win.openSheet = h => { opened = h; };
  win.closeSheet = () => { closed++; };
  win.toast = m => toasts.push(m);
  win.toastOk = m => toasts.push('OK ' + m);
  win.buzz = () => {};
  win.Store = {get: () => Promise.resolve(existing), set: (k, v) => { saved = {k, v}; return Promise.resolve(v); }};

  await win.BodyMeas.sheet();
  ok(opened.indexOf('Log measurements') >= 0, 'sheet: titled Log measurements');
  eq(BM.FIELDS.filter(f => opened.indexOf('data-k="' + f.key + '"') >= 0).length, 5, 'sheet: all five measurements offered');
  ok(/id="bm_waist"[^>]*value="90"/.test(opened), 'sheet: today’s existing waist is prefilled');
  ok(/id="bm_chest"[^>]*value=""/.test(opened), 'sheet: an unlogged field is empty');
  const el = id => env.doc.getElementById(id);

  /* out of range -> refused, nothing saved */
  el('bm_waist').value = '300';
  el('bmSave').onclick();
  ok(toasts.pop() === 'Waist must be between 40 and 200 cm', 'sheet: an out-of-range waist is refused with a plain message');
  ok(saved === null && closed === 0, 'sheet: a refused value saves and closes nothing');

  /* nothing at all -> refused */
  el('bm_waist').value = '';
  el('bmSave').onclick();
  ok(toasts.pop() === 'Enter at least one measurement', 'sheet: an empty form asks for one measurement');
  ok(saved === null, 'sheet: an empty form saves nothing');

  /* a valid waist keeps today's hips and closes with a quiet confirmation */
  el('bm_waist').value = '84,5';
  el('bmSave').onclick();
  await new Promise(r => setImmediate(r));
  ok(saved && saved.k === 'bodyLog', 'sheet: saves to the bodyLog key');
  eq(saved && saved.v, [{date: TODAY, waist: 84.5, hips: 100}], 'sheet: today’s row is updated, other fields stay');
  ok(closed === 1 && toasts.pop() === 'OK Measurements saved', 'sheet: closes with a confirmation');

  /* ---------- 7. real data copy: measurements spread over real workout dates ---------- */
  const real = realDates();
  if (real.error) {
    (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
  } else {
    const dates = real.dates.filter(Boolean).sort();
    ok(dates.length > 0, 'real data: workout dates found (' + dates.length + ')');
    const at = i => dates[Math.min(dates.length - 1, Math.round(i * (dates.length - 1)))];
    let log = [];
    log = BM.merge(log, at(0.0), {waist: 88.6, chest: 103, arm: 37.5, thigh: 61, hips: 100});
    log = BM.merge(log, at(0.35), {waist: 87.1, chest: 103.5});
    log = BM.merge(log, at(0.7), {waist: 85.8, arm: 38, thigh: 61.5});
    log = BM.merge(log, at(1.0), {waist: 84.4, chest: 105, thigh: 62});
    ok(log.length >= 2, 'real data: the sample log has ' + log.length + ' days');
    const s = BM.series(log, 'waist');
    console.log('real data (' + dates.length + ' workouts, ' + dates[0] + ' to ' + dates[dates.length - 1] + '):');
    console.log('  waist: ' + s.map(p => p.date + ' ' + p.v).join(' → '));
    console.log('  chest: ' + BM.series(log, 'chest').map(p => p.date + ' ' + p.v).join(' → '));
    console.log('  recomp: "' + BM.recomp(log, 3, 10) + '"');
    console.log('  table (newest first): ' + BM.series(log, 'waist').slice().reverse().map(p => p.date + ' ' + p.v + ' cm').join(' · '));
  }

  console.log(fails ? 'BODY TESTS FAILED (' + fails + ')' : 'BODY TESTS OK');
  process.exit(fails ? 1 : 0);
})();

/* ---------- helpers ---------- */

function realDates() {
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
    'print("BODY" + json.dumps([w.get("date_str") for w in out]))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('BODY') === 0).pop();
  if (!line) return {error: 'importer printed no BODY line'};
  try { return {dates: JSON.parse(line.slice(4))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
