/* Sollevo — bottom tabs / tablet rail + feature search (nav phase).
 *
 * One nav for every screen: Home · Progress · (Start) · Friends · Me. Under 600 px it is a frosted
 * bottom bar with the Start button raised in the middle; from 600 px it is the same component as a
 * left rail, and the content sits in a centred column (see the nav block in design.css).
 *
 * The registry below is the one list of features and settings the search reads. A future feature is
 * not finished until it has an entry here (the rule in PLAN_features.md). Entries are pure data plus
 * an `open()` that switches tab and lands on the target; nothing about search needs the network.
 *
 * Pure for the node test: Nav.match(entries, query, max) / Nav.hl(text, query).
 */
(function (global) {
'use strict';

var TAB_KEY = 'navTab';
var RECENT_KEY = 'navRecentSearches';
var TABS = ['home', 'progress', 'friends', 'me'];
var SCREEN = {home: 'home', progress: 'prog', friends: 'friends', me: 'me'};
var TAB_OF = {home: 'home', prog: 'progress', friends: 'friends', me: 'me'};
var TAB_KEY_OF = {home: 'nav.home', progress: 'nav.progress', friends: 'nav.friends', me: 'nav.me', start: 'nav.start'};
var IMMERSIVE = {work: 1, done: 1, trophy: 1, story: 1, lvup: 1};
var POPULAR = ['progress', 'start', 'wrap', 'goals', 'bodyp', 'settings'];
var RECENT_MAX = 3, FEATURE_MAX = 6, WORKOUT_MAX = 4;

/* ---------- small helpers ---------- */
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }     // plain text
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }    // HTML: every {value} is escaped
/* Another language than English is on: search then also reads the English title and the translated keywords. */
function localized() { return !!(global.I18n && global.I18n.lang && global.I18n.lang() !== 'en'); }
function titlesOf(e) {
  var out = [e.title];
  if (e.tk && localized()) { var en = global.I18n.dict('en')[e.tk]; if (en) out.push(en); }
  return out;
}
function keywordsOf(e) {
  var out = e.keywords || [];
  if (e.kk && localized()) out = out.concat(T(e.kk).split(','));
  return out;
}
function norm(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
  });
}
/* Bold the first match of `q` in `text`, without touching the surrounding text. */
function hl(text, q) {
  var t = String(text == null ? '' : text), n = norm(q);
  if (!n) return esc(t);
  var i = t.toLowerCase().indexOf(n);
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<b>' + esc(t.slice(i, i + n.length)) + '</b>' + esc(t.slice(i + n.length));
}
/* Case-insensitive prefix + substring over the title and keywords; prefix ranks above substring. */
function scoreOf(e, q) {
  var n = norm(q); if (!n) return 0;
  var best = 0;
  titlesOf(e).forEach(function (t) {
    var title = norm(t); if (!title) return;
    if (title === n) best = Math.max(best, 6);
    else if (title.indexOf(n) === 0) best = Math.max(best, 5);
    else if (title.indexOf(n) >= 0) best = Math.max(best, 4);
  });
  keywordsOf(e).forEach(function (k) {
    var w = norm(k); if (!w) return;
    if (w === n) best = Math.max(best, 3.5);
    else if (w.indexOf(n) === 0) best = Math.max(best, 3);
    else if (w.indexOf(n) >= 0) best = Math.max(best, 2);
  });
  return best;
}
function match(entries, q, max) {
  var n = norm(q), out = [];
  if (!n) return out;
  (entries || []).forEach(function (e, i) {
    var s = scoreOf(e, n);
    if (s) out.push({entry: e, score: s, order: i});
  });
  out.sort(function (a, b) { return b.score - a.score || a.order - b.order; });
  return out.slice(0, Math.max(0, max == null ? FEATURE_MAX : max));
}

/* ---------- the registry ---------- */
function scrollTo(id) {
  var e = document.getElementById(id);
  if (!e) return;
  e.scrollIntoView({block: 'center', behavior: 'smooth'});
  if (e.classList) { e.classList.add('navflash'); setTimeout(function () { e.classList.remove('navflash'); }, 1200); }
}
function openSettingsAnd(scrollId) {
  if (global.GymProfile) global.GymProfile.open();
  if (global.settingsSheet) global.settingsSheet();
  if (scrollId) setTimeout(function () { scrollTo(scrollId); }, 120);
}
function reg() {
  var list = [
    /* Home */
    {id: 'home', ic: '⌂', tk: 'navx.t.home', kk: 'navx.k.home', keywords: ['home', 'overview', 'start of the app'], tab: 'home', open: function () { scrollTo('hello'); }},
    {id: 'week', ic: '🗓️', tk: 'navx.t.week', kk: 'navx.k.week', keywords: ['week', 'quests', 'challenges', 'goals', 'this week'], tab: 'home', open: function () { var e = document.getElementById('weekQuests'); if (e) scrollTo(e.className ? 'weekQuests' : 'weekSec'); }},
    {id: 'body', ic: '🫀', tk: 'navx.t.body', kk: 'navx.k.body', keywords: ['body', 'body map', 'muscles', 'focus', 'recovery', 'sore', 'injured'], tab: 'home', open: function () { scrollTo('bodyCard'); }},
    {id: 'routines', ic: '📋', tk: 'navx.t.routines', kk: 'navx.k.routines', keywords: ['routines', 'plan', 'edit routine', 'workout plan', 'superset', 'link with next'], tab: 'home', open: function () { openFold('fRoutines'); scrollTo('routinesBox'); }},
    {id: 'recent', ic: '🕘', tk: 'navx.t.recent', kk: 'navx.k.recent', keywords: ['recent', 'history', 'workouts', 'all workouts', 'edit workout', 'notes', 'set tags', 'failure', 'drop set', 'rest-pause', 'back-off', 'rating', 'stars'], tab: 'home', open: function () { openFold('fWorkouts'); scrollTo('workoutsBox'); }},
    {id: 'insights', ic: '💡', tk: 'navx.t.insights', kk: 'navx.k.insights', keywords: ['insights', 'tips', 'progress', 'balance'], tab: 'home', open: function () { scrollTo('insights'); }},

    /* Start */
    {id: 'start', ic: '▶', tk: 'navx.t.start', kk: 'navx.k.start', keywords: ['start', 'workout', 'train', 'routine', 'begin', 'next time'], tab: 'start', open: function () { if (global.Nav) global.Nav.startSheet(); }},
    {id: 'cardio', ic: '🏃', tk: 'navx.t.cardio', kk: 'navx.k.cardio', keywords: ['cardio', 'run', 'running', 'bike', 'rowing', 'treadmill', 'walk'], tab: 'start', open: function () { if (global.cardioSheet) global.cardioSheet(); }},
    {id: 'resume', ic: '⏱️', tk: 'navx.t.resume', kk: 'navx.k.resume', keywords: ['resume', 'live', 'continue', 'current workout'], tab: 'home', open: function () { if (global.live && !global.live.finished) { global.show('work'); if (global.render) global.render(); } else if (global.toast) global.toast(T('navx.noWorkout')); }},

    /* Progress */
    {id: 'progress', ic: '📈', tk: 'navx.t.progress', kk: 'navx.k.progress', keywords: ['progress', 'charts', 'graphs', 'trends', 'overview', 'exercise', '1rm', 'e1rm', 'working weights', 'percent', '% of max', 'rep pr', 'rep records', 'personal records', 'effort', 'rpe', 'feels easier', 'per bodyweight', 'best workouts'], tab: 'progress', open: function () { if (global.Progress) global.Progress.open(); }},
    {id: 'goals', ic: '🎯', tk: 'navx.t.goals', kk: 'navx.k.goals', keywords: ['goals', 'goal', 'target', 'lift goal', 'pace'], tab: 'progress', open: function () { if (global.Progress) global.Progress.openSection('goals'); }},
    {id: 'bodyp', ic: '📏', tk: 'navx.t.bodyp', kk: 'navx.k.bodyp', keywords: ['body', 'measurements', 'waist', 'weight', 'chest', 'arm', 'thigh', 'measures', 'bodyweight'], tab: 'progress', open: function () { if (global.Progress) global.Progress.openSection('body'); }},
    {id: 'calendar', ic: '📅', tk: 'navx.t.calendar', kk: 'navx.k.calendar', keywords: ['calendar', 'days', 'month', 'log past workout', 'back-date'], tab: 'progress', open: function () { if (global.Progress) { global.Progress.open(); setTimeout(function () { scrollTo('meCal'); }, 420); } }},
    {id: 'wrap', ic: '🎁', tk: 'navx.t.wrap', kk: 'navx.k.wrap', keywords: ['wrap', 'wrap-up', 'weekly', 'monthly', 'year', 'recap', 'story', 'review'], tab: 'progress', open: function () { if (global.Wrap) global.Wrap.open(); }},
    {id: 'trophy', ic: '🏆', tk: 'navx.t.trophy', kk: 'navx.k.trophy', keywords: ['trophy', 'bests', 'records', 'personal bests', 'hall of fame'], tab: 'progress', open: function () { if (global.Trophy) global.Trophy.open(); }},
    {id: 'split', ic: '⚖️', tk: 'navx.t.split', kk: 'navx.k.split', keywords: ['split', 'push pull legs', 'balance', 'muscle groups'], tab: 'progress', open: function () { if (global.Progress) { global.Progress.open(); setTimeout(function () { scrollTo('pg_split'); }, 500); } }},
    {id: 'strength', ic: '💪', tk: 'navx.t.strength', kk: 'navx.k.strength', keywords: ['strength', 'standards', 'level', 'benchmarks'], tab: 'progress', open: function () { if (global.Progress) { global.Progress.open(); setTimeout(function () { scrollTo('pg_str'); }, 500); } }},

    /* Friends */
    {id: 'friends', ic: '👥', tk: 'navx.t.friends', kk: 'navx.k.friends', keywords: ['friends', 'people', 'invite', 'friends list'], tab: 'friends', open: function () {}},
    {id: 'feed', ic: '💬', tk: 'navx.t.feed', kk: 'navx.k.feed', keywords: ['feed', 'posts', 'share', 'likes', 'comments'], tab: 'friends', open: function () { if (global.Social) global.Social.feed(); }},
    {id: 'challenges', ic: '🏁', tk: 'navx.t.challenges', kk: 'navx.k.challenges', keywords: ['challenges', 'weekly', 'competition', 'rank', 'friends'], tab: 'friends', open: function () { scrollTo('chCard'); }},

    /* Me */
    {id: 'me', ic: '👤', tk: 'navx.t.me', kk: 'navx.k.me', keywords: ['profile', 'me', 'account', 'your name'], tab: 'me', open: function () { if (global.GymProfile) global.GymProfile.open(); }},
    {id: 'photos', ic: '📸', tk: 'navx.t.photos', kk: 'navx.k.photos', keywords: ['photos', 'progress photos', 'compare', 'evolution', 'before after'], tab: 'me', open: function () { if (global.GymProfile) { global.GymProfile.open(); setTimeout(function () { scrollTo('mePh'); }, 350); } }},
    {id: 'achievements', ic: '🏅', tk: 'navx.t.achievements', kk: 'navx.k.achievements', keywords: ['achievements', 'badges', 'hairstyles', 'earned'], tab: 'me', open: function () { if (global.GymProfile) { global.GymProfile.open(); setTimeout(function () { scrollTo('meAchCard'); }, 350); } }},
    {id: 'share', ic: '🔗', tk: 'navx.t.share', kk: 'navx.k.share', keywords: ['share', 'sharing', 'private', 'public', 'stats'], tab: 'me', open: function () { if (global.GymProfile) { global.GymProfile.open(); setTimeout(function () { scrollTo('meShareCard'); }, 350); } }},
    {id: 'webdash', ic: '🖥️', tk: 'navx.t.webdash', kk: 'navx.k.webdash', keywords: ['dashboard', 'computer', 'big screen', 'web'], tab: 'me', open: function () { if (global.GymProfile) { global.GymProfile.open(); setTimeout(function () { scrollTo('dashBox'); }, 350); } }},
    {id: 'devices', ic: '🔑', tk: 'navx.t.devices', kk: 'navx.k.devices', keywords: ['device', 'login', 'code', 'another phone', 'computer'], tab: 'me', open: function () { if (global.GymProfile) { global.GymProfile.open(); setTimeout(function () { if (global.Social) global.Social.device && global.Social.device(); scrollTo('devBox'); }, 400); } }},

    /* Settings + help */
    {id: 'settings', ic: '⚙️', tk: 'navx.t.settings', kk: 'navx.k.settings', keywords: ['settings', 'backup', 'restore', 'export', 'csv', 'download', 'about', 'home cards', 'import', 'hevy', 'strong', 'fitnotes', 'jefit'], tab: 'me', open: function () { openSettingsAnd(); }},
    {id: 'units', ic: '⚖️', tk: 'navx.t.units', kk: 'navx.k.units', keywords: ['units', 'kg', 'kilograms', 'lb', 'lbs', 'pounds', 'imperial', 'metric'], tab: 'me', open: function () { openSettingsAnd('unitsRow'); }},
    {id: 'homecards', ic: '🏠', tk: 'navx.t.homecards', kk: 'navx.k.homecards', keywords: ['home cards', 'hide cards', 'this week card', 'focus card', 'show', 'hide'], tab: 'me', open: function () { openSettingsAnd('weekcardRow'); }},
    {id: 'theme', ic: '🎨', tk: 'navx.t.theme', kk: 'navx.k.theme', keywords: ['theme', 'colour', 'color', 'dark', 'light', 'accent', 'palette', 'midnight', 'ember', 'bloom', 'violet', 'aurora'], tab: 'me', open: function () { openSettingsAnd('themeRow'); }},
    {id: 'scene', ic: '🏔️', tk: 'navx.t.scene', kk: 'navx.k.scene', keywords: ['scene', 'background', 'gym background', 'character'], tab: 'me', open: function () { openSettingsAnd('bgRow'); }},
    {id: 'hair', ic: '💇', tk: 'navx.t.hair', kk: 'navx.k.hair', keywords: ['hair', 'character', 'body', 'photo character', 'look'], tab: 'me', open: function () { openSettingsAnd('charRow'); }},
    {id: 'rest', ic: '⏰', tk: 'navx.t.rest', kk: 'navx.k.rest', keywords: ['rest', 'alert', 'notification', 'timer', 'watch'], tab: 'me', open: function () { openSettingsAnd('restRow'); }},
    {id: 'sex', ic: '📊', tk: 'navx.t.sex', kk: 'navx.k.sex', keywords: ['sex', 'female', 'male', 'benchmark', 'calibrate'], tab: 'me', open: function () { openSettingsAnd(); }},
    {id: 'estgoal', ic: '🧭', tk: 'navx.t.estgoal', kk: 'navx.k.estgoal', keywords: ['goal', 'muscle', 'tone', 'strength', 'general'], tab: 'me', open: function () { openSettingsAnd(); }},
    {id: 'level', ic: '🎚️', tk: 'navx.t.level', kk: 'navx.k.level', keywords: ['starting level', 'onboarding', 'calibrate', 'set level'], tab: 'me', open: function () { if (global.onboardSheet) global.onboardSheet(); }},
    {id: 'help', ic: '❓', tk: 'navx.t.help', kk: 'navx.k.help', keywords: ['help', 'guide', 'how', 'about', 'privacy'], tab: 'me', open: function () { if (global.helpSheet) global.helpSheet(); }},
    {id: 'estimates', ic: '📐', tk: 'navx.t.estimates', kk: 'navx.k.estimates', keywords: ['benchmarks', 'standards', 'estimates', 'levels', 'about'], tab: 'me', open: function () { if (global.estimatesSheet) global.estimatesSheet(); }}
  ];
  /* The title is read in the current language each time (tk). The English keywords stay in code; kk adds the
   * translated ones (its English text is the same list, as context for translators). */
  list.forEach(function (e) {
    var k = e.tk;
    Object.defineProperty(e, 'title', {enumerable: true, get: function () { return T(k); }});
  });
  return list;
}
var REG = reg();
function byId(id) { for (var i = 0; i < REG.length; i++) if (REG[i].id === id) return REG[i]; return null; }

/* ---------- state ---------- */
var bar = null, pill = null, CUR = 'home', LIVE = null, sessionsP = null, qEl = null, resEl = null, dlg = null;
var strip = null, stripClock = null, tok = 0;

function el(id) { return global.document ? global.document.getElementById(id) : null; }
function reduced() {
  return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function isTab(id) { return TABS.indexOf(id) >= 0; }

/* ---------- tab switching ---------- */
/* The visible tab follows show(); sub-screens (workout, wrap-up, trophy, story) keep the tab you
 * came from lit while the bar is out of the way. */
function onShow(id) {
  CUR = id || 'home';
  var root = global.document.documentElement;
  var immersive = !!IMMERSIVE[id];
  if (root) root.classList.toggle('nav-immersive', immersive);
  var screen = el(id);
  if (screen) screen.classList.toggle('scrolled', screen.scrollTop > 18);
  var activeTab = TAB_OF[id];
  if (activeTab) {
    setActive(activeTab);
    if (global.Store) global.Store.set(TAB_KEY, activeTab).catch(function () {});
  }
  syncLive(LIVE);
}
function setActive(id) {
  var list = bar ? bar.querySelectorAll('.tab[data-tab]') : [];
  Array.prototype.forEach.call(list, function (b) {
    var on = b.getAttribute('data-tab') === id;
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    b.classList.toggle('on', on);
  });
  movePill();
}
function tab(id, opts) {
  if (!isTab(id)) id = 'home';
  opts = opts || {};
  if (SCREEN[id] === global.cur) {
    var s = el(SCREEN[id]);
    if (s && !opts.keepScroll) s.scrollTo({top: 0, behavior: reduced() ? 'auto' : 'smooth'});
    return;
  }
  if (id === 'progress' && global.Progress) global.Progress.open();
  else if (id === 'friends') { global.show('friends'); if (global.Social) global.Social.renderHome(); }
  else if (id === 'me' && global.GymProfile) global.GymProfile.open();
  else global.show(id);
  if (opts.push !== false) push(id);
}
function push(id) {
  try {
    global.history.pushState({tab: id}, '', global.location.pathname + global.location.search + global.location.hash);
  } catch (e) {}
}
/* A cross-fade with an 8 px slide in the direction of travel. The state has already changed when
 * this runs, so a browser without View Transitions simply shows the new screen. */
function transition(from, id, run) {
  var doc = global.document;
  var fromTab = TAB_OF[from], toTab = TAB_OF[id];
  var bothTabs = !!(fromTab && toTab);
  if (!doc || reduced() || !!IMMERSIVE[from] || !!IMMERSIVE[id] || !bothTabs) { run(); return; }
  var root = doc.documentElement;
  var dir = TABS.indexOf(toTab) > TABS.indexOf(fromTab) ? 'right' : 'left';
  root.classList.add('nav-' + dir);
  var clean = function () { root.classList.remove('nav-right', 'nav-left', 'nav-anim'); };
  /* WebKit (headless and some iOS versions) can leave the old View Transition snapshot on screen,
   * so it gets the plain CSS cross-fade instead; Chromium uses the platform transition. */
  var vt = doc.startViewTransition && !(global.navigator && /Apple/.test(global.navigator.vendor || ''));
  if (!vt) {
    root.classList.add('nav-anim');
    void root.offsetWidth;                     // let the 8 px start position settle before the classes swap
    run();
    setTimeout(clean, 500);
    return;
  }
  var oldActive = bar ? bar.querySelector('.tab.on .ti') : null;
  if (oldActive) oldActive.style.viewTransitionName = 'navact';
  var t = doc.startViewTransition(function () {
    run();
    var newActive = bar ? bar.querySelector('.tab.on .ti') : null;
    if (newActive) newActive.style.viewTransitionName = 'navact';
    if (oldActive) oldActive.style.viewTransitionName = '';
  });
  var done = function () {
    clean();
    var a = bar ? bar.querySelector('.tab.on .ti') : null; if (a) a.style.viewTransitionName = '';
  };
  if (t && t.finished) t.finished.then(done, done); else setTimeout(done, 350);
}

/* ---------- the sliding pill ---------- */
function movePill() {
  if (!bar || !pill) return;
  var active = bar.querySelector('.tab.on .ti');
  if (!active) { pill.style.opacity = '0'; return; }
  var r = active.getBoundingClientRect(), nr = bar.getBoundingClientRect();
  var rail = bar.classList.contains('rail');
  var w = rail ? 58 : Math.max(38, r.width + 22), h = rail ? 34 : 30;
  pill.style.opacity = '1';
  pill.style.width = w + 'px';
  pill.style.height = h + 'px';
  pill.style.transform = 'translate3d(' + Math.round(r.left - nr.left + r.width / 2 - w / 2) + 'px,' +
    Math.round(r.top - nr.top + r.height / 2 - h / 2) + 'px,0)';
}

/* ---------- the live strip + start button ---------- */
function clockText(live) {
  var secs = Math.max(0, Math.round(((global.now ? global.now() : Date.now()) - (live.started || Date.now())) / 1000));
  return Math.floor(secs / 60) + ':' + ('0' + (secs % 60)).slice(-2);
}
function setStart(live) {
  var b = el('tabStart'); if (!b) return;
  var on = !!(live && !live.finished);
  b.classList.toggle('live', on);
  var lbl = b.querySelector('.tl');
  if (lbl) lbl.textContent = global.I18n ? global.I18n.t(on ? 'live.resume' : 'nav.start') : (on ? 'Resume' : 'Start');
  var c = el('navClock');
  if (c) { c.hidden = !on; c.textContent = on ? clockText(live) : '0:00'; }
  if (on) {
    var done = 0, total = 0;
    (live.exercises || []).forEach(function (e) {
      total += Math.max((e.target || []).length, (e.done || []).length);
      done += (e.done || []).length;
    });
    b.style.setProperty('--navp', total ? Math.round(100 * done / total) : 0);
  } else {
    b.style.removeProperty('--navp');
  }
}
function syncLive(live) {
  LIVE = live || null;
  setStart(LIVE);
  if (!strip) return;
  var on = !!(LIVE && !LIVE.finished) && CUR !== 'work' && CUR !== 'done';
  strip.hidden = !on;
  if (!on) { if (stripClock) { clearInterval(stripClock); stripClock = null; } return; }
  var txt = el('lsText');
  var set = function () {
    if (txt) txt.textContent = (global.I18n ? global.I18n.t('live.inProgress') : 'Workout in progress') + ' · ' + clockText(LIVE);
  };
  set();
  if (!stripClock) stripClock = setInterval(function () {
    if (!LIVE || LIVE.finished) { clearInterval(stripClock); stripClock = null; return; }
    set(); setStart(LIVE);
  }, 1000);
}

/* ---------- start sheet ---------- */
function startSheet() {
  if (LIVE && !LIVE.finished) { global.show('work'); if (global.render) global.render(); return; }
  if (!global.plan) { if (global.toast) global.toast(T('common.loadingRetry')); return; }
  var routines = global.plan.routines || [];
  var rows = routines.length ? routines.map(function (r) {
    return '<button class="listrow" data-nav-routine="' + esc(r.name) + '" type="button">' +
      '<span class="lri">' + esc(String(r.name).split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase()) + '</span>' +
      '<span class="lrt"><b>' + esc(r.name) + '</b><small>' +
      (r.last_date ? TH('navx.rtMetaLast', {n: r.exercises.length, date: String(r.last_date)}) : TH('navx.rtMeta', {n: r.exercises.length})) +
      '</small></span><span class="lchev">›</span></button>';
  }).join('') : '<p class="nempty" style="margin:0 0 8px">' + TH('navx.noRoutines') + '</p>';
  global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('nav.startWorkout') + '</h2>' +
    '<p class="sub" style="margin-bottom:10px">' + TH('navx.startSub') + '</p>' +
    '<div class="nstartlist">' + rows + '</div>' +
    (routines.length ? '' : '<button class="pgopen" id="nsBuild" type="button"><span>' + TH('navx.build') + '</span></button>') +
    '<button class="pgopen" id="nsCardio" type="button"><span>' + TH('navx.t.cardio') + '</span></button>');
  Array.prototype.forEach.call(global.document.querySelectorAll('[data-nav-routine]'), function (b) {
    b.onclick = function () {
      if (global.buzz) global.buzz();
      var name = b.getAttribute('data-nav-routine');
      var r = (global.plan.routines || []).filter(function (x) { return x.name === name; })[0];
      if (r && global.preview) global.preview(r);
    };
  });
  var cd = global.document.getElementById('nsCardio');
  if (cd) cd.onclick = function () { if (global.buzz) global.buzz(); if (global.cardioSheet) global.cardioSheet(); };
  var nb = global.document.getElementById('nsBuild');
  if (nb) nb.onclick = function () {
    if (global.buzz) global.buzz();
    global.closeSheet();
    global.show('home');
    setTimeout(function () { openFold('fRoutines'); scrollTo('routinesBox'); }, 220);
  };
}

/* ---------- search ---------- */
/* Workouts for the second section: Store.workouts() already carries the saved title, date and note;
 * the canonical sessions only add the exercise names (the workouts list leaves them out). */
function loadSessions() {
  if (sessionsP) return sessionsP;
  var ws = (global.Store && global.Store.workouts ? global.Store.workouts() : Promise.resolve([]));
  var ss = (global.Store && global.Store.sessions ? global.Store.sessions() : Promise.resolve([]));
  sessionsP = Promise.all([ws, ss]).then(function (v) {
    var names = {};
    (Array.isArray(v[1]) ? v[1] : []).forEach(function (s) {
      if (s && s.id && s.exercises) names[s.id] = Array.isArray(s.exercises) ? s.exercises : Object.keys(s.exercises);
    });
    return (Array.isArray(v[0]) ? v[0] : []).map(function (w) {
      return {id: w.id, title: w.title, date_str: w.date_str, start: w.start, note: w.note, exercises: names[w.id] || [], source: 'device'};
    });
  }, function () { return []; });
  return sessionsP;
}
function remember(id) {
  if (!global.Store || !id) return;
  global.Store.get(RECENT_KEY).then(function (v) {
    var list = (Array.isArray(v) ? v : []).filter(function (x) { return x !== id; });
    list.unshift(id);
    return global.Store.set(RECENT_KEY, list.slice(0, RECENT_MAX));
  }).catch(function () {});
}
function recentIds(cb) {
  if (!global.Store) { cb([]); return; }
  global.Store.get(RECENT_KEY).then(function (v) { cb((Array.isArray(v) ? v : []).filter(byId).slice(0, RECENT_MAX)); },
    function () { cb([]); });
}
var IC = {
  home: '<path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  progress: '<path d="M4 19V9"/><path d="M9.5 19V5"/><path d="M15 19v-7"/><path d="M20.5 19V8"/>',
  friends: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c.4-3.2 2.6-5 5.5-5s5.1 1.8 5.5 5"/><path d="M15.5 5.2a3 3 0 0 1 0 5.6"/><path d="M17.5 15.2c2 .6 3.1 2.3 3.4 4.8"/>',
  me: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20.5c.5-4 3.4-6.3 7.5-6.3s7 2.3 7.5 6.3"/>',
  start: '<path d="M8 5.5v13l10-6.5z"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .9-1 1.6v.4"/><path d="M12 17h.01"/>'
};
function iconFor(e) {
  var key = e.tab === 'start' ? 'start' : e.tab === 'progress' ? 'progress' : e.tab === 'friends' ? 'friends' : e.tab === 'me' ? 'me' : 'home';
  if (e.id === 'settings' || e.id === 'theme' || e.id === 'scene' || e.id === 'hair' || e.id === 'sex' || e.id === 'estgoal' || e.id === 'rest') key = 'gear';
  if (e.id === 'help' || e.id === 'estimates') key = 'help';
  return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (IC[key] || IC.home) + '</svg>';
}
function row(e, q) {
  var tab = TAB_KEY_OF[e.tab] ? T(TAB_KEY_OF[e.tab]) : '';
  return '<button class="nres" type="button" data-nav-id="' + esc(e.id) + '">' +
    '<span class="nri" aria-hidden="true">' + iconFor(e) + '</span>' +
    '<span class="nrt"><b>' + hl(e.title, q) + '</b><small>' + esc(tab) + '</small></span>' +
    '<span class="nchev" aria-hidden="true">›</span></button>';
}
function workoutRow(s, q) {
  var d = s.date || s.date_str || '';
  var hit = s.hit || {};
  var hint = hit.field === 'exercise' ? T('navx.matched', {name: global.I18n ? global.I18n.exName(hit.text) : hit.text})
    : hit.field === 'notes' ? T('navx.inNote') : '';
  return '<button class="nres nres-w" type="button" data-nav-wid="' + esc(s.id || '') + '">' +
    '<span class="nri" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6"/><path d="M7 7v10"/><path d="M17 7v10"/><path d="M20 9v6"/><path d="M7 12h10"/></svg></span>' +
    '<span class="nrt"><b>' + hl(s.title || T('navx.workout'), q) + '</b><small>' + esc(d) + (hint ? ' · ' + esc(hint) : '') + '</small></span>' +
    '<span class="nchev" aria-hidden="true">›</span></button>';
}
function paint(html) {
  if (!resEl) return;
  resEl.innerHTML = html;
  var rows = resEl.querySelectorAll('.nres');
  Array.prototype.forEach.call(rows, function (b, i) {
    b.style.animationDelay = (i * 20) + 'ms';
  });
}
function noFeatures(q) {
  return '<div class="nsect"><span>' + TH('navx.features') + '</span></div><p class="nempty">' + TH('navx.noMatch', {q: q}) + '</p>';
}
function render(q) {
  q = String(q == null ? '' : q).replace(/\s+/g, ' ').trim();
  var my = ++tok;
  if (!q) {
    resEl.innerHTML = '<div class="nskel skel" style="height:54px"></div>';
    recentIds(function (ids) {
      if (my !== tok) return;
      var recent = ids.map(function (id) { var e = byId(id); return e ? row(e, '') : ''; }).join('');
      var pop = POPULAR.filter(function (id) { return ids.indexOf(id) < 0; }).slice(0, 6)
        .map(function (id) { return row(byId(id), ''); }).join('');
      paint((recent ? '<div class="nsect"><span>' + TH('navx.recent') + '</span></div>' + recent : '') +
        '<div class="nsect"><span>' + TH('navx.popular') + '</span></div>' + pop);
    });
    return;
  }
  var hits = match(REG, q, FEATURE_MAX);
  var head = '<div class="nsect"><span>' + TH('navx.features') + '</span>' + (hits.length ? '<i>' + hits.length + '</i>' : '') + '</div>';
  var html = hits.length ? head + hits.map(function (h) { return row(h.entry, q); }).join('') : noFeatures(q);
  loadSessions().then(function (sessions) {
    if (my !== tok) return;
    var found = (global.GymCore && global.GymCore.search) ? global.GymCore.search(sessions, q, {max: WORKOUT_MAX}) : [];
    if (found.length) {
      html += '<div class="nsect"><span>' + TH('navx.workouts') + '</span><i>' + found.length + '</i></div>' +
        found.map(function (s) { return workoutRow(s, q); }).join('');
    }
    paint(html);
  });
}
function openSearch() {
  if (!dlg) return;
  sessionsP = null;
  tok++;
  if (qEl) qEl.value = '';
  render('');
  if (dlg.showModal) { try { dlg.showModal(); } catch (e) {} } else dlg.setAttribute('open', '');
  setTimeout(function () { if (qEl) qEl.focus(); }, 40);
}
function closeSearch() {
  if (!dlg) return;
  if (dlg.close) { try { dlg.close(); } catch (e) {} } else dlg.removeAttribute('open');
}
function go(entry) {
  if (!entry) return;
  closeSearch();
  remember(entry.id);
  if (entry.tab === 'friends' && global.cur !== 'friends') {
    global.show('friends');
    if (global.Social) global.Social.renderHome();
  } else if (entry.tab === 'home' && global.cur !== 'home') {
    global.show('home');
    if (global.render) global.render();
  }
  if (isTab(entry.tab)) push(entry.tab);
  if (entry.open) entry.open();
}

/* ---------- fold-away lists on Home ---------- */
function openFold(id) {
  var b = el(id);
  if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
}

/* ---------- init ---------- */
function bindSearch() {
  global.document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.navsearch, #railSearch') : null;
    if (!b) return;
    if (global.buzz) global.buzz();
    openSearch();
  });
}
function init() {
  if (!global.document) return;
  bar = el('tabbar'); pill = el('navPill'); strip = el('liveStrip');
  dlg = el('navSearchDlg'); qEl = el('navQ'); resEl = el('navResults');
  var cur = global.cur || 'home';
  CUR = TAB_OF[cur] || 'home';
  setActive(CUR);
  bindSearch();

  Array.prototype.forEach.call(bar.querySelectorAll('.tab[data-tab]'), function (b) {
    b.onclick = function () {
      if (global.buzz) global.buzz();
      tab(b.getAttribute('data-tab'));
    };
  });
  var st = el('tabStart');
  if (st) st.onclick = function () {
    if (global.buzz) global.buzz();
    if (LIVE && !LIVE.finished) { global.show('work'); if (global.render) global.render(); }
    else startSheet();
  };
  var res = el('lsResume');
  if (res) res.onclick = function () { if (global.buzz) global.buzz(); global.show('work'); if (global.render) global.render(); };
  if (qEl) qEl.oninput = function () { render(this.value); };
  var close = el('navClose'); if (close) close.onclick = function () { if (global.buzz) global.buzz(); closeSearch(); };
  if (dlg) dlg.addEventListener('click', function (e) { if (e.target === dlg) closeSearch(); });
  if (resEl) resEl.onclick = function (e) {
    var t = e.target;
    var nb = t.closest ? t.closest('[data-nav-id]') : null;
    if (nb) { if (global.buzz) global.buzz(); go(byId(nb.getAttribute('data-nav-id'))); return; }
    var wb = t.closest ? t.closest('[data-nav-wid]') : null;
    if (wb) {
      if (global.buzz) global.buzz();
      var id = wb.getAttribute('data-nav-wid');
      closeSearch();
      if (id && global.workoutEditor) global.workoutEditor(id);
    }
  };

  var onSize = function () {
    if (!bar) return;
    bar.classList.toggle('rail', global.innerWidth >= 600);
    movePill();
  };
  global.addEventListener('resize', onSize);
  onSize();
  global.addEventListener('scroll', function (e) {
    var s = e.target;
    if (s && s.classList && s.classList.contains('screen') && s.classList.contains('on')) {
      s.classList.toggle('scrolled', s.scrollTop > 18);
    }
  }, true);

  try { global.history.replaceState({tab: CUR}, '', global.location.pathname + global.location.search + global.location.hash); } catch (e) {}
  global.addEventListener('popstate', function (e) {
    var id = e.state && e.state.tab;
    if (isTab(id)) tab(id, {push: false});
    else if (!IMMERSIVE[CUR] && !(global.live && !global.live.finished)) tab('home', {push: false});
  });

  /* remember the last tab, but let the first render land on Home */
  if (global.Store) {
    global.Store.get(TAB_KEY).then(function (v) {
      if (!isTab(v) || v === 'home' || SCREEN[v] === global.cur) return;
      if (global.live) return;                       // a workout owns the screen
      setTimeout(function () { if (!global.live && global.cur === 'home') tab(v, {push: false}); }, 350);
    }, function () {});
  }
  syncLive(global.live);
}

global.Nav = {
  TABS: TABS, REG: REG, init: init, onShow: onShow, tab: tab, transition: transition,
  syncLive: syncLive, openSearch: openSearch, closeSearch: closeSearch, startSheet: startSheet,
  match: match, hl: hl, popular: POPULAR, _byId: byId, _movePill: movePill,
  /* test hooks */
  _setTab: function (id) { CUR = id; setActive(id); }
};
})(typeof window !== 'undefined' ? window : this);
