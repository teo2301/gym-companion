/* Sollevo "Progress": charts and records for everything you've logged.
 * Data: Store.stats() (workouts, per-exercise records, PR events, bodyweight) + Store.progress() (level and
 * per-muscle sets per week, strength per muscle) + Store.history(name) for one exercise.
 * One period filter (top row) scopes every card. Charts come from charts.js; each card can show a table.
 * Uses page helpers: $, esc, show, openSheet, closeSheet, toast, toastOk, buzz, Store, MN, tierColour, fmtW.
 */
(function () {
'use strict';
var RANGES = [['1m', '1M', 31], ['3m', '3M', 92], ['6m', '6M', 183], ['1y', '1Y', 366], ['all', 'All', 0]];
var range = lsGet('gymProgRange') || '3m', metric = lsGet('gymProgMetric') || 'volume';
/* The Body card: weight (from the weigh-in log) or one of the five measurements (bodyLog, phase K). */
var BODY_SEGS = [['weight', 'Weight'], ['waist', 'Waist'], ['chest', 'Chest'], ['arm', 'Arm'], ['thigh', 'Thigh']];
var bodyMetric = lsGet('gymProgBody') || 'weight';
if (!BODY_SEGS.some(function (m) { return m[0] === bodyMetric; })) bodyMetric = 'weight';
var panel = lsGet('gymProgPanel');
if (panel !== 'goals' && panel !== 'body') panel = 'charts';
var D = null, tables = {};
var prShow = 'lifts';   // Personal records card: 'lifts' (1RM + heaviest, the default) or 'reps' (phase M)
var FRIEND = null;      // {name, mine, back()} while showing a friend's shared Progress (read-only)

function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function q(id) { return document.getElementById(id); }
function e(t) { return window.esc(String(t == null ? '' : t)); }
/* Text in the language (lang/*.json, prog.*): T plain, TH html with escaped values; TL a label that also exists in
 * English arrays here (falls back to it); EX an exercise name; LV a strength level; EF an effort word from the engine. */
function T(k, v) { return window.I18n ? I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? I18n.h(k, v) : k; }
function TL(k, en) { return window.I18n ? I18n.tOr(k, en) : en; }
function EX(n) { return window.I18n ? I18n.exName(n) : n; }
function LV(l) { return TL('level.' + String(l || '').toLowerCase(), l); }
var EFFORT_N = {'Easy': 1, 'Moderate': 2, 'Hard': 3, 'Very hard': 4, 'Max': 5};
function EF(w) { return EFFORT_N[w] ? TL('effort.' + EFFORT_N[w], w) : w; }
function MU(m) { return window.mname ? window.mname(m) : ((window.MN || {})[m] || m); }
/* i18n-keys: prog.range.1m prog.range.3m prog.range.6m prog.range.1y prog.range.all prog.body.weight prog.body.waist
   prog.body.chest prog.body.arm prog.body.thigh prog.g.push prog.g.pull prog.g.legs prog.g.core prog.m.volume
   prog.m.sets prog.m.workouts prog.m.minutes level.beginner level.novice level.intermediate level.advanced level.elite */
/* picked by a condition below. i18n-keys: prog.allTime prog.avgMonth prog.avgWeek prog.best.longest prog.bestE1rm prog.heaviestWeight prog.last8w prog.sinceFirst prog.std prog.stdBw */
// Weights are stored in kg; kg() shows one in the chosen unit (Settings → Units), n1() is a plain number
// (RPE, ratios, values already converted) and cvv() converts without rounding (totals, chart points).
function U() { var G = window.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? w / 0.45359237 : w; }
function n1(v) { var x = Math.round(v * 10) / 10; return window.I18n ? I18n.num(x) : x.toString(); }   // 82,5 in Italian
function kg(w) { return n1(cvv(w)); }
function US() { return '<span style="font-size:13px;color:var(--dim)"> ' + U() + '</span>'; }
function nm(n) { return window.I18n ? I18n.num(n) : n.toLocaleString(); }
function big(n) { return n >= 1e6 ? nm(Math.round(n / 1e5) / 10) + 'M' : n >= 1e4 ? nm(Math.round(n / 1e3)) + 'k' : nm(Math.round(n)); }
function dstr(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function monday(ds) { var d = new Date(ds + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dstr(d); }
function niceDate(ds) { return new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'}); }
function rangeLab(r) { return TL('prog.range.' + r[0], r[1]); }
function cutoff(key) {
  var r = RANGES.filter(function (x) { return x[0] === (key || range); })[0];
  if (!r || !r[2]) return '0000-00-00';
  var d = new Date(); d.setDate(d.getDate() - r[2]); return dstr(d);
}
/* The previous period of the same length, [prevCut, cut). null for All (there is nothing before it). */
function prevCutoff() {
  var r = RANGES.filter(function (x) { return x[0] === range; })[0];
  if (!r || !r[2]) return null;
  var d = new Date(); d.setDate(d.getDate() - 2 * r[2]); return dstr(d);
}
/* "▲ 12%" / "▼ 5%" / "= same" vs the previous period: arrows + words, never colour alone. */
function delta(now, before) {
  if (!before) return now ? T('prog.deltaNew') : T('prog.deltaSame');
  var p = Math.round(100 * (now - before) / before);
  return p > 0 ? '▲ ' + p + '%' : p < 0 ? '▼ ' + (-p) + '%' : T('prog.deltaSame');
}

/* ---------- styles */
function styles() {
  if (q('progCss')) return;
  var s = document.createElement('style'); s.id = 'progCss';
  s.textContent = [
    '.pghead{display:flex;align-items:center;gap:10px;margin:6px 0 14px}.pghead h1{margin:0;flex:1}',
    '.pgback{width:44px;height:44px;border-radius:22px;background:var(--card2);font-size:22px;color:var(--text);flex:none}',
    '.pgrange{display:flex;gap:6px;margin-bottom:14px;background:var(--card);border-radius:14px;padding:4px}',
    '.pgrange button{flex:1;height:36px;border-radius:10px;color:var(--dim);font-weight:700;font-size:14px}.pgrange button.on{background:var(--volt);color:#0c0e12}',
    '.pgtiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}',
    '.pgtiles div{background:var(--card);border-radius:16px;padding:11px 12px;min-width:0}',
    '.pgtiles small{display:block;color:var(--dim);font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.pgtiles b{display:block;font-size:22px;font-weight:800;margin-top:2px;white-space:nowrap}.pgtiles em{display:block;font-style:normal;color:var(--dim);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.pgtiles i{display:block;font-style:normal;font-weight:700;color:var(--text);font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#pgCmpNote{margin:-4px 0 12px;font-size:12px}',
    '.pgcard{background:var(--card);border-radius:20px;padding:14px 14px 12px;margin-bottom:12px}',
    '.pgch{display:flex;align-items:center;gap:8px;margin-bottom:4px}.pgch h3{margin:0;font-size:17px;flex:1}',
    '.pgtab{height:30px;padding:0 10px;border-radius:9px;background:var(--card2);color:var(--dim);font-size:12.5px;font-weight:700}.pgtab.on{color:var(--volt)}',
    '.pgsub{color:var(--dim);font-size:13px;margin:0 0 8px}',
    '.pgseg{display:flex;gap:4px;margin:6px 0 8px;flex-wrap:wrap}.pgseg button{height:30px;padding:0 11px;border-radius:9px;background:var(--card2);color:var(--dim);font-size:13px;font-weight:700}',
    '.pgseg button.on{background:var(--line);color:var(--text)}',
    '.pgsplit{display:flex;height:34px;border-radius:10px;overflow:hidden;gap:2px;margin:8px 0 10px}.pgsplit span{display:flex;align-items:center;justify-content:center;min-width:0;overflow:hidden;white-space:nowrap;font-size:12.5px;font-weight:800;color:#0c0e12}',
    '.pgsplit span.lo{color:var(--text)}.pgsleg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;font-size:13px}.pgsleg div{display:flex;align-items:center;gap:7px;min-width:0}',
    '.pgsleg i{flex:none;width:11px;height:11px;border-radius:3px}.pgsleg b{flex:1}.pgsleg span{color:var(--dim);font-weight:700}',
    '.pggrp{margin-top:4px}.pggh{display:flex;align-items:baseline;gap:8px;margin:6px 2px -2px;font-size:13.5px}.pggh b{flex:1}.pggh span{color:var(--dim);font-size:12.5px;font-weight:700}.pggdef{display:block;color:var(--dim2);font-size:11.5px;margin-top:6px}',
    '.pgnote{color:var(--dim);font-size:13px;margin-top:6px}.pgnote b{color:var(--text)}',
    '.pgrow{display:flex;align-items:center;gap:10px;padding:10px 2px;border-top:1px solid var(--line);cursor:pointer}.pgrow:first-child{border-top:0}',
    '.pgrow div{flex:1;min-width:0}.pgrow b{display:block;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pgrow small{color:var(--dim);font-size:12.5px}',
    '.pgrow .v{flex:none;text-align:right;font-weight:800;font-size:15px}.pgrow .v small{display:block;font-weight:600}',
    '.pgbest{cursor:default}.pgrank{flex:none;width:30px;height:30px;border-radius:9px;background:var(--card2);color:var(--dim);font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center}',
    '.pgtro{flex:none;width:30px;height:30px;border-radius:9px;background:rgba(255,176,32,.14);display:flex;align-items:center;justify-content:center}',
    '.prtag{display:inline-block;padding:1px 6px;border-radius:6px;background:rgba(255,176,32,.14);color:var(--pr);font-size:11px;font-weight:800;letter-spacing:.02em}',
    '.pgmore{width:100%;height:40px;border-radius:12px;background:var(--card2);color:var(--text);font-weight:700;margin-top:8px}',
    '.pgcut{display:none!important}.pgmore.fold:after{content:"";display:inline-block;width:6px;height:6px;margin:0 0 3px 9px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);transition:transform .3s}',
    '.pgmore.fold[aria-expanded=true]:after{transform:rotate(-135deg);margin-bottom:-1px}',
    '.pgbw{display:flex;gap:8px;margin-top:10px}.pgbw input{flex:1;margin:0;height:42px}.pgbw button{flex:none;height:42px;padding:0 16px;border-radius:12px;background:var(--volt);color:#0c0e12;font-weight:700}',
    '.pgopen{width:100%;height:48px;border-radius:16px;background:var(--card2);color:var(--text);font-weight:700;font-size:15px;margin-top:10px}',
    '.pgopen span{color:var(--volt)}',
    /* photo evolution */
    '.evo{position:relative;aspect-ratio:3/4;max-width:280px;margin:6px auto 8px;border-radius:16px;overflow:hidden;background:#0b0d11;box-shadow:inset 0 0 0 1px var(--line)}',
    '.evo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}',
    '.evo input[type=range]{position:absolute;left:10px;right:10px;bottom:8px;width:calc(100% - 20px);margin:0;accent-color:var(--volt)}',
    '.evl{position:absolute;top:8px;font-size:11px;font-weight:800;background:rgba(8,10,12,.82);padding:3px 7px;border-radius:8px}.evl.l{left:8px}.evl.r{right:8px}',
    '.evosel{display:flex;gap:8px;margin:4px 0}.evosel select{flex:1;min-width:0;background:var(--card2);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:8px 28px 8px 8px;font-size:13px;-webkit-appearance:none;appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%226%22%3E%3Cpath d=%22M1 1l4 4 4-4%22 fill=%22none%22 stroke=%22%238d94a0%22 stroke-width=%221.6%22/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center}',
    /* charts */
    '.cwrap{position:relative}.cwrap svg{display:block;overflow:visible;user-select:none;-webkit-user-select:none}',
    '.cax{fill:#8d94a0;font:11px system-ui,-apple-system,sans-serif}.clab{fill:#eef0f3;font:700 12px system-ui,-apple-system,sans-serif}',
    '.ctip{position:absolute;z-index:5;pointer-events:none;background:#20252e;border:1px solid #2a303a;border-radius:10px;padding:6px 10px;box-shadow:0 6px 18px rgba(0,0,0,.45);white-space:nowrap}',
    '.ctip .ctv{font-weight:800;font-size:15px;color:#eef0f3}.ctip .ctl{font-size:12px;color:#8d94a0;display:flex;align-items:center;gap:6px}',
    '.ctip i{display:inline-block;width:10px;height:2px;border-radius:1px}',
    '.cempty{color:var(--dim);font-size:14px;margin:10px 2px}',
    '.chb{display:flex;flex-direction:column;gap:7px;margin-top:4px}.chbr{display:grid;grid-template-columns:92px 1fr auto;align-items:center;gap:8px}',
    '.chbr.tap{cursor:pointer}.chbl{font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.chbt{position:relative;height:12px;border-radius:6px;background:var(--card2);overflow:hidden}',
    '.chbband{position:absolute;top:0;bottom:0;background:rgba(238,240,243,.10);border-left:1px solid rgba(238,240,243,.25);border-right:1px solid rgba(238,240,243,.25)}',
    '.chbf{position:absolute;left:0;top:2px;bottom:2px;border-radius:0 4px 4px 0;background:var(--volt)}',
    '.chbv{font-size:12.5px;color:var(--dim);white-space:nowrap;text-align:right;min-width:44px}',
    '.chbkey{display:flex;align-items:center;gap:6px;color:var(--dim);font-size:12px}.chbkey i{width:16px;height:10px;border-radius:3px;background:rgba(238,240,243,.10);border:1px solid rgba(238,240,243,.25)}',
    '.ctbl{max-height:320px;overflow:auto;margin-top:4px}.ctbl table{width:100%;border-collapse:collapse;font-size:13.5px}',
    '.ctbl th{color:var(--dim);font-weight:700;text-align:left;padding:6px 4px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--card)}',
    '.ctbl td{padding:6px 4px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}'
  ].join('\n');
  document.head.appendChild(s);
}

/* ---------- screen */
function ensureScreen() {
  if (q('prog')) return;
  var sec = document.createElement('section'); sec.className = 'screen'; sec.id = 'prog';
  sec.innerHTML = '<div class="wrap"><div class="navhead"><h1 id="pgTitle">' + TH('nav.progress') + '</h1>' +
    '<button class="setbtn navsearch" id="navSearchProg" type="button" aria-label="' + TH('nav.searchHint') + '">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg><span>' + TH('nav.search') + '</span></button></div>' +
    '<p class="pgsub" id="pgFriend" style="display:none"></p>' +
    '<div class="pgseg pgnav" id="pgSeg" role="tablist" aria-label="' + TH('prog.sectionAria') + '">' +
    '<button type="button" data-s="charts" class="on" role="tab" aria-selected="true">' + TH('prog.tab.charts') + '</button>' +
    '<button type="button" data-s="goals" role="tab" aria-selected="false">' + TH('prog.tab.goals') + '</button>' +
    '<button type="button" data-s="body" role="tab" aria-selected="false">' + TH('prog.tab.body') + '</button></div>' +
    '<div class="pgrange" id="pgRange" role="tablist" aria-label="' + TH('prog.period') + '"></div><div id="pgBody"><div class="skel" style="height:120px"></div></div>' +
    '<div id="pgGoals" hidden></div></div>';
  var home = q('home'); home.parentNode.insertBefore(sec, home.nextSibling);
  q('pgRange').innerHTML = RANGES.map(function (r) { return '<button data-r="' + r[0] + '" class="' + (r[0] === range ? 'on' : '') + '">' + e(rangeLab(r)) + '</button>'; }).join('');
  q('pgRange').onclick = function (ev) {
    var r = ev.target.getAttribute && ev.target.getAttribute('data-r'); if (!r) return;
    range = r; lsSet('gymProgRange', r); buzz();
    Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-r') === r); });
    render();
  };
  q('pgSeg').onclick = function (ev) {
    var s = ev.target.getAttribute && ev.target.getAttribute('data-s'); if (!s || s === panel) return;
    buzz(); setPanel(s); q('prog').scrollTop = 0;
  };
}
/* Charts / Goals / Body: one sticky segment, three sections of the same Progress tab. */
function setPanel(s) {
  panel = s === 'goals' || s === 'body' ? s : 'charts';
  lsSet('gymProgPanel', panel);
  var seg = q('pgSeg');
  if (seg) Array.prototype.forEach.call(seg.children, function (b) {
    var on = b.getAttribute('data-s') === panel;
    b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  var body = q('pgBody'), goals = q('pgGoals'), rangeEl = q('pgRange');
  if (body) { body.hidden = panel === 'goals'; body.classList.toggle('bodyonly', panel === 'body'); }
  if (goals) goals.hidden = panel !== 'goals';
  if (rangeEl) rangeEl.hidden = panel === 'goals';
  if (panel === 'goals') renderGoals();
  if (panel === 'body') renderBodyOnly();
}
/* back to home, then let the page put you wherever the live state says (e.g. a running workout) */
function leave() {
  var back = FRIEND && FRIEND.back;
  if (FRIEND) { FRIEND = null; D = null; }
  window.show('home'); if (typeof window.render === 'function') window.render();
  if (back) setTimeout(back, 250);
}
/* ---------- Goals and Body panels (nav phase) ---------------- */
/* The Goals section is the full list of the lift goals phase L already stores and draws on Home and
 * in an exercise's card; nothing new is stored. Rows come from Goals.sheetRows so the wording and the
 * tap target match the "See all" sheet. Body is the existing Body card, shown alone (see .bodyonly). */
function renderGoals() {
  var box = q('pgGoals'); if (!box) return;
  if (FRIEND || !(window.Goals && Goals.ensure)) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.liftGoals') + '</h3></div><p class="pgsub">' + TH('prog.goalsSub') + '</p><div class="pgskel skel"></div></div>';
  Goals.ensure().then(function (rows) {
    if (!q('pgGoals')) return;
    if (!rows || !rows.length) {
      box.innerHTML = '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.liftGoals') + '</h3></div>' +
        '<p class="pgsub">' + TH('prog.noGoals') + '</p>' +
        '<button class="pgopen" id="pgGoalPick">' + TH('prog.findExercise') + ' <span>›</span></button></div>';
      if (q('pgGoalPick')) q('pgGoalPick').onclick = function () {
        buzz(); setPanel('charts');
        var ex = q('pg_ex'); if (ex) ex.scrollIntoView({block: 'center'});
        q('prog').scrollTop = 0;
        setTimeout(function () { var e = q('pg_ex'); if (e) e.scrollIntoView({block: 'center'}); }, 60);
      };
      return;
    }
    box.innerHTML = '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.liftGoals') + '</h3><span class="pgsub" style="margin:0">' +
      TH('prog.goalsCount', {n: rows.length, max: Goals.MAX || 3}) + '</span></div>' +
      '<p class="pgsub">' + TH('prog.goalsTap') + '</p>' +
      Goals.sheetRows(rows) + '</div>';
    Goals.wireSheetRows(box);
  }).catch(function () { box.innerHTML = '<p class="cempty">' + TH('prog.goalsErr') + '</p>'; });
}
function renderBodyOnly() {
  if (!D) return;
  if (!q('pg_bw') && !FRIEND) render();
  var seg = q('pgBodySeg'); if (seg && !seg.dataset.wired) {
    /* render() already wires the metric tabs; nothing to add. */
    seg.dataset.wired = '1';
  }
}

function setHead() {
  q('pgTitle').textContent = FRIEND ? (FRIEND.mine ? T('prog.mineTitle') : T('prog.friendTitle', {name: FRIEND.name})) : T('nav.progress');
  q('pgFriend').style.display = FRIEND ? '' : 'none';
  q('pgFriend').textContent = FRIEND ? (FRIEND.mine ? T('prog.friendSubMine') : T('prog.friendSub', {name: FRIEND.name})) : '';
}
/* A friend's Progress: the same cards, drawn from their shared snapshot, nothing editable or tappable into detail. */
function openFriend(o) {
  styles(); ensureScreen();
  FRIEND = {name: String(o.name || T('prog.friend')), mine: !!o.mine, back: o.back, week: o.week || null};
  var d = o.data || {}, st = d.stats || {};
  D = {stats: {workouts: st.workouts || [], exercises: st.exercises || [], prs: st.prs || [], bodyweight: []}, prog: d.prog || null, bodyLog: []};
  setHead(); panel = 'charts'; setPanel('charts'); window.show('prog'); q('pgBody').style.opacity = 1; render();
}
function open() {
  styles(); ensureScreen();
  if (FRIEND) { FRIEND = null; D = null; }
  setHead();
  window.show('prog');
  q('pgBody').style.opacity = D ? 0.5 : 1;          // refetch keeps the frame
  Promise.all([Store.stats(), Store.progress(), Store.get('bodyLog'), Store.get('workoutRatings'),
    Store.sessions ? Store.sessions() : null]).then(function (v) {
    D = {stats: v[0], prog: v[1], bodyLog: window.BodyMeas ? window.BodyMeas.clean(v[2]) : [],
      ratings: v[3] || {}, sessions: v[4] || null}; q('pgBody').style.opacity = 1; render();
  }).catch(function (err) { q('pgBody').innerHTML = '<p class="pgsub">' + TH('prog.loadErr', {err: err.message}) + '</p>'; });
}

function card(id, title, sub, extra) {
  return '<div class="pgcard pgcard-' + id + '"><div class="pgch"><h3>' + title + '</h3><button class="pgtab" data-tab="' + id + '">' + TH('prog.table') + '</button></div>' +
    (sub ? '<p class="pgsub">' + sub + '</p>' : '') + (extra || '') + '<div id="pg_' + id + '"></div><div class="pgnote" id="pgn_' + id + '"></div></div>';
}

/* Photos are optional and private: the evolution card compares any two saved photos. The Character /
 * Progress switch, the Slider / Side by side mode and the weight under each photo live in photocmp.js. */
function drawEvolution() {
  var box = q('pg_evo');
  if (!box) return;
  if (window.PhotoCmp) { window.PhotoCmp.mount(box, box.parentNode); return; }
  if (box.parentNode) box.parentNode.style.display = 'none';   // older cached app: no comparison to show
}

/* Strength per kg bodyweight (phase T): one line at the top of the Strength card. The ratio is the
 * standards' own (GymCore.bwRatio through bwStrength); "was" is the same lift's best e1RM about 12 weeks
 * back over the bodyweight written around then. A friend's bodyweight is never shared, so no line there. */
function bwLineText(st, pr) {
  var G = window.GymCore;
  if (!G || !G.bwStrength || FRIEND || !pr || !pr.muscles) return '';
  var x = G.bwStrength(pr.muscles, (D && D.sessions) || null, st && st.bodyweight, {
    bodyweight: pr.bodyweight, sex: pr.benchmarks && pr.benchmarks.sex, now: Date.now()});
  if (!x) return '';
  function two(v) { var x = Math.round(v * 100) / 100; return window.I18n ? I18n.num(x, {minimumFractionDigits: 2, maximumFractionDigits: 2}) : x.toFixed(2); }
  var txt = TH('prog.bwRatio', {lift: EX(x.lift), r: two(x.ratio)}) + (x.loaded ? ' ' + TH('prog.bwLoaded') : '') +
    (G.perDumbbell && G.perDumbbell(x.lift) ? ' ' + TH('prog.perDumbbell') : '');
  if (x.then) {
    var d = new Date(x.then.date + 'T12:00:00');
    var lab = d.toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {month: 'short'}) + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
    txt += ' ' + (x.then.ratio === x.ratio ? TH('prog.bwSame', {m: lab}) : TH('prog.bwWas', {r: two(x.then.ratio), m: lab}));
  }
  txt += '.';
  if (x.approx) txt += ' ' + TH('prog.bwApprox');
  return txt;
}

function render() {
  if (!D) return;
  if (FRIEND && panel !== 'charts') { panel = 'charts'; lsSet('gymProgPanel', 'charts'); }
  var seg = q('pgSeg'); if (seg) seg.style.display = FRIEND ? 'none' : '';
  var st = D.stats, pr = D.prog, cut = cutoff();
  var W = st.workouts.filter(function (w) { return w.date >= cut; });
  // Personal records: the default list is the two lift records only (phase M keeps rep records on their own filter)
  var P = st.prs.filter(function (p) { return p.kind !== 'reps' && p.date >= cut; });
  var RP = st.prs.filter(function (p) { return p.kind === 'reps' && p.date >= cut; });
  // Session ratings (phase R): device-local, joined to the workouts by date + title for the period
  var rated = (D.sessions && window.Ratings) ? Ratings.list(D.sessions, D.ratings, cut, '') : [];
  var ratedBy = {};
  rated.forEach(function (r) { var k = r.date + '|' + r.title; if (ratedBy[k] == null) ratedBy[k] = r.stars; });
  var weeksAll = (pr && pr.weeks) || [];
  var LW = weeksAll.filter(function (w) { return w.week >= monday(cut === '0000-00-00' ? '1970-01-05' : cut); });
  var spanWeeks = Math.max(1, cut === '0000-00-00'
    ? (W.length ? Math.ceil((Date.now() - new Date(W[0].date + 'T00:00:00')) / 6048e5) : 1)
    : Math.round(RANGES.filter(function (r) { return r[0] === range; })[0][2] / 7));
  var vol = W.reduce(function (a, w) { return a + w.volume; }, 0), sets = W.reduce(function (a, w) { return a + w.sets; }, 0);
  var mins = W.reduce(function (a, w) { return a + (w.minutes || 0); }, 0);
  var lvNow = pr && pr.overall ? pr.overall.lv : 0, lvThen = LW.length ? LW[0].lv : lvNow, dlv = lvNow - lvThen;
  var pcut = prevCutoff(), rlab = rangeLab(RANGES.filter(function (r) { return r[0] === range; })[0]);
  var PW = pcut ? st.workouts.filter(function (w) { return w.date >= pcut && w.date < cut; }) : [];
  var PP = pcut ? st.prs.filter(function (p) { return p.kind !== 'reps' && p.date >= pcut && p.date < cut; }).length : 0;
  var hasPrev = pcut && st.workouts.some(function (w) { return w.date < cut; });
  function sum(L, k) { return L.reduce(function (a, w) { return a + (w[k] || 0); }, 0); }
  /* Level: how much the level moved during the previous period (levels, not %). */
  function lvCmp() {
    if (!pcut) return '';
    if (!hasPrev) return '<i title="' + TH('prog.noPrevTitle') + '">' + TH('prog.firstPeriod', {p: rlab}) + '</i>';
    var PL = weeksAll.filter(function (w) { return w.week >= monday(pcut) && w.week < monday(cut); });
    var d = PL.length ? lvThen - PL[0].lv : 0;
    return '<i title="' + TH('prog.lvPrevTitle', {p: rlab}) + '">' + (d > 0 ? TH('prog.lvPrevUp', {d: d, p: rlab}) : d < 0 ? TH('prog.lvPrevDown', {d: -d, p: rlab}) : TH('prog.lvPrevSame', {p: rlab})) + '</i>';
  }
  function cmp(now, before, fmt) {
    if (!pcut) return '';
    if (!hasPrev) return '<i title="' + TH('prog.noPrevTitle') + '">' + TH('prog.firstPeriod', {p: rlab}) + '</i>';
    return '<i title="' + TH('prog.prevTitle', {p: rlab, v: fmt ? fmt(before) : before}) + '">' + delta(now, before) + '</i>';
  }

  var html = '<div class="pgtiles">' +
    tile(T('prog.m.workouts'), W.length, T('prog.perWeek', {n: Math.round(10 * W.length / spanWeeks) / 10}), cmp(W.length, PW.length)) +
    tile(T('prog.m.volume'), big(cvv(vol)) + US(), W.length ? T('prog.each', {v: big(cvv(vol / W.length)) + ' ' + U()}) : '–',
      cmp(vol, sum(PW, 'volume'), function (v) { return big(cvv(v)) + ' ' + U(); })) +
    tile(T('prog.m.sets'), big(sets), W.length ? T('prog.each', {v: Math.round(sets / W.length)}) : '–', cmp(sets, sum(PW, 'sets'))) +
    tile(T('prog.m.minutes'), mins >= 600 ? Math.round(mins / 60) + ' h' : mins + ' min', W.length && mins ? T('prog.each', {v: Math.round(mins / W.length) + ' min'}) : '–',
      cmp(mins, sum(PW, 'minutes'), function (v) { return v + ' min'; })) +
    tile(T('prog.tile.prs'), P.length, P.length ? T('prog.latest', {d: niceDate(P[P.length - 1].date).replace(/ \d{4}$/, '')}) : T('prog.keepPushing'), cmp(P.length, PP)) +
    tile(T('prog.tile.level'), 'LV ' + lvNow, dlv > 0 ? T('prog.lvUpPeriod', {d: dlv}) : dlv < 0 ? T('prog.lvDownPeriod', {d: -dlv}) : T('prog.noChange'),
      lvCmp()) + '</div>';
  if (pcut) html += '<p class="pgsub" id="pgCmpNote">' + TH('prog.cmpNote', {p: rlab}) + '</p>';
  if (!FRIEND) html += '<button class="pgopen" id="openWrap"><svg class="pgi" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16v11H4z"/><path d="M3 5.5h18V9H3z"/><path d="M12 5.5V20"/><path d="M12 5.5c-1.2-2.6-5-2.6-5 0 0 1 .8 1.5 2 1.5z"/><path d="M12 5.5c1.2-2.6 5-2.6 5 0 0 1-.8 1.5-2 1.5z"/></svg><span id="wrapTileLab">' + TH('wrap.title') + '</span><i class="wrnew" id="wrapNew" hidden>' + TH('prog.new') + '</i></button>';
  if (window.Trophy) html += '<button class="pgopen" id="pgTrophy"><svg class="pgi" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H4.5v1.5A3.5 3.5 0 0 0 8 10"/><path d="M16 5h3.5v1.5A3.5 3.5 0 0 1 16 10"/><path d="M12 13v4"/><path d="M8.5 20h7"/><path d="M10 17h4l1 3H9z"/></svg><span>' + TH('prog.trophyWall') + '</span></button>';

  if (!FRIEND && window.GymCore && GymCore.sprintRecords) {
    var sr = GymCore.sprintRecords(D.sessions || []);
    if (sr.dist.length || sr.protocols.length) {
      html += '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.card.sprint') + '</h3></div><p class="pgsub">' + TH('prog.card.sprintSub') + '</p>' +
        sr.dist.map(function (r) {
          return '<div class="pgrow"><div><b>' + r.m + ' m</b><small>' + e(EX(r.ex)) + '</small></div><span class="v">' + n1(r.sec) + '<small>s</small></span></div>';
        }).join('') +
        sr.protocols.map(function (r) {
          return '<div class="pgrow"><div><b>' + r.on + '/' + r.off + '</b><small>' + e(EX(r.ex)) + '</small></div><span class="v">' + r.rd + '<small>' + T('prog.sprint.rounds') + '</small></span></div>';
        }).join('') + '</div>';
    }
  }
  html += card('train', TH('prog.card.train'), null, '<div class="pgseg" id="pgMetric">' +
    ['volume', 'sets', 'workouts', 'minutes'].map(function (m) {
      return '<button data-m="' + m + '" class="' + (m === metric ? 'on' : '') + '">' + TH('prog.m.' + m) + '</button>'; }).join('') + '</div>');
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.card.best') + '</h3><span class="pgsub" style="margin:0">' + TH('prog.inPeriod') + '</span></div>' +
    '<div class="pgseg" id="pgBest">' + BEST.map(function (b) { return '<button data-b="' + b[0] + '" class="' + (b[0] === bestBy ? 'on' : '') + '">' + e(TL(b[3], b[1])) + '</button>'; }).join('') +
    '</div><div id="pg_best"></div><div class="pgrate" id="pg_bestRate" style="display:none"></div></div>';
  html += card('cal', TH('prog.card.cal'), TH('prog.card.calSub'));
  if (!FRIEND) html += card('evo', TH('prog.card.evo'), TH('prog.card.evoSub'));
  html += card('mus', TH('prog.card.mus'), TH('prog.card.musSub'));
  html += card('split', TH('prog.card.split'), TH('prog.card.splitSub'));
  html += card('str', TH('prog.card.str'), FRIEND ? TH('prog.card.strSubFriend') : TH('prog.card.strSub'),
    FRIEND ? '' : (function () { var t = bwLineText(st, pr); return t ? '<p class="pgnote" id="pg_strBw">' + t + '</p>' : ''; })());
  if (!FRIEND) html += card('bw', TH('prog.tab.body'), null, '<div class="pgseg" id="pgBodySeg" role="group" aria-label="' + TH('prog.bodyMetric') + '">' +
    BODY_SEGS.map(function (m) { return '<button type="button" data-b="' + m[0] + '" class="' + (m[0] === bodyMetric ? 'on' : '') + '">' + e(TL('prog.body.' + m[0], m[1])) + '</button>'; }).join('') + '</div>');
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.card.prs') + '</h3><span class="pgsub" id="pgPrCount" style="margin:0">' +
    TH('prog.nInPeriod', {n: prShow === 'reps' ? RP.length : P.length}) + '</span></div>' +
    '<div class="pgseg" id="pgPrSeg">' + [['lifts', T('prog.lifts')], ['reps', T('prog.repPrs')]].map(function (m) {
      return '<button type="button" data-p="' + m[0] + '" class="' + (m[0] === prShow ? 'on' : '') + '">' + m[1] + '</button>'; }).join('') +
    '</div><div id="pg_prs"></div></div>';
  html += '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.card.ex') + '</h3></div><input class="search" id="pgSearch" placeholder="' + (FRIEND ? TH('prog.searchEx') : TH('prog.searchMyEx')) + '" autocomplete="off" style="margin:6px 0 4px"><div id="pg_ex"></div></div>';
  if (!FRIEND) html += '<div class="pgcard pgcard-cal"><div class="pgch"><h3>' + TH('prog.card.calendar') + '</h3><span class="pgsub" style="margin:0">' + TH('prog.tapDay') + '</span></div><div id="meCal"></div></div>';
  q('pgBody').innerHTML = html;
  if (!FRIEND) drawEvolution();
  if (window.GymProfile && GymProfile.renderCalendar && q('meCal')) GymProfile.renderCalendar(q('meCal'));
  if (window.Wrap) Wrap.refreshTile();
  if (q('openWrap')) q('openWrap').onclick = function () { buzz(); if (window.Wrap) Wrap.open(); };
  setPanel(panel);

  /* training per week */
  var buckets = bucketize(W, cut);
  function drawTrain() {
    var lab = {volume: ' ' + U(), sets: ' ' + T('prog.unit.sets'), workouts: '', minutes: ' min'}[metric];
    var items = buckets.list.map(function (b, i) {
      return {x: new Date(b.key + 'T12:00:00').getTime(), y: metric === 'volume' ? cvv(b.volume) : b[metric], now: i === buckets.list.length - 1,
        label: buckets.monthly ? new Date(b.key + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {month: 'short'}) : null,
        tip: (buckets.monthly ? new Date(b.key + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {month: 'long', year: 'numeric'}) : T('prog.weekOf', {d: niceDate(b.key)})) +
          (metric === 'workouts' ? '' : ' · ' + T('prog.nWorkouts', {n: b.workouts}))};
    });
    tables.train = function (box) { Charts.table(box, [buckets.monthly ? T('prog.col.month') : T('prog.col.weekOf'), T('prog.m.workouts'), T('prog.m.sets'), T('prog.col.volume', {u: U()}), T('prog.col.timeMin')],
      buckets.list.slice().reverse().map(function (b) { return [buckets.monthly ? b.key.slice(0, 7) : b.key, b.workouts, b.sets, nm(Math.round(cvv(b.volume))), b.minutes]; })); };
    if (isTable('train')) tables.train(q('pg_train'));
    else Charts.bars(q('pg_train'), {items: items, unit: lab, yFmt: metric === 'workouts' ? function (v) { return String(Math.round(v)); } : null,
      emptyText: T('prog.noWorkouts')});
    if (isTable('train')) clip(q('pg_train'), 'tr + tr', 6);
    var avg = buckets.list.length ? buckets.list.reduce(function (a, b) { return a + (metric === 'volume' ? cvv(b.volume) : b[metric]); }, 0) / buckets.list.length : 0;
    q('pgn_train').innerHTML = TH(buckets.monthly ? 'prog.avgMonth' : 'prog.avgWeek', {v: (metric === 'workouts' ? nm(Math.round(avg * 10) / 10) : big(avg)) + lab});
  }
  drawTrain();
  q('pgMetric').onclick = function (ev) {
    var m = ev.target.getAttribute && ev.target.getAttribute('data-m'); if (!m) return;
    metric = m; lsSet('gymProgMetric', m); buzz();
    Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-m') === m); });
    drawTrain();
  };

  /* Trophy wall (phase S): one all-time screen, the same read-only for a friend's shared snapshot. */
  if (q('pgTrophy')) q('pgTrophy').onclick = function () {
    buzz();
    if (FRIEND) {
      var back = FRIEND.back, name = FRIEND.name, mine = FRIEND.mine, data = FRIEND.data;
      Trophy.openSnapshot(data, {name: name, mine: mine, readOnly: true, back: back});
      return;
    }
    Trophy.open({back: function () { open(); }});
  };
  /* best workouts: top 5 by volume / sets / length within the period */
  function ratedChip(w) {
    var n = ratedBy[w.date + '|' + w.title];
    return n ? ' \u00b7 <span role="img" aria-label="' + TH('prog.outOf5', {n: n}) + '">' + Ratings.stars(n) + '</span>' : '';
  }
  function drawBest() {
    var key = bestBy, unit = key === 'volume' ? U() : key === 'sets' ? T('prog.unit.sets') : BEST.filter(function (b) { return b[0] === key; })[0][2];
    var list = W.filter(function (w) { return w[key] > 0; }).slice().sort(function (a, b) { return b[key] - a[key] || (a.date < b.date ? 1 : -1); }).slice(0, 5);
    q('pg_best').innerHTML = list.length ? list.map(function (w, i) {
      return '<div class="pgrow pgbest"><span class="pgrank">' + (i + 1) + '</span><div><b>' + e(w.title) + '</b><small>' + e(niceDate(w.date)) + ' · ' +
        e(T('prog.nSets', {n: w.sets})) + ' · ' + (w.minutes ? w.minutes + ' min' : e(T('prog.untimed'))) + ratedChip(w) + '</small></div><span class="v">' + (key === 'volume' ? nm(Math.round(cvv(w.volume))) : w[key]) + '<small>' + e(unit) + '</small></span></div>';
    }).join('') : '<p class="cempty">' + TH('prog.noWorkouts') + '</p>';
    clip(q('pg_best'), '.pgrow', 3);
    var rl = q('pg_bestRate');
    if (rl && window.Ratings) {
      var sum = Ratings.summary(rated);
      rl.innerHTML = Ratings.line(sum);
      rl.style.display = sum.count ? '' : 'none';
    }
  }
  drawBest();
  q('pgBest').onclick = function (ev) {
    var b = ev.target.getAttribute && ev.target.getAttribute('data-b'); if (!b) return;
    bestBy = b; lsSet('gymProgBest', b); buzz();
    Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x.getAttribute('data-b') === b); });
    drawBest();
  };

  /* consistency calendar (always the last 26 weeks, or the range if shorter) */
  var days = {}; st.workouts.forEach(function (w) { days[w.date] = (days[w.date] || 0) + w.sets; });
  var calWeeks = range === '1m' ? 5 : range === '3m' ? 13 : 26;
  tables.cal = function (box) { Charts.table(box, [T('prog.col.date'), T('prog.col.workout'), T('prog.m.sets')], st.workouts.filter(function (w) { return w.date >= cut; }).slice().reverse().map(function (w) { return [w.date, w.title, w.sets]; })); };
  if (isTable('cal')) tables.cal(q('pg_cal'));
  else Charts.calendar(q('pg_cal'), {days: days, weeks: calWeeks, fmt: function (v) { return T('prog.nSets', {n: v}); }});
  if (isTable('cal')) clip(q('pg_cal'), 'tr + tr', 6);
  var trained = Object.keys(days).filter(function (d) { return d >= cut; }).length;
  var wkS = FRIEND ? FRIEND.week : (window.plan && plan.week);
  q('pgn_cal').innerHTML = TH('prog.trainingDays', {n: trained}) + (D.prog && wkS ? ' · ' + TH('prog.streak', {n: wkS.streak_weeks}) : '') + '.';

  /* muscles trained: average weekly sets per muscle over the period */
  var mSum = {}, nW = Math.max(1, LW.length);
  LW.forEach(function (w) { Object.keys(w.sets || {}).forEach(function (m) { mSum[m] = (mSum[m] || 0) + w.sets[m]; }); });
  var names = window.MN || {};
  var mItems = Object.keys(names).map(function (m) { return {id: m, label: MU(m), value: Math.round(10 * (mSum[m] || 0) / nW) / 10}; })
    .sort(function (a, b) { return b.value - a.value; });
  mItems.forEach(function (it) { it.text = T('prog.perWk', {v: it.value}); });
  tables.mus = function (box) { Charts.table(box, [T('prog.col.muscle'), T('prog.col.setsPerWeek')], mItems.map(function (i) { return [i.label, i.value]; })); };
  if (isTable('mus')) tables.mus(q('pg_mus'));
  else Charts.hbars(q('pg_mus'), {items: mItems, max: Math.max(22, mItems.length ? mItems[0].value : 0), band: [10, 20], bandLabel: T('prog.band'),
    emptyText: T('prog.musEmpty')});
  clip(q('pg_mus'), isTable('mus') ? 'tr + tr' : '.chbr', 6);
  var low = mItems.filter(function (i) { return i.value < 10 && i.value > 0; }).slice(-3).map(function (i) { return i.label; });
  var zero = mItems.filter(function (i) { return !i.value; }).map(function (i) { return i.label; });
  q('pgn_mus').innerHTML = LW.length ? (low.length ? TH('prog.couldUseMore', {list: low.join(', ')}) + ' ' : '') + (zero.length ? TH('prog.notTrained', {list: zero.slice(0, 4).join(', ') + (zero.length > 4 ? '…' : '')}) : '') : '';

  /* training split: one segmented bar = share of the period's sets per group */
  var SP = splitShares(LW);
  tables.split = function (box) { Charts.table(box, [T('prog.col.group'), T('prog.m.sets'), T('prog.col.share')], SP.items.map(function (i) { return [i.label, i.sets, i.pct]; })); };
  if (isTable('split')) tables.split(q('pg_split'));
  else if (!SP.total) q('pg_split').innerHTML = '<p class="cempty">' + TH('prog.noSets') + '</p>';
  else q('pg_split').innerHTML = '<div class="pgsplit" role="img" aria-label="' + TH('prog.splitAria', {list: SP.items.map(function (i) { return i.label + ' ' + i.pct + '%'; }).join(', ')}) + '">' +
      SP.items.filter(function (i) { return i.sets > 0; }).map(function (i) {
        return '<span data-g="' + i.id + '" class="' + (i.shade < .5 ? 'lo' : '') + '" style="flex:' + i.sets + ' 1 0;background:' + splitColor(i.shade) + '">' +
          (i.pct >= 16 ? i.label + ' ' + i.pct + '%' : i.pct >= 7 ? i.pct + '%' : '') + '</span>'; }).join('') + '</div>' +
    '<div class="pgsleg">' + SP.items.map(function (i) {
      return '<div><i style="background:' + splitColor(i.shade) + '"></i><b>' + i.label + '</b><span>' + i.pct + '% · ' + i.sets + '</span></div>'; }).join('') + '</div>';
  var spTop = SP.items.slice().sort(function (a, b) { return b.sets - a.sets; })[0];
  q('pgn_split').innerHTML = !SP.total ? '' : spTop.share > 45
    ? TH('prog.dominates', {g: spTop.label, p: spTop.pct}) + ' ' + splitAdvice(SP.items.filter(function (i) { return i !== spTop; }))
    : TH('prog.balanced');
  if (SP.total) q('pgn_split').innerHTML += '<small class="pggdef">' + TH('prog.groupDefs') + '</small>';

  /* strength by muscle */
  var mus = (pr && pr.muscles) || {};
  var sItems = Object.keys(mus).map(function (m) {
    var x = mus[m];
    return {label: MU(m), value: Math.max(0, x.score), color: window.tierColour ? tierColour(x) : null,
      text: LV(x.level) + (x.e1rm ? ' · ' + kg(x.e1rm) + ' ' + U() : ''), lift: x.lift, raw: x,
      onclick: FRIEND ? null : function () { exerciseSheet(x.lift); }};
  }).sort(function (a, b) { return b.value - a.value; });
  tables.str = function (box) { Charts.table(box, [T('prog.col.muscle'), T('prog.col.level'), T('prog.col.bestLift'), T('prog.col.e1rm', {u: U()})], sItems.map(function (i) { return [i.label, LV(i.raw.level), EX(i.lift), kg(i.raw.e1rm)]; })); };
  if (isTable('str')) tables.str(q('pg_str'));
  else Charts.hbars(q('pg_str'), {items: sItems, max: 5, emptyText: T('prog.strEmpty')});
  clip(q('pg_str'), isTable('str') ? 'tr + tr' : '.chbr', 5);
  q('pgn_str').innerHTML = pr && pr.strongest ? TH('prog.strongest', {a: MU(pr.strongest), b: MU(pr.weakest)}) : '';

  /* body: weight from the weigh-in log, or a measurement from bodyLog (phase K) — same chart + table */
  if (!FRIEND) drawBw();
  function drawBw() {
  var isW = bodyMetric === 'weight';
  var M = window.BodyMeas;
  var lab = isW ? U() : 'cm', mname = isW ? T('prog.body.weight') : TL('prog.body.' + bodyMetric, T('prog.measurement'));
  var all = isW ? (st.bodyweight || []).map(function (b) { return {date: b.date, v: cvv(b.kg)}; })   // shown unit
    : (M ? M.series(D.bodyLog || [], bodyMetric) : []);
  var V = all.filter(function (b) { return b.date >= cut; });
  var fmt = n1;                                   // weights were converted above; cm stay cm
  tables.bw = function (box) { Charts.table(box, [T('prog.col.date'), mname + ' (' + lab + ')'], V.slice().reverse().map(function (b) { return [b.date, fmt(b.v)]; })); };
  if (isTable('bw')) tables.bw(q('pg_bw'));
  else Charts.line(q('pg_bw'), {points: V.map(function (b) { return {x: new Date(b.date + 'T12:00:00').getTime(), y: b.v, label: niceDate(b.date)}; }),
    unit: ' ' + lab, yFmt: fmt, emptyText: (isW && !Store.canLogBodyweight) ? T('prog.noWeighIns')
      : isW ? T('prog.logWeightBelow')
      : T('prog.logMeasBelow', {m: mname.toLowerCase()})});
  if (isTable('bw')) clip(q('pg_bw'), 'tr + tr', 6);
  var bwNote = '';
  var sgn = function (v, unit) {
    if (M) return M.signed(v, unit);
    var a = Math.round(Math.abs(v) * 10) / 10;
    return a === 0 ? T('prog.noChange') : (v > 0 ? '+' : '\u2212') + n1(a) + (unit || '');
  };
  if (V.length >= 2) bwNote = TH('prog.latestChange', {v: fmt(V[V.length - 1].v) + ' ' + lab, d: sgn(V[V.length - 1].v - V[0].v, ' ' + lab)});
  else if (V.length) bwNote = TH('prog.latestOnly', {v: fmt(V[V.length - 1].v) + ' ' + lab});
  /* The recomp line (text, not a new chart): a smaller waist while the level held or rose. Shown on the
   * Weight and Waist views, where it is the interesting comparison; needs 2 waist points and 2 levels. */
  if ((bodyMetric === 'waist' || isW) && M) {
    var rc = M.recomp((D.bodyLog || []).filter(function (r) { return r.date >= cut; }), dlv, LW.length);
    if (rc) bwNote += (bwNote ? ' ' : '') + e(rc);
  }
  if (isW) {
    if (Store.canLogBodyweight) bwNote += '<div class="pgbw"><input class="txt num" id="pgBwIn" type="number" inputmode="decimal" step="0.1" placeholder="' + TH('prog.todaysWeight', {u: U()}) + '"><button id="pgBwGo">' + TH('prog.log') + '</button></div>';
    else bwNote += ' <span style="color:var(--dim2)">' + TH('prog.fromScale') + '</span>';
  } else {
    bwNote += '<button class="pgopen" id="pgBodyLog">' + TH('prog.logMeasurements') + ' <span>›</span></button>';
  }
  q('pgn_bw').innerHTML = bwNote;
  if (q('pgBwGo')) q('pgBwGo').onclick = function () {
    Store.logBodyweight(window.inW ? window.inW(q('pgBwIn').value) : q('pgBwIn').value).then(function () { buzz([10, 40, 10]); toastOk(T('prog.weightLogged')); open(); }).catch(function (err) { toast(err.message); });
  };
  if (q('pgBodyLog')) q('pgBodyLog').onclick = function () { buzz(); if (M) M.sheet(); };
  }
  if (q('pgBodySeg')) q('pgBodySeg').onclick = function (ev) {
    var b = ev.target.getAttribute && ev.target.getAttribute('data-b'); if (!b || b === bodyMetric) return;
    bodyMetric = b; lsSet('gymProgBody', b); buzz();
    var kids = this.children;
    for (var i = 0; i < kids.length; i++) kids[i].classList.toggle('on', kids[i].getAttribute('data-b') === b);
    drawBw();
  };

  /* personal records */
  var prList = P.slice().reverse(), repList = RP.slice().reverse();
  function prRow(p) {
    if (p.kind === 'reps')
      return '<div class="pgrow" data-ex="' + e(p.ex) + '"><span class="pgtro">🏆</span><div><b>' + e(EX(p.ex)) + '</b><small>' + e(niceDate(p.date)) +
        ' · <span class="prtag">' + TH('prog.repPr') + '</span></small></div><span class="v">' + kg(p.w) + ' × ' + p.r + '<small>' + TH('prog.moreReps', {u: U()}) + '</small></span></div>';
    return '<div class="pgrow" data-ex="' + e(p.ex) + '"><span class="pgtro">🏆</span><div><b>' + e(EX(p.ex)) + '</b><small>' + e(niceDate(p.date)) + ' · ' +
      TH(p.kind === 'weight' ? 'prog.heaviestWeight' : 'prog.bestE1rm') + '</small></div><span class="v">' + kg(p.w) + ' × ' + p.r +
      '<small>' + (p.kind === 'weight' ? U() : kg(p.e1rm) + ' ' + U() + ' 1RM') + '</small></span></div>';
  }
  function drawPrs() {
    var list = prShow === 'reps' ? repList : prList;
    q('pg_prs').innerHTML = list.length ? list.map(prRow).join('') :
      '<p class="cempty">' + (prShow === 'reps'
        ? TH('prog.noRepPrs') : TH('prog.noPrs')) + '</p>';
    clip(q('pg_prs'), '.pgrow', 3);
    if (q('pgPrCount')) q('pgPrCount').textContent = T('prog.nInPeriod', {n: list.length});
  }
  drawPrs();
  q('pg_prs').onclick = rowClick;
  if (q('pgPrSeg')) q('pgPrSeg').onclick = function (ev) {
    var p = ev.target.getAttribute && ev.target.getAttribute('data-p'); if (!p || p === prShow) return;
    prShow = p; buzz();
    Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-p') === p); });
    drawPrs();
  };

  /* exercises */
  function drawEx(f) {
    f = (f || '').toLowerCase();
    var list = st.exercises.filter(function (x) { return !f || (window.I18n ? I18n.exMatch(x.name, f) : x.name.toLowerCase().indexOf(f) >= 0); });
    q('pg_ex').innerHTML = list.length ? list.slice(0, f ? 50 : 200).map(function (x) {
      return '<div class="pgrow" data-ex="' + e(x.name) + '"><div><b>' + e(EX(x.name)) + '</b><small>' + e(T('prog.nSessions', {n: x.sessions})) + ' · ' + TH('prog.lastDate', {d: niceDate(x.last_date).replace(/ \d{4}$/, '')}) +
        '</small></div><span class="v">' + kg(x.best_e1rm) + ' ' + U() + '<small>' + TH('prog.best1rm') + '</small></span></div>';
    }).join('')
      : '<p class="cempty">' + (f ? TH('prog.noMatch') : TH('prog.exEmpty')) + '</p>';
    clip(q('pg_ex'), '.pgrow', f ? 50 : 5);
  }
  drawEx('');
  q('pgSearch').oninput = function () { drawEx(this.value); };
  q('pg_ex').onclick = rowClick;

  /* table toggles */
  Array.prototype.forEach.call(q('pgBody').querySelectorAll('.pgtab'), function (b) {
    var id = b.getAttribute('data-tab'); b.classList.toggle('on', isTable(id)); b.textContent = isTable(id) ? T('prog.chart') : T('prog.table');
    b.onclick = function () { tableOn[id] = !tableOn[id]; buzz(); render(); };
  });
}
var BEST = [['volume', 'Volume', 'kg', 'prog.m.volume'], ['sets', 'Sets', 'sets', 'prog.m.sets'], ['minutes', 'Longest', 'min', 'prog.best.longest']];
var bestBy = BEST.some(function (b) { return b[0] === lsGet('gymProgBest'); }) ? lsGet('gymProgBest') : 'volume';
var tableOn = {};
/* long lists start short: the first n rows, then a Show all / Show less toggle that animates the height */
var listOpen = {};
function clip(box, sel, n, key) {
  if (!box) return;
  var old = document.getElementById(box.id + '_more'); if (old) old.parentNode.removeChild(old);
  box.style.height = ''; box.style.overflow = '';
  var rows = box.querySelectorAll(sel);
  if (rows.length <= n + 1) return;
  key = key || box.id;
  var btn = document.createElement('button');
  btn.className = 'pgmore fold'; btn.id = box.id + '_more';
  function mark(open) {
    for (var i = n; i < rows.length; i++) rows[i].classList.toggle('pgcut', !open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.textContent = open ? T('prog.showLess') : T('prog.showAll', {n: rows.length});
  }
  mark(!!listOpen[key]);
  btn.onclick = function () {
    var open = !listOpen[key]; listOpen[key] = open; buzz();
    var h0 = box.offsetHeight; mark(open); var h1 = box.offsetHeight;
    if (!open) mark(true);
    box.style.overflow = 'hidden'; box.style.height = h0 + 'px'; void box.offsetHeight;
    box.style.transition = 'height .3s cubic-bezier(.2,.8,.2,1)'; box.style.height = h1 + 'px';
    clearTimeout(box._ct);
    box._ct = setTimeout(function () { mark(open); box.style.height = ''; box.style.overflow = ''; box.style.transition = ''; }, 320);
    if (!open) { var r = btn.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight) btn.scrollIntoView({block: 'center'}); }
  };
  box.parentNode.insertBefore(btn, box.nextSibling);
}
function isTable(id) { return !!tableOn[id]; }
function tile(k, v, sub, cmp) { return '<div><small>' + k + '</small><b class="num">' + v + '</b><em>' + sub + '</em>' + (cmp || '') + '</div>'; }
function rowClick(ev) { if (FRIEND) return; var r = ev.target.closest && ev.target.closest('[data-ex]'); if (r) { buzz(); exerciseSheet(r.getAttribute('data-ex')); } }

/* weekly buckets across the period (monthly when the period is long), zero-filled */
/* Muscle-group trends: weeks[].groups = sets per group from the engine (gym_progress / gymcore,
 * a set counts once per group: 1 if a primary muscle is in it, 0.5 if only a secondary). */
var GROUPS = [['push', 'Push'], ['pull', 'Pull'], ['legs', 'Legs'], ['core', 'Core']];
/* Training split: total group sets over the period's weeks -> {total, items:[{id, label, sets, share, pct, shade}]}.
 * pct are whole numbers that add up to 100 (largest remainder); shade ranks the groups (biggest = full volt). */
function splitShares(weeks) {
  var tot = {}, total = 0;
  GROUPS.forEach(function (g) { tot[g[0]] = 0; });
  weeks.forEach(function (w) { var gs = w.groups || {}; GROUPS.forEach(function (g) { tot[g[0]] += +gs[g[0]] || 0; }); });
  GROUPS.forEach(function (g) { total += tot[g[0]]; });
  var items = GROUPS.map(function (g) {
    var share = total ? 100 * tot[g[0]] / total : 0;
    return {id: g[0], label: TL('prog.g.' + g[0], g[1]), sets: Math.round(tot[g[0]] * 10) / 10, share: share, pct: Math.floor(share)};
  });
  if (total) {
    var left = 100 - items.reduce(function (a, i) { return a + i.pct; }, 0);
    items.slice().sort(function (a, b) { return (b.share - b.pct) - (a.share - a.pct); }).slice(0, left).forEach(function (i) { i.pct++; });
  }
  items.slice().sort(function (a, b) { return b.sets - a.sets; }).forEach(function (i, r) { i.shade = [1, .72, .46, .28][r]; });
  return {total: total, items: items};
}
/* what to add when one group dominates: untrained groups first, else the two smallest */
function splitAdvice(others) {
  var none = others.filter(function (i) { return !i.sets; }).map(function (i) { return i.label; });
  if (none.length) return TH('prog.notTrained', {list: none.join(', ')});
  var two = others.slice().sort(function (a, b) { return a.sets - b.sets; }).slice(0, 2).map(function (i) { return i.label; });
  return TH('prog.couldUseMoreList', {list: window.I18n ? I18n.list(two) : two.join(' and ')});
}
/* one hue (volt) at falling strength on the card surface, so no colour has to be decoded: every segment is labelled */
function splitColor(a) { return 'rgba(var(--volt-rgb),' + a + ')'; }

function bucketize(W, cut) {
  var first = cut !== '0000-00-00' ? cut : (W.length ? W[0].date : dstr(new Date()));
  var monthly = (Date.now() - new Date(first + 'T00:00:00')) / 864e5 > 400, list = [], map = {};
  var d = new Date(first + 'T12:00:00');
  if (monthly) d.setDate(1); else d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  // buckets are keyed at noon, so count up to the end of today: before noon on a Monday (or the 1st) the
  // current week (month) would otherwise drop out and its workouts vanish from the chart
  var end = new Date(); end.setHours(23, 59, 59, 999);
  for (var guard = 0; d <= end && guard < 600; guard++) {
    var k = dstr(d), b = {key: k, workouts: 0, sets: 0, volume: 0, minutes: 0};
    list.push(b); map[k] = b;
    if (monthly) d.setMonth(d.getMonth() + 1); else d.setDate(d.getDate() + 7);
  }
  W.forEach(function (w) {
    var k = monthly ? w.date.slice(0, 8) + '01' : monday(w.date), b = map[k];
    if (b) { b.workouts++; b.sets += w.sets; b.volume += w.volume; b.minutes += w.minutes || 0; }
  });
  return {list: list, monthly: monthly};
}

/* ---------- one exercise */
var exMetric = 'e1rm';
var exPerKg = false;    // phase T: the 1RM chart read as strength per kg bodyweight (sticky like the metric)
function hasK(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
/* Strength-standard thresholds for this lift at this bodyweight, in the units the lift is logged in
 * (bodyweight-loaded lifts log the ADDED weight, so the bodyweight is taken off). Same tables and order
 * as rateLift/gym_progress (official > approximate). null when the lift has no standard. */
function standardsFor(name, bw, sex) {
  var G = window.GymCore; if (!G || !(bw > 0)) return null;
  var loaded = hasK(G.BODYWEIGHT_LOADED, name), off = hasK(G.STRENGTH_STANDARDS, name);
  var th = G.standardsFor ? G.standardsFor(name, bw, sex) :
    (loaded ? G.BODYWEIGHT_LOADED[name] : off ? G.STRENGTH_STANDARDS[name] : hasK(G.APPROX, name) ? G.APPROX[name] : null);
  if (!th) return null;
  var rows = th.map(function (r, i) {
    return {level: G.LEVELS[i], kg: Math.round(10 * (r * bw - (loaded ? bw : 0))) / 10, v: r};
  }).filter(function (l, i) { return i > 0 && l.kg > 0; });     // Novice .. Elite (Beginner is the floor)
  return {approx: !loaded && !off, loaded: loaded, bw: bw, sex: sex || null,
    levels: rows.map(function (l) { return {level: l.level, kg: l.kg}; }),
    ratios: rows.map(function (l) { return {level: l.level, v: l.v}; })};   // the same rungs as × bodyweight
}
/* The levels worth drawing: one below the data up to the first one above it (keeps the line readable). */
function refBand(levels, lo, hi) {
  var below = levels.filter(function (l) { return l.kg <= lo; }).slice(-1);
  var inside = levels.filter(function (l) { return l.kg > lo && l.kg <= hi; });
  var above = levels.filter(function (l) { return l.kg > hi; }).slice(0, 1);
  return below.concat(inside, above);
}
/* The e1RM projection lives in GymCore now (phase L: Home's lift goals read the same fit). This is the
 * same function, kept here so the exercise sheet and `Progress._projection` read exactly as before. */
function projection(pts, levels, now) {
  var G = window.GymCore;
  return G && G.projection ? G.projection(pts, levels, now) : null;
}
/* ---------- working weights (phase I) ---------- */
/* The base for the percentage table: the best session 1RM of the last 8 weeks, else the best ever.
 * S is the exercise history ({date, e1rm}); returns {kg, date, recent} or null. Same helper the live sheet uses. */
function workingBase(S, now) {
  var G = window.GymCore;
  return G && G.percentBase ? G.percentBase(S, now) : null;
}
function wwSub(base, name, pick) {
  var G = window.GymCore;
  return TH('prog.wwSub', {w: kg(base.kg) + ' ' + U(), d: niceDate(base.date), when: T(base.recent ? 'prog.last8w' : 'prog.allTime'),
    s: kg(G && G.step ? G.step(name) : 0.5) + ' ' + U()}) + (pick ? ' ' + TH('prog.wwTap') : '');
}
/* 95% down to 50% of the base; the maths lives in GymCore.percentTable so the card and the sheet share it.
 * `one` packs a row onto a single line: the card has room for two, the sheet is a picker you scan quickly. */
function wwRows(name, base, one) {
  var G = window.GymCore, rows = G && G.percentTable ? G.percentTable(base.kg, name) : [];
  return rows.map(function (r) {
    var reps = e(T('prog.approxReps', {n: r.reps}));
    return '<div class="pgrow wwrow' + (one ? ' wwone' : '') + '" data-pct="' + r.pct + '" data-kg="' + r.kg + '" data-reps="' + r.reps + '">' +
      '<div><b>' + r.pct + '%</b>' + (one ? '<span class="wwr">' + reps + '</span>' : '<small>' + reps + '</small>') +
      '</div><span class="v">' + kg(r.kg) + '<small>' + U() + '</small></span></div>';
  }).join('');
}
/* The same table as a small sheet: the live workout opens it when you tap the target weight, and tapping a row
 * hands the weight to opts.pick so the next set starts from it. Nothing is stored. */
function weightsSheet(name, opts) {
  opts = opts || {};
  return Store.history(name).then(function (h) {
    var base = workingBase((h && h.sessions) || []);
    if (!base) { toast(T('prog.logFirst', {name: EX(name)})); return; }
    openSheet('<h2 style="margin:0 0 2px;font-size:22px">' + e(EX(name)) + '</h2><p class="pgsub">' + wwSub(base, name, true) + '</p>' +
      '<div id="wwPick">' + wwRows(name, base, true) + '</div>');
    Array.prototype.forEach.call(q('wwPick').children, function (row) {
      row.onclick = function () {
        var w = parseFloat(row.getAttribute('data-kg'));
        buzz(); closeSheet();
        if (opts.pick && w > 0) opts.pick(w);
      };
    });
  }).catch(function () { toast(T('prog.couldNotLoad', {name: EX(name)})); });
}

var exRange = 'all';
function exerciseSheet(name) {
  if (!name) return;
  exRange = 'all';                                      // each exercise opens on All (its own filter)
  var rec = D && D.stats.exercises.filter(function (x) { return x.name === name; })[0];
  // the sheet can open from Home too (before Progress loaded): then fetch the level data for the bodyweight
  var progP = D && D.prog ? Promise.resolve(D.prog) : Store.progress().catch(function () { return null; });
  Promise.all([Store.history(name), progP, Store.get('bwLog')]).then(function (hv) {
    var h = hv[0], prog = hv[1], weighIns = Array.isArray(hv[2]) ? hv[2] : [];
    var S = (h.sessions || []).map(function (s) {
      var heavy = 0, reps = 0; (s.sets || []).forEach(function (x) { heavy = Math.max(heavy, x.w); reps += x.r; });
      return {date: s.date, x: new Date(s.date + 'T12:00:00').getTime(), e1rm: s.e1rm, heavy: heavy, volume: s.volume, reps: reps, pr: s.pr, sets: s.sets || [], note: s.note || ''};   // note: phase W
    });
    var repBest = {};                                   // best weight lifted for at least N reps
    S.forEach(function (s) { s.sets.forEach(function (x) {
      for (var n = 1; n <= Math.min(x.r, 20); n++) if (!repBest[n] || x.w > repBest[n].w) repBest[n] = {w: x.w, date: s.date, r: x.r};
    }); });
    var wwBase = workingBase(S);       // before the markup below, which renders the table
    /* Feels easier (phase U): rated sets at the same weight (± one 0.5 kg step) compared with 4+ weeks ago */
    var effRows = [];
    S.forEach(function (s) { (s.sets || []).forEach(function (x) { if (x.rpe != null) effRows.push({date: s.date, w: x.w, r: x.r, rpe: x.rpe}); }); });
    var eff = window.GymCore && GymCore.effortTrend
      ? GymCore.effortTrend(effRows, {step: GymCore.step(name), now: Date.now(), max: 3})
        .filter(function (r) { return r.easier; })
      : [];
    openSheet('<h2 style="margin:0 0 2px;font-size:22px">' + e(EX(name)) + '</h2><p class="pgsub">' + e(T('prog.nSessions', {n: S.length})) +
      (rec ? ' · ' + TH('prog.since', {d: niceDate(rec.first_date)}) : '') + '</p>' +
      (rec ? '<div class="pgtiles">' + tile(TH('prog.tile.best1rm'), kg(rec.best_e1rm) + US(), niceDate(rec.best_e1rm_date).replace(/ \d{4}$/, '')) +
        tile(TH('prog.tile.heaviest'), kg(rec.heaviest) + US(), niceDate(rec.heaviest_date).replace(/ \d{4}$/, '')) +
        tile(TH('prog.tile.bestSession'), big(cvv(rec.best_volume)) + US(), TH('prog.volumeWord')) +
        tile(TH('prog.tile.totalReps'), big(rec.total_reps), e(T('prog.nSessions', {n: rec.sessions}))) + tile(TH('prog.tile.totalVolume'), big(cvv(rec.total_volume)), TH('prog.lifted', {u: U()})) +
        tile(TH('prog.tile.prs'), S.filter(function (s) { return s.pr; }).length, TH('prog.e1rmRecords')) + '</div>' : '') +
      '<div class="pgrange" id="exRange">' + RANGES.map(function (r) { return '<button data-r="' + r[0] + '" class="' + (r[0] === exRange ? 'on' : '') + '">' + e(rangeLab(r)) + '</button>'; }).join('') + '</div>' +
      '<div class="pgcard" style="background:var(--card)"><div class="pgch"><h3>' + TH('prog.overTime') + '</h3><button class="pgtab" id="exTab">' + TH('prog.table') + '</button></div><div class="pgseg" id="exMetric">' +
      [['e1rm', T('prog.mx.e1rm')], ['heavy', T('prog.tile.heaviest')], ['volume', T('prog.m.volume')], ['reps', T('prog.mx.reps')]].map(function (m) {
        return '<button data-m="' + m[0] + '" class="' + (m[0] === exMetric ? 'on' : '') + '">' + m[1] + '</button>'; }).join('') +
      '</div><div class="pgseg" id="exUnit" role="group" aria-label="' + TH('prog.chartUnit') + '">' +
      [['kg', U()], ['bw', T('prog.perBw')]].map(function (m) {
        return '<button type="button" data-u="' + m[0] + '" class="' + (m[0] === (exPerKg ? 'bw' : 'kg') ? 'on' : '') + '">' + e(m[1]) + '</button>'; }).join('') +
      '</div><div id="exChart"></div><div class="pgnote" id="exNote"></div><div class="pgnote" id="exStd"></div><div class="pgnote" id="exProj"></div></div>' +
      (eff.length ? '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.feelsEasier') + '</h3></div>' +
        '<p class="pgsub">' + TH('prog.feelsEasierSub') + '</p><div id="exEffort">' +
        eff.map(function (r) {
          return '<div class="pgrow effrow"><div><b>' + kg(r.w) + ' ' + U() + ' \u00d7 ' + r.reps + '</b><small>' +
            TH('prog.effortWas', {a: EF(r.from.word), m: r.from.date && window.I18n ? I18n.date(r.from.date + 'T12:00:00', {month: 'short'}) : r.from.month, b: EF(r.to.word)}) + '</small></div>' +
            '<span class="v">\u2212' + n1(r.from.rpe - r.to.rpe) + '<small>RPE</small></span></div>';
        }).join('') + '</div></div>' : '') +
      '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.ww') + '</h3></div>' +
      (wwBase ? '<p class="pgsub" id="exWwSub">' + wwSub(wwBase, name, false) + '</p><div id="exWw" data-base="' + wwBase.kg + '">' + wwRows(name, wwBase) + '</div>' +
        '<p class="pgnote">' + TH('prog.wwNote') + '</p>' :
        '<p class="pgsub">' + TH('prog.wwEmpty') + '</p>') + '</div>' +
      '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.goal') + '</h3></div><div id="exGoal"></div></div>' +
      '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.repMaxes') + '</h3></div><p class="pgsub">' + TH('prog.repMaxesSub') + '</p><div id="exReps"></div></div>' +
      '<div class="pgcard"><div class="pgch"><h3>' + TH('prog.recentSessions') + '</h3></div><div id="exSess"></div></div>');
    var bw = prog && prog.bodyweight;
    var sex = prog && prog.benchmarks && prog.benchmarks.sex;
    var std = standardsFor(name, bw, sex === 'female' || sex === 'male' ? sex : null);
    var proj = projection(S.map(function (s) { return {date: s.date, e1rm: s.e1rm}; }), std && std.levels);
    var exTable = false;
    function draw() {
      var cut = cutoff(exRange), V = S.filter(function (s) { return s.date >= cut; });
      var isE1 = exMetric === 'e1rm', perKg = isE1 && exPerKg;      // phase T: read the 1RM chart per kg
      if (q('exUnit')) q('exUnit').style.display = isE1 ? '' : 'none';
      var lab = T('prog.lab.' + exMetric);   /* i18n-keys: prog.lab.e1rm prog.lab.heavy prog.lab.volume prog.lab.reps */
      if (perKg) lab = T('prog.lab.perKg');
      var perDb = window.GymCore && GymCore.perDumbbell && GymCore.perDumbbell(name);
      if (perDb && (isE1 || exMetric === 'heavy')) lab += ' ' + T('prog.perDumbbell');
      var unit = exMetric === 'reps' ? ' ' + T('common.reps') : ' ' + U();
      // one bodyweight per session: the weigh-in nearest it (14 days), else today's weight (approx)
      var B = perKg && window.GymCore && GymCore.perBodyweight
        ? GymCore.perBodyweight(V, weighIns, {name: name, bodyweight: bw, days: 14}) : [];
      var pts = perKg
        ? B.map(function (p) { return {x: new Date(p.date + 'T12:00:00').getTime(), y: p.ratio, pr: p.pr,
            label: niceDate(p.date) + ' · ' + kg(p.bw) + ' ' + U() + (p.approx ? ' ' + T('prog.today') : '')}; })
        : V.map(function (s) { return {x: s.x, y: exMetric === 'reps' ? s.reps : cvv(s[exMetric]), pr: isE1 && s.pr, label: niceDate(s.date)}; });   // weights in the shown unit
      var refs = [];
      if (isE1 && std && pts.length) {
        var ys = pts.map(function (p) { return p.y; });
        var rungs = perKg ? std.ratios.map(function (l) { return {level: l.level, kg: l.v}; }) : std.levels;
        var f = perKg ? 1 : cvv(1);                     // ys are in the shown unit, the rungs in kg
        refs = refBand(rungs, Math.min.apply(null, ys) / f, Math.max.apply(null, ys) / f).map(function (l) {
          return {y: perKg ? l.kg : cvv(l.kg), label: LV(l.level) + ' ' + (perKg ? nm(Math.round(l.kg * 100) / 100) + '×' : kg(l.kg))};
        });
      }
      var empty = exRange === 'all' ? T('prog.noSessions') : T('prog.noSessionsPeriod');
      if (perKg && !pts.length && !(bw > 0) && !weighIns.length) empty = T('prog.logBwFirst');
      if (exTable) {
        if (perKg) Charts.table(q('exChart'), [T('prog.col.date'), T('prog.col.bw', {u: U()}), T('prog.col.ratio')], B.slice().reverse().map(function (p) {
          return [niceDate(p.date) + (p.approx ? ' ' + T('prog.today') : ''), kg(p.bw), (window.I18n ? I18n.num(p.ratio, {minimumFractionDigits: 2, maximumFractionDigits: 2}) : p.ratio.toFixed(2)) + '×'];
        }));
        else Charts.table(q('exChart'), [T('prog.col.date'), lab], pts.slice().reverse().map(function (p) { return [p.label + (p.pr ? ' 🏆' : ''), n1(p.y) + unit]; }));
      }
      else if (perKg) Charts.line(q('exChart'), {points: pts, unit: '×', yFmt: function (v) { return nm(Math.round(v * 100) / 100); }, refs: refs,
        emptyText: pts.length ? T('prog.needsTwo') : empty});
      else if (exMetric === 'volume' || exMetric === 'reps')
        Charts.bars(q('exChart'), {items: pts.map(function (p, i) { return {x: p.x, y: p.y, tip: p.label, now: i === pts.length - 1}; }), unit: unit, emptyText: empty});
      else Charts.line(q('exChart'), {points: pts, unit: ' ' + U(), yFmt: function (v) { return n1(v); }, refs: refs,
        emptyText: pts.length ? T('prog.needsTwo') : empty});
      var N = perKg ? B : V;
      var first = N.length ? (perKg ? B[0].ratio : V[0][exMetric]) : 0, last = N.length ? (perKg ? B[B.length - 1].ratio : V[V.length - 1][exMetric]) : 0;
      q('exNote').innerHTML = lab + (N.length >= 2 && first ? ': <b>' + (last >= first ? '+' : '') + Math.round(100 * (last - first) / first) + '%</b> ' +
        TH(exRange === 'all' ? 'prog.sinceFirst' : 'prog.inPeriod') : '') +
        (isE1 ? ' · <span style="color:#ffb020">●</span> = PR' : '') + '.' +
        (perKg && B.length ? ' <span style="color:var(--dim2)">' + perKgBwNote(B) + '</span>' : '');
      var stdHead = !isE1 || !std ? '' : TH(perKg ? 'prog.stdBw' : 'prog.std') + (std.approx ? ' ' + TH('prog.approx') : '') +
          (std.sex === 'female' ? ' ' + TH('prog.forWomen') : std.sex === 'male' ? ' ' + TH('prog.forMen') : '') +
          ' ' + TH('prog.atBw', {w: kg(std.bw) + ' ' + U()}) + (std.loaded ? ', ' + TH('prog.addedWeight') : '') + (perDb ? ', ' + TH('prog.perDumbbellPlain') : '') + ': ';
      q('exStd').innerHTML = !isE1 || !std ? '' : perKg
        ? stdHead + std.ratios.map(function (l) { return e(LV(l.level)) + ' <b>' + nm(Math.round(l.v * 100) / 100) + '×</b>'; }).join(' · ') + '. ' +
          '<button class="pgtab" id="exAboutStd">' + TH('prog.aboutStd') + '</button>'
        : stdHead + std.levels.map(function (l) { return e(LV(l.level)) + ' <b>' + kg(l.kg) + '</b>'; }).join(' · ') + ' ' + U() + '. ' +
          '<button class="pgtab" id="exAboutStd">' + TH('prog.aboutStd') + '</button>';
      if (q('exAboutStd')) q('exAboutStd').onclick = function () { if (window.estimatesSheet) estimatesSheet(); };
      q('exProj').innerHTML = isE1 && !perKg && proj ? TH('prog.projection', {r: kg(proj.perMonth) + ' ' + U(),
        target: (proj.level ? LV(proj.level) + ', ' : '') + kg(proj.target) + ' ' + U(), d: niceDate(dstr(proj.date))}) : '';
      q('exSess').innerHTML = V.slice(-10).reverse().map(function (s) {
        return '<div class="pgrow" style="cursor:default"><div><b>' + e(niceDate(s.date)) + (s.pr ? ' 🏆' : '') + '</b><small>' +
          e(s.sets.map(function (x) { return (x.w ? kg(x.w) + '×' : '') + x.r; }).join(' · ')) + '</small></div><span class="v">' + kg(s.e1rm) + '<small>' + U() + ' 1RM</small></span></div>' +
          (s.note ? '<p class="pgsub" style="margin:-2px 2px 8px">' + e(s.note) + '</p>' : '');   // that day's note (phase W)
      }).join('') || '<p class="cempty">' + empty + '</p>';
    }
    /* Where each per-kg point's bodyweight came from: the nearest weigh-in, or today's weight (approx). */
    function perKgBwNote(B) {
      var k = B.filter(function (p) { return p.approx; }).length;
      if (!k) return TH('prog.bwNearest');
      if (k === B.length) return TH('prog.bwTodayAll');
      return TH('prog.bwTodaySome', {k: k, n: B.length});
    }
    draw();
    q('exRange').onclick = function (ev) {
      var r = ev.target.getAttribute && ev.target.getAttribute('data-r'); if (!r) return;
      exRange = r; buzz(); Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-r') === r); }); draw();
    };
    q('exTab').onclick = function () { exTable = !exTable; this.textContent = exTable ? T('prog.chart') : T('prog.table'); this.classList.toggle('on', exTable); buzz(); draw(); };
    q('exMetric').onclick = function (ev) {
      var m = ev.target.getAttribute && ev.target.getAttribute('data-m'); if (!m) return;
      exMetric = m; buzz(); Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-m') === m); }); draw();
    };
    if (q('exUnit')) q('exUnit').onclick = function (ev) {
      var u = ev.target.getAttribute && ev.target.getAttribute('data-u'); if (!u) return;
      exPerKg = u === 'bw'; buzz(); Array.prototype.forEach.call(this.children, function (b) { b.classList.toggle('on', b.getAttribute('data-u') === u); }); draw();
    };
    var R = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15].filter(function (n) { return repBest[n]; });
    Charts.table(q('exReps'), [T('prog.mx.reps'), T('prog.col.weight'), T('prog.mx.e1rm'), T('prog.col.when')], R.map(function (n) {
      var b = repBest[n]; return [T('prog.nReps', {n: n}), kg(b.w) + ' ' + U(), kg(n === 1 ? b.w : b.w * (1 + n / 30)) + ' ' + U(), niceDate(b.date)];
    }));
    if (wwBase) clip(q('exWw'), '.wwrow', 5, 'exWw');   // long lists start short: 5 rows + Show all
    if (window.Goals && q('exGoal')) window.Goals.renderExercise(q('exGoal'), name, S);   // phase L
  }).catch(function () { toast(T('prog.couldNotLoad', {name: EX(name)})); });
}

/* Android Back (the app asks window.GymBack first): close what's on top, Progress -> Home */
window.GymBack = function () {
  var on = function (id) { var x = q(id); return !!(x && x.classList.contains('on')); };
  if (q('lbox')) { q('lbox').remove(); return true; }
  if (on('sheet') && window.closeSheet) { closeSheet(); return true; }
  if (on('lvup')) { q('lvup').classList.remove('on'); return true; }
  if (on('trophy') && window.Trophy) { Trophy.close(); return true; }
  if (on('story') && window.Story) { Story.close(); return true; }   // the year story deck (phase O)
  if (on('prog')) { leave(); return true; }
  if (on('friends')) { if (window.Nav) Nav.tab('home'); else window.show('home'); return true; }   // nav phase: Friends -> Home
  if (on('wrap')) { window.show('home'); if (typeof window.render === 'function') window.render(); return true; }   // Wrap-up -> Home
  if (on('me') && window.GymProfile) { GymProfile.close(); return true; }
  if (on('done') && q('homeBtn')) { q('homeBtn').click(); return true; }
  return false;
};

styles();          // the home-screen button uses these styles too
window.Progress = {open: open, openFriend: openFriend, styles: styles, friend: function () { return FRIEND; },
  openSection: function (s) { if (s === 'goals' || s === 'body') panel = s; open(); },
  invalidate: function () { var p = q('prog'); if (!(p && p.classList.contains('on'))) D = null; }, exercise: exerciseSheet, _projection: projection, _standards: standardsFor, _split: splitShares,
  weights: weightsSheet, _percentBase: workingBase, _percentRows: wwRows,
  refreshEvolution: function () { if (D) drawEvolution(); },
  /* after the measurements sheet saves: re-read bodyLog and redraw the Body card where it stands */
  refreshBody: function () {
    if (!D) return Promise.resolve();
    return Store.get('bodyLog').then(function (v) {
      D.bodyLog = window.BodyMeas ? window.BodyMeas.clean(v) : [];
      render();
    }, function () {});
  }};
})();
