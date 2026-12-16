/* Rest-timer alert in the background (phase F; Android app only, honest fallback in a browser).
 *
 * The in-page timer (tickRest in index.html) needs the page to be visible: a browser freezes a background
 * tab and iOS has no scheduled notifications, so the buzz can miss while the screen is off. The Android app
 * can do it properly: GymBridge.restAlarm(untilMs, next) shows an ongoing countdown notification and sets an
 * exact alarm that heads-up + vibrates on time; GymBridge.restCancel() takes both away.
 *
 * One place decides, so the alert never disagrees with the rest timer: index.html calls RestAlarm.sync(live)
 * wherever the live workout is re-rendered (log, +30 s, skip, undo, finish, discard, an op from the watch).
 * This file never touches the DOM and never reads the store, so it can be unit tested with a mock bridge.
 *
 * Rules:
 *  - nothing to alert for when there is no rest in the future (finished, discarded, skipped, expired);
 *  - the page being visible wins: the in-page buzz/beep already fired/fires, so the native alarm is cancelled
 *    (that is the "no double alert" rule; going to the background again re-arms it);
 *  - the setting "Off when a watch is connected" keeps the phone quiet while the watch is running the
 *    workout: the watch buzzes by itself (wear/.../GymService.kt restDone);
 *  - only a changed rest (or a changed "next up") reaches the bridge, so re-renders are free.
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';

var lastUntil = 0, lastNext = '';
var lastPushKey = '', lastPushB = null;   // the Web Push backend (push.js): schedule/cancel the server reminder

/* How fresh a watch reading has to be to count as "the watch is running this workout": the watch sends
 * a heart rate every 15 s while a session is live (GymService.onSensorChanged). */
var WATCH_RECENT = 120000;

function bridge(o) { return o && o.bridge !== undefined ? o.bridge : (g.GymBridge || null); }

/** The app can take a rest alert (a browser, or an APK from before phase F, cannot). */
function available(b) { return !!(b && typeof b.restAlarm === 'function'); }

/** The rest that still matters: a live, unfinished workout with a rest end in the future. */
function untilOf(live, now) {
  var u = live && !live.finished ? Number(live.rest_until) || 0 : 0;
  return u > now ? u : 0;
}

/** The setting says "off when the watch is connected" and the watch has reported in recently. */
function watchMuted(o, now) {
  var seen = Number(o && o.watchSeenAt) || 0;
  return !!(o && o.mode === 'watch') && seen > 0 && now - seen < WATCH_RECENT;
}

/**
 * Bring the native rest alert in line with the live workout.
 * o = {now, foreground, mode: 'on'|'watch', watchSeenAt, next, bridge}
 * Returns 'alarm' (armed/changed), 'cancel' (taken away) or 'none' (nothing to do).
 */
function sync(live, o) {
  o = o || {};
  var B = bridge(o), P = o.push && typeof o.push.schedule === 'function' ? o.push : null;
  if (!available(B) && !P) return 'none';
  var now = o.now || Date.now();
  var until = untilOf(live, now);
  if (until && (o.foreground || watchMuted(o, now))) until = 0;   // in-page buzz, or the watch's own buzz
  if (available(B)) {
    if (!until) {
      if (!lastUntil) return 'none';
      lastUntil = 0; lastNext = '';
      try { B.restCancel(); } catch (e) {}
      return 'cancel';
    }
    var next = String(o.next == null ? '' : o.next);
    if (until === lastUntil && next === lastNext) return 'none';     // unchanged: leave the notification alone
    lastUntil = until; lastNext = next;
    try { B.restAlarm(until, next); } catch (e) {}
    return 'alarm';
  }
  /* browser + Friends push (no native bridge): ask the server to push at the rest end while in the background */
  if (!P) return 'none';
  lastPushB = P;
  if (!until) {
    if (!lastPushKey) return 'none';
    lastPushKey = '';
    try { P.cancel(); } catch (e) {}
    return 'cancel';
  }
  var pnext = String(o.pushNext == null ? '' : o.pushNext);
  var pk = until + '|' + pnext;
  if (pk === lastPushKey) return 'none';
  lastPushKey = pk;
  try { P.schedule(until, pnext); } catch (e) {}
  return 'alarm';
}

/** Take the native alert away and forget it (page became visible, or the workout ended). */
function cancel(o) {
  lastUntil = 0; lastNext = '';
  var B = bridge(o), done = false;
  if (available(B)) { try { B.restCancel(); done = true; } catch (e) {} }
  var P = (o && o.push) || lastPushB;
  if (lastPushKey && P && typeof P.cancel === 'function') { try { P.cancel(); done = true; } catch (e) {} }
  lastPushKey = '';
  return done;
}

/** Forget what was armed without talking to the app (tests, and after a reload). */
function reset() { lastUntil = 0; lastNext = ''; lastPushKey = ''; lastPushB = null; }

g.RestAlarm = {
  sync: sync,
  cancel: cancel,
  reset: reset,
  untilOf: untilOf,
  available: function (o) { return available(bridge(o)); },
  state: function () { return {until: lastUntil, next: lastNext}; },
  pushState: function () { return lastPushKey; },
  WATCH_RECENT: WATCH_RECENT
};
})(window);
