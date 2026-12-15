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
function tick() { if (typeof global.buzz === 'function') global.buzz(); }
function fmt(n) { return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
// Weights are stored in kg and shown in the chosen unit (Settings → Units).
function U() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num(w) / 0.45359237 : num(w); }
function kg(w) { return String(Math.round(cvv(w) * 10) / 10); }
function niceDate(ds) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(ds || ''))
    ? new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short', year: 'numeric'})
    : '';
}
/* "Bench Press (Barbell)" -> "Bench Press": the equipment suffix is noise on a card. */
function shortName(n) {
  return String(n || '').replace(/\s*\((Barbell|Dumbbell|Machine|Cable|Smith Machine|Bodyweight|Band|Kettlebell)\)\s*$/i, '');
}
function hours(min) { var m = num(min); return m >= 60 ? Math.round(m / 60) + ' h' : Math.round(m) + ' min'; }
/* The engine labels year months "Jan"…; the card says the whole name. */
function fullMonth(label) {
  var l = String(label || '');
  for (var i = 0; i < MONTHS.length; i++) if (MONTHS[i].slice(0, 3) === l.slice(0, 3)) return MONTHS[i];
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
  return L[t] || L[0];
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
      id: 'workouts', kicker: 'Workouts', loud: true,
      value: fmt(t.workouts), unit: num(t.workouts) === 1 ? 'workout' : 'workouts',
      line: fmt(t.sets) + ' sets \u00b7 ' + hours(t.minutes) + ' of training' +
        (days ? ' \u00b7 ' + fmt(days) + ' days in the gym' : ''),
      art: null,
      share: {title: fmt(t.workouts) + ' workouts', kind: 'done',
        text: (days ? days + ' active days \u00b7 ' : '') + hours(t.minutes) + ' of training'}
    });
  }

  /* 2. weight moved, in tonnes (kg / 1000), the way the wrap's tiles say it */
  if (num(t.volume) >= 1000) {
    out.push({
      id: 'volume', kicker: 'Volume', value: kg(num(t.volume) / 1000), unit: U() === 'lb' ? 'thousand lb' : 'tonnes',
      line: fmt(t.reps) + ' reps lifted over ' + fmt(t.workouts) + ' sessions',
      art: null,
      share: {title: kg(num(t.volume) / 1000) + (U() === 'lb' ? 'k lb lifted' : ' tonnes lifted'), kind: 'done', text: fmt(t.reps) + ' reps in a year'}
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
      id: 'biggest', kicker: 'Heaviest lift', value: kg(heavy.w), unit: U(),
      line: shortName(heavy.ex) + ' \u00b7 ' + heavy.r + ' reps \u00b7 ' + niceDate(heavy.date),
      art: null,
      share: {title: kg(heavy.w) + ' ' + U(), kind: 'best', text: shortName(heavy.ex) + ' \u00b7 ' + heavy.r + ' reps'}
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
      id: 'month', kicker: 'Best month', value: fmt(bm.workouts), unit: bm.workouts === 1 ? 'workout' : 'workouts',
      line: fullMonth(bm.label) + ' \u00b7 ' + fmt(bm.sets) + ' sets',
      art: null,
      share: {title: fullMonth(bm.label), kind: 'done', text: bm.workouts + ' workouts \u00b7 ' + fmt(bm.sets) + ' sets'}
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
      id: 'muscle', kicker: 'Most trained', value: fmt(Math.round(num(D.muscles[top]))), unit: 'sets',
      line: muscleName(top) + ' got the most work this year',
      art: {kind: 'map', muscle: top, fills: fills},
      share: {title: muscleName(top), kind: 'done', text: fmt(Math.round(num(D.muscles[top]))) + ' sets this year',
        muscles: shareMuscles}
    });
  }

  /* 6. the level you started and finished on, with the character at both */
  var lv = D.level || {};
  var from = tierOf(lv.start), to = tierOf(num(lv.end, lv.start));
  if (num(lv.end, lv.start) > 0) {
    var end = num(lv.end, lv.start), start = num(lv.start, end);
    out.push({
      id: 'level', kicker: 'Level',
      value: start === end ? String(end) : start + ' \u2192 ' + end,
      unit: start === end ? 'level' : '',
      line: start === end ? 'A steady year at ' + tierName(to)
        : tierName(from) + ' \u2192 ' + tierName(to) + ' over the year',
      art: {kind: 'level',
        from: {lv: start, tier: from, name: tierName(from)},
        to: {lv: end, tier: to, name: tierName(to)}},
      share: {title: start === end ? 'Level ' + end : 'Level ' + start + ' \u2192 ' + end, kind: 'up',
        text: start === end ? tierName(to) + ' all year' : tierName(from) + ' \u2192 ' + tierName(to)}
    });
  }

  /* 7. the longest run of weeks with training in it */
  var weeks = num(D.longest_streak_weeks);
  if (weeks >= 2) {
    out.push({
      id: 'streak', kicker: 'Longest streak', value: String(weeks), unit: 'weeks',
      line: 'at least one session every week, ' + weeks + ' weeks in a row',
      art: null,
      share: {title: weeks + ' weeks in a row', kind: 'done', text: 'a session every week'}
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
      id: 'bestpr', kicker: 'Best lift', value: kg(best.e1rm), unit: U() + ' est.',
      line: shortName(best.ex) + ' \u00b7 ' + kg(best.w) + ' ' + U() + ' \u00d7 ' + best.r + ' \u00b7 ' + niceDate(best.date),
      art: null,
      share: {title: kg(best.e1rm) + ' ' + U() + ' est.', kind: 'best',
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
        '<figcaption>Level ' + esc(x.lv) + ' \u00b7 ' + esc(x.name) + '</figcaption></figure>';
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
  q('storyCount').textContent = (state.index + 1) + ' of ' + state.cards.length;
  q('storyYear').textContent = state.year;
  var dots = q('storyDots');
  if (dots) Array.prototype.forEach.call(dots.children, function (b, i) {
    b.classList.toggle('on', i === state.index);
    b.setAttribute('aria-selected', i === state.index ? 'true' : 'false');
  });
  q('storyPrev').disabled = state.index <= 0;
  q('storyNext').disabled = state.index >= state.cards.length - 1;
  host.setAttribute('aria-label', 'Card ' + (state.index + 1) + ' of ' + state.cards.length + ': ' + c.kicker);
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
    return '<button class="stdot" role="tab" aria-selected="false" aria-label="Card ' + (i + 1) + ': ' +
      esc(c.kicker) + '" data-i="' + i + '"></button>';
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
      '<header class="sthead"><button class="stback" id="storyBack" aria-label="Back">\u2039</button>' +
      '<div class="stheadt"><h1>Your year</h1><span id="storyYear"></span></div>' +
      '<span class="stcount" id="storyCount"></span></header>' +
      '<div class="stdeck" id="storyDeck" role="group" aria-roledescription="carousel" aria-label="Your year"></div>' +
      '<div class="stdots" id="storyDots" role="tablist" aria-label="Cards"></div>' +
      '<div class="stnav"><button id="storyPrev" aria-label="Previous card">\u2039</button>' +
      '<button id="storyShare" class="stshare">Share this card</button>' +
      '<button id="storyNext" aria-label="Next card">\u203a</button></div></div>';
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
    if (typeof global.toast === 'function') global.toast('Could not make the picture');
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
