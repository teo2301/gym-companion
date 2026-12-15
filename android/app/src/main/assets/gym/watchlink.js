/* Watch link (Android app only): the phone side of the Wear OS Data Layer protocol (WATCH_LINK_SPEC.md).
 *
 * The watch queues actions as Data Layer items. The native app (WearListener) validates them and parks them in a
 * small queue file; this script drains that queue into whatever store the page uses (the on-device store for
 * everybody, the owner's server store for the owner), acknowledges them, then publishes the current live workout
 * and plan back to the watch. JavaScript cannot reach the Data Layer itself, so it goes through
 * window.GymWatchNative (added to the WebView by the Android app; absent in browsers, so this file is then inert).
 *
 * Only the plan, the live session, the level and the character pictures (as drawn, so body type, hairstyle and
 * skin tone are visible on the watch) are ever published. Nothing else about sex, cycle, height, weight, photos
 * or friends goes to the watch.
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';
var N = g.GymWatchNative;
if (!N) return;

var running = false, again = false, quiet = false, timer = null, retry = null, attached = null;
var lastLive = '', lastPlan = '', lastAvatar = '';
var seen = 0;                  // when the watch last sent anything (phase F: "is the watch running this workout?")
var MAX_ITEM = 90000;          // a Data Layer item is limited to 100 KB

function parse(s, d) { try { return JSON.parse(s); } catch (e) { return d; } }
function S() { return g.Store || null; }

function byTime(a, b) {
  var d = (a.t || 0) - (b.t || 0);
  return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/* routine exercises are the bulk of the plan: keep only what the watch screens use, and shrink further if needed */
function slimRoutines(list, level) {
  return (list || []).slice(0, level >= 2 ? 8 : 20).map(function (r) {
    return {name: r.name, count: r.count, last_date: r.last_date, last_volume: r.last_volume, last_minutes: r.last_minutes,
      exercises: (r.exercises || []).map(function (x) {
        var o = {name: x.name, last: x.last, target: x.target, step: x.step, warmup: x.warmup, rest: x.rest, best: x.best, group: x.group};
        if (level < 1) { o.why = x.why; o.note = x.note; o.muscles = x.muscles; o.last_date = x.last_date; }
        return o;
      })};
  });
}

function publishLive(s) {
  return s.live(-1).then(function (st) {
    if (!st) return;
    var out = {version: st.version, session: st.session || null, server_time: st.server_time || Date.now()};
    if (st.summary) out.summary = st.summary;
    var key = JSON.stringify({v: out.version, s: out.session});
    if (key === lastLive) return;
    var str = JSON.stringify(out);
    if (str.length > MAX_ITEM) return;
    lastLive = key;
    N.publishLive(str);
  });
}

/* the phone's current colours, so the watch matches whatever theme / custom colours are picked */
function themeColors() {
  if (!g.getComputedStyle || !g.document) return null;
  var cs = g.getComputedStyle(g.document.documentElement), out = {}, ok = false;
  [['accent', '--volt'], ['text', '--accent-text'], ['bg', '--bg'], ['card', '--card']].forEach(function (k) {
    var v = (cs.getPropertyValue(k[1]) || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) { out[k[0]] = v; ok = true; }
  });
  return ok ? out : null;
}

function publishPlan(s) {
  return Promise.all([s.plan(), s.progress()]).then(function (v) {
    var p = v[0] || {}, q = v[1] || {};
    var weeks = (q.weeks || []).slice(-26).map(function (w) { return {week: w.week, score: w.score, lv: w.lv}; });
    var level = 0, out, str;
    do {
      out = {routines: slimRoutines(p.routines, level), suggested: p.suggested || '', week: p.week || null,
        lifter: p.lifter || q.overall || null, generated: 0, theme: themeColors(),
        /* the watch shows the phone's unit; weights stay kg */ units: g.GymCore && g.GymCore.unit ? g.GymCore.unit() : 'kg', progress: {overall: q.overall || p.lifter || null, weeks: weeks}};
      str = JSON.stringify(out);
      level++;
    } while (str.length > MAX_ITEM && level <= 2);
    if (str.length > MAX_ITEM) return;
    if (str === lastPlan) return;
    lastPlan = str;
    out.generated = Date.now();
    N.publishPlan(JSON.stringify(out));
  });
}

/* The character's five level pictures, re-sent only when body / hairstyle / hair colour / skin tone / clothes change. The saved
   choices are read here (not taken from the page) so the invisible background page sends the right character too. */
var AVATAR_PX = 200, AVATAR_KEY = 'gymWatchAvatar';
function publishAvatar(s) {
  var L = g.Lifter;
  if (!N.publishAvatar || !L || !L.watchImages || !s.get) return Promise.resolve();
  return Promise.all([s.get('skinTone'), s.get('charBody'), s.get('sex'), s.get('charHair'), s.get('charHairColor'),
    s.get('charTop'), s.get('charTopColor'), s.get('charBottom'), s.get('charBottomColor')]).then(function (v) {
    L.setSex(v[2]); L.setBody(v[1]); L.setHair(v[3]); L.setTone(v[0]); if (L.setHairColor) L.setHairColor(v[4]);
    if (L.setTop) L.setTop(v[5], v[6]);
    if (L.setBottom) L.setBottom(v[7], v[8]);
    var key = L.body() + '|' + L.hair() + '|' + L.tone() + '|' + (L.hairColor ? L.hairColor() || '' : '') + '|' +
      (L.top ? L.top().id + '.' + (L.top().colour || '') : '') + '|' + (L.bottom ? L.bottom().id + '.' + (L.bottom().colour || '') : '') +
      '|' + AVATAR_PX;
    var saved = null; try { saved = g.localStorage.getItem(AVATAR_KEY); } catch (e) {}
    if (key === lastAvatar || key === saved) { lastAvatar = key; return; }
    return L.watchImages(AVATAR_PX).then(function (a) {
      var str = JSON.stringify(a);
      if (str.length > MAX_ITEM) return;
      N.publishAvatar(str);
      lastAvatar = key;
      try { g.localStorage.setItem(AVATAR_KEY, key); } catch (e) {}
    });
  }).catch(function (e) { if (g.console) console.error('watch avatar', e); });
}

/* A rating from the watch carries only the number: once it is applied, add the coach tip the phone screen would
   give (same GymCore.coachTip + "more sets coming" rule as rate() in index.html) as a follow-up rate op. */
function tipsFor(s, ops) {
  var rates = ops.filter(function (o) { return o.op === 'rate'; });
  if (!rates.length || !g.GymCore || !g.GymCore.coachTip) return Promise.resolve();
  return s.live(-1).then(function (st) {
    var ses = st && st.session, last = rates[rates.length - 1];
    if (!ses || ses.finished) return;
    var ex = (ses.exercises || [])[last.ex], d = ex && (ex.done || [])[last.i];
    if (!d || d.rpe == null) return;
    var more = last.ex === ses.current && ex.done.length < (ex.target || []).length && last.i === ex.done.length - 1;
    var tip = more ? g.GymCore.coachTip(ex, last.i, d.rpe) : null;
    if (!tip) return;
    return s.op({ops: [{id: last.id + '-tip', op: 'rate', t: last.t, ex: last.ex, i: last.i, rpe: d.rpe, tip: tip.short}]});
  }).catch(function () {});
}

function sync() {
  var s = S();
  if (!s || !s.live) return Promise.resolve();
  // Owner link configured but the server is unreachable: this page fell back to the empty on-device store.
  // Publishing it would clear the live workout on the watch, and applying watch actions here would lose them.
  // Stay quiet (leave the watch's queue untouched) until a reload reconnects to the owner's server.
  if (s.ownerFallback) return Promise.resolve();
  if (running) { again = true; return Promise.resolve(); }
  running = true; quiet = true;
  var ops = parse(N.drainWatchOps(), []);
  if (!Array.isArray(ops)) ops = [];
  if (ops.length) seen = Date.now();     // a watch that logs, rates or sends heart rate is a watch that is here
  ops.sort(byTime);
  var failed = false;
  var applied = ops.length
    ? s.op({ops: ops}).then(function () { return tipsFor(s, ops); })
        .then(function () { return ops.map(function (o) { return o.id; }); }, function () { failed = true; return []; })
    : Promise.resolve([]);
  return applied.then(function (ids) {
    // live first, then the ack: the watch adopts the phone's state when the queue is empty
    return publishLive(s).then(function () { if (ids.length) N.ackWatchOps(JSON.stringify(ids)); });
  }).then(function () { return publishPlan(s); })
    .then(function () { return publishAvatar(s); })
    .catch(function (e) { failed = true; if (g.console) console.error('watch link', e); })
    .then(function () {
      running = false; quiet = false;
      if (failed) { clearTimeout(retry); retry = setTimeout(sync, 8000); return; }   // e.g. owner's server unreachable
      if (again) { again = false; return sync(); }
      if (N.pendingCount && N.pendingCount() > 0) return sync();   // more arrived while we worked
      if (N.done) N.done();   // lets a background (headless) page shut itself down
    });
}

/* debounced: many store writes in a row = one publish */
function poke(delay) {
  if (quiet) return;
  clearTimeout(timer);
  timer = setTimeout(sync, delay == null ? 600 : delay);
}

/* anything that changes what the watch shows goes through these store calls */
var WRAP = ['op', 'routine', 'customExercise', 'onboard', 'restore', 'saveWorkout', 'addWorkout', 'deleteWorkout', 'note', 'set'];
function attach(store) {
  if (!store || attached === store) return;
  attached = store;
  WRAP.forEach(function (name) {
    var f = store[name];
    if (typeof f !== 'function') return;
    store[name] = function () {
      var r = f.apply(store, arguments);
      if (r && typeof r.then === 'function') r.then(function () { poke(name === 'op' ? 250 : 1200); }, function () {});
      else poke(1200);
      return r;
    };
  });
  sync();
}

g.GymWatch = {attach: attach, poke: function () { poke(0); }, sync: sync, lastSeen: function () { return seen; }};
document.addEventListener('visibilitychange', function () { if (!document.hidden) poke(300); });
})(window);
