/* Sollevo achievements + weekly quests (phase D): the one "This week" Home card, the
 * achievements card in My profile and the sheet behind them.
 *
 * Achievements are DERIVED, never stored. Achieve.compute(sessions, opts) recomputes them from
 * history with the existing engines only (GymCore.stats / progress / insights / rateLift), so an
 * edit, an import or a deleted workout is always reflected: deleting a workout can re-lock one.
 * The only stored value is seenAchievements (the ids already shown), which is what stops the first
 * run on an existing account from firing one toast per achievement: it shows ONE sheet instead.
 * No XP is ever added, so levels keep their meaning; the reward is a profile badge and a few
 * character hairstyles are free to pick; achievements give badges, quests, scenes and a few clothes.
 *
 * Quests are fixed for the Monday week: a seed from the Monday date picks three, one of them from
 * the Focus card's top under-trained muscle, so closing and reopening the app never re-rolls them.
 * Progress comes from logged sets this week only, never from stored counters.
 *
 * Pure:  Achieve.compute(sessions, {now, exDb, seedBests, bodyweight, sex, bodyweights, custom})
 *        Achieve.quests(...), Achieve.changes(earned, seen), Achieve.badge(count), Achieve.hairLocks()
 * Draw:  Achieve.renderCard(el, data), Achieve.renderProfile(el, card), Achieve.openAll()
 * Home:  Achieve.start() once at boot (the one "you've already earned N" sheet), Achieve.refresh()
 */
(function (global) {
'use strict';

var DAY = 86400000;
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }     // plain text
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }    // HTML: values escaped
var MOUNT = 'weekQuests';
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/* Achievement count -> profile badge. Plain words, no grades or scores. */
var BADGES = [[20, T('ach.badge.seasoned')], [15, T('ach.badge.travelled')], [10, T('ach.badge.strong')], [6, T('ach.badge.consistent')],
  [3, T('ach.badge.habits')], [0, T('ach.badge.starting')]];
/* Hairstyle unlocks by position in Lifter.hairs(): the first two are free, the rest arrive with
 * achievements. The style the person is already wearing always stays available. */
/* Gym backgrounds (phase Q): the scene unlock rules, as data. The five named scenes arrive with a
 * lifter level (5 / 10 / 20 / 30 / 40) and two more with a specific achievement. The scene being
 * worn always stays available; only picking a locked one is refused. */
var BG_AT = {
  garage: {level: 5}, park: {level: 10}, beach: {level: 20}, rooftop: {level: 30}, arena: {level: 40},
  summit: {ach: 'streak_12'}, stage: {ach: 'tier_advanced'}
};
/* Clothes (phase S): which top / bottoms come with a lifter level and which with an achievement.
 * Keys are 'top:<item id>' / 'bottom:<item id>' as listed by Lifter.tops() / Lifter.bottoms(); the
 * gym kit, hoodie and joggers are free and so have no rule. Like the scenes, what is worn stays
 * available: only picking a locked item is refused. */
var OUTFIT_AT = {
  'top:varsity': {level: 5}, 'bottom:cargo': {level: 10},
  'top:tech': {level: 20}, 'bottom:techpants': {level: 20},
  'top:stringer': {level: 30}, 'top:bomber': {level: 40},
  'top:camo': {ach: 'streak_12'}, 'bottom:camo': {ach: 'streak_12'},
  'top:goldtrim': {ach: 'tier_advanced'}, 'bottom:goldtrim': {ach: 'tier_advanced'}
};
var TARGETS = {muscle_sets: 6, workouts: 3, sets: 40, minutes: 120, volume: 8000};
var GROUP_TITLES = {consistency: T('ach.group.consistency'), strength: T('ach.group.strength'), exploration: T('ach.group.exploration'), level: T('ach.group.level')};
var GROUPS = ['consistency', 'strength', 'exploration', 'level'];

var state = {count: 0, data: null}, cache = {sig: null, data: null}, bootP = null;

function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function pad(n) { return ('0' + n).slice(-2); }
function ds(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function weekStart(ms) { return global.GymCore.weekStart(ms); }
function muscleName(m) { var en = String((global.GymCore.MUSCLES || {})[m] || m); return global.I18n ? global.I18n.tOr('muscle.' + m, en) : en; }
function lower(m) { return muscleName(m).toLowerCase(); }
function byName(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function fmt(n) {
  if (global.I18n) return global.I18n.num(Math.round(num(n)), {maximumFractionDigits: 0});   // 8,000 / 8000 (it)
  return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function esc(t) {
  return global.esc ? global.esc(t) : String(t == null ? '' : t).replace(/[&<>"]/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
  });
}

/* ---------- the 24 definitions (data, not code paths) ----------
 * Every test reads a number the engine already works out; strength rows use the existing
 * standards through GymCore.rateLift, so "1x bodyweight" is the Intermediate rung there. */
function lvl(c, key) { return c.rates[key] ? c.rates[key].level_index : -1; }

var DEFS = [
  {id: 'first_workout', group: 'consistency', rank: 1, title: T('ach.firstWorkout.title'), desc: T('ach.firstWorkout.desc'),
    test: function (c) { return c.sessionCount >= 1; }},
  {id: 'workouts_10', group: 'consistency', rank: 1, title: T('ach.workouts.title', {n: 10}), desc: T('ach.workouts.desc', {n: 10}),
    test: function (c) { return c.sessionCount >= 10; }},
  {id: 'workouts_50', group: 'consistency', rank: 2, title: T('ach.workouts.title', {n: 50}), desc: T('ach.workouts.desc', {n: 50}),
    test: function (c) { return c.sessionCount >= 50; }},
  {id: 'workouts_100', group: 'consistency', rank: 3, title: T('ach.workouts.title', {n: 100}), desc: T('ach.workouts.desc', {n: 100}),
    test: function (c) { return c.sessionCount >= 100; }},
  {id: 'streak_4', group: 'consistency', rank: 2, title: T('ach.streak.title', {n: 4}), desc: T('ach.streak.desc', {n: 4}),
    test: function (c) { return c.streak >= 4; }},
  {id: 'streak_12', group: 'consistency', rank: 3, title: T('ach.streak.title', {n: 12}), desc: T('ach.streak.desc', {n: 12}),
    test: function (c) { return c.streak >= 12; }},
  {id: 'challenge_done', group: 'consistency', rank: 2, title: T('ach.challengeDone.title'), desc: T('ach.challengeDone.desc'),
    test: function (c) { return num(c.challengesDone) >= 1; }},

  {id: 'first_pr', group: 'strength', rank: 1, title: T('ach.firstPr.title'), desc: T('ach.firstPr.desc'),
    test: function (c) { return c.prs >= 1; }},
  {id: 'bench_bw', group: 'strength', rank: 2, title: T('ach.benchBw.title'), desc: T('ach.benchBw.desc'),
    test: function (c) { return lvl(c, 'bench') >= 2; }},
  {id: 'squat_150', group: 'strength', rank: 2, title: T('ach.squat150.title'), desc: T('ach.squat150.desc'),
    test: function (c) { return lvl(c, 'squat') >= 2; }},
  {id: 'deadlift_200', group: 'strength', rank: 3, title: T('ach.deadlift200.title'), desc: T('ach.deadlift200.desc'),
    test: function (c) { return lvl(c, 'deadlift') >= 2; }},
  {id: 'press_075', group: 'strength', rank: 2, title: T('ach.press075.title'), desc: T('ach.press075.desc'),
    test: function (c) { return lvl(c, 'press') >= 2; }},
  {id: 'advanced_lift', group: 'strength', rank: 3, title: T('ach.advancedLift.title'), desc: T('ach.advancedLift.desc'),
    test: function (c) { return c.advanced; }},
  {id: 'goal_reached', group: 'strength', rank: 2, title: T('ach.goalReached.title'), desc: T('ach.goalReached.desc'),
    test: function (c) { return num(c.goalsReached) >= 1; }},

  {id: 'ex_10', group: 'exploration', rank: 1, title: T('ach.ex.title', {n: 10}), desc: T('ach.ex.desc', {n: 10}),
    test: function (c) { return c.exercises >= 10; }},
  {id: 'ex_25', group: 'exploration', rank: 2, title: T('ach.ex.title', {n: 25}), desc: T('ach.ex.desc', {n: 25}),
    test: function (c) { return c.exercises >= 25; }},
  {id: 'ex_40', group: 'exploration', rank: 3, title: T('ach.ex.title', {n: 40}), desc: T('ach.ex.desc', {n: 40}),
    test: function (c) { return c.exercises >= 40; }},
  {id: 'all_muscles', group: 'exploration', rank: 3, title: T('ach.allMuscles.title'), desc: T('ach.allMuscles.desc'),
    test: function (c) { return c.musclesTrained >= 18; }},
  {id: 'core_work', group: 'exploration', rank: 1, title: T('ach.coreWork.title'), desc: T('ach.coreWork.desc'),
    test: function (c) { return c.core; }},
  {id: 'cardio', group: 'exploration', rank: 1, title: T('ach.cardio.title'), desc: T('ach.cardio.desc'),
    test: function (c) { return c.cardio; }},

  {id: 'lv_5', group: 'level', rank: 1, title: T('ach.lv.title', {n: 5}), desc: T('ach.lv.desc', {n: 5}),
    test: function (c) { return c.lv >= 5; }},
  {id: 'lv_10', group: 'level', rank: 1, title: T('ach.lv.title', {n: 10}), desc: T('ach.lv.desc', {n: 10}),
    test: function (c) { return c.lv >= 10; }},
  {id: 'lv_20', group: 'level', rank: 2, title: T('ach.lv.title', {n: 20}), desc: T('ach.lv.desc', {n: 20}),
    test: function (c) { return c.lv >= 20; }},
  {id: 'lv_30', group: 'level', rank: 3, title: T('ach.lv.title', {n: 30}), desc: T('ach.lv.desc', {n: 30}),
    test: function (c) { return c.lv >= 30; }},
  {id: 'lv_40', group: 'level', rank: 4, title: T('ach.lv.title', {n: 40}), desc: T('ach.lv.desc', {n: 40}),
    test: function (c) { return c.lv >= 40; }},
  {id: 'tier_advanced', group: 'level', rank: 4, title: T('ach.tierAdvanced.title'), desc: T('ach.tierAdvanced.desc'),
    test: function (c) { return c.tierIndex >= 3; }}
];

function byId(id) {
  for (var i = 0; i < DEFS.length; i++) if (DEFS[i].id === id) return DEFS[i];
  return null;
}
/* The three to show on a friend's profile: the hardest-earned first. */
function topIds(ids) {
  var rows = [];
  asArray(ids).forEach(function (id) {
    var d = byId(id);
    if (d) rows.push({id: id, rank: d.rank, at: DEFS.indexOf(d)});
  });
  rows.sort(function (a, b) { return (b.rank - a.rank) || (b.at - a.at); });
  return rows.slice(0, 3).map(function (r) { return r.id; });
}
function titles(ids) {
  return asArray(ids).map(function (id) { var d = byId(id); return d ? d.title : ''; }).filter(Boolean);
}

/* ---------- context: what the achievements read (all of it from existing engines) ---------- */

function trained(week) { return global.GymCore.weekTrained(week); }
function streakOf(weeks) {
  var i = weeks.length - 1, n = 0;
  if (i >= 0 && !trained(weeks[i])) i--;              // this week hasn't been trained yet: look back
  for (; i >= 0; i--) { if (!trained(weeks[i])) break; n++; }
  return n;
}
function longestOf(weeks) { return global.GymCore.longestStreak(weeks).weeks; }
function seedE1rm(seed, name) {
  var v = (seed || {})[name], e;
  if (Array.isArray(v)) e = num(v[0]);
  else if (v && typeof v === 'object') e = num(has(v, 'e1rm') ? v.e1rm : v.est_1rm);
  else e = num(v);
  return e;
}

function context(sessions, opts) {
  var G = global.GymCore, o = opts || {};
  var nowMs = o.now == null ? Date.now() : num(o.now, Date.now());
  var all = G.normalizeSessions(sessions);
  var C = global.GymCache;
  var st = C ? C.stats(all, o.bodyweights) : G.stats(all, o.bodyweights);
  var progOpts = {sessions: all, seedBests: o.seedBests || {}, bodyweight: o.bodyweight, custom: o.custom, sex: o.sex};
  var prog = C ? C.progress(progOpts) : G.progress(progOpts);
  var bw = num(o.bodyweight) > 0 ? num(o.bodyweight) : prog.bodyweight;
  var monday = weekStart(nowMs);
  /* last 4 complete weeks + this one, the same window the Focus card uses */
  var inOpts = {from: monday - 28 * DAY, to: nowMs, custom: o.custom, stallFrom: nowMs - 56 * DAY, stallTo: nowMs};
  var IN = C ? C.insights(all, inOpts) : G.insights(all, inOpts);
  var weekSetsFor = {}, m, i, j;
  for (m in IN.weekSets) if (has(IN.weekSets, m)) weekSetsFor[m] = num(IN.weekSets[m][IN.weekSets[m].length - 1]);

  /* week totals + coverage + cardio, straight off the normalized sessions */
  var weekWorkouts = 0, weekSets = 0, weekVolume = 0, weekMinutes = 0;
  var touched = {}, cardio = false, s, name, sets, work, mm;
  for (i = 0; i < all.length; i++) {
    s = all[i];
    var inWeek = s.start >= monday && s.start <= nowMs;
    if (inWeek) { weekWorkouts++; weekMinutes += num(s.duration_min); }
    for (name in s.exercises) {
      if (!has(s.exercises, name)) continue;
      sets = s.exercises[name];
      if (G.isStrength(sets)) {
        work = G.workSets(sets);
        if (inWeek) {
          weekSets += work.length;
          for (j = 0; j < work.length; j++) weekVolume += num(work[j].weight_kg) * num(work[j].reps);
        }
        mm = G.musclesFor(name, o.custom);
        for (j = 0; j < mm.primary.length; j++) touched[mm.primary[j]] = 1;
        for (j = 0; j < mm.secondary.length; j++) touched[mm.secondary[j]] = 1;
      } else {
        for (j = 0; j < sets.length; j++)
          if (num(sets[j].distance_km) > 0 || num(sets[j].duration_seconds) > 0) cardio = true;
      }
    }
  }

  /* best estimated 1RM per lift (as stats shows it, plus any starting maxes from onboarding) */
  var best = {};
  st.exercises.forEach(function (x) { if (x.best_e1rm > 0) best[x.name] = x.best_e1rm; });
  Object.keys(o.seedBests || {}).forEach(function (n) {
    var e = seedE1rm(o.seedBests, n);
    if (e > (best[n] || 0)) best[n] = e;
  });
  function rate(name) { return best[name] > 0 ? G.rateLift(name, best[name], bw, o.sex) : null; }

  var advanced = false;
  Object.keys(prog.muscles || {}).forEach(function (k) {
    if (num(prog.muscles[k].level_index) >= 3) advanced = true;
  });

  /* phase L: a lift goal counts as an achievement once the best e1RM reaches it (derived, like the rest,
   * so deleting the workout that reached it takes the achievement away again) */
  var goalsReached = asArray(o.goals).filter(function (g) { return g && num(best[g.ex]) >= num(g.kg); }).length;
  /* phase P: a solo challenge counts once its own target is reached (solo.js re-reads the same history,
   * so deleting the workout that did it takes the achievement away again) */
  var challengesDone = (global.Solo && global.Solo.completed) ? global.Solo.completed(o.challenges, all, o.custom) : 0;

  var ctx = {
    now: nowMs, sex: o.sex, bw: bw,
    sessionCount: all.length, workouts: st.workouts.length,
    sets: st.workouts.reduce(function (a, w) { return a + num(w.sets); }, 0),
    exercises: st.exercises.length, prs: st.prs.filter(function (p) { return p.kind !== 'reps'; }).length,
    volume: st.workouts.reduce(function (a, w) { return a + num(w.volume); }, 0),
    lv: prog.overall.lv, tier: prog.overall.tier, tierIndex: prog.overall.tier_index, levels: prog.muscles,
    rates: {bench: rate('Bench Press (Barbell)'), squat: rate('Squat (Barbell)'),
      deadlift: rate('Deadlift (Barbell)'), press: rate('Overhead Press (Barbell)')},
    advanced: advanced,
    streak: streakOf(prog.weeks), longest: longestOf(prog.weeks), weeks: prog.weeks.length,
    musclesTrained: Object.keys(touched).length, core: !!touched.abs || !!touched.obliques, cardio: cardio,
    weekWorkouts: weekWorkouts, weekSets: weekSets, weekMinutes: Math.round(weekMinutes),
    weekVolume: Math.round(weekVolume), weekSetsFor: weekSetsFor,
    insights: IN, monday: monday, injuries: o.injuries || [], goalsReached: goalsReached, goals: asArray(o.goals),
    challengesDone: challengesDone, challenges: asArray(o.challenges)
  };
  return ctx;
}

/* ---------- weekly quests: three, fixed for the Monday week ---------- */

function weekLabel(ms) {
  var key = ds(ms);
  if (global.Challenges && global.Challenges.range && global.Challenges.addDays)
    return global.Challenges.range(key, global.Challenges.addDays(key, 6));
  var a = new Date(ms), b = new Date(ms + 6 * DAY);
  return a.getDate() + '\u2013' + b.getDate() + ' ' + MONTHS[a.getMonth()];
}
/* Stable pseudo-random from the Monday date: the same week always picks the same three quests. */
function seeded(key) {
  var h = 2166136261, i;
  for (i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = (h * 16777619) >>> 0; }
  var s = h || 1;
  return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function shuffled(list, rnd) {
  var a = list.slice(), i, j, t;
  for (i = a.length - 1; i > 0; i--) { j = Math.floor(rnd() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
/* The Focus card's top under-trained muscle; if that card has nothing to say (or fewer than 4
 * workouts in its window), the muscle with the least weekly work from the same insights numbers.
 * Phase H: a muscle marked sore or injured is never the target of a quest. */
function focusMuscle(ctx, sessions, opts) {
  var skip = (global.Injury && global.Injury.map) ? global.Injury.map(ctx.injuries, ctx.now) : {};
  if (global.Focus && global.Focus.compute) {
    var db = opts.exDb || (global.GymCore.exerciseDb ? global.GymCore.exerciseDb() : []);
    var f = null;
    try { f = global.Focus.compute(sessions, db, ctx.now, ctx.injuries); } catch (e) { f = null; }
    if (f && f.under && f.under.length) return f.under[0].muscle;
  }
  var M = global.GymCore.MUSCLES, best = null, bestV = Infinity, any = null, anyV = Infinity, m;
  for (m in M) if (has(M, m)) {
    var avg = num(ctx.insights.perMuscleWeekly[m]);
    if (avg < anyV || (avg === anyV && any && byName(m, any) < 0)) { any = m; anyV = avg; }
    if (has(skip, m)) continue;
    if (avg < bestV || (avg === bestV && best && byName(m, best) < 0)) { best = m; bestV = avg; }
  }
  return best || any;                                  // every muscle flagged: fall back rather than break the card
}

function questDefs(muscle) {
  return [
    {kind: 'muscle_sets', muscle: muscle, icon: '\uD83C\uDFAF', unit: 'sets', target: TARGETS.muscle_sets,
      title: T('ach.q.muscle.title', {n: TARGETS.muscle_sets, muscle: lower(muscle)}),
      desc: T('ach.q.muscle.desc', {n: TARGETS.muscle_sets, muscle: lower(muscle)})},
    {kind: 'workouts', icon: '\uD83D\uDCC5', unit: 'workouts', target: TARGETS.workouts,
      title: T('ach.q.workouts.title', {n: TARGETS.workouts}), desc: T('ach.q.workouts.desc')},
    {kind: 'sets', icon: '\uD83C\uDFCB', unit: 'sets', target: TARGETS.sets,
      title: T('ach.q.sets.title', {n: TARGETS.sets}), desc: T('ach.q.sets.desc', {n: TARGETS.sets})},
    {kind: 'minutes', icon: '\u23F1', unit: 'minutes', target: TARGETS.minutes,
      title: T('ach.q.minutes.title', {n: TARGETS.minutes}), desc: T('ach.q.minutes.desc')},
    {kind: 'volume', icon: '\u2696\uFE0F', unit: 'kg', target: TARGETS.volume,
      title: T('ach.q.volume.title', {w: fmt(cvv(TARGETS.volume)), unit: U()}), desc: T('ach.q.volume.desc')}
  ];
}

function questsFor(ctx, sessions, opts) {
  var week = ds(ctx.monday), rnd = seeded(week), muscle = focusMuscle(ctx, sessions, opts);
  var all = questDefs(muscle), focusQ = all[0], pool = shuffled(all.slice(1), rnd);
  var picked = [focusQ].concat(pool.slice(0, 2));
  return picked.map(function (q) {
    var p = questProgress(q, ctx);
    return {id: week + ':' + q.kind + (q.muscle ? ':' + q.muscle : ''), week: week, kind: q.kind, muscle: q.muscle || null,
      icon: q.icon, title: q.title, desc: q.desc, target: q.target, unit: q.unit,
      progress: p, done: p + 1e-9 >= q.target};
  });
}
function questProgress(q, ctx) {
  if (q.kind === 'muscle_sets') return Math.round(num(ctx.weekSetsFor[q.muscle]) * 10) / 10;
  if (q.kind === 'workouts') return ctx.weekWorkouts;
  if (q.kind === 'sets') return ctx.weekSets;
  if (q.kind === 'minutes') return ctx.weekMinutes;
  return ctx.weekVolume;
}

/* ---------- the whole result for one history ---------- */

function compute(sessions, opts) {
  var G = global.GymCore;
  if (!G || !G.stats || !G.progress || !G.insights) return null;
  var o = opts || {};
  var c = context(sessions, o);
  var earned = [], list = [];
  DEFS.forEach(function (d) {
    var got = false;
    try { got = !!d.test(c); } catch (e) { got = false; }
    if (got) earned.push(d.id);
    list.push({id: d.id, group: d.group, title: d.title, desc: d.desc, earned: got});
  });
  var out = {now: c.now, week: ds(c.monday), weekLabel: weekLabel(c.monday), ctx: c,
    list: list, earned: earned, count: earned.length,
    quests: questsFor(c, sessions, o)};
  state.count = out.count;
  state.data = out;
  return out;
}

/* ---------- seen ids: one sheet on the first run, one toast after that ---------- */

function changes(earned, seen) {
  var known = Array.isArray(seen) ? seen : null;
  var got = asArray(earned);
  return {
    firstRun: known === null && got.length > 1,        // an existing account: one sheet, never a flood
    seed: known === null,                              // nothing to announce yet: remember quietly
    fresh: known ? got.filter(function (id) { return known.indexOf(id) < 0; }) : []
  };
}

/* seen ids only ever grow: a deleted workout can take an achievement back, and re-earning it
 * should not announce it a second time. */
function unionSeen(seen, earned) {
  var out = asArray(seen).slice();
  asArray(earned).forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
  return out;
}

function badge(count) {
  var n = Math.round(num(count));
  for (var i = 0; i < BADGES.length; i++) if (n >= BADGES[i][0]) return {count: n, name: BADGES[i][1]};
  return {count: n, name: BADGES[BADGES.length - 1][1]};
}

/* Hairstyles are free: every style the artwork ships is pickable from the start, so nobody has to
 * earn a haircut. The function stays for callers and old backups (it used to return {id: count}). */
function hairLocks() { return {}; }

/* Gym backgrounds (phase Q): {sceneId: {level: 5}} or {sceneId: {ach, title}}. Its own id, level and
 * earned list can be passed in (that is what tools/test_bg.js does); otherwise it reads the last
 * compute() and the live level the app is showing. */
function locksFor(rules, level, earned) {
  var n;
  if (level == null) {
    n = num(state.data && state.data.ctx ? state.data.ctx.lv : 0);
    if (!n && global.prog && global.prog.overall) n = num(global.prog.overall.lv);
  } else n = num(level);
  var have = earned == null ? (state.data ? asArray(state.data.earned) : []) : asArray(earned), out = {};
  Object.keys(rules).forEach(function (id) {
    var r = rules[id];
    if (r.level != null) { if (n < r.level) out[id] = {level: r.level}; return; }
    if (r.ach && have.indexOf(r.ach) < 0) {
      var d = byId(r.ach);
      out[id] = {ach: r.ach, title: d ? d.title : r.ach};
    }
  });
  return out;
}
function bgLocks(level, earned) { return locksFor(BG_AT, level, earned); }
/* Clothes (phase S): the same rules for the tops and bottoms picker. */
function outfitLocks(level, earned) { return locksFor(OUTFIT_AT, level, earned); }

/* ---------- app data (public on-phone store only; owner/server mode has no Store.sessions) ---------- */

function signature(sessions, seed, bw, sex) {
  var t = 0, n = 0, sets = 0, i, s;
  for (i = 0; i < sessions.length; i++) {
    s = sessions[i] || {};
    n++;
    t = Math.max(t, num(s.savedAt), num(s.editedAt), num(s.addedAt), num(s.start), num(s.started));
    sets += Array.isArray(s.exercises) ? s.exercises.length : Object.keys(s.exercises || {}).length;
  }
  return n + ':' + t + ':' + sets + ':' + num(bw) + ':' + (sex || '') + ':' + Object.keys(seed || {}).length;
}
function canLoad() {
  return !!(global.Store && global.Store.sessions && global.Store.get && global.GymCore);
}
function load() {
  if (!canLoad()) return Promise.resolve(null);
  return Promise.all([global.Store.sessions(), global.Store.get('seedBests'), global.Store.get('bodyweight'),
    global.Store.get('sex'), global.Store.get('bwLog'), global.Store.get('injuries'), global.Store.get('liftGoals'),
    global.Store.get('soloChallenges')]).then(function (v) {
    var sessions = asArray(v[0]);
    var sig = signature(sessions, v[1], v[2], v[3]) + ':' + asArray(v[4]).length + ':' +
      asArray(v[5]).map(function (x) { return (x && x.muscle) + ':' + (x && x.level); }).sort().join(',') + ':' +
      asArray(v[6]).length + ':' +                            // phase L: a reached goal adds an achievement
      asArray(v[7]).map(function (x) { return (x && x.id) + '=' + (x && x.target); }).join(',');   // phase P: a finished challenge too
    if (cache.sig === sig && cache.data) return cache.data;
    var data = compute(sessions, {now: Date.now(), exDb: global.GymCore.exerciseDb ? global.GymCore.exerciseDb() : [],
      seedBests: v[1] || {}, bodyweight: v[2], sex: v[3], bodyweights: v[4], injuries: v[5],
      goals: global.Goals ? global.Goals.clean(v[6]) : asArray(v[6]),
      challenges: global.Solo ? global.Solo.clean(v[7]) : asArray(v[7])});
    if (data) cache = {sig: sig, data: data};
    return data;
  });
}

/* ---------- drawing ---------- */

function node(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
function sortedQuests(data) {
  return asArray(data && data.quests).slice().sort(function (a, b) {
    var ra = Math.min(1, a.progress / a.target), rb = Math.min(1, b.progress / b.target);
    return (rb - ra) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  });
}
function progressText(q) {
  if (q.done) return T('ach.q.done');
  var v = Math.round(q.progress);
  if (q.unit === 'sets') return T('ach.q.ofSets', {v: v, n: q.target});
  if (q.unit === 'workouts') return T('ach.q.ofWorkouts', {v: v, n: q.target});
  if (q.unit === 'minutes') return T('ach.q.ofMinutes', {v: v, n: q.target});
  return T('ach.q.ofWeight', {v: fmt(cvv(v)), n: fmt(cvv(q.target)), unit: U()});
}

function questNode(q) {
  var row = node('div', 'twrow' + (q.done ? ' done' : ''));
  var ic = node('span', 'twq', q.icon);
  ic.setAttribute('aria-hidden', 'true');
  var t = node('div', 'twt');
  t.appendChild(node('b', null, q.title));
  t.appendChild(node('span', null, progressText(q)));
  var bar = node('span', 'twbar');
  var fill = node('i');
  fill.style.width = Math.max(2, Math.min(100, Math.round(100 * q.progress / q.target))) + '%';
  bar.appendChild(fill);
  row.appendChild(ic); row.appendChild(t); row.appendChild(bar);
  return row;
}
/* Phase L: lift goals share this one Home card (the placement rule allows a single "This week" card).
 * Goals.cardRows() is synchronous, off the cache Goals.ensure() has just filled, so the card still draws
 * in one pass; goals and quests are ranked together by how close they are to done, and three rows show. */
function goalRows() {
  return global.Goals && global.Goals.cardRows ? global.Goals.cardRows() : [];
}
/* Phase P: solo challenges join the same card, each with a small progress ring; Solo.ensure() has just
 * filled its cache, so this is still one synchronous pass. */
function soloRows() {
  return global.Solo && global.Solo.cardRows ? global.Solo.cardRows() : [];
}
function cardList(data) {
  var rows = sortedQuests(data).map(function (q) {
    return {ratio: Math.min(1, q.progress / q.target), kind: 'quest', node: questNode(q)};
  });
  return rows.concat(goalRows()).concat(soloRows()).sort(function (a, b) {
    return (b.ratio - a.ratio) || (a.kind === 'quest' ? -1 : b.kind === 'quest' ? 1 : (a.kind === 'goal' ? -1 : 1));
  });
}

function renderCard(el, data) {
  if (!el) return;
  el.innerHTML = '';
  if (!data || !data.ctx) { el.style.display = 'none'; return; }
  var rows = cardList(data), solos = soloRows().length;
  // nothing to show yet: no empty card (a solo challenge on its own still counts: phase P)
  if ((!data.quests.length && !rows.length) || (data.ctx.sessionCount < 1 && !solos)) {
    el.style.display = 'none';
    return;
  }
  if (!rows.length) { el.style.display = 'none'; return; }
  el.style.display = '';
  var card = node('div', 'tw'), head = node('div', 'twh');
  head.appendChild(node('b', null, T('wk.thisWeek')));
  var done = data.quests.filter(function (q) { return q.done; }).length;
  head.appendChild(node('small', null, done ? T('ach.card.done', {d: done, n: data.quests.length}) : data.weekLabel));
  card.appendChild(head);
  rows.slice(0, 3).forEach(function (r) { card.appendChild(r.node); });
  var btn = node('button', 'twbtn', T('common.seeAll'));
  btn.type = 'button';
  btn.onclick = function () { if (global.buzz) global.buzz(); openAll(data); };
  card.appendChild(btn);
  el.appendChild(card);
}

function earnedRows(data, limit) {
  var rows = [];
  asArray(data && data.list).forEach(function (d) { if (d.earned) rows.push(d); });
  return limit ? rows.slice(0, limit) : rows;
}
function openAll(data) {
  if (!data || !global.openSheet) return;
  var label = data.weekLabel, rows = sortedQuests(data).map(function (q) {
    return '<div class="twlrow' + (q.done ? ' done' : '') + '"><span class="twq" aria-hidden="true">' + q.icon + '</span>' +
      '<div class="twt"><b>' + esc(q.title) + '</b><span>' + esc(q.desc) + '</span></div>' +
      '<span class="twlv">' + esc(progressText(q)) + '</span></div>';
  }).join('');
  var earnedIds = asArray(data.earned);
  /* phase L: the goals have their own small group at the top of the sheet, above the achievements */
  var goalList = global.Goals && global.Goals.rows ? global.Goals.rows() : [];
  var goalsBlock = goalList.length ? '<div class="achhead" style="margin-top:18px"><b>' + TH('prog.liftGoals') + '</b><small>' +
    TH('ach.nOf', {n: goalList.length, m: global.Goals.MAX || 3}) + '</small></div>' +
    '<p class="sub" style="margin:2px 0 4px">' + TH('ach.goalsSub') + '</p>' +
    global.Goals.sheetRows(goalList) : '';
  /* phase P: solo challenges have their own small group too, with the one button that makes them */
  var soloBlock = (global.Solo && global.Solo.sheetBlock) ? global.Solo.sheetBlock() : '';
  var ach = GROUPS.map(function (g) {
    var defs = data.list.filter(function (d) { return d.group === g; });
    return '<div class="achgrp"><div class="achgh">' + esc(GROUP_TITLES[g]) + ' \u00b7 ' +
      defs.filter(function (d) { return d.earned; }).length + '/' + defs.length + '</div>' +
      defs.map(function (d) {
        return '<div class="achrow' + (d.earned ? ' on' : ' lock') + '" data-ach="' + d.id + '" data-done="' + (d.earned ? '1' : '0') + '">' +
          '<span class="achic">' + (d.earned ? '\u2713' : '') + '</span><div class="acht"><b>' + esc(d.title) + '</b>' +
          '<span>' + esc(d.desc) + '</span></div></div>';
      }).join('') + '</div>';
  }).join('');
  global.openSheet('<h2 style="margin:0 0 2px;font-size:24px">' + TH('wk.thisWeek') + '</h2>' +
    '<p class="sub" style="margin-bottom:10px">' + TH('ach.sheetSub', {label: label}) + '</p>' + rows + goalsBlock + soloBlock +
    '<div class="achhead" style="margin-top:18px"><b>' + TH('pv.achievements') + '</b><small>' + TH('ach.nOf', {n: earnedIds.length, m: data.list.length}) + '</small></div>' +
    '<p class="sub" style="margin:2px 0 10px">\uD83C\uDFC5 ' + esc(badge(earnedIds.length).name) + '</p>' + ach +
    '<button class="twbtn" id="achDone">' + TH('common.done') + '</button>');
  var b = document.getElementById('achDone');
  if (b) b.onclick = function () { if (global.closeSheet) global.closeSheet(); };
  if (goalsBlock && global.Goals && global.Goals.wireSheetRows) global.Goals.wireSheetRows(document.getElementById('sheetBody'));
  if (soloBlock && global.Solo && global.Solo.wireSheet) global.Solo.wireSheet(document.getElementById('sheetBody'));
}

function renderProfile(el, card) {
  if (!el) return Promise.resolve();
  return boot()
    .then(function () { return global.Solo && global.Solo.ensure ? global.Solo.ensure() : null; })   // phase P: the sheet lists them
    .then(function () { return load(); }).then(function (data) {
    if (!data) { if (card) card.style.display = 'none'; return; }
    state.count = data.count; state.data = data;
    updateBadge(data);
    if (card) card.style.display = data.count ? '' : 'none';
    el.innerHTML = '';
    if (!data.count) return;
    var head = node('div', 'achhead');
    head.appendChild(node('b', null, badge(data.count).name));
    head.appendChild(node('small', null, T('ach.nOf', {n: data.count, m: data.list.length})));
    el.appendChild(head);
    earnedRows(data, 6).forEach(function (d) {
      var row = node('div', 'achrow on');
      row.setAttribute('data-ach', d.id);
      var ic = node('span', 'achic', '\u2713');
      ic.setAttribute('aria-hidden', 'true');
      var t = node('div', 'acht');
      t.appendChild(node('b', null, d.title));
      t.appendChild(node('span', null, d.desc));
      row.appendChild(ic); row.appendChild(t); el.appendChild(row);
    });
    var btn = node('button', 'twbtn', T('ach.seeAllN', {n: data.list.length}));
    btn.type = 'button';
    btn.onclick = function () { if (global.buzz) global.buzz(); openAll(data); };
    el.appendChild(btn);
  }).catch(function () { if (card) card.style.display = 'none'; });
}

function updateBadge(data) {
  var b = document.getElementById('meBadge');
  if (!b) return;
  b.textContent = data && data.count ? '\uD83C\uDFC5 ' + badge(data.count).name : '';
}

/* ---------- Home wiring + the one first-run sheet ---------- */

function quiet(fn) {
  var tries = 0;
  var t = setInterval(function () {
    if (++tries > 40) { clearInterval(t); return; }               // give up quietly after ~20s
    var sheet = document.getElementById('sheet');
    if (sheet && sheet.classList.contains('on')) return;
    if (global.cur && global.cur !== 'home') return;
    if (global.live) return;                                     // never over a workout in progress
    clearInterval(t);
    fn();
  }, 500);
}

function firstRunSheet(data) {
  if (!global.openSheet) return;
  var rows = earnedRows(data).map(function (d) {
    return '<div class="achrow on" data-ach="' + d.id + '"><span class="achic" aria-hidden="true">\u2713</span>' +
      '<div class="acht"><b>' + esc(d.title) + '</b><span>' + esc(d.desc) + '</span></div></div>';
  }).join('');
  global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('ach.first.title', {n: data.count}) + '</h2>' +
    '<p class="sub" style="margin-bottom:10px">' + TH('ach.first.sub') + '</p>' +
    '<div class="achhead"><b>' + esc(badge(data.count).name) + '</b><small>' + TH('ach.nOf', {n: data.count, m: data.list.length}) + '</small></div>' +
    rows + '<button class="twbtn" id="achDone">' + TH('common.done') + '</button>');
  var b = document.getElementById('achDone');
  if (b) b.onclick = function () { if (global.closeSheet) global.closeSheet(); };
}

function notify(data) {
  if (!canLoad()) return Promise.resolve();
  return global.Store.get('seenAchievements').then(function (seen) {
    if (seen == null) return global.Store.set('seenAchievements', data.earned);   // first compute: remember quietly
    var ch = changes(data.earned, seen);
    if (!ch.fresh.length) return;
    return global.Store.set('seenAchievements', unionSeen(seen, data.earned)).then(function () {
      var last = ch.fresh[ch.fresh.length - 1], d = byId(last);
      if (global.toastOk) global.toastOk(ch.fresh.length === 1 ? T('ach.toast.one', {title: d ? d.title : ''}) : T('ach.toast.many', {n: ch.fresh.length}));
    });
  }).catch(function () {});
}

function doBoot() {
  return load().then(function (data) {
    if (!data || !canLoad()) return null;
    state.count = data.count; state.data = data;
    return global.Store.get('seenAchievements').then(function (seen) {
      var ch = changes(data.earned, seen);
      if (!ch.seed && !ch.firstRun) return null;
      return global.Store.set('seenAchievements', unionSeen(seen, data.earned)).then(function () {
        if (ch.firstRun) quiet(function () { firstRunSheet(data); });
      });
    });
  }).catch(function () { return null; });
}
function boot() { if (!bootP) bootP = doBoot(); return bootP; }

function start() { return boot(); }

function refresh() {
  var el = document.getElementById(MOUNT);
  if (!el) return Promise.resolve();
  return boot()
    .then(function () { return global.Goals && global.Goals.ensure ? global.Goals.ensure() : null; })
    .then(function () { return global.Solo && global.Solo.ensure ? global.Solo.ensure() : null; })
    .then(function () { return load(); }).then(function (data) {
    if (!data) { el.style.display = 'none'; return; }
    state.count = data.count; state.data = data;
    renderCard(el, data);
    return notify(data);
  }).catch(function () { el.style.display = 'none'; });
}

/* For the friends snapshot: just the count and the three hardest-earned ids. */
function summary() {
  return boot().then(function () { return load(); }).then(function (data) {
    if (!data || !data.count) return null;
    return {count: data.count, top: topIds(data.earned)};
  }).catch(function () { return null; });
}

global.Achieve = {
  MOUNT: MOUNT, GROUPS: GROUPS, DEFS: DEFS, TARGETS: TARGETS,
  compute: compute, quests: function (sessions, opts) { var d = compute(sessions, opts); return d ? d.quests : []; },
  changes: changes, badge: badge, hairLocks: hairLocks, bgLocks: bgLocks, outfitLocks: outfitLocks, byId: byId, titles: titles, top: topIds,
  renderCard: renderCard, renderProfile: renderProfile, openAll: openAll,
  start: start, refresh: refresh, summary: summary, load: load,
  state: function () { return state.data; }
};
})(window);
