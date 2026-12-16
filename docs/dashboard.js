/* Sollevo — public read-only dashboard.
 *
 * A desktop-first view of the stats a person already shares with friends from the app.
 * It uses the same gym-social accounts and the same /api/users/<id> snapshot the app's
 * friend profile uses. Nothing here logs or edits a workout.
 *
 * Sign-in: open this page from the app (Friends -> Open web dashboard) which passes a
 * #social-login=<token> link. The token is the same one the app stores; it is kept in
 * localStorage under the app's own key so the two share a login on the same browser.
 */
(function () {
'use strict';

var API = String(window.GYM_SOCIAL_API || '').replace(/\/+$/, '');
var ORIGIN = API.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
var TOKEN_KEY = 'gymSocialToken';          // same key the app uses (see gymstore.js)
var TIER_COL = ['#5b7a99', '#3ea8ff', '#3ee08f', '#d7ff3e', '#ffb020'];
var GROUP_COL = { push: 'var(--push)', pull: 'var(--pull)', legs: 'var(--legs)', core: 'var(--core)' };

var state = { token: null, me: null, friends: [], cache: {}, who: null, mweek: 0 };

/* ---------------------------------------------------------------- helpers */
function $(id) { return document.getElementById(id); }
function T(k, v) { return window.I18n ? I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? I18n.h(k, v) : k; }
function lang() { return window.I18n ? I18n.lang() : 'en'; }
function loc() { return window.I18n ? I18n.locale() : 'en-GB'; }
function fnum(v, d) {
  if (!window.I18n || lang() === 'en') return Number(v).toFixed(d);
  try { return Number(v).toLocaleString(loc(), { minimumFractionDigits: d, maximumFractionDigits: d }); }
  catch (e) { return Number(v).toFixed(d); }
}
function ntxt(v) {
  if (!window.I18n || lang() === 'en') return String(v);
  return I18n.num(v, { maximumFractionDigits: 1 });
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function media(p) { return p ? ORIGIN + p : ''; }
function initials(name) {
  return String(name || '?').split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase();
}
function n(v, d) { var x = parseFloat(v); return isFinite(x) ? x : (d || 0); }
function fmt(v) { return Math.round(v).toLocaleString(loc()); }
/* Weights arrive in kg (the app always stores kg). The kg / lb switch in the top bar only changes what is
 * shown; it is kept in this browser. First visit: US English starts in lb, everyone else in kg. */
var UNIT_KEY = 'gcDashUnits';
var unit = (function () {
  var u = null; try { u = localStorage.getItem(UNIT_KEY); } catch (e) {}
  return u === 'lb' || u === 'kg' ? u : (/^en-US$/i.test(navigator.language || '') ? 'lb' : 'kg');
})();
function cw(w) { return unit === 'lb' ? n(w) / 0.45359237 : n(w); }   // kg -> shown unit, unrounded
function big(v) {
  v = Math.round(v);
  return v >= 1e6 ? (Math.round(v / 1e5) / 10) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : fmt(v);
}
function parseD(s) { return new Date(String(s || '') + 'T12:00:00'); }
function dstr(d) {
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function today() { return dstr(new Date()); }
function addDays(s, days) { var d = parseD(s); d.setDate(d.getDate() + days); return dstr(d); }
function monday(s) { var d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dstr(d); }
function niceDate(s, short) {
  var d = parseD(s);
  if (short) return d.toLocaleDateString(loc(), { day: 'numeric', month: 'short' });
  return d.toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' });
}
function prettyMuscle(k) {
  var en = String(k || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); })
    .replace(/\bDelts\b/, 'Delts').replace(/\bAbs\b/, 'Abs');
  if (lang() !== 'en' && window.I18n) return I18n.tOr('muscle.' + String(k || ''), en);
  return en;
}
function tierName(t) {
  t = t || 'Untrained';
  if (lang() === 'en' || !window.I18n) return t;
  if (t === 'Untrained') return T('lv.untrained');
  return I18n.tOr('level.' + String(t).toLowerCase(), t);
}
function tierColor(i) { return TIER_COL[i == null || i < 0 ? 0 : Math.min(4, i)]; }

/* ---------------------------------------------------------------- auth + api */
function setToken(t) { try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
function clearToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
function readToken() {
  var m = location.hash.match(/social-login=([A-Za-z0-9_-]{20,80})/);
  if (m) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    setToken(m[1]);
    return m[1];
  }
  var raw = null;
  try { raw = localStorage.getItem(TOKEN_KEY); } catch (e) {}
  if (!raw) return null;
  try { var j = JSON.parse(raw); if (typeof j === 'string') return j; } catch (e) {}
  return /^[A-Za-z0-9_-]{20,80}$/.test(raw) ? raw : null;
}
function netFail() { var e = new Error(T('dash.netHelp')); e.net = true; throw e; }
function api(path) {
  return fetch(API + path, { headers: { Authorization: 'Bearer ' + state.token } }).then(readJson, netFail);
}
function apiPublic(path, body) {
  return fetch(API + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
  }).then(readJson, netFail);
}
function readJson(r) {
  return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; }).then(function (j) {
    if (!r.ok || j.ok === false) {
      var err = new Error(j.error || ('HTTP ' + r.status));
      err.status = r.status;
      throw err;
    }
    return j;
  }, function () { throw new Error(T('dash.noConn')); });
}

/* ---------------------------------------------------------------- boot */
function boot() {
  loadTheme();   // before readToken(), which clears the link's #hash
  if (!API) {
    $('app').innerHTML = unavailableView();
    return;
  }
  state.token = readToken();
  if (!state.token) return render();
  bootFromToken();
}
function bootFromToken() {
  $('app').innerHTML = '<div class="empty">' + T('dash.loading') + '</div>';
  api('/api/me').then(function (j) {
    state.me = j.me;
    return api('/api/friends');
  }).then(function (j) {
    state.friends = (j.friends || []).filter(function (f) { return f.id !== state.me.id; });
    return loadProfiles();
  }).then(function () {
    if (!state.who) state.who = state.me.id;
    render();
  }).catch(function (err) {
    if (err.status === 401) {
      clearToken(); state.token = null; state.me = null; state.cache = {};
      render();
      var e = $('siErr');
      if (e) e.textContent = T('dash.expired');
      return;
    }
    $('app').innerHTML = '<div class="empty">' + (err.net ? '' : T('dash.cantReach') + '<br><br>') +
      esc(err.message) + '</div>';
  });
}
function loadProfiles() {
  var ids = [state.me.id].concat(state.friends.map(function (f) { return f.id; }));
  return Promise.all(ids.map(function (id) {
    return api('/api/users/' + id).then(function (j) {
      state.cache[id] = j;
    }, function (err) {
      state.cache[id] = { user: { id: id, name: T('dash.private') }, error: err.message };
    });
  }));
}

/* ---------------------------------------------------------------- period + stats */
function workoutsOf(prof) {
  var p = prof && prof.progress;
  return (p && p.stats && p.stats.workouts) || [];
}
function daysOf(prof) {
  if (prof && prof.days && prof.days.length) return prof.days;
  var out = [];
  var seen = {};
  workoutsOf(prof).forEach(function (w) {
    if (w.date && !seen[w.date]) {
      seen[w.date] = 1;
      out.push({ d: w.date, t: w.title, m: w.minutes, v: w.volume, s: w.sets });
    }
  });
  return out;
}
/* ---------------------------------------------------------------- charts */
/** 26-week training calendar with month + weekday labels. */
function heatmap(dayMap, cut) {
  var weeks = 26, end = new Date(); end.setHours(12, 0, 0, 0);
  end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));     // end on Sunday
  var start = new Date(end); start.setDate(start.getDate() - (weeks * 7 - 1));
  var MONTHS = lang() === 'it' ? ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic']
    : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var cols = '', labels = [], prevM = -1, startW = 0;
  for (var w = 0; w < weeks; w++) {
    var wd = new Date(start); wd.setDate(start.getDate() + w * 7);
    var m = wd.getMonth();
    if (m !== prevM) {
      if (prevM >= 0) labels.push({ name: MONTHS[prevM], span: w - startW });
      prevM = m; startW = w;
    }
    var col = '';
    for (var d = 0; d < 7; d++) {
      var day = new Date(wd); day.setDate(wd.getDate() + d);
      var key = dstr(day), sets = dayMap[key] || 0, style = '';
      if (!cut || (key >= cut && sets > 0)) style = sets > 0 ? 'background:rgba(var(--volt-rgb),' + Math.min(.9, .2 + sets / 22).toFixed(2) + ')' : '';
      else if (key < cut) style = 'opacity:.3';
      col += '<i style="' + style + '" title="' + esc(key + (sets ? ' · ' + T('dash.setsTitle', { n: sets }) : '')) + '"></i>';
    }
    cols += '<div class="calw">' + col + '</div>';
  }
  labels.push({ name: MONTHS[prevM], span: weeks - startW });
  var months = labels.map(function (l) {
    return '<span style="width:calc((var(--cell) + 2px) * ' + l.span + ')">' + l.name + '</span>';
  }).join('');
  var DAYS = lang() === 'it' ? ['L', 'M', 'M', 'G', 'V', 'S', 'D'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  var days = DAYS.map(function (x) { return '<span>' + x + '</span>'; }).join('');
  return '<div class="calwrap"><div class="calm">' + months + '</div><div class="cald">' + days + '</div><div class="cal">' + cols + '</div></div>';
}

/* ---------------------------------------------------------------- render: shell */
function render() {
  var app = $('app');
  if (!state.token || !state.me) { app.innerHTML = signinView(); wireSignin(); return; }
  var j = state.cache[state.who];
  app.innerHTML = topBar() + '<div class="wrap">' + (j ? dashboardView(j) : '<div class="empty">' + T('dash.loadingShort') + '</div>') + footer() + '</div>';
  wire();
}
/* ---------------------------------------------------------------- themes (same palettes as the app) */
var THEMES = [['volt', 'Volt', '#d7ff3e'], ['midnight', 'Midnight', '#63d7ff'], ['ember', 'Ember', '#ff9d5c'],
  ['violet', 'Violet', '#a98bff'], ['bloom', 'Bloom', '#e879f9'], ['aurora', 'Aurora', '#ff8a4c']];
var THEME_KEY = 'gcDashTheme';
function hexOk(h) { return /^[0-9a-f]{6}$/i.test(h || '') ? '#' + h.toLowerCase() : null; }
/** Theme from the app link (#...&theme=ember&btn=ff00aa&bg=..&card=..), else the last one used in this browser. */
function loadTheme() {
  var t = null, h = location.hash, m = h.match(/[#&]theme=([a-z]+)/);
  if (m) {
    var q = function (k) { var x = h.match(new RegExp('[#&]' + k + '=([0-9a-fA-F]{6})')); return x ? hexOk(x[1]) : null; };
    t = { id: m[1], btn: q('btn'), bg: q('bg'), card: q('card') };
    try { localStorage.setItem(THEME_KEY, JSON.stringify(t)); } catch (e) {}
  } else {
    try { t = JSON.parse(localStorage.getItem(THEME_KEY) || 'null'); } catch (e) {}
  }
  applyTheme(t || { id: 'volt' });
}
function applyTheme(t) {
  var root = document.documentElement, st = root.style;
  var id = THEMES.some(function (x) { return x[0] === t.id; }) ? t.id : 'volt';
  root.setAttribute('data-theme', id);
  ['--volt', '--volt2', '--volt-rgb', '--bg', '--bg2', '--card', '--card2', '--line'].forEach(function (k) { st.removeProperty(k); });
  if (t.btn) {   // the app's custom colours
    var n = parseInt(t.btn.slice(1), 16);
    st.setProperty('--volt', t.btn); st.setProperty('--volt2', t.btn);
    st.setProperty('--volt-rgb', (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255));
  }
  if (t.bg) { st.setProperty('--bg', t.bg); st.setProperty('--bg2', 'color-mix(in srgb,' + t.bg + ',#fff 4%)'); }
  if (t.card) {
    st.setProperty('--card', t.card); st.setProperty('--card2', 'color-mix(in srgb,' + t.card + ',#fff 6%)');
    st.setProperty('--line', 'color-mix(in srgb,' + t.card + ',#fff 12%)');
  }
  state.theme = { id: id, btn: t.btn || null, bg: t.bg || null, card: t.card || null };
}
function themePicker() {
  var cur = state.theme && !state.theme.btn && !state.theme.bg && !state.theme.card ? state.theme.id : '';
  return '<div class="themes" title="' + esc(T('idx.theme')) + '">' + THEMES.map(function (x) {
    var name = window.I18n ? I18n.tOr('idx.theme.' + x[0], x[1]) : x[1];
    return '<button data-theme-id="' + x[0] + '" aria-label="' + esc(T('idx.themeAria', { name: name })) + '" title="' + esc(name) + '" style="background:' + x[2] + '"' +
      (x[0] === cur ? ' class="on"' : '') + '></button>';
  }).join('') + '</div>';
}
function unitPicker() {
  return '<div class="units" role="group" aria-label="' + esc(T('settings.units')) + '">' + ['kg', 'lb'].map(function (u) {
    return '<button data-unit-id="' + u + '"' + (u === unit ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + u + '</button>';
  }).join('') + '</div>';
}
function pickTheme(id) {
  var t = { id: id };
  try { localStorage.setItem(THEME_KEY, JSON.stringify(t)); } catch (e) {}
  applyTheme(t); render();
}
function topBar() {
  var chips = [{ id: state.me.id, name: state.me.name, avatar: state.me.avatar, me: true }]
    .concat(state.friends.map(function (f) { return { id: f.id, name: f.name, avatar: f.avatar }; }));
  return '<div class="top"><div class="wrap"><div class="brand"><span class="dot"></span>Sollevo <small>' + esc(T('dash.word')) + '</small></div>' +
    '<div class="chips">' + chips.map(function (c) {
      var pj = state.cache[c.id], lv = pj && pj.profile && pj.profile.lv;
      return '<button class="chip' + (c.id === state.who ? ' on' : '') + '" data-who="' + esc(c.id) + '">' +
        avatarImg(c, 'av') + '<b>' + esc(c.name) + (c.me ? ' ' + esc(T('dash.you')) : '') + '</b>' + (lv ? '<i>LV ' + lv + '</i>' : '') + '</button>';
    }).join('') + '</div>' + unitPicker() + themePicker() + '</div></div>';
}
function avatarImg(u, cls) {
  if (u && u.avatar) return '<img class="' + cls + '" src="' + esc(media(u.avatar)) + '" alt="">';
  return '<span class="' + cls + '">' + esc(initials(u && u.name)) + '</span>';
}
function langSwitch() {
  var cur = lang();
  return '<span class="lang" role="group" aria-label="' + esc(T('settings.language')) + '">' +
    ['en', 'it'].map(function (id) {
      return '<button type="button" data-setlang="' + id + '" aria-pressed="' + (id === cur ? 'true' : 'false') + '">' +
        (id === 'en' ? 'English' : 'Italiano') + '</button>';
    }).join(' · ') + '</span>';
}
function unavailableView() {
  return '<div class="center"><div class="signin"><h1>' + T('dash.unavailable') + '</h1>' +
    '<p>' + T('dash.noServer') + '</p>' + langSwitch() + '</div></div>';
}
function pickLang(id) {
  if (!window.I18n) return;
  I18n.setLang(id);
  document.documentElement.lang = I18n.lang();
  document.title = T('dash.pageTitle');
  if (!API) { $('app').innerHTML = unavailableView(); return; }
  render();
}
function footer() {
  return '<div class="foot">' + TH('dash.footer') + langSwitch() + '</div>';
}

/* ---------------------------------------------------------------- render: sign in */
function signinView() {
  return '<div class="center"><div class="signin">' +
    '<h1>Sollevo <span style="color:var(--volt)">' + esc(T('dash.word')) + '</span></h1>' +
    '<p>' + T('dash.signin.sub') + '</p>' +
    '<label for="siEmail">' + T('dash.signin.email') + '</label>' +
    '<input class="input" id="siEmail" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com">' +
    '<input class="input" id="siName" placeholder="' + esc(T('dash.signin.namePh')) + '" autocomplete="nickname" style="margin-top:8px">' +
    '<button class="btn" id="siSend">' + T('dash.signin.send') + '</button>' +
    '<div id="siCodeBox" style="display:none"><label for="siCode">' + T('dash.signin.codeLabel') + '</label>' +
    '<input class="input" id="siCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456">' +
    '<button class="btn" id="siVerify">' + T('dash.signin.signIn') + '</button></div>' +
    '<div id="siMsg" class="hint" style="display:none"></div>' +
    '<hr style="border:0;border-top:1px solid var(--line);margin:22px 0">' +
    '<label for="siDev">' + T('dash.signin.devLabel') + '</label>' +
    '<input class="input" id="siDev" placeholder="ABCD-EFGH" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
    '<button class="btn ghost" id="siDevGo">' + T('dash.signin.devGo') + '</button>' +
    '<details style="margin-top:16px"><summary style="cursor:pointer;color:var(--dim);font-size:12.5px">' + T('dash.signin.linkSummary') + '</summary>' +
    '<input class="input" id="siTok" placeholder="…dashboard.html#social-login=…" autocomplete="off" spellcheck="false" style="margin-top:8px">' +
    '<button class="btn ghost" id="siGo">' + T('dash.signin.go') + '</button></details>' +
    '<div class="err" id="siErr"></div>' +
    '<div class="hint">' + TH('dash.signin.hint') + '</div>' +
    langSwitch() +
    '</div></div>';
}
function wireSignin() {
  var busy = false;
  function fail(err) {
    var m = err && err.message || T('dash.err.generic');
    if (err && err.status === 502) m = T('dash.err.noEmail');
    if (err && err.status === 429) m = T('dash.err.tooMany');
    $('siErr').textContent = m;
  }
  function done(j) {
    state.token = j.token; setToken(j.token);
    if (j.me) { state.me = j.me; }
    bootFromToken();
  }
  function emailOf() {
    var v = $('siEmail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { $('siErr').textContent = T('dash.err.email'); return null; }
    return v;
  }
  $('siSend').onclick = function () {
    if (busy) return;
    var email = emailOf(); if (!email) return;
    busy = true; $('siErr').textContent = ''; $('siSend').textContent = T('dash.signin.sending');
    apiPublic('/api/auth/start', { email: email, name: $('siName').value.trim() || undefined }).then(function () {
      $('siCodeBox').style.display = 'block';
      $('siMsg').style.display = 'block';
      $('siMsg').textContent = T('dash.signin.sent', { email: email });
      $('siCode').focus();
    }).catch(fail).then(function () { busy = false; $('siSend').textContent = T('dash.signin.send'); });
  };
  $('siVerify').onclick = function () {
    if (busy) return;
    var email = emailOf(); if (!email) return;
    var code = $('siCode').value.replace(/\D/g, '');
    if (code.length !== 6) { $('siErr').textContent = T('dash.err.code'); return; }
    busy = true; $('siErr').textContent = ''; $('siVerify').textContent = T('dash.signin.signingIn');
    apiPublic('/api/auth/verify', { email: email, code: code, name: $('siName').value.trim() || undefined })
      .then(done).catch(fail).then(function () { busy = false; if ($('siVerify')) $('siVerify').textContent = T('dash.signin.signIn'); });
  };
  $('siDevGo').onclick = function () {
    if (busy) return;
    var code = $('siDev').value.replace(/[^A-Za-z0-9]/g, '');
    if (code.length !== 8) { $('siErr').textContent = T('dash.err.devCode'); return; }
    busy = true; $('siErr').textContent = ''; $('siDevGo').textContent = T('dash.signin.signingIn');
    apiPublic('/api/auth/device/redeem', { code: code }).then(done).catch(fail)
      .then(function () { busy = false; if ($('siDevGo')) $('siDevGo').textContent = T('dash.signin.devGo'); });
  };
  $('siGo').onclick = function () {
    var v = $('siTok').value.trim();
    var m = v.match(/social-login=([A-Za-z0-9_-]{20,80})/);
    var t = m ? m[1] : v;
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(t)) { $('siErr').textContent = T('dash.err.link'); return; }
    state.token = t; setToken(t); $('siErr').textContent = '';
    bootFromToken();
  };
  $('siCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('siVerify').click(); });
}

/* ---------------------------------------------------------------- render: dashboard */
/** One ledger section: label in the left rail, content on the right. */
function section(label, sub, body, control) {
  return '<section class="sec"><div class="rail"><b>' + esc(label) + '</b>' +
    (sub ? '<span>' + esc(sub) + '</span>' : '') + '</div>' +
    '<div class="content">' + (control ? '<div class="sechead">' + control + '</div>' : '') + body + '</div></section>';
}
/** Profile header: photo inside an XP ring, name and facts; the level ruler is the page's signature. */
function hero(j) {
  var prof = j.profile || {}, u = j.user;
  var since = prof.stats && prof.stats.since ? niceDate(prof.stats.since) : (daysOf(prof)[0] ? niceDate(daysOf(prof)[daysOf(prof).length - 1].d) : '—');
  var streak = (prof.week && prof.week.streak_weeks) || (prof.stats && prof.stats.streak_weeks) || 0;
  var workouts = (prof.stats && prof.stats.workouts) || daysOf(prof).length;
  var lv = n(prof.lv), xp = Math.max(0, Math.min(1, n(prof.xp))), pct = (xp * 100).toFixed(1);
  var toLv = T('dash.toLv', { pct: Math.round(xp * 100), lv: lv + 1 });
  return '<div class="hero">' +
    '<div class="hero-id"><div class="ring" style="--p:' + pct + '%" title="' + esc(toLv) + '">' +
      avatarImg(u, 'avatar') + '<span class="ringlv">' + lv + '</span></div>' +
      '<div><h1>' + esc(u.name) + '</h1><div class="facts">' +
        '<span>' + T('dash.since') + ' <b>' + esc(since) + '</b></span>' +
        '<span>' + TH('dash.workoutsFact', { n: fmt(workouts) }) + '</span>' +
        '<span>' + TH('dash.streakFact', { n: fmt(streak) }) + '</span>' +
        (j.updated ? '<span>' + TH('dash.updatedFact', { date: niceDate(dstr(new Date(j.updated))) }) + '</span>' : '') +
      '</div></div></div>' +
    '<div class="level"><div class="lvtop"><span class="lvl">LV ' + lv + '</span><span class="tier">' + esc(tierName(prof.tier)) + '</span></div>' +
      '<div class="ruler"><i class="fill" style="width:' + pct + '%"></i><i class="mark" style="left:' + pct + '%"></i></div>' +
      '<div class="lvfoot"><span>' + esc(toLv) + '</span><span>50</span></div>' +
    '</div></div>';
}
function dashboardView(j) {
  var prof = j.profile, head = hero(j);
  if (!prof) {
    return head + '<div class="notice">' + TH('dash.notShared', { name: j.user.name }) + '</div>';
  }
  if (prof.shared === false) {
    return head + '<div class="notice">' + TH('dash.onlyName', { name: j.user.name }) + '</div>';
  }
  var msub = state.mweek ? T('dash.sec.musclesLast') : T('dash.sec.musclesThis');
  return head + '<div class="sheet">' +
    section(T('dash.sec.body'), T('dash.sec.bodySub'), bodyCard(prof)) +
    section(T('dash.sec.consistency'), T('dash.sec.consistencySub'), consistencyCard(prof)) +
    section(T('dash.sec.muscles'), msub, muscleMapCard(prof), weekSwitch()) +
    section(T('dash.sec.workouts'), T('dash.sec.workoutsSub'), recentCard(prof)) +
    section(T('dash.sec.records'), T('dash.sec.recordsSub'), prCard(prof)) +
    section(T('dash.sec.exercises'), T('dash.sec.exercisesSub'), exerciseCard(prof)) +
  '</div>';
}
/** Current bodyweight big, then the main lifts as multiples of it (estimated 1RM ÷ bodyweight). */
function bodyCard(prof) {
  var b = prof.body || {};
  if (!b.bw && !b.ht && !b.fav) return '<div class="empty">' + T('dash.empty.bw') + '</div>';
  var facts = (b.ht ? '<span>' + TH('dash.height', { v: Math.round(n(b.ht)) }) + '</span>' : '') +
    (b.bw && b.ht ? '<span>' + TH('dash.bmi', { v: fnum(n(b.bw) / Math.pow(n(b.ht) / 100, 2), 1) }) + '</span>' : '') +
    (b.fav ? '<span>' + TH('dash.favourite', { name: shortLift(b.fav) }) + '</span>' : '');
  var main = '<div class="spec-main"><div class="k">' + T('dash.current') + '</div>' +
    (b.bw ? '<div class="huge">' + fnum(cw(b.bw), 1) + '<span>' + unit + '</span></div>' : '<div class="huge">—</div>') +
    (facts ? '<div class="facts2">' + facts + '</div>' : '') + '</div>';
  // one lift per movement: the plain version if logged, else the closest variant
  var lifts = b.bw ? findLifts(prof, [[/^bench press/i, /bench press/i], [/^squat/i, /squat/i], [/^deadlift/i, /deadlift/i],
    [/overhead press|shoulder press/i], [/pull ?up/i]]).filter(function (e, i, a) { return a.indexOf(e) === i; }).slice(0, 4) : [];
  var ratios = lifts.length ? '<div class="spec-grid">' + lifts.map(function (e) {
    var r = n(e.best_e1rm) / n(b.bw);
    return '<div class="spec-cell"><div class="n">' + esc(shortLift(e.name)) + '</div>' +
      '<div class="v">' + fnum(r, 2) + '<span>' + T('dash.bwUnit') + '</span></div>' +
      '<div class="s">' + T('dash.e1rmLine', { w: String(Math.round(cw(e.best_e1rm))), unit: unit }) + '</div>' +
      '<div class="bar"><i style="width:' + Math.min(100, r / 2.5 * 100).toFixed(0) + '%"></i></div></div>';
  }).join('') + '</div>' : '';
  return '<div class="spec">' + main + ratios + '</div>';
}
function consistencyCard(prof) {
  var map = {};
  daysOf(prof).forEach(function (d) { if (d.d) map[d.d] = (map[d.d] || 0) + n(d.s); });
  var wk = prof.week || {}, st = prof.stats || {};
  var stat = function (v, l) { return '<div><b>' + v + '</b><small>' + esc(l) + '</small></div>'; };
  return '<div class="statline">' +
    stat(fmt(wk.workouts || 0), T('dash.stat.thisWeek')) + stat(fmt(wk.streak_weeks || st.streak_weeks || 0), T('dash.stat.weekStreak')) +
    stat(fmt(wk.best_week || 0), T('dash.stat.bestWeek')) + stat(fnum(n(wk.avg_workouts_12w || st.avg_week), 1), T('dash.stat.perWeek12')) +
  '</div>' + heatmap(map, '');
}
function weekSwitch() {
  return '<div class="mini">' + [[0, T('dash.week.this')], [1, T('dash.week.last')]].map(function (o) {
    return '<button data-wk="' + o[0] + '" class="' + (o[0] === state.mweek ? 'on' : '') + '">' + esc(o[1]) + '</button>';
  }).join('') + '</div>';
}
/** Front/back body map (the app's BodyMap) shaded by working sets per muscle for the chosen week. */
function muscleMapCard(prof) {
  var weeks = (prof.progress && prof.progress.prog && prof.progress.prog.weeks) || [];
  var target = addDays(monday(today()), -7 * state.mweek), sets = {};
  weeks.forEach(function (w) { if (w.week === target) sets = w.sets || {}; });
  var keys = Object.keys(sets).filter(function (k) { return n(sets[k]) > 0; }).sort(function (a, b) { return n(sets[b]) - n(sets[a]); });
  var max = Math.max(10, keys.length ? n(sets[keys[0]]) : 0);
  var fig = '';
  if (window.BodyMap) {
    var fills = {};
    Object.keys(BodyMap.FRONT).concat(Object.keys(BodyMap.BACK)).forEach(function (m) {
      var v = n(sets[m]);
      fills[m] = v > 0 ? 'rgba(var(--volt-rgb),' + (0.28 + 0.72 * Math.min(1, v / max)).toFixed(2) + ')' : 'var(--card2)';
    });
    fig = '<div class="fig">' + BodyMap.svg(fills) + '</div>';
  }
  var list = keys.length ? keys.map(function (k) {
    var v = n(sets[k]), pct = Math.max(2, Math.min(100, 100 * v / max));
    return '<div class="mrow"><span class="n">' + esc(prettyMuscle(k)) + '</span><b>' + esc(ntxt(Math.round(v * 2) / 2)) + '</b>' +
      '<span class="bar"><i style="width:' + pct.toFixed(0) + '%"></i></span></div>';
  }).join('') : '<div class="empty">' + (state.mweek ? T('dash.noSetsLast') : T('dash.noSetsThis')) + '</div>';
  return '<div class="mmap">' + fig + '<div class="mlist">' + list + '</div></div>';
}
/** groups: [[preferred regex, fallback regex, ...], ...] -> the first exercise matching each group (in order of preference). */
function findLifts(prof, groups) {
  var ex = (prof.progress && prof.progress.stats && prof.progress.stats.exercises) || [];
  var out = [];
  groups.forEach(function (g) {
    for (var k = 0; k < g.length; k++) {
      for (var i = 0; i < ex.length; i++) if (g[k].test(ex[i].name) && n(ex[i].best_e1rm) > 0) { out.push(ex[i]); return; }
    }
  });
  return out;
}
function shortLift(name) { return String(name).replace(/\s*\(.*?\)\s*/g, ' ').trim(); }
function kgTxt(w) { return ntxt(Math.round(cw(w) * 10) / 10); }
/** Latest workouts as a ledger: date, session, volume, time, sets and the main lifts. */
function recentCard(prof) {
  var ws = (prof.workouts || []).filter(function (w) { return w && w.date; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 8);
  if (!ws.length) return '<div class="empty">' + T('dash.empty.recent') + '</div>';
  return '<div class="wtable">' +
    '<div class="wrow whead"><span>' + T('dash.col.date') + '</span><span>' + T('dash.col.workout') + '</span><span class="r">' + T('dash.col.volume') + '</span><span class="r">' + T('dash.col.time') + '</span><span class="r">' + T('dash.col.sets') + '</span></div>' +
    ws.map(function (w) {
      var day = parseD(w.date).toLocaleDateString(loc(), { weekday: 'short' });
      var lifts = (w.lifts || []).slice(0, 3).map(function (l) {
        return esc(shortLift(l.name)) + ' ' + (n(l.w) ? kgTxt(l.w) + '×' + n(l.r) : T('dash.repsN', { n: String(n(l.r)) }));
      }).join(' · ');
      return '<div class="wrow">' +
        '<div class="wd">' + esc(day) + '<b>' + esc(niceDate(w.date, true)) + '</b></div>' +
        '<div class="wt"><b>' + esc(w.title || T('dash.workout')) + '</b>' +
          (w.prs && w.prs.length ? '<span class="prflag">' + esc(T('dash.prFlag', { n: w.prs.length })) + '</span>' : '') +
          (lifts ? '<div class="wl">' + lifts + '</div>' : '') + '</div>' +
        '<div class="wv">' + (n(w.volume) ? fmt(cw(w.volume)) + '<small>' + unit + '</small>' : '—') + '</div>' +
        '<div class="wm">' + (n(w.minutes) ? Math.round(n(w.minutes)) + ' min' : '—') + '</div>' +
        '<div class="ws">' + (n(w.sets) ? fmt(w.sets) : '—') + '</div>' +
      '</div>';
    }).join('') + '</div>';
}
/** Latest PRs as cards: exercise, the set big (kg × reps), estimated 1RM and RPE. One card per exercise per day. */
function prCard(prof) {
  var all = (prof.progress && prof.progress.stats && prof.progress.stats.prs) || [], by = {}, list = [];
  all.forEach(function (p) {
    var k = p.date + '|' + p.ex, c = by[k];
    if (!c) { c = by[k] = { date: p.date, ex: p.ex, w: p.w, r: p.r, e1rm: n(p.e1rm), rpe: p.rpe, kinds: {} }; list.push(c); }
    c.kinds[p.kind] = 1;
    if (p.kind === 'weight') { c.w = p.w; c.r = p.r; if (p.rpe != null) c.rpe = p.rpe; }
    c.e1rm = Math.max(c.e1rm, n(p.e1rm));
    if (c.rpe == null && p.rpe != null) c.rpe = p.rpe;
  });
  list.sort(function (a, b) { return b.date.localeCompare(a.date); });
  list = list.slice(0, 10);
  if (!list.length) return '<div class="empty">' + T('dash.pr.empty') + '</div>';
  return '<div class="prtable">' + list.map(function (p) {
    var tag = p.kinds.weight && p.kinds.e1rm ? T('dash.pr.both') : p.kinds.weight ? T('dash.pr.heaviest') : T('dash.pr.best');
    return '<div class="prrow">' +
      '<span class="dt">' + esc(niceDate(p.date, true)) + '</span>' +
      '<span class="ex">' + esc(shortLift(p.ex)) + '</span>' +
      '<span class="tag">' + esc(tag) + '</span>' +
      '<span class="set">' + kgTxt(p.w) + '<small>' + unit + '</small> × ' + n(p.r) + '</span>' +
      '<span class="e1">1RM <b>' + Math.round(cw(p.e1rm)) + '</b> ' + unit + '</span>' +
    '</div>';
  }).join('') + '</div>';
}

function exerciseCard(prof) {
  var ex = ((prof.progress && prof.progress.stats && prof.progress.stats.exercises) || []).filter(function (e) { return n(e.best_e1rm) > 0; })
    .sort(function (a, b) { return n(b.best_e1rm) - n(a.best_e1rm); }).slice(0, 14);
  if (!ex.length) return '<div class="empty">' + T('dash.empty.ex') + '</div>';
  return '<div class="tscroll"><table><thead><tr><th>' + T('dash.ex.exercise') + '</th><th class="r">' + T('dash.ex.best') + '</th><th class="r">' + T('dash.ex.heaviest') + '</th><th class="r col-sessions">' + T('dash.ex.sessions') + '</th><th class="r col-last">' + T('dash.ex.last') + '</th></tr></thead><tbody>' +
    ex.map(function (e) {
      return '<tr><td>' + esc(e.name) + '</td><td class="r">' + Math.round(cw(e.best_e1rm)) + ' ' + unit + '</td>' +
        '<td class="r">' + (n(e.heaviest) ? Math.round(cw(e.heaviest)) + ' ' + unit : '—') + '</td>' +
        '<td class="r col-sessions">' + fmt(e.sessions) + '</td>' +
        '<td class="r col-last" style="color:var(--dim)">' + esc(niceDate(e.last_date, true)) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}
/* ---------------------------------------------------------------- wiring */
function wire() {
  Array.prototype.forEach.call(document.querySelectorAll('[data-theme-id]'), function (b) {
    b.onclick = function () { pickTheme(b.getAttribute('data-theme-id')); };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-unit-id]'), function (b) {
    b.onclick = function () {
      unit = b.getAttribute('data-unit-id');
      try { localStorage.setItem(UNIT_KEY, unit); } catch (e) {}
      render();
    };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-who]'), function (b) {
    b.onclick = function () { state.who = b.getAttribute('data-who'); render(); window.scrollTo(0, 0); };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-wk]'), function (b) {
    b.onclick = function () { state.mweek = +b.getAttribute('data-wk'); render(); };
  });
}

/* ---------------------------------------------------------------- go */
document.addEventListener('click', function (e) {
  var b = e.target && e.target.closest ? e.target.closest('[data-setlang]') : null;
  if (!b) return;
  pickLang(b.getAttribute('data-setlang'));
});
boot();
})();
