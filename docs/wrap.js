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
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = window.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? parseFloat(w) / 0.45359237 : parseFloat(w); }
function kg(w) { return String(Math.round(cvv(w) * 10) / 10); }
function n1(v) { return String(Math.round(parseFloat(v) * 10) / 10); }
function big(n) { return n >= 1e6 ? (Math.round(n / 1e5) / 10) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : Math.round(n).toLocaleString(); }
function niceDate(ds) { return new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'}); }

/* "▲ 12%" / "▼ 5%" / "= same" vs the previous period: arrow + words, never colour alone (as progress.js) */
function delta(now, before) {
  if (!before) return now ? '▲ from 0' : '= same';
  var p = Math.round(100 * (now - before) / before);
  return p > 0 ? '▲ ' + p + '%' : p < 0 ? '▼ ' + (-p) + '%' : '= same';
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
    body.innerHTML = '<p class="pgsub">Could not build your wrap-up (' + e(err && err.message) + ').</p>';
  });
}
function setHead() {
  q('wrLabel').textContent = D ? D.label : '\u2026';
  q('wrPrev').disabled = !(D && D.canOlder);
  q('wrNext').disabled = !(D && D.offset > 0);
  Array.prototype.forEach.call(q('wrKind').children, function (b) {
    b.classList.toggle('on', b.getAttribute('data-k') === kind);
  });
}

/* ---------- cards ---------- */
function insightRow(x, cls) {
  return '<div class="wrins ' + cls + '"><div class="wric" aria-hidden="true">' + e(x.icon) + '</div>' +
    '<div class="wrt"><b>' + e(x.title) + '</b><span>' + e(x.text) + '</span></div></div>';
}
/* "Ready to go up": lifts the coach's own target() would add weight to next time (engine `ready_up`).
 * Ramps (40x12, 50x10, 60x8) show the top set and that every set moves up by the same step. */
function readyRows(rows) {
  if (!rows.length) return '<p class="wrnote">Nothing to bump yet. Hit your rep goal with the effort at Hard or easier and a lift shows up here.</p>';
  var shown = rows.slice(0, 6), anyUnrated = false, html = shown.map(function (x) {
    if (x.rpe == null) anyUnrated = true;
    var reps = x.reps == null ? '\u2013' : x.reps, rated = x.rpe != null ? GymCore.effortWord(x.rpe) + ' \u00b7 ' : '';
    var did = x.done_reps == null ? reps : x.done_reps;
    var what = x.ramp ? 'Ramp \u00b7 top set ' + rated + did + ' reps'
      : (x.rpe != null ? rated : 'Not rated \u00b7 ') + did + ' reps done';
    var up = x.ramp ? '<small>every set +' + kg(x.to - x.from) + ' ' + U() + '</small>'
      : '<small>aim for ' + reps + '+ reps</small>';
    return '<div class="pgrow" style="cursor:default"><div><b>' + e(x.name) + '</b><small>' + what + '</small></div>' +
      '<span class="v">' + kg(x.from) + ' \u2192 ' + kg(x.to) + ' ' + U() + up + '</span></div>';
  }).join('');
  if (rows.length > 6) html += '<p class="wrnote">+' + (rows.length - 6) + ' more lifts ready</p>';
  if (anyUnrated) html += '<p class="wrnote">Rate how hard your sets felt for sharper suggestions.</p>';
  return html;
}
function prRows(prs) {
  if (!prs.length) return '<p class="wrnote">No new records this time \u2014 the work still counts.</p>';
  var rows = prs.slice(0, 5).map(function (p) {
    return '<div class="pgrow" style="cursor:default"><div><b>' + e(p.ex) + '</b><small>' + e(niceDate(p.date)) + '</small></div>' +
      '<span class="v">' + kg(p.w) + ' ' + U() + ' \u00d7 ' + p.r + '</span></div>';
  }).join('');
  if (prs.length > 5) rows += '<p class="wrnote">and ' + (prs.length - 5) + ' more</p>';
  return rows;
}
function drawChart() {
  var box = q('wr_chart');
  if (!box) return;
  var labels = D.kind === 'week' ? 'Day' : D.kind === 'month' ? 'Week of' : 'Month';
  if (table) {
    window.Charts.table(box, [labels, 'Workouts', 'Sets'], D.by_sub.map(function (b) { return [b.label, b.workouts, b.sets]; }));
    return;
  }
  // whole-number axis: workouts are counts, so a tiny max (1-3) must not print 0,0,0,1,1,1
  var top = Math.max.apply(null, D.by_sub.map(function (b) { return b.workouts; }).concat([1]));
  window.Charts.bars(box, {
    max: top <= 4 ? top : null, ticks: top <= 4 ? top : 4,
    items: D.by_sub.map(function (b, i) {
      return {x: i, y: b.workouts, label: b.label, now: i === D.by_sub.length - 1,
        tip: b.workouts + (b.workouts === 1 ? ' workout' : ' workouts') + ' \u00b7 ' + b.sets + ' sets'};
    }),
    yFmt: function (v) { return String(Math.round(v)); },
    emptyText: 'No workouts in this period.'
  });
}
function draw() {
  setHead();
  var body = q('wrBody');
  if (!D.available) {
    body.innerHTML = '<div class="pgcard" style="text-align:center;padding:28px 18px">' +
      '<div style="font-size:36px">\ud83c\udf81</div>' +
      '<p class="wrnote" style="margin:10px 0 0">Your first wrap-up appears after your first full week of training.</p></div>';
    return;
  }
  var t = D.totals, p = D.prev, words = {week: 'week', month: 'month', year: 'year'};
  var w = words[D.kind], html = '';

  /* 1. headline tiles */
  html += '<div class="wrtiles">' +
    tile('Workouts', t.workouts, t.active_days + (t.active_days === 1 ? ' active day' : ' active days'),
      '<i title="Previous ' + w + ': ' + p.workouts + '">' + delta(t.workouts, p.workouts) + '</i>') +
    tile('Sets', big(t.sets), t.workouts ? Math.round(t.sets / t.workouts) + ' each' : '\u2013',
      '<i title="Previous ' + w + ': ' + p.sets + '">' + delta(t.sets, p.sets) + '</i>') +
    tile('Volume', big(cvv(t.volume)) + '<span style="font-size:13px;color:var(--dim)"> ' + U() + '</span>',
      t.workouts ? big(cvv(t.volume / t.workouts)) + ' ' + U() + ' each' : '\u2013',
      '<i title="Previous ' + w + ': ' + big(cvv(p.volume)) + ' ' + U() + '">' + delta(t.volume, p.volume) + '</i>') +
    tile('Time', t.minutes >= 600 ? Math.round(t.minutes / 60) + ' h' : t.minutes + ' min',
      t.workouts && t.minutes ? Math.round(t.minutes / t.workouts) + ' min each' : '\u2013',
      '<i title="Previous ' + w + ': ' + p.minutes + ' min">' + delta(t.minutes, p.minutes) + '</i>') +
    '</div>' + '<p class="pgsub">\u25b2\u25bc = change vs the previous ' + w + '.</p>';
  if (t.cardio_minutes) {
    html += '<p class="pgsub">Plus <b>' + t.cardio_minutes + ' min</b> of cardio' + (t.cardio_km ? ' over <b>' + n1(t.cardio_km) + ' km</b>' : '') + '.</p>';
  }

  /* 2. what went well */
  html += '<div class="pgcard"><div class="pgch"><h3>What went well</h3></div>' +
    (D.good.length ? D.good.map(function (x) { return insightRow(x, 'good'); }).join('')
      : '<p class="wrnote">A quiet ' + w + ' \u2014 rest is part of the plan too.</p>') + '</div>';

  /* 3. focus */
  html += '<div class="pgcard"><div class="pgch"><h3>Focus for next ' + w + '</h3></div>' +
    (D.improve.length ? D.improve.map(function (x) { return insightRow(x, 'focus'); }).join('')
      : '<p class="wrnote">Nothing to change \u2014 keep going.</p>') + '</div>';

  /* 4. ready to go up */
  html += '<div class="pgcard"><div class="pgch"><h3>Ready to go up</h3></div>' +
    '<p class="pgsub">You hit your reps and it felt manageable. Try this next time.</p>' +
    readyRows(D.ready_up || []) + '</div>';

  /* 5. PRs */
  html += '<div class="pgcard"><div class="pgch"><h3>Personal records</h3><span class="pgsub" style="margin:0">' +
    D.prs.length + ' in this ' + w + '</span></div>' + prRows(D.prs) + '</div>';

  /* 6. training chart */
  html += '<div class="pgcard"><div class="pgch"><h3>Your training</h3><button class="pgtab" id="wrTab">Table</button></div>' +
    '<p class="pgsub">Workouts per ' + (D.kind === 'week' ? 'day' : D.kind === 'month' ? 'week' : 'month') + '.</p>' +
    '<div id="wr_chart"></div></div>';

  /* 7. muscles */
  html += '<div class="pgcard"><div class="pgch"><h3>Muscles worked</h3></div>' +
    (D.kind === 'week' ? '' : '<p class="pgsub">Average sets per week.</p>') +
    '<div class="bodycard small" style="background:transparent;padding:0"><div id="wrMap"></div>' +
    '<div class="legend" id="wrLegend"></div></div></div>';

  /* 8. month/year: lifts that went up; year: favourite day, streak, level */
  if (D.kind !== 'week') {
    html += '<div class="pgcard"><div class="pgch"><h3>Lifts that went up</h3></div>' +
      (D.lifts_up.length ? D.lifts_up.map(function (x) {
        return '<div class="pgrow" style="cursor:default"><div><b>' + e(x.name) + '</b><small>estimated 1RM</small></div>' +
          '<span class="v">' + kg(x.from) + ' \u2192 ' + kg(x.to) + '<small>' + U() + '</small></span></div>';
      }).join('') : '<p class="wrnote">No lift beat its best this time \u2014 steady work still builds.</p>') + '</div>';
  }
  if (D.kind === 'year') {
    html += '<div class="pgcard"><div class="pgch"><h3>Your year</h3></div><div class="wrtiles">' +
      tile('Favourite day', D.fav_day || '\u2013', 'most workouts') +
      tile('Longest streak', D.longest_streak_weeks + '<span style="font-size:13px;color:var(--dim)"> w</span>', 'in a row') +
      tile('Level', D.level.start + ' \u2192 ' + D.level.end, D.level.end > D.level.start ? '\u25b2 improved' : 'steady') +
      '</div></div>';
    /* Phase O: the year as a full-screen deck. Only offered once the year has 10+ workouts. */
    if (window.Story && window.Story.ready(D)) {
      var nCards = window.Story.cards(D).length;
      html += '<div class="pgcard"><div class="pgch"><h3>Play your year</h3><span class="pgsub" style="margin:0">' +
        nCards + ' cards</span></div>' +
        '<p class="pgsub">Your year as full-screen cards. Swipe through them and share any one as a picture.</p>' +
        '<button class="stlaunch" id="storyLaunch">Play your year \u203a</button></div>';
    }
  }

  body.innerHTML = html;

  /* chart + toggle */
  drawChart();
  q('wrTab').onclick = function () {
    table = !table; this.textContent = table ? 'Chart' : 'Table'; this.classList.toggle('on', table); buzz(); drawChart();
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
    q('wrLegend').innerHTML = window.legend([['#252a33', 'None'], [c(4), 'Light 1\u20139'], [c(12), 'Solid 10\u201320'], [c(25), 'Heavy 20+']]);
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
  q('wrapTileLab').textContent = 'Wrap-up \u00b7 ' + r.label;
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

window.Wrap = {open: open, close: leave, refreshTile: refreshTile,
  invalidate: function () { var s = q('wrap'); if (!(s && s.classList.contains('on'))) D = null; }};
})();
