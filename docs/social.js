/* Sollevo social: profiles, friends and a friends-only feed of workout posts with photos.
 * Talks to the gym-social API at window.GYM_SOCIAL_API (set in config.js; no API = feature hidden).
 * The login is a secret token kept via Store (so it is in backups and survives a phone change).
 * Uses the page's helpers (openSheet, closeSheet, esc, toast, toastOk, buzz, Store, prog, live, fmtW).
 */
(function () {
'use strict';
var BASE = String(window.GYM_SOCIAL_API || '').replace(/\/+$/, '');
var ORIGIN = BASE.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
var INVITE_URL = 'https://teo2301.github.io/gym-companion/#friend=';
var token = null, me = null, pendingInvite = null, feedCache = [], shareOn = true, shareRoutines = false, lastSync = 0, lastSig = '', owner = null, lastOwnSig = '', lastOwnAt = 0, lastPhotoAt = 0;
var received = [], receivedAt = 0, myCards = null;   // friends' reactions to my workouts; my recent cards (k + exercise names)
var SNAP_MAX = 900 * 1024;            // the server takes up to 1 MB; trim history before that

function $(id) { return document.getElementById(id); }
function e(t) { return window.esc ? window.esc(t) : String(t).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function enabled() { return !!BASE; }
function media(p) { return p ? ORIGIN + p : ''; }

/* ---------- API */
var inFlight = 0, relinking = false;   // requests still running; set while the owner link waits to reload
/* the current language, so the server's emails come in it (see /api/auth/start and /api/auth/link) */
function langCode() { return window.I18n ? I18n.lang() : 'en'; }
function api(method, path, body, blob) {
  var h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  var opt = {method: method, headers: h};
  if (blob) { h['Content-Type'] = 'image/jpeg'; opt.body = blob; }
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  inFlight++;
  var done = function () { inFlight = Math.max(0, inFlight - 1); };
  return fetch(BASE + path, opt).then(function (r) {
    done();
    return r.json().catch(function () { return {ok: false, error: 'HTTP ' + r.status}; }).then(function (j) {
      if (!r.ok || j.ok === false) {
        var err = new Error(j.error || ('HTTP ' + r.status)); err.status = r.status;
        if (r.status === 401 && token) forget();
        throw err;
      }
      return j;
    });
  }, function () { done(); throw new Error(T('soc.noConn')); });
}
function remember(t, m) {
  if (t) { token = t; Store.set('socialToken', t); }
  if (m) {
    me = m; Store.set('socialMe', m);
    if (m.name) Store.set('userName', m.name);      // the header says "Hi <your Friends name>"
    if (window.updateHello) setTimeout(window.updateHello, 0);
  }
}
function forget() { token = null; me = null; Store.set('socialToken', null); Store.set('socialMe', null); renderHome(); }

/* ---------- images: resize on the phone (the server re-encodes again and strips all metadata) */
function resize(file, max, square) {
  function draw(src, w, h) {
    var sx = 0, sy = 0, sw = w, sh = h;
    if (square) { var s = Math.min(w, h); sx = (w - s) / 2; sy = (h - s) / 2; sw = sh = s; }
    var k = Math.min(1, max / Math.max(sw, sh)), c = document.createElement('canvas');
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    c.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return new Promise(function (res, rej) { c.toBlob(function (b) { b ? res(b) : rej(new Error('could not read photo')); }, 'image/jpeg', 0.86); });
  }
  if (window.createImageBitmap) {
    return createImageBitmap(file, {imageOrientation: 'from-image'}).then(function (bm) { return draw(bm, bm.width, bm.height); })
      .catch(function () { return viaImg(); });
  }
  return viaImg();
  function viaImg() {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); draw(im, im.naturalWidth, im.naturalHeight).then(res, rej); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error(T('soc.photoType'))); };
      im.src = u;
    });
  }
}

/* ---------- small renderers */
function avatar(u, cls) {
  if (u && u.avatar) return '<img class="sav ' + (cls || '') + '" src="' + e(media(u.avatar)) + '" alt="" loading="lazy">';
  var ini = String((u && u.name) || '?').split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase();
  return '<span class="sav ini ' + (cls || '') + '">' + e(ini) + '</span>';
}
function ago(ms) {
  var s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return T('soc.justNow'); if (s < 3600) return T('soc.m', {n: Math.floor(s / 60)}); if (s < 86400) return T('soc.h', {n: Math.floor(s / 3600)});
  if (s < 7 * 86400) return T('soc.d', {n: Math.floor(s / 86400)});
  return new Date(ms).toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {day: 'numeric', month: 'short'});
}
// Friends' data arrives in kg; it is shown in THIS phone's unit (Settings → Units). A posted card's PR lines
// are text, so they read in the unit of whoever posted them.
function U() { var G = window.GymCore; return G && G.unit ? G.unit() : 'kg'; }
function cvv(w) { return U() === 'lb' ? num0(w) / 0.45359237 : num0(w); }
function num0(v) { v = Number(v); return isFinite(v) ? v : 0; }
function kg(w) { var G = window.GymCore; return G && G.wNum ? G.wNum(w) : (Math.round(w * 100) / 100).toString(); }
function volTxt(v) { return Math.round(cvv(v)).toLocaleString() + ' ' + U(); }
function workoutCard(w) {
  if (!w) return '';
  var bits = [w.minutes ? w.minutes + ' min' : '', w.sets ? T('soc.nSets', {n: w.sets}) : '', w.volume ? volTxt(w.volume) : ''].filter(Boolean);
  return '<div class="swk"><div class="swkh"><b>' + e(w.title) + '</b>' + (w.lv ? '<span class="slv">LV ' + w.lv + '</span>' : '') + '</div>' +
    (bits.length ? '<div class="swks">' + e(bits.join(' · ')) + '</div>' : '') +
    (w.lifts || []).map(function (l) { return '<div class="swkl"><span>' + e(EX(l.name)) + '</span><b class="num">' + (l.w ? kg(l.w) + ' ' + U() + ' × ' : '') + l.r + (l.sets > 1 ? ' · ' + e(T('soc.nSets', {n: l.sets})) : '') + '</b></div>'; }).join('') +
    ((w.prs || []).length ? '<div class="sprs">' + w.prs.map(function (p) { return '<span>🏆 ' + e(p) + '</span>'; }).join('') + '</div>' : '') + '</div>';
}
function postHtml(p) {
  return '<div class="spost" data-id="' + e(p.id) + '">' +
    '<div class="sph" data-a="prof" data-u="' + e(p.author.id) + '">' + avatar(p.author) + '<div class="spn"><b>' + e(p.author.name) + '</b><small>' + e(ago(p.created)) + '</small></div>' +
    (p.mine ? '<button class="sdel" data-a="del" aria-label="' + TH('soc.deletePostAria') + '">⋯</button>' : '') + '</div>' +
    (p.caption ? '<p class="scap">' + e(p.caption).replace(/\n/g, '<br>') + '</p>' : '') +
    (p.photo ? '<img class="sphoto" src="' + e(media(p.photo)) + '" alt="' + TH('soc.photoAlt') + '" loading="lazy">' : '') +
    workoutCard(p.workout) +
    '<div class="sact"><button data-a="like" class="' + (p.liked ? 'on' : '') + '">' + (p.liked ? '♥' : '♡') + ' <span>' + p.likes + '</span></button>' +
    '<button data-a="com">💬 <span>' + p.comments + '</span></button></div>' +
    '<div class="scom" hidden></div></div>';
}

/* ---------- styles (kept here so the feature is one file) */
function styles() {
  if ($('socialCss')) return;
  var s = document.createElement('style'); s.id = 'socialCss';
  s.textContent = [
    '.sav{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none;background:var(--card2)}',
    '.sav.ini{display:flex;align-items:center;justify-content:center;font-weight:800;color:var(--volt);font-size:15px}',
    '.sav.big{width:84px;height:84px;font-size:28px}.sav.sm{width:28px;height:28px;font-size:11px}',
    '.shome{background:var(--card);border-radius:20px;padding:16px;margin-bottom:10px}',
    '.shome p{color:var(--dim);margin:4px 0 12px;font-size:14.5px}',
    '.sbtns{display:flex;gap:8px;flex-wrap:wrap}.sbtns button{flex:1;min-width:96px;height:44px;border-radius:14px;background:var(--card2);color:var(--text);font-weight:700;font-size:14.5px}',
    '.sbtns button.pri{background:var(--volt);color:#0c0e12}',
    '.smini{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)}.smini:last-of-type{border:0}',
    '.smini div{flex:1;min-width:0}.smini b{display:block;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.smini small{color:var(--dim);font-size:12.5px}',
    '.smini img.th{width:44px;height:44px;border-radius:10px;object-fit:cover;flex:none}',
    '.spost{background:var(--card);border-radius:20px;padding:14px;margin-bottom:12px}',
    '.sph{display:flex;align-items:center;gap:10px}.spn{flex:1;min-width:0}.spn b{display:block;font-size:15.5px}.spn small{color:var(--dim);font-size:12.5px}',
    '.sdel{width:36px;height:36px;border-radius:10px;color:var(--dim);font-size:20px}',
    '.scap{margin:10px 2px 0;font-size:15.5px;line-height:1.45;overflow-wrap:anywhere}',
    '.sphoto{display:block;width:100%;max-height:560px;object-fit:cover;border-radius:14px;margin-top:10px;background:var(--card2)}',
    '.swk{background:var(--card2);border-radius:14px;padding:12px;margin-top:10px}',
    '.swkh{display:flex;align-items:center;justify-content:space-between;gap:8px}.swkh b{font-size:16px}',
    '.slv{font-size:12px;font-weight:800;color:#0c0e12;background:var(--volt);border-radius:8px;padding:3px 7px}',
    '.swks{color:var(--dim);font-size:13px;margin:2px 0 6px}',
    '.swkl{display:flex;justify-content:space-between;gap:10px;font-size:13.5px;padding:3px 0}.swkl span{color:var(--dim);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.sprs{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.sprs span{font-size:12.5px;background:rgba(255,176,32,.14);color:var(--pr);border-radius:8px;padding:4px 8px}',
    '.sact{display:flex;gap:6px;margin-top:10px}.sact button{height:38px;padding:0 14px;border-radius:12px;background:var(--card2);color:var(--text);font-weight:700;font-size:15px}',
    '.sact button.on{color:var(--hr)}',
    '.scom{margin-top:10px}.scrow{display:flex;gap:8px;align-items:flex-start;margin-bottom:8px}.scrow div{flex:1;min-width:0;background:var(--card2);border-radius:12px;padding:7px 10px;font-size:14px;overflow-wrap:anywhere}',
    '.scrow div b{display:block;font-size:12.5px;color:var(--dim)}.scrow button{color:var(--dim2);font-size:13px;padding:6px}',
    '.scin{display:flex;gap:8px}.scin input{flex:1;margin:0;height:42px}.scin button{flex:none;height:42px;padding:0 14px;border-radius:12px;background:var(--volt);color:#0c0e12;font-weight:700}',
    '.scode{font:800 26px/1 ui-monospace,Menlo,monospace;letter-spacing:.08em;color:var(--volt);text-align:center;background:var(--card);border-radius:16px;padding:16px;margin:6px 0 10px}',
    '.sfr{display:flex;align-items:center;gap:10px;background:var(--card);border-radius:14px;padding:8px 10px;margin-bottom:6px}.sfr b{flex:1}.sfr button{color:var(--dim);font-size:13.5px;padding:8px}',
    '.spick{display:flex;align-items:center;gap:12px;margin:4px 0 12px}.spick label{height:44px;padding:0 16px;border-radius:14px;background:var(--card2);display:flex;align-items:center;font-weight:700;color:var(--volt)}',
    '.spick input{display:none}.sprev{width:84px;height:84px;border-radius:14px;object-fit:cover}',
    '.sfn{cursor:pointer}.sfn small{color:var(--dim);font-weight:600;font-size:12.5px;margin-left:4px}',
    '.sph[data-a=prof]{cursor:pointer}',
    '.pvh{display:flex;align-items:center;gap:14px;margin-bottom:14px}',
    '.pvlv{display:flex;gap:14px;align-items:center;background:var(--card);border-radius:20px;padding:14px}',
    '.pvfig{width:38%;max-width:150px;flex:none}.pvfig svg{width:100%;height:auto;display:block}',
    '.pvlvt{flex:1;min-width:0}.pvlvt small{display:block;color:var(--dim);font-size:12.5px}',
    '.pvnum{display:block;font-size:56px;line-height:1;font-weight:900;color:var(--text)}',
    '.pvbar{height:8px;border-radius:6px;background:var(--card2);margin-top:10px;overflow:hidden}.pvbar i,.pvm i{display:block;height:100%;border-radius:6px}',
    '.pvstats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}.pvstats div{background:var(--card);border-radius:14px;padding:10px 4px;text-align:center}',
    '.pvstats b{display:block;font-size:18px}.pvstats small{color:var(--dim);font-size:11.5px}',
    '.pvm{display:flex;align-items:center;gap:10px;margin-bottom:6px;font-size:13.5px}.pvm span{width:84px;flex:none;color:var(--dim)}',
    '.pvm div{flex:1;height:8px;border-radius:6px;background:var(--card2);overflow:hidden}.pvm small{width:78px;flex:none;text-align:right;color:var(--dim);font-size:12px}',
    '.pvwd{color:var(--dim);font-size:12.5px;margin:10px 4px -4px}',
    '.pvwk{display:block;cursor:pointer;border-radius:14px;-webkit-tap-highlight-color:transparent}.pvwk .swk{transition:transform .12s}.pvwk:active .swk{transform:scale(.98)}',
    '.pvmore{display:block;text-align:right;color:var(--dim);font-size:13px;font-weight:700;padding:8px 4px 0;min-height:28px}',
    '.pvback{min-height:44px;padding:0 4px;color:var(--dim);font-weight:700;font-size:15px}.pvback:active{transform:scale(.97)}',
    '.pwx{background:var(--card);border-radius:14px;padding:10px 12px;margin-top:10px}.pwx>b{display:block;font-size:15.5px;margin-bottom:2px}',
    '.pws{display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:6px 0;border-top:1px solid var(--line)}.pws span{color:var(--dim)}',
    '.prr{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.prb{min-height:44px;padding:0 14px;border-radius:12px;background:var(--card2);color:var(--text);font-weight:700;font-size:14px}',
    '.prb:active{transform:scale(.96)}.prb.on{color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--line)}.prb small{opacity:.75;margin-left:2px}.prb:disabled{opacity:.6}',
    '.prs{margin-top:8px;font-size:13.5px;color:var(--dim);line-height:1.45;overflow-wrap:anywhere}.prs b{color:var(--text);margin-right:4px}.prs small{color:var(--dim2)}',
    '.stog{display:flex;align-items:center;gap:10px;background:var(--card);border-radius:14px;padding:12px;margin-bottom:10px;font-size:15px}.stog input{width:22px;height:22px;accent-color:var(--volt)}'
  ].join('\n');
  document.head.appendChild(s);
}

/* ---------- home card */
/* Text in the language (lang/*.json, soc.*). Server error messages come in English and are shown as they are. */
function T(k, v) { return window.I18n ? I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? I18n.h(k, v) : k; }
function EX(n) { return window.I18n ? I18n.exName(n) : n; }
function LV(l) { return window.I18n && l ? I18n.tOr('level.' + String(l).toLowerCase(), l) : l; }
/* A friend's snapshot names muscles in English ("Front delts"): shown in this phone's language. */
function MUN(n) {
  var M = (window.GymCore && GymCore.MUSCLES) || {}, id = Object.keys(M).filter(function (k) { return M[k] === n; })[0];
  return id && window.mname ? window.mname(id) : n;
}
function renderHome() {
  var box = $('socialBox'), sec = $('socialSec');
  if (!box || !sec) return;
  sec.style.display = enabled() ? '' : 'none';
  renderAccountSecs();
  if (!enabled()) return;
  if (!token) {
    box.innerHTML = '<div class="shome"><b style="font-size:17px">' + TH('soc.train') + '</b><p>' + TH('soc.trainSub') + '</p>' +
      '<div class="sbtns"><button class="pri" id="sJoin">' + TH('soc.join') + '</button></div></div>';
    $('sJoin').onclick = function () { buzz(); joinSheet(); };
    return;
  }
  box.innerHTML = '<div class="shome"><div id="sMini"><p>' + TH('soc.loading') + '</p></div><div class="sbtns" style="margin-top:10px">' +
    '<button class="pri" id="sOpen">' + TH('soc.openFeed') + '</button><button id="sFriends">' + TH('soc.friendsBtn') + '</button></div></div>';
  $('sOpen').onclick = function () { buzz(); feedSheet(); };
  $('sFriends').onclick = function () { buzz(); friendsSheet(); };
  api('GET', '/api/feed').then(function (j) {
    feedCache = j.posts;
    if (!$('sMini')) return;
    $('sMini').innerHTML = j.posts.length ? j.posts.slice(0, 3).map(function (p) {
      return '<div class="smini">' + avatar(p.author, 'sm') + '<div><b>' + e(p.author.name) + ' · ' + e(p.workout ? p.workout.title : (p.caption || T('soc.post'))) + '</b><small>' +
        e(ago(p.created)) + ' · ♥ ' + p.likes + ' · 💬 ' + p.comments + '</small></div>' + (p.photo ? '<img class="th" src="' + e(media(p.photo)) + '" alt="">' : '') + '</div>';
    }).join('') : '<p>' + TH('soc.noPosts') + '</p>';
  }).catch(function (err) { if ($('sMini')) $('sMini').innerHTML = '<p>' + e(err.message) + '</p>'; });
}

/* ---------- join / profile */
function photoPicker(id, label) {
  return '<div class="spick"><label>' + label + '<input type="file" accept="image/*" id="' + id + '"></label><span id="' + id + 'Prev"></span></div>';
}
function wirePicker(id, square, onBlob) {
  $(id).onchange = function () {
    var f = this.files && this.files[0]; if (!f) return;
    resize(f, square ? 512 : 1600, square).then(function (b) {
      onBlob(b);
      var u = URL.createObjectURL(b);
      $(id + 'Prev').innerHTML = '<img class="sprev" src="' + u + '" alt="">';
    }).catch(function (err) { toast(err.message); });
  };
}
function joinSheet() {
  var blob = null;
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('soc.joinTitle') + '</h2>' +
    '<p class="sub" style="margin-bottom:12px">' + TH('soc.joinSub') + '</p>' +
    '<input class="txt" id="sEm" type="email" placeholder="you@example.com" autocomplete="email" autocapitalize="none" spellcheck="false">' +
    '<input class="txt" id="sName" maxlength="30" placeholder="' + TH('soc.namePh') + '" autocomplete="nickname">' +
    photoPicker('sAva', TH('soc.photoOpt')) +
    '<button class="log" id="sEmGo">' + TH('soc.emailCode') + '</button>' +
    '<div id="sEmBox" style="display:none"><input class="txt" id="sEmC" inputmode="numeric" maxlength="6" placeholder="123456" autocomplete="one-time-code">' +
    '<button class="log" id="sEmOk">' + TH('soc.signIn') + '</button></div>' +
    '<button class="finish" id="sHave">' + TH('soc.haveAccount') + '</button>' +
    '<p class="sub" style="text-align:center;font-size:12.5px;margin:10px 2px 0">' +
      '<a href="#" id="sAnon" style="color:var(--volt)">' + TH('soc.noEmail') + '</a> ' + TH('soc.addLater') + '</p>');
  $('sHave').onclick = function () { recoverSheet(); };
  Store.get('userName').then(function (n) { if (n && $('sName') && !$('sName').value) $('sName').value = n; }).catch(function () {});
  wirePicker('sAva', true, function (b) { blob = b; });
  $('sEmGo').onclick = function () {
    var em = $('sEm').value.trim();
    if (!em) { toast(T('soc.enterEmail')); return; }
    this.disabled = true; this.textContent = T('soc.sending');
    api('POST', '/api/auth/start', {email: em, name: $('sName').value.trim() || undefined, lang: langCode()}).then(function () {
      $('sEmBox').style.display = 'block'; toastOk(T('soc.codeSent')); $('sEmC').focus();
    }).catch(function (err) {
      toast(err.status === 502 ? T('soc.noEmailSetup') : err.message);
    }).then(function () {
      if ($('sEmGo')) { $('sEmGo').disabled = false; $('sEmGo').textContent = T('soc.emailCode'); }
    });
  };
  $('sEmOk').onclick = function () {
    var em = $('sEm').value.trim(), c = $('sEmC').value.replace(/\D/g, '');
    if (c.length !== 6) { toast(T('soc.enterCode')); return; }
    this.disabled = true;
    var created = false;
    api('POST', '/api/auth/verify', {email: em, code: c, name: $('sName').value.trim() || undefined}).then(function (j) {
      created = !!j.created;
      remember(j.token, j.me);
      return blob ? api('PUT', '/api/me/avatar', undefined, blob).then(function (k) { remember(null, k.me); }) : null;
    }).then(function () {
      closeSheet(); toastOk(T('soc.welcome', {name: me.name})); renderHome();
      if (created) setTimeout(recoveryKeySheet, 350);       // new account: make them save the key
      if (pendingInvite) setTimeout(acceptInvite, created ? 1000 : 300);
      maybeOfferCloud();
    }).catch(function (err) { toast(err.message); if ($('sEmOk')) $('sEmOk').disabled = false; });
  };
  $('sAnon').onclick = function (ev) {
    if (ev) ev.preventDefault();
    var name = $('sName').value.trim();
    if (!name) { toast(T('soc.pickName')); return; }
    api('POST', '/api/register', {name: name}).then(function (j) {
      remember(j.token, j.me);
      return blob ? api('PUT', '/api/me/avatar', undefined, blob).then(function (k) { remember(null, k.me); }) : null;
    }).then(function () {
      closeSheet(); toastOk(T('soc.welcome', {name: me.name})); renderHome();
      setTimeout(recoveryKeySheet, 300);                    // new account: make them save the key
      if (pendingInvite) setTimeout(acceptInvite, 1000);
    }).catch(function (err) { toast(err.message); });
  };
}
function profileSheet() {
  var blob = null;
  openSheet('<h2 style="margin:0 0 12px;font-size:24px">' + TH('soc.yourProfile') + '</h2>' +
    '<div style="display:flex;align-items:center;gap:14px;margin-bottom:12px">' + avatar(me, 'big') + '<div style="flex:1">' + photoPicker('sAva2', TH('soc.changePhoto')) + '</div></div>' +
    '<input class="txt" id="sName2" maxlength="30" value="' + e(me.name) + '">' +
    (owner && window.GYM_PUBLIC ? '<label class="stog"><input type="checkbox" id="sUseSrv"' + (Store.remote ? ' checked' : '') + '><span>' + TH('soc.useServer') + '</span></label>' : '') +
    '<label class="stog"><input type="checkbox" id="sShareProf"' + (shareOn ? ' checked' : '') + '><span>' + TH('soc.shareStats') + '</span></label>' +
    '<label class="stog"><input type="checkbox" id="sShareRout"' + (shareRoutines ? ' checked' : '') + '><span>' + TH('soc.shareRoutines') + '</span></label>' +
    '<p class="sub" style="font-size:12.5px;margin:-4px 2px 10px">' + TH('soc.photosOne') + '</p>' +
    '<button class="log" id="sSaveP">' + TH('soc.save') + '</button>' +
    '<button class="finish" id="sUserBtn">' + TH('soc.username') + (me.username ? ': ' + e(me.username) : TH('soc.usernameHint')) + '</button>' +
    '<button class="finish" id="sEmailBtn">' + TH('soc.addEmail') + (me.email ? ': ' + e(me.email) : '') + '</button>' +
    '<button class="finish" id="sCloud">' + TH('soc.cloud') + '</button>' +
    '<button class="finish" id="sRecov">' + TH('soc.recovery') + '</button>' +
    '<button class="finish" id="sReset">' + TH('soc.newCode') + '</button>' +
    '<button class="finish" id="sOut">' + TH('soc.signOut') + '</button>' +
    '<button class="danger" id="sDelAcc">' + TH('soc.deleteAcc') + '</button>');
  wirePicker('sAva2', true, function (b) { blob = b; });
  $('sSaveP').onclick = function () {
    var name = $('sName2').value.trim();
    var jobs = [];
    var srv = $('sUseSrv'), srvChange = srv && srv.checked !== !!Store.remote;
    if (srvChange) { try { if (srv.checked) localStorage.removeItem('gymRemoteOff'); else localStorage.setItem('gymRemoteOff', '1'); localStorage.setItem('gymRemoteTok', token); } catch (err) {} }
    var want = $('sShareProf').checked;
    if (want !== shareOn) jobs.push(setSharing(want));
    if ($('sShareRout').checked !== shareRoutines) jobs.push(setShareRoutines($('sShareRout').checked));
    if (name && name !== me.name) jobs.push(api('POST', '/api/me', {name: name}).then(function (j) { remember(null, j.me); }));
    if (blob) jobs.push(api('PUT', '/api/me/avatar', undefined, blob).then(function (j) { remember(null, j.me); }));
    Promise.all(jobs).then(function () { if (srvChange) { location.reload(); return; } closeSheet(); toastOk(T('soc.profileSaved')); renderHome(); }).catch(function (err) { toast(err.message); });
  };
  $('sRecov').onclick = function () { recoveryKeySheet(); };
  $('sUserBtn').onclick = function () { usernameSheet(); };
  $('sEmailBtn').onclick = function () { emailLinkSheet(); };
  $('sCloud').onclick = function () { if (window.GymCloud) GymCloud.open(); };
  $('sOut').onclick = function () {
    if (!confirm(T('soc.signOutAsk'))) return;
    api('POST', '/api/auth/logout').catch(function () {}).then(function () {
      forget(); closeSheet(); toastOk(T('soc.signedOut'));
    });
  };
  $('sReset').onclick = function () {
    if (!confirm(T('soc.newCodeAsk'))) return;
    api('POST', '/api/me/code').then(function (j) { remember(null, j.me); toastOk(T('soc.newCodeIs', {code: j.me.code})); friendsSheet(); }).catch(function (err) { toast(err.message); });
  };
  $('sDelAcc').onclick = function () {
    if (!confirm(T('soc.deleteAsk'))) return;
    api('DELETE', '/api/me').then(function () {
      Store.set('recoveryKey', null);
      closeSheet(); forget(); toastOk(T('soc.deleted'));
    }).catch(function (err) { toast(err.message); });
  };
}

/* ---------- recovery: a lost login must never mean lost friends */
function recoveryKeySheet() {
  Store.get('recoveryKey').then(function (saved) {
    if (saved && saved.uid === (me && me.id) && saved.key) return showRecovery(saved.key, true);
    return api('POST', '/api/me/recovery').then(function (j) {
      return Store.set('recoveryKey', {key: j.key, uid: me.id, at: Date.now()}).then(function () {
        showRecovery(j.key, false);
      });
    });
  }).catch(function (err) { toast(err.message); });
}
/* Unmissable on purpose: the key is the only way back if the email or phone is lost. */
function showRecovery(key, existing) {
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('rk.title') + '</h2>' +
    '<p class="sub" style="margin-bottom:10px"><b>' + TH('rk.only') + '</b> ' + TH('rk.safe') + '</p>' +
    '<div class="scode" id="sKey" style="font-size:19px">' + e(key) + '</div>' +
    '<div class="sbtns"><button class="pri" id="sKeyCopy">' + TH('rk.copy') + '</button><button id="sKeyFile">' + TH('rk.file') + '</button></div>' +
    (existing ? '' : '<label class="stog" style="margin-top:14px"><input type="checkbox" id="sKeyAck"><span>' + TH('rk.ack') + '</span></label>') +
    '<button class="log" id="sKeyDone"' + (existing ? '' : ' disabled style="opacity:.45"') + '>' + TH('rk.done') + '</button>' +
    (existing ? '<button class="finish" id="sKeyNew">' + TH('rk.new') + '</button>' : ''));
  if (!existing) $('sKeyAck').onchange = function () {
    $('sKeyDone').disabled = !this.checked;
    $('sKeyDone').style.opacity = this.checked ? 1 : .45;
  };
  $('sKeyCopy').onclick = function () { copy(key); };
  $('sKeyFile').onclick = function () {
    var txt = T('rk.fileText', {key: key});
    if (Store.saveFile) {
      Store.saveFile('gym-recovery-key.txt', txt).then(function (ok) {
        if (ok !== false) toastOk(T('rk.saved'));
      }, function () { copy(key); });
    } else copy(key);
  };
  $('sKeyDone').onclick = function () { closeSheet(); };
  if ($('sKeyNew')) $('sKeyNew').onclick = function () {
    if (!confirm(T('rk.newAsk'))) return;
    api('POST', '/api/me/recovery').then(function (j) {
      Store.set('recoveryKey', {key: j.key, uid: me.id, at: Date.now()});
      showRecovery(j.key, true);
    }).catch(function (err) { toast(err.message); });
  };
}
function recoverSheet() {
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('rk.backTitle') + '</h2>' +
    '<p class="sub" style="margin-bottom:12px">' + TH('rk.backSub') + '</p>' +
    '<input class="txt" id="sRk" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" autocapitalize="characters">' +
    '<button class="log" id="sRkGo">' + TH('soc.signIn') + '</button>');
  $('sRkGo').onclick = function () {
    var btn = this; btn.disabled = true;
    api('POST', '/api/recover', {key: $('sRk').value}).then(function (j) {
      remember(j.token, j.me); closeSheet(); toastOk(T('soc.welcomeBack', {name: j.me.name})); renderHome(); setTimeout(friendsSheet, 300);
      setTimeout(function () { sync(true); }, 800); maybeOfferCloud();
    }).catch(function (err) { toast(err.message); btn.disabled = false; });
  };
}

/* ---------- account settings ---------- */
function usernameSheet() {
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('un.title') + '</h2>' +
    '<p class="sub" style="margin-bottom:12px">' + TH('un.sub') + '</p>' +
    '<input class="txt" id="sU" value="' + e(me.username || '') + '" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="' + TH('un.ph') + '">' +
    '<button class="log" id="sUGo">' + TH('un.save') + '</button>');
  $('sUGo').onclick = function () {
    this.disabled = true;
    api('POST', '/api/me/username', {username: $('sU').value}).then(function (j) {
      remember(null, j.me); toastOk(T('un.saved')); closeSheet();
    }).catch(function (err) { toast(err.message); if ($('sUGo')) $('sUGo').disabled = false; });
  };
}
function emailLinkSheet() {
  var cur = me.email
    ? '<p class="sub" style="margin-bottom:12px">' + TH('em.signedAs', {email: me.email}) + '</p>'
    : '<p class="sub" style="margin-bottom:12px">' + TH('em.add') + '</p>';
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('em.title') + '</h2>' + cur +
    '<input class="txt" id="sEl" type="email" placeholder="you@example.com" autocomplete="email" autocapitalize="none" spellcheck="false">' +
    '<button class="log" id="sElGo">' + TH('soc.emailCode') + '</button>' +
    '<div id="sElBox" style="display:none"><input class="txt" id="sElC" inputmode="numeric" maxlength="6" placeholder="' + TH('em.codePh') + '" autocomplete="one-time-code">' +
    '<button class="log" id="sElOk">' + TH('em.confirm') + '</button></div>');
  $('sElGo').onclick = function () {
    var em = $('sEl').value.trim(); if (!em) { toast(T('soc.enterEmail')); return; }
    this.disabled = true;
    api('POST', '/api/auth/link', {email: em, lang: langCode()}).then(function () {
      $('sElBox').style.display = 'block'; toastOk(T('soc.codeSent'));
    }).catch(function (err) {
      toast(err.status === 502 ? T('em.noSetup') : err.message);
    }).then(function () { if ($('sElGo')) $('sElGo').disabled = false; });
  };
  $('sElOk').onclick = function () {
    this.disabled = true;
    api('POST', '/api/auth/link/verify', {email: $('sEl').value.trim(), code: $('sElC').value}).then(function (j) {
      remember(null, j.me); toastOk(T('em.linked')); closeSheet();
    }).catch(function (err) { toast(err.message); if ($('sElOk')) $('sElOk').disabled = false; });
  };
}
function maybeOfferCloud() {
  if (window.GymCloud && GymCloud.offerRestore) setTimeout(function () { GymCloud.offerRestore(); }, 900);
}

/* ---------- friends */
function friendsSheet() {
  var link = INVITE_URL + encodeURIComponent(me.code);
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('fr.title') + '</h2><p class="sub" style="margin-bottom:6px">' + TH('fr.yourCode') + '</p>' +
    '<div class="scode">' + e(me.code) + '</div>' +
    '<div class="sbtns" style="margin-bottom:16px"><button class="pri" id="sInvite">' + TH('fr.invite') + '</button><button id="sCopy">' + TH('fr.copyCode') + '</button><button id="sProf">' + TH('fr.profile') + '</button></div>' +
    '<div class="scin" style="margin-bottom:16px"><input class="txt" id="sAdd" placeholder="' + TH('fr.addPh') + '" autocomplete="off" autocapitalize="characters"><button id="sAddGo">' + TH('fr.add') + '</button></div>' +
    '<div id="chCard"></div>' +
    '<div class="label" style="margin:0 2px 8px">' + TH('fr.yourFriends') + '</div><div id="sList"><p class="sub">' + TH('soc.loading') + '</p></div>');
  if (window.Challenges) Challenges.mount($('chCard'));       // the weekly challenge card (phase C), when there are friends
  $('sInvite').onclick = function () {
    var txt = T('fr.addMe', {link: link});
    if (navigator.share) navigator.share({title: 'Sollevo', text: T('fr.addMeCode', {code: me.code}), url: link}).catch(function () {});
    else copy(txt);
  };
  $('sCopy').onclick = function () { copy(me.code); };
  $('sProf').onclick = function () { profileSheet(); };
  $('sAddGo').onclick = function () { addFriend($('sAdd').value); };
  loadFriends();
}

/* ---------- home sections: web dashboard + other devices (need a Friends login) */
var IN_APK = /appassets\.androidplatform\.net/.test(location.origin);
var PUBLIC_DASH = INVITE_URL.replace(/#.*$/, '') + 'dashboard.html';
/** Where "Open dashboard" goes: the owner's DASHBOARD_URL (served on the tailnet, so Chrome's
 *  local-network block never applies), else this site's own copy, else the public one (APK). */
function dashUrl() {
  if (owner && owner.dashboard_url) return owner.dashboard_url;
  if (window.GYM_PUBLIC && !IN_APK) return location.origin + location.pathname.replace(/[^/]*$/, '') + 'dashboard.html';
  return PUBLIC_DASH;
}
/** The app's theme (and custom colours, if set) so the dashboard opens looking the same. */
function themeParams() {
  var root = document.documentElement, st = root.style, out = '&theme=' + (root.getAttribute('data-theme') || 'volt');
  [['btn', '--volt'], ['bg', '--bg'], ['card', '--card']].forEach(function (p) {
    var v = st.getPropertyValue(p[1]).trim().replace(/^#/, '');   // only set inline when the user picked custom colours
    if (/^[0-9a-f]{6}$/i.test(v)) out += '&' + p[0] + '=' + v.toLowerCase();
  });
  return out;
}
function openDash() {
  var url = dashUrl() + '#social-login=' + encodeURIComponent(token) + themeParams();
  // In the APK, navigating hands non-asset links to the phone's browser (MainActivity.shouldOverrideUrlLoading).
  if (IN_APK) location.href = url; else window.open(url, '_blank');
}
function renderAccountSecs() {
  var on = enabled() && !!token, ds = $('dashSec'), vs = $('devSec');
  if (!ds || !vs) return;
  ds.style.display = vs.style.display = on ? '' : 'none';
  if (!on) return;
  $('dashBox').innerHTML = '<div class="shome"><b style="font-size:17px">' + TH('dash.title') + '</b>' +
    '<p>' + TH('dash.sub') + '</p>' +
    '<div class="sbtns"><button class="pri" id="dOpen">' + TH('dash.open') + '</button></div></div>';
  $('devBox').innerHTML = '<div class="shome"><b style="font-size:17px">' + TH('dev.title') + '</b>' +
    '<p>' + TH('dev.sub') + '</p>' +
    '<div class="sbtns"><button class="pri" id="dDev">' + TH('dev.get') + '</button></div></div>';
  $('dOpen').onclick = function () { buzz(); openDash(); };
  $('dDev').onclick = function () { buzz(); deviceSheet(); };
}
/* One-time code the web dashboard can swap for its own login (the phone stays signed in). */
function deviceSheet() {
  openSheet('<h2 style="margin:0 0 4px;font-size:24px">' + TH('dev.title') + '</h2>' +
    '<p class="sub" style="margin-bottom:6px">' + TH('dev.open') + '</p>' +
    '<p style="margin:0 0 12px;word-break:break-all;font-weight:600">' + e(dashUrl().replace(/^https:\/\//, '')) + '</p>' +
    '<p class="sub" style="margin-bottom:12px">' + TH('dev.enter') + '</p>' +
    '<div class="scode" id="sDev" style="font-size:22px;letter-spacing:.12em">…</div>' +
    '<div class="sbtns"><button class="pri" id="sDevCopy">' + TH('fr.copyCode') + '</button><button id="sDevDone">' + TH('rk.done') + '</button></div>');
  $('sDevDone').onclick = function () { closeSheet(); };
  api('POST', '/api/auth/device').then(function (j) {
    if (!$('sDev')) return;
    $('sDev').textContent = j.code;
    $('sDevCopy').onclick = function () { copy(j.code); };
  }).catch(function (err) { if ($('sDev')) $('sDev').textContent = '—'; toast(err.message); });
}
function loadFriends() {
  api('GET', '/api/friends').then(function (j) {
    if (!$('sList')) return;
    $('sList').innerHTML = j.friends.length ? j.friends.map(function (f) {
      return '<div class="sfr">' + avatar(f) + '<b class="sfn" data-u="' + e(f.id) + '">' + e(f.name) + ' <small>' + TH('fr.view') + '</small></b><button data-id="' + e(f.id) + '" data-n="' + e(f.name) + '">' + TH('fr.remove') + '</button></div>';
    }).join('') : '<p class="sub">' + TH('fr.none') + '</p>';
    Array.prototype.forEach.call($('sList').querySelectorAll('[data-u]'), function (b) {
      b.onclick = function () { buzz(); profileView(b.getAttribute('data-u')); };
    });
    Array.prototype.forEach.call($('sList').querySelectorAll('button[data-id]'), function (b) {
      b.onclick = function () {
        if (!confirm(T('fr.removeAsk', {name: b.getAttribute('data-n')}))) return;
        api('DELETE', '/api/friends/' + b.getAttribute('data-id')).then(function () { loadFriends(); renderHome(); refreshChallenges(); }).catch(function (err) { toast(err.message); });
      };
    });
  }).catch(function (err) { if ($('sList')) $('sList').innerHTML = '<p class="sub">' + e(err.message) + '</p>'; });
}
/* the weekly challenge card (phase C) reloads when the friends list changes */
function refreshChallenges() { if (window.Challenges && $('chCard')) Challenges.mount($('chCard')); }
function addFriend(input) {
  var v = String(input || '').trim(); if (!v) { toast(T('fr.typeCode')); return; }
  var compact = v.replace(/[^A-Za-z0-9]/g, '');
  var body = (v.indexOf('-') >= 0 || compact.length === 8) ? {code: v} : {username: v.replace(/^@/, '')};
  return api('POST', '/api/friends', body).then(function (j) {
    buzz([10, 40, 10]); toastOk(T('fr.nowFriends', {name: j.friend.name})); if ($('sAdd')) $('sAdd').value = '';
    loadFriends(); renderHome(); refreshChallenges();
  }).catch(function (err) { toast(err.message); });
}
function copy(t) {
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toastOk(T('soc.copied')); }, function () { prompt(T('soc.copyThis'), t); });
}
function acceptInvite() {
  var code = pendingInvite; pendingInvite = null;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (err) {}
  if (!code || !me || code === me.code) return;
  if (confirm(T('fr.inviteAsk', {code: code}))) addFriend(code);
}

/* ---------- profile snapshot: what friends see on my profile page */
function cardFor(w, summary) {
  var lifts = w.exercises.map(function (x) {
    var work = x.sets.filter(function (s) { return s.type !== 'warmup' && s.type !== 'cardio'; }); if (!work.length) return null;
    var top = work.reduce(function (a, b) { return b.w > a.w || (b.w === a.w && b.r > a.r) ? b : a; });
    return {name: x.name, w: top.w, r: top.r, sets: work.length, vol: work.reduce(function (t, s) { return t + s.w * s.r; }, 0)};
  }).filter(Boolean).sort(function (a, b) { return b.vol - a.vol; }).slice(0, 4);
  var o = (window.prog && prog.overall) || {};
  return {title: w.title, date: w.date_str, minutes: (summary && summary.minutes) || w.duration_min, sets: (summary && summary.sets) || w.total_sets,
    volume: (summary && summary.volume) || w.total_volume_kg, lv: o.lv || 0, tier: o.tier || '',
    lifts: lifts.map(function (l) { return {name: l.name, w: l.w, r: l.r, sets: l.sets}; }),
    prs: ((summary && summary.prs) || []).filter(function (p) { return p.kind !== 'reps'; })
      .map(function (p) { return p.ex + ' ' + kg(p.w) + ' ' + U() + ' × ' + p.r; })};
}
/* Every exercise and set of one workout for the friend detail sheet (compact; the server caps it at 30 x 30). */
function detailFor(w) {
  return ((w && w.exercises) || []).slice(0, 30).map(function (x) {
    var sets = (x.sets || []).slice(0, 30).map(function (t) {
      var c = {w: Number(t.w) || 0, r: Number(t.r) || 0};
      if (t.type && t.type !== 'normal') c.t = t.type;
      if (t.sec > 0) c.sec = t.sec;
      if (t.km > 0) c.km = t.km;
      return c;
    });
    return sets.length ? {n: x.name, s: sets} : null;
  }).filter(Boolean);
}
/* Optional "about me" shown on my profile: each of weight / height / favourite lift only if I ticked it (default off). */
function bodyShare(sb, bw, ht, fav) {
  var out = {}; sb = sb || {};
  if (sb.w && bw > 0) out.bw = Math.round(bw * 10) / 10;
  if (sb.h && ht >= 100 && ht <= 250) out.ht = Math.round(ht);
  if (sb.f && typeof fav === 'string' && fav) out.fav = fav.slice(0, 80);
  return Object.keys(out).length ? out : null;
}
function aboutLine(b) {
  if (!b) return '';
  var parts = [];
  if (b.ht > 0) parts.push(e(String(b.ht)) + ' cm');
  if (b.bw > 0) parts.push(e(kg(b.bw) + ' ' + U()));
  if (b.fav) parts.push('Favourite: ' + e(String(b.fav)));
  return parts.length ? '<div class="sub" id="pvAbout" style="margin:10px 2px 0">' + parts.join(' · ') + '</div>' : '';
}
function buildSnapshot() {
  var o = (window.prog && prog.overall) || null; if (!o || !Store.workouts) return Promise.resolve(null);
  var base = {lv: o.lv, tier: o.tier, score: o.score, xp: ((o.score * 10) % 1)};
  // "Share my routines" (off by default) is its own switch: the shared list travels with or without stats
  var rp = shareRoutines && window.RoutineShare ? RoutineShare.myRoutines() : Promise.resolve(null);
  if (!shareOn) { base.shared = false; return rp.then(function (rs) { if (rs && rs.length) base.routines = rs; return base; }); }   // "Share my stats" off: name + level only
  return Promise.all([Store.workouts(), Store.stats ? Store.stats().catch(function () { return null; }) : null,
    Store.get('shareBody'), Store.get('height'), Store.get('favLift'), Store.get('bodyweight'),
    window.Achieve && Achieve.summary ? Achieve.summary() : null, rp]).then(function (v) {
    // server-linked (owner) mode: a weight typed in Settings wins over the server's figure, since that is what the person chose to show
    var list = v[0], st = v[1], P = window.prog || {}, body = bodyShare(v[2], (Store.remote && v[5] > 0) ? v[5] : P.bodyweight, v[3], v[4]);
    var total = list.reduce(function (t, w) { return t + (w.total_volume_kg || 0); }, 0);
    var weeks = {}, wk = function (ms) { return Math.floor((ms - 3 * 86400000) / (7 * 86400000)); };   // Monday-based weeks
    list.forEach(function (w) { weeks[wk(w.start)] = 1; });
    var cur = wk(Date.now()), streak = 0, k = weeks[cur] ? cur : cur - 1;
    while (weeks[k]) { streak++; k--; }
    var recent = list.filter(function (w) { return w.start > Date.now() - 84 * 86400000; }).length;
    var oldest = list.length ? list[list.length - 1].date_str : '';
    return Promise.all(list.slice(0, 12).map(function (w) { return Store.workout(w.id).then(function (f) { var c = cardFor(f); c.ex = detailFor(f); if (f.start > 0) c.k = String(Math.round(f.start)); return c; }).catch(function () { return null; }); }))
      .then(function (cards) {
        myCards = cards.filter(Boolean).map(function (c) { return {k: c.k, names: (c.ex || []).map(function (x) { return x.n; })}; });
        var mn = window.mname || function (x) { return x; };
        var snap = {lv: o.lv, tier: o.tier, score: o.score, xp: ((o.score * 10) % 1), shared: true,
          muscles: Object.keys(P.muscles || {}).map(function (m) { var x = P.muscles[m]; return {name: mn(m), level: x.level, score: x.score, lift: x.lift || ''}; })
            .sort(function (a, b) { return b.score - a.score; }),
          body: body,
          stats: {workouts: list.length, volume: Math.round(total), streak_weeks: streak, avg_week: Math.round(recent / 12 * 10) / 10, since: oldest},
          workouts: cards.filter(Boolean),
          // calendar: every workout, newest first, compact (date, title, minutes, kg, sets) - nothing else
          days: list.map(function (w) { return {d: w.date_str, t: w.title, m: w.duration_min || 0, v: w.total_volume_kg || 0, s: w.total_sets || 0}; }),
          week: window.plan && plan.week ? plan.week : null,
          progress: st ? {stats: {workouts: st.workouts || [], exercises: (st.exercises || []).slice(0, 200),
            prs: (st.prs || []).filter(function (p) { return p.kind !== 'reps'; }).slice(-500)},
            prog: {overall: P.overall || null, strongest: P.strongest || null, weakest: P.weakest || null,
              weeks: (P.weeks || []).map(function (w) { return {week: w.week, lv: w.lv, score: w.score, sets: w.sets || {}, groups: w.groups || {}}; }),
              muscles: P.muscles || {}}} : null};
        // achievements: the count and the three hardest-earned only, and only while sharing is on (phase D)
        if (v[6]) snap.achievements = {count: v[6].count, top: v[6].top};
        if (v[7] && v[7].length) snap.routines = v[7];
        // phase Q: the scene behind the character is a cosmetic choice, shared with stats only
        if (window.GymBg && GymBg.current() !== 'none') snap.bg = GymBg.current();
        return fit(snap);
      });
  });
}
/* keep the snapshot under the server's cap: drop the oldest history first */
function fit(snap) {
  var cuts = [function () { snap.progress && (snap.progress.prog.weeks = snap.progress.prog.weeks.slice(-260)); },
    function () { snap.days = snap.days.slice(0, 1500); },
    function () { snap.progress && (snap.progress.stats.workouts = snap.progress.stats.workouts.slice(-1000)); },
    function () { snap.progress && (snap.progress.prog.weeks = snap.progress.prog.weeks.slice(-104)); },
    function () { snap.days = snap.days.slice(0, 600); snap.progress && (snap.progress.stats.workouts = snap.progress.stats.workouts.slice(-400)); },
    function () { snap.workouts.forEach(function (w) { delete w.ex; }); }];
  for (var i = 0; JSON.stringify(snap).length > SNAP_MAX && i < cuts.length; i++) cuts[i]();
  return snap;
}
function pushProfile() {
  return buildSnapshot().then(function (snap) {
    if (!snap) return;
    var sig = JSON.stringify(snap);
    return api('PUT', '/api/me/profile', snap).then(function () { lastSync = Date.now(); lastSig = sig; });
  });
}
/* "Share my stats" master switch (default on). Off = friends see only name + level; photos stay per photo. */
function setSharing(on) {
  shareOn = !!on;
  return Store.set('socialShare', shareOn).then(function () { return token ? pushProfile() : null; });
}
/* "Share my routines" (off by default): friends can see my routines and add them to their own. */
function setShareRoutines(on) {
  shareRoutines = !!on;
  return Store.set('socialShareRoutines', shareRoutines).then(function () { return token ? pushProfile() : null; });
}
/* push my snapshot (throttled; skipped if nothing changed) */
function sync(force) {
  if (relinking) return Promise.resolve();          // the page is about to reload onto the owner's server
  if (token && enabled()) { ownerSync(force); syncPhotos(force); }
  if (!token || !enabled()) return Promise.resolve();
  loadReceived(force);
  if (!force && Date.now() - lastSync < 5 * 60 * 1000) return Promise.resolve();
  return buildSnapshot().then(function (snap) {
    if (!snap) return;
    var sig = JSON.stringify(snap);
    if (!force && sig === lastSig) { lastSync = Date.now(); return; }
    return api('PUT', '/api/me/profile', snap).then(function () { lastSync = Date.now(); lastSig = sig; });
  }).catch(function () {});
}

/* ---------- photos: Public (friends only) or Private (this phone only), one photo at a time */
function findPhoto(kind, id) {
  return GymPhoto.timeline().then(function (l) { return l.filter(function (p) { return p.kind === kind && p.id === id; })[0] || null; });
}
function upload(p) {
  var lv = p.kind === 'character' ? (p.lv || 0) : ((window.prog && prog.overall && prog.overall.lv) || 0);
  return api('PUT', '/api/me/photos?kind=' + p.kind + '&date=' + encodeURIComponent(p.date) + '&lv=' + lv, undefined, GymPhoto.blobOf(p.img))
    .then(function (j) { return GymPhoto.setShare(p.kind, p.id, true, j.photo.id); });
}
function setPhotoPublic(kind, id, pub) {
  if (!token || !window.GymPhoto) return Promise.reject(new Error(T('soc.joinFirst')));
  return findPhoto(kind, id).then(function (p) {
    if (!p) throw new Error(T('soc.photoNotFound'));
    if (pub) return p.pub && p.rid ? p : upload(p);
    var del = p.rid ? api('DELETE', '/api/me/photos/' + p.rid) : Promise.resolve();
    return del.then(function () { return GymPhoto.setShare(kind, id, false); });
  });
}
/* make the server match the phone: upload public photos it lacks, drop ones the phone no longer has / made private */
function syncPhotos(force) {
  if (!window.GymPhoto || (!force && Date.now() - lastPhotoAt < 10 * 60 * 1000)) return Promise.resolve();
  lastPhotoAt = Date.now();
  return Promise.all([GymPhoto.timeline(), api('GET', '/api/me/photos')]).then(function (v) {
    var have = {}; v[1].photos.forEach(function (x) { have[x.id] = 1; });
    var pub = v[0].filter(function (p) { return p.pub; }), chain = Promise.resolve();
    pub.forEach(function (p) { if (!p.rid || !have[p.rid]) chain = chain.then(function () { return upload(p); }); });
    return chain.then(function () { return GymPhoto.timeline(); }).then(function (l) {
      return api('POST', '/api/me/photos/keep', {ids: l.filter(function (p) { return p.pub && p.rid; }).map(function (p) { return p.rid; })});
    });
  }).catch(function () {});
}

/* owner only: after signing in once, the public app talks to the owner's own server (watch live link, all
 * history and dashboards' data) via the friends API; GymStore falls back to this device if it can't reach it. */
function linkOwner() {
  if (!window.GYM_PUBLIC || !token || Store.remote) return;
  try {
    if (localStorage.getItem('gymRemoteOff')) return;
    if (localStorage.getItem('gymRemoteTok') !== token) {
      localStorage.setItem('gymRemoteTok', token);
      // reload only once the profile / photo sync already running has finished (at most 4 s), so it isn't cut off
      relinking = true;
      var until = Date.now() + 4000;
      (function wait() { if (inFlight > 0 && Date.now() < until) setTimeout(wait, 100); else location.reload(); })();
    }
  } catch (err) {}
}
/* owner only (public app): upload every workout so the server's watch, dashboards and reports see them */
function ownerSync(force) {
  if (!owner || !window.GYM_PUBLIC || Store.mode !== 'public' || !Store.backupData) return Promise.resolve();
  if (!force && Date.now() - lastOwnAt < 60 * 1000) return Promise.resolve();
  return Store.backupData().then(function (d) {
    var gone = (d.settings && d.settings.deletedWorkouts) || [];
    var sig = (d.sessions || []).length + ':' + (d.sessions || []).reduce(function (m, x) { return Math.max(m, x.end || x.start || 0, x.editedAt || 0, x.addedAt || 0); }, 0) + ':' + gone.length;
    if (!force && sig === lastOwnSig) { lastOwnAt = Date.now(); return; }
    return api('PUT', '/api/owner/sessions', {sessions: d.sessions || [], deleted: gone}).then(function () { lastOwnAt = Date.now(); lastOwnSig = sig; });
  }).catch(function () {});
}

/* ---------- a friend's profile page: level, calendar, full Progress (read-only), photos timeline */
/* Achievements from the snapshot (phase D): a count, a badge and up to three titles. The ids come
 * from the server, so unknown ones are dropped and the number is re-checked before it is shown. */
function achievementsLine(a) {
  var n = Math.max(0, Math.round(Number(a && a.count) || 0));
  var titles = window.Achieve && Achieve.titles ? Achieve.titles(asArrayOf(a && a.top)) : [];
  var badge = window.Achieve && Achieve.badge ? Achieve.badge(n).name : '';
  return '<div class="pvach"><b>\uD83C\uDFC5 ' + n + ' achievement' + (n === 1 ? '' : 's') + '</b>' +
    (badge ? ' <span class="achb">' + e(badge) + '</span>' : '') +
    (titles.length ? '<small>' + e(titles.join(' · ')) + '</small>' : '') + '</div>';
}
function asArrayOf(v) { return Array.isArray(v) ? v : []; }
var friendCache = {};
/* Routines shared on a friend's profile (their "Share my routines" switch): preview + add to mine. */
function routinesHtml(p) {
  var list = p && window.RoutineShare ? RoutineShare.normalizeList(p.routines) : [];
  if (!list.length) return '';
  return '<div class="label" style="margin:16px 2px 6px">' + TH('soc.routinesTitle') + '</div><div id="pvRoutines">' +
    list.map(function (r, i) {
      return '<button class="pgopen pgrout" type="button" data-ri="' + i + '">' + e(r.name) + ' · ' +
        TH('preview.exercises', {n: r.exercises.length}) + ' <span>›</span></button>';
    }).join('') + '</div>';
}
function wireRoutines(p) {
  var list = p && window.RoutineShare ? RoutineShare.normalizeList(p.routines) : [];
  if (!list.length || !$('pvRoutines')) return;
  Array.prototype.forEach.call($('pvRoutines').querySelectorAll('[data-ri]'), function (b) {
    b.onclick = function () { buzz(); RoutineShare.openFriendRoutine(list[+b.getAttribute('data-ri')]); };
  });
}
function profileView(id) {
  openSheet('<div id="pv"><p class="sub">' + TH('soc.loading') + '</p></div>');
  api('GET', '/api/users/' + encodeURIComponent(id)).then(function (j) {
    if (!$('pv')) return;
    friendCache[id] = j;
    var p = j.profile, u = j.user, h = '<div class="pvh">' + avatar(u, 'big') + '<div><h2 style="margin:0;font-size:24px">' + e(u.name) + (j.mine ? ' <small style="color:var(--dim);font-size:13px">' + TH('pv.youAs') + '</small>' : '') + '</h2>' +
      '<div class="sub">' + (j.posts ? e(T('pv.posts', {n: j.posts})) + ' · ' : '') + (j.updated ? TH('pv.updated', {when: ago(j.updated)}) : '') + '</div></div></div>';
    var photos = (j.photos || []).map(function (x) { return {kind: x.kind === 'character' ? 'character' : 'progress', id: x.id, date: x.date, lv: x.lv, src: media(x.url)}; });
    var photosHtml = '<div class="label" style="margin:16px 2px 6px">' + TH('pv.photos') + '</div><div id="pvPh"></div>';
    function drawPhotos() {
      if ($('pvPh')) GymProfile.timeline($('pvPh'), photos, {key: 'f' + id, editable: false,
        emptyText: j.mine ? TH('pv.noPublicMine') : TH('pv.noPublic', {name: u.name})});
    }
    if (!p) {
      $('pv').innerHTML = h + '<p class="sub" style="margin-top:14px">' + (j.mine ? TH('pv.notSharedMine') : TH('pv.notShared', {name: u.name})) + '</p>' + photosHtml;
      drawPhotos(); return;
    }
    var tc = ['#5b7a99', '#3ea8ff', '#3ee08f', '#d7ff3e', '#ffb020'], ti = p.score < 0 ? -1 : Math.min(4, Math.floor(p.score)), col = ti < 0 ? '#8d94a0' : tc[ti];
    h += aboutLine(p.body);
    h += '<div class="pvlv"><div class="pvfig">' + (window.Lifter ? Lifter.svg(p.score) : '') + '</div><div class="pvlvt"><small>' + TH('pv.lifterLevel') + '</small>' +
      '<b class="pvnum">' + p.lv + '</b><span style="color:' + col + ';font-weight:800">' + e(LV(p.tier)) + '</span>' +
      '<div class="pvbar"><i style="width:' + Math.round(p.xp * 100) + '%;background:' + col + '"></i></div></div></div>';
    if (p.shared === false) {
      $('pv').innerHTML = h + '<p class="sub" style="margin-top:14px" id="pvHidden">' + (j.mine ? TH('pv.offMine') : TH('pv.private', {name: u.name})) + '</p>' + routinesHtml(p) + photosHtml;
      wireRoutines(p);
      drawPhotos(); return;
    }
    var s = p.stats;
    h += '<div class="pvstats"><div><b>' + s.workouts + '</b><small>' + TH('pv.workouts') + '</small></div><div><b>' + (U() === 'lb' ? (cvv(s.volume) >= 10000 ? Math.round(cvv(s.volume) / 1000).toLocaleString() + 'k lb' : volTxt(s.volume)) : s.volume >= 1000 ? Math.round(s.volume / 1000).toLocaleString() + 't' : s.volume + ' kg') + '</b><small>' + TH('pv.lifted') + '</small></div>' +
      '<div><b>' + s.streak_weeks + '</b><small>' + TH('pv.weekStreak') + '</small></div><div><b>' + (window.I18n ? I18n.num(+s.avg_week) : s.avg_week) + '</b><small>' + TH('pv.perWeek') + '</small></div></div>';
    h += '<div class="label" style="margin:16px 2px 6px">' + TH('pv.calendar') + '</div><div class="pvcal" id="pvCal"></div>';
    if (p.progress) h += '<button class="log" id="pvProg" style="margin-top:12px">' + (j.mine ? TH('pv.seeMine') : TH('pv.seeFriend', {name: u.name})) + '</button>';
    if (p.progress && window.Trophy) h += '<button class="pgopen" id="pvTrophy" style="margin-top:8px">🏆 ' + TH('prog.trophyWall') + ' <span>›</span></button>';
    if (p.muscles.length) h += '<div class="label" style="margin:14px 2px 6px">' + TH('pv.muscleLevels') + '</div>' + p.muscles.map(function (m) {
      var i = m.score < 0 ? 0 : Math.min(4, Math.floor(m.score)), w = Math.max(4, Math.min(100, (m.score + 1) / 6 * 100));
      return '<div class="pvm"><span>' + e(MUN(m.name)) + '</span><div><i style="width:' + w + '%;background:' + tc[i] + '"></i></div><small>' + e(LV(m.level)) + '</small></div>';
    }).join('');
    if (p.achievements && p.achievements.count) h += '<div class="label" style="margin:14px 2px 6px">' + TH('pv.achievements') + '</div>' + achievementsLine(p.achievements);
    if (window.Focus) h += '<div class="label" style="margin:14px 2px 6px">' + TH('pv.focus') + '</div><div id="pvFocus"></div>';
    h += routinesHtml(p);
    h += photosHtml;
    h += '<div class="label" style="margin:14px 2px 6px">' + TH('pv.recent') + '</div>' + (p.workouts.length ? p.workouts.map(function (w, i) {
      return '<div class="pvwd">' + e(w.date) + '</div>' + (w.ex && w.ex.length
        ? '<div class="pvwk" role="button" tabindex="0" data-wi="' + i + '">' + workoutCard(w) + '<span class="pvmore">' + TH('pv.allSets') + '</span></div>'
        : workoutCard(w));
    }).join('') : '<p class="sub">' + TH('wl.none') + '</p>');
    $('pv').innerHTML = h;
    wireRoutines(p);
    // phase Q: the scene behind the character (my own choice; a friend's only when the snapshot carries it)
    var pvFig = $('pv').querySelector ? $('pv').querySelector('.pvfig') : null;
    if (pvFig && window.GymBg) GymBg.apply(pvFig, j.mine ? null : (p.bg || 'none'));
    // calendar: strictly read-only for friends (no add / edit controls), built with textContent
    GymCal.render($('pvCal'), (p.days || []).map(function (d) { return {date: d.d, title: d.t, minutes: d.m, volume: d.v, sets: d.s}; }),
      {key: 'f' + id, editable: false});
    if (window.Focus && $('pvFocus')) Focus.render($('pvFocus'), Focus.fromSnapshot(p, Date.now()), {readOnly: true});
    if ($('pvProg')) $('pvProg').onclick = function () {
      buzz(); closeSheet();
      Progress.openFriend({name: u.name, mine: j.mine, data: p.progress, week: p.week, back: function () { profileView(id); }});
    };
    if ($('pvTrophy')) $('pvTrophy').onclick = function () {
      buzz(); closeSheet();
      Trophy.openSnapshot(p.progress, {name: u.name, mine: j.mine, readOnly: true, back: function () { profileView(id); }});
    };
    Array.prototype.forEach.call($('pv').querySelectorAll('[data-wi]'), function (c) {
      function go() { buzz(); workoutDetail(p.workouts[+c.getAttribute('data-wi')], u, j.mine, id, j.reactions || []); }
      c.onclick = go;
      c.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } };
    });
    drawPhotos();
  }).catch(function (err) { if ($('pv')) $('pv').innerHTML = '<p class="sub">' + e(err.message) + '</p>'; });
}
/* One of a friend's recent workouts, every set (read-only). Built from the whitelisted snapshot, all text escaped. */
var SET_TAG = {failure: T('st.failure'), drop: T('st.drop'), restpause: T('st.restpause'), backoff: T('st.backoff')};
function setLine(x) {
  if (x.t === 'cardio' || x.km > 0) {
    var bits = [];
    if (x.sec > 0) bits.push(Math.round(x.sec / 60) + ' min');
    if (x.km > 0) bits.push((Math.round(x.km * 100) / 100) + ' km');   // a distance, never converted
    return bits.join(' · ') || '–';
  }
  if (!(x.r > 0) && x.sec > 0) return (x.w > 0 ? kg(x.w) + ' ' + U() + ' · ' : '') + x.sec + ' s';
  return (x.w > 0 ? kg(x.w) + ' ' + U() + ' × ' : '') + (x.r || 0) + (x.w > 0 ? '' : ' ' + T('common.reps'));
}
var REACT = {weight: {btn: T('rx.weight'), say: T('rx.weightSay')}, reps: {btn: T('rx.reps'), say: T('rx.repsSay')}, clap: {btn: '👏', say: '👏'}};
/* What a friend said, as one line: "Alice: add more weight! · Sara 👏" (names escaped). */
function saidLine(list) {
  return list.map(function (r) { return e(r.name) + (r.kind === 'clap' ? ' 👏' : ': ' + e(REACT[r.kind].say)); }).join(' · ');
}
/* Buttons for one exercise (ex) or the whole workout (ex = ''): mine are pressed, others' counted. */
function reactRow(rs, ex) {
  var kinds = ex ? ['weight', 'reps', 'clap'] : ['clap'];
  return '<div class="prr">' + kinds.map(function (k) {
    var all = rs.filter(function (r) { return r.ex === ex && r.kind === k; }), on = all.some(function (r) { return r.mine; });
    var lab = ex ? e(REACT[k].btn) : TH('rx.great');
    return '<button type="button" class="prb' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-rx="' + e(ex) + '" data-rk="' + k + '">' +
      lab + (all.length ? ' <small class="num">' + all.length + '</small>' : '') + '</button>';
  }).join('') + '</div>';
}
function workoutDetail(w, u, mine, id, reactions) {
  if (!w) return;
  var rs = (reactions || []).filter(function (r) { return w.k && r.k === w.k; });
  var d = /^\d{4}-\d{2}-\d{2}$/.test(w.date || '') ? new Date(w.date + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'}) : (w.date || '');
  var bits = [d, w.minutes ? w.minutes + ' min' : '', w.sets ? T('soc.nSets', {n: w.sets}) : '', w.volume ? volTxt(w.volume) : ''].filter(Boolean);
  var h = '<button type="button" class="pvback" id="pwBack">‹ ' + e(mine ? T('pw.myProfile') : u.name) + '</button>' +
    '<h2 style="margin:8px 0 2px;font-size:24px">' + e(w.title) + '</h2><div class="sub" id="pwSub">' + e(bits.join(' · ')) + '</div>';
  var canReact = !mine && !!w.k;
  function said(ex) {
    var l = rs.filter(function (r) { return r.ex === ex; });
    return l.length ? '<div class="prs" data-said="' + e(ex) + '">' + saidLine(l) + '</div>' : '';
  }
  function body() {
    var b = canReact ? reactRow(rs, '') : said('');
    b += (w.ex || []).map(function (x) {
      var n = 0;
      return '<div class="pwx"><b>' + e(EX(x.n)) + '</b>' + x.s.map(function (s) {
        var lab = s.t === 'warmup' ? T('pw.warmup') : s.t === 'cardio' ? '' : T('pw.setN', {n: ++n});
        return '<div class="pws"><span>' + e(lab + (SET_TAG[s.t] ? ' · ' + SET_TAG[s.t] : '')) + '</span><b class="num">' + e(setLine(s)) + '</b></div>';
      }).join('') + (canReact ? reactRow(rs, x.n) : said(x.n)) + '</div>';
    }).join('');
    if ((w.prs || []).length) b += '<div class="sprs">' + w.prs.map(function (p) { return '<span>🏆 ' + e(p) + '</span>'; }).join('') + '</div>';
    return b;
  }
  openSheet('<div id="pw">' + h + '<div id="pwBody">' + body() + '</div></div>');
  $('pwBack').onclick = function () { buzz(); profileView(id); };
  function wire() {
    Array.prototype.forEach.call($('pwBody').querySelectorAll('[data-rk]'), function (btn) {
      btn.onclick = function () {
        buzz(8); btn.disabled = true;
        api('POST', '/api/users/' + encodeURIComponent(id) + '/react', {k: w.k, ex: btn.getAttribute('data-rx'), kind: btn.getAttribute('data-rk')}).then(function (j) {
          rs = j.reactions || [];
          if (friendCache[id]) friendCache[id].reactions = (friendCache[id].reactions || []).filter(function (r) { return r.k !== w.k; }).concat(rs);
          if ($('pwBody')) { $('pwBody').innerHTML = body(); wire(); }
        }).catch(function (err) { btn.disabled = false; toast(err.message); });
      };
    });
  }
  if (canReact) wire();
}
/* ---------- friends' reactions to my workouts: on the workout, and as a nudge the next time I do that exercise */
function loadReceived(force) {
  if (!token || !enabled() || (!force && Date.now() - receivedAt < 2 * 60 * 1000)) return Promise.resolve(received);
  receivedAt = Date.now();
  return api('GET', '/api/me/reactions').then(function (j) {
    var was = JSON.stringify(received); received = j.reactions || [];
    // a nudge arrived mid-workout: show it on the live card now
    if (JSON.stringify(received) !== was && window.live && !window.live.finished && typeof window.render === 'function') window.render();
    return received;
  }).catch(function () { return received; });
}
/* "Alice: add more weight!" for the live card: only what was said about my most recent workout with this exercise. */
function nudgeFor(name) {
  var l = received.filter(function (r) { return r.ex === name && r.kind !== 'clap'; });
  if (!l.length) return '';
  var newest = null;
  (myCards || []).forEach(function (c) { if (c.k && c.names.indexOf(name) >= 0 && (!newest || +c.k > +newest)) newest = c.k; });
  if (newest) l = l.filter(function (r) { return r.k === newest; });
  else {                                                  // my cards aren't built yet: the latest workout reacted to, last 3 weeks
    var top = Math.max.apply(null, l.map(function (r) { return +r.k; }));
    l = l.filter(function (r) { return +r.k === top && top > Date.now() - 21 * 86400000; });
  }
  return l.length ? '<div class="note fnudge">💬 ' + saidLine(l) + '</div>' : '';
}
/* Everything friends said on one of my workouts (by its start time), for the workout editor. */
function receivedFor(start) {
  var k = String(Math.round(+start || 0)), l = received.filter(function (r) { return r.k === k; });
  if (!l.length) return '';
  return '<div class="prs" id="weReact"><b>' + TH('rx.friends') + '</b> ' + l.map(function (r) {
    return e(r.name) + (r.kind === 'clap' ? ' 👏' : ': ' + e(REACT[r.kind].say)) + (r.ex ? ' <small>(' + e(EX(r.ex)) + ')</small>' : '');
  }).join(' · ') + '</div>';
}

/* ---------- feed */
function feedSheet() {
  openSheet('<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><h2 style="margin:0;font-size:24px">' + TH('fr.title') + '</h2>' +
    '<div class="sbtns" style="flex:none"><button class="pri" id="sNew" style="min-width:0;padding:0 14px">' + TH('feed.post') + '</button><button id="sFr2" style="min-width:0;padding:0 14px">👥</button></div></div>' +
    '<div id="sFeed"><p class="sub">' + TH('soc.loading') + '</p></div><button class="finish" id="sMore" style="display:none">' + TH('feed.more') + '</button>');
  $('sNew').onclick = function () { shareSheet(null); };
  $('sFr2').onclick = function () { friendsSheet(); };
  var oldest = null;
  function page(before) {
    return api('GET', '/api/feed' + (before ? '?before=' + before : '')).then(function (j) {
      if (!$('sFeed')) return;
      if (!before) $('sFeed').innerHTML = '';
      if (!before && !j.posts.length) $('sFeed').innerHTML = '<p class="sub">' + TH('feed.empty') + '</p>';
      $('sFeed').insertAdjacentHTML('beforeend', j.posts.map(postHtml).join(''));
      if (j.posts.length) oldest = j.posts[j.posts.length - 1].created;
      $('sMore').style.display = j.posts.length >= 20 ? '' : 'none';
    }).catch(function (err) { if ($('sFeed')) $('sFeed').innerHTML = '<p class="sub">' + e(err.message) + '</p>'; });
  }
  $('sMore').onclick = function () { page(oldest); };
  $('sFeed').onclick = feedClick;
  page(null);
}
function feedClick(ev) {
  var b = ev.target.closest && ev.target.closest('[data-a]'); if (!b) return;
  var card = b.closest('.spost'), id = card && card.getAttribute('data-id'), a = b.getAttribute('data-a');
  if (a === 'prof') { if (!ev.target.closest('[data-a="del"]')) { buzz(); profileView(b.getAttribute('data-u')); } return; }
  if (a === 'like') {
    buzz();
    api('POST', '/api/posts/' + id + '/like').then(function (j) {
      b.className = j.liked ? 'on' : ''; b.innerHTML = (j.liked ? '♥' : '♡') + ' <span>' + j.likes + '</span>';
    }).catch(function (err) { toast(err.message); });
  } else if (a === 'com') {
    var box = card.querySelector('.scom');
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false; loadComments(card, id);
  } else if (a === 'del') {
    if (!confirm(T('feed.deleteAsk'))) return;
    api('DELETE', '/api/posts/' + id).then(function () { card.remove(); toastOk(T('feed.deleted')); renderHome(); }).catch(function (err) { toast(err.message); });
  } else if (a === 'cdel') {
    api('DELETE', '/api/comments/' + b.getAttribute('data-c')).then(function () { loadComments(card, id); }).catch(function (err) { toast(err.message); });
  } else if (a === 'csend') {
    var inp = card.querySelector('.scin input'), text = inp.value.trim(); if (!text) return;
    api('POST', '/api/posts/' + id + '/comments', {text: text}).then(function () { inp.value = ''; loadComments(card, id); }).catch(function (err) { toast(err.message); });
  }
}
function loadComments(card, id) {
  var box = card.querySelector('.scom');
  api('GET', '/api/posts/' + id + '/comments').then(function (j) {
    box.innerHTML = j.comments.map(function (c) {
      return '<div class="scrow">' + avatar(c.author, 'sm') + '<div><b>' + e(c.author.name) + ' · ' + e(ago(c.created)) + '</b>' + e(c.text).replace(/\n/g, '<br>') + '</div>' +
        (c.can_delete ? '<button data-a="cdel" data-c="' + e(c.id) + '" aria-label="' + TH('feed.delComment') + '">✕</button>' : '') + '</div>';
    }).join('') + '<div class="scin"><input class="txt" maxlength="300" placeholder="' + TH('feed.commentPh') + '"><button data-a="csend">' + TH('feed.send') + '</button></div>';
    var n = card.querySelector('[data-a="com"] span'); if (n) n.textContent = j.comments.length;
  }).catch(function (err) { box.innerHTML = '<p class="sub">' + e(err.message) + '</p>'; });
}

/* ---------- share a workout / progress photo */
function latestWorkoutCard(summary) {
  if (!Store.workouts) return Promise.resolve(null);
  return Store.workouts().then(function (l) { return l.length ? Store.workout(l[0].id) : null; }).then(function (w) {
    if (!w) return null;
    return cardFor(w, summary);
  }).catch(function () { return null; });
}
function shareSheet(summary) {
  if (!token) { joinSheet(); return; }
  var blob = null, card = null;
  openSheet('<h2 style="margin:0 0 12px;font-size:24px">' + TH('sh.title') + '</h2>' +
    '<label class="stog" id="sIncW" style="display:none"><input type="checkbox" id="sInc"' + (summary ? ' checked' : '') + '><span id="sIncT">' + TH('sh.incLatest') + '</span></label>' +
    '<div id="sPrevW"></div>' +
    '<textarea class="txt" id="sCap" maxlength="500" placeholder="' + TH('sh.sayPh') + '" style="min-height:84px"></textarea>' +
    photoPicker('sPh', TH('sh.addPhoto')) +
    '<button class="log" id="sPost">' + TH('sh.post') + '</button><p class="sub" style="font-size:12.5px;margin:8px 0 0">' + TH('sh.only') + '</p>');
  wirePicker('sPh', false, function (b) { blob = b; });
  latestWorkoutCard(summary).then(function (c) {
    card = c; if (!c || !$('sIncW')) return;
    $('sIncW').style.display = ''; $('sIncT').textContent = T('sh.include', {title: c.title, date: c.date});
    function show() { $('sPrevW').innerHTML = $('sInc').checked ? workoutCard(c) : ''; }
    $('sInc').onchange = show; show();
  });
  $('sPost').onclick = function () {
    var caption = $('sCap').value.trim(), w = card && $('sInc') && $('sInc').checked ? card : null;
    if (!caption && !w && !blob) { toast(T('sh.needSomething')); return; }
    var btn = this; btn.disabled = true; btn.textContent = T(blob ? 'sh.uploading' : 'sh.posting');
    api('POST', '/api/posts', {caption: caption || (w ? '' : '📸'), workout: w}).then(function (j) {
      return blob ? api('PUT', '/api/posts/' + j.post.id + '/photo', undefined, blob) : j;
    }).then(function () {
      buzz([10, 40, 10]); closeSheet(); toastOk(T('sh.shared')); renderHome();
    }).catch(function (err) { toast(err.message); btn.disabled = false; btn.textContent = T('sh.post'); });
  };
}

/* run fn once the home screen is showing with no sheet open (e.g. after first-run onboarding) */
function whenQuiet(fn) {
  var t = setInterval(function () {
    var sh = $('sheet'), home = $('home');
    if (sh && sh.classList.contains('on')) return;
    if (home && !home.classList.contains('on')) return;
    clearInterval(t); fn();
  }, 1200);
}

/* ---------- boot */
function init() {
  styles();
  var m = location.hash.match(/friend=([A-Za-z0-9-]{8,9})/);
  if (m) pendingInvite = m[1].toUpperCase();
  if (!enabled()) { renderHome(); return Promise.resolve(); }
  var lg = location.hash.match(/social-login=([A-Za-z0-9_-]{20,80})/), loginP = Promise.resolve();
  if (lg) {   // restore a friends login from a one-off link (keep that link private)
    try { history.replaceState(null, '', location.pathname + location.search); } catch (err) {}
    loginP = Promise.all([Store.set('socialToken', lg[1]), Store.set('socialMe', null)]);
  }
  return loginP.then(function () { return Promise.all([Store.get('socialToken'), Store.get('socialMe')]); }).then(function (v) {
    token = v[0] || null; me = v[1] || null;
    renderHome();
    Store.get('socialShare').then(function (x) { shareOn = x !== false; }, function () {});
    Store.get('socialShareRoutines').then(function (x) { shareRoutines = x === true; }, function () {});
    if (window.GymProfile) GymProfile.refreshPhotos();
    if (token) api('GET', '/api/me').then(function (j) { remember(null, j.me); if (j.owner) { owner = {dashboard_url: j.dashboard_url || ''}; renderHome(); linkOwner(); } if (pendingInvite) acceptInvite(); if (j.me && j.me.hasBackup) maybeOfferCloud(); setTimeout(sync, 1500); }).catch(function () {});
    else if (pendingInvite) whenQuiet(joinSheet);
  });
}
window.Social = {sync: sync, init: init, renderHome: renderHome, share: shareSheet, feed: feedSheet, friends: friendsSheet,
  joined: function () { return !!token; }, enabled: enabled, profile: profileView,
  sharing: function () { return shareOn; }, setSharing: setSharing, shareRoutines: function () { return shareRoutines; }, setShareRoutines: setShareRoutines, setPhotoPublic: setPhotoPublic, syncPhotos: syncPhotos,
  api: api, nudge: nudgeFor, receivedFor: receivedFor, loadReceived: loadReceived};
})();
