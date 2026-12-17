/* Sollevo - multi-week programs (phase Prg): built-in library, user programs, editor and detail sheets.
 * Plain ES5, no DOM at load: functions only touch the document when called from the UI.
 */
(function (global) {
'use strict';

/* keys used through a computed prefix (rule labels, built-in names and descriptions) */
/* i18n-keys: prg.lib.b_foundation.name prg.lib.b_foundation.desc prg.lib.b_double.name prg.lib.b_double.desc prg.lib.b_strength.name prg.lib.b_strength.desc prg.lib.b_boxing.name prg.lib.b_boxing.desc prg.rule.linear prg.rule.double prg.rule.pct prg.rule.deload */

var BUILTIN = ['b_foundation', 'b_double', 'b_strength', 'b_boxing'];
var DEFAULTS = {weeks: 8, deloadEvery: 4, deloadPct: 60};
var editorCat = [];

function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }
function num(x, d) { var v = typeof x === 'number' ? x : parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
  });
}
function $(id) { return typeof document !== 'undefined' && document.getElementById ? document.getElementById(id) : null; }
function say(msg) { if (typeof global.toast === 'function') global.toast(msg); }
function okSay(msg) { if (typeof global.toastOk === 'function') global.toastOk(msg); else say(msg); }
function buzz(p) { if (typeof global.buzz === 'function') global.buzz(p); }
function openSheet(html) {
  if (typeof global.openSheet === 'function') { global.openSheet(html); return; }
  if (typeof document === 'undefined') return;
  if ($('sheetBody')) $('sheetBody').innerHTML = html;
  if ($('sheetBg')) $('sheetBg').classList.add('on');
  if ($('sheet')) $('sheet').classList.add('on');
}
function closeSheet() { if (typeof global.closeSheet === 'function') global.closeSheet(); }
function isBuiltinId(id) { return BUILTIN.indexOf(id) >= 0; }
function newId() { return 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function dayName(i) { return T('prg.dayDefault', {letter: String.fromCharCode(65 + (i % 26))}); }
function exName(n) { return global.I18n && global.I18n.exName ? global.I18n.exName(n) : String(n || ''); }
function weightText(w) {
  if (typeof global.wT === 'function') return global.wT(w);
  if (global.GymCore && global.GymCore.wTxt) return global.GymCore.wTxt(w);
  return String(w);
}

/* ---------- sanitizer / validation ---------- */
function numOr(x, d) { var v = typeof x === 'number' ? x : parseFloat(x); return isFinite(v) ? v : d; }
function intClamp(x, lo, hi, d) {
  var v = Math.round(numOr(x, d));
  return Math.max(lo, Math.min(hi, v));
}
function numClamp(x, lo, hi, d) {
  return Math.max(lo, Math.min(hi, numOr(x, d)));
}
function cleanExercise(ex) {
  if (!ex || typeof ex !== 'object') return null;
  var name = typeof ex.name === 'string' ? ex.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (!name) return null;
  var rule = ex.rule;
  if (rule !== 'linear' && rule !== 'double' && rule !== 'pct') return null;
  var sets = intClamp(ex.sets, 1, 10, 3);
  var reps = intClamp(ex.reps, 1, 30, 5);
  var out = {
    name: name, sets: sets, reps: reps, rule: rule,
    start: Math.max(0, numOr(ex.start, 0)),
    inc: Math.max(0, numOr(ex.inc, 0))
  };
  if (rule === 'double') {
    var top = intClamp(ex.repsTop, 1, 30, reps);
    out.repsTop = Math.max(reps, Math.min(30, top));
  } else if (rule === 'pct') {
    out.pct = numClamp(ex.pct, 1, 100, 70);
    out.incPct = Math.max(0, numOr(ex.incPct, 0));
  }
  return out;
}
function clean(program) {
  if (!program || typeof program !== 'object') return null;
  var name = typeof program.name === 'string' ? program.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  if (!name) return null;
  var out = {};
  if (typeof program.id === 'string' && program.id.trim()) out.id = program.id.trim().slice(0, 80);
  out.name = name;
  out.weeks = intClamp(program.weeks, 1, 16, DEFAULTS.weeks);
  out.deloadEvery = intClamp(program.deloadEvery, 0, 12, DEFAULTS.deloadEvery);
  out.deloadPct = numClamp(program.deloadPct, 40, 80, DEFAULTS.deloadPct);
  var days = [];
  asArray(program.days).slice(0, 7).forEach(function (day, di) {
    if (!day || typeof day !== 'object') return;
    var dn = typeof day.name === 'string' ? day.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (!dn) dn = dayName(di);
    var exs = [];
    asArray(day.exercises).slice(0, 12).forEach(function (ex) {
      var c = cleanExercise(ex);
      if (c) exs.push(c);
    });
    if (exs.length) days.push({name: dn, exercises: exs});
  });
  if (!days.length) return null;
  out.days = days;
  return out;
}
function cleanRun(r) {
  if (!r || typeof r !== 'object') return null;
  var pid = typeof r.pid === 'string' ? r.pid.trim().slice(0, 80) : '';
  if (!pid) return null;
  var out = {
    pid: pid,
    week: Math.max(1, Math.min(16, Math.floor(num(r.week, 1)))),
    day: Math.max(0, Math.min(6, Math.floor(num(r.day, 0))))
  };
  if (r.finished) out.finished = true;
  return out;
}
function isDeloadWeek(program, week) {
  var every = num(program && program.deloadEvery, 0);
  week = Math.max(1, Math.floor(num(week, 1)));
  return every > 0 && week % every === 0;
}

/* ---------- built-in library (read-only originals; never stored) ---------- */
function E(name, sets, reps, rule, start, inc, repsTop, pct, incPct) {
  var o = {name: name, sets: sets, reps: reps, rule: rule, start: start, inc: inc};
  if (repsTop != null) o.repsTop = repsTop;
  if (pct != null) o.pct = pct;
  if (incPct != null) o.incPct = incPct;
  return o;
}
function builtins() {
  return [
    {id: 'b_foundation', name: T('prg.lib.b_foundation.name'), weeks: 8, deloadEvery: 4, deloadPct: 60, days: [
      {name: dayName(0), exercises: [
        E("Squat (Barbell)", 3, 5, 'linear', 40, 2.5),
        E("Bench Press (Barbell)", 3, 5, 'linear', 40, 2.5),
        E("Bent Over Row (Barbell)", 3, 8, 'double', 35, 2.5, 12),
        E("Lateral Raise (Dumbbell)", 3, 10, 'double', 6, 1, 15),
        E("Crunch", 3, 12, 'linear', 0, 0)
      ]},
      {name: dayName(1), exercises: [
        E("Deadlift (Barbell)", 3, 5, 'linear', 60, 5),
        E("Overhead Press (Barbell)", 3, 5, 'linear', 25, 2.5),
        E("Lat Pulldown (Cable)", 3, 8, 'double', 30, 2.5, 12),
        E("Lying Leg Curl (Machine)", 3, 10, 'double', 20, 2.5, 15),
        E("Bicep Curl (Dumbbell)", 3, 10, 'double', 8, 1, 15)
      ]},
      {name: dayName(2), exercises: [
        E("Leg Press (Machine)", 3, 5, 'linear', 80, 5),
        E("Incline Bench Press (Dumbbell)", 3, 8, 'double', 16, 2, 12),
        E("Seated Cable Row - Bar Grip", 3, 8, 'double', 35, 2.5, 12),
        E("Shoulder Press (Machine)", 3, 8, 'double', 25, 2.5, 12),
        E("Standing Calf Raise (Machine)", 3, 10, 'double', 40, 5, 15)
      ]}
    ]},
    {id: 'b_double', name: T('prg.lib.b_double.name'), weeks: 8, deloadEvery: 4, deloadPct: 60, days: [
      {name: dayName(0), exercises: [
        E("Bench Press (Barbell)", 3, 6, 'double', 40, 2.5, 10),
        E("Bent Over Row (Barbell)", 3, 6, 'double', 35, 2.5, 10),
        E("Overhead Press (Dumbbell)", 3, 8, 'double', 12, 2, 12),
        E("Lat Pulldown (Cable)", 3, 8, 'double', 30, 2.5, 12),
        E("Bicep Curl (Dumbbell)", 3, 10, 'double', 8, 1, 15),
        E("Triceps Pushdown", 3, 10, 'double', 20, 2.5, 15)
      ]},
      {name: dayName(1), exercises: [
        E("Squat (Barbell)", 3, 6, 'double', 40, 2.5, 10),
        E("Romanian Deadlift (Barbell)", 3, 8, 'double', 40, 2.5, 12),
        E("Leg Press (Machine)", 3, 10, 'double', 80, 10, 15),
        E("Lying Leg Curl (Machine)", 3, 10, 'double', 20, 2.5, 15),
        E("Standing Calf Raise (Machine)", 3, 10, 'double', 40, 5, 15)
      ]},
      {name: dayName(2), exercises: [
        E("Deadlift (Barbell)", 3, 5, 'double', 60, 5, 8),
        E("Incline Bench Press (Dumbbell)", 3, 8, 'double', 16, 2, 12),
        E("Seated Cable Row - Bar Grip", 3, 8, 'double', 35, 2.5, 12),
        E("Leg Extension (Machine)", 3, 10, 'double', 30, 2.5, 15),
        E("Lateral Raise (Dumbbell)", 3, 12, 'double', 6, 1, 18)
      ]}
    ]},
    {id: 'b_strength', name: T('prg.lib.b_strength.name'), weeks: 8, deloadEvery: 4, deloadPct: 60, days: [
      {name: dayName(0), exercises: [
        E("Squat (Barbell)", 5, 5, 'pct', 40, 0, null, 75, 2.5),
        E("Bench Press (Barbell)", 5, 5, 'pct', 40, 0, null, 75, 2.5),
        E("Bent Over Row (Barbell)", 3, 8, 'double', 35, 2.5, 12)
      ]},
      {name: dayName(1), exercises: [
        E("Deadlift (Barbell)", 3, 5, 'pct', 60, 0, null, 75, 2.5),
        E("Overhead Press (Barbell)", 5, 5, 'pct', 25, 0, null, 70, 2.5),
        E("Lat Pulldown (Cable)", 3, 8, 'double', 30, 2.5, 12),
        E("Bicep Curl (Dumbbell)", 3, 10, 'double', 8, 1, 15)
      ]},
      {name: dayName(2), exercises: [
        E("Squat (Barbell)", 5, 5, 'pct', 40, 0, null, 75, 2.5),
        E("Bench Press - Close Grip (Barbell)", 3, 8, 'pct', 25, 0, null, 65, 2.5),
        E("Lat Pulldown (Cable)", 3, 8, 'double', 30, 2.5, 12),
        E("Triceps Pushdown", 3, 10, 'double', 20, 2.5, 15)
      ]},
      {name: dayName(3), exercises: [
        E("Deadlift (Barbell)", 3, 5, 'pct', 60, 0, null, 80, 2.5),
        E("Overhead Press (Barbell)", 3, 8, 'pct', 25, 0, null, 65, 2.5),
        E("Seated Cable Row - Bar Grip", 3, 8, 'double', 35, 2.5, 12),
        E("Lying Leg Curl (Machine)", 3, 10, 'double', 20, 2.5, 15)
      ]}
    ]},
    {id: 'b_boxing', name: T('prg.lib.b_boxing.name'), weeks: 8, deloadEvery: 4, deloadPct: 60, days: [
      {name: dayName(0), exercises: [
        E("Single-Arm Landmine Press", 3, 8, 'linear', 10, 2.5),
        E("Med Ball Rotational Scoop Toss", 3, 8, 'linear', 4, 1),
        E("Face Pull", 3, 12, 'double', 15, 2.5, 18),
        E("Hanging Knee Raise", 3, 10, 'linear', 0, 0)
      ]},
      {name: dayName(1), exercises: [
        E("Med Ball Slam", 3, 10, 'linear', 6, 1),
        E("Med Ball Chest Pass", 3, 10, 'linear', 6, 1),
        E("Pallof Press", 3, 12, 'double', 10, 2.5, 18),
        E("Russian Twist", 3, 16, 'linear', 4, 1),
        E("Burpee", 3, 10, 'linear', 0, 0)
      ]},
      {name: dayName(2), exercises: [
        E("Box Jump", 3, 5, 'linear', 0, 0),
        E("Trap Bar Jump", 3, 5, 'linear', 20, 2.5),
        E("Plate Neck Curl", 3, 12, 'double', 2.5, 1, 18),
        E("Plate Neck Extension", 3, 12, 'double', 2.5, 1, 18),
        E("Farmer's Carry", 3, 20, 'linear', 20, 2)
      ]}
    ]}
  ];
}

function library() {
  return builtins().map(function (p) { return clean(p); }).filter(function (p) { return !!p; });
}
function findBuiltin(id) {
  var lib = library(), i;
  for (i = 0; i < lib.length; i++) if (lib[i].id === id) return lib[i];
  return null;
}
function nameOf(p) {
  if (!p) return '';
  if (isBuiltinId(p.id)) return T('prg.lib.' + p.id + '.name');
  return String(p.name || '');
}
function descOf(p) {
  if (!p) return '';
  if (isBuiltinId(p.id)) return T('prg.lib.' + p.id + '.desc');
  return '';
}

/* ---------- storage helpers ---------- */
function cleanList(v) {
  var out = [];
  asArray(v).forEach(function (p) {
    var c = clean(p);
    if (c && c.id && !isBuiltinId(c.id)) out.push(c);
  });
  return out;
}
function readList() {
  if (!global.Store || typeof global.Store.get !== 'function') return Promise.resolve([]);
  return Promise.resolve(global.Store.get('programs')).then(function (v) { return cleanList(v); }, function () { return []; });
}
function readRun() {
  if (!global.Store || typeof global.Store.get !== 'function') return Promise.resolve(null);
  return Promise.resolve(global.Store.get('programRun')).then(function (v) { return cleanRun(v); }, function () { return null; });
}
function listUser() { return readList(); }
function save(program) {
  var src = clone(program || {});
  if (!src.id || typeof src.id !== 'string' || isBuiltinId(src.id) || !src.id.trim()) src.id = newId();
  var c = clean(src);
  if (!c || !c.id) return Promise.resolve({ok: false, error: T('prg.invalid')});
  return readList().then(function (list) {
    var found = false;
    list = list.map(function (p) {
      if (p.id === c.id) { found = true; return c; }
      return p;
    });
    if (!found) list.push(c);
    if (list.length > 50) list = list.slice(-50);
    if (!global.Store || typeof global.Store.set !== 'function') return {ok: false, error: T('prg.invalid')};
    return Promise.resolve(global.Store.set('programs', list)).then(function () { return {ok: true, program: c}; });
  }, function () { return {ok: false, error: T('prg.invalid')}; });
}
function remove(id) {
  if (!id || !global.Store || typeof global.Store.set !== 'function') return Promise.resolve({ok: false});
  return readList().then(function (list) {
    var next = list.filter(function (p) { return p.id !== id; });
    return Promise.resolve(global.Store.set('programs', next)).then(function () {
      return readRun();
    }).then(function (run) {
      if (run && run.pid === id) return global.Store.set('programRun', null);
    }).then(function () { return {ok: true}; }, function () { return {ok: false}; });
  });
}
function cloneProgram(src) {
  var b = typeof src === 'string' ? findBuiltin(src) : (src ? clone(src) : null);
  if (!b) return null;
  var srcId = b.id;
  var c = clean(b);
  if (!c) return null;
  var display = isBuiltinId(srcId) ? T('prg.lib.' + srcId + '.name') : String(b.name || '');
  c.id = newId();
  c.name = T('prg.copyName', {name: display}).slice(0, 60);
  return c;
}

/* ---------- pure run / target helpers ---------- */
function advance(program, run) {
  var p = clean(program) || program;
  if (!p || !asArray(p.days).length) return cleanRun(run);
  var days = p.days.length, weeks = Math.max(1, Math.min(16, Math.floor(num(p.weeks, DEFAULTS.weeks))));
  var r = cleanRun(run) || {pid: p.id || '', week: 1, day: 0};
  if (!r.pid) r.pid = p.id || '';
  if (r.finished) return {pid: r.pid, week: weeks, day: days - 1, finished: true};
  var week = Math.min(weeks, Math.max(1, r.week));
  var day = Math.min(days - 1, Math.max(0, r.day));
  if (day + 1 < days) return {pid: r.pid, week: week, day: day + 1};
  if (week < weeks) return {pid: r.pid, week: week + 1, day: 0};
  return {pid: r.pid, week: weeks, day: days - 1, finished: true};
}
function e1val(e1rmOf, name) {
  if (typeof e1rmOf === 'function') return num(e1rmOf(name), 0);
  if (e1rmOf && typeof e1rmOf === 'object') return num(e1rmOf[name], 0);
  return num(e1rmOf, 0);
}
function targets(program, week, dayIndex, e1rmOf) {
  var G = global.GymCore;
  var p = clean(program) || program;
  if (!p || !asArray(p.days).length || !G) return [];
  var day = (dayIndex && typeof dayIndex === 'object' && dayIndex.exercises) ? dayIndex
    : p.days[Math.max(0, Math.floor(num(dayIndex, 0)))];
  if (!day) return [];
  return asArray(day.exercises).map(function (ex) {
    var t = G.programTarget(ex, week, p, {e1rm: e1val(e1rmOf, ex.name)});
    return {name: ex.name, rule: G.programRuleAt(ex, week, p), target: t, ex: ex};
  });
}
function makeE1rm(planObj) {
  var map = {};
  asArray(planObj && planObj.exercises).forEach(function (e) {
    if (e && e.name) map[e.name] = e.best ? num(e.best.e1rm, 0) : 0;
  });
  return function (name) { return num(map[name], 0); };
}

/* ---------- plan / catalogue ---------- */
var planWait = null;
function ensurePlan() {
  if (global.plan && Array.isArray(global.plan.exercises) && global.plan.exercises.length) return Promise.resolve(global.plan);
  if (planWait) return planWait;
  if (global.Store && typeof global.Store.plan === 'function') {
    planWait = Promise.resolve().then(function () { return global.Store.plan(); }).then(function (p) {
      planWait = null; return p || null;
    }, function () { planWait = null; return null; });
    return planWait;
  }
  return Promise.resolve(null);
}
function catalogue(planObj) {
  var G = global.GymCore;
  if (planObj && Array.isArray(planObj.exercises) && planObj.exercises.length) return planObj.exercises;
  if (global.plan && Array.isArray(global.plan.exercises) && global.plan.exercises.length) return global.plan.exercises;
  if (G && G.exerciseDb) {
    return asArray(G.exerciseDb()).map(function (e) {
      return {name: e.name, cardio: !!e.cardio, timed: false, best: {e1rm: 0}};
    });
  }
  return [];
}
function buildExercises(program, week, dayIndex, e1rmOf, cat) {
  var G = global.GymCore;
  var p = clean(program) || program;
  if (!p || !G || !asArray(p.days).length) return [];
  var day = p.days[Math.max(0, Math.floor(num(dayIndex, 0)))];
  if (!day) return [];
  var list = asArray(cat);
  if (!list.length) list = catalogue(null);
  var byName = {};
  list.forEach(function (e) { if (e && e.name) byName[e.name] = e; });
  var out = [];
  asArray(day.exercises).forEach(function (ex) {
    var nm = ex.name;
    if (G.isCardio && G.isCardio(nm)) return;
    if (G.isTimed && G.isTimed(nm)) return;
    var base = byName[nm];
    var info;
    if (base && base.target && base.warmup && base.muscles) info = clone(base);
    else if (base) {
      info = G.newExercise ? G.newExercise(nm, {notes: function () { return {}; }, custom: function () { return []; }}) : clone(base);
      if (base.best) info.best = clone(base.best);
    } else {
      info = G.newExercise ? G.newExercise(nm, {notes: function () { return {}; }, custom: function () { return []; }}) : {name: nm};
    }
    var tg = G.programTarget(ex, week, p, {e1rm: e1val(e1rmOf, nm)});
    info.name = nm;
    info.target = tg;
    info.warmup = G.warmup ? G.warmup(nm, tg) : [];
    info.done = [];
    info.warm_done = [];
    info.why = '';
    info.ss = '';
    info.timed = false;
    info.cardio = false;
    delete info.tip;
    out.push(info);
  });
  return out;
}
function startDay(program, week, dayIndex, e1rmOf) {
  var p = clean(program);
  if (!p) return Promise.resolve({ok: false, error: T('prg.invalid')});
  if (global.live && !global.live.finished) return Promise.resolve({ok: false, error: T('prg.inProgress')});
  week = Math.max(1, Math.min(p.weeks, Math.floor(num(week, 1))));
  dayIndex = Math.max(0, Math.min(p.days.length - 1, Math.floor(num(dayIndex, 0))));
  return ensurePlan().then(function (planObj) {
    var cat = catalogue(planObj);
    var lookup = e1rmOf || makeE1rm(planObj);
    var exs = buildExercises(p, week, dayIndex, lookup, cat);
    if (!exs.length) return {ok: false, error: T('prg.invalid')};
    var day = p.days[dayIndex];
    var routine = nameOf(p) + ' \u00b7 W' + week + ' ' + day.name;
    var nextRun = advance(p, {pid: p.id, week: week, day: dayIndex});
    var payload = {op: 'start', routine: routine, exercises: exs};
    var out = {ok: true, program: p, week: week, day: dayIndex, routine: routine, exercises: exs, run: nextRun};
    if (typeof global.op !== 'function') return out;
    return Promise.resolve(global.op(payload)).then(function () {
      if (global.Store && typeof global.Store.set === 'function') {
        return Promise.resolve(global.Store.set('programRun', nextRun)).then(function () { return out; }, function () { return out; });
      }
      return out;
    }, function () { return {ok: false, error: T('prg.startFail')}; });
  });
}

/* ---------- styles ---------- */
function ensureCss() {
  if (typeof document === 'undefined' || !document.createElement || $('prgCss')) return;
  var s = document.createElement('style');
  s.id = 'prgCss';
  s.textContent = [
    '.prg-row{display:flex;align-items:center;gap:6px;margin-bottom:8px}',
    '.prg-open{display:flex;align-items:center;gap:8px;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px;min-height:56px;width:100%}',
    '.prg-row .prg-open{flex:1;min-width:0}',
    '.prg-open .t{flex:1;min-width:0;display:block}',
    '.prg-open b{display:block;font-size:15px;font-weight:700}',
    '.prg-open small{display:block;color:var(--dim);font-size:12.5px;margin-top:2px;line-height:1.35}',
    '.prg-ic{flex:none;width:44px;height:44px;border-radius:12px;background:var(--card2);color:var(--dim);font-size:16px}',
    '.prg-actions{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}',
    '.prg-actions button{flex:1;min-width:120px}',
    '.prg-weeks{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;margin:6px 0 10px;scrollbar-width:none}',
    '.prg-weeks button{flex:none;min-height:44px;padding:0 12px;border-radius:999px;border:1px solid var(--line);background:var(--card2);color:var(--dim);font-size:13px;font-weight:700}',
    '.prg-weeks button.on{background:var(--volt);border-color:transparent;color:#0c0e12}',
    '.prg-day{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:10px;margin-bottom:10px}',
    '.prg-day .hd{display:flex;align-items:center;gap:6px;margin-bottom:6px}',
    '.prg-day .hd .txt{flex:1;min-width:0;margin:0;padding:8px 10px;height:44px;font-size:14px}',
    '.prg-day .hd button,.prg-excard .hd button{width:44px;height:44px;border-radius:10px;background:var(--card2);color:var(--dim);font-size:15px;flex:none}',
    '.prg-ex{padding:7px 0;border-top:1px solid var(--line)}',
    '.prg-ex:first-of-type{border-top:0}',
    '.prg-ex .top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}',
    '.prg-ex b{font-size:14px;font-weight:650}',
    '.prg-ex .num{flex:none;font-size:13.5px;font-weight:700;white-space:nowrap}',
    '.prg-ex small{display:block;color:var(--dim);font-size:11.5px;margin-top:1px}',
    '.prg-excard{background:var(--card2);border:1px solid var(--line);border-radius:14px;padding:8px;margin:6px 0}',
    '.prg-excard .hd{display:flex;align-items:center;gap:6px;margin-bottom:4px}',
    '.prg-excard .hd b{flex:1;min-width:0;font-size:13.5px;overflow-wrap:anywhere}',
    '.prg-excard .pgseg{display:flex;gap:4px;margin:4px 0 6px}',
    '.prg-excard .pgseg button{flex:1;min-height:44px;padding:0 6px;border-radius:9px;background:var(--card);border:1px solid var(--line);color:var(--dim);font-size:12px;font-weight:650}',
    '.prg-excard .pgseg button.on{background:var(--volt);border-color:transparent;color:#0c0e12}',
    '.prg-f{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}',
    '.prg-f label{display:block;font-size:11px;color:var(--dim);font-weight:600}',
    '.prg-f input{width:100%;margin:2px 0 0;padding:6px 8px;height:44px;border-radius:10px;font-size:14px}',
    '.prg-f .txt{background:var(--card);border:1px solid var(--line);color:var(--text)}',
    '.prg-note{color:var(--dim);font-size:13px;margin:4px 2px 10px;line-height:1.4}',
    '.prg-empty{color:var(--dim);font-size:13.5px;margin:2px 2px 12px}',
    '.prg-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:4px 0 10px}',
    '.prg-fields label{display:block;font-size:12px;color:var(--dim);font-weight:600}',
    '.prg-fields .txt{width:100%;margin:3px 0 0;padding:8px 10px;height:44px;font-size:15px}',
    '.prg-search{margin:4px 0 2px;height:44px;font-size:14px}',
    '.prg-day .list .it{min-height:44px}',
    '.prg-info{color:var(--dim);font-size:12.5px;margin:0 2px 8px}'
  ].join('');
  (document.head || document.documentElement).appendChild(s);
}

/* ---------- UI: programs list ---------- */
function metaOf(p) {
  return T('prg.weeks', {n: p.weeks}) + ' \u00b7 ' + T('prg.days', {n: asArray(p.days).length});
}
function deloadText(p) {
  return p.deloadEvery > 0 ? T('prg.deloadOn', {n: p.deloadEvery, pct: p.deloadPct}) : T('prg.deloadOff');
}
function open() {
  ensureCss();
  return readList().then(function (list) {
    if (typeof global.openSheet !== 'function' && !$('sheetBody')) return {ok: false};
    var lib = library();
    var html = '<h2 style="margin:0 0 8px;font-size:24px">' + TH('prg.title') + '</h2>';
    html += '<div class="label">' + TH('prg.lib') + '</div><div class="list">';
    lib.forEach(function (p) {
      html += '<button type="button" class="prg-open" data-open="' + esc(p.id) + '"><span class="t"><b>' +
        esc(nameOf(p)) + '</b><small>' + esc(metaOf(p) + ' \u00b7 ' + descOf(p)) + '</small></span>' +
        '<span aria-hidden="true">\u203a</span></button>';
    });
    html += '</div><div class="label">' + TH('prg.mine') + '</div>';
    if (!list.length) html += '<p class="prg-empty">' + TH('prg.empty') + '</p>';
    else {
      html += '<div class="list">';
      list.forEach(function (p) {
        html += '<div class="prg-row"><button type="button" class="prg-open" data-open="' + esc(p.id) + '">' +
          '<span class="t"><b>' + esc(p.name) + '</b><small>' + esc(metaOf(p)) + '</small></span></button>' +
          '<button type="button" class="prg-ic" data-edit="' + esc(p.id) + '" aria-label="' + esc(T('prg.edit')) + '">\u270e</button>' +
          '<button type="button" class="prg-ic" data-del="' + esc(p.id) + '" aria-label="' + esc(T('prg.delete')) + '">\u2715</button></div>';
      });
      html += '</div>';
    }
    html += '<button type="button" class="log" id="prgNew" style="margin-top:12px">' + TH('prg.new') + '</button>';
    openSheet(html);
    var body = $('sheetBody');
    if (!body) return {ok: true};
    Array.prototype.forEach.call(body.querySelectorAll('[data-open]'), function (b) {
      b.onclick = function () { buzz(); detail(b.getAttribute('data-open')); };
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-edit]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-edit');
        var found = list.filter(function (p) { return p.id === id; })[0];
        if (found) { buzz(); edit(found); }
      };
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-del');
        var found = list.filter(function (p) { return p.id === id; })[0];
        if (!found) return;
        if (!confirm(T('prg.deleteAsk', {name: found.name}))) return;
        buzz(); remove(id).then(function () { okSay(T('prg.deleted')); open(); });
      };
    });
    if ($('prgNew')) $('prgNew').onclick = function () {
      buzz();
      edit({id: '', name: '', weeks: DEFAULTS.weeks, deloadEvery: DEFAULTS.deloadEvery, deloadPct: DEFAULTS.deloadPct,
        days: [{name: dayName(0), exercises: []}]});
    };
    return {ok: true};
  });
}

/* ---------- UI: detail sheet ---------- */
var openPid = null, openWeek = null;
function detail(id) {
  ensureCss();
  var base;
  if (isBuiltinId(id)) base = Promise.resolve(findBuiltin(id));
  else base = readList().then(function (l) { return l.filter(function (x) { return x.id === id; })[0] || null; });
  return base.then(function (found) {
    if (!found) { say(T('prg.invalid')); return {ok: false}; }
    var p = clean(found) || found;
    return Promise.all([ensurePlan(), readRun()]).then(function (v) {
      var planObj = v[0], run = v[1];
      if (openPid !== p.id) { openPid = p.id; openWeek = null; }
      if (!openWeek) {
        if (run && run.pid === p.id) openWeek = Math.min(p.weeks, Math.max(1, run.week));
        else openWeek = 1;
      }
      openWeek = Math.min(p.weeks, Math.max(1, openWeek));
      renderDetail(p, run, planObj, openWeek);
      return {ok: true, program: p, run: run};
    });
  });
}
function renderDetail(p, run, planObj, week) {
  ensureCss();
  var e1 = makeE1rm(planObj);
  var html = '<h2 style="margin:0 0 4px;font-size:24px">' + esc(nameOf(p)) + '</h2>';
  html += '<p class="sub" style="margin-bottom:8px">' + esc(metaOf(p) + ' \u00b7 ' + deloadText(p)) + '</p>';
  if (isBuiltinId(p.id)) {
    html += '<p class="prg-note">' + esc(descOf(p)) + '</p>' +
      '<div class="prg-actions"><button type="button" class="finish" id="prgCopy">' + TH('prg.copy') + '</button></div>';
  } else {
    html += '<div class="prg-actions"><button type="button" class="finish" id="prgEdit">' + TH('prg.edit') + '</button>' +
      '<button type="button" class="danger" id="prgDel" style="flex:1">' + TH('prg.delete') + '</button></div>';
  }
  if (run && run.pid === p.id) {
    if (run.finished) {
      html += '<p class="prg-note"><b>' + TH('prg.finished') + '</b></p>' +
        '<button type="button" class="log" id="prgRestart" style="margin-bottom:10px">' + TH('prg.restart') + '</button>';
    } else {
      html += '<p class="prg-info"><b>' + TH('prg.nextUp') + '</b> ' +
        TH('prg.runAt', {week: run.week, day: run.day + 1}) + '</p>';
    }
  }
  html += '<div class="label">' + esc(T('prg.weekN', {n: week})) + '</div>';
  html += '<div class="prg-weeks" id="prgWeeks" role="tablist">';
  for (var w = 1; w <= p.weeks; w++) {
    html += '<button type="button" role="tab" aria-selected="' + (w === week ? 'true' : 'false') +
      '" class="' + (w === week ? 'on' : '') + '" data-w="' + w + '">' + esc(T('prg.weekN', {n: w})) + '</button>';
  }
  html += '</div>';
  if (isDeloadWeek(p, week)) html += '<p class="prg-note">' + TH('prg.deloadWeek', {pct: p.deloadPct}) + '</p>';
  p.days.forEach(function (day, di) {
    html += '<div class="prg-day"><div class="hd" style="margin-bottom:2px"><b style="font-size:15px">' + esc(day.name) + '</b></div>';
    targets(p, week, di, e1).forEach(function (t) {
      var first = t.target[0] || {w: 0, r: 0};
      var line = t.target.length + '\u00d7' + first.r + ' \u2014 ' + weightText(first.w);
      html += '<div class="prg-ex"><div><div class="top"><b>' + esc(exName(t.name)) + '</b><span class="num">' +
        esc(line) + '</span></div><small>' + esc(T('prg.rule.' + t.rule)) + '</small></div></div>';
    });
    html += '<button type="button" class="log prg-start" id="prgStart' + di + '" data-day="' + di +
      '" style="margin-top:8px;height:46px">' + TH('prg.startDay') + '</button></div>';
  });
  openSheet(html);
  var body = $('sheetBody');
  if (!body) return;
  function rerender(newWeek) {
    openWeek = newWeek;
    var sheet = $('sheet');
    var top = sheet ? sheet.scrollTop : 0;
    renderDetail(p, run, planObj, openWeek);
    if ($('sheet')) $('sheet').scrollTop = top;
  }
  Array.prototype.forEach.call(body.querySelectorAll('#prgWeeks [data-w]'), function (b) {
    b.onclick = function () { buzz(6); rerender(Math.max(1, Math.min(p.weeks, floorNum(b.getAttribute('data-w'), 1)))); };
  });
  if ($('prgCopy')) $('prgCopy').onclick = function () {
    buzz();
    var c = cloneProgram(p);
    if (c) edit(c); else say(T('prg.invalid'));
  };
  if ($('prgEdit')) $('prgEdit').onclick = function () { buzz(); edit(p); };
  if ($('prgDel')) $('prgDel').onclick = function () {
    if (!confirm(T('prg.deleteAsk', {name: nameOf(p)}))) return;
    buzz(); remove(p.id).then(function () { okSay(T('prg.deleted')); open(); });
  };
  if ($('prgRestart')) $('prgRestart').onclick = function () {
    buzz();
    var reset = {pid: p.id, week: 1, day: 0};
    if (global.Store && typeof global.Store.set === 'function') {
      Promise.resolve(global.Store.set('programRun', reset)).then(function () {
        run = reset; openWeek = 1; renderDetail(p, run, planObj, 1);
      });
    } else {
      run = reset; openWeek = 1; renderDetail(p, run, planObj, 1);
    }
  };
  Array.prototype.forEach.call(body.querySelectorAll('.prg-start'), function (b) {
    b.onclick = function () {
      buzz(15);
      launch(p, week, parseInt(b.getAttribute('data-day'), 10), e1);
    };
  });
}
function floorNum(x, d) { var v = parseFloat(x); return isFinite(v) ? Math.floor(v) : d; }
function launch(program, week, dayIndex, e1rmOf) {
  if (global.live && !global.live.finished) {
    say(T('prg.inProgress'));
    return Promise.resolve({ok: false, error: T('prg.inProgress')});
  }
  return startDay(program, week, dayIndex, e1rmOf).then(function (res) {
    if (!res || !res.ok) { say((res && res.error) || T('prg.startFail')); return res || {ok: false}; }
    closeSheet();
    if (typeof global.show === 'function') global.show('work');
    if (typeof global.render === 'function') global.render();
    return res;
  }, function () { say(T('prg.startFail')); return {ok: false, error: T('prg.startFail')}; });
}

/* ---------- UI: editor sheet ---------- */
var FIELD_LABELS = {sets: 'prg.sets', reps: 'prg.reps', repsTop: 'prg.repsTop', start: 'prg.start', inc: 'prg.inc',
  pct: 'prg.pctField', incPct: 'prg.incPct'};
function defaultEx(name) {
  return {name: name, sets: 3, reps: 5, rule: 'linear', start: 20, inc: 2.5};
}
function edit(program) {
  ensureCss();
  var src = program;
  if (src && isBuiltinId(src.id)) src = cloneProgram(src);
  var model;
  if (src && typeof src === 'object') model = clone(src);
  else model = {id: '', name: '', weeks: DEFAULTS.weeks, deloadEvery: DEFAULTS.deloadEvery, deloadPct: DEFAULTS.deloadPct,
    days: [{name: dayName(0), exercises: []}]};
  if (!asArray(model.days).length) model.days = [{name: dayName(0), exercises: []}];
  if (model.weeks == null) model.weeks = DEFAULTS.weeks;
  if (model.deloadEvery == null) model.deloadEvery = DEFAULTS.deloadEvery;
  if (model.deloadPct == null) model.deloadPct = DEFAULTS.deloadPct;
  model.days.forEach(function (d) {
    if (!d.name) d.name = dayName(0);
    if (!asArray(d.exercises)) d.exercises = [];
  });
  return ensurePlan().then(function (planObj) {
    editorCat = catalogue(planObj);
    openEditor(model);
  });
}
function openEditor(model) {
  var isExisting = !!(model.id && !isBuiltinId(model.id));
  var opts = [0, 3, 4, 6, 8];
  var curEvery = Math.max(0, Math.min(12, Math.round(numOr(model.deloadEvery, DEFAULTS.deloadEvery))));
  if (opts.indexOf(curEvery) < 0) { opts.push(curEvery); opts.sort(function (a, b) { return a - b; }); }
  var html = '<h2 style="margin:0 0 8px;font-size:24px">' + TH(isExisting ? 'prg.editTitle' : 'prg.newTitle') + '</h2>' +
    '<label class="prg-note" for="prgName">' + TH('prg.name') + '</label>' +
    '<input class="txt" id="prgName" maxlength="60" placeholder="' + esc(T('prg.namePh')) + '" value="' + esc(model.name || '') + '" autocomplete="off">' +
    '<div class="prg-fields">' +
      '<label>' + TH('prg.weeksLabel') + '<input class="txt" id="prgWeeks" type="number" min="1" max="16" step="1" inputmode="numeric" value="' + esc(model.weeks) + '"></label>' +
      '<label>' + TH('prg.deloadEvery') + '<select class="txt" id="prgDeloadEvery">' + opts.map(function (n) {
        return '<option value="' + n + '"' + (n === curEvery ? ' selected' : '') + '>' +
          (n === 0 ? esc(T('prg.deloadOffOpt')) : esc(T('prg.everyWeeks', {n: n}))) + '</option>';
      }).join('') + '</select></label>' +
      '<label>' + TH('prg.deloadPct') + '<input class="txt" id="prgDeloadPct" type="number" min="40" max="80" step="5" inputmode="numeric" value="' + esc(model.deloadPct) + '"></label>' +
    '</div>' +
    '<div class="label">' + TH('prg.daysLabel') + '</div>' +
    '<div id="prgDays"></div>' +
    '<button type="button" class="ghost" id="prgAddDay">' + TH('prg.addDay') + '</button>' +
    '<button type="button" class="log" id="prgSave" style="margin-top:12px">' + TH('prg.save') + '</button>' +
    (isExisting ? '<button type="button" class="danger" id="prgEditorDel">' + TH('prg.delete') + '</button>' : '');
  openSheet(html);
  function fieldHtml(di, ei, f, val, min, max, step) {
    return '<label>' + TH(FIELD_LABELS[f]) + '<input class="txt" type="number" inputmode="decimal" min="' + min + '" max="' + max +
      '" step="' + step + '" data-f="' + f + '" data-d="' + di + '" data-e="' + ei + '" value="' + esc(val) + '"></label>';
  }
  function sync() {
    var n = $('prgName'); if (n) model.name = n.value;
    var w = $('prgWeeks'); if (w) model.weeks = w.value;
    var de = $('prgDeloadEvery'); if (de) model.deloadEvery = de.value;
    var dp = $('prgDeloadPct'); if (dp) model.deloadPct = dp.value;
    var box = $('prgDays'); if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('[data-dn]'), function (inp) {
      var d = parseInt(inp.getAttribute('data-dn'), 10);
      if (model.days[d]) model.days[d].name = inp.value;
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-f]'), function (inp) {
      var d = parseInt(inp.getAttribute('data-d'), 10), e = parseInt(inp.getAttribute('data-e'), 10);
      var f = inp.getAttribute('data-f');
      if (model.days[d] && model.days[d].exercises[e]) model.days[d].exercises[e][f] = inp.value;
    });
  }
  function drawDays() {
    var box = $('prgDays'); if (!box) return;
    var out = '';
    asArray(model.days).forEach(function (day, di) {
      out += '<div class="prg-day" data-d="' + di + '">' +
        '<div class="hd"><input class="txt" data-dn="' + di + '" maxlength="40" value="' + esc(day.name || '') +
        '" aria-label="' + esc(T('prg.dayName')) + '">' +
        (model.days.length > 1 ? '<button type="button" data-act="daydel" data-d="' + di + '" aria-label="' + esc(T('prg.removeDay')) + '">\u2715</button>' : '') +
        '</div>';
      asArray(day.exercises).forEach(function (ex, ei) {
        var rule = ex.rule === 'double' || ex.rule === 'pct' ? ex.rule : 'linear';
        out += '<div class="prg-excard" data-d="' + di + '" data-e="' + ei + '">' +
          '<div class="hd"><b>' + esc(exName(ex.name)) + '</b>' +
          '<button type="button" data-act="exup" data-d="' + di + '" data-e="' + ei + '" aria-label="' + esc(T('prg.moveUp')) + '">\u2191</button>' +
          '<button type="button" data-act="exdown" data-d="' + di + '" data-e="' + ei + '" aria-label="' + esc(T('prg.moveDown')) + '">\u2193</button>' +
          '<button type="button" data-act="exdel" data-d="' + di + '" data-e="' + ei + '" aria-label="' + esc(T('prg.removeEx')) + '">\u2715</button></div>' +
          '<div class="pgseg">' + ['linear', 'double', 'pct'].map(function (r) {
            return '<button type="button" data-act="rule" data-d="' + di + '" data-e="' + ei + '" data-r="' + r +
              '" class="' + (rule === r ? 'on' : '') + '">' + esc(T('prg.rule.' + r)) + '</button>';
          }).join('') + '</div>' +
          '<div class="prg-f">' +
            fieldHtml(di, ei, 'sets', ex.sets == null ? 3 : ex.sets, 1, 10, 1) +
            fieldHtml(di, ei, 'reps', ex.reps == null ? 5 : ex.reps, 1, 30, 1) +
            (rule === 'pct'
              ? fieldHtml(di, ei, 'pct', ex.pct == null ? 70 : ex.pct, 1, 100, 0.5) +
                fieldHtml(di, ei, 'incPct', ex.incPct == null ? 0 : ex.incPct, 0, 100, 0.5)
              : fieldHtml(di, ei, 'start', ex.start == null ? 0 : ex.start, 0, 500, 0.5) +
                fieldHtml(di, ei, 'inc', ex.inc == null ? 0 : ex.inc, 0, 100, 0.5) +
                (rule === 'double'
                  ? fieldHtml(di, ei, 'repsTop', ex.repsTop == null ? (ex.reps == null ? 5 : ex.reps) : ex.repsTop, 1, 30, 1)
                  : '')) +
          '</div></div>';
      });
      out += '<input class="search prg-search" data-search="' + di + '" placeholder="' + esc(T('prg.addExPh')) + '" autocomplete="off">' +
        '<div class="list" data-pick="' + di + '"></div></div>';
    });
    box.innerHTML = out;
  }
  function searchCat(q, exclude) {
    var out = [], seen = {};
    asArray(exclude).forEach(function (n) { seen[n] = 1; });
    var G = global.GymCore;
    asArray(editorCat).forEach(function (e) {
      if (!e || !e.name || seen[e.name]) return;
      if (e.cardio || e.timed) return;
      if (G && G.isCardio && G.isCardio(e.name)) return;
      if (G && G.isTimed && G.isTimed(e.name)) return;
      var ok = global.I18n && global.I18n.exMatch ? global.I18n.exMatch(e.name, q)
        : String(e.name).toLowerCase().indexOf(String(q).toLowerCase()) >= 0;
      if (ok) { seen[e.name] = 1; out.push(e); }
    });
    return out;
  }
  function showPick(d, q) {
    var box = $('prgDays'); if (!box) return;
    var pick = box.querySelector('[data-pick="' + d + '"]'); if (!pick) return;
    pick.innerHTML = '';
    q = String(q || '').trim();
    if (!q) return;
    var have = model.days[d] ? asArray(model.days[d].exercises).map(function (x) { return x.name; }) : [];
    var hits = searchCat(q, have).slice(0, 10);
    hits.forEach(function (e) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'it';
      b.setAttribute('data-pick-name', e.name);
      b.setAttribute('data-pick-day', d);
      b.innerHTML = '<div><b>' + esc(exName(e.name)) + '</b></div>';
      pick.appendChild(b);
    });
    if (!hits.length) {
      var p = document.createElement('p');
      p.className = 'sub';
      p.textContent = T('prg.noResults');
      pick.appendChild(p);
    }
  }
  function addExercise(d, name) {
    if (!model.days[d]) return;
    model.days[d].exercises = asArray(model.days[d].exercises);
    model.days[d].exercises.push(defaultEx(name));
    buzz(); drawDays();
  }
  var box = $('prgDays');
  if (box) {
    box.onclick = function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('[data-act],[data-pick-name]') : null;
      if (!el) return;
      if (el.hasAttribute('data-pick-name')) {
        sync();
        addExercise(parseInt(el.getAttribute('data-pick-day'), 10), el.getAttribute('data-pick-name'));
        return;
      }
      var act = el.getAttribute('data-act');
      var d = parseInt(el.getAttribute('data-d'), 10), e = parseInt(el.getAttribute('data-e'), 10);
      sync();
      if (!model.days[d]) return;
      if (act === 'daydel') {
        if (model.days.length > 1) { model.days.splice(d, 1); buzz(); drawDays(); }
      } else if (act === 'rule') {
        if (model.days[d].exercises[e]) {
          model.days[d].exercises[e].rule = el.getAttribute('data-r');
          buzz(); drawDays();
        }
      } else if (act === 'exup') {
        if (e > 0 && model.days[d].exercises[e]) {
          model.days[d].exercises.splice(e - 1, 0, model.days[d].exercises.splice(e, 1)[0]);
          buzz(); drawDays();
        }
      } else if (act === 'exdown') {
        if (e < model.days[d].exercises.length - 1) {
          model.days[d].exercises.splice(e + 1, 0, model.days[d].exercises.splice(e, 1)[0]);
          buzz(); drawDays();
        }
      } else if (act === 'exdel') {
        if (model.days[d].exercises[e]) {
          model.days[d].exercises.splice(e, 1);
          buzz(); drawDays();
        }
      }
    };
    box.oninput = function (ev) {
      var el = ev.target;
      if (el && el.getAttribute && el.getAttribute('data-search') != null) {
        showPick(parseInt(el.getAttribute('data-search'), 10), el.value);
      }
    };
  }
  drawDays();
  if ($('prgAddDay')) $('prgAddDay').onclick = function () {
    sync();
    if (model.days.length >= 7) { say(T('prg.maxDays')); return; }
    var used = {};
    model.days.forEach(function (d) { used[d.name] = 1; });
    var i = 0;
    while (i < 7 && used[dayName(i)]) i++;
    model.days.push({name: dayName(i < 7 ? i : model.days.length), exercises: []});
    buzz(); drawDays();
  };
  if ($('prgSave')) $('prgSave').onclick = function () {
    sync();
    var cand = clone(model);
    save(cand).then(function (res) {
      if (!res || !res.ok) { say((res && res.error) || T('prg.invalid')); return; }
      buzz([10, 40, 10]);
      okSay(T('prg.saved'));
      openPid = null;
      detail(res.program.id);
    }, function () { say(T('prg.saveFail')); });
  };
  if ($('prgEditorDel')) $('prgEditorDel').onclick = function () {
    if (!model.id || isBuiltinId(model.id)) return;
    if (!confirm(T('prg.deleteAsk', {name: nameOf(model)}))) return;
    remove(model.id).then(function () { closeSheet(); okSay(T('prg.deleted')); open(); });
  };
}

/* ---------- wiring ---------- */
function wire() {
  if (typeof document === 'undefined') return;
  var b = $('programsBtn');
  if (b && !b.__prgWired) {
    b.__prgWired = true;
    b.onclick = function () { buzz(); open(); };
  }
}

global.Programs = {
  library: library, open: open, detail: detail, edit: edit, clone: cloneProgram,
  clean: clean, cleanRun: cleanRun, listUser: listUser, save: save, remove: remove,
  advance: advance, targets: targets, startDay: startDay, buildExercises: buildExercises,
  nameOf: nameOf, descOf: descOf, wire: wire
};
})(window);
