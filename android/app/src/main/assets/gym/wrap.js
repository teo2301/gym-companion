/* Sollevo "Wrap-up": the last complete week / month / year in one encouraging screen.
 * Data: Store.wrap(kind, offset) -> GymCore.wrap() (numbers, PRs, muscle heat map, insights).
 * Cards: headline tiles with ▲/▼ vs the previous period, "What went well", "Focus for next ...",
 * the PR list, training per day/week/month, the muscle heat map; month/year add lifts that went up.
 * Uses page helpers: $, esc, show, toast, buzz, Store, BodyMap, Charts, setsColour, legend.
 * Public build only: without Store.wrap (private server mode) the home tile stays hidden.
 */
(function () {
'use strict';
var KIND_KEY = 'gymWrapKind', SEEN_KEY = 'wrapSeen';
var kind = lsGet(KIND_KEY) || 'week', offset = 0, D = null, seq = 0, table = false;

function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function q(id) { return document.getElementById(id); }
function e(t) { return window.esc ? window.esc(String(t == null ? '' : t)) : String(t == null ? '' : t); }
function buzz(p) { if (window.buzz) window.buzz(p); }
/* Text in the language (lang/*.json, wrap.* and the prog.* words it shares with Progress). */
function T(k, v) { return window.I18n ? I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? I18n.h(k, v) : e(k); }
function EX(n) { return window.I18n ? I18n.exName(n) : n; }
function EN() { return !window.I18n || I18n.lang() === 'en'; }
function EF(w) { var n = {'Easy': 1, 'Moderate': 2, 'Hard': 3, 'Very hard': 4, 'Max': 5}[w]; return n && window.I18n ? I18n.tOr('effort.' + n, w) : w; }
/* The engine labels periods, days and months in English (shared with gym_api.py); other languages format them
 * from the period's own dates. */
function dt(iso, o) { return I18n.date(new Date(iso + 'T12:00:00'), o); }
function periodLabel(d) {
  if (!d || EN()) return d ? d.label : '';
  if (d.kind === 'month') return dt(d.start, {month: 'long', year: 'numeric'});
  if (d.kind === 'year') { var y = d.start.slice(0, 4); return / so far$/.test(d.label) ? T('wrap.yearSoFar', {y: y}) : y; }
  try { return new Intl.DateTimeFormat(I18n.locale(), {day: 'numeric', month: 'short', year: 'numeric'})
    .formatRange(new Date(d.start + 'T12:00:00'), new Date(d.end + 'T12:00:00')).replace(/(^|\D)0(\d)/g, '$1$2'); } catch (x) { return d.label; }   // WebKit writes 07–13
}
function subLabel(d, i, b) {
  if (EN()) return b.label;
  if (d.kind === 'week') { var x = new Date(d.start + 'T12:00:00'); x.setDate(x.getDate() + i); return I18n.date(x, {weekday: 'short'}); }
  if (d.kind === 'year') return I18n.date(new Date(Number(d.start.slice(0, 4)), i, 15), {month: 'short'});
  return b.label;
}
var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function dayName(n) {
  var i = DAYS.indexOf(n);
  return i < 0 || EN() ? n : I18n.date(new Date(2026, 1, 1 + i, 12), {weekday: 'long'});   // 1 Feb 2026 was a Sunday
}
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = window.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? parseFloat(w) / 0.45359237 : parseFloat(w); }
function kg(w) { return nm(Math.round(cvv(w) * 10) / 10); }
function n1(v) { return nm(Math.round(parseFloat(v) * 10) / 10); }
function nm(n) { return window.I18n ? I18n.num(n) : n.toLocaleString(); }
function big(n) { return n >= 1e6 ? nm(Math.round(n / 1e5) / 10) + 'M' : n >= 1e4 ? nm(Math.round(n / 1e3)) + 'k' : nm(Math.round(n)); }
function niceDate(ds) { return new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'}); }

/* "▲ 12%" / "▼ 5%" / "= same" vs the previous period: arrow + words, never colour alone (as progress.js) */
function delta(now, before) {
  if (!before) return now ? T('wrap.fromZero') : T('prog.deltaSame');
  var p = Math.round(100 * (now - before) / before);
  return p > 0 ? '▲ ' + p + '%' : p < 0 ? '▼ ' + (-p) + '%' : T('prog.deltaSame');
}
function tile(k, v, sub, cmp) {
  return '<div><small>' + k + '</small><b class="num">' + v + '</b><em>' + sub + '</em>' + (cmp || '') + '</div>';
}

/* ---------- loading ---------- */
function markSeen() {
  var r = window.GymCore ? window.GymCore.wrap({kind: 'week', offset: 0, sessions: []}) : null;
  if (r) lsSet(SEEN_KEY, r.start);
  refreshTile();
}
function load() {
  var my = ++seq, body = q('wrBody');
  body.style.opacity = D ? 0.5 : 1;                 // keep the old frame while the next period loads
  window.Store.wrap(kind, offset).then(function (r) {
    if (my !== seq) return;
    D = r; body.style.opacity = 1; draw();
  }).catch(function (err) {
    if (my !== seq) return;
    body.innerHTML = '<p class="pgsub">' + TH('wrap.loadErr', {err: err && err.message}) + '</p>';
  });
}
function setHead() {
  q('wrLabel').textContent = D ? periodLabel(D) : '\u2026';
  q('wrPrev').disabled = !(D && D.canOlder);
  q('wrNext').disabled = !(D && D.offset > 0);
  Array.prototype.forEach.call(q('wrKind').children, function (b) {
    b.classList.toggle('on', b.getAttribute('data-k') === kind);
  });
}

/* ---------- cards ---------- */
function insightRow(x, cls) {
  var t = insText(x, D);
  return '<div class="wrins ' + cls + '"><div class="wric" aria-hidden="true">' + e(x.icon) + '</div>' +
    '<div class="wrt"><b>' + e(t.title) + '</b><span>' + e(t.text) + '</span></div></div>';
}
/* The engine writes each insight in English (shared with gym_api.py and test_wrap.out) and hands over its numbers
 * in x.data; other languages build the sentence from those (ins.<id>.*), English shows the engine's own words.
 * i18n-keys: ins.cardio.title ins.cardio.text ins.cardioToo.title ins.cardioToo.text ins.restart.title ins.restart.text
   ins.prs.title ins.prs.one ins.prs.many ins.effort.title ins.effort.text ins.ratings.title ins.ratings.text
   ins.consistency.title ins.consistency.above ins.consistency.wellAbove ins.consistency.on ins.streak.title ins.streak.text
   ins.volume_up.title ins.volume_up.text ins.level_up.title ins.level_up.text ins.balanced.title ins.balanced.text
   ins.showed_up.title ins.showed_up.text ins.frequency.title ins.frequency.text ins.legs.title ins.legs.text
   ins.pull_push.title ins.pull_push.pull ins.pull_push.push ins.stalled.title ins.stalled.text ins.weakest.title
   ins.weakest.text ins.recovery.title ins.recovery.text ins.none.title ins.none.text */
function insText(x, d) {
  if (EN() || !x || !x.id) return {title: x.title, text: x.text};
  var a = x.data || {}, k = (d && d.kind) || 'week', id = x.id, w = function (v) { return kg(v) + '\u00a0' + U(); };
  if (id === 'cardio' && !(d && d.totals && d.totals.workouts === 0)) id = 'cardioToo';
  var short = function (iso) { return /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? I18n.date(new Date(iso + 'T12:00:00'), {day: 'numeric', month: 'short'}) : String(iso || ''); };
  var G = window.GymCore, v = {k: k};
  if (id === 'prs') {
    var b = a.best || {}, lead = EX(b.ex) + ' ' + w(b.w) + ' \u00d7 ' + b.r;
    return {title: T('ins.prs.title', {n: a.count}), text: T(a.count === 1 ? 'ins.prs.one' : 'ins.prs.many', {n: a.count, lead: lead})};
  }
  if (id === 'cardio' || id === 'cardioToo') v.min = a.minutes;
  if (id === 'effort') {
    v.name = EX(a.name); v.w = w(a.weight); v.reps = a.reps;
    v.a = EF(G.effortWord(a.from && a.from.rpe)); v.b = EF(G.effortWord(a.to && a.to.rpe));
    v.m = a.from && a.from.date ? I18n.date(new Date(a.from.date + 'T12:00:00'), {month: 'short'}) : '';
  }
  if (id === 'ratings') { var r = a.best || {}; v.title = r.title; v.day = short(r.date); v.stars = r.stars; v.n = a.count; v.avg = I18n.num(a.avg, {minimumFractionDigits: 1, maximumFractionDigits: 1}); }
  if (id === 'consistency') {
    var key = a.workouts > a.usual ? (a.usual >= 1 ? 'above' : 'wellAbove') : 'on';
    return {title: T('ins.consistency.title'), text: T('ins.consistency.' + key, {n: a.workouts, usual: nm(a.usual)})};
  }
  if (id === 'streak') v.n = a.weeks;
  if (id === 'volume_up') v.p = a.pct;
  if (id === 'level_up') { v.a = a.start; v.b = a.end; }
  if (id === 'showed_up') v.n = a.workouts;
  if (id === 'frequency') v.n = Math.max(1, Math.round(a.usual));
  if (id === 'legs') { v.legs = Math.round(a.legs); v.total = Math.round(a.total); }
  if (id === 'pull_push') {
    return {title: T('ins.pull_push.title'), text: T(a.push > a.pull ? 'ins.pull_push.pull' : 'ins.pull_push.push',
      {k: k, push: Math.round(a.push), pull: Math.round(a.pull)})};
  }
  if (id === 'stalled') { v.name = EX(a.name); v.w = w(a.weight > 0 ? a.weight : a.e1rm); }
  if (id === 'weakest') v.m = window.mname ? window.mname(a.muscle).toLowerCase() : a.muscle;
  if (!window.I18n.exists('ins.' + id + '.text')) return {title: x.title, text: x.text};   // an insight added later: English until translated
  return {title: T('ins.' + id + '.title'), text: T('ins.' + id + '.text', v)};
}
/* "Ready to go up": lifts the coach's own target() would add weight to next time (engine `ready_up`).
 * Ramps (40x12, 50x10, 60x8) show the top set and that every set moves up by the same step. */
function readyRows(rows) {
  if (!rows.length) return '<p class="wrnote">' + TH('wrap.readyEmpty') + '</p>';
  var shown = rows.slice(0, 6), anyUnrated = false, html = shown.map(function (x) {
    if (x.rpe == null) anyUnrated = true;
    var reps = x.reps == null ? '\u2013' : x.reps, rated = x.rpe != null ? EF(GymCore.effortWord(x.rpe)) + ' \u00b7 ' : '';
    var did = x.done_reps == null ? reps : x.done_reps;
    var what = x.ramp ? TH('wrap.rampTop', {rated: rated, n: did})
      : TH('wrap.repsDone', {rated: x.rpe != null ? rated : T('wrap.notRated'), n: did});
    var up = x.ramp ? '<small>' + TH('wrap.everySet', {w: kg(x.to - x.from) + ' ' + U()}) + '</small>'
      : '<small>' + TH('wrap.aimFor', {n: reps}) + '</small>';
    return '<div class="pgrow" style="cursor:default"><div><b>' + e(EX(x.name)) + '</b><small>' + what + '</small></div>' +
      '<span class="v">' + kg(x.from) + ' \u2192 ' + kg(x.to) + ' ' + U() + up + '</span></div>';
  }).join('');
  if (rows.length > 6) html += '<p class="wrnote">' + TH('wrap.moreReady', {n: rows.length - 6}) + '</p>';
  if (anyUnrated) html += '<p class="wrnote">' + TH('wrap.rateHint') + '</p>';
  return html;
}
function prRows(prs) {
  if (!prs.length) return '<p class="wrnote">' + TH('wrap.noPrs') + '</p>';
  var rows = prs.slice(0, 5).map(function (p) {
    return '<div class="pgrow" style="cursor:default"><div><b>' + e(EX(p.ex)) + '</b><small>' + e(niceDate(p.date)) + '</small></div>' +
      '<span class="v">' + kg(p.w) + ' ' + U() + ' \u00d7 ' + p.r + '</span></div>';
  }).join('');
  if (prs.length > 5) rows += '<p class="wrnote">' + TH('wrap.andMore', {n: prs.length - 5}) + '</p>';
  return rows;
}
function drawChart() {
  var box = q('wr_chart');
  if (!box) return;
  var labels = D.kind === 'week' ? T('wrap.col.day') : D.kind === 'month' ? T('prog.col.weekOf') : T('prog.col.month');
  if (table) {
    window.Charts.table(box, [labels, T('prog.m.workouts'), T('prog.m.sets')], D.by_sub.map(function (b, i) { return [subLabel(D, i, b), b.workouts, b.sets]; }));
    return;
  }
  // whole-number axis: workouts are counts, so a tiny max (1-3) must not print 0,0,0,1,1,1
  var top = Math.max.apply(null, D.by_sub.map(function (b) { return b.workouts; }).concat([1]));
  window.Charts.bars(box, {
    max: top <= 4 ? top : null, ticks: top <= 4 ? top : 4,
    items: D.by_sub.map(function (b, i) {
      return {x: i, y: b.workouts, label: subLabel(D, i, b), now: i === D.by_sub.length - 1,
        tip: T('prog.nWorkouts', {n: b.workouts}) + ' \u00b7 ' + T('prog.nSets', {n: b.sets})};
    }),
    yFmt: function (v) { return String(Math.round(v)); },
    emptyText: T('wrap.noWorkouts')
  });
}
function draw() {
  setHead();
  var body = q('wrBody');
  if (!D.available) {
    body.innerHTML = '<div class="pgcard" style="text-align:center;padding:28px 18px">' +
      '<div style="font-size:36px">\ud83c\udf81</div>' +
      '<p class="wrnote" style="margin:10px 0 0">' + TH('wrap.firstWrap') + '</p></div>';
    return;
  }
  var t = D.totals, p = D.prev, html = '';
  /* i18n-keys: wrap.k.week wrap.k.month wrap.k.year wrap.prevW.week wrap.prevW.month wrap.prevW.year wrap.cmp.week wrap.cmp.month
     wrap.cmp.year wrap.quiet.week wrap.quiet.month wrap.quiet.year wrap.focus.week wrap.focus.month wrap.focus.year wrap.prsIn.week
     wrap.prsIn.month wrap.prsIn.year wrap.per.week wrap.per.month wrap.per.year wrap.improved wrap.steady */
  function prevT(v) { return T('wrap.prevW.' + D.kind, {v: v}); }

  /* 1. headline tiles */
  html += '<div class="wrtiles">' +
    tile(TH('prog.m.workouts'), t.workouts, e(T('wrap.activeDays', {n: t.active_days})),
      '<i title="' + e(prevT(p.workouts)) + '">' + delta(t.workouts, p.workouts) + '</i>') +
    tile(TH('prog.m.sets'), big(t.sets), t.workouts ? e(T('prog.each', {v: Math.round(t.sets / t.workouts)})) : '\u2013',
      '<i title="' + e(prevT(p.sets)) + '">' + delta(t.sets, p.sets) + '</i>') +
    tile(TH('prog.m.volume'), big(cvv(t.volume)) + '<span style="font-size:13px;color:var(--dim)"> ' + U() + '</span>',
      t.workouts ? e(T('prog.each', {v: big(cvv(t.volume / t.workouts)) + ' ' + U()})) : '\u2013',
      '<i title="' + e(prevT(big(cvv(p.volume)) + ' ' + U())) + '">' + delta(t.volume, p.volume) + '</i>') +
    tile(TH('prog.m.minutes'), t.minutes >= 600 ? Math.round(t.minutes / 60) + ' h' : t.minutes + ' min',
      t.workouts && t.minutes ? e(T('prog.each', {v: Math.round(t.minutes / t.workouts) + ' min'})) : '\u2013',
      '<i title="' + e(prevT(p.minutes + ' min')) + '">' + delta(t.minutes, p.minutes) + '</i>') +
    '</div>' + '<p class="pgsub">' + TH('wrap.cmp.' + D.kind) + '</p>';
  if (t.cardio_minutes) {
    html += '<p class="pgsub">' + (t.cardio_km ? TH('wrap.cardioKm', {min: t.cardio_minutes, km: n1(t.cardio_km)}) : TH('wrap.cardio', {min: t.cardio_minutes})) + '</p>';
  }

  /* 2. what went well */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.wentWell') + '</h3></div>' +
    (D.good.length ? D.good.map(function (x) { return insightRow(x, 'good'); }).join('')
      : '<p class="wrnote">' + TH('wrap.quiet.' + D.kind) + '</p>') + '</div>';

  /* 3. focus */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.focus.' + D.kind) + '</h3></div>' +
    (D.improve.length ? D.improve.map(function (x) { return insightRow(x, 'focus'); }).join('')
      : '<p class="wrnote">' + TH('wrap.nothingToChange') + '</p>') + '</div>';

  /* 4. ready to go up */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.readyUp') + '</h3></div>' +
    '<p class="pgsub">' + TH('wrap.readySub') + '</p>' +
    readyRows(D.ready_up || []) + '</div>';

  /* 5. PRs */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.card.prs') + '</h3><span class="pgsub" style="margin:0">' +
    TH('wrap.prsIn.' + D.kind, {n: D.prs.length}) + '</span></div>' + prRows(D.prs) + '</div>';

  /* 6. training chart */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.training') + '</h3><button class="pgtab" id="wrTab">' + TH(table ? 'prog.chart' : 'prog.table') + '</button></div>' +
    '<p class="pgsub">' + TH('wrap.per.' + D.kind) + '</p>' +
    '<div id="wr_chart"></div></div>';

  /* 7. muscles */
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.muscles') + '</h3></div>' +
    (D.kind === 'week' ? '' : '<p class="pgsub">' + TH('wrap.avgWeek') + '</p>') +
    '<div class="bodycard small" style="background:transparent;padding:0"><div id="wrMap"></div>' +
    '<div class="legend" id="wrLegend"></div></div></div>';

  /* 8. month/year: lifts that went up; year: favourite day, streak, level */
  if (D.kind !== 'week') {
    html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.liftsUp') + '</h3></div>' +
      (D.lifts_up.length ? D.lifts_up.map(function (x) {
        return '<div class="pgrow" style="cursor:default"><div><b>' + e(EX(x.name)) + '</b><small>' + TH('wrap.e1rm') + '</small></div>' +
          '<span class="v">' + kg(x.from) + ' \u2192 ' + kg(x.to) + '<small>' + U() + '</small></span></div>';
      }).join('') : '<p class="wrnote">' + TH('wrap.noLiftUp') + '</p>') + '</div>';
  }
  if (D.kind === 'year') {
    html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.yourYear') + '</h3></div><div class="wrtiles">' +
      tile(TH('wrap.favDay'), e(D.fav_day ? dayName(D.fav_day) : '\u2013'), TH('wrap.mostWorkouts')) +
      tile(TH('wrap.longestStreak'), D.longest_streak_weeks + '<span style="font-size:13px;color:var(--dim)"> ' + TH('wrap.wShort') + '</span>', TH('wrap.inARow')) +
      tile(TH('prog.tile.level'), D.level.start + ' \u2192 ' + D.level.end, TH(D.level.end > D.level.start ? 'wrap.improved' : 'wrap.steady')) +
      '</div></div>';
    /* Phase O: the year as a full-screen deck. Only offered once the year has 10+ workouts. */
    if (window.Story && window.Story.ready(D)) {
      var nCards = window.Story.cards(D).length;
      html += '<div class="pgcard"><div class="pgch"><h3>' + TH('wrap.playYear') + '</h3><span class="pgsub" style="margin:0">' +
        e(T('wrap.nCards', {n: nCards})) + '</span></div>' +
        '<p class="pgsub">' + TH('wrap.playSub') + '</p>' +
        '<button class="stlaunch" id="storyLaunch">' + TH('wrap.playYear') + ' \u203a</button></div>';
    }
  }

  body.innerHTML = html;

  /* chart + toggle */
  drawChart();
  q('wrTab').onclick = function () {
    table = !table; this.textContent = table ? T('prog.chart') : T('prog.table'); this.classList.toggle('on', table); buzz(); drawChart();
  };
  if (q('storyLaunch')) q('storyLaunch').onclick = function () { buzz(); window.Story.open(D, {back: 'wrap'}); };

  /* heat map, same colours as the home "This week" map */
  var fills = {}, colour = window.setsColour;
  // colours are weekly thresholds (light 1-9 / solid 10-20 / heavy 20+): month/year use the average sets per week
  var weeks = D.kind === 'week' ? 1 : Math.max(1, (new Date(D.end + 'T12:00:00') - new Date(D.start + 'T12:00:00')) / 6048e5 + 1 / 7);
  Object.keys(D.muscles).forEach(function (m) { fills[m] = colour ? colour(D.muscles[m] / weeks) : '#5e7420'; });
  if (window.BodyMap) q('wrMap').innerHTML = window.BodyMap.svg(fills, {labels: false});
  if (window.legend) {
    var c = colour || function () { return '#5e7420'; };
    q('wrLegend').innerHTML = window.legend([['#252a33', T('wrap.legend.none')], [c(4), T('wrap.legend.light')], [c(12), T('wrap.legend.solid')], [c(25), T('wrap.legend.heavy')]]);
  }
}

/* ---------- navigation ---------- */
function leave() {
  window.show('home');
  if (typeof window.render === 'function') window.render();
}
function open() {
  if (!window.Store || !window.Store.wrap) return;
  offset = 0; D = null;
  window.show('wrap');
  q('wrBody').innerHTML = '<div class="skel" style="height:120px"></div>';
  if (kind === 'week') markSeen();
  setHead(); load();
}
function refreshTile() {
  var btn = q('openWrap'); if (!btn) return;
  var on = !!(window.Store && window.Store.wrap && window.GymCore);
  btn.style.display = on ? '' : 'none';
  if (!on) return;
  var r = window.GymCore.wrap({kind: 'week', offset: 0, sessions: []});     // label only: cheap, no data needed
  q('wrapTileLab').textContent = T('wrap.title') + ' \u00b7 ' + periodLabel(r);
  var dot = q('wrapNew');
  if (dot) dot.hidden = lsGet(SEEN_KEY) === r.start;
}

/* ---------- wiring ---------- */
function init() {
  var btn = q('openWrap');
  if (btn) btn.onclick = function () { buzz(); open(); };
  if (q('wrBack')) q('wrBack').onclick = function () { buzz(); leave(); };
  if (q('wrKind')) q('wrKind').onclick = function (ev) {
    var k = ev.target.getAttribute && ev.target.getAttribute('data-k'); if (!k || k === kind) return;
    kind = k; offset = 0; lsSet(KIND_KEY, kind); buzz();
    if (kind === 'week') markSeen();
    setHead();
    if (window.Store && window.Store.wrap) load();
  };
  if (q('wrPrev')) q('wrPrev').onclick = function () { if (!D || !D.canOlder) return; offset++; buzz(); load(); };
  if (q('wrNext')) q('wrNext').onclick = function () { if (!D || D.offset <= 0) return; offset--; buzz(); load(); };
}
init();

window.Wrap = {open: open, close: leave, refreshTile: refreshTile, _ins: insText,
  invalidate: function () { var s = q('wrap'); if (!(s && s.classList.contains('on'))) D = null; }};
})();
