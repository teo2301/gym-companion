#!/usr/bin/env node
/* Unit tests for the background rest alert (phase F): restalarm.js + the wiring in index.html and the
 * Android app it talks to. No dependencies, no browser, no gradle.
 *
 *   node tools/test_rest.js                       -> "REST TESTS OK" or a list of failures
 *   GYM_SRC=/path/to/static/gym node tools/test_rest.js
 *
 * The interesting logic is a diff against the app's GymBridge: arm once per rest, re-arm only when the rest
 * (or the "next up" line) changes, cancel on skip / finish / visible / watch-running. The clock is passed in,
 * so nothing here depends on today's date.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.join(__dirname, '..');
const ANDROID = path.join(ROOT, 'android/app/src');
const code = fs.readFileSync(path.join(SRC, 'restalarm.js'), 'utf8');
const win = {};
new Function('window', code)(win);            // restalarm.js ends with (function (g) {...})(window)
const R = win.RestAlarm;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('FAIL ' + msg); } }
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails++; console.log('FAIL ' + msg + '\n     got  ' + a + '\n     want ' + b); }
}
function read(f) { return fs.readFileSync(f, 'utf8'); }
function has(file, needle, msg) { ok(read(file).indexOf(needle) >= 0, msg + ' (' + path.basename(file) + ': ' + JSON.stringify(needle) + ')'); }

/* ---------- fixtures ---------- */
const NOW = 1_765_000_000_000;                                  // fixed: Tue 9 Dec 2025, 00:26 UTC-ish (any instant works)
const NEXT = 'Squat (Barbell) · 100 kg × 5';

function live(until, extra) {
  return Object.assign({finished: false, rest_until: until, current: 0,
    exercises: [{name: 'Squat (Barbell)', done: [], target: [{w: 100, r: 5}]}]}, extra || {});
}
function mockBridge(fail) {
  const calls = [];
  return {
    calls,
    restAlarm: function (u, n) { if (fail) throw new Error('boom'); calls.push(['alarm', u, n]); return true; },
    restCancel: function () { if (fail) throw new Error('boom'); calls.push(['cancel']); }
  };
}
/* one sync with the boring options filled in */
function sync(bridge, state, o) {
  return R.sync(state, Object.assign({now: NOW, next: NEXT, bridge: bridge}, o || {}));
}
const trace = [];
function step(label, got) { trace.push(label + ' -> ' + got); return got; }

/* ---------- 1. the rest value itself ---------- */
eq(R.untilOf(live(NOW + 60000), NOW), NOW + 60000, 'a rest in the future matters');
eq(R.untilOf(live(NOW - 1), NOW), 0, 'an expired rest does not');
eq(R.untilOf(live(NOW + 60000, {finished: true}), NOW), 0, 'a finished workout does not');
eq(R.untilOf(null, NOW), 0, 'no live workout does not');
eq(R.untilOf({rest_until: 'abc'}, NOW), 0, 'junk rest_until does not');

/* ---------- 2. a browser, or an APK from before phase F: nothing happens ---------- */
R.reset();
eq(sync(null, live(NOW + 60000)), 'none', 'no bridge (browser) -> no calls');
eq(sync({}, live(NOW + 60000)), 'none', 'a bridge without restAlarm (old APK) -> no calls');
eq(R.available({bridge: {}}), false, 'available() is false without restAlarm');
eq(R.available({bridge: {restAlarm: function () {}}}), true, 'available() is true with restAlarm');

/* ---------- 3. start, +30 s, skip, undo, finish (the acceptance sequence) ---------- */
R.reset();
let b = mockBridge();
step('start', sync(b, live(NOW + 90000)));
step('same rest again', sync(b, live(NOW + 90000)));
step('+30 s', sync(b, live(NOW + 120000)));
step('same rest again', sync(b, live(NOW + 120000)));
step('undo +30 s', sync(b, live(NOW + 90000)));
step('skip', sync(b, live(null)));
step('skip again', sync(b, live(null)));
eq(b.calls, [['alarm', NOW + 90000, NEXT], ['alarm', NOW + 120000, NEXT], ['alarm', NOW + 90000, NEXT], ['cancel']],
  'start -> +30 -> undo -> skip reaches the bridge once per change');

/* ---------- 4. a finished or discarded workout takes the alert away ---------- */
R.reset();
b = mockBridge();
sync(b, live(NOW + 60000));
step('finish', sync(b, live(NOW + 60000, {finished: true})));
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['cancel']], 'finishing cancels the pending alert');
R.reset();
b = mockBridge();
sync(b, live(NOW + 60000));
step('discard (no live workout)', sync(b, null));
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['cancel']], 'discarding cancels the pending alert');

/* ---------- 5. the page being visible wins (no double alert) ---------- */
R.reset();
b = mockBridge();
step('rest starts while hidden', sync(b, live(NOW + 60000), {foreground: false}));
step('same while visible', sync(b, live(NOW + 60000), {foreground: true}));
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['cancel']], 'going to the foreground cancels the phone alert');
step('back to the background', sync(b, live(NOW + 60000), {foreground: false}));
eq(b.calls.length, 3, 'going back to the background arms it again');
R.reset();
b = mockBridge();
eq(sync(b, live(NOW + 60000), {foreground: true}), 'none', 'a rest started in the foreground never arms (the page buzzes)');
eq(b.calls, [], 'no calls while visible');

/* ---------- 6. "Off when a watch is connected" ---------- */
R.reset();
b = mockBridge();
eq(sync(b, live(NOW + 60000), {mode: 'watch', watchSeenAt: NOW - 10000}), 'none', 'watch seen 10 s ago -> phone stays quiet');
eq(b.calls, [], 'the watch buzzes by itself');
eq(sync(b, live(NOW + 60000), {mode: 'watch', watchSeenAt: NOW - R.WATCH_RECENT - 1}), 'alarm', 'watch quiet for > 2 min -> the phone takes over');
R.reset();
b = mockBridge();
eq(sync(b, live(NOW + 60000), {mode: 'on', watchSeenAt: NOW - 1000}), 'alarm', 'the setting "On" ignores the watch');
R.reset();
b = mockBridge();
sync(b, live(NOW + 60000), {mode: 'on'});
eq(sync(b, live(NOW + 60000), {mode: 'watch', watchSeenAt: NOW - 1000}), 'cancel', 'switching to "Off with watch" mid-rest cancels');
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['cancel']], 'one alarm, then one cancel');

/* ---------- 7. the "next up" line updates without restarting the rest ---------- */
R.reset();
b = mockBridge();
sync(b, live(NOW + 60000), {next: NEXT});
eq(sync(b, live(NOW + 60000), {next: 'Bench Press (Barbell) · 80 kg × 8'}), 'alarm', 'a new next-up line is re-sent');
eq(sync(b, live(NOW + 60000), {next: 'Bench Press (Barbell) · 80 kg × 8'}), 'none', 'the same line is not');
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['alarm', NOW + 60000, 'Bench Press (Barbell) · 80 kg × 8']], 'two alarms, same rest');
R.reset();
b = mockBridge();
eq(sync(b, live(NOW + 60000), {next: null}), 'alarm', 'a missing next-up line is allowed');
eq(b.calls, [['alarm', NOW + 60000, '']], 'and becomes an empty string');

/* ---------- 8. cancel() and a throwing bridge ---------- */
R.reset();
b = mockBridge();
sync(b, live(NOW + 60000));
eq(R.cancel({bridge: b}), true, 'cancel() reaches the app');
eq(b.calls, [['alarm', NOW + 60000, NEXT], ['cancel']], 'cancel() sends restCancel');
eq(sync(b, live(NOW + 60000)), 'alarm', 'and forgets it, so the same rest arms again');
eq(R.cancel({bridge: null}), false, 'cancel() without a bridge is a no-op');
eq(R.cancel(), false, 'cancel() without window.GymBridge is a no-op');
R.reset();
eq(sync(mockBridge(true), live(NOW + 60000)), 'alarm', 'a throwing bridge does not break the caller');
eq(sync(mockBridge(true), live(null)), 'cancel', 'a throwing cancel does not break the caller either');

/* ---------- 9. state() and the window default ---------- */
R.reset();
eq(R.state(), {until: 0, next: ''}, 'nothing armed to start with');
b = mockBridge();
sync(b, live(NOW + 60000));
eq(R.state(), {until: NOW + 60000, next: NEXT}, 'state() mirrors what was armed');
R.reset();
eq(R.state(), {until: 0, next: ''}, 'reset() forgets it');
win.GymBridge = {restAlarm: function () {}, restCancel: function () {}};
eq(sync(null, live(NOW + 60000), {bridge: undefined}), 'alarm', 'window.GymBridge is the default bridge');
delete win.GymBridge;

/* ---------- 10. the app wiring (index.html, build lists, Android sources) ---------- */
const INDEX = path.join(SRC, 'index.html');
has(INDEX, '<script src="restalarm.js"></script>', 'index.html loads restalarm.js');
has(INDEX, 'function syncRestAlarm()', 'index.html has the one hook');
ok(/function render\(\) \{[\s\S]{0,300}syncRestAlarm\(\)/.test(read(INDEX)), 'render() syncs the alert (log, +30, skip, undo, finish all re-render)');
ok(/visibilitychange[\s\S]{0,300}syncRestAlarm\(\);/.test(read(INDEX)), 'going to the background arms it');
ok(/visibilitychange[\s\S]{0,300}RestAlarm\.cancel\(\)/.test(read(INDEX)), 'coming back to the foreground cancels it');
ok(/buzz\(\[200, 100, 200, 100, 400\]\); beep\(\); \}\s*\n\s*hideRest\(\); syncRestAlarm\(\);/.test(read(INDEX)),
  'the in-page buzz hand-off also clears the phone alarm (no double alert)');
has(INDEX, "choiceRow('restAlert', trh('settings.restAlert'),", 'the Settings row exists');
has(INDEX, "Store.set('restAlert', restAlertMode)", 'the setting is saved on the phone');
has(INDEX, "mode: restAlertMode", 'the hook reads the setting');
has(INDEX, 'loadRestAlert();', 'the setting is loaded at boot');
has(path.join(SRC, 'lang', 'en.json'), 'Phone alert when rest ends', 'the Help screen explains the setting');   // Help text lives in lang/
has(path.join(SRC, 'watchlink.js'), 'lastSeen: function () { return seen; }', 'watchlink.js says when the watch was last seen');
has(path.join(SRC, 'gymstore.js'), "restAlert: 'gymRestAlert'", 'the setting has a stable localStorage key');

has(path.join(ROOT, 'tools/build.sh'), 'restalarm.js', 'build.sh ships restalarm.js');
has(path.join(SRC, 'sw-public.js'), "'restalarm.js'", 'the public service worker caches restalarm.js');

const MANIFEST = path.join(ANDROID, 'main/AndroidManifest.xml');
has(MANIFEST, 'android.permission.POST_NOTIFICATIONS', 'manifest: notification permission (asked on Android 13+)');
has(MANIFEST, 'android.permission.USE_EXACT_ALARM', 'manifest: exact alarm permission');
has(MANIFEST, '<receiver android:name=".RestAlarmReceiver"', 'manifest: the rest-over receiver');
const ACTIVITY = path.join(ANDROID, 'main/kotlin/io/github/teo2301/gymcompanion/MainActivity.kt');
has(ACTIVITY, 'fun restAlarm(untilMs: Long, next: String): Boolean', 'GymBridge.restAlarm(untilMs, next)');
has(ACTIVITY, 'fun restCancel()', 'GymBridge.restCancel()');
has(ACTIVITY, 'notifyPermission', 'the notification permission is asked from the app');
const ALERT = path.join(ANDROID, 'main/kotlin/io/github/teo2301/gymcompanion/RestAlert.kt');
has(ALERT, 'NotificationManager.IMPORTANCE_HIGH', 'the "Rest timer" channel is high importance (heads-up)');
has(ALERT, 'enableVibration(true)', 'the channel vibrates');
has(ALERT, 'IMPORTANCE_LOW', 'the countdown gets its own quiet channel (Android 8+ only lets the channel be silent)');
has(ALERT, 'Notification.Builder(ctx, CHANNEL_COUNTDOWN)', 'the countdown is posted on that quiet channel');
has(ALERT, 'setChronometerCountDown(true)', 'the countdown counts down');
has(ALERT, 'setUsesChronometer(true)', 'the countdown is a chronometer');
has(ALERT, 'setExactAndAllowWhileIdle', 'the alarm is exact (and allowed while idle)');
has(ALERT, 'class RestAlarmReceiver : BroadcastReceiver()', 'the receiver class exists');
has(ALERT, 'ACTION_DONE', 'the receiver only answers its own action');
has(ALERT, '"Rest timer"', 'the channel is called "Rest timer"');
const PURE = path.join(ANDROID, 'main/kotlin/io/github/teo2301/gymcompanion/RestAlarm.kt');
has(PURE, 'MIN_LEAD_MS', 'RestAlarm.kt holds the alarm-time maths');
ok(!/^import android\./m.test(read(PURE)), 'RestAlarm.kt stays free of Android imports (so the JVM test can run)');
const KTEST = path.join(ANDROID, 'test/kotlin/io/github/teo2301/gymcompanion/RestAlarmTest.kt');
ok(fs.existsSync(KTEST), 'a Kotlin unit test exists (RestAlarmTest)');
has(KTEST, 'class RestAlarmTest', 'the Kotlin test is a JUnit class');

/* ---------- report ---------- */
console.log('rest alert trace:');
trace.forEach(function (t) { console.log('  ' + t); });
console.log('bridge calls for start -> +30 -> undo -> skip:');
console.log('  ' + JSON.stringify([['alarm', NOW + 90000, NEXT], ['alarm', NOW + 120000, NEXT], ['alarm', NOW + 90000, NEXT], ['cancel']]));
console.log('gradle was not run (overnight rules): RestAlarmTest.kt is written for the app\'s JVM test task, not executed here.');
if (fails) { console.log('\n' + fails + ' FAILED'); process.exit(1); }
console.log('REST TESTS OK');
