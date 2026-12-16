/* Share a routine (phase 2): a link that needs no server, plus adding a routine shared by a friend.
 *
 *   #r=<token>   token = 'z' + base64url(deflate-raw(compact JSON)) when the browser can compress,
 *                else 'j' + base64url(compact JSON)
 *   compact JSON  {"v":1,"n":<routine name>,"e":[<exercise name> | [<exercise name>, <superset letter>], ...]}
 *
 * A routine stores only its name and its exercises with their superset letters (targets and rests come from the
 * engine); nothing personal travels. Everything decoded from a link is untrusted: cleaned, clamped and dropped if
 * unusable. Importing adds the routine to the receiver's routines; exercise names that aren't in their library yet
 * are added as their own custom exercises. Routines sent from Friends profiles are the same shape.
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';

var SITE = 'https://teo2301.github.io/gym-companion/';       // the public app: a link opens in any browser, offline
var MAX_ROUTINES = 20, MAX_EXERCISES = 20, MAX_NAME = 40, MAX_EX = 80;
var MAX_TOKEN = 6000, MAX_JSON = 16384;                      // caps for anything coming from a link (zip bomb guard)
var busy = false;

function T(k, v) { return g.I18n ? g.I18n.t(k, v) : k; }
function TH(k, v) { return g.I18n ? g.I18n.h(k, v) : String(k); }
function exn(n) { return g.I18n && g.I18n.exName ? g.I18n.exName(n) : n; }
function buzz(p) { if (g.buzz) g.buzz(p); }
function toast(m) { if (g.toast) g.toast(m); }
function toastOk(m) { if (g.toastOk) g.toastOk(m); }
function closeSheet() { if (g.closeSheet) g.closeSheet(); }
function sheet(html) { if (g.openSheet) g.openSheet(html); }
function esc(t) { return g.esc ? g.esc(String(t == null ? '' : t)) : String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }

function cleanName(s, max) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max); }
function cleanEx(x) {
  var n = '', ss = '';
  if (typeof x === 'string') n = x;
  else if (x && typeof x === 'object') {
    n = typeof x.n === 'string' ? x.n : (typeof x.name === 'string' ? x.name : '');
    ss = typeof x.ss === 'string' ? x.ss : (typeof x.s === 'string' ? x.s : '');
  } else return null;
  n = cleanName(n, MAX_EX); if (!n) return null;
  ss = ss.trim().toUpperCase(); ss = /^[A-Z]$/.test(ss) ? ss : '';   // a superset group is one letter
  return {name: n, ss: ss};
}
/** Plan routine, template entry list or shared routine -> {name, exercises: [{name, ss}]}; null when unusable. */
function normalize(r) {
  if (!r || typeof r !== 'object') return null;
  var name = cleanName(r.name, MAX_NAME); if (!name) return null;
  var list = Array.isArray(r.exercises) ? r.exercises : [], out = [];
  for (var i = 0; i < list.length && out.length < MAX_EXERCISES; i++) { var e = cleanEx(list[i]); if (e) out.push(e); }
  return out.length ? {name: name, exercises: out} : null;
}
/** A list of routines (friends' shared list from a profile snapshot) -> clean routines, at most 20. */
function normalizeList(list) {
  var out = [], i;
  for (i = 0; Array.isArray(list) && i < list.length && out.length < MAX_ROUTINES; i++) { var n = normalize(list[i]); if (n) out.push(n); }
  return out;
}
/** Compact wire form: short keys keep the link small before compression. */
function pack(routine) {
  var n = normalize(routine); if (!n) return null;
  return {v: 1, n: n.name, e: n.exercises.map(function (e) { return e.ss ? [e.name, e.ss] : e.name; })};
}
function unpack(o) {
  if (!o || typeof o !== 'object' || o.v !== 1) return null;
  var name = cleanName(o.n, MAX_NAME), list = Array.isArray(o.e) ? o.e : [], exs = [];
  if (!name) return null;
  for (var i = 0; i < list.length && exs.length < MAX_EXERCISES; i++) {
    var x = list[i], e = null;
    if (typeof x === 'string') e = cleanEx(x);
    else if (Array.isArray(x) && typeof x[0] === 'string') e = cleanEx({name: x[0], ss: typeof x[1] === 'string' ? x[1] : ''});
    if (e) exs.push(e);
  }
  return exs.length ? {name: name, exercises: exs} : null;
}

/* ---------- base64url + UTF-8 ---------- */
function utf8(s) { return new g.TextEncoder().encode(s); }
function fromUtf8(bytes) { return new g.TextDecoder('utf-8').decode(bytes); }
function b64u(bytes) {
  var s = '', i;
  for (i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return g.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(str) {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  var s = g.atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)), out = new Uint8Array(s.length), i;
  for (i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
/* deflate-raw / inflate through CompressionStream when the engine has it; plain JSON otherwise */
function deflate(bytes) {
  if (typeof g.CompressionStream !== 'function' || typeof g.Response !== 'function') return Promise.resolve(null);
  try {
    var stream = new g.Response(bytes).body.pipeThrough(new g.CompressionStream('deflate-raw'));
    return new g.Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); }, function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}
function inflate(bytes) {
  if (typeof g.DecompressionStream !== 'function' || typeof g.Response !== 'function') return Promise.resolve(null);
  try {
    var reader = new g.Response(bytes).body.pipeThrough(new g.DecompressionStream('deflate-raw')).getReader(), chunks = [], total = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(total), at = 0;
          chunks.forEach(function (c) { out.set(c, at); at += c.length; });
          return out;
        }
        total += r.value.length;
        if (total > MAX_JSON) { try { reader.cancel(); } catch (e) {} return null; }
        chunks.push(r.value);
        return pump();
      });
    }
    return pump().catch(function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}

/** Routine -> token for "#r=<token>". Rejects when the routine is unusable. */
function encode(routine) {
  var p = pack(routine);
  if (!p) return Promise.reject(new Error('bad routine'));
  var bytes = utf8(JSON.stringify(p));
  return deflate(bytes).then(function (z) {
    if (z && z.length + 4 < bytes.length) return 'z' + b64u(z);
    return 'j' + b64u(bytes);
  });
}
/** Token -> Promise<{ok: true, routine} | {ok: false}>; never throws on bad input. */
function decode(token) {
  token = String(token || '');
  if (token.length > MAX_TOKEN || !/^[zj][A-Za-z0-9_-]+$/.test(token)) return Promise.resolve({ok: false});
  var bytes = unb64u(token.slice(1));
  if (!bytes) return Promise.resolve({ok: false});
  var raw = token.charAt(0) === 'z'
    ? inflate(bytes).then(function (b) { return b ? fromUtf8(b) : null; }, function () { return null; })
    : Promise.resolve(fromUtf8(bytes));
  return raw.then(function (txt) {
    if (txt == null) return {ok: false};
    var routine = unpack(JSON.parse(txt));
    return routine ? {ok: true, routine: routine} : {ok: false};
  }).catch(function () { return {ok: false}; });
}
/** Public link to the app with this routine in the hash. */
function link(routine) {
  return encode(routine).then(function (t) { return SITE + '#r=' + t; });
}

/* ---------- saving into the receiver's routines ---------- */
/** "Push" when free, else "Push (2)", "Push (3)"… (keeps the name within 40 chars). */
function uniqueName(name, taken) {
  var have = {}, i, base = cleanName(name, MAX_NAME);
  if (!base) return '';
  for (i = 0; i < (taken || []).length; i++) have[String(taken[i]).toLowerCase()] = 1;
  if (!have[base.toLowerCase()]) return base;
  for (var n = 2; n < 1000; n++) {
    var suffix = ' (' + n + ')', cand = base.slice(0, MAX_NAME - suffix.length).replace(/\s+$/, '') + suffix;
    if (!have[cand.toLowerCase()]) return cand;
  }
  return base;
}
function takenNames(cfg) {
  var out = [], t = cfg && cfg.templates;
  if (Array.isArray(cfg)) cfg.forEach(function (r) { if (r && r.name) out.push(r.name); });
  else if (t && typeof t === 'object') out = Object.keys(t);
  (g.plan && g.plan.routines || []).forEach(function (r) { if (r && r.name && out.indexOf(r.name) < 0) out.push(r.name); });
  return out;
}
function knownExercises() {
  var have = {};
  (g.plan && g.plan.exercises || []).forEach(function (e) { if (e && e.name) have[e.name] = 1; });
  return have;
}
/** The person's routines as shared-routine objects (for the friends profile snapshot). */
function myRoutines() {
  var S = g.Store;
  if (!S || !S.get) return Promise.resolve([]);
  return S.get('routines').then(function (cfg) {
    var out = [], t = cfg && cfg.templates;
    if (Array.isArray(cfg)) cfg.forEach(function (r) { var n = normalize(r); if (n) out.push(n); });
    else if (t && typeof t === 'object') Object.keys(t).sort().forEach(function (k) { var n = normalize({name: k, exercises: t[k]}); if (n) out.push(n); });
    if (!out.length && g.plan && Array.isArray(g.plan.routines)) g.plan.routines.forEach(function (r) { if (r && r.custom) { var n = normalize(r); if (n) out.push(n); } });
    return out.slice(0, MAX_ROUTINES);
  }).catch(function () { return []; });
}
/** Add a (normalized or raw) routine to the receiver's routines. Same name in use -> "Name (2)". Unknown
 *  exercises are added as custom exercises. Resolves {ok, name} or {ok: false}. */
function add(routine) {
  var nr = normalize(routine), S = g.Store;
  if (!nr || !S || !S.routine) return Promise.resolve({ok: false});
  return S.get('routines').then(function (cfg) {
    var name = uniqueName(nr.name, takenNames(cfg)), known = knownExercises();
    var ready = g.plan ? Promise.resolve() : (S.plan ? S.plan().then(function (p) { if (p) { g.plan = g.plan || p; known = knownExercises(); } }, function () {}) : Promise.resolve());
    return ready.then(function () {
      var names = [];
      nr.exercises.forEach(function (e) { if (!known[e.name] && names.indexOf(e.name) < 0) names.push(e.name); });
      return Promise.all(names.map(function (nm) {
        return S.customExercise ? Promise.resolve(S.customExercise(nm)).catch(function () {}) : null;   // once per name
      }));
    }).then(function () {
      return S.routine({name: name, exercises: nr.exercises.map(function (e) { return {name: e.name, ss: e.ss}; })});
    }).then(function (j) { return j && j.ok ? {ok: true, name: name} : {ok: false}; });
  }).catch(function () { return {ok: false}; });
}

/* ---------- screens ---------- */
function routineList(exs) {
  return exs.map(function (e, i) {
    return '<div class="prow"><div><b>' + esc(exn(e.name)) + '</b>' + (e.ss ? ' <span class="ssb">' + esc(e.ss) + '</span>' : '') + '</div>' +
      '<span class="num">' + (i + 1) + '</span></div>';
  }).join('');
}
/** Sheet for a routine that arrived (link or friend): preview, then add it to my routines. */
function openImport(routine) {
  var nr = normalize(routine);
  if (!nr) { toast(T('shr.badLink')); return; }
  sheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('shr.received') + '</h2>' +
    '<p class="sub" style="margin-bottom:8px">' + esc(nr.name) + ' · ' + TH('preview.exercises', {n: nr.exercises.length}) + '</p>' +
    '<div class="bodycard" style="margin-bottom:10px">' + routineList(nr.exercises) + '</div>' +
    '<p class="pgnote" style="margin:0 2px 10px">' + TH('shr.importNote') + '</p>' +
    '<button class="log" id="riAdd">' + TH('shr.addToMine') + '</button>' +
    '<button class="finish" id="riClose" style="margin-top:10px">' + TH('shr.close') + '</button>');
  var doc = g.document, bAdd = doc && doc.getElementById('riAdd'), bClose = doc && doc.getElementById('riClose');
  if (bAdd) bAdd.onclick = function () {
    if (busy) return; busy = true; bAdd.disabled = true; buzz(8);
    add(nr).then(function (res) {
      busy = false;
      if (!res.ok) { bAdd.disabled = false; toast(T('shr.saveFail')); return; }
      buzz([10, 40, 10]); closeSheet();
      toastOk(T('shr.added', {name: res.name}));
      if (g.loadPlan) g.loadPlan();
    });
  };
  if (bClose) bClose.onclick = function () { buzz(); closeSheet(); };
}
function share(routine) {
  var nr = normalize(routine);
  if (!nr) return Promise.resolve(false);
  return link(nr).then(function (url) {
    if (g.navigator && g.navigator.share) {
      try { g.navigator.share({title: T('shr.shareTitle', {name: nr.name}), text: T('shr.shareText', {name: nr.name}), url: url}).catch(function () {}); } catch (e) {}
      return true;
    }
    return copyText(url);
  }).catch(function () { toast(T('shr.shareFail')); return false; });
}
function copyText(url) {
  var nav = g.navigator || {};
  if (nav.clipboard && nav.clipboard.writeText) {
    return nav.clipboard.writeText(url).then(function () { toastOk(T('shr.copied')); return true; }, function () { return fallback(url); });
  }
  return fallback(url);
  function fallback(u) {
    if (typeof g.prompt === 'function') { g.prompt(T('shr.copyManual'), u); return true; }
    toast(T('shr.copied')); return false;
  }
}
/** Add a friend's shared routine straight from their profile: opens the same preview sheet. */
function openFriendRoutine(r) { openImport(r); }

/* ---------- the hash: #r=<token> ---------- */
function tokenFromHash(h) {
  var m = /(?:^|[#&])r=([A-Za-z0-9_-]+)/.exec(String(h || ''));
  return m ? m[1] : null;
}
function stripHashParam() {
  try {
    var h = String(g.location.hash || '').replace(/^#/, ''), parts = h.split('&').filter(function (p) { return p && !/^r=/.test(p); });
    g.history.replaceState(null, '', g.location.pathname + g.location.search + (parts.length ? '#' + parts.join('&') : ''));
  } catch (e) {}
}
/** If the address has #r=<token>, show the routine sheet once (and take the token out of the address). */
function handleHash() {
  var tok = tokenFromHash(g.location && g.location.hash);
  if (!tok) return Promise.resolve(false);
  stripHashParam();
  return decode(tok).then(function (res) {
    if (!res.ok) { toast(T('shr.badLink')); return false; }
    openImport(res.routine);
    return true;
  });
}
/** Called by the page when the plan is loaded: a routine link waits for the app to be ready. */
function settle() { return handleHash(); }
function init() {
  if (g.addEventListener) g.addEventListener('hashchange', function () { handleHash(); });
}

g.RoutineShare = {encode: encode, decode: decode, link: link, share: share, normalize: normalize, normalizeList: normalizeList,
  pack: pack, unpack: unpack, uniqueName: uniqueName, add: add, myRoutines: myRoutines, openImport: openImport,
  openFriendRoutine: openFriendRoutine, handleHash: handleHash, settle: settle, tokenFromHash: tokenFromHash, stripHashParam: stripHashParam};
init();
})(typeof window !== 'undefined' ? window : this);
