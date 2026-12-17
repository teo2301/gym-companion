#!/usr/bin/env node
/* Sprint + boxing library and sprint cardio entries (intervals / distance / time trial / free). */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const win = {};
win.document = global.document = {getElementById: function () { return null; }, createElement: function () { return {style: {}}; }, head: {appendChild: function () {}}};
win.navigator = {languages: ['en-GB']};
for (const f of ['i18n.js', 'lang.js', 'gymcore.js']) {
  new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
}
const G = win.GymCore;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log('FAIL ' + msg + '\n     got  ' + JSON.stringify(got) + '\n     want ' + JSON.stringify(want)); }
}

const lib = JSON.parse(fs.readFileSync(path.join(SRC, 'exercises.json'), 'utf8')).exercises;
G.setPresets(lib);

/* ---------- library ---------- */
ok(G.isSprint('Sprints'), 'Sprints is a sprint exercise');
ok(G.isSprint('Heavy Bag Rounds'), 'Heavy Bag Rounds is a sprint/interval exercise');
ok(!G.isSprint('Treadmill'), 'Treadmill is not a sprint exercise');
ok(G.isCardio('Sprints'), 'sprint exercises still count as cardio');
const byName = {};
lib.forEach(x => { byName[x.name] = x; });
['Med Ball Rotational Scoop Toss', 'Single-Arm Landmine Press', '4-Way Isometric Neck Holds', 'Face Pull', 'Hanging Knee Raise'].forEach(n => ok(!!byName[n], 'boxing exercise present: ' + n));
ok(byName['Med Ball Rotational Scoop Toss'] && byName['Med Ball Rotational Scoop Toss'].equipment === 'med ball', 'med ball equipment used');
ok(byName['4-Way Isometric Neck Holds'] && byName['4-Way Isometric Neck Holds'].timed === true, 'neck holds are timed');
ok(byName['Face Pull'] && byName['Face Pull'].boxing === true, 'face pull tagged boxing');

/* ---------- stored entries ---------- */
const iv = G.cardioEntry({mode: 'sprint', sk: 'iv', sec: 240, on: 30, off: 15, rounds: 8, rd: 8, kcal: 80}, 1000);
eq(iv.sk, 'iv', 'interval sk kept');
eq([iv.on, iv.off, iv.rounds, iv.rd, iv.sec], [30, 15, 8, 8, 240], 'interval fields kept');
eq(G.cardioEntry({mode: 'sprint', sk: 'iv', on: 99999, off: -5, rounds: 400, rd: 400}, 1000), {w: 0, r: 0, t: 1000, pr: null, sec: 0, km: 0, kmh: 0, inc: 0, kcal: 0, mode: 'sprint', sk: 'iv', on: 3600, off: 0, rounds: 100, rd: 100}, 'interval fields clamped');
const dl = G.cardioEntry({mode: 'sprint', sk: 'dl', m: 100, sec: 12.4, km: 0.1, kmh: 29.0}, 2000);
eq([dl.sk, dl.m, dl.sec, dl.km, dl.kmh], ['dl', 100, 12.4, 0.1, 29], 'distance rep kept');
eq(G.cardioEntry({mode: 'sprint', sk: 'tt', m: 9999999, sec: 60}, 1).m, 100000, 'distance clamped');
ok(!('m' in G.cardioEntry({mode: 'sprint', sk: 'fr', sec: 60}, 1)), 'free mode has no distance field');
eq(dl.mode, 'sprint', 'sprint entry stays a cardio set');
const rec = G.sprintRecords([
  {date_str: '2026-12-01', started: 1, exercises: [{name: 'Sprints', done: [dl, iv]}]},
  {date_str: '2026-12-05', started: 2, exercises: [{name: 'Sprints', done: [G.cardioEntry({mode: 'sprint', sk: 'dl', m: 100, sec: 11.8}, 2), G.cardioEntry({mode: 'sprint', sk: 'iv', on: 30, off: 15, rounds: 10, rd: 9, sec: 270}, 2)]}]}
]);
eq(rec.dist.map(x => [x.m, x.sec, x.date]), [[100, 11.8, '2026-12-05']], 'fastest distance record');
eq(rec.protocols.map(x => [x.on, x.off, x.rd]), [[30, 15, 9]], 'interval protocol rounds record');
const one = () => G.cardioEntry({mode: 'sprint', sk: 'iv', on: 20, off: 10, rounds: 0, rd: 1, sec: 20}, 3);
const rec2 = G.sprintRecords([{date_str: '2026-12-10', started: 3, exercises: [{name: 'Treadmill', done: [one(), one(), one(), one(), one(), one(), one(), one(), one(), one(), one(), one()]}]},
  {date_str: '2026-12-11', started: 4, exercises: [{name: 'Treadmill', done: [one(), one()]}]}]);
eq(rec2.protocols.map(x => [x.on, x.off, x.rd, x.date]), [[20, 10, 12, '2026-12-10']], 'per-round entries add up within a session');
eq(G.cardioEntry({mode: 'sprint', sk: 'iv', on: 30, off: 15, rounds: 0, rd: 1, sec: 30}, 1).rounds, 0, 'no round cap is stored as 0');

if (fails) { console.log('SPRINT TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('SPRINT TESTS OK');
