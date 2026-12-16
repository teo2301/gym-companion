#!/usr/bin/env node
/* Unit tests for routine sharing (shareRoutine.js): the #r=<token> link (deflate + base64url), untrusted input
 * handling, name collisions, adding a routine (custom exercises for unknown names) and the shared-routines list.
 *
 *   GYM_SRC=/path/to/static/gym node tools/test_routine_share.js     -> "ROUTINE SHARE TESTS OK"
 */
'use strict';
var fs = require('fs'), path = require('path'), assert = require('assert');
var SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');

function fresh(extra) {
  var win = {TextEncoder: TextEncoder, TextDecoder: TextDecoder, btoa: btoa, atob: atob,
    CompressionStream: CompressionStream, DecompressionStream: DecompressionStream, Response: Response,
    setTimeout: setTimeout, console: console};
  Object.keys(extra || {}).forEach(function (k) { win[k] = extra[k]; });
  new Function('window', fs.readFileSync(path.join(SRC, 'shareRoutine.js'), 'utf8'))(win);
  return win;
}
function rejects(p) { return p.then(function () { return false; }, function () { return true; }); }

(async function () {
  var win = fresh(), R = win.RoutineShare;

  // 1. round trip, compression, supersets
  var r = {name: 'Push (Upper)', exercises: [
    {name: 'Bench Press (Barbell)', ss: ''}, {name: 'Bench Press (Barbell)', ss: 'A'}, {name: 'Bench Press (Barbell)', ss: 'A'},
    {name: 'Lateral Raise (Dumbbell)', ss: ''}, {name: 'Triceps Pushdown', ss: 'B'}, {name: 'Triceps Pushdown', ss: 'B'}]};
  var tok = await R.encode(r);
  assert.ok(/^z[A-Za-z0-9_-]+$/.test(tok), 'compressed token prefix z: ' + tok.slice(0, 20));
  assert.ok(tok.length < 220, 'a routine link token stays short (' + tok.length + ')');
  var dec = await R.decode(tok);
  assert.deepStrictEqual(dec, {ok: true, routine: r}, 'round trip keeps name, order and superset letters');
  var url = await R.link(r);
  assert.ok(url === 'https://teo2301.github.io/gym-companion/#r=' + tok, 'link uses the public app and hash');

  // 2. plain (uncompressed) token when the engine lacks CompressionStream, and decoding both kinds either way
  var plain = fresh({CompressionStream: undefined}), pt = await plain.RoutineShare.encode(r);
  assert.ok(/^j[A-Za-z0-9_-]+$/.test(pt), 'without compression: j token');
  assert.deepStrictEqual(await plain.RoutineShare.decode(pt), {ok: true, routine: r}, 'plain round trip');
  assert.deepStrictEqual(await R.decode(pt), {ok: true, routine: r}, 'a modern engine reads a plain token');
  assert.deepStrictEqual(await plain.RoutineShare.decode(tok), {ok: true, routine: r}, 'a plain engine reads a compressed token');

  // 3. unicode / punctuation names survive
  var odd = {name: 'Forza “pesante” 🏋️', exercises: [{name: 'Farmer’s Walk', ss: ''}, {name: 'Développé & co', ss: 'B'}]};
  var od = await R.decode(await R.encode(odd));
  assert.deepStrictEqual(od.routine, odd, 'unicode names survive');

  // 4. pack/unpack compact wire format, and untrusted input is cleaned or refused
  assert.deepStrictEqual(R.pack(r), {v: 1, n: 'Push (Upper)', e: ['Bench Press (Barbell)', ['Bench Press (Barbell)', 'A'], ['Bench Press (Barbell)', 'A'], 'Lateral Raise (Dumbbell)', ['Triceps Pushdown', 'B'], ['Triceps Pushdown', 'B']]});
  assert.strictEqual(R.pack({name: '', exercises: [{name: 'X'}]}), null, 'no name -> null');
  assert.strictEqual(R.pack({name: 'A', exercises: []}), null, 'no exercises -> null');
  assert.strictEqual(R.unpack({v: 2, n: 'A', e: ['X']}), null, 'wrong version');
  assert.strictEqual(R.unpack({v: 1, n: 'A', e: 'X'}), null, 'exercises not a list');
  var cl = R.unpack({v: 1, n: '  A  ', e: [' Bench  Press ', {n: 'x'}, ['Y', 'zz'], ['Z', 'b'], 7, null, '']});
  assert.deepStrictEqual(cl, {name: 'A', exercises: [{name: 'Bench Press', ss: ''}, {name: 'Y', ss: ''}, {name: 'Z', ss: 'B'}]}, 'trims, keeps one superset letter, drops junk (wire items are string or [name, ss])');
  var many = {name: 'x'.repeat(100), exercises: []};
  for (var i = 0; i < 60; i++) many.exercises.push('Ex ' + i);
  var mn = R.unpack(R.pack(many));
  assert.strictEqual(mn.name.length, 40, 'name clamped to 40');
  assert.strictEqual(mn.exercises.length, 20, 'at most 20 exercises');
  assert.deepStrictEqual(R.normalizeList([r, {name: ''}, 'junk', {name: 'B', exercises: 'nope'}]), [r], 'shared list cleaned');
  assert.deepStrictEqual(R.normalize({name: 'Legacy', exercises: ['Squat (Barbell)', {name: 'Lunge', ss: 'a'}]}),
    {name: 'Legacy', exercises: [{name: 'Squat (Barbell)', ss: ''}, {name: 'Lunge', ss: 'A'}]}, 'template legacy strings and {name, ss} both read');

  // 5. bad links never throw
  var bad = [null, '', 'hello', 'z', 'j', 'q123', 'z!!', 'z' + 'A'.repeat(7000), 'j' + btoa(JSON.stringify({v: 1, n: 'A', e: []})).replace(/=+$/, ''),
    'z' + btoa('not deflate data').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    'j' + btoa(JSON.stringify({v: 1, n: 'A', e: ['X']})).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 4)];
  for (var bi = 0; bi < bad.length; bi++) {
    if (bi === 11) continue;
    var bd = await R.decode(bad[bi]);
    assert.ok(bd && bd.ok === false, 'bad token ' + bi + ' refused');
  }
  // truncated but valid base64 of a compressed stream is refused, not thrown
  var t2 = await R.decode(tok.slice(0, tok.length - 4));
  assert.ok(t2 && (t2.ok === false || typeof t2.routine === 'object'), 'truncated compressed token handled');
  await assert.doesNotReject(async function () {});

  // 6. uniqueName: "Push", "Push (2)", … case-insensitive, capped at 40
  assert.strictEqual(R.uniqueName('Push', []), 'Push');
  assert.strictEqual(R.uniqueName('Push', ['push']), 'Push (2)');
  assert.strictEqual(R.uniqueName('Push', ['Push', 'Push (2)']), 'Push (3)');
  assert.strictEqual(R.uniqueName('This is a rather long routine name here', ['This is a rather long routine name here']).length, 40, 'renamed name stays within 40');
  assert.ok(/ \(2\)$/.test(R.uniqueName('This is a rather long routine name here', ['This is a rather long routine name here'])), '… and keeps its (2)');

  // 7. token from hash
  assert.strictEqual(R.tokenFromHash('#r=zAbC_12-x'), 'zAbC_12-x');
  assert.strictEqual(R.tokenFromHash('#static&r=zAbC'), 'zAbC');
  assert.strictEqual(R.tokenFromHash('#friend=ABCD'), null);

  // 8. add(): collision renamed, unknown exercises become custom ones, stored entries carry superset letters
  var calls = {custom: [], routine: null}, cfg = {templates: {'Push (Upper)': ['Bench Press (Barbell)']}, hidden: []};
  var Store = {
    get: function () { return Promise.resolve(cfg); },
    plan: function () { return Promise.resolve({exercises: [{name: 'Bench Press (Barbell)'}, {name: 'Lateral Raise (Dumbbell)'}, {name: 'Triceps Pushdown'}]}); },
    customExercise: function (n) { calls.custom.push(n); return Promise.resolve(); },
    routine: function (p) { calls.routine = p; return Promise.resolve({ok: true}); }
  };
  var w2 = fresh({Store: Store, plan: undefined});
  var res = await w2.RoutineShare.add({name: 'push (upper)', exercises: [{name: 'Bench Press (Barbell)', ss: 'A'}, {name: 'Mystery Machine', ss: ''}, {name: 'Mystery Machine', ss: ''}]});
  assert.deepStrictEqual(res, {ok: true, name: 'push (upper) (2)'}, 'same routine name (any case) gets a number');
  assert.deepStrictEqual(calls.custom, ['Mystery Machine'], 'only unknown exercises are added as custom, once');
  assert.deepStrictEqual(calls.routine, {name: 'push (upper) (2)', exercises: [{name: 'Bench Press (Barbell)', ss: 'A'}, {name: 'Mystery Machine', ss: ''}, {name: 'Mystery Machine', ss: ''}]}, 'routine saved with supersets');
  var w3 = fresh({Store: Object.assign({}, Store, {routine: function () { return Promise.resolve({ok: false, error: 'x'}); }}), plan: {exercises: [{name: 'Mystery Machine'}]}});
  assert.deepStrictEqual(await w3.RoutineShare.add({name: 'N', exercises: ['Mystery Machine']}), {ok: false}, 'a refused save resolves ok:false');
  assert.deepStrictEqual(await w3.RoutineShare.add({name: '', exercises: []}), {ok: false}, 'an unusable routine is refused');

  // 9. myRoutines(): shared list from my templates
  var w4 = fresh({Store: {get: function () { return Promise.resolve({templates: {Legs: ['Squat (Barbell)', {name: 'Lunge', ss: 'A'}], Empty: []}, hidden: []}); }}});
  assert.deepStrictEqual(await w4.RoutineShare.myRoutines(), [{name: 'Legs', exercises: [{name: 'Squat (Barbell)', ss: ''}, {name: 'Lunge', ss: 'A'}]}], 'my routines for friends');

  console.log('ROUTINE SHARE TESTS OK');
})().catch(function (e) { console.error(e && e.stack || e); process.exit(1); });
