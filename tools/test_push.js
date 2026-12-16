#!/usr/bin/env node
/* Browser rest-alert push (Push in PWA via the Friends server): push.js (support checks, VAPID key bytes,
 * subscribe/unsubscribe/refresh, the server sync payloads, the RestAlarm backend), restalarm.js with a push
 * backend (schedule/cancel when in the background, nothing while visible or finished), and the wiring in
 * index.html / sw-public.js / build.sh.
 *
 *   GYM_SRC=/path/to/static/gym node tools/test_push.js     -> "PUSH TESTS OK"
 */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(f, 'utf8');

function baseWin(extra) {
  const win = Object.assign({atob: atob, btoa: btoa, Uint8Array: Uint8Array, Promise: Promise, console: console}, extra || {});
  new Function('window', read(path.join(SRC, 'push.js')))(win);
  return win;
}
function mockEnv(pref) {
  const calls = {api: [], set: [], sub: [], unsub: 0};
  const sub = {endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: {p256dh: 'PUBKEY', auth: 'AUTH'},
    toJSON() { return {endpoint: this.endpoint, keys: this.keys}; }, unsubscribe() { calls.unsub++; return Promise.resolve(true); }};
  let current = pref ? sub : null;
  const reg = {pushManager: {
    getSubscription() { return Promise.resolve(current); },
    subscribe(o) { calls.sub.push(o); current = sub; return Promise.resolve(sub); }
  }};
  const win = baseWin({
    GYM_PUBLIC: true, PushManager: function () {}, Notification: {permission: 'granted', requestPermission() { return Promise.resolve('granted'); }},
    navigator: {serviceWorker: {ready: Promise.resolve(reg)}},
    Store: {get(k) { return Promise.resolve(k === 'pushRest' ? pref : null); }, set(k, v) { calls.set.push([k, v]); return Promise.resolve(); }},
    Social: {enabled() { return true; }, joined() { return true; }, api(m, p, b) {
      calls.api.push([m, p, b]);
      if (m === 'GET' && p === '/api/me/push') return Promise.resolve({ok: true, enabled: true, key: 'AQID'});
      return Promise.resolve({ok: true});
    }}
  });
  return {win, calls, sub, reg};
}
const tick = () => new Promise(r => setTimeout(r, 10));

(async function () {
  // ---- 1. supported()
  assert.strictEqual(baseWin({GYM_PUBLIC: true, GymBridge: {}, PushManager: function () {}, navigator: {serviceWorker: {}}, Notification: {}}).Push.supported(), false, 'the Android shell uses its native alarm, not push');
  assert.strictEqual(baseWin({GYM_PUBLIC: false, PushManager: function () {}, navigator: {serviceWorker: {}}, Notification: {}, Social: {enabled: () => true}}).Push.supported(), false, 'only the public PWA build');
  assert.strictEqual(baseWin({GYM_PUBLIC: true, PushManager: function () {}, navigator: {serviceWorker: {}}, Notification: {}, Social: {enabled: () => false}}).Push.supported(), false, 'needs Friends configured');
  assert.strictEqual(baseWin({GYM_PUBLIC: true, PushManager: function () {}, navigator: {serviceWorker: {}}, Notification: {}, Social: {enabled: () => true}}).Push.supported(), true, 'modern browser with Friends');
  assert.strictEqual(baseWin({GYM_PUBLIC: true, navigator: {serviceWorker: {}}, Notification: {}, Social: {enabled: () => true}}).Push.supported(), false, 'no PushManager -> no push');

  // ---- 2. key bytes + subscription json
  const w0 = baseWin();
  assert.deepStrictEqual(Array.from(w0.Push.keyBytes('AQID')), [1, 2, 3], 'base64url VAPID key -> bytes');
  assert.deepStrictEqual(Array.from(w0.Push.keyBytes('-_8')), [0xfb, 0xff], 'base64url - and _ decode');
  const raw = w0.Push.subscriptionJson({endpoint: 'e', keys: {p256dh: 'p', auth: 'a'}});
  assert.deepStrictEqual(raw, {endpoint: 'e', keys: {p256dh: 'p', auth: 'a'}}, 'raw subscription -> json');
  assert.strictEqual(w0.Push.isOn(), false, 'off by default');

  // ---- 3. pref off: init does nothing; backend is null
  const envA = mockEnv(false);
  assert.strictEqual(await envA.win.Push.init(), false);
  assert.strictEqual(envA.win.Push.backend(), null);
  assert.strictEqual(envA.calls.api.length, 0);

  // ---- 4. pref on: init refreshes the existing subscription and language on the server
  const env = mockEnv(true), P = env.win.Push;
  assert.strictEqual(await P.init(), true);
  assert.deepStrictEqual(env.calls.api.map(c => [c[0], c[1]]), [['GET', '/api/me/push'], ['POST', '/api/me/push']], 'init asks for the key and re-sends the subscription');
  assert.deepStrictEqual(env.calls.api[1][2].subscription, {endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: {p256dh: 'PUBKEY', auth: 'AUTH'}}, 'subscription payload shape');
  assert.strictEqual(P.isOn(), true);
  // the backend for RestAlarm: schedule -> /api/me/rest once per change, cancel -> until 0
  const bk = P.backend();
  assert.ok(bk && typeof bk.schedule === 'function');
  bk.schedule(1700000100000, 'Panca piana · 80 kg × 5'); bk.schedule(1700000100000, 'Panca piana · 80 kg × 5');
  await tick();
  const rests = env.calls.api.filter(c => c[1] === '/api/me/rest');
  assert.deepStrictEqual(rests, [['POST', '/api/me/rest', {until: 1700000100000, next: 'Panca piana · 80 kg × 5'}]], 'one schedule request; duplicates ignored');
  bk.schedule(1700000200000, 'Panca piana · 80 kg × 5'); await tick();
  bk.cancel(); await tick();
  assert.deepStrictEqual(env.calls.api.filter(c => c[1] === '/api/me/rest').map(c => c[2].until), [1700000100000, 1700000200000, 0], 'changed rest re-scheduled, cancel sends 0');
  // disable: server DELETE + browser unsubscribe + pref off
  assert.strictEqual(await P.disable(), true);
  const del = env.calls.api.find(c => c[0] === 'DELETE');
  assert.ok(del && del[1] === '/api/me/push' && del[2].endpoint === env.sub.endpoint, 'unsubscribe tells the server which endpoint');
  assert.strictEqual(env.calls.unsub, 1, 'browser subscription unsubscribed');
  assert.deepStrictEqual(env.calls.set[env.calls.set.length - 1], ['pushRest', false], 'preference off');
  assert.strictEqual(P.isOn(), false);
  assert.strictEqual(P.backend(), null);

  // ---- 5. fresh browser (no subscription): enable() subscribes with the server's VAPID key
  const envB = mockEnv(false), PB = envB.win.Push;
  assert.strictEqual(await PB.enable(), true);
  assert.strictEqual(envB.calls.sub.length, 1, 'pushManager.subscribe called');
  assert.strictEqual(envB.calls.sub[0].userVisibleOnly, true);
  assert.deepStrictEqual(Array.from(envB.calls.sub[0].applicationServerKey), [1, 2, 3], 'applicationServerKey = decoded VAPID public key');
  assert.deepStrictEqual(envB.calls.set.pop(), ['pushRest', true], 'preference saved on');
  assert.strictEqual(PB.isOn(), true);
  // ---- 6. permission denied / need to join
  const envD = mockEnv(false); envD.win.Notification.permission = 'denied';
  const toasts = []; envD.win.toast = m => toasts.push(m);
  assert.strictEqual(await envD.win.Push.enable(), false);
  assert.strictEqual(toasts[0], 'push.denied');
  const envN = mockEnv(false); envN.win.Social.joined = () => false; const t2 = []; envN.win.toast = m => t2.push(m);
  assert.strictEqual(await envN.win.Push.enable(), false);
  assert.strictEqual(t2[0], 'push.needFriends', 'rest push needs a Friends account');
  // ---- 7. pref on but not joined: stays off for this session, no subscribe call
  const envC = mockEnv(true); envC.win.Social.joined = () => false;
  assert.strictEqual(await envC.win.Push.init(), false);
  assert.strictEqual(envC.win.Push.isOn(), false);
  assert.strictEqual(envC.calls.api.length, 0);

  // ---- 8. RestAlarm with a push backend: background only, once per change, cancel on visible/finished
  const rwin = {};
  new Function('window', read(path.join(SRC, 'restalarm.js')))(rwin);
  const R = rwin.RestAlarm, NOW = 1765000000000;
  const pcalls = [];
  const pushB = {schedule(u, n) { pcalls.push(['schedule', u, n]); }, cancel() { pcalls.push(['cancel']); }};
  const live = until => ({finished: false, rest_until: until, exercises: []});
  const o = extra => Object.assign({now: NOW, push: pushB, pushNext: 'Panca piana · 80 kg × 5'}, extra || {});
  assert.strictEqual(R.sync(live(NOW + 60000), o({foreground: true})), 'none', 'visible: no server push (in-page buzz only)');
  assert.strictEqual(R.sync(live(NOW + 60000), o()), 'alarm', 'hidden: schedule push');
  assert.strictEqual(R.sync(live(NOW + 60000), o()), 'none', 'unchanged rest: no second request');
  assert.strictEqual(R.sync(live(NOW + 60000), o({foreground: true})), 'cancel', 'back in the app: cancel the pending push');
  assert.deepStrictEqual(pcalls, [['schedule', NOW + 60000, 'Panca piana · 80 kg × 5'], ['cancel']], 'schedule then cancel use the backend');
  pcalls.length = 0;
  R.sync(live(NOW + 90000), o()); R.cancel();
  assert.deepStrictEqual(pcalls, [['schedule', NOW + 90000, 'Panca piana · 80 kg × 5'], ['cancel']], 'cancel() without options remembers the backend');
  R.reset();
  pcalls.length = 0;
  R.sync(live(NOW + 30000), o()); R.sync(live(null), o());
  assert.deepStrictEqual(pcalls, [['schedule', NOW + 30000, 'Panca piana · 80 kg × 5'], ['cancel']], 'skip / finish cancels the pending push');
  assert.strictEqual(R.sync(live(NOW + 1000), {now: NOW, push: null}), 'none', 'no bridge and no push: nothing (plain browser, push off)');

  // ---- 9. wiring: index.html, sw-public.js, build.sh
  const idx = read(path.join(SRC, 'index.html'));
  assert.ok(idx.indexOf('<script src="restalarm.js"></script>\n<script src="push.js"></script>') > 0, 'index.html loads push.js after restalarm.js');
  assert.ok(/push: window\.Push \? Push\.backend\(\) : null/.test(idx), 'syncRestAlarm passes the push backend');
  assert.ok(/pushNext: pushNextText\(\)/.test(idx), 'syncRestAlarm passes the localized push body');
  assert.ok(/choiceRow\('pushrest'/.test(idx) && /wireChoiceRow\('pushrest'/.test(idx), 'Settings has the browser rest alert On/Off choice');
  assert.ok(/Push\.enable\(\)/.test(idx) && /Push\.disable\(\)/.test(idx), 'Settings wires enable/disable');
  assert.ok(/Promise\.resolve\(Social\.init\(\)\)\.then\(function \(\) \{ if \(window\.Push\) Push\.init\(\)/.test(idx), 'Push.init runs after Friends is ready');
  const sw = read(path.join(SRC, 'sw-public.js'));
  assert.ok(sw.indexOf("'push.js'") > 0, 'the public service worker caches push.js');
  assert.ok(sw.indexOf("addEventListener('push'") > 0 && /showNotification\(/.test(sw), 'sw-public.js shows a notification on push');
  assert.ok(sw.indexOf("addEventListener('notificationclick'") > 0 && /openWindow/.test(sw), 'tapping the notification opens/focuses the app');
  assert.ok(read(path.join(ROOT, 'tools/build.sh')).indexOf('push.js') > 0, 'build.sh ships push.js');
  const en = JSON.parse(read(path.join(SRC, 'lang/en.json'))), it = JSON.parse(read(path.join(SRC, 'lang/it.json')));
  ['push.setting', 'push.settingSub', 'push.on', 'push.off', 'push.denied', 'push.needFriends', 'push.fail', 'push.rest.title', 'push.rest.body', 'push.offLabel'].forEach(k => {
    assert.ok(en[k] && it[k], 'translated: ' + k);
  });
  assert.ok(/Rest alert in this browser/.test(en['help.workout.6']) && /Avviso di fine recupero nel browser/.test(it['help.workout.6']), 'Help explains the browser rest alert');

  console.log('PUSH TESTS OK');
})().catch(function (e) { console.error(e && e.stack || e); process.exit(1); });
