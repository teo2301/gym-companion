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
function fmt(v) { return Math.round(v).toLocaleString('en-GB'); }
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
  if (short) return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function prettyMuscle(k) {
  return String(k || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); })
    .replace(/\bDelts\b/, 'Delts').replace(/\bAbs\b/, 'Abs');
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
var NET_HELP = 'Can’t reach the friends server. If this device uses Tailscale, Chrome blocks this page from it: ' +
  'tap the icon left of the address bar → Permissions (Site settings) → allow Local network access, then reload.';
function netFail() { var e = new Error(NET_HELP); e.net = true; throw e; }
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
  }, function () { throw new Error('No connection to the friends server'); });
}

/* ---------------------------------------------------------------- boot */
function boot() {
  loadTheme();   // before readToken(), which clears the link's #hash
  if (!API) {
    $('app').innerHTML = '<div class="center"><div class="signin"><h1>Dashboard unavailable</h1>' +
      '<p>This build has no friends server configured.</p></div></div>';
    return;
  }
  state.token = readToken();
  if (!state.token) return render();
  bootFromToken();
}
function bootFromToken() {
  $('app').innerHTML = '<div class="empty">Loading your dashboard…</div>';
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
      if (e) e.textContent = 'That login has expired. Open a fresh link from the app.';
      return;
    }
    $('app').innerHTML = '<div class="empty">' + (err.net ? '' : 'Couldn’t reach the friends server.<br><br>') +
      esc(err.message) + '</div>';
  });
}
function loadProfiles() {
  var ids = [state.me.id].concat(state.friends.map(function (f) { return f.id; }));
  return Promise.all(ids.map(function (id) {
    return api('/api/users/' + id).then(function (j) {
      state.cache[id] = j;
    }, function (err) {
      state.cache[id] = { user: { id: id, name: 'Private' }, error: err.message };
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
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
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
      col += '<i style="' + style + '" title="' + key + (sets ? ' · ' + sets + ' sets' : '') + '"></i>';
    }
    cols += '<div class="calw">' + col + '</div>';
  }
  labels.push({ name: MONTHS[prevM], span: weeks - startW });
  var months = labels.map(function (l) {
    return '<span style="width:calc((var(--cell) + 2px) * ' + l.span + ')">' + l.name + '</span>';
  }).join('');
  var days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (x) { return '<span>' + x + '</span>'; }).join('');
  return '<div class="calwrap"><div class="calm">' + months + '</div><div class="cald">' + days + '</div><div class="cal">' + cols + '</div></div>';
}

/* ---------------------------------------------------------------- render: shell */
function render() {
  var app = $('app');
  if (!state.token || !state.me) { app.innerHTML = signinView(); wireSignin(); return; }
  var j = state.cache[state.who];
  app.innerHTML = topBar() + '<div class="wrap">' + (j ? dashboardView(j) : '<div class="empty">Loading…</div>') + footer() + '</div>';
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
  return '<div class="themes" title="Theme">' + THEMES.map(function (x) {
    return '<button data-theme-id="' + x[0] + '" aria-label="' + x[1] + ' theme" title="' + x[1] + '" style="background:' + x[2] + '"' +
      (x[0] === cur ? ' class="on"' : '') + '></button>';
  }).join('') + '</div>';
}
function unitPicker() {
  return '<div class="units" role="group" aria-label="Weight units">' + ['kg', 'lb'].map(function (u) {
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
  return '<div class="top"><div class="wrap"><div class="brand"><span class="dot"></span>Sollevo <small>Dashboard</small></div>' +
    '<div class="chips">' + chips.map(function (c) {
      var pj = state.cache[c.id], lv = pj && pj.profile && pj.profile.lv;
      return '<button class="chip' + (c.id === state.who ? ' on' : '') + '" data-who="' + esc(c.id) + '">' +
        avatarImg(c, 'av') + '<b>' + esc(c.name) + (c.me ? ' (you)' : '') + '</b>' + (lv ? '<i>LV ' + lv + '</i>' : '') + '</button>';
    }).join('') + '</div>' + unitPicker() + themePicker() + '</div></div>';
}
function avatarImg(u, cls) {
  if (u && u.avatar) return '<img class="' + cls + '" src="' + esc(media(u.avatar)) + '" alt="">';
  return '<span class="' + cls + '">' + esc(initials(u && u.name)) + '</span>';
}
function footer() {
  return '<div class="foot"><b>Read-only.</b> This page shows the stats each person chose to share from the Sollevo app (' +
    'Friends → <i>Share my stats</i>). Workouts, bodyweight history, sleep and heart-rate data are never sent here. ' +
    'Turn sharing off in the app and friends see only your name and level.</div>';
}

/* ---------------------------------------------------------------- render: sign in */
function signinView() {
  return '<div class="center"><div class="signin">' +
    '<h1>Sollevo <span style="color:var(--volt)">Dashboard</span></h1>' +
    '<p>Your training — and your friends’ — in one place. Read-only.</p>' +
    '<label for="siEmail">Email (optional)</label>' +
    '<input class="input" id="siEmail" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com">' +
    '<input class="input" id="siName" placeholder="Display name (only for a new account)" autocomplete="nickname" style="margin-top:8px">' +
    '<button class="btn" id="siSend">Email me a code</button>' +
    '<div id="siCodeBox" style="display:none"><label for="siCode">Code from the email</label>' +
    '<input class="input" id="siCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456">' +
    '<button class="btn" id="siVerify">Sign in</button></div>' +
    '<div id="siMsg" class="hint" style="display:none"></div>' +
    '<hr style="border:0;border-top:1px solid var(--line);margin:22px 0">' +
    '<label for="siDev">Or a device code from the app</label>' +
    '<input class="input" id="siDev" placeholder="ABCD-EFGH" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
    '<button class="btn ghost" id="siDevGo">Sign in with device code</button>' +
    '<details style="margin-top:16px"><summary style="cursor:pointer;color:var(--dim);font-size:12.5px">I have a login link</summary>' +
    '<input class="input" id="siTok" placeholder="…dashboard.html#social-login=…" autocomplete="off" spellcheck="false" style="margin-top:8px">' +
    '<button class="btn ghost" id="siGo">Open dashboard</button></details>' +
    '<div class="err" id="siErr"></div>' +
    '<div class="hint">In the app: <b>Friends → Sign in on another device</b> gives you a device code. ' +
    'New here? Create an account above. Lost your login? Use your <b>recovery key</b> in the app — it keeps your friends and posts.</div>' +
    '</div></div>';
}
function wireSignin() {
  var busy = false;
  function fail(err) {
    var m = err && err.message || 'Something went wrong';
    if (err && err.status === 502) m = 'Email sending isn’t set up yet — use a device code from the app.';
    if (err && err.status === 429) m = 'Too many tries. Wait a few minutes and try again.';
    $('siErr').textContent = m;
  }
  function done(j) {
    state.token = j.token; setToken(j.token);
    if (j.me) { state.me = j.me; }
    bootFromToken();
  }
  function emailOf() {
    var v = $('siEmail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { $('siErr').textContent = 'Enter a valid email address.'; return null; }
    return v;
  }
  $('siSend').onclick = function () {
    if (busy) return;
    var email = emailOf(); if (!email) return;
    busy = true; $('siErr').textContent = ''; $('siSend').textContent = 'Sending…';
    apiPublic('/api/auth/start', { email: email, name: $('siName').value.trim() || undefined }).then(function () {
      $('siCodeBox').style.display = 'block';
      $('siMsg').style.display = 'block';
      $('siMsg').textContent = 'We emailed a 6-digit code to ' + email + '. It expires in 10 minutes.';
      $('siCode').focus();
    }).catch(fail).then(function () { busy = false; $('siSend').textContent = 'Email me a code'; });
  };
  $('siVerify').onclick = function () {
    if (busy) return;
    var email = emailOf(); if (!email) return;
    var code = $('siCode').value.replace(/\D/g, '');
    if (code.length !== 6) { $('siErr').textContent = 'Enter the 6-digit code.'; return; }
    busy = true; $('siErr').textContent = ''; $('siVerify').textContent = 'Signing in…';
    apiPublic('/api/auth/verify', { email: email, code: code, name: $('siName').value.trim() || undefined })
      .then(done).catch(fail).then(function () { busy = false; if ($('siVerify')) $('siVerify').textContent = 'Sign in'; });
  };
  $('siDevGo').onclick = function () {
    if (busy) return;
    var code = $('siDev').value.replace(/[^A-Za-z0-9]/g, '');
    if (code.length !== 8) { $('siErr').textContent = 'Enter the 8-character code from the app.'; return; }
    busy = true; $('siErr').textContent = ''; $('siDevGo').textContent = 'Signing in…';
    apiPublic('/api/auth/device/redeem', { code: code }).then(done).catch(fail)
      .then(function () { busy = false; if ($('siDevGo')) $('siDevGo').textContent = 'Sign in with device code'; });
  };
  $('siGo').onclick = function () {
    var v = $('siTok').value.trim();
    var m = v.match(/social-login=([A-Za-z0-9_-]{20,80})/);
    var t = m ? m[1] : v;
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(t)) { $('siErr').textContent = 'That doesn’t look like a login link.'; return; }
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
  return '<div class="hero">' +
    '<div class="hero-id"><div class="ring" style="--p:' + pct + '%" title="' + Math.round(xp * 100) + '% to LV ' + (lv + 1) + '">' +
      avatarImg(u, 'avatar') + '<span class="ringlv">' + lv + '</span></div>' +
      '<div><h1>' + esc(u.name) + '</h1><div class="facts">' +
        '<span>Since <b>' + esc(since) + '</b></span>' +
        '<span><b>' + fmt(workouts) + '</b> workouts</span>' +
        '<span><b>' + fmt(streak) + '</b>-week streak</span>' +
        (j.updated ? '<span>Updated <b>' + esc(niceDate(dstr(new Date(j.updated)))) + '</b></span>' : '') +
      '</div></div></div>' +
    '<div class="level"><div class="lvtop"><span class="lvl">LV ' + lv + '</span><span class="tier">' + esc(prof.tier || 'Untrained') + '</span></div>' +
      '<div class="ruler"><i class="fill" style="width:' + pct + '%"></i><i class="mark" style="left:' + pct + '%"></i></div>' +
      '<div class="lvfoot"><span>' + Math.round(xp * 100) + '% to LV ' + (lv + 1) + '</span><span>50</span></div>' +
    '</div></div>';
}
function dashboardView(j) {
  var prof = j.profile, head = hero(j);
  if (!prof) {
    return head + '<div class="notice">' + esc(j.user.name) +
      ' hasn’t shared their stats yet. When they turn on <b>Share my stats</b> in the app, their progress appears here.</div>';
  }
  if (prof.shared === false) {
    return head + '<div class="notice"><b>' + esc(j.user.name) +
      '</b> shares only their name and level. The detailed progress stays private.</div>';
  }
  return head + '<div class="sheet">' +
    section('Body', 'Current weight and the main lifts relative to it', bodyCard(prof)) +
    section('Consistency', 'Last 26 weeks. Brighter means more sets.', consistencyCard(prof)) +
    section('Muscles', state.mweek ? 'Working sets last week' : 'Working sets this week', muscleMapCard(prof), weekSwitch()) +
    section('Workouts', 'The most recent shared sessions', recentCard(prof)) +
    section('Records', 'Latest personal bests', prCard(prof)) +
    section('Exercises', 'Best set, estimated 1RM and sessions', exerciseCard(prof)) +
  '</div>';
}
/** Current bodyweight big, then the main lifts as multiples of it (estimated 1RM ÷ bodyweight). */
function bodyCard(prof) {
  var b = prof.body || {};
  if (!b.bw && !b.ht && !b.fav) return '<div class="empty">Bodyweight isn’t shared.</div>';
  var facts = (b.ht ? '<span>Height <b>' + Math.round(n(b.ht)) + ' cm</b></span>' : '') +
    (b.bw && b.ht ? '<span>BMI <b>' + (n(b.bw) / Math.pow(n(b.ht) / 100, 2)).toFixed(1) + '</b></span>' : '') +
    (b.fav ? '<span>Favourite <b>' + esc(shortLift(b.fav)) + '</b></span>' : '');
  var main = '<div class="spec-main"><div class="k">Current</div>' +
    (b.bw ? '<div class="huge">' + cw(b.bw).toFixed(1) + '<span>' + unit + '</span></div>' : '<div class="huge">—</div>') +
    (facts ? '<div class="facts2">' + facts + '</div>' : '') + '</div>';
  // one lift per movement: the plain version if logged, else the closest variant
  var lifts = b.bw ? findLifts(prof, [[/^bench press/i, /bench press/i], [/^squat/i, /squat/i], [/^deadlift/i, /deadlift/i],
    [/overhead press|shoulder press/i], [/pull ?up/i]]).filter(function (e, i, a) { return a.indexOf(e) === i; }).slice(0, 4) : [];
  var ratios = lifts.length ? '<div class="spec-grid">' + lifts.map(function (e) {
    var r = n(e.best_e1rm) / n(b.bw);
    return '<div class="spec-cell"><div class="n">' + esc(shortLift(e.name)) + '</div>' +
      '<div class="v">' + r.toFixed(2) + '<span>× bw</span></div>' +
      '<div class="s">e1RM ' + Math.round(cw(e.best_e1rm)) + ' ' + unit + '</div>' +
      '<div class="bar"><i style="width:' + Math.min(100, r / 2.5 * 100).toFixed(0) + '%"></i></div></div>';
  }).join('') + '</div>' : '';
  return '<div class="spec">' + main + ratios + '</div>';
}
function consistencyCard(prof) {
  var map = {};
  daysOf(prof).forEach(function (d) { if (d.d) map[d.d] = (map[d.d] || 0) + n(d.s); });
  var wk = prof.week || {}, st = prof.stats || {};
  var stat = function (v, l) { return '<div><b>' + v + '</b><small>' + l + '</small></div>'; };
  return '<div class="statline">' +
    stat(fmt(wk.workouts || 0), 'this week') + stat(fmt(wk.streak_weeks || st.streak_weeks || 0), 'week streak') +
    stat(fmt(wk.best_week || 0), 'best week') + stat(n(wk.avg_workouts_12w || st.avg_week).toFixed(1), 'a week (12w)') +
  '</div>' + heatmap(map, '');
}
function weekSwitch() {
  return '<div class="mini">' + [[0, 'This week'], [1, 'Last week']].map(function (o) {
    return '<button data-wk="' + o[0] + '" class="' + (o[0] === state.mweek ? 'on' : '') + '">' + o[1] + '</button>';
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
    return '<div class="mrow"><span class="n">' + esc(prettyMuscle(k)) + '</span><b>' + (Math.round(v * 2) / 2) + '</b>' +
      '<span class="bar"><i style="width:' + pct.toFixed(0) + '%"></i></span></div>';
  }).join('') : '<div class="empty">No sets logged ' + (state.mweek ? 'last week' : 'this week yet') + '.</div>';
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
function kgTxt(w) { return String(Math.round(cw(w) * 10) / 10); }
/** Latest workouts as a ledger: date, session, volume, time, sets and the main lifts. */
function recentCard(prof) {
  var ws = (prof.workouts || []).filter(function (w) { return w && w.date; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 8);
  if (!ws.length) return '<div class="empty">No workouts shared yet.</div>';
  return '<div class="wtable">' +
    '<div class="wrow whead"><span>Date</span><span>Workout</span><span class="r">Volume</span><span class="r">Time</span><span class="r">Sets</span></div>' +
    ws.map(function (w) {
      var day = parseD(w.date).toLocaleDateString('en-GB', { weekday: 'short' });
      var lifts = (w.lifts || []).slice(0, 3).map(function (l) {
        return esc(shortLift(l.name)) + ' ' + (n(l.w) ? kgTxt(l.w) + '×' + n(l.r) : n(l.r) + ' reps');
      }).join(' · ');
      return '<div class="wrow">' +
        '<div class="wd">' + esc(day) + '<b>' + esc(niceDate(w.date, true)) + '</b></div>' +
        '<div class="wt"><b>' + esc(w.title || 'Workout') + '</b>' +
          (w.prs && w.prs.length ? '<span class="prflag">★ ' + w.prs.length + ' PR</span>' : '') +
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
  if (!list.length) return '<div class="empty">No PRs yet — keep pushing.</div>';
  return '<div class="prtable">' + list.map(function (p) {
    var tag = p.kinds.weight && p.kinds.e1rm ? 'Heaviest + best 1RM' : p.kinds.weight ? 'Heaviest' : 'Best 1RM';
    return '<div class="prrow">' +
      '<span class="dt">' + esc(niceDate(p.date, true)) + '</span>' +
      '<span class="ex">' + esc(shortLift(p.ex)) + '</span>' +
      '<span class="tag">' + tag + '</span>' +
      '<span class="set">' + kgTxt(p.w) + '<small>' + unit + '</small> × ' + n(p.r) + '</span>' +
      '<span class="e1">1RM <b>' + Math.round(cw(p.e1rm)) + '</b> ' + unit + '</span>' +
    '</div>';
  }).join('') + '</div>';
}

function exerciseCard(prof) {
  var ex = ((prof.progress && prof.progress.stats && prof.progress.stats.exercises) || []).filter(function (e) { return n(e.best_e1rm) > 0; })
    .sort(function (a, b) { return n(b.best_e1rm) - n(a.best_e1rm); }).slice(0, 14);
  if (!ex.length) return '<div class="empty">No exercise data shared.</div>';
  return '<div class="tscroll"><table><thead><tr><th>Exercise</th><th class="r">Best e1RM</th><th class="r">Heaviest</th><th class="r col-sessions">Sessions</th><th class="r col-last">Last</th></tr></thead><tbody>' +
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
boot();
})();
