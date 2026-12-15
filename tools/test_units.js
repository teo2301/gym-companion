// Weight units (Settings → Units): kg stays the stored unit; lb is shown/typed and the coach rounds to 2.5 lb.
//   GYM_SRC=/path/to/static/gym node tools/test_units.js
const fs = require('fs'), path = require('path');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const w = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(w);
new Function('window', fs.readFileSync(path.join(SRC, 'gymcache.js'), 'utf8'))(w);
const G = w.GymCore;
let fails = 0;
function check(c, m) { if (!c) { fails++; console.log('FAIL ' + m); } }

// default and bad input
check(G.unit() === 'kg', 'kg by default');
check(G.setUnit('stones') === 'kg' && G.unit() === 'kg', 'unknown unit -> kg');
check(G.wTxt(82.5) === '82.5 kg' && G.wNum(60) === '60', 'kg text unchanged');
check(G.step('Bench Press (Barbell)') === 0.5, 'kg step 0.5');

// every 2.5 lb step to 1000 lb survives lb -> stored kg -> lb
G.setUnit('lb');
let bad = 0;
for (let lb = 0; lb <= 1000; lb += 2.5) { if (G.toUnit(G.fromUnit(lb)) !== lb) bad++; }
check(bad === 0, 'lb round trip exact to 0.1 lb (' + bad + ' off)');
check(G.fromUnit(135) === 61.23, '135 lb stored as 61.23 kg');
check(G.wTxt(61.23) === '135 lb', '61.23 kg reads 135 lb');
check(G.wTxt(60) === '132.3 lb', 'a kg-logged 60 kg reads 132.3 lb');
check(G.volUnit(1000) === 2205, 'volume 1000 kg = 2205 lb');
check(Math.abs(G.step('Squat (Barbell)') - 2.5 * 0.45359237) < 1e-12, 'lb step = 2.5 lb');

// coach line in lb, on the grid
const t = G.target('Squat (Barbell)', [{w: G.fromUnit(225), r: 8}, {w: G.fromUnit(225), r: 8}], G.step('Squat (Barbell)'));
check(/add 2\.5 lb/.test(t.why) && !/kg/.test(t.why), 'coach says "add 2.5 lb": ' + t.why);
check(G.wTxt(t[0].w) === '227.5 lb', 'next target 227.5 lb, got ' + G.wTxt(t[0].w));
const t2 = G.target('Bench Press (Barbell)', [{w: 60, r: 8}, {w: 60, r: 8}], G.step('x'));
check(G.wTxt(t2[0].w) === '135 lb', 'kg-logged 60 kg + 2.5 lb snaps to 135 lb, got ' + G.wTxt(t2[0].w));
const tip = G.coachTip({name: 'Bench Press (Barbell)', step: 0.5, target: [{w: 61.23, r: 8}, {w: 61.23, r: 8}], done: [{w: 61.23, r: 8}]}, 0, 5, {});
check(tip && /lb/.test(tip.text) && !/kg/.test(tip.text), 'coach tip in lb: ' + (tip && tip.text));
check(tip && G.wTxt(tip.w) === '140 lb', 'easy set tip +5 lb -> 140 lb, got ' + (tip && G.wTxt(tip.w)));

// warm-ups: a 45 lb bar and 5 lb jumps
const wu = G.warmup('Bench Press (Barbell)', [{w: G.fromUnit(225), r: 5}]);
check(G.wTxt(wu[0].w) === '45 lb', 'first warm-up is the 45 lb bar');
check(wu.every(s => G.toUnit(s.w) % 5 === 0), 'warm-ups on 5 lb: ' + wu.map(s => G.wTxt(s.w)).join(', '));

// a never-done exercise starts at 45 lb
check(G.wTxt(G.newExercise('Zercher Squat').target[0].w) === '45 lb', 'new exercise starts at 45 lb');

// % table lands on 2.5 lb
const pt = G.percentTable(G.fromUnit(300), 'Bench Press (Barbell)');
check(pt.length && pt.every(r => Math.abs(G.toUnit(r.kg) / 2.5 - Math.round(G.toUnit(r.kg) / 2.5)) < 1e-6), '% table on the 2.5 lb grid');

// the shared cache keys by unit: insight lines are worded per unit
let n = 0; const orig = G.insights; G.insights = function () { n++; return {u: G.unit()}; };
w.GymCache.insights([], {from: 1});
G.setUnit('kg'); const r2 = w.GymCache.insights([], {from: 1});
check(n === 2 && r2.u === 'kg', 'GymCache recomputes after a unit change');
G.insights = orig;

// kg is untouched by all of this
G.setUnit('kg');
const k = G.target('Bench Press (Barbell)', [{w: 60, r: 8}, {w: 60, r: 8}], 0.5);
check(k[0].w === 60.5 && /add 0\.5 kg/.test(k.why), 'kg coach unchanged: ' + k.why);

if (fails) { console.log('UNITS TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('UNITS TESTS OK');
