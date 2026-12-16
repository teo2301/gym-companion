#!/usr/bin/env node
/* Unit tests for the lifter's clothes (phase S): a top and a pair of bottoms, each with a colour.
 * The items are data in character.js (Lifter.tops / bottoms); what unlocks each one is data in
 * achieve.js (Achieve.outfitLocks), next to the scene locks, so this checks both sides agree.
 *
 *   node tools/test_outfit.js            -> "OUTFIT TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_outfit.js
 *
 * Acceptance: an unknown item id is the gym kit and a colour an item cannot wear falls back to its own
 * default; a locked item cannot be picked but what is worn is never taken away; the picture cache key
 * follows the clothes (a garment is never reused for a bare body); the four keys are in the store and
 * both restore branches, and the watch avatar key includes them. Nothing is stored but those four.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.resolve(__dirname, '..');

// Lifter paints on a canvas, which node does not have: the stub never loads, so the API tests run
// synchronously and the pending paints are simply dropped when the process exits.
global.Image = function () { this.src = ''; };
const win = {};
win.navigator = {languages: ['en-GB']};                // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js', 'gymcore.js', 'achieve.js', 'character.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);   // lang.js calls I18n.add
}
const L = win.Lifter, A = win.Achieve;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
const HEX = /^#[0-9a-f]{6}$/;

/* ---------- the items ---------- */
const TOPS = L.tops(), BOTTOMS = L.bottoms();
eq(TOPS.map(t => t.id), ['kit', 'hoodie', 'varsity', 'tech', 'stringer', 'bomber', 'camo', 'goldtrim'], 'the tops');
eq(BOTTOMS.map(t => t.id), ['kit', 'joggers', 'cargo', 'techpants', 'camo', 'goldtrim'], 'the bottoms');
eq([TOPS[0].name, BOTTOMS[0].name], ['Gym kit', 'Gym shorts'], 'the art as drawn is the gym kit / gym shorts');
// art: only items whose layers are cut for every body and level are pickable; the rest say "Coming soon"
eq(TOPS.concat(BOTTOMS).filter(t => t.art).map(t => t.id), ['hoodie', 'joggers'], 'only the hoodie and joggers have art so far');
['hoodie', 'joggers'].forEach(function (id) {
  ['m', 'f'].forEach(function (b) { for (var lv = 1; lv <= 5; lv++) {
    var f = require('path').join(SRC, 'lifter', b + lv + '.' + (id === 'hoodie' ? 'top' : 'bot') + '-' + id + '.webp');
    if (!require('fs').existsSync(f)) console.log('  note: art: true but ' + f.split('/').pop() + ' is not cut yet');
  } });
});
eq([TOPS[0].colour, BOTTOMS[0].colour], [undefined, undefined], 'the gym kit has no colour to pick');
eq([TOPS[1].colour, BOTTOMS[1].colour], [true, true], 'hoodie and joggers take any colour');
eq(new Set(TOPS.map(t => t.name)).size, TOPS.length, 'every top has its own name');
eq(new Set(BOTTOMS.map(t => t.name)).size, BOTTOMS.length, 'every pair of bottoms has its own name');
TOPS.concat(BOTTOMS).filter(t => t.colourways).forEach(function (t) {
  ok(t.colourways.length >= 2 && t.colourways.length <= 3, t.id + ': two or three colourways');
  ok(new Set(t.colourways.map(c => c.id)).size === t.colourways.length, t.id + ': each colourway has its own id');
  ok(new Set(t.colourways.map(c => c.colour)).size === t.colourways.length, t.id + ': each colourway a different colour');
  t.colourways.forEach(c => ok(HEX.test(c.colour), t.id + '/' + c.id + ': a plain #rrggbb colour'));
  ok(!t.colour, t.id + ': an unlockable has fixed colourways, not a free colour');
});
eq(L.garmentColors().map(c => c.colour),
  ['#1d1b1c', '#3a3d44', '#8a8c90', '#1d2a44', '#4a5532', '#6b1f2a', '#d8ccb4', '#f2f0ea'], 'the eight free colours');

/* ---------- picking: unknown item = kit, an impossible colour = the item default ---------- */
eq(L.top(), {id: 'kit', colour: null}, 'the character starts in the gym kit');
eq(L.bottom(), {id: 'kit', colour: null}, 'and its own shorts');
eq(L.setTop('nonsense'), {id: 'kit', colour: null}, 'an unknown top is the gym kit');
eq(L.setBottom(42), {id: 'kit', colour: null}, 'a non-string bottom id is the gym kit');
eq(L.setTop('hoodie'), {id: 'hoodie', colour: '#3a3d44'}, 'a free item with no colour starts in charcoal');
eq(L.setTop('hoodie', 'red'), {id: 'hoodie', colour: '#3a3d44'}, 'a colour that is not #rrggbb is refused');
eq(L.setTop('hoodie', '#12345'), {id: 'hoodie', colour: '#3a3d44'}, 'a five-digit hex is refused');
eq(L.setTop('hoodie', '#1D2A44'), {id: 'hoodie', colour: '#1d2a44'}, 'any #rrggbb works on a free item, lower-cased');
eq(L.setBottom('joggers', '#F2F0EA'), {id: 'joggers', colour: '#f2f0ea'}, 'and on the bottoms');
eq(L.setTop('varsity', '#123456'), {id: 'varsity', colour: '#1d2a44'}, 'an unlockable only wears its own colourways');
eq(L.setTop('varsity', '#6b1f2a'), {id: 'varsity', colour: '#6b1f2a'}, 'one of its colourways is accepted');
eq(L.setTop('kit', '#1d1b1c'), {id: 'kit', colour: null}, 'the gym kit has no colour even when one is passed');
const copy = L.top(); copy.id = 'camo'; copy.colour = '#000000';
eq(L.top(), {id: 'kit', colour: null}, 'top() hands out a copy, not the worn choice itself');

/* ---------- the picture cache key ---------- */
function keyNow() {   // svg() names its <image> after the cache key, so the key is visible without a canvas
  const m = /data-lk="([^"]+)"/.exec(L.svg(2));
  return m ? m[1] : '';
}
L.setTop('kit'); L.setBottom('kit');
const K0 = keyNow();
ok(!!K0, 'the bare character has a cache key');
L.setTop('hoodie', '#1d2a44');
const K1 = keyNow();
L.setBottom('joggers', '#3a3d44');
const K2 = keyNow();
L.setTop('hoodie', '#3a3d44');
const K3 = keyNow();
ok(K1 !== K0, 'wearing a top changes the cached picture');
ok(K2 !== K1, 'wearing bottoms changes it again');
ok(K3 !== K1, 'a colour change is a different picture');
L.setTop('kit'); L.setBottom('kit');
eq(keyNow(), K0, 'back in the gym kit, the original picture is reused');

/* ---------- the unlock rules (data in achieve.js) ---------- */
const lvl0 = A.outfitLocks(0, []);
eq(Object.keys(lvl0).sort(), ['bottom:camo', 'bottom:cargo', 'bottom:goldtrim', 'bottom:techpants',
  'top:bomber', 'top:camo', 'top:goldtrim', 'top:stringer', 'top:tech', 'top:varsity'],
'every unlockable has a rule and nothing else is locked');
['top:kit', 'top:hoodie', 'bottom:kit', 'bottom:joggers'].forEach(id => ok(!lvl0[id], id + ' is free from the start'));

eq(A.outfitLocks(4, [])['top:varsity'], {level: 5}, 'level 4: the varsity jacket needs level 5');
eq(A.outfitLocks(5, [])['top:varsity'], undefined, 'level 5: the varsity jacket is open');
eq(A.outfitLocks(9, [])['bottom:cargo'], {level: 10}, 'level 9: cargo joggers need level 10');
eq(A.outfitLocks(10, [])['bottom:cargo'], undefined, 'level 10: cargo joggers are open');
eq([A.outfitLocks(19, [])['top:tech'], A.outfitLocks(19, [])['bottom:techpants']], [{level: 20}, {level: 20}],
  'level 19: the tech set needs level 20');
eq([A.outfitLocks(20, [])['top:tech'], A.outfitLocks(20, [])['bottom:techpants']], [undefined, undefined],
  'level 20: the tech set is open');
eq([A.outfitLocks(29, [])['top:stringer'], A.outfitLocks(30, [])['top:stringer']], [{level: 30}, undefined],
  'the stringer opens at level 30');
eq([A.outfitLocks(39, [])['top:bomber'], A.outfitLocks(40, [])['top:bomber']], [{level: 40}, undefined],
  'the bomber opens at level 40');
eq(A.outfitLocks(50, [])['top:camo'], {ach: 'streak_12', title: '12-week streak'}, 'the camo hoodie needs the 12-week streak');
eq(A.outfitLocks(50, [])['bottom:camo'], {ach: 'streak_12', title: '12-week streak'}, 'and so do the camo joggers');
eq([A.outfitLocks(50, ['streak_12'])['top:camo'], A.outfitLocks(50, ['streak_12'])['bottom:camo']], [undefined, undefined],
  'the streak opens both camo pieces');
eq(A.outfitLocks(50, [])['top:goldtrim'], {ach: 'tier_advanced', title: 'Advanced tier'},
  'the gold-trim top needs the Advanced tier');
eq(A.outfitLocks(50, [])['bottom:goldtrim'], {ach: 'tier_advanced', title: 'Advanced tier'},
  'the gold-trim pants need it too');
eq(A.outfitLocks(50, ['tier_advanced'])['top:goldtrim'], undefined, 'Advanced opens the gold-trim top');
eq(A.outfitLocks(50, ['streak_12', 'tier_advanced']), {}, 'level 50 with both achievements: everything is open');
eq(A.outfitLocks(5, []), {'bottom:cargo': {level: 10}, 'top:tech': {level: 20}, 'bottom:techpants': {level: 20},
  'top:stringer': {level: 30}, 'top:bomber': {level: 40}, 'top:camo': {ach: 'streak_12', title: '12-week streak'},
  'bottom:camo': {ach: 'streak_12', title: '12-week streak'}, 'top:goldtrim': {ach: 'tier_advanced', title: 'Advanced tier'},
  'bottom:goldtrim': {ach: 'tier_advanced', title: 'Advanced tier'}}, 'level 5: only the varsity jacket is open');
// every rule points at a real item, and at a real achievement
Object.keys(lvl0).forEach(function (key) {
  const split = key.split(':'), list = split[0] === 'top' ? TOPS : BOTTOMS;
  ok(list.some(it => it.id === split[1]), key + ': the item it names exists');
  ok(split[0] === 'top' || split[0] === 'bottom', key + ': it names a slot');
  const lock = A.outfitLocks(50, [])[key];
  if (lock && lock.ach) {
    ok(!!A.byId(lock.ach), key + ': the achievement it needs exists (' + lock.ach + ')');
    ok(!!lock.title, key + ': the lock can name it in plain words');
  }
});

/* ---------- static guards: wired into the app, the store, the watch and the build ---------- */
function read(rel) { return fs.readFileSync(path.join(SRC, rel), 'utf8'); }
function readTool(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
const store = read('gymstore.js');
['charTop', 'charTopColor', 'charBottom', 'charBottomColor'].forEach(function (k) {
  ok(new RegExp("KEYS = \\[[^\\]]*'" + k + "'").test(store), k + ' is in the store KEYS (so it is backed up)');
  ok(store.indexOf(k + ": 'gym" + k[0].toUpperCase() + k.slice(1) + "'") >= 0, k + ' has a localStorage name');
  ok((store.match(new RegExp("pick\\('" + k + "'", 'g')) || []).length >= 2, 'both restore branches carry ' + k);
});
ok(/next\.charTop\b/.test(store) && /next\.charBottom\b/.test(store), 'a restore writes the clothes back');
ok(/function wearPick/.test(store) && (store.match(/wearPick\('/g) || []).length >= 4,
  'gymstore checks a restored id and colour against Lifter in both branches (junk is dropped)');
ok(read('index.html').indexOf('clothesBlock()') >= 0, 'Settings draws the clothes block');
ok(read('index.html').indexOf('wireClothes()') >= 0, 'Settings wires the clothes block');
ok(read('index.html').indexOf("Store.get('charTop')") >= 0 && read('index.html').indexOf("Lifter.setTop(v[5], v[6])") >= 0,
  'applyTone loads the saved clothes at boot (and Lifter checks the stored values)');
ok((read('index.html') + require('fs').readFileSync(require('path').join(SRC, 'lang', 'en.json'), 'utf8')).indexOf('<b>Clothes:</b>') >= 0, 'Help mentions the clothes');
ok(read('achieve.js').indexOf('OUTFIT_AT') >= 0 && read('achieve.js').indexOf('outfitLocks: outfitLocks') >= 0,
  'the unlock rules live in achieve.js next to the scene locks');
const watch = read('watchlink.js');
['charTop', 'charTopColor', 'charBottom', 'charBottomColor'].forEach(function (k) {
  ok(watch.indexOf("s.get('" + k + "')") >= 0, 'the watch avatar reads ' + k);
});
ok(watch.indexOf('L.top().id') >= 0 && watch.indexOf('L.bottom().id') >= 0, 'the watch avatar key follows the clothes');
ok(read('character.js').indexOf("BASE + b + lv + '.' + slot + '-' + id + '.webp'") >= 0,
  'clothes layers are lifter/{body}{level}.top|bot-{id}.webp');
ok(read('character.js').indexOf('fetch(u)') >= 0, 'a layer that is not cut yet is a quiet miss, fetched once and skipped');
ok(read('sw-public.js').indexOf('top-') < 0 && read('sw-public.js').indexOf('bot-') < 0,
  'the service worker does not precache the layers (they load on demand)');
ok(readTool('tools/build.sh').indexOf('lifter/*.webp') >= 0, 'the build ships every lifter webp, layers included');

console.log(fails ? 'OUTFIT TESTS FAILED (' + fails + ')' : 'OUTFIT TESTS OK');
process.exit(fails ? 1 : 0);
