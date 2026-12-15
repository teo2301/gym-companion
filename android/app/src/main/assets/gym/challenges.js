/* Sollevo weekly challenges (phase C): one quiet card in the Friends tab.
 *
 * The numbers come from the server (GET /api/challenges?week=YYYY-MM-DD): me + my friends' latest
 * snapshots, ranked per metric (workouts, sets, streak kept, balance) with one shared group total.
 * This file owns only the week key, the wording and the card; it never recomputes a friend's workout
 * from anything but the API, and it asks Social for the call so the login is handled in one place.
 *
 * Weeks are Monday-based and keyed from DATE STRINGS (local dates), never epoch ms: a Sunday 23:30
 * workout belongs to the week that started six days earlier, and the BST change never moves it.
 */
(function () {
'use strict';
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var cache = {}, state = {el: null, week: null};

function e(t) { return window.esc ? window.esc(t) : String(t).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parse(s) { var p = String(s || '').split('-'); return new Date(+p[0], (+p[1]) - 1, +p[2]); }

/* ---------- pure date helpers (tested by tools/test_challenges.js) */
function todayStr() { return iso(new Date()); }
function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
function weekOf(s) { var d = parse(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return iso(d); }   // Monday
function rangeText(from, to) {
  var a = parse(from), b = parse(to);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return a.getDate() + '–' + b.getDate() + ' ' + MONTHS[a.getMonth()];
  return a.getDate() + ' ' + MONTHS[a.getMonth()] + ' – ' + b.getDate() + ' ' + MONTHS[b.getMonth()];
}
function firstName(n) { return String(n || 'Athlete').split(/\s+/)[0]; }
function who(p) { return p.mine ? 'You' : firstName(p.name); }
function num(n) { return Math.round(n || 0).toLocaleString(); }

/* ---------- the card's content, as plain text (no DOM), so a node test can read it */
function view(data, nowStr) {
  var people = (data && data.people) || [], rank = (data && data.rank) || {}, group = (data && data.group) || {};
  var week = (data && data.week) || '', isCurrent = week === weekOf(nowStr || todayStr());
  var me = null, i;
  for (i = 0; i < people.length; i++) if (people[i].mine) me = people[i];
  var v = {week: week, isCurrent: isCurrent, people: people.length, hidden: people.length < 2,
    when: week ? rangeText(week, addDays(week, 6)) : '', rows: [], note: '', button: isCurrent ? 'Last week' : 'This week',
    headline: words(group, people)};
  if (v.hidden) return v;
  v.rows = [
    row('workouts', 'Workouts', rank.workouts, people, function (p) { return String(p.workouts); }),
    row('sets', 'Sets', rank.sets, people, function (p) { return String(p.sets); }),
    row('streak', 'Week streak', rank.streak, people, function (p) { return ''; }),
    row('balance', 'Balance', rank.balance, people, function (p) { return p.balance == null ? '' : p.balance + ' apart'; })
  ].filter(Boolean);
  if (!group.workouts) v.note = 'No workouts logged this week yet — the first one starts it.';
  else if (me && me.shared === false) {
    // "no snapshot on the server" and "Share my stats is off" look the same on the wire; the switch we
    // already track locally tells them apart, so the card never blames someone who did share.
    var S = window.Social;
    var on = !S || !S.sharing || S.sharing();
    v.note = on ? 'Your week hasn’t reached the server yet — it shows after the next sync.'
      : 'Your stats are private, so you have no score. Turn on Share my stats in your Profile to join in.';
  }
  return v;
}

/* "3 workouts · 42 sets · 9,000 kg together" (the one shared total; nobody is ranked by it) */
function words(g, people) {
  if (!people.length) return '';
  if (!g.workouts) return '';
  return '<b>' + num(g.workouts) + '</b> workout' + (g.workouts === 1 ? '' : 's') + ' · <b>' + num(g.sets) + '</b> set' +
    (g.sets === 1 ? '' : 's') + (g.volume ? ' · <b>' + (window.GymCore && GymCore.unit && GymCore.unit() === 'lb' ? num(Math.round(g.volume / 0.45359237)) + '</b> lb' : num(g.volume) + '</b> kg') : '') + ' together';
}

/* one ranked line: the top three, plus you when you are further back but do have a score */
function row(key, label, order, people, value) {
  var by = {}, i, list = [], mine = null;
  for (i = 0; i < people.length; i++) {
    by[people[i].id] = people[i];
    if (people[i].mine) mine = people[i];
  }
  order = order || [];
  for (i = 0; i < order.length && i < 3; i++) if (by[order[i]]) list.push(by[order[i]]);
  if (mine && order.indexOf(mine.id) >= 3) list.push(mine);      // further back, but you still see your score
  if (!list.length) return null;
  return {key: key, label: label, mine: !!(mine && list.indexOf(mine) >= 0),
    text: list.map(function (p) { var n = who(p), x = value(p); return n + (x ? ' ' + x : ''); }).join(' · ')};
}

function html(v) {
  if (v.hidden) return '';
  return '<div class="chk">' +
    '<div class="chkh"><b>Weekly challenge</b><small>' + e(v.when) + '</small></div>' +
    (v.headline ? '<div class="chkg">' + v.headline + '</div>' : '') +
    v.rows.map(function (r) {
      return '<div class="chkrow"><span class="chkl">' + e(r.label) + '</span><span class="chkv">' + e(r.text) + '</span></div>';
    }).join('') +
    (v.note ? '<p class="chknote">' + e(v.note) + '</p>' : '') +
    '<button class="chkbtn" type="button">' + e(v.button) + '</button></div>';
}

/* ---------- DOM */
function render(el, v) {
  if (!el) return;
  el.innerHTML = html(v);
  var b = el.querySelector ? el.querySelector('.chkbtn') : null;
  if (b) b.onclick = function () { if (window.buzz) window.buzz(); step(v.isCurrent ? -1 : 0); };
}

function step(delta) {
  if (!state.week) return;
  state.week = delta ? weekOf(addDays(state.week, 7 * delta)) : weekOf(todayStr());
  return refresh();
}

function load(week) {
  week = weekOf(week || todayStr());
  if (cache[week]) return Promise.resolve(cache[week]);
  if (!window.Social || !Social.api) return Promise.reject(new Error('Join Friends first'));
  return Social.api('GET', '/api/challenges?week=' + week).then(function (data) {
    cache[week] = data;
    return data;
  });
}

function refresh() {
  var el = state.el;
  if (!el) return Promise.resolve();
  return load(state.week).then(function (data) {
    state.week = data.week;
    if (state.el === el) render(el, view(data));
    return data;
  }).catch(function (err) {
    if (state.el === el) el.innerHTML = '<div class="chk"><p class="chknote">' + e(err.message || 'Could not load this week.') + '</p></div>';
  });
}

/* mount into the Friends sheet: one card, this week, with a quiet this/last week switch */
function mount(el) {
  state.el = el || null;
  if (!state.el) return Promise.resolve();
  state.week = weekOf(todayStr());
  delete cache[state.week];                      // a freshly opened tab asks again, so new workouts show
  state.el.innerHTML = '<div class="chk"><div class="chkh"><b>Weekly challenge</b><small>' + e(rangeText(state.week, addDays(state.week, 6))) + '</small></div></div>';
  return refresh();
}

window.Challenges = {weekOf: weekOf, addDays: addDays, range: rangeText, today: todayStr,
  view: view, html: html, render: render, mount: mount, refresh: refresh, load: load};
})();
