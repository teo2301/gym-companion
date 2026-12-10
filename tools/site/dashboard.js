/* Gym Companion — public read-only dashboard.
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
var RANGES = [['1m', '1M', 31], ['3m', '3M', 92], ['6m', '6M', 183], ['1y', '1Y', 366], ['all', 'All', 0]];
var TIER_COL = ['#5b7a99', '#3ea8ff', '#3ee08f', '#d7ff3e', '#ffb020'];
var GROUP_COL = { push: 'var(--push)', pull: 'var(--pull)', legs: 'var(--legs)', core: 'var(--core)' };

var state = { token: null, me: null, friends: [], cache: {}, who: null, range: '3m', metric: 'volume' };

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
function rangeInfo() {
  for (var i = 0; i < RANGES.length; i++) if (RANGES[i][0] === state.range) return RANGES[i];
  return RANGES[1];
}
function cutoff() {
  var r = rangeInfo();
  if (!r[2]) return '0000-00-00';
  return addDays(today(), -r[2]);
}
function prevCutoff() {
  var r = rangeInfo();
  if (!r[2]) return null;
  return addDays(today(), -2 * r[2]);
}
function inRange(date, cut, prev) { return date >= cut && (!prev || date < prev); }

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
function periodStats(prof) {
  var cut = cutoff(), prev = prevCutoff();
  var W = workoutsOf(prof).filter(function (w) { return w.date >= cut; });
  var PW = prev ? workoutsOf(prof).filter(function (w) { return w.date >= prev && w.date < cut; }) : [];
  var weeks = (prof.progress && prof.progress.prog && prof.progress.prog.weeks) || [];
  var inW = weeks.filter(function (w) { return w.week >= cut; });
  var lvNow = weeks.length ? weeks[weeks.length - 1].lv : n(prof.lv);
  var lvThen = inW.length ? inW[0].lv : (weeks.length ? weeks[0].lv : lvNow);
  var prs = ((prof.progress && prof.progress.stats && prof.progress.stats.prs) || []).filter(function (p) { return p.date >= cut; });
  var sum = function (L, k) { return L.reduce(function (a, w) { return a + n(w[k]); }, 0); };
  return {
    cut: cut, prev: prev, W: W, PW: PW, weeks: inW, allWeeks: weeks,
    count: W.length, pcount: PW.length,
    volume: sum(W, 'volume'), sets: sum(W, 'sets'), minutes: sum(W, 'minutes'),
    pvolume: sum(PW, 'volume'), psets: sum(PW, 'sets'), pminutes: sum(PW, 'minutes'),
    prs: prs, lvNow: lvNow, lvThen: lvThen, dlv: lvNow - lvThen,
    first: W.length ? W[0].date : null
  };
}

/* ---------------------------------------------------------------- charts */
function niceMax(v) {
  if (v <= 0) return 1;
  var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
  var f = v / p;
  var m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return m * p;
}
function barChart(items, opts) {
  opts = opts || {};
  var W = 800, H = opts.h || 220, ml = 56, mr = 10, mt = 14, mb = 30;
  var pw = W - ml - mr, ph = H - mt - mb;
  var max = 1;
  items.forEach(function (i) { if (i.v > max) max = i.v; });
  var top = niceMax(max), n = items.length;
  var step = n ? pw / n : 0, bw = Math.max(2, Math.min(48, step * 0.62));
  var g = '';
  for (var t = 0; t <= 4; t++) {
    var y = mt + ph - ph * t / 4;
    g += '<line x1="' + ml + '" x2="' + (W - mr) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(--line)"/>';
    g += '<text x="' + (ml - 9) + '" y="' + (y + 4) + '" text-anchor="end" style="fill:var(--dim2)" font-size="11">' +
      esc(opts.tick ? opts.tick(top * t / 4) : fmt(top * t / 4)) + '</text>';
  }
  items.forEach(function (it, i) {
    var h = ph * (it.v / top), x = ml + step * i + (step - bw) / 2, y = mt + ph - h;
    g += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + Math.max(0, h) + '" rx="3" style="fill:' +
      (i === n - 1 ? 'var(--volt)' : 'rgba(var(--volt-rgb),.42)') + '"><title>' + esc(it.label) + ': ' + esc(opts.tip ? opts.tip(it.v) : fmt(it.v)) + '</title></rect>';
    if (n <= 26 || i % Math.ceil(n / 9) === 0)
      g += '<text x="' + (x + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle" style="fill:var(--dim2)" font-size="10">' + esc(it.short) + '</text>';
  });
  if (!n) g += '<text x="' + (W / 2) + '" y="' + (H / 2) + '" text-anchor="middle" style="fill:var(--dim2)" font-size="13">No workouts in this period</text>';
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>';
}
function lineChart(pts, opts) {
  opts = opts || {};
  var W = 800, H = opts.h || 200, ml = 46, mr = 12, mt = 14, mb = 28;
  var pw = W - ml - mr, ph = H - mt - mb;
  var max = 2, min = 0;
  pts.forEach(function (p) { if (p.y > max) max = p.y; });
  var top = opts.top || niceMax(max), n = pts.length;
  var g = '';
  for (var t = 0; t <= 3; t++) {
    var y = mt + ph - ph * t / 3;
    g += '<line x1="' + ml + '" x2="' + (W - mr) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(--line)"/>';
    g += '<text x="' + (ml - 8) + '" y="' + (y + 4) + '" text-anchor="end" style="fill:var(--dim2)" font-size="11">' + Math.round(top * t / 3) + '</text>';
  }
  if (n > 1) {
    var xy = pts.map(function (p, i) {
      return [ml + (n === 1 ? pw / 2 : pw * i / (n - 1)), mt + ph - ph * (p.y / top)];
    });
    var d = 'M' + xy.map(function (a) { return a[0].toFixed(1) + ' ' + a[1].toFixed(1); }).join(' L');
    g += '<path d="' + d + ' L' + xy[n - 1][0].toFixed(1) + ' ' + (mt + ph) + ' L' + xy[0][0].toFixed(1) + ' ' + (mt + ph) + ' Z" style="fill:rgba(var(--volt-rgb),.08)"/>';
    g += '<path d="' + d + '" fill="none" style="stroke:var(--volt)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
    xy.forEach(function (a, i) {
      g += '<circle cx="' + a[0].toFixed(1) + '" cy="' + a[1].toFixed(1) + '" r="' + (i === n - 1 ? 4 : 2.6) + '" style="fill:' + (i === n - 1 ? 'var(--volt)' : 'var(--bg)') + ';stroke:var(--volt)" stroke-width="1.5"><title>' +
        esc(niceDate(pts[i].x)) + ': LV ' + pts[i].y + '</title></circle>';
    });
    [0, n - 1].forEach(function (i) {
      g += '<text x="' + xy[i][0].toFixed(1) + '" y="' + (H - 7) + '" text-anchor="' + (i ? 'end' : 'start') + '" style="fill:var(--dim2)" font-size="10">' + esc(niceDate(pts[i].x, true)) + '</text>';
    });
  } else {
    g += '<text x="' + (W / 2) + '" y="' + (H / 2) + '" text-anchor="middle" style="fill:var(--dim2)" font-size="13">Not enough weeks yet</text>';
  }
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>';
}
function heatmap(dayMap, cut) {
  var end = new Date(); end.setHours(12, 0, 0, 0);
  end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));     // end on Sunday
  var weeks = 26, total = weeks * 7, start = new Date(end); start.setDate(start.getDate() - (total - 1));
  var cells = '';
  for (var i = 0; i < total; i++) {
    var d = new Date(start); d.setDate(start.getDate() + i);
    var key = dstr(d), sets = dayMap[key] || 0, style = '';
    if (key >= cut && sets > 0) style = 'background:rgba(var(--volt-rgb),' + Math.min(.9, .2 + sets / 22).toFixed(2) + ')';
    else if (key < cut) style = 'opacity:.25';
    cells += '<i style="' + style + '" title="' + key + (sets ? ' · ' + sets + ' sets' : '') + '"></i>';
  }
  return '<div class="cal">' + cells + '</div>';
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
function pickTheme(id) {
  var t = { id: id };
  try { localStorage.setItem(THEME_KEY, JSON.stringify(t)); } catch (e) {}
  applyTheme(t); render();
}
function topBar() {
  var chips = [{ id: state.me.id, name: state.me.name, avatar: state.me.avatar, me: true }]
    .concat(state.friends.map(function (f) { return { id: f.id, name: f.name, avatar: f.avatar }; }));
  return '<div class="top"><div class="wrap"><div class="brand"><span class="dot"></span>GYM COMPANION <small>Dashboard</small></div>' +
    '<div class="chips">' + chips.map(function (c) {
      var pj = state.cache[c.id], lv = pj && pj.profile && pj.profile.lv;
      return '<button class="chip' + (c.id === state.who ? ' on' : '') + '" data-who="' + esc(c.id) + '">' +
        avatarImg(c, 'av') + '<b>' + esc(c.name) + (c.me ? ' (you)' : '') + '</b>' + (lv ? '<i>LV ' + lv + '</i>' : '') + '</button>';
    }).join('') + '</div>' + themePicker() + '</div></div>';
}
function avatarImg(u, cls) {
  if (u && u.avatar) return '<img class="' + cls + '" src="' + esc(media(u.avatar)) + '" alt="">';
  return '<span class="' + cls + '">' + esc(initials(u && u.name)) + '</span>';
}
function footer() {
  return '<div class="foot"><b>Read-only.</b> This page shows the stats each person chose to share from the Gym Companion app (' +
    'Friends → <i>Share my stats</i>). Workouts, bodyweight history, sleep and heart-rate data are never sent here. ' +
    'Turn sharing off in the app and friends see only your name and level.</div>';
}

/* ---------------------------------------------------------------- render: sign in */
function signinView() {
  return '<div class="center"><div class="signin">' +
    '<h1>Gym Companion <span style="color:var(--volt)">Dashboard</span></h1>' +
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
function card(title, sub, body, wide, headExtra) {
  return '<section class="card' + (wide ? ' wide' : '') + '"><div class="head"><div><h3>' + esc(title) + '</h3>' +
    (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div><div class="spacer"></div>' + (headExtra || '') + '</div>' + body + '</section>';
}
function hero(j) {
  var prof = j.profile || {}, u = j.user;
  var since = prof.stats && prof.stats.since ? niceDate(prof.stats.since) : (daysOf(prof)[0] ? niceDate(daysOf(prof)[0].d) : '—');
  var streak = (prof.week && prof.week.streak_weeks) || (prof.stats && prof.stats.streak_weeks) || 0;
  var workouts = (prof.stats && prof.stats.workouts) || daysOf(prof).length;
  return '<div class="hero">' + avatarImg(u, 'avatar') +
    '<div><h1>' + esc(u.name) + '</h1><div class="meta">' +
      '<span>Training since <b>' + esc(since) + '</b></span>' +
      '<span><b>' + fmt(workouts) + '</b> workouts</span>' +
      '<span>🔥 <b>' + fmt(streak) + '</b>-week streak</span>' +
      (j.updated ? '<span>Updated <b>' + esc(niceDate(dstr(new Date(j.updated)))) + '</b></span>' : '') +
    '</div></div>' +
    '<div class="lvbadge"><div class="lv">LV ' + n(prof.lv) + '</div><div class="tier">' + esc(prof.tier || 'Untrained') + '</div></div>' +
  '</div>';
}
function dashboardView(j) {
  var prof = j.profile;
  var head = topOf(j);
  if (!prof) {
    return head + '<div class="notice" style="margin-top:18px">' + esc(j.user.name) +
      ' hasn’t shared their stats yet. When they turn on <b>Share my stats</b> in the app, their progress appears here.</div>';
  }
  if (prof.shared === false) {
    return head + '<div class="notice" style="margin-top:18px"><b>' + esc(j.user.name) +
      '</b> shares only their name and level. The detailed progress stays private.</div>';
  }
  var ps = periodStats(prof);
  var cut = ps.cut;
  var range = rangeInfo();
  var tiles = '<div class="tiles">' +
    tile('Workouts', fmt(ps.count), ps.count ? (Math.round(10 * ps.count / weeksSpan(ps)) / 10) + ' a week' : '—', cmp(ps.count, ps.pcount)) +
    tile('Volume', big(ps.volume) + ' <small>kg</small>', ps.count ? big(ps.volume / ps.count) + ' kg each' : '—', cmp(ps.volume, ps.pvolume)) +
    tile('Sets', fmt(ps.sets), ps.count ? Math.round(ps.sets / ps.count) + ' each' : '—', cmp(ps.sets, ps.psets)) +
    tile('Time', timeLabel(ps.minutes), ps.count && ps.minutes ? Math.round(ps.minutes / ps.count) + ' min each' : '—', cmp(ps.minutes, ps.pminutes)) +
    tile('PRs', fmt(ps.prs.length), ps.prs.length ? 'latest ' + niceDate(ps.prs[ps.prs.length - 1].date, true) : 'keep pushing', '') +
    tile('Level', 'LV ' + ps.lvNow, ps.dlv > 0 ? '▲ ' + ps.dlv + ' this period' : ps.dlv < 0 ? '▼ ' + (-ps.dlv) + ' this period' : 'no change', '') +
  '</div>';

  var bar = '<div class="bar"><div class="seg">' + RANGES.map(function (r) {
    return '<button data-r="' + r[0] + '" class="' + (r[0] === state.range ? 'on' : '') + '">' + r[1] + '</button>';
  }).join('') + '</div><span class="upd">' + esc(range[1] === 'All' ? 'all time' : 'last ' + range[1].toLowerCase()) +
    ' · ' + fmt(ps.count) + ' workouts</span></div>';

  var grid = '<div class="grid">' +
    card('Training per week', metricSub(), trainingChart(ps), true, metricSwitch()) +
    card('Recent workouts', 'Latest sessions, newest first.', recentCard(prof), true) +
    card('Consistency', 'Each square is a day; brighter = more sets.', heatCard(prof, cut)) +
    card('Lifter level', 'Your overall strength level, week by week.', levelCard(ps)) +
    card('Muscles trained', 'Average sets per week in this period. Most people grow best at about 10–20 per muscle.', muscleCard(ps)) +
    card('Training split', 'Share of sets by movement pattern.', splitCard(ps)) +
    card('Strength by muscle', 'Best estimated 1RM per muscle against your bodyweight.', strengthCard(prof)) +
    card('Bodyweight', null, bodyCard(prof)) +
    card('Personal records', ps.prs.length + ' in this period', prCard(ps)) +
    card('Exercises', 'Best set, estimated 1RM and sessions.', exerciseCard(prof), true) +
  '</div>';
  return head + tiles + bar + grid + friendsCard();
}
function topOf(j) { return hero(j); }
function weeksSpan(ps) {
  var r = rangeInfo();
  return r[2] ? Math.max(1, r[2] / 7) : Math.max(1, (new Date() - parseD(ps.first || today())) / 6048e5);
}
function cmp(now, before) {
  if (!rangeInfo()[2]) return '';
  if (before == null || before <= 0) return '<span style="color:var(--dim2)">first period</span>';
  var p = Math.round(100 * (now - before) / before);
  if (!p) return 'same as before';
  return '<b class="' + (p < 0 ? 'dn' : '') + '">' + (p > 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%</b> vs previous';
}
function tile(k, v, d, cmpHtml) {
  return '<div class="tile"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div>' +
    '<div class="d">' + (d ? esc(d) + '. ' : '') + (cmpHtml || '') + '</div></div>';
}
function timeLabel(min) {
  if (!min) return '0 <small>min</small>';
  return min >= 600 ? (Math.round(min / 60) + ' <small>h</small>') : (Math.round(min) + ' <small>min</small>');
}
function metricSub() {
  return { volume: 'Total kg lifted per week.', sets: 'Working sets per week.', workouts: 'Sessions per week.', minutes: 'Training time per week.' }[state.metric];
}
function metricSwitch() {
  var opts = [['volume', 'Volume'], ['sets', 'Sets'], ['workouts', 'Workouts'], ['minutes', 'Time']];
  return '<div class="mini">' + opts.map(function (o) {
    return '<button data-m="' + o[0] + '" class="' + (o[0] === state.metric ? 'on' : '') + '">' + o[1] + '</button>';
  }).join('') + '</div>';
}
function trainingChart(ps) {
  var cut = ps.cut, W = ps.W;
  var r = rangeInfo();
  var monthly = r[0] === 'all' && ps.first && (parseD(today()) - parseD(ps.first)) / 864e5 > 500;
  var by = {}, keys = [];
  W.forEach(function (w) {
    var k = monthly ? w.date.slice(0, 7) : monday(w.date);
    if (!by[k]) { by[k] = { key: k, workouts: 0, sets: 0, volume: 0, minutes: 0 }; keys.push(k); }
    by[k].workouts++; by[k].sets += n(w.sets); by[k].volume += n(w.volume); by[k].minutes += n(w.minutes);
  });
  keys.sort();
  var items = keys.map(function (k, i) {
    var b = by[k], short = monthly ? parseD(k + '-01').toLocaleDateString('en-GB', { month: 'short' })
      : parseD(k).getDate() + ' ' + parseD(k).toLocaleDateString('en-GB', { month: 'short' });
    var label = monthly ? parseD(k + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'Week of ' + niceDate(k);
    return { label: label, short: short, v: b[state.metric], now: i === keys.length - 1 };
  });
  var isCount = state.metric === 'workouts' || state.metric === 'sets';
  return barChart(items, {
    tick: function (v) { return isCount ? String(Math.round(v)) : big(v); },
    tip: function (v) { return isCount ? Math.round(v) + '' : big(v) + (state.metric === 'minutes' ? ' min' : ' kg'); }
  });
}
function heatCard(prof, cut) {
  var map = {};
  daysOf(prof).forEach(function (d) { if (d.d) map[d.d] = (map[d.d] || 0) + n(d.s); });
  return heatmap(map, cut);
}
function levelCard(ps) {
  var pts = (ps.weeks.length ? ps.weeks : ps.allWeeks).map(function (w) { return { x: w.week, y: n(w.lv) }; });
  pts = pts.slice(-60);
  var maxLv = 1;
  pts.forEach(function (p) { if (p.y > maxLv) maxLv = p.y; });
  var top = Math.min(50, Math.max(5, Math.ceil((maxLv + 3) / 5) * 5));
  return lineChart(pts, { top: top }) + '<div class="sub" style="margin-top:8px">Now <b style="color:var(--text)">LV ' + ps.lvNow +
    '</b>' + (ps.dlv > 0 ? ' · <span style="color:var(--ok)">▲ ' + ps.dlv + ' in this period</span>' : '') + '</div>';
}
function muscleCard(ps) {
  var weeks = ps.weeks.length ? ps.weeks : [];
  if (!weeks.length) return '<div class="empty">No weekly data yet.</div>';
  var sum = {}, groups = { push: 0, pull: 0, legs: 0, core: 0 };
  weeks.forEach(function (w) {
    Object.keys(w.sets || {}).forEach(function (k) { sum[k] = (sum[k] || 0) + n(w.sets[k]); });
    Object.keys(groups).forEach(function (g) { groups[g] += n((w.groups || {})[g]); });
  });
  var rows = Object.keys(sum).map(function (k) { return { k: k, v: sum[k] / weeks.length }; })
    .sort(function (a, b) { return b.v - a.v; }).slice(0, 10);
  if (!rows.length) return '<div class="empty">No sets recorded.</div>';
  var max = Math.max(20, rows[0].v);
  return hbars(rows.map(function (r) {
    return { name: prettyMuscle(r.k), v: r.v, max: max, lo: 10, hi: 20, val: r.v.toFixed(1) + '/wk' };
  }));
}
function splitCard(ps) {
  var weeks = ps.weeks;
  if (!weeks.length) return '<div class="empty">No weekly data yet.</div>';
  var g = { push: 0, pull: 0, legs: 0, core: 0 }, total = 0;
  weeks.forEach(function (w) { Object.keys(g).forEach(function (k) { g[k] += n((w.groups || {})[k]); total += 0; }); });
  Object.keys(g).forEach(function (k) { total += g[k]; });
  if (!total) return '<div class="empty">No movement data yet.</div>';
  var names = { push: 'Push', pull: 'Pull', legs: 'Legs', core: 'Core' };
  var segs = '', legend = '';
  Object.keys(g).forEach(function (k) {
    var p = 100 * g[k] / total;
    segs += '<i style="width:' + p.toFixed(1) + '%;background:' + GROUP_COL[k] + '" title="' + names[k] + ' ' + p.toFixed(0) + '%"></i>';
    legend += '<span><b style="background:' + GROUP_COL[k] + '"></b>' + names[k] + ' ' + p.toFixed(0) + '%</span>';
  });
  var top = Object.keys(g).sort(function (a, b) { return g[b] - g[a]; })[0];
  return '<div class="split">' + segs + '</div><div class="legend">' + legend + '</div>' +
    (g[top] / total > .45 ? '<div class="sub" style="margin-top:10px">' + names[top] + ' is ' + Math.round(100 * g[top] / total) + '% of your sets — a little balance would help.</div>' : '');
}
function strengthCard(prof) {
  var mus = (prof.progress && prof.progress.prog && prof.progress.prog.muscles) || {};
  var bw = prof.body && prof.body.bw ? n(prof.body.bw) : 0;
  var rows = Object.keys(mus).filter(function (k) { return n(mus[k].e1rm) > 0; })
    .map(function (k) { return { k: k, e: n(mus[k].e1rm), lvl: mus[k].level, idx: mus[k].level_index, lift: mus[k].lift }; })
    .sort(function (a, b) { return b.e - a.e; }).slice(0, 10);
  if (!rows.length) return '<div class="empty">No strength data shared.</div>';
  var max = rows[0].e;
  return hbars(rows.map(function (r) {
    return {
      name: prettyMuscle(r.k), sub: r.lvl || '', v: r.e, max: max, col: tierColor(r.idx),
      val: Math.round(r.e) + ' kg' + (bw ? ' · ' + (r.e / bw).toFixed(2) + '×' : '')
    };
  })) + (bw ? '' : '<div class="sub" style="margin-top:10px">Bodyweight isn’t shared, so ratios are hidden.</div>');
}
function bodyCard(prof) {
  var b = prof.body || {};
  if (!b.bw && !b.ht && !b.fav) return '<div class="empty">Bodyweight isn’t shared.</div>';
  var html = '';
  if (b.bw) {
    html += '<div class="tile" style="background:none;border:0;padding:0;margin-bottom:14px"><div class="k">Current</div><div class="v">' +
      n(b.bw).toFixed(1) + ' <small>kg</small></div></div>';
    var key = findLifts(prof, [/bench press/i, /squat/i, /deadlift/i]);
    if (key.length) {
      html += '<div class="rows">' + key.map(function (e) {
        return '<div class="row"><span class="n">' + esc(shortLift(e.name)) + '</span><span class="track"><span class="fill" style="width:' +
          Math.min(100, 100 * (n(e.best_e1rm) / n(b.bw)) / 2.5).toFixed(0) + '%"></span></span><span class="val">' +
          (n(e.best_e1rm) / n(b.bw)).toFixed(2) + '×</span></div>';
      }).join('') + '</div><div class="sub" style="margin-top:8px">Estimated 1RM ÷ bodyweight.</div>';
    }
  }
  if (b.ht) html += '<div class="sub" style="margin-top:10px">Height <b style="color:var(--text)">' + Math.round(n(b.ht)) + ' cm</b></div>';
  if (b.fav) html += '<div class="sub" style="margin-top:4px">Favourite lift <b style="color:var(--text)">' + esc(b.fav) + '</b></div>';
  return html;
}
function findLifts(prof, patterns) {
  var ex = (prof.progress && prof.progress.stats && prof.progress.stats.exercises) || [];
  var out = [];
  patterns.forEach(function (re) {
    for (var i = 0; i < ex.length; i++) if (re.test(ex[i].name) && n(ex[i].best_e1rm) > 0) { out.push(ex[i]); break; }
  });
  return out;
}
function shortLift(name) { return String(name).replace(/\s*\(.*?\)\s*/g, ' ').trim(); }
/** Latest workouts from the snapshot (newest first): date, title, time, sets, volume and the main lifts. */
function recentCard(prof) {
  var ws = (prof.workouts || []).filter(function (w) { return w && w.date; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 8);
  if (!ws.length) return '<div class="empty">No workouts shared yet.</div>';
  return '<div class="prs">' + ws.map(function (w) {
    var bits = [];
    if (n(w.minutes)) bits.push(Math.round(n(w.minutes)) + ' min');
    if (n(w.sets)) bits.push(fmt(w.sets) + ' sets');
    if (n(w.volume)) bits.push(fmt(Math.round(n(w.volume))) + ' kg');
    var lifts = (w.lifts || []).slice(0, 4).map(function (l) {
      return esc(l.name) + (n(l.w) ? ' ' + (Math.round(n(l.w) * 10) / 10) + '×' + n(l.r) : '');
    }).join(' · ');
    return '<div class="pr"><span class="dt">' + esc(niceDate(w.date, true)) + '</span><span><b>' + esc(w.title || 'Workout') +
      '</b> · ' + esc(bits.join(' · ')) + (lifts ? '<br><small style="color:var(--dim)">' + lifts + '</small>' : '') +
      '</span>' + ((w.prs && w.prs.length) ? '<span class="tag">' + w.prs.length + ' PR</span>' : '<span></span>') + '</div>';
  }).join('') + '</div>';
}
function prCard(ps) {
  var prs = ps.prs.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 10);
  if (!prs.length) return '<div class="empty">No PRs in this period — yet.</div>';
  return '<div class="prs">' + prs.map(function (p) {
    var detail = p.kind === 'weight' ? Math.round(p.w) + ' kg × ' + p.r : 'e1RM ' + Math.round(p.e1rm) + ' kg';
    return '<div class="pr"><span class="dt">' + esc(niceDate(p.date, true)) + '</span><span><b>' + esc(p.ex) + '</b> · ' +
      esc(detail) + '</span><span class="tag">PR</span></div>';
  }).join('') + '</div>';
}
function exerciseCard(prof) {
  var ex = ((prof.progress && prof.progress.stats && prof.progress.stats.exercises) || []).filter(function (e) { return n(e.best_e1rm) > 0; })
    .sort(function (a, b) { return n(b.best_e1rm) - n(a.best_e1rm); }).slice(0, 14);
  if (!ex.length) return '<div class="empty">No exercise data shared.</div>';
  return '<table><thead><tr><th>Exercise</th><th class="r">Best e1RM</th><th class="r">Heaviest</th><th class="r">Sessions</th><th class="r">Last</th></tr></thead><tbody>' +
    ex.map(function (e) {
      return '<tr><td>' + esc(e.name) + '</td><td class="r">' + Math.round(n(e.best_e1rm)) + ' kg</td>' +
        '<td class="r">' + (n(e.heaviest) ? Math.round(n(e.heaviest)) + ' kg' : '—') + '</td>' +
        '<td class="r">' + fmt(e.sessions) + '</td><td class="r" style="color:var(--dim)">' + esc(niceDate(e.last_date, true)) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function friendsCard() {
  var ids = [state.me.id].concat(state.friends.map(function (f) { return f.id; }));
  if (ids.length < 2) return '';
  var rows = ids.map(function (id) {
    var j = state.cache[id], p = j && j.profile, u = (j && j.user) || { name: '?' };
    var shared = p && p.shared !== false;
    var last7 = 0, w7 = 0, lv = p ? n(p.lv) : 0, streak = 0, avg4 = 0;
    if (shared) {
      var since = addDays(today(), -6);
      (workoutsOf(p)).forEach(function (w) { if (w.date >= since) { last7 += n(w.sets); w7++; } });
      streak = (p.week && p.week.streak_weeks) || 0;
      avg4 = p.week && p.week.avg_workouts_4w != null ? p.week.avg_workouts_4w : 0;
    }
    return '<tr><td><span class="who">' + avatarImg(u, 'av') + '<b>' + esc(u.name) + (id === state.me.id ? ' (you)' : '') + '</b></span></td>' +
      '<td class="r">' + (lv ? 'LV ' + lv : '—') + '</td>' +
      '<td class="r">' + (shared ? last7 + ' sets · ' + w7 + ' workouts' : '<span style="color:var(--dim2)">private</span>') + '</td>' +
      '<td class="r">' + (shared && streak ? streak + 'w' : '—') + '</td>' +
      '<td class="r">' + (shared && avg4 ? avg4 + '/wk' : '—') + '</td>' +
      '<td class="r">' + (id === state.who ? '' : '<button class="go" data-who="' + esc(id) + '">View</button>') + '</td></tr>';
  }).join('');
  return '<div class="grid" style="grid-template-columns:1fr;margin-top:2px">' +
    card('Your circle', 'Last 7 days, straight from each person’s shared snapshot.', '<table><thead><tr><th>Person</th><th class="r">Level</th><th class="r">Last 7 days</th><th class="r">Streak</th><th class="r">4-week avg</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>') +
  '</div>';
}
function hbars(rows) {
  return '<div class="rows">' + rows.map(function (r) {
    var pct = Math.max(1, Math.min(100, 100 * r.v / (r.max || 1)));
    var target = r.lo != null ? '<span class="target" style="left:' + (100 * r.lo / r.max).toFixed(1) + '%;width:' + (100 * (r.hi - r.lo) / r.max).toFixed(1) + '%"></span>' : '';
    return '<div class="row"><span class="n" title="' + esc(r.name) + '">' + esc(r.name) + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</span>' +
      '<span class="track">' + target + '<span class="fill" style="width:' + pct.toFixed(1) + '%' + (r.col ? ';background:' + r.col : '') + '"></span></span>' +
      '<span class="val">' + esc(r.val) + '</span></div>';
  }).join('') + '</div>';
}

/* ---------------------------------------------------------------- wiring */
function wire() {
  Array.prototype.forEach.call(document.querySelectorAll('[data-theme-id]'), function (b) {
    b.onclick = function () { pickTheme(b.getAttribute('data-theme-id')); };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-who]'), function (b) {
    b.onclick = function () { state.who = b.getAttribute('data-who'); render(); window.scrollTo(0, 0); };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-r]'), function (b) {
    b.onclick = function () { state.range = b.getAttribute('data-r'); render(); };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-m]'), function (b) {
    b.onclick = function () { state.metric = b.getAttribute('data-m'); render(); };
  });
}

/* ---------------------------------------------------------------- go */
boot();
})();
