/* Sollevo shared engine cache (phase NAV polish).
 *
 * Achieve, Focus, Progress and Trophy all need the same expensive passes over the whole history.
 * GymCore.stats/progress/insights are pure, so this memoises them by a data signature instead of
 * letting each card recompute them on every Home render. The signature is the workout count plus the
 * newest saved/edited/ended/start time: adding, editing, deleting or finishing a workout changes it,
 * so a stale result can never outlive its data. The bodyweight log, options and the current day are
 * part of the key too (progress buckets by the week containing "now").
 *
 * Results are returned as-is and shared, so callers must treat them as read-only (they already do).
 * `clear()` is for tests; nothing else needs to invalidate it.
 */
(function (global) {
'use strict';

var MAX = 24, hits = {};

function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
function opt(v) { try { return JSON.stringify(v == null ? null : v); } catch (e) { return String(v); } }

/* A cheap content signature: workout count, start/edited times, title and every set (weight, reps,
 * duration, distance, tag), with exercise names sorted so object order never matters. Set tags are
 * the reason the timestamp alone isn't enough: changing warm-up <-> work changes the maths but not
 * the workouts' times. This stays O(data) with no copy, far below the stats/progress passes. */
function mix(h, v) { return ((h << 5) - h + (v | 0)) | 0; }
function hstr(h, t) {
  t = String(t == null ? '' : t);
  for (var i = 0; i < t.length; i++) h = mix(h, t.charCodeAt(i));
  return h;
}
function sig(sessions) {
  var list = Array.isArray(sessions) ? sessions : [], n = 0, h = 5381, i, s, ex, names, j, sets, x, name;
  for (i = 0; i < list.length; i++) {
    s = list[i];
    if (!s) continue;
    n++;
    h = mix(h, num(s.start != null ? s.start : s.started));
    h = mix(h, num(s.editedAt) || num(s.savedAt));
    h = hstr(h, s.title || s.routine || '');
    ex = s.exercises;
    names = [];
    if (Array.isArray(ex)) {
      for (j = 0; j < ex.length; j++) if (ex[j] && ex[j].name) names.push(ex[j].name);
    } else if (ex && typeof ex === 'object') {
      names = Object.keys(ex);
    }
    names.sort();
    for (j = 0; j < names.length; j++) {
      name = names[j];
      h = hstr(h, name);
      sets = Array.isArray(ex) ? (ex.filter(function (e) { return e && e.name === name; })[0] || {}).sets : ex[name];
      if (!Array.isArray(sets)) continue;
      for (var k = 0; k < sets.length; k++) {
        x = sets[k] || {};
        h = mix(h, Math.round(num(x.weight_kg != null ? x.weight_kg : x.w) * 10));
        h = mix(h, num(x.reps != null ? x.reps : x.r));
        h = mix(h, Math.round(num(x.duration_seconds != null ? x.duration_seconds : x.sec) * 10));
        h = mix(h, Math.round(num(x.distance_km != null ? x.distance_km : x.km) * 100));
        h = hstr(h, x.set_type || x.type || '');
      }
    }
  }
  return n + ':' + (h >>> 0).toString(36);
}

function remember(tag, key, make) {
  // the weight unit is part of every key: insight lines are worded in kg or lb (GymCore.setUnit)
  var G = global.GymCore, k = tag + '|' + key + '|' + (G && G.unit ? G.unit() : 'kg');
  if (Object.prototype.hasOwnProperty.call(hits, k)) return hits[k];
  var v = make();
  hits[k] = v;
  var keys = Object.keys(hits);
  while (keys.length > MAX) delete hits[keys.shift()];
  return v;
}

/* Store.stats / Achieve: the streak + PR + volume pass, with the bodyweight log as an input */
function stats(sessions, log) {
  var l = Array.isArray(log) ? log : [], last = l[l.length - 1] || {};
  var k = sig(sessions) + '|' + (last.date || '') + ':' + num(last.kg);
  return remember('stats', k, function () { return global.GymCore.stats(sessions, log); });
}

/* Store.progress / Achieve: levels + weekly history. Progress reads Date.now() to close the current
 * week, so the day is part of the key; a new workout changes the signature first anyway. */
function progress(o) {
  o = o || {};
  var k = sig(o.sessions) + '|' + Math.floor(Date.now() / 86400000) + '|' +
    num(o.bodyweight) + '|' + (o.sex || '') + '|' + opt(o.seedBests) + '|' + opt(o.custom);
  return remember('progress', k, function () { return global.GymCore.progress(o); });
}

/* Focus / Achieve: the set/ratio/stall window. `to` only advances with the clock; a finished workout
 * changes the signature, an empty window is unchanged, so it is deliberately left out of the key. */
function insights(sessions, o) {
  o = o || {};
  var k = sig(sessions) + '|' + num(o.from) + '|' + Math.floor(num(o.stallFrom) / 86400000) + '|' + opt(o.custom);
  return remember('insights', k, function () { return global.GymCore.insights(sessions, o); });
}

global.GymCache = {
  stats: stats, progress: progress, insights: insights, sig: sig,
  clear: function () { hits = {}; },
  size: function () { return Object.keys(hits).length; }
};
})(window);
