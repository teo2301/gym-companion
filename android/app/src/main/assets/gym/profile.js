/* Sollevo profiles (1.19): your own profile screen and the pieces friends' profiles share.
 *
 * GymProfile.open()             own profile screen (#me): training calendar (tap a day to see it, add a workout on
 *                               any past day, edit / delete that day's workouts), progress photos timeline (each photo
 *                               Public = friends can see it, or Private = this phone only), Share my stats switch.
 * GymProfile.timeline(box, items, opts)   dated photo timeline (own + friends'), newest/oldest toggle, tap to enlarge.
 * GymProfile.calList(workouts)  Store.workouts() rows -> GymCal entries.
 *
 * Everything from a friend (titles, dates, image URLs) is put in with DOM nodes + textContent, never HTML strings.
 * Needs: GymCal (calendar.js), GymPhoto (photo.js), Store, workoutEditor, show/buzz/toast/toastOk (index.html).
 */
(function () {
'use strict';
var ORDER_KEY = 'gymTlOrder';
var repPhoto = null;                       // the progress photo an Update picker is replacing
function T(k, v) { return window.I18n ? I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? I18n.h(k, v) : k; }

function q(id) { return document.getElementById(id); }
function el(tag, cls, text, parent) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
/* The Android shell can open the system file manager for images. A browser's plain file input already
 * offers Files/Downloads, so the marker type is only added when the shell says it understands it. */
function filesPicker() {
  try { return !!(window.GymBridge && typeof window.GymBridge.filesSupported === 'function' && window.GymBridge.filesSupported()); }
  catch (e) { return false; }
}
function niceDate(ds) { return new Date(ds + 'T12:00:00').toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'}); }

function styles() {
  if (q('profCss')) return;
  var s = document.createElement('style'); s.id = 'profCss';
  s.textContent = [
    '.mehead{display:flex;align-items:center;gap:14px;background:var(--card);border-radius:20px;padding:14px;margin-bottom:12px}',
    '.mehead .ini{width:56px;height:56px;border-radius:50%;background:var(--card2);color:var(--volt);font-weight:900;font-size:22px;display:flex;align-items:center;justify-content:center;flex:none}',
    '.mehead b{display:block;font-size:20px;overflow-wrap:anywhere}.mehead small{color:var(--dim);font-size:13px}',
    '.tlbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 10px}',
    '.tlbar .pgseg{margin:0}',
    '.tladd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}',
    '.tladd label.pick{height:42px;padding:0 14px;border-radius:12px;background:var(--volt);color:#0c0e12;font-weight:800;display:flex;align-items:center;cursor:pointer}',
    '.tladd label.pick input{display:none}.tladd input[type=date]{margin:0;height:42px;flex:1;min-width:130px}',
    '.tladd label.alt{background:var(--card2);color:var(--text)}',
    '.tlday{color:var(--dim);font-size:12.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;margin:12px 2px 6px}',
    '.tlrow{display:flex;gap:10px;align-items:center;background:var(--card2);border-radius:14px;padding:8px;margin-bottom:6px}',
    '.tlimg{width:72px;height:96px;border-radius:10px;object-fit:cover;flex:none;background:#05070a;padding:0;border:0;cursor:zoom-in}',
    '.tlimg img{width:100%;height:100%;object-fit:cover;border-radius:10px;display:block}',
    '.tlinfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;align-items:flex-start}',
    '.tlbadge{font-size:11.5px;font-weight:800;border-radius:8px;padding:3px 7px;background:rgba(var(--volt-rgb),.14);color:var(--volt)}',
    '.tlbadge.prog{background:rgba(51,140,237,.16);color:#8cc2ff}',
    '.tlvis{display:flex;border-radius:10px;overflow:hidden;background:var(--bg2)}',
    '.tlvis button{height:32px;padding:0 10px;font-size:12.5px;font-weight:800;color:var(--dim)}',
    '.tlvis button.on{background:var(--volt);color:#0c0e12}.tlvis button.on.priv{background:var(--line);color:var(--text)}',
    '.tlvis button:disabled{opacity:.5}',
    '.tlstate{font-size:12px;color:var(--dim)}',
    '.tlacts{display:flex;gap:8px;flex-wrap:wrap;margin-top:2px}',
    '.tlacts button{min-height:44px;padding:0 14px;border-radius:12px;background:var(--bg2);color:var(--text);font-size:13px;font-weight:800}',
    '.tlacts button:disabled{opacity:.5}',
    '.tlacts button:active{transform:scale(.97)}',
    '#lbox{position:fixed;inset:0;z-index:200;background:rgba(5,7,10,.96);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px}',
    '#lbox img{max-width:100%;max-height:82vh;border-radius:12px;object-fit:contain}',
    '#lbox p{color:var(--text);margin:12px 0 0;font-weight:700;text-align:center}#lbox button{position:absolute;top:14px;right:14px;width:44px;height:44px;border-radius:22px;background:var(--card2);color:var(--text);font-size:20px}',
    '.mesw{display:flex;align-items:center;gap:10px;font-size:15px;padding:4px 0}.mesw input{width:22px;height:22px;accent-color:var(--volt);flex:none}',
    '.mehint{color:var(--dim);font-size:13px;margin:6px 0 0}'
  ].join('\n');
  document.head.appendChild(s);
}

/* ---------- lightbox */
function enlarge(src, caption) {
  var old = q('lbox'); if (old) old.remove();
  var box = el('div', null, null, document.body); box.id = 'lbox';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', T('pro.photo'));
  var img = el('img', null, null, box); img.src = src; img.alt = caption || T('pro.photo');
  if (caption) el('p', null, caption, box);
  var x = el('button', null, '✕', box); x.setAttribute('aria-label', T('pro.close'));
  box.onclick = function () { box.remove(); };
}

/* ---------- photo timeline (own + friends') */
/* items: [{kind: 'progress'|'character', id, date, src, lv, pub}]
 * opts: {key, editable, joined, onShare(item, pub, btns), onDelete(item), emptyText} */
function timeline(box, items, opts) {
  opts = opts || {};
  styles();
  box.textContent = '';
  var order = lsGet(ORDER_KEY) === 'old' ? 'old' : 'new';
  var bar = el('div', 'tlbar', null, box);
  var seg = el('div', 'pgseg', null, bar); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', T('pro.order'));
  [['new', T('pro.newest')], ['old', T('pro.oldest')]].forEach(function (o) {
    var b = el('button', o[0] === order ? 'on' : '', o[1], seg); b.setAttribute('data-order', o[0]);
    b.setAttribute('aria-pressed', o[0] === order ? 'true' : 'false');
    b.onclick = function () { if (window.buzz) buzz(); lsSet(ORDER_KEY, o[0]); timeline(box, items, opts); };
  });
  var list = (items || []).filter(function (p) { return p && p.src && /^\d{4}-\d{2}-\d{2}$/.test(p.date); }).slice();
  list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  if (order === 'new') list.reverse();
  if (!list.length) { el('p', 'cempty', opts.emptyText || T('pro.noPhotos'), box); return; }
  var day = null;
  list.forEach(function (p) {
    if (p.date !== day) { day = p.date; el('div', 'tlday', niceDate(day), box).setAttribute('data-tlday', day); }
    var row = el('div', 'tlrow', null, box);
    row.setAttribute('data-photo', p.id); row.setAttribute('data-kind', p.kind);
    var cap = p.kind === 'character' ? (p.lv ? T('pro.cap.charLv', {lv: p.lv, date: niceDate(p.date)}) : T('pro.cap.char', {date: niceDate(p.date)}))
      : T('pro.cap.progress', {date: niceDate(p.date)});
    var th = el('button', 'tlimg', null, row); th.setAttribute('aria-label', T('pro.enlarge', {cap: cap}));
    var im = el('img', null, null, th); im.src = p.src; im.alt = cap; im.loading = 'lazy';
    th.onclick = function () { if (window.buzz) buzz(); enlarge(p.src, cap); };
    var info = el('div', 'tlinfo', null, row);
    el('span', 'tlbadge' + (p.kind === 'character' ? '' : ' prog'), p.kind === 'character' ? (p.lv ? T('pro.badge.charLv', {lv: p.lv}) : T('pro.badge.char')) : T('pro.badge.progress'), info);
    if (opts.editable) {
      if (opts.joined) {
        var vis = el('div', 'tlvis', null, info); vis.setAttribute('role', 'group'); vis.setAttribute('aria-label', T('pro.whoCanSee'));
        var bPriv = el('button', p.pub ? '' : 'on priv', T('pro.private'), vis), bPub = el('button', p.pub ? 'on' : '', T('pro.public'), vis);
        bPriv.setAttribute('data-vis', 'private'); bPub.setAttribute('data-vis', 'public');
        bPriv.setAttribute('aria-pressed', p.pub ? 'false' : 'true'); bPub.setAttribute('aria-pressed', p.pub ? 'true' : 'false');
        var btns = [bPriv, bPub];
        bPriv.onclick = function () { if (p.pub && opts.onShare) opts.onShare(p, false, btns); };
        bPub.onclick = function () { if (!p.pub && opts.onShare) opts.onShare(p, true, btns); };
        el('span', 'tlstate', p.pub ? T('pro.friendsSee') : T('pro.onlyPhone'), info);
      } else el('span', 'tlstate', T('pro.privateOnly'), info);
      if (opts.onReplace || opts.onDelete) {
        var acts = el('div', 'tlacts', null, info);
        if (opts.onReplace && p.kind === 'progress') {     // a character photo is re-framed in Settings → Character
          var rep = el('button', null, T('pro.update'), acts); rep.setAttribute('data-rep', p.id);
          rep.setAttribute('aria-label', T('pro.updateAria'));
          rep.onclick = function () { opts.onReplace(p); };
        }
        if (opts.onDelete) {
          var del = el('button', null, T('pro.remove'), acts); del.setAttribute('data-del', p.id);
          del.onclick = function () { opts.onDelete(p); };
        }
      }
    }
  });
}

/* ---------- calendar entries from Store.workouts() */
/* `names` (optional) = {workout id: [exercise names]} so the calendar's Table view can search them. */
function calList(ws, names) {
  return (ws || []).map(function (w) {
    return {date: w.date_str, title: w.title, minutes: w.duration_min || 0, volume: w.total_volume_kg || 0, sets: w.total_sets || 0,
      id: w.id, editable: w.editable !== false, start: w.start,
      note: w.note || '', exercises: (names && names[w.id]) || []};
  });
}

/* ---------- own profile screen */
function ensureScreen() {
  if (q('me')) return;
  var sec = document.createElement('section'); sec.className = 'screen'; sec.id = 'me';
  sec.innerHTML = '<div class="wrap"><div class="navhead"><h1>' + TH('nav.me') + '</h1>' +
    '<button class="setbtn navsearch" id="navSearchMe" type="button" aria-label="' + TH('nav.searchHint') + '">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg><span>' + TH('nav.search') + '</span></button></div>' +
    '<div class="metools">' +
    '<button class="pgopen" id="settingsBtn" type="button"><span>' + TH('settings.title') + '</span></button>' +
    '<button class="pgopen" id="meHelp" type="button"><span>' + TH('help.title') + '</span></button></div>' +
    '<div id="meHead"></div>' +
    '<div class="pgcard" id="meAchCard" style="display:none"><div class="pgch"><h3>' + TH('pv.achievements') + '</h3></div><div id="meAch"></div></div>' +
    '<div class="pgcard" id="meTrophyCard" style="display:none"><div class="pgch"><h3>' + TH('prog.trophyWall') + '</h3></div>' +
    '<p class="pgsub">' + TH('pro.trophySub') + '</p>' +
    '<button class="pgopen" id="meTrophy"><span>' + TH('pro.trophySee') + '</span></button></div>' +
    '<div id="dashSec" style="display:none"><div class="labelrow"><div class="label">' + TH('pro.webDash') + '</div></div><div id="dashBox"></div></div>' +
    '<div id="devSec" style="display:none"><div class="labelrow"><div class="label">' + TH('pro.otherDevices') + '</div></div><div id="devBox"></div></div>' +
    '<div class="pgcard"><div class="pgch"><h3>' + TH('pv.photos') + '</h3></div><p class="pgsub" id="mePhSub"></p>' +
    '<div class="tladd"><label class="pick">' + TH('pro.addPhoto') + '<input type="file" accept="image/*" id="mePhIn"></label>' +
    '<label class="pick alt">' + TH('pro.fromFiles') + '<input type="file" id="mePhFiles"></label>' +
    '<input type="file" id="mePhRep" hidden>' +
    '<input class="txt" type="date" id="mePhDate" aria-label="' + TH('pro.photoDate') + '"></div><div id="mePh"></div></div>' +
    '<div class="pgcard" id="meShareCard"><div class="pgch"><h3>' + TH('pro.sharing') + '</h3></div><div id="meShare"></div></div></div>';
  var home = q('home'); home.parentNode.insertBefore(sec, home.nextSibling);
  q('settingsBtn').onclick = function () { if (window.buzz) buzz(); window.settingsSheet(); };
  q('meHelp').onclick = function () { if (window.buzz) buzz(); window.helpSheet(); };
  q('mePhDate').max = today(); q('mePhDate').value = today();
  if (filesPicker()) {
    q('mePhFiles').accept = 'image/*,application/x-gym-files';
    q('mePhRep').accept = 'image/*,application/x-gym-files';
  }
  /* A picked photo is added for the date above. "From files" uses a plain file input (no accept) so the
     phone's file manager/Downloads is offered too, not only the gallery/cloud photo picker. */
  function addPhoto(f, input) {
    if (!f) return;
    var d = q('mePhDate').value || today();
    if (d > today()) { toast(T('pro.pastDate')); input.value = ''; return; }
    GymPhoto.addProgress(f, d).then(function () { input.value = ''; toastOk(T('pro.added')); drawPhotos(); })
      .catch(function () { input.value = ''; toast(T('pro.readFail')); });
  }
  function pickedPhoto(input, then) {
    var f = input.files && input.files[0];
    if (!f) return;
    if (f.type && f.type.indexOf('image/') !== 0) { input.value = ''; toast(T('pro.chooseImage')); return; }
    then(f);
  }
  q('mePhIn').onchange = function () { pickedPhoto(this, function (f) { addPhoto(f, q('mePhIn')); }); };
  q('mePhFiles').onchange = function () { pickedPhoto(this, function (f) { addPhoto(f, q('mePhFiles')); }); };
  q('mePhRep').onchange = function () {
    var input = this, p = repPhoto; repPhoto = null;
    pickedPhoto(input, function (f) { replaceProgress(p, f); });
    input.value = '';
  };
}
function close() { window.show('home'); if (typeof window.render === 'function') window.render(); }
function open() {
  if (!window.Store) return;
  styles(); ensureScreen();
  if (window.Progress && Progress.styles) Progress.styles();
  window.show('me');
  drawHead(); drawPhotos(); drawShare(); drawAch(); drawTrophy();
  if (window.Social) Social.renderHome();     // fills the Web dashboard / Other devices cards in Me
}
function visible() { var s = q('me'); return !!(s && s.classList.contains('on')); }
function refresh() { if (visible()) { drawHead(); drawAch(); drawTrophy(); } }

function tierName(t) {
  if (!window.I18n) return t;
  return t === 'Untrained' ? T('lv.untrained') : I18n.tOr('level.' + String(t).toLowerCase(), t);
}
function drawHead() {
  Promise.all([Store.get('socialMe'), Store.get('userName')]).then(function (v) {
    var name = String((v[0] && v[0].name) || v[1] || '').trim(), box = q('meHead'); box.textContent = '';
    var h = el('div', 'mehead', null, box);
    if (window.GymBg && GymBg.head) GymBg.head(h);       // phase Q: the chosen scene, dimmed behind the name
    el('span', 'ini', (name || '?').split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase(), h);
    var t = el('div', null, null, h);
    el('b', null, name || T('pro.you'), t);
    var o = (window.prog && prog.overall) || null;
    el('small', null, o ? T('pro.lvTier', {lv: o.lv, tier: tierName(o.tier)}) : T('pro.headSub'), t);
    el('small', 'mebadge', '', t).id = 'meBadge';       // the achievements badge (achieve.js fills it)
  }).catch(function () {});
}
/* ---------- calendar entries from Store.workouts() */
/* `box` is wherever the calendar lives now (Progress → Charts). */
function renderCalendar(box) {
  if (!box || !Store.workouts) return;
  /* phase V: the Table view searches the workout's exercise names, so the calendar gets them here
   * (Store.workouts() carries no exercises; the canonical sessions do). */
  Promise.all([Store.workouts(), Store.sessions ? Store.sessions() : []]).then(function (v) {
    var names = {};
    (v[1] || []).forEach(function (s) { if (s && s.id && s.exercises) names[s.id] = Object.keys(s.exercises); });
    GymCal.render(box, calList(v[0], names), {key: 'own', editable: true,
      onAdd: function (date) { window.workoutEditor(null, {date: date}); },
      onOpen: function (id) { window.workoutEditor(id); }});
  }).catch(function () { box.innerHTML = '<p class="cempty">' + TH('pro.loadFail') + '</p>'; });
}
/* Update (replace) a progress photo's picture from a file: keep its date and Public/Private state. If it is
 * Public, take the old copy off the friends server before the swap and put the new one up after it. */
function replaceProgress(p, f) {
  if (!p || !f || !window.GymPhoto) return;
  var wasPub = !!(p.pub && window.Social);
  var step = wasPub ? Social.setPhotoPublic('progress', p.id, false) : Promise.resolve();
  step.then(function () { return GymPhoto.replaceProgress(p.id, f); })
    .then(function () { return wasPub ? Social.setPhotoPublic('progress', p.id, true) : null; })
    .then(function () { toastOk(T(wasPub ? 'pro.updatedPub' : 'pro.updatedPriv')); drawPhotos(); })
    .catch(function (err) { toast((err && err.message) || T('pro.updateFail')); drawPhotos(); });
}
function drawPhotos() {
  var box = q('mePh'); if (!box || !window.GymPhoto) return;
  var joined = !!(window.Social && Social.joined());
  q('mePhSub').textContent = joined
    ? T('pro.subJoined')
    : T('pro.subLocal');
  GymPhoto.timeline().then(function (list) {
    timeline(box, list.map(function (p) { return {kind: p.kind, id: p.id, date: p.date, src: p.img, lv: p.lv, pub: p.pub}; }), {
      key: 'own', editable: true, joined: joined,
      emptyText: T('pro.emptyOwn'),
      onShare: function (p, pub, btns) {
        btns.forEach(function (b) { b.disabled = true; });
        Social.setPhotoPublic(p.kind, p.id, pub).then(function () {
          toastOk(T(pub ? 'pro.nowPublic' : 'pro.nowPrivate')); drawPhotos();
        }).catch(function (err) { btns.forEach(function (b) { b.disabled = false; }); toast(err.message || T('pro.changeFail')); });
      },
      onReplace: function (p) {
        repPhoto = p;
        var inp = q('mePhRep');
        if (!inp) return;
        inp.value = '';
        inp.click();
      },
      onDelete: function (p) {
        if (!confirm(T(p.pub ? 'pro.delConfirmPub' : 'pro.delConfirm'))) return;
        (p.pub ? Social.setPhotoPublic(p.kind, p.id, false) : Promise.resolve())
          .then(function () { return p.kind === 'character' ? GymPhoto.remove(p.id) : GymPhoto.removeProgress(p.id); })
          .then(function () {
            toastOk(T('pro.deleted')); drawPhotos();
            if (p.kind === 'character' && typeof window.renderLifter === 'function') window.renderLifter();   // the card falls back to the next photo / cartoon
            if (window.Progress && Progress.refreshEvolution) Progress.refreshEvolution();
          }).catch(function (err) { toast(err.message || T('pro.delFail')); });
      }});
  }).catch(function () { box.innerHTML = '<p class="cempty">' + TH('pro.photosUnavail') + '</p>'; });
}
function drawShare() {
  var box = q('meShare'); if (!box) return; box.textContent = '';
  var card = q('meShareCard');
  if (!(window.Social && Social.enabled())) { card.style.display = 'none'; return; }
  card.style.display = '';
  if (!Social.joined()) { el('p', 'mehint', T('pro.notJoined'), box); return; }
  var lab = el('label', 'mesw', null, box), cb = el('input', null, null, lab); cb.type = 'checkbox'; cb.id = 'meShareStats';
  el('span', null, T('pro.shareStats'), lab);
  cb.checked = Social.sharing();
  var hint = el('p', 'mehint', null, box);
  function say() { hint.textContent = cb.checked ? T('pro.shareOnHint') : T('pro.shareOffHint'); }
  say();
  cb.onchange = function () {
    cb.disabled = true;
    Social.setSharing(cb.checked).then(function () { cb.disabled = false; say(); toastOk(T(cb.checked ? 'pro.sharingOn' : 'pro.sharingOff')); })
      .catch(function (err) { cb.disabled = false; cb.checked = !cb.checked; say(); toast(err.message); });
  };
  var labR = el('label', 'mesw', null, box), cbR = el('input', null, null, labR); cbR.type = 'checkbox'; cbR.id = 'meShareRout';
  el('span', null, T('pro.shareRoutines'), labR);
  cbR.checked = Social.shareRoutines();
  cbR.onchange = function () {
    cbR.disabled = true;
    Social.setShareRoutines(cbR.checked).then(function () { cbR.disabled = false; toastOk(T(cbR.checked ? 'pro.sharingOn' : 'pro.sharingOff')); })
      .catch(function (err) { cbR.disabled = false; cbR.checked = !cbR.checked; toast(err.message); });
  };
  el('p', 'mehint', T('pro.photosOneByOne'), box);
}

/* Achievements card (phase D): derived in achieve.js, hidden until at least one is earned.
 * The badge also sits under the name in the head. Device-only on purpose (it needs every set,
 * which the server-linked owner mode does not keep on the phone). */
function drawAch() {
  var box = q('meAch'), card = q('meAchCard');
  if (!box || !card) return;
  if (!(window.Achieve && Achieve.renderProfile)) { card.style.display = 'none'; return; }
  Achieve.renderProfile(box, card);
}

/* Trophy wall (phase S): one button, shown only once there is a workout to fill the wall with.
 * The screen itself is trophy.js; it reads the same engines Progress uses. */
function drawTrophy() {
  var card = q('meTrophyCard'), btn = q('meTrophy');
  if (!card || !btn) return;
  if (!(window.Trophy && Trophy.has)) { card.style.display = 'none'; return; }
  btn.onclick = function () { if (window.buzz) buzz(); Trophy.open({back: function () { open(); }}); };
  Trophy.has().then(function (yes) { card.style.display = yes ? '' : 'none'; }, function () { card.style.display = 'none'; });
}

window.GymProfile = {open: open, close: close, refresh: refresh, timeline: timeline, calList: calList, enlarge: enlarge,
  renderCalendar: renderCalendar,
  refreshPhotos: function () { if (visible()) drawPhotos(); },
  refreshBg: function () { if (visible()) drawHead(); }};
})();
