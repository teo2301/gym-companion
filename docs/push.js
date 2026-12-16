/* Rest reminder push in the browser (PWA; phase 2, feature "rest push").
 *
 * The in-page timer and the Android app's own countdown stay as they are. This adds an opt-in push: the page
 * tells the Friends server when the rest ends (/api/me/rest) just before it goes to the background, and the
 * server sends a Web Push ("Rest over" / "Recupero finito") at that moment through the service worker
 * (sw-public.js), so the alert arrives with the tab closed or the phone locked. Needs a Friends account (the
 * server stores the browser's push subscription behind /api/me/push); off by default and never in the Android
 * shell (window.GymBridge), which has its own alarm.
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';

var PREF = 'pushRest';                 // Store key: true when this browser was opted in
var on = false, supportedFlag = false, busy = false, lastSent = '';

function T(k, v) { return g.I18n ? g.I18n.t(k, v) : k; }
function toast(m) { if (g.toast) g.toast(m); }
function toastOk(m) { if (g.toastOk) g.toastOk(m); }
function Store() { return g.Store || null; }
function Social() { return g.Social || null; }
function api(method, path, body) { return Social().api(method, path, body); }

/** True when this build can use Web Push: the public browser app (not the Android shell, whose native alarm
 *  handles rest), a browser with service worker + Push API + notifications, and Friends configured. */
function supported() {
  var nav = g.navigator || {};
  if (g.GymBridge) return false;
  if (!g.GYM_PUBLIC) return false;
  var S = Social();
  return !!(S && S.enabled && S.enabled() && typeof g.PushManager === 'function' && nav.serviceWorker &&
    'Notification' in g && typeof g.Notification !== 'undefined');
}

function keyBytes(b64) {
  var pad = new Array(((4 - b64.length % 4) % 4) + 1).join('=');
  var s = g.atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(s.length), i;
  for (i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function serverKey() {
  return api('GET', '/api/me/push').then(function (j) {
    if (!j || !j.enabled || !j.key) throw new Error('push not enabled');
    return j.key;
  });
}
function subscriptionJson(s) {
  var j = s && s.toJSON ? s.toJSON() : (s || {});
  return {endpoint: j.endpoint || s.endpoint, keys: {p256dh: (j.keys && j.keys.p256dh) || (s.keys && s.keys.p256dh), auth: (j.keys && j.keys.auth) || (s.keys && s.keys.auth)}};
}
function registerPush(key) {
  var nav = g.navigator;
  return nav.serviceWorker.ready.then(function (reg) {
    if (!reg.pushManager) throw new Error('no push manager');
    return reg.pushManager.getSubscription().then(function (s) {
      if (s) return s;
      return reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(key)});
    });
  });
}
function sendSubscription(sub) {
  return api('POST', '/api/me/push', {subscription: subscriptionJson(sub), lang: (g.I18n ? g.I18n.lang() : 'en')});
}
/** Subscribe (or refresh the saved subscription/language) and turn the preference on. */
function enable() {
  if (busy) return Promise.resolve(false);
  if (!supported()) return Promise.resolve(false);
  var S = Social();
  if (!S.joined || !S.joined()) { toast(T('push.needFriends')); return Promise.resolve(false); }
  if (g.Notification.permission === 'denied') { toast(T('push.denied')); return Promise.resolve(false); }
  busy = true;
  var perm = g.Notification.permission === 'granted' ? Promise.resolve('granted') : Promise.resolve(g.Notification.requestPermission());
  return perm.then(function (p) {
    if (p !== 'granted') { toast(T('push.denied')); return false; }
    return serverKey().then(registerPush).then(function (sub) {
      return sendSubscription(sub).then(function () {
        on = true; lastSent = '';
        return Store().set(PREF, true).then(function () { toastOk(T('push.on')); return true; }, function () { return true; });
      });
    });
  }).catch(function () { toast(T('push.fail')); return false; }).then(function (r) { busy = false; return r; });
}
/** Unsubscribe this browser and forget the preference. */
function disable() {
  if (busy) return Promise.resolve(false);
  busy = true;
  var nav = g.navigator, chain = Promise.resolve(null);
  if (nav && nav.serviceWorker && nav.serviceWorker.ready) {
    chain = nav.serviceWorker.ready.then(function (reg) { return reg.pushManager ? reg.pushManager.getSubscription() : null; }).catch(function () { return null; });
  }
  return chain.then(function (sub) {
    var job = sub ? api('DELETE', '/api/me/push', {endpoint: sub.endpoint}).catch(function () {}) : Promise.resolve();
    return job.then(function () { return sub ? sub.unsubscribe().catch(function () {}) : null; });
  }).then(function () { return Store().set(PREF, false); }).then(function () {
    on = false; lastSent = '';
    toastOk(T('push.off'));
    busy = false; return true;
  }, function () { busy = false; return false; });
}

/** Called once at boot (after Social.init) and when the app comes back: keep the server subscription fresh. */
function init() {
  var S = Store();
  supportedFlag = supported();
  if (!S || !S.get) return Promise.resolve(false);
  return S.get(PREF).then(function (v) {
    on = v === true;
    if (!on) return false;
    if (!supported()) { on = false; return false; }          // e.g. opened in the Android shell or no Friends
    if (g.Notification && g.Notification.permission !== 'granted') { on = false; return S.set(PREF, false); }
    if (!Social().joined || !Social().joined()) { on = false; return false; }  // pref stays; subscribed once they join and reopen
    return serverKey().then(registerPush).then(function (sub) { return sendSubscription(sub); }).then(function () { return true; }, function () { on = false; return false; });
  }).catch(function () { return false; });
}

/** RestAlarm backend (restalarm.js): schedule/cancel the server push for a rest end. Called only while the
 *  page is in the background (foreground buzz is the in-page timer's job). */
function sendRest(until, next) {
  if (!on || !supported()) return;
  var S = Social();
  if (!S || !S.joined || !S.joined()) return;
  var key = (until || 0) + '|' + (next || '');
  if (key === lastSent) return;
  lastSent = key;
  api('POST', '/api/me/rest', {until: until || 0, next: next || ''}).catch(function () { lastSent = ''; });
}
function backend() {
  if (!on || !supported()) return null;
  return {
    schedule: function (until, next) { sendRest(until, next); },
    cancel: function () { sendRest(0, ''); }
  };
}
function hasPush() { return on && supported(); }

g.Push = {
  supported: supported, init: init, enable: enable, disable: disable, isOn: function () { return on; },
  backend: backend, hasPush: hasPush, sendRest: sendRest, subscriptionJson: subscriptionJson, keyBytes: keyBytes,
  reset: function () { on = false; lastSent = ''; }
};
})(typeof window !== 'undefined' ? window : this);
