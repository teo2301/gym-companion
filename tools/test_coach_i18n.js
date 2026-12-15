#!/usr/bin/env node
/* Every coach line the engine can write has a translation.
 * The coach text stays English at the source (gymcore.js and gym_api.py agree word for word) and is translated on
 * screen by I18n.tx(text, 'coach.'). This drives the engine through its rules: target() / plannedNext() over
 * compound, isolation, ramp, bodyweight and timed lifts at every effort level and both units, the load context,
 * coachTip() (ramp, injury, off day, build-up, hinge, easy / heavy / more-in-the-tank / tough) and setCheck()
 * (jump, short rest); then requires every piece to match a coach.* template in every language.
 *
 *   GYM_SRC=/path/to/static/gym node tools/test_coach_i18n.js      -> "COACH I18N TESTS OK (n lines)"
 */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
var SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');

var win = {};
new Function('window', fs.readFileSync(path.join(SRC, 'gymcore.js'), 'utf8'))(win);
var G = win.GymCore;

var sb = {console: {warn: function () {}}, Intl: Intl, navigator: {languages: ['it-IT']}};
sb.window = sb;
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(SRC, 'i18n.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(SRC, 'lang.js'), 'utf8'), sb);
var I = sb.I18n;

var lines = {};
function add(s) { if (s) lines[s] = 1; }

var NAMES = ['Bench Press (Barbell)', 'Bicep Curl (Dumbbell)', 'Romanian Deadlift (Barbell)', 'Pull Up', 'Plank'];
var RPES = [null, 5, 6, 7, 7.5, 8, 8.5, 9, 9.5, 10];
['kg', 'lb'].forEach(function (unit) {
  G.setUnit(unit);
  NAMES.forEach(function (name) {
    RPES.forEach(function (rpe) {
      [3, 6, 8, 10, 12, 15].forEach(function (reps) {
        [0, 20, 60, 100].forEach(function (w) {
          var flat = [0, 1, 2].map(function () { var s = {w: w, r: reps}; if (rpe !== null) s.rpe = rpe; return s; });
          var ramp = [w * 0.6, w * 0.8, w].map(function (x) { var s = {w: x, r: reps}; if (rpe !== null) s.rpe = rpe; return s; });
          var timed = [{w: 0, r: 0, sec: reps * 5}, {w: 0, r: 0, sec: reps * 5}];
          [flat, ramp, timed].forEach(function (sets) {
            [undefined, {gapDays: 50}, {gapDays: 1}, {backToBack: true}, {gapDays: 5}].forEach(function (ctx) {
              add(G.target(name, sets, unit === 'lb' ? 2.5 * 0.45359237 : 0.5, ctx).why);
            });
            var p = G.plannedNext(name, sets);
            if (p) { add(p.text); add(p.why); }
          });
          // in-session tips: the first of three sets, rated
          [[{w: w, r: 8}, {w: w, r: 8}, {w: w, r: 8}], [{w: w * 0.6, r: 8}, {w: w * 0.8, r: 8}, {w: w, r: 8}]].forEach(function (tg) {
            [{}, {off: true}, {injuries: ['chest', 'biceps', 'lower_back']}].forEach(function (opts) {
              [[], [{w: w, r: 3}, {w: w, r: 3}, {w: w, r: 3}]].forEach(function (last) {
                if (rpe === null) return;
                var ex = {name: name, target: tg, done: [{w: tg[0].w, r: reps, t: 1, rpe: rpe}], step: 0.5, last: last,
                  muscles: {primary: ['chest', 'biceps', 'lower_back'], secondary: []}};
                var tip = G.coachTip(ex, 0, rpe, opts);
                if (tip) { add(tip.text); add(tip.short); }
              });
            });
          });
        });
      });
    });
  });
  // pre-set checks: a big jump, and short rest after a heavier / more reps / hard set
  var NOW = 1e12;
  add((G.setCheck({name: 'Bench Press (Barbell)', recent: {e1rm: 100, top: 80}, done: []}, {w: 100, r: 5}, NOW) || {}).text);
  [{w: 85, r: 5}, {w: 80, r: 7}, {w: 80, r: 5}].forEach(function (d) {
    add((G.setCheck({name: 'Bench Press (Barbell)', recent: {e1rm: 0, top: 0},
      done: [{w: 80, r: 5, t: NOW - 30000, rpe: 9}]}, d, NOW) || {}).text);
  });
});
add('new exercise'); add('cardio'); add('target');   // set by the session start (gymcore + gym_api) and the screen

// swap (phase X): a never-done exercise swapped in gets "estimated from <lift> · adjust after the first set"
['kg', 'lb'].forEach(function (unit) {
  G.setUnit(unit);
  add(G.swapStart({name: 'Squat (Barbell)', done: [], target: [{w: 100, r: 5}], last: [{w: 100, r: 5}]}, G.newExercise('Leg Press (Machine)'), []).why);
});
G.setUnit('kg');
var all = Object.keys(lines);
assert.ok(all.length > 40, 'the engine produced a broad set of lines (' + all.length + ')');
['it'].forEach(function (id) {
  I.use(id);
  var out = all.map(function (s) { return [s, I.tx(s, 'coach.')]; });
  var missed = I.missed();
  assert.strictEqual(missed.length, 0, id + ': coach pieces with no template (add them to lang/en.json + ' + id + '.json):\n  ' + missed.join('\n  '));
  out.forEach(function (o) { assert.ok(!/\{\w+\}/.test(o[1]), id + ': unfilled placeholder in "' + o[1] + '" from "' + o[0] + '"'); });
  if (process.argv.indexOf('-v') > 0) out.forEach(function (o) { console.log(o[0] + '\n   ' + o[1]); });
});

// the translator itself
I.use('it');
assert.strictEqual(I.tx('Felt hard · add 2.5 kg', 'coach.'), 'Dura · aggiungi 2,5\u00a0kg');
assert.strictEqual(I.tx('same weight, +1 rep', 'coach.'), 'stesso peso, +1 ripetizione');
assert.strictEqual(I.tx('same weight, +2 reps', 'coach.'), 'stesso peso, +2 ripetizioni');
assert.strictEqual(I.tx('Tough · 62.5 kg next', 'coach.'), 'Dura · poi 62,5\u00a0kg', 'a value never swallows a " · "');
assert.strictEqual(I.tx('+5 s each set', 'coach.'), '+5 s a ogni serie', 'the more literal template wins');
I.use('en');
assert.strictEqual(I.tx('Felt hard · add 2.5 kg', 'coach.'), 'Felt hard · add 2.5 kg', 'English is passed through');
// exercise names: every library exercise has its movement (and equipment) in every language; search finds both names
var lib = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
I.use('it');
var itD = I.dict('it'), slug = function (x) { return String(x).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); };
lib.forEach(function (e) {
  var m = /^(.*) \((.*)\)$/.exec(e.name), base = m ? m[1] : e.name;
  assert.ok(Object.prototype.hasOwnProperty.call(itD, 'exn.' + slug(base)), 'no Italian name for ' + base + ' (exn.' + slug(base) + ')');
  if (m) assert.ok(Object.prototype.hasOwnProperty.call(itD, 'eqp.' + slug(m[2])), 'no Italian equipment word for ' + m[2]);
});
assert.strictEqual(I.exName('Bench Press (Dumbbell)'), 'Panca piana (manubri)');
assert.strictEqual(I.exName('Lat Pulldown - Wide Grip (Cable)'), 'Lat machine presa larga (cavo)');
assert.strictEqual(I.exName('My Odd Exercise (Band)'), 'My Odd Exercise (Band)', 'unknown names stay as typed');
assert.strictEqual(I.exName('Bench Press (Band)'), 'Panca piana (Band)', 'a known movement with unknown equipment');
assert.ok(I.exMatch('Deadlift (Barbell)', 'stacco') && I.exMatch('Deadlift (Barbell)', 'dead'), 'search: Italian and English');
I.use('en');
assert.strictEqual(I.exName('Bench Press (Dumbbell)'), 'Bench Press (Dumbbell)', 'English: the stored name');
console.log('COACH I18N TESTS OK (' + all.length + ' lines, ' + lib.length + ' exercises)');
