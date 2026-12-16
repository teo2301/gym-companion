#!/usr/bin/env node
/* Exercise how-to links (YouTube search): every preset exercise carries a curated search phrase (`yt` in
 * exercises.json); English searches that phrase, Italian searches the Italian name without the equipment in
 * brackets plus "tecnica"; custom exercises fall back to their own name. Links open a YouTube search, never a
 * fixed video.
 *
 *   GYM_SRC=/path/to/static/gym node tools/test_howto.js     -> "HOWTO TESTS OK"
 */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const lib = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
const en = JSON.parse(fs.readFileSync(path.join(SRC, 'lang/en.json'), 'utf8'));
const it = JSON.parse(fs.readFileSync(path.join(SRC, 'lang/it.json'), 'utf8'));

// 1. every preset has a curated phrase; phrases are clean, searchable and distinct
const seen = new Set();
lib.forEach(function (e) {
  assert.ok(typeof e.yt === 'string' && e.yt.length >= 6 && e.yt.length <= 60, e.name + ': yt phrase missing or badly sized: ' + JSON.stringify(e.yt));
  assert.ok(/^[a-z0-9 '.-]+ technique$/.test(e.yt), e.name + ': yt should be a lowercase English phrase ending in technique: ' + e.yt);
  assert.ok(!seen.has(e.yt), e.name + ': duplicate yt phrase ' + e.yt);
  seen.add(e.yt);
});
assert.ok(lib.length >= 190, 'the preset library is loaded (' + lib.length + ')');
// representative phrases name the movement and the equipment when it matters
const by = Object.fromEntries(lib.map(e => [e.name, e.yt]));
assert.strictEqual(by['Bench Press (Barbell)'], 'barbell bench press technique');
assert.strictEqual(by['Bench Press (Dumbbell)'], 'dumbbell bench press technique');
assert.strictEqual(by['Cycling'], 'stationary bike cycling technique');
assert.strictEqual(by['Treadmill'], 'treadmill running technique');

// 2. the loader keeps the phrase; English = curated phrase
assert.ok(G.setPresets(lib) >= 190, 'presets loaded');
G.setPresets(lib);
assert.strictEqual(G.howToQuery('Bench Press (Barbell)', 'en'), 'barbell bench press technique');
assert.strictEqual(G.howToQuery('Lat Pulldown - Close Grip (Cable)', 'en'), 'cable lat pulldown close grip technique');
assert.strictEqual(G.howToUrl('Bench Press (Barbell)', 'en'), 'https://www.youtube.com/results?search_query=barbell%20bench%20press%20technique');
// Italian: the Italian name without the equipment bracket + "tecnica"
assert.strictEqual(it['exn.bench_press'], 'Panca piana');
assert.strictEqual(G.howToQuery('Bench Press (Barbell)', 'it', 'Panca piana (bilanciere)'), 'Panca piana tecnica');
assert.ok(/youtube\.com\/results\?search_query=Panca%20piana%20tecnica$/.test(G.howToUrl('Bench Press (Barbell)', 'it', 'Panca piana (bilanciere)')));
// 3. custom exercises (no preset): name-based phrase in either language
assert.strictEqual(G.howToQuery('My Odd Press', 'en'), 'My Odd Press technique');
assert.strictEqual(G.howToQuery('My Odd Press', 'it', 'My Odd Press'), 'My Odd Press tecnica');
assert.strictEqual(G.howToQuery('My Odd Lift (Band)', 'it', 'My Odd Lift (Band)'), 'My Odd Lift tecnica');
// 4. labels
assert.strictEqual(en['howto.btn'], '▶ How to');
assert.strictEqual(it['howto.btn'], '▶ Tecnica');
assert.ok(/YouTube/.test(en['howto.aria']) && /YouTube/.test(it['howto.aria']));
console.log('HOWTO TESTS OK');
