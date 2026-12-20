#!/usr/bin/env node
/* Unit tests for PhotoCmp (Progress photo compare, phase J). No dependencies, no browser.
 *
 *   node tools/test_photo.js           -> "PHOTO TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_photo.js
 *
 * Covers the parts that are easy to get wrong: the 7-day weigh-in lookup (nearest, boundary, tie, entries
 * with no weight), the waist lookup from body measurements, the caption wording, which kind is shown and
 * the two-photo rule, and the pair normalisation. A tiny fake DOM mounts the card once for the slider and
 * once for side by side. The real-data copy gives real workout dates as sample photo dates (there are no
 * weigh-ins in a Hevy CSV, so the real captions are date-only, which is exactly what a fresh device shows).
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
for (const f of ['i18n.js', 'lang.js', 'photocmp.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const PC = win.PhotoCmp;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}

/* ---------- fixtures ---------- */
const DAY = 86400000;
function shift(ds, days) {
  const d = new Date(ds + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
const D = '2026-11-10';                                   // the photo date
const BW = [
  {date: shift(D, -20), kg: 84.0},
  {date: shift(D, -7), kg: 82.4},
  {date: shift(D, -2), kg: 81.5},
  {date: shift(D, -2), kg: 81.5}
];
const BODY = [
  {date: shift(D, -3), waist: 86.5, chest: 104},
  {date: shift(D, 2), chest: 105},                        // a measurement day with no waist
  {date: shift(D, 1), waist: 84}
];

/* ---------- 1. nearest weigh-in within 7 days ---------- */
eq(PC._bw(BW, D), 81.5, 'weight: nearest weigh-in wins (2 days before)');
eq(PC._bw(BW, shift(D, -6)), 82.4, 'weight: the nearest to a date 6 days before the photo');
eq(PC._bw([{date: shift(D, -7), kg: 90}], D), 90, 'weight: exactly 7 days still counts');
eq(PC._bw([{date: shift(D, -8), kg: 90}], D), null, 'weight: 8 days is too far');
eq(PC._bw([{date: shift(D, 7), kg: 80}], D), 80, 'weight: 7 days after the photo also counts');
eq(PC._bw([], D), null, 'weight: no weigh-ins -> nothing shown');
eq(PC._bw([{date: 'not-a-date', kg: 80}, {date: D}], D), null, 'weight: bad dates and entries without kg are ignored');

/* tie at the same distance -> the weigh-in before the photo (the state at that time) */
eq(PC._bw([{date: shift(D, 3), kg: 80}, {date: shift(D, -3), kg: 82}], D), 82, 'weight: a tie goes to the earlier weigh-in');

/* ---------- 2. waist from body measurements (phase K) ---------- */
eq(PC._waist(BODY, D), 84, 'waist: nearest measurement with a waist (1 day after)');
eq(PC._waist(BODY, shift(D, -1)), 86.5, 'waist: 2 days before the photo');
eq(PC._waist([{date: D, chest: 104}], D), null, 'waist: a chest-only day is not a waist');
eq(PC._waist(null, D), null, 'waist: no body log at all');
eq(PC._waist([{date: shift(D, -9), waist: 80}], D), null, 'waist: older than 7 days is ignored');

/* ---------- 3. captions under each photo ---------- */
eq(PC._date(D), '10 Nov 2026', 'date: plain English date');
eq(PC._caption('character', {date: D}, BW, BODY), '10 Nov 2026 · 81.5 kg', 'caption: character photo shows the date and weight');
eq(PC._caption('progress', {date: D}, BW, BODY), '10 Nov 2026 · 81.5 kg · waist 84 cm', 'caption: progress adds the waist');
eq(PC._caption('progress', {date: D}, [], null), '10 Nov 2026', 'caption: no weigh-in -> date only');
eq(PC._caption('character', {date: D}, [{date: D, kg: 81.46}], null), '10 Nov 2026 · 81.5 kg', 'caption: weight rounds to 0.1 kg');
eq(PC._caption('character', {date: D}, BW, BODY).indexOf('waist'), -1, 'caption: a character photo never shows the waist');

/* ---------- 4. which kind is shown (hidden until two of that kind) ---------- */
const data = {
  photos: [{date: '2026-10-01', lv: 10, img: 'data:image/jpeg;base64,AAAA'}, {date: '2026-12-01', lv: 20, img: 'data:image/jpeg;base64,BBBB'}],
  progress: [{date: '2026-09-01', img: 'data:image/jpeg;base64,CCCC'}]
};
eq(PC._kind('character', data), 'character', 'kind: the remembered kind when it has two photos');
eq(PC._kind('progress', data), 'character', 'kind: switches to the kind that can actually be compared');
eq(PC._kind(null, {photos: [], progress: [{date: '2026-09-01'}, {date: '2026-10-01'}]}), 'progress', 'kind: progress only');
eq(PC._kind(null, {photos: [{date: '2026-09-01'}, {date: '2026-10-01'}], progress: [{date: '2026-09-01'}, {date: '2026-10-01'}]}), 'character', 'kind: character is the default when both can be compared');
eq(PC._kind('progress', {photos: [{date: '2026-09-01'}], progress: [{date: '2026-10-01'}]}), null, 'kind: hidden with one photo of each');
eq(PC._kind(null, {}), null, 'kind: hidden with no photos');
eq(PC._photos(data, 'progress').length, 1, 'kind: photos() picks the right list');

/* ---------- 5. the pair under the slider: oldest first ---------- */
const P = [
  {date: '2026-09-01', img: 'a'}, {date: '2026-10-01', img: 'b'}, {date: '2026-12-01', img: 'c'}
];
eq(PC._pair(P, null, null), {a: P[0], b: P[2], ia: 0, ib: 2}, 'pair: defaults to first + last');
eq(PC._pair(P, 0, 0), {a: P[0], b: P[2], ia: 0, ib: 2}, 'pair: the same index twice falls back to the other end');
eq(PC._pair(P, 1, 1), {a: P[1], b: P[2], ia: 1, ib: 2}, 'pair: same index moves to the other end');
eq(PC._pair(P, 2, 2), {a: P[0], b: P[2], ia: 0, ib: 2}, 'pair: same index at the end falls back to the first');
const rev = PC._pair(P, 2, 0);
eq([rev.a.img, rev.b.img, rev.ia, rev.ib], ['a', 'c', 0, 2], 'pair: a reversed choice is normalised (earlier = a)');
eq(PC._pair([P[0]], 0, 0), null, 'pair: fewer than two photos is never a pair');

/* ---------- 6. mount: hidden until two photos, slider / side by side ---------- */
function fakeDom() {
  const els = {};
  function El(id) {
    this.id = id || ''; this.style = {}; this._html = ''; this.children = []; this.value = '0';
    this.textContent = ''; this.src = ''; this.onchange = null; this.onclick = null; this.oninput = null;
    this.classList = {toggle: function () {}, add: function () {}, remove: function () {}};
  }
  Object.defineProperty(El.prototype, 'innerHTML', {get: function () { return this._html; }, set: function (v) { this._html = String(v); }});
  El.prototype.querySelector = function (sel) { return sel === '.pgtab' ? (this._tab || null) : null; };
  El.prototype.addEventListener = function () {};
  El.prototype.appendChild = function (c) { this.children.push(c); return c; };
  return {els: els, El: El, doc: {
    getElementById: function (id) { return els[id] || (els[id] = new El(id)); },
    createElement: function () { return new El(''); }
  }};
}

(async function () {
  const env = fakeDom();
  globalThis.document = env.doc;      // the app reads the page's `document`
  const LSK = {};
  win.localStorage = {getItem: function (k) { return k in LSK ? LSK[k] : null; }, setItem: function (k, v) { LSK[k] = String(v); }};
  win.navigator = {};
  win.GymPhoto = {data: function () { return Promise.resolve(data); }};
  win.Store = {get: function () { return Promise.resolve(null); }};

  const box = new env.El('pg_evo'), card = new env.El('card');
  card._tab = new env.El('tab');
  const shown = await PC.mount(box, card);
  ok(shown === true, 'mount: shows the card when two photos exist');
  eq(card.style.display, '', 'mount: the card is visible');
  eq(card._tab.style.display, 'none', 'mount: the Table tab is hidden (a comparison has no table)');
  ok(box.innerHTML.indexOf('id="pcKind"') >= 0 && box.innerHTML.indexOf('Character') >= 0 && box.innerHTML.indexOf('Progress') >= 0,
    'mount: renders the Character / Progress switch');
  ok(box.innerHTML.indexOf('id="pcMode"') >= 0 && box.innerHTML.indexOf('Side by side') >= 0, 'mount: renders the Slider / Side by side switch');
  ok(env.els.pcView.innerHTML.indexOf('class="evo"') >= 0, 'mount: slider is the default view');
  ok(env.els.pcView.innerHTML.indexOf('Earlier') >= 0 && env.els.pcView.innerHTML.indexOf('Later') >= 0, 'mount: slider captions under the photo');
  ok(env.els.pcBase.src === data.photos[0].img && env.els.pcTop.src === data.photos[1].img, 'mount: the slider gets both images');

  LSK.gymPhotoMode = 'side';
  const shownSide = await PC.mount(box, card);
  ok(shownSide === true, 'mount: side by side still shows the card');
  ok(env.els.pcView.innerHTML.indexOf('class="pcside"') >= 0 && env.els.pcView.innerHTML.indexOf('pcS1') >= 0, 'mount: side by side renders two photos');
  ok(env.els.pcS0.src === data.photos[0].img, 'mount: side by side gets the earlier image');

  LSK.gymPhotoMode = 'slider';
  win.GymPhoto = {data: function () { return Promise.resolve({photos: [data.photos[0]], progress: [data.progress[0]]}); }};
  const hidden = await PC.mount(box, card);
  ok(hidden === false, 'mount: nothing to compare -> no card');
  eq(card.style.display, 'none', 'mount: one photo of each kind keeps the card hidden');

  /* ---------- 7. real data copy: real workout dates as photo dates ---------- */
  const real = realDates();
  if (real.error) {
    (process.env.GYM_PUBLIC_TESTS ? console.log('SKIP real data (owner-only fixture): ' + real.error) : ok(false, 'real data: ' + real.error));
  } else {
    const dates = real.dates.filter(Boolean).sort();
    ok(dates.length > 0, 'real data: workout dates found (' + dates.length + ')');
    const last = dates[dates.length - 1];
    const near = [{date: shift(last, -2), kg: 81.4}];
    const far = [{date: shift(last, -9), kg: 79}];
    eq(PC._caption('progress', {date: last}, near, [{date: shift(last, 1), waist: 84}]), PC._date(last) + ' · 81.4 kg · waist 84 cm',
      'real data: a weigh-in 2 days from a real workout date is used');
    eq(PC._caption('progress', {date: last}, far, null), PC._date(last), 'real data: a weigh-in 9 days away is not used');
    const sample = dates.slice(-3);
    console.log('real data (' + dates.length + ' workouts, ' + dates[0] + ' to ' + last + '): ' +
      sample.map(function (d) { return d + ' as a photo date -> "' + PC._caption('character', {date: d}, [], null) + '"'; }).join('; '));
    console.log('  (a Hevy CSV carries no weigh-ins, so on a fresh device the captions show the date only)');
  }

  console.log(fails ? 'PHOTO TESTS FAILED (' + fails + ')' : 'PHOTO TESTS OK');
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
    'print("PHOTO" + json.dumps([w.get("date_str") for w in out]))'
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], {encoding: 'utf8'});
  if (r.status !== 0) return {error: ((r.stderr || r.error || '') + '').split('\n').slice(-4).join(' ')};
  const line = (r.stdout || '').split('\n').filter(l => l.indexOf('PHOTO') === 0).pop();
  if (!line) return {error: 'importer printed no PHOTO line'};
  try { return {dates: JSON.parse(line.slice(5))}; } catch (err) { return {error: 'bad JSON: ' + err.message}; }
}
