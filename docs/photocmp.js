/* Sollevo — Progress photo compare (phase J).
 *
 * The Progress "Your evolution" card compares any two saved photos on the phone: character photos
 * (GymPhoto.data().photos) or progress photos (data().progress), as a before/after slider or side by side.
 * Under each photo it shows the bodyweight from the nearest weigh-in within 7 days and, for a progress
 * photo, the waist from the nearest body measurement within 7 days (phase K's bodyLog) when there is one.
 * Device-only: it reads GymPhoto's on-device store plus the local bwLog/bodyLog; nothing is uploaded.
 * The card is hidden until there are two photos of the kind being shown.
 *
 * Photo data comes from GymPhoto.data(), which validates every field (dates, levels, base64 images), so
 * the markup is built from those cleaned values and image src is set on the element, never in a string.
 *
 * window.PhotoCmp = {mount, ...pure helpers}   — progress.js drawEvolution() calls mount().
 */
(function (global) {
'use strict';
var DAY = 86400000, NEAR_DAYS = 7;
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var KINDS = [['character', 'Character'], ['progress', 'Progress']];
var MODES = [['slider', 'Slider'], ['side', 'Side by side']];
var pick = {};                                  // {character:[ia,ib], progress:[ia,ib]} while the app is open

function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
function buzz(p) { try { if (global.navigator && global.navigator.vibrate) global.navigator.vibrate(p || 10); } catch (e) {} }
function q(id) { return document.getElementById(id); }
function num(x) { var v = parseFloat(x); return isFinite(v) ? v : null; }
function round1(v) { return String(Math.round(v * 10) / 10); }
function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function msOf(d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d == null ? '' : d)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; }
function fmtDate(d) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d == null ? '' : d));
  return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : String(d == null ? '' : d);
}

/* Nearest dated entry within `days` that carries a number in `key`; ties go to the entry before the date,
 * because that is the state at the time of the photo. `list` = [{date, kg}] or [{date, waist, ...}]. */
function near(list, date, days, key) {
  var t = msOf(date), lim = days == null ? NEAR_DAYS : days, best = null, bAbs = 0, bOff = 0;
  if (t == null || !Array.isArray(list)) return null;
  list.forEach(function (p) {
    if (!p || num(p[key || 'kg']) == null) return;
    var x = msOf(p.date); if (x == null) return;
    var off = Math.round((t - x) / DAY), a = Math.abs(off);   // off > 0 = entry before the photo
    if (a > lim) return;
    if (!best || a < bAbs || (a === bAbs && off > bOff)) { best = p; bAbs = a; bOff = off; }
  });
  return best;
}
function bwOn(log, date) { var p = near(log, date, NEAR_DAYS, 'kg'); return p ? num(p.kg) : null; }
function waistOn(log, date) { var p = near(log, date, NEAR_DAYS, 'waist'); return p ? num(p.waist) : null; }

/* "10 Oct 2026 · 81.5 kg" / progress adds "· waist 84 cm" when a measurement is within 7 days. */
function caption(kind, p, bwLog, bodyLog) {
  var date = p && p.date, bits = [fmtDate(date)];
  var kg = bwOn(bwLog, date); if (kg != null) bits.push(global.GymCore && global.GymCore.wTxt ? global.GymCore.wTxt(Math.round(kg * 10) / 10).replace(/(\.\d)\d+/, '$1') : round1(kg) + ' kg');
  if (kind === 'progress') { var w = waistOn(bodyLog, date); if (w != null) bits.push('waist ' + round1(w) + ' cm'); }
  return bits.join(' · ');
}
function tag(kind, p) { return kind === 'character' ? 'LV ' + p.lv + ' · ' + fmtDate(p.date) : fmtDate(p.date); }

function photos(d, kind) { return (d && (kind === 'progress' ? d.progress : d.photos)) || []; }

/* Which kind to show: the remembered one when it still has two photos, else the other if it can be
 * compared, else null (the card stays hidden). */
function activeKind(saved, d) {
  var ok = function (k) { return photos(d, k).length >= 2; };
  if (saved === 'progress' && ok('progress')) return 'progress';
  if (saved === 'character' && ok('character')) return 'character';
  if (ok('character')) return 'character';              // the card opened on character photos before phase J
  if (ok('progress')) return 'progress';
  return null;
}

/* The two photos to compare, oldest under the slider: defaults are first + last; the same index twice
 * falls back to the other end, and a reversed choice is normalised so `a` is always the earlier date. */
function pair(list, ia, ib) {
  if (!Array.isArray(list) || list.length < 2) return null;
  var n = list.length;
  ia = (typeof ia === 'number' && ia >= 0 && ia < n) ? Math.floor(ia) : 0;
  ib = (typeof ib === 'number' && ib >= 0 && ib < n) ? Math.floor(ib) : n - 1;
  if (ia === ib) ib = ia === n - 1 ? 0 : n - 1;
  var a = list[ia], b = list[ib];
  return a.date <= b.date ? {a: a, b: b, ia: ia, ib: ib} : {a: b, b: a, ia: ib, ib: ia};
}

function safeGet(k) {
  try {
    return global.Store && global.Store.get ? global.Store.get(k).then(function (v) { return v; }, function () { return null; }) : Promise.resolve(null);
  } catch (e) { return Promise.resolve(null); }
}

function options(list) {
  return list.map(function (p, i) { return '<option value="' + i + '">' + esc(fmtDate(p.date)) + '</option>'; }).join('');
}

function sliderHtml(pr, kind, bwLog, bodyLog) {
  return '<div class="evo"><img id="pcBase" alt="Earlier photo"><img id="pcTop" alt="Later photo">' +
    '<span class="evl l">' + esc(tag(kind, pr.a)) + '</span><span class="evl r">' + esc(tag(kind, pr.b)) + '</span>' +
    '<input type="range" id="pcRange" min="0" max="100" value="50" aria-label="Before and after"></div>' +
    '<div class="pccap"><div><b>Earlier</b>' + esc(caption(kind, pr.a, bwLog, bodyLog)) + '</div>' +
    '<div><b>Later</b>' + esc(caption(kind, pr.b, bwLog, bodyLog)) + '</div></div>';
}
function sideHtml(pr, kind, bwLog, bodyLog) {
  return '<div class="pcside">' + [[pr.a, 'pcS0', 'Earlier'], [pr.b, 'pcS1', 'Later']].map(function (x) {
    return '<figure class="pcf"><div class="pcfimg"><img id="' + x[1] + '" alt="' + x[2] + ' photo"></div>' +
      '<figcaption>' + esc(caption(kind, x[0], bwLog, bodyLog)) + '</figcaption></figure>';
  }).join('') + '</div>';
}

function draw(box, kind, d, bwLog, bodyLog) {
  var list = photos(d, kind);
  var mode = lsGet('gymPhotoMode') === 'side' ? 'side' : 'slider';
  var saved = pick[kind] || [0, list.length - 1];
  var pr = pair(list, saved[0], saved[1]);
  if (!pr) return;
  pick[kind] = [pr.ia, pr.ib];
  function can(k) { return photos(d, k).length >= 2; }

  box.innerHTML = '<div class="pcseg" id="pcKind" role="group" aria-label="Photo type">' +
      KINDS.map(function (k) {
        return '<button type="button" data-k="' + k[0] + '" aria-pressed="' + (k[0] === kind) + '" class="' + (k[0] === kind ? 'on' : '') + '"' +
          (can(k[0]) ? '' : ' disabled title="Add two photos to compare"') + '>' + k[1] + '</button>';
      }).join('') + '</div>' +
    '<div class="pcseg" id="pcMode" role="group" aria-label="Compare style">' +
      MODES.map(function (m) {
        return '<button type="button" data-m="' + m[0] + '" aria-pressed="' + (m[0] === mode) + '" class="' + (m[0] === mode ? 'on' : '') + '">' + m[1] + '</button>';
      }).join('') + '</div>' +
    '<div class="evosel"><select id="pcA" aria-label="First photo">' + options(list) + '</select>' +
      '<select id="pcB" aria-label="Second photo">' + options(list) + '</select></div>' +
    '<div id="pcView"></div>';

  var sA = q('pcA'), sB = q('pcB');
  if (sA && sB) {
    sA.value = String(pr.ia); sB.value = String(pr.ib);
    sA.onchange = sB.onchange = function () {
      pick[kind] = [+sA.value, +sB.value];
      buzz(); draw(box, kind, d, bwLog, bodyLog);
    };
  }
  var kb = q('pcKind');
  if (kb) kb.onclick = function (ev) {
    var t = ev.target, k = t && t.getAttribute && t.getAttribute('data-k');
    if (!k || t.disabled || k === kind || !can(k)) return;
    lsSet('gymPhotoKind', k); buzz(); draw(box, k, d, bwLog, bodyLog);
  };
  var mb = q('pcMode');
  if (mb) mb.onclick = function (ev) {
    var t = ev.target, m = t && t.getAttribute && t.getAttribute('data-m');
    if (!m || m === mode) return;
    lsSet('gymPhotoMode', m); buzz(); draw(box, kind, d, bwLog, bodyLog);
  };

  var view = q('pcView');
  if (!view) return;
  view.innerHTML = mode === 'side' ? sideHtml(pr, kind, bwLog, bodyLog) : sliderHtml(pr, kind, bwLog, bodyLog);
  if (mode === 'side') {
    var s0 = q('pcS0'), s1 = q('pcS1');
    if (s0) s0.src = pr.a.img;
    if (s1) s1.src = pr.b.img;
    return;
  }
  var base = q('pcBase'), top = q('pcTop'), range = q('pcRange');
  if (!base || !top || !range) return;
  base.src = pr.a.img; top.src = pr.b.img;
  function clip() { top.style.clipPath = 'inset(0 ' + (100 - (+range.value)) + '% 0 0)'; }
  range.oninput = clip;
  clip();
}

/** Mount inside the Progress "Your evolution" card: `box` = #pg_evo, `cardEl` = its .pgcard. */
function mount(box, cardEl) {
  if (!box) return Promise.resolve(false);
  cardEl = cardEl || box.parentNode;
  var tab = cardEl && cardEl.querySelector ? cardEl.querySelector('.pgtab') : null;
  if (tab) tab.style.display = 'none';                    // a photo comparison has no table view
  if (cardEl) cardEl.style.display = 'none';              // shown only once two photos of a kind exist
  if (!global.GymPhoto || !global.GymPhoto.data) return Promise.resolve(false);
  return Promise.all([global.GymPhoto.data(), safeGet('bwLog'), safeGet('bodyLog')]).then(function (v) {
    var d = v[0] || {};
    var kind = activeKind(lsGet('gymPhotoKind'), d);
    if (!kind) { box.innerHTML = ''; return false; }
    if (cardEl) cardEl.style.display = '';
    draw(box, kind, d, v[1] || [], v[2] || []);
    return true;
  }).catch(function () { return false; });
}

global.PhotoCmp = {mount: mount, _photos: photos, _kind: activeKind, _pair: pair, _near: near,
  _bw: bwOn, _waist: waistOn, _caption: caption, _date: fmtDate};
})(window);
