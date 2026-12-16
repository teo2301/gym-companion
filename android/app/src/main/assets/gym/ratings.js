/* Sollevo "Session rating" (phase R): 1-5 stars for how a workout felt, plus the note.
 *
 * Ratings are one small map {<start_time>: 1-5} under the "workoutRatings" store key. They are
 * device-local: never in the Hevy CSV, never in the friends snapshot. An edited workout keeps its
 * start time (and so its rating); deleting one drops it (Store.deleteWorkout).
 *
 * The data rules live in GymCore once (ratingKey/cleanRatings/ratingOf/setRating/ratedSessions/
 * ratingAvg); this file is the wording and the two places the rating is shown:
 *   done screen  Ratings.mountDone(el, live)          - five 44px stars, tap again to clear
 *   Progress     Ratings.list/summary/line/stars      - one line in "Best workouts" + a row chip
 *   wrap-up      GymCore.wrap({ratings})              - "Best rated" when 3+ sessions are rated
 */
(function (global) {
'use strict';

var KEY = 'workoutRatings';
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }
function hint() { return T('rat.hint'); }
var els = null;                       // the done screen's five buttons while it is on screen

function gc() { return global.GymCore; }

/* "★★★★☆" for 4: a filled star per point, then the empty ones (a text label always goes with it). */
function stars(n) {
  var s = '', i;
  n = Math.round(parseFloat(n) || 0);
  for (i = 1; i <= 5; i++) s += i <= n ? '\u2605' : '\u2606';
  return s;
}
function clean(raw) { return gc().cleanRatings(raw); }
function of(ratings, start) { return gc().ratingOf(ratings, start); }
function set(ratings, start, n) { return gc().setRating(ratings, start, n); }
function drop(ratings, start) { return gc().setRating(ratings, start, 0); }

/* The rated sessions in [from, to] (date strings; either may be empty), newest first. */
function list(sessions, ratings, from, to) { return gc().ratedSessions(sessions, ratings, from, to); }
/* {count, avg} with unrated sessions left out; avg is 1 decimal, 0 when nothing is rated. */
function summary(rlist) {
  var a = gc().ratingAvg(rlist || []);
  return {count: (rlist || []).length, avg: a == null ? 0 : Math.round(a * 10) / 10};
}
/* The Progress line under "Best workouts". Empty when nothing in the period is rated. */
function line(sum) {
  if (!sum || !sum.count) return '';
  var avg = global.I18n ? global.I18n.num(sum.avg, {minimumFractionDigits: 1, maximumFractionDigits: 1}) : sum.avg.toFixed(1);
  return TH('rat.line', {avg: avg, n: sum.count});
}

/* ---------- store ---------- */
function save(start, n) {
  return global.Store.get(KEY).then(function (raw) {
    return global.Store.set(KEY, set(raw, start, n));
  });
}
function ratingFor(start) {
  return global.Store.get(KEY).then(function (raw) { return of(raw, start); });
}

/* ---------- done screen: five stars ---------- */
function paint(n) {
  if (!els) return;
  els.on = n;
  var btns = els.row.querySelectorAll('.rtsb');
  for (var i = 0; i < btns.length; i++) {
    var v = i + 1, on = v <= n;
    btns[i].classList.toggle('on', on);
    btns[i].setAttribute('aria-pressed', v === n ? 'true' : 'false');
  }
  els.cap.textContent = n ? T('rat.cap', {n: n}) : hint();
}

/* Called from renderSummary with the finished live session (its `started` is the rating key). */
function mountDone(el, live) {
  if (!el) return;
  var start = live && (live.started || live.start), i;
  if (!start) { el.innerHTML = ''; els = null; return; }
  var html = '<div class="rts"><div class="rts-h"><b>' + TH('rat.title') + '</b><small>' + TH('rat.optional') + '</small></div>' +
    '<div class="rts-row" role="group" aria-label="' + TH('rat.aria') + '">';
  for (i = 1; i <= 5; i++)
    html += '<button type="button" class="rtsb" data-v="' + i + '" aria-label="' + TH('rat.of5', {n: i}) + '" aria-pressed="false" disabled>\u2605</button>';
  html += '</div><div class="rts-t num" aria-live="polite">' + TH('rat.hint') + '</div></div>';
  el.innerHTML = html;
  els = {row: el.querySelector('.rts-row'), cap: el.querySelector('.rts-t'), at: start, on: 0};

  function ready(n) {
    if (!els || els.at !== start) return;
    paint(n);
    var btns = els.row.querySelectorAll('.rtsb');
    for (var k = 0; k < btns.length; k++) btns[k].disabled = false;
  }
  ratingFor(start).then(ready, function () { ready(0); });     // a failed read still lets you rate

  els.row.onclick = function (ev) {
    var b = ev.target, v;
    while (b && b !== els.row && !(b.getAttribute && b.getAttribute('data-v'))) b = b.parentNode;
    if (!b || b === els.row) return;
    v = parseInt(b.getAttribute('data-v'), 10) || 0;
    var next = els.on === v ? 0 : v;                       // tap the same star again to clear it
    paint(next);
    if (global.buzz) global.buzz(8);
    save(start, next).then(null, function () {
      paint(els.on);
      if (global.toast) global.toast(T('rat.saveErr'));
    });
  };
}

global.Ratings = {KEY: KEY, stars: stars, clean: clean, of: of, set: set, drop: drop, list: list,
  summary: summary, line: line, save: save, ratingFor: ratingFor, mountDone: mountDone};
})(window);
