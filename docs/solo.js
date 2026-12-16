/* Sollevo — solo challenges (phase P).
 *
 * One stored list, `soloChallenges`: challenges you set for yourself.
 *   {id, kind: 'reps'|'workouts'|'sets'|'volume', ex?, muscle?, target, from, to}
 *     ex      the exercise name, as the app logs it (kind 'reps': required)
 *     muscle  a muscle key from GymCore.MUSCLES (kind 'sets': optional filter)
 *     from/to the window, inclusive, as local dates (YYYY-MM-DD)
 *
 * Progress is DERIVED from your logged sets every time, never stored as a counter: delete the
 * workout that made it and the number goes down again, exactly like achievements. Only the
 * challenge itself (what and when) is kept. Warm-up sets never count.
 *
 * Windows are local calendar dates, never epoch ms: "today" is midnight to midnight on this phone,
 * "this week" runs Monday to Sunday (GymCore.weekStart), "this month" is the 1st to the last day.
 * A challenge is done the moment its target is reached; after its window ends without the target it
 * is shown as ended (plain words, no blame) and it stays in the list as history.
 *
 * Where it shows: Home's one "This week" card (a ring + progress, ranked with the quests and goals)
 * and the sheet behind that card's See all, where challenges are made and removed. A finished
 * challenge also feeds achievements (achieve.js challenge_done).
 *
 * Pure:  Solo.clean / Solo.windowOf / Solo.measure / Solo.value / Solo.status / Solo.rowsFor
 *        Solo.templates / Solo.title / Solo.progressText / Solo.ringHtml
 * Store: Solo.load / Solo.save / Solo.add / Solo.remove
 * Draw:  Solo.cardRows / Solo.listSheet / Solo.newSheet / Solo.formSheet / Solo.sheetBlock / Solo.wireSheet
 * Home:  Solo.ensure() (loads + works out progress, called before the card draws), Solo.refresh()
 */
(function (global) {
'use strict';

var KEY = 'soloChallenges';
var MAX_ROWS = 60;                 // a year of weekly challenges; older finished ones fall off the list
var DAY = 86400000;
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var KINDS = ['reps', 'workouts', 'sets', 'volume'];

var state = {rows: [], sig: null};

function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }     // plain text
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }    // HTML: every {value} is escaped
function exName(n) { return global.I18n ? global.I18n.exName(n) : n; }
/* Short month name: the English list as before, the locale's own (dic, gen…) in another language. */
function mon(i) {
  var I = global.I18n;
  return I && I.lang && I.lang() !== 'en' ? I.date(new Date(2000, i, 15), {month: 'short'}) : MONTHS[i];
}
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function pad(n) { return ('0' + n).slice(-2); }
function ds(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function day(iso) { return new Date(String(iso) + 'T12:00:00').getTime(); }
function dateOk(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d == null ? '' : d)); }
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function round1(v) { return Math.round(v * 10) / 10; }
function fmt(n) {
  var v = Math.round(num(n));
  return global.I18n ? global.I18n.num(v) : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function nfmt(v) { return global.I18n ? global.I18n.num(v) : String(v); }
function niceDate(iso) { var d = new Date(String(iso) + 'T12:00:00'); return d.getDate() + ' ' + mon(d.getMonth()); }
function esc(t) { return global.esc ? global.esc(t) : String(t == null ? '' : t); }
function addDays(iso, n) { var d = new Date(String(iso) + 'T12:00:00'); d.setDate(d.getDate() + n); return ds(d.getTime()); }
function muscleKey(m) {
  var M = (global.GymCore && global.GymCore.MUSCLES) || null;
  return (M && has(M, m)) ? m : null;
}
function muscleName(m) { var en = String(((global.GymCore && global.GymCore.MUSCLES) || {})[m] || m); return global.I18n ? global.I18n.tOr('muscle.' + m, en) : en; }
function lower(m) { return muscleName(m).toLowerCase(); }

/* ---------- the stored list ---------- */

/* Whole list -> clean rows. A row needs a known kind, a whole positive target and both dates with
 * from <= to. The id is worked out from the content (kind + who + which window), so making the same
 * challenge again just replaces its target and a backup restores without duplicating anything. */
function idOf(row) {
  return [row.kind, row.ex || '', row.muscle || '', row.from, row.to].join('|');
}
function clean(list) {
  var by = {};
  asArray(list).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var kind = String(r.kind || '');
    if (KINDS.indexOf(kind) < 0) return;
    var target = Math.round(num(r.target));
    if (!(target > 0) || target > 1000000) return;
    if (!dateOk(r.from) || !dateOk(r.to)) return;
    var from = String(r.from), to = String(r.to);
    if (from > to) return;
    if ((day(to) - day(from)) / DAY > 366) return;
    var row = {kind: kind, target: target, from: from, to: to};
    if (kind === 'reps') {
      if (typeof r.ex !== 'string' || !r.ex.trim()) return;
      row.ex = r.ex.trim().slice(0, 60);
    }
    if (kind === 'sets' && typeof r.muscle === 'string' && r.muscle) {
      var m = muscleKey(r.muscle);
      if (!m) return;                                   // an unknown muscle must not silently widen the challenge
      row.muscle = m;
    }
    row.id = String(r.id || idOf(row));
    by[row.id] = row;
  });
  var rows = Object.keys(by).map(function (k) { return by[k]; });
  rows.sort(function (a, b) {
    return a.to < b.to ? -1 : a.to > b.to ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  });
  return rows.length > MAX_ROWS ? rows.slice(rows.length - MAX_ROWS) : rows;
}
function load() {
  if (!global.Store || !global.Store.get) return Promise.resolve([]);
  return global.Store.get(KEY).then(function (v) { return clean(v); }, function () { return []; });
}
function save(list) {
  var rows = clean(list);
  if (!global.Store || !global.Store.set) return Promise.resolve(rows);
  return global.Store.set(KEY, rows).then(function () { state.sig = null; return rows; });
}
/* Add or replace one challenge. `row` = {kind, ex, muscle, target, from, to}. Resolves {ok, rows, error}. */
function add(list, row) {
  var probe = clean([{kind: row && row.kind, ex: row && row.ex, muscle: row && row.muscle,
    target: row && row.target, from: row && row.from, to: row && row.to}]);
  if (!probe.length) {
    var k = String((row && row.kind) || '');
    var err = KINDS.indexOf(k) < 0 ? T('solo.err.kind')
      : !(num(row && row.target) > 0) ? T('solo.err.target')
      : k === 'reps' && !(row && String(row.ex || '').trim()) ? T('solo.err.ex')
      : !dateOk(row && row.from) || !dateOk(row && row.to) ? T('solo.err.dates')
      : String((row && row.from) || '') > String((row && row.to) || '') ? T('solo.err.order')
      : T('solo.err.other');
    return Promise.resolve({ok: false, error: err, rows: clean(list)});
  }
  var fresh = probe[0], rows = clean(list).filter(function (r) { return r.id !== fresh.id; });
  rows.push(fresh);
  return save(rows).then(function (out) { return {ok: true, rows: out, row: fresh}; });
}
function remove(id) {
  return load().then(function (rows) {
    return save(rows.filter(function (r) { return r.id !== String(id); }));
  });
}

/* ---------- dates: the windows, in local calendar days ---------- */
function windowOf(kind, now) {
  now = now == null ? Date.now() : now;
  var today = ds(now), d, last;
  if (kind === 'today') return {from: today, to: today};
  if (kind === 'month') {
    d = new Date(today + 'T12:00:00');
    last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return {from: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01', to: ds(last.getTime())};
  }
  var monday;
  if (global.GymCore && global.GymCore.weekStart) monday = ds(global.GymCore.weekStart(now));
  else { d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); monday = ds(d.getTime()); }
  return {from: monday, to: addDays(monday, 6)};
}
function rangeText(from, to) {
  if (from === to) return niceDate(from);
  var a = new Date(from + 'T12:00:00'), b = new Date(to + 'T12:00:00');
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return a.getDate() + '\u2013' + b.getDate() + ' ' + mon(a.getMonth());
  return niceDate(from) + ' \u2013 ' + niceDate(to);
}

/* ---------- the maths: history in, one number per challenge out ---------- */
/* One pass over the sessions for the whole list. Sizes are the engine's own: warm-ups never count,
 * a muscle challenge gives 1 per primary set and 0.5 per secondary set (the body map's weighting),
 * and a workout is any session (cardio included) logged in the window. */
function measure(list, sessions, opts) {
  var G = global.GymCore, custom = opts && opts.custom;
  var all = (G && G.normalizeSessions) ? G.normalizeSessions(sessions) : asArray(sessions);
  var rows = clean(list).map(function (ch) { return {ch: ch, value: 0, sessions: 0}; });
  all.forEach(function (s) {
    var d = s.date_str || ds(num(s.start, Date.now())), i, j, k;
    for (i = 0; i < rows.length; i++) {
      var r = rows[i], ch = r.ch;
      if (d < ch.from || d > ch.to) continue;
      if (ch.kind === 'workouts') { r.sessions++; continue; }
      var names = Object.keys(s.exercises || {});
      for (j = 0; j < names.length; j++) {
        var name = names[j], sets = s.exercises[name];
        if (G && G.isStrength && !G.isStrength(sets)) continue;
        if (ch.kind === 'reps' && name !== ch.ex) continue;
        /* warm-ups never count, and an exercise with only warm-ups logged stays at zero: the same
         * rule insights() uses for the weekly set counts behind quests and the body map */
        var work = asArray(sets).filter(function (x) { return x.set_type !== 'warmup'; });
        for (k = 0; k < work.length; k++) {
          var w = num(has(work[k], 'weight_kg') ? work[k].weight_kg : work[k].w);
          var reps = num(has(work[k], 'reps') ? work[k].reps : work[k].r);
          if (ch.kind === 'reps') r.value += reps;
          else if (ch.kind === 'volume') r.value += w * reps;
          else if (ch.kind === 'sets') {
            if (!ch.muscle) r.value += 1;
            else if (G && G.musclesFor) {
              var mm = G.musclesFor(name, custom);
              if (mm.primary.indexOf(ch.muscle) >= 0) r.value += 1;
              else if (mm.secondary.indexOf(ch.muscle) >= 0) r.value += 0.5;
            }
          }
        }
      }
    }
  });
  return rows.map(function (r) {
    return {ch: r.ch, sessions: r.sessions,
      value: r.ch.kind === 'workouts' ? r.sessions
        : r.ch.kind === 'volume' ? Math.round(r.value)
        : r.ch.kind === 'sets' ? round1(r.value) : Math.round(r.value)};
  });
}
function value(ch, sessions, opts) { return measure([ch], sessions, opts)[0].value; }
/* Number of challenges that reached their target (the achievement reads this). */
function completed(list, sessions, opts) {
  return measure(list, sessions, opts).filter(function (r) { return r.value + 1e-9 >= r.ch.target; }).length;
}

/* ---------- wording ---------- */
function title(ch) {
  if (ch.kind === 'reps') return T('solo.title.reps', {n: ch.target, ex: exName(ch.ex)});
  if (ch.kind === 'workouts') return T('solo.title.workouts', {n: ch.target});
  if (ch.kind === 'sets') return ch.muscle ? T('solo.title.setsFor', {n: ch.target, muscle: lower(ch.muscle)}) : T('solo.title.sets', {n: ch.target});
  return T('solo.title.volume', {n: fmt(cvv(ch.target)), unit: U()});
}
function progressText(ch, v) {
  if (ch.kind === 'volume') return T('solo.prog.volume', {v: fmt(cvv(v)), target: fmt(cvv(ch.target)), unit: U()});
  var a = {v: nfmt(ch.kind === 'sets' ? round1(v) : Math.round(v)), target: nfmt(ch.target)};
  if (ch.kind === 'reps') return T('solo.prog.reps', a);
  if (ch.kind === 'sets') return T('solo.prog.sets', a);
  return T('solo.prog.workouts', a);
}
function detail(ch) { return rangeText(ch.from, ch.to); }

/* Everything the card and the sheet draw for one challenge, off an already measured value. */
function statusOf(ch, m, now) {
  now = now == null ? Date.now() : now;
  var target = ch.target, v = m.value;
  var today = ds(now);
  var pct = Math.max(0, Math.min(1, v / target));
  var done = v + 1e-9 >= target;
  var ended = today > ch.to;
  var st = done ? 'done' : ended ? 'ended' : today < ch.from ? 'upcoming' : 'active';
  var left = Math.round((day(ch.to) - day(today)) / DAY);
  var text = done ? T('common.done')
    : ended ? T('solo.ended')
    : st === 'upcoming' ? T('solo.starts', {date: niceDate(ch.from)})
    : left <= 0 ? T('solo.endsToday')
    : T('solo.daysLeft', {n: left});
  return {ch: ch, value: v, target: target, sessions: m.sessions, pct: pct, done: done, ended: ended,
    state: st, left: left, text: text, title: title(ch), detail: progressText(ch, v),
    when: detail(ch), whenText: text + ' \u00b7 ' + detail(ch)};
}
function status(ch, sessions, now, opts) {
  return statusOf(ch, measure([ch], sessions, opts)[0], now);
}
/* The whole stored list in one pass (the Home card reads this). */
function rowsFor(list, sessions, now, opts) {
  return measure(list, sessions, opts).map(function (m) { return statusOf(m.ch, m, now); });
}

/* ---------- the ring (SVG: no fill, so it sits on any card colour) ---------- */
var RING_R = 9, RING_C = 2 * Math.PI * RING_R;
function ringHtml(pct, done, cls) {
  pct = Math.max(0, Math.min(1, num(pct)));
  return '<svg class="soring' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle class="bg" cx="12" cy="12" r="' + RING_R + '"></circle>' +
    '<circle class="fg' + (done ? ' on' : '') + '" cx="12" cy="12" r="' + RING_R + '" stroke-dasharray="' + RING_C.toFixed(1) +
    '" stroke-dashoffset="' + (RING_C * (1 - pct)).toFixed(1) + '" transform="rotate(-90 12 12)"></circle></svg>';
}

/* ---------- drawing: Home's "This week" card ---------- */
function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
function rowNode(r) {
  var n = el('div', 'twrow solrow' + (r.done ? ' done' : ''));
  var ring = el('span', 'soringwrap');
  ring.innerHTML = ringHtml(r.pct, r.done);
  var t = el('div', 'twt');
  t.appendChild(el('b', null, r.title));
  t.appendChild(el('span', null, r.detail));
  t.appendChild(el('span', null, r.whenText));
  n.appendChild(ring); n.appendChild(t);
  return n;
}
/* Rows for the shared Home card: {ratio, node}. Active and done only: an ended one has had its say
 * and stays in the sheet. Achieve sorts them with the quests and goals and keeps three. */
function cardRows() {
  return state.rows.filter(function (r) { return r.state !== 'ended'; })
    .map(function (r) { return {ratio: r.done ? 1 : r.pct, kind: 'solo', node: rowNode(r)}; });
}

/* ---------- drawing: the list sheet ---------- */
function listRows(rows) {
  return rows.map(function (r) {
    return '<div class="twlrow solsr' + (r.done ? ' done' : '') + '">' +
      '<span class="soringwrap">' + ringHtml(r.pct, r.done) + '</span>' +
      '<div class="twt"><b>' + esc(r.title) + '</b><span>' + esc(r.detail) + '</span>' +
      '<span>' + esc(r.whenText) + '</span></div>' +
      '<button class="scdel" type="button" data-scdel="' + esc(r.ch.id) + '" aria-label="' + TH('solo.removeAria', {title: r.title}) + '">' + TH('solo.remove') + '</button>' +
      '</div>';
  }).join('');
}
function listSheet(now) {
  if (!global.openSheet) return Promise.resolve();
  return ensure(now).then(function (rows) {
    var active = rows.filter(function (r) { return r.state === 'active' || r.state === 'upcoming'; });
    var done = rows.filter(function (r) { return r.state === 'done'; });
    var ended = rows.filter(function (r) { return r.state === 'ended'; });
    var shown = active.concat(done).slice(0, 6).concat(ended.slice(-3).reverse());
    var rest = rows.length - shown.length;
    global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('solo.heading') + '</h2>' +
      '<p class="sub" style="margin-bottom:10px">' + TH('solo.listIntro') + '</p>' +
      (shown.length ? listRows(shown) : '<p class="pgsub">' + TH('solo.listEmpty') + '</p>') +
      (rest > 0 ? '<p class="pgsub">' + TH('solo.more', {n: rest}) + '</p>' : '') +
      '<button class="log" id="scNew" type="button" style="margin-top:14px">' + TH('solo.new') + '</button>' +
      '<button class="twbtn" id="scListDone" type="button">' + TH('common.done') + '</button>');
    wireSheet(document.getElementById('sheetBody'));
  }).catch(function () {});
}

/* ---------- the create sheet: four templates, then just the fields that one needs ---------- */
function templates() {
  return [
    {id: 'reps', kind: 'reps', window: 'today', target: 10, title: T('solo.tpl.reps'),
      hint: T('solo.tpl.repsHint')},
    {id: 'workouts', kind: 'workouts', window: 'month', target: 8, title: T('solo.tpl.workouts'),
      hint: T('solo.tpl.workoutsHint')},
    {id: 'sets', kind: 'sets', window: 'week', target: 10, title: T('solo.tpl.sets'),
      hint: T('solo.tpl.setsHint')},
    {id: 'custom', kind: 'workouts', window: 'custom', target: 8, title: T('solo.tpl.custom'),
      hint: T('solo.tpl.customHint')}
  ];
}
function newSheet(now) {
  if (!global.openSheet) return Promise.resolve();
  now = now == null ? Date.now() : now;
  var list = templates();
  global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('solo.newTitle') + '</h2>' +
    '<p class="sub" style="margin-bottom:12px">' + TH('solo.newSub') + '</p>' +
    list.map(function (t) {
      return '<button class="scbtn" id="scTpl-' + t.id + '" type="button"><b>' + esc(t.title) + '</b>' +
        '<small>' + esc(t.hint) + '</small></button>';
    }).join(''));
  list.forEach(function (t) {
    var b = document.getElementById('scTpl-' + t.id);
    if (b) b.onclick = function () { if (global.buzz) global.buzz(); formSheet(t, now); };
  });
}

function exerciseOptions(sessions) {
  var seen = {}, order = [], i, j, names, s;
  var all = (global.GymCore && global.GymCore.normalizeSessions) ? global.GymCore.normalizeSessions(sessions) : asArray(sessions);
  for (i = all.length - 1; i >= 0 && order.length < 60; i--) {          // newest first
    s = all[i];
    names = Object.keys(s.exercises || {});
    for (j = 0; j < names.length; j++) {
      if (seen[names[j]]) continue;
      seen[names[j]] = 1;
      order.push(names[j]);
    }
  }
  var db = (global.GymCore && global.GymCore.exerciseDb) ? global.GymCore.exerciseDb() : [];
  db.forEach(function (x) {
    if (x && x.name && !x.cardio && !seen[x.name]) { seen[x.name] = 1; order.push(x.name); }
  });
  return order;
}
function muscleOptions() {
  var M = (global.GymCore && global.GymCore.MUSCLES) || {}, out = [];
  Object.keys(M).forEach(function (k) { out.push({key: k, name: muscleName(k)}); });
  out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return out;
}

/* The form for one template: the window is fixed (today / this month / this week) or, for custom,
 * both dates. Only the fields that kind of challenge reads are drawn, so nothing can be half-filled;
 * `tpl.preset` carries what has been typed so far when the kind changes. */
function formSheet(tpl, now) {
  if (!global.openSheet) return Promise.resolve();
  now = now == null ? Date.now() : now;
  if (!global.Store || !global.Store.sessions) return Promise.resolve();
  var custom = tpl.id === 'custom', pre = tpl.preset || {};
  var kind = pre.kind || tpl.kind;
  var week = windowOf('week', now);
  var win = custom ? {from: pre.from || week.from, to: pre.to || week.to} : windowOf(tpl.window, now);
  // the box shows the shown unit: a volume target is kept in kg (pre.target is already what was typed)
  var target = pre.target != null ? pre.target : (kind === 'volume' ? Math.round(cvv(tpl.target)) : tpl.target);
  return global.Store.sessions().then(function (sessions) {
    var exs = exerciseOptions(sessions), muscles = muscleOptions();
    var kindSel = '', exSel = '', mSel = '';
    if (custom) {
      kindSel = '<label class="glf" for="scKind"><span>' + TH('solo.f.count') + '</span><select class="txt" id="scKind">' +
        [['reps', TH('solo.tpl.reps')], ['workouts', TH('solo.tpl.workouts')], ['sets', TH('solo.f.sets')], ['volume', TH('solo.f.volume', {unit: U()})]]
          .map(function (o) { return '<option value="' + o[0] + '"' + (kind === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
        '</select></label>';
    }
    if (kind === 'reps') {
      exSel = '<label class="glf" for="scEx"><span>' + TH('solo.f.ex') + '</span><select class="txt" id="scEx">' +
        exs.map(function (n) { return '<option value="' + esc(n) + '"' + (pre.ex === n ? ' selected' : '') + '>' + esc(exName(n)) + '</option>'; }).join('') +
        '</select></label>';
    }
    if (kind === 'sets') {
      mSel = '<label class="glf" for="scMuscle"><span>' + TH('solo.f.muscle') + '</span><select class="txt" id="scMuscle">' +
        '<option value="">' + TH('solo.f.anyMuscle') + '</option>' +
        muscles.map(function (m) { return '<option value="' + m.key + '"' + (pre.muscle === m.key ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') +
        '</select></label>';
    }
    global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + esc(tpl.title) + '</h2>' +
      '<p class="sub" style="margin-bottom:10px">' + (custom
        ? TH('solo.f.customIntro')
        : TH('solo.f.fixedIntro', {hint: tpl.hint, range: rangeText(win.from, win.to)})) + '</p>' +
      kindSel + exSel + mSel +
      '<label class="glf" for="scTarget"><span>' + TH('solo.f.target') + '</span><input class="txt num" id="scTarget" type="number" inputmode="numeric" min="1" max="1000000" value="' + target + '" aria-label="' + TH('solo.f.target') + '"></label>' +
      (custom ? '<label class="glf" for="scFrom"><span>' + TH('solo.f.from') + '</span><input class="txt num" id="scFrom" type="date" value="' + win.from + '" aria-label="' + TH('solo.f.fromAria') + '"></label>' +
        '<label class="glf" for="scTo"><span>' + TH('solo.f.to') + '</span><input class="txt num" id="scTo" type="date" value="' + win.to + '" aria-label="' + TH('solo.f.toAria') + '"></label>' : '') +
      '<p class="pgsub" id="scHint">' + TH('solo.f.hint') + '</p>' +
      '<button class="log" id="scSave" type="button">' + TH('solo.f.save') + '</button>' +
      '<button class="twbtn" id="scBack" type="button">' + TH('common.back') + '</button>');
    if (custom) {
      var k = document.getElementById('scKind');
      if (k) k.onchange = function () { rebind(tpl, now); };            // show the fields that kind reads
    }
    var back = document.getElementById('scBack');
    if (back) back.onclick = function () { if (global.buzz) global.buzz(); newSheet(now); };
    var saveB = document.getElementById('scSave');
    if (saveB) saveB.onclick = function () {
      var kindEl = document.getElementById('scKind'), exEl = document.getElementById('scEx');
      var mEl = document.getElementById('scMuscle'), tEl = document.getElementById('scTarget');
      var fEl = document.getElementById('scFrom'), toEl = document.getElementById('scTo');
      var w = custom ? {from: String((fEl && fEl.value) || ''), to: String((toEl && toEl.value) || '')} : win;
      if (global.buzz) global.buzz(12);
      var draft = {kind: kind, ex: kind === 'reps' ? String((exEl && exEl.value) || '') : '',
        muscle: kind === 'sets' ? String((mEl && mEl.value) || '') : '',
        target: kind === 'volume' && U() === 'lb' ? Math.round(num(tEl && tEl.value) * 0.45359237) : num(tEl && tEl.value), from: w.from, to: w.to};
      load().then(function (rows) { return add(rows, draft); }).then(function (res) {
        if (!res.ok) {
          var hint = document.getElementById('scHint');
          if (hint) hint.textContent = res.error;
          if (global.toast) global.toast(res.error);
          return;
        }
        if (global.closeSheet) global.closeSheet();
        if (global.toastOk) global.toastOk(T('solo.started'));
        refresh();
      }).catch(function () { if (global.toast) global.toast(T('solo.saveErr')); });
    };
  }).catch(function () {});
}
function rebind(tpl, now) {
  var val = function (id) { var e = document.getElementById(id); return e ? String(e.value) : ''; };
  formSheet({id: 'custom', kind: val('scKind') || tpl.kind, window: 'custom', title: tpl.title, hint: tpl.hint,
    preset: {target: num(val('scTarget'), tpl.target), from: val('scFrom'), to: val('scTo'),
      ex: val('scEx'), muscle: val('scMuscle')}}, now);
}

/* ---------- the group in the "This week" sheet (phase D's card) ---------- */
function sheetBlock() {
  var rows = state.rows;
  var shown = rows.filter(function (r) { return r.state !== 'ended'; }).slice(0, 5);
  var ended = rows.filter(function (r) { return r.state === 'ended'; }).slice(-3).reverse();
  var all = shown.concat(ended);
  return '<div class="achhead" style="margin-top:18px"><b>' + TH('solo.heading') + '</b><small>' +
    TH('solo.count', {n: rows.length}) + '</small></div>' +
    '<p class="sub" style="margin:2px 0 4px">' + TH('solo.blockSub') + '</p>' +
    (all.length ? listRows(all) : '<p class="pgsub">' + TH('solo.blockEmpty') + '</p>') +
    '<button class="twbtn" id="scNew" type="button">' + TH('solo.new') + '</button>';
}
/* After Achieve.openAll writes the sheet: wire this group's buttons. */
function wireSheet(root) {
  if (!root || !root.querySelectorAll) return;
  var newB = document.getElementById('scNew');
  if (newB) newB.onclick = function () { if (global.buzz) global.buzz(); newSheet(); };
  var doneB = document.getElementById('scListDone');
  if (doneB) doneB.onclick = function () { if (global.closeSheet) global.closeSheet(); };
  Array.prototype.forEach.call(root.querySelectorAll('[data-scdel]'), function (b) {
    b.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      if (global.buzz) global.buzz();
      var list = !!document.getElementById('scListDone');       // in the list sheet: redraw it
      remove(b.getAttribute('data-scdel')).then(function () {
        if (global.toastOk) global.toastOk(T('solo.removed'));
        return refresh();
      }).then(function () {
        if (list) return listSheet();
        var row = b.parentNode;                                  // in the "This week" sheet: just drop the row
        if (row && row.parentNode) row.parentNode.removeChild(row);
      }).catch(function () {});
    };
  });
}

/* ---------- app data ---------- */
function canLoad() { return !!(global.Store && global.Store.sessions && global.Store.get); }
function signature(rows, sessions) {
  var last = sessions && sessions.length ? (sessions[sessions.length - 1].date_str || sessions[sessions.length - 1].date || '') : '';
  return JSON.stringify(rows) + '|' + (sessions ? sessions.length : 0) + '|' + last;
}
/* Load the challenges, work out every progress off the workout history, and keep the rows for the
 * Home card (which draws synchronously). */
function ensure(now) {
  if (!canLoad()) { state.rows = []; return Promise.resolve(state.rows); }
  return Promise.all([load(), global.Store.sessions()]).then(function (v) {
    var rows = v[0], sessions = asArray(v[1]);
    var sig = signature(rows, sessions);
    if (sig === state.sig) return state.rows;
    state.sig = sig;
    state.rows = rowsFor(rows, sessions, now || Date.now());
    return state.rows;
  }).catch(function () { return state.rows; });
}
/* After a change: redraw the Home card (Achieve owns it) through the one path used at boot. */
function refresh() {
  return ensure().then(function () {
    return global.Achieve && global.Achieve.refresh ? global.Achieve.refresh() : null;
  }).catch(function () {});
}

global.Solo = {
  KEY: KEY, KINDS: KINDS, MAX_ROWS: MAX_ROWS,
  clean: clean, load: load, save: save, add: add, remove: remove, idOf: idOf,
  windowOf: windowOf, addDays: addDays, rangeText: rangeText,
  measure: measure, value: value, completed: completed, status: status, statusOf: statusOf, rowsFor: rowsFor,
  title: title, progressText: progressText, detail: detail, templates: templates,
  ringHtml: ringHtml, exerciseOptions: exerciseOptions, muscleOptions: muscleOptions,
  cardRows: cardRows, listSheet: listSheet, newSheet: newSheet, formSheet: formSheet,
  sheetBlock: sheetBlock, wireSheet: wireSheet, ensure: ensure, refresh: refresh,
  rows: function () { return state.rows; }
};
})(window);
