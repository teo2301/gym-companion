/* Sollevo year story cards (phase O): the Year tab of the wrap-up can open your year as a
 * full-screen deck you swipe through and share, one card at a time.
 *
 * Every number comes from the wrap the screen already loaded: GymCore.wrap({kind:'year'}) through
 * Store.wrap (totals, volume, the year's PRs, the month bars, the muscle heat map and the level).
 * Nothing is stored and nothing is recomputed: the cards only pick and word what the wrap returns.
 * The deck is offered only when the year has 10 or more workouts (Story.ready).
 *
 * Pure:   Story.cards(yearWrap)            -> [{id, kicker, value, unit, line, art, share, loud}]
 *         Story.html(card)                 -> one card's markup (tests, and the screen draws with it)
 *         Story.ready(yearWrap)            -> true when the year has enough workouts for the deck
 *         Story.swipeDelta(dx)             -> -1 | 0 | 1 (a horizontal swipe shorter than 40 px is a tap)
 * Screen: Story.open(yearWrap, {back}), Story.close(), Story.go(i), Story.share(), Story.canvas(card)
 * Sharing goes through sharecard.js (the same canvas path as a workout card): GymBridge.shareImage in
 * the Android app, Web Share or a download in a browser.
 */
(function (global) {
'use strict';

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
var MIN_WORKOUTS = 10;                  // the plan's "only when the year has 10 or more workouts"
var SWIPE_MIN = 40;                     // px before a drag counts as a swipe
var state = {cards: [], index: 0, year: '', back: 'wrap'};
var wired = false;

function q(id) { return document.getElementById(id); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function esc(t) {
  return global.esc ? global.esc(String(t == null ? '' : t)) : String(t == null ? '' : t)
    .replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; });
}
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }
function N(x, o) { return global.I18n ? global.I18n.num(x, o) : String(x); }
function tick() { if (typeof global.buzz === 'function') global.buzz(); }
function fmt(n) {
  if (global.I18n && global.I18n.lang && global.I18n.lang() !== 'en') return N(Math.round(num(n)));
  return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function kg(w) { var v = Math.round(cvv(w) * 10) / 10; return global.I18n ? N(v, {maximumFractionDigits: 1, useGrouping: false}) : String(v); }
function niceDate(ds) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(ds || ''))
    ? new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'})
    : '';
}
/* "Bench Press (Barbell)" -> "Bench Press": the equipment suffix is noise on a card. */
function shortName(n) {
  var s = String(n || '').replace(/\s*\((Barbell|Dumbbell|Machine|Cable|Smith Machine|Bodyweight|Band|Kettlebell)\)\s*$/i, '');
  return global.I18n && global.I18n.exName ? global.I18n.exName(s) : s;
}
function hours(min) { var m = num(min); return m >= 60 ? Math.round(m / 60) + ' h' : Math.round(m) + ' min'; }
/* The engine labels year months "Jan"…; the card says the whole name. */
function fullMonth(label) {
  var l = String(label || '');
  for (var i = 0; i < MONTHS.length; i++) if (MONTHS[i].slice(0, 3) === l.slice(0, 3)) {
    if (!global.I18n || global.I18n.lang() === 'en') return MONTHS[i];
    var m = global.I18n.date(new Date(2000, i, 15), {month: 'long'});
    return m.charAt(0).toUpperCase() + m.slice(1);
  }
  return l;
}
function muscleName(id) {
  var M = global.GymCore && global.GymCore.MUSCLES;
  var en = (M && M[id]) ? M[id] : String(id || '');
  return global.I18n ? global.I18n.tOr('muscle.' + id, en) : en;
}
/* The app's lifter level is 1-50; the character has five pictures. overall() makes level = floor(score*10)+1,
 * so the tier is the inverse: floor((level-1)/10), clamped to 0..4 (the five character levels). */
function tierOf(lv) { return Math.max(0, Math.min(4, Math.floor((Math.max(1, num(lv, 1)) - 1) / 10))); }
function tierName(t) {
  var L = (global.GymCore && global.GymCore.LEVELS) || ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'];
  var en = L[t] || L[0];
  return global.I18n ? global.I18n.tOr('level.' + String(en).toLowerCase(), en) : en;
}

/* ---------- the cards (data only) ---------- */

function ready(D) {
  return !!(D && D.kind === 'year' && D.available && num(D.totals && D.totals.workouts) >= MIN_WORKOUTS);
}

function cards(D) {
  if (!D || D.kind !== 'year') return [];
  var t = D.totals || {}, prs = asArray(D.prs), out = [];

  /* 1. how often you showed up, and how long for */
  if (num(t.workouts) > 0) {
    var days = num(t.active_days);
    out.push({
      id: 'workouts', kicker: T('story.k.workouts'), loud: true,
      value: fmt(t.workouts), unit: T('story.u.workouts', {n: num(t.workouts)}),
      line: days ? T('story.l.workoutsDays', {sets: fmt(t.sets), time: hours(t.minutes), days: fmt(days)})
        : T('story.l.workouts', {sets: fmt(t.sets), time: hours(t.minutes)}),
      art: null,
      share: {title: T('story.s.workouts', {n: fmt(t.workouts)}), kind: 'done',
        text: days ? T('story.s.daysTime', {days: days, time: hours(t.minutes)}) : T('story.s.time', {time: hours(t.minutes)})}
    });
  }

  /* 2. weight moved, in tonnes (kg / 1000), the way the wrap's tiles say it */
  if (num(t.volume) >= 1000) {
    out.push({
      id: 'volume', kicker: T('story.k.volume'), value: kg(num(t.volume) / 1000), unit: T(U() === 'lb' ? 'story.u.klb' : 'story.u.tonnes'),
      line: T('story.l.volume', {reps: fmt(t.reps), n: fmt(t.workouts)}),
      art: null,
      share: {title: T(U() === 'lb' ? 'story.s.volLb' : 'story.s.volT', {v: kg(num(t.volume) / 1000)}), kind: 'done', text: T('story.s.repsYear', {reps: fmt(t.reps)})}
    });
  }

  /* 3. the heaviest single weight of the year (the wrap's own PR list, so it always agrees with it) */
  var heavy = null;
  prs.forEach(function (p) {
    if (num(p.w) <= 0) return;
    if (!heavy || num(p.w) > num(heavy.w) ||
        (num(p.w) === num(heavy.w) && num(p.e1rm) > num(heavy.e1rm))) heavy = p;
  });
  if (heavy) {
    out.push({
      id: 'biggest', kicker: T('story.k.biggest'), value: kg(heavy.w), unit: U(),
      line: T('story.l.exRepsDate', {ex: shortName(heavy.ex), reps: heavy.r, date: niceDate(heavy.date)}),
      art: null,
      share: {title: kg(heavy.w) + ' ' + U(), kind: 'best', text: T('story.l.exReps', {ex: shortName(heavy.ex), reps: heavy.r})}
    });
  }

  /* 4. the busiest month of the year (the wrap's month bars) */
  var bm = null;
  asArray(D.by_sub).forEach(function (b) {
    if (num(b.workouts) <= 0) return;
    if (!bm || num(b.workouts) > num(bm.workouts) ||
        (num(b.workouts) === num(bm.workouts) && num(b.sets) > num(bm.sets))) bm = b;
  });
  if (bm) {
    out.push({
      id: 'month', kicker: T('story.k.month'), value: fmt(bm.workouts), unit: T('story.u.workouts', {n: num(bm.workouts)}),
      line: T('story.l.month', {month: fullMonth(bm.label), sets: fmt(bm.sets)}),
      art: null,
      share: {title: fullMonth(bm.label), kind: 'done', text: T('story.s.month', {n: bm.workouts, sets: fmt(bm.sets)})}
    });
  }

  /* 5. the muscle that got the most work, lit on the body map */
  var top = null;
  Object.keys(D.muscles || {}).forEach(function (m) {
    if (num(D.muscles[m]) <= 0) return;
    if (!top || num(D.muscles[m]) > num(D.muscles[top])) top = m;
  });
  if (top) {
    var fills = {};
    fills[top] = 'var(--volt)';                       // one accented muscle: the one the year was built on
    var shareMuscles = {};
    shareMuscles[top] = 1;
    out.push({
      id: 'muscle', kicker: T('story.k.muscle'), value: fmt(Math.round(num(D.muscles[top]))), unit: T('story.u.sets'),
      line: T('story.l.muscle', {muscle: muscleName(top)}),
      art: {kind: 'map', muscle: top, fills: fills},
      share: {title: muscleName(top), kind: 'done', text: T('story.s.setsYear', {n: fmt(Math.round(num(D.muscles[top])))}),
        muscles: shareMuscles}
    });
  }

  /* 6. the level you started and finished on, with the character at both */
  var lv = D.level || {};
  var from = tierOf(lv.start), to = tierOf(num(lv.end, lv.start));
  if (num(lv.end, lv.start) > 0) {
    var end = num(lv.end, lv.start), start = num(lv.start, end);
    out.push({
      id: 'level', kicker: T('story.k.level'),
      value: start === end ? String(end) : start + ' \u2192 ' + end,
      unit: start === end ? T('story.u.level') : '',
      line: start === end ? T('story.l.levelSteady', {tier: tierName(to)})
        : T('story.l.levelUp', {from: tierName(from), to: tierName(to)}),
      art: {kind: 'level',
        from: {lv: start, tier: from, name: tierName(from)},
        to: {lv: end, tier: to, name: tierName(to)}},
      share: {title: start === end ? T('story.s.level', {n: end}) : T('story.s.levelUp', {from: start, to: end}), kind: 'up',
        text: start === end ? T('story.s.levelAll', {tier: tierName(to)}) : tierName(from) + ' \u2192 ' + tierName(to)}
    });
  }

  /* 7. the longest run of weeks with training in it */
  var weeks = num(D.longest_streak_weeks);
  if (weeks >= 2) {
    out.push({
      id: 'streak', kicker: T('story.k.streak'), value: String(weeks), unit: T('story.u.weeks'),
      line: T('story.l.streak', {n: weeks}),
      art: null,
      share: {title: T('story.s.streak', {n: weeks}), kind: 'done', text: T('story.s.streakText')}
    });
  }

  /* 8. the best estimated 1RM the year produced */
  var best = null;
  prs.forEach(function (p) {
    if (num(p.e1rm) <= 0) return;
    if (!best || num(p.e1rm) > num(best.e1rm)) best = p;
  });
  if (best) {
    out.push({
      id: 'bestpr', kicker: T('story.k.bestpr'), value: kg(best.e1rm), unit: T('story.u.est', {unit: U()}),
      line: shortName(best.ex) + ' \u00b7 ' + kg(best.w) + ' ' + U() + ' \u00d7 ' + best.r + ' \u00b7 ' + niceDate(best.date),
      art: null,
      share: {title: kg(best.e1rm) + ' ' + T('story.u.est', {unit: U()}), kind: 'best',
        text: shortName(best.ex) + ' \u00b7 ' + kg(best.w) + ' ' + U() + ' \u00d7 ' + best.r}
    });
  }

  return out;
}

/* ---------- one card's markup ---------- */

function artHtml(a) {
  if (!a) return '';
  if (a.kind === 'map' && global.BodyMap) {
    return '<div class="stfig stmap">' + global.BodyMap.svg(a.fills || {}, {labels: false}) + '</div>';
  }
  if (a.kind === 'level' && global.Lifter) {
    return '<div class="stfig stlv">' + [a.from, a.to].map(function (x) {
      return '<figure><div class="stfigbody">' + global.Lifter.svg(x.tier) + '</div>' +
        '<figcaption>' + TH('story.fig', {lv: x.lv, name: x.name}) + '</figcaption></figure>';
    }).join('') + '</div>';
  }
  return '';
}
function html(c) {
  if (!c) return '';
  return '<article class="stcard' + (c.loud ? ' loud' : '') + '" data-id="' + esc(c.id) + '">' +
    '<div class="stkick">' + esc(c.kicker) + '</div>' +
    '<div class="stbig">' + esc(c.value) + '<span class="stunit">' + esc(c.unit) + '</span></div>' +
    '<p class="stline">' + esc(c.line) + '</p>' + artHtml(c.art) + '</article>';
}

/* A horizontal drag: left = next card, right = previous, shorter than 40 px = a tap (0). */
function swipeDelta(dx) {
  if (dx == null || !isFinite(dx) || Math.abs(dx) < SWIPE_MIN) return 0;
  return dx < 0 ? 1 : -1;
}

/* ---------- the screen ---------- */

function visible() { var s = q('story'); return !!(s && s.classList.contains('on')); }

function paint() {
  var c = state.cards[state.index], host = q('storyDeck');
  if (!c || !host) return;
  host.innerHTML = html(c);
  var node = host.firstChild;
  if (node) { node.classList.remove('in'); void node.offsetWidth; node.classList.add('in'); }
  q('storyCount').textContent = T('story.count', {i: state.index + 1, n: state.cards.length});
  q('storyYear').textContent = state.year;
  var dots = q('storyDots');
  if (dots) Array.prototype.forEach.call(dots.children, function (b, i) {
    b.classList.toggle('on', i === state.index);
    b.setAttribute('aria-selected', i === state.index ? 'true' : 'false');
  });
  q('storyPrev').disabled = state.index <= 0;
  q('storyNext').disabled = state.index >= state.cards.length - 1;
  host.setAttribute('aria-label', T('story.cardOf', {i: state.index + 1, n: state.cards.length, kicker: c.kicker}));
}

function go(i) {
  i = Math.max(0, Math.min(state.cards.length - 1, Math.round(num(i, 0))));
  if (i === state.index) return;
  state.index = i; tick(); paint();
}

function dots() {
  var host = q('storyDots');
  if (!host) return;
  host.innerHTML = state.cards.map(function (c, i) {
    return '<button class="stdot" role="tab" aria-selected="false" aria-label="' + TH('story.cardN', {i: i + 1, kicker: c.kicker}) + '" data-i="' + i + '"></button>';
  }).join('');
  host.onclick = function (ev) {
    var i = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-i');
    if (i == null) return;
    go(+i);
  };
}

function close() {
  if (!q('story')) return;
  if (global.show) global.show(state.back || 'wrap');
}

function wire() {
  if (wired) return;
  wired = true;
  q('storyBack').onclick = function () { tick(); close(); };
  q('storyPrev').onclick = function () { go(state.index - 1); };
  q('storyNext').onclick = function () { go(state.index + 1); };
  q('storyShare').onclick = function () { tick(); share(); };

  /* swipe: one finger, horizontal; touch-action:pan-y on the deck keeps vertical scrolling normal */
  var deck = q('storyDeck'), sx = null;
  deck.addEventListener('touchstart', function (ev) {
    if (!ev.touches || ev.touches.length !== 1) { sx = null; return; }
    sx = ev.touches[0].clientX;
  }, {passive: true});
  deck.addEventListener('touchend', function (ev) {
    if (sx == null) return;
    var end = ev.changedTouches && ev.changedTouches[0];
    var d = end ? swipeDelta(end.clientX - sx) : 0;
    sx = null;
    if (d) go(state.index + d);
  }, {passive: true});

  /* desktop / hardware keyboard: arrows and Escape only while the deck is open */
  document.addEventListener('keydown', function (ev) {
    if (!visible()) return;
    if (ev.key === 'ArrowRight') { go(state.index + 1); ev.preventDefault(); }
    else if (ev.key === 'ArrowLeft') { go(state.index - 1); ev.preventDefault(); }
    else if (ev.key === 'Escape') { close(); ev.preventDefault(); }
  });
}

function ensureScreen() {
  if (!q('story')) {
    var sec = document.createElement('section');
    sec.className = 'screen';
    sec.id = 'story';
    sec.innerHTML = '<div class="wrap">' +
      '<header class="sthead"><button class="stback" id="storyBack" aria-label="' + TH('common.back') + '">\u2039</button>' +
      '<div class="stheadt"><h1>' + TH('wrap.yourYear') + '</h1><span id="storyYear"></span></div>' +
      '<span class="stcount" id="storyCount"></span></header>' +
      '<div class="stdeck" id="storyDeck" role="group" aria-roledescription="' + TH('story.carousel') + '" aria-label="' + TH('wrap.yourYear') + '"></div>' +
      '<div class="stdots" id="storyDots" role="tablist" aria-label="' + TH('story.cards') + '"></div>' +
      '<div class="stnav"><button id="storyPrev" aria-label="' + TH('story.prev') + '">\u2039</button>' +
      '<button id="storyShare" class="stshare">' + TH('story.share') + '</button>' +
      '<button id="storyNext" aria-label="' + TH('story.next') + '">\u203a</button></div></div>';
    var home = q('home');
    if (home && home.parentNode) home.parentNode.insertBefore(sec, home.nextSibling);
    else document.body.appendChild(sec);
  }
  wire();
}

function open(D, opts) {
  var list = cards(D);
  if (!list.length) return false;
  opts = opts || {};
  ensureScreen();
  state.cards = list;
  state.index = 0;
  state.year = String(D.label || '');
  state.back = opts.back || 'wrap';
  dots();
  paint();
  if (global.show) global.show('story');
  return true;
}

/* ---------- sharing (sharecard.js draws the same kind of picture as a workout card) ---------- */

function canvas(c) {
  var S = global.ShareCard, cv = document.createElement('canvas'), sh = (c && c.share) || {};
  if (!S || !S.draw) return Promise.reject(new Error('sharecard.js is not loaded'));
  return S.draw(cv, {
    title: sh.title || '', start: Date.now(), exercises: [],
    muscles: sh.muscles || {}, highlight: {kind: sh.kind || 'done', text: sh.text || ''}
  }).then(function () { return cv; });
}

function share() {
  var c = state.cards[state.index], S = global.ShareCard;
  if (!c) return Promise.resolve(false);
  return canvas(c).then(function (cv) {
    var name = 'gym-' + String(state.year || 'year').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() +
      '-' + c.id + '.png';
    return S.share(cv, name);
  }).catch(function () {
    if (typeof global.toast === 'function') global.toast(T('story.noPicture'));
    return false;
  });
}

global.Story = {
  MIN_WORKOUTS: MIN_WORKOUTS, ready: ready, cards: cards, html: html, swipeDelta: swipeDelta,
  open: open, close: close, go: go, share: share, canvas: canvas, visible: visible,
  index: function () { return state.index; },
  state: function () { return {cards: state.cards, index: state.index, year: state.year}; }
};
})(window);
