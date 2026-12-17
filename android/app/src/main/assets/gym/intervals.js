/* i18n-keys: spr.mode.iv spr.mode.dl spr.mode.tt spr.mode.fr spr.phase.work spr.phase.rest */
/* Sollevo sprints: interval timer (work/rest rounds), distance reps, time trial and free stopwatch.
 * Timestamps drive every timer, so locking the phone or switching apps never drifts. Cues are sound + vibration
 * where available; iOS gets a full-panel colour cue because it ignores navigator.vibrate. */
(function () {
'use strict';
var MODES = ['iv', 'dl', 'tt', 'fr'];
var PRESETS = [[30, 15], [40, 20], [20, 10], [180, 60]];
var forcedKey = '';
var P = {key: null, mode: 'iv', on: 30, off: 15, rounds: 0, m: 100, reps: 6, rest: 60,
  phase: 'idle', phaseEnd: 0, remain: 0, paused: false, round: 1, workDone: 0, phaseLen: 0,
  tick: null, lock: null, distStart: 0, distElapsed: 0, repSec: '', restEnd: 0, km: ''};
try {   // remember the last protocol/inputs across sessions
  var saved = JSON.parse(localStorage.getItem('gymSprintPrefs') || 'null');
  if (saved) ['mode', 'on', 'off', 'rounds', 'm', 'reps', 'rest'].forEach(function (k) {
    if (k === 'mode' && MODES.indexOf(saved.mode) >= 0) P.mode = saved.mode;
    else if (k === 'rounds' && isFinite(+saved[k]) && +saved[k] >= 0) P.rounds = Math.round(+saved[k]);
    else if (k !== 'mode' && k !== 'rounds' && isFinite(+saved[k]) && +saved[k] > 0) P[k] = +saved[k];
  });
} catch (err) {}
function savePrefs() {
  try { localStorage.setItem('gymSprintPrefs', JSON.stringify({mode: P.mode, on: P.on, off: P.off, rounds: P.rounds, m: P.m, reps: P.reps, rest: P.rest})); } catch (err) {}
}

function T(k, v) { return window.I18n ? window.I18n.t(k, v) : k; }
function TH(k, v) { return window.I18n ? window.I18n.h(k, v) : k; }
function q(id) { return document.getElementById(id); }
function e(t) { return window.esc(String(t == null ? '' : t)); }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function now() { return Date.now(); }
function secLabel(s) { s = Math.max(0, s); return s >= 60 ? Math.floor(s / 60) + ':' + ('0' + Math.round(s % 60)).slice(-2) : N(s, 1); }
function N(x, d) { return window.I18n ? I18n.num(x, {maximumFractionDigits: d == null ? 1 : d, useGrouping: false}) : String(Math.round(x * 10) / 10); }
function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p || 20); } catch (err) {} }
var actx = null;
function audio() {
  try { if (!actx) { var A = window.AudioContext || window.webkitAudioContext; if (A) actx = new A(); }
    if (actx && actx.state === 'suspended') actx.resume(); } catch (err) {}
  return actx;
}
function beep(freq, ms) {
  var a = actx; if (!a) return;
  try {
    var o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = freq || 880; g.gain.value = 0.18;
    o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ms || 90) / 1000);
  } catch (err) {}
}
function countdownBeep(sec) { if (P._beeped === sec) return; P._beeped = sec;  if (sec === 3 || sec === 2 || sec === 1 || sec === 0) beep(sec === 0 ? 1320 : 880, sec === 0 ? 220 : 80); }
function acquireLock() {
  try { if (P.lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (l) { P.lock = l; l.addEventListener('release', function () { P.lock = null; }); }).catch(function () {}); } catch (err) {}
}
function releaseLock() { if (P.lock) { try { P.lock.release().catch(function () {}); } catch (err) {} P.lock = null; } }

/* ---------- styles */
(function styles() {
  if (q('sprintCss')) return;
  var s = document.createElement('style'); s.id = 'sprintCss';
  s.textContent = [
    '.spwrap{margin-top:6px}',
    '.spmode{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:10px}',
    '.spmode button{height:44px;border-radius:12px;background:var(--card2);color:var(--dim);font-weight:800;font-size:13px;padding:0 4px}',
    '.spmode button.on{background:var(--line);color:var(--text);box-shadow:inset 0 0 0 1.5px var(--volt)}',
    '.sptimer{width:100%;height:40px;border-radius:12px;background:var(--card2);color:var(--dim);font-weight:700;font-size:13px;margin-bottom:10px}',
    '.spclock{font:800 58px/1 ui-monospace,monospace;text-align:center;letter-spacing:.01em;margin:10px 0 4px}',
    '.spclock.ivclock-work{color:var(--volt)}.spclock.ivclock-rest{color:var(--text)}',
    '.spphase{text-align:center;font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:12px;color:var(--dim);margin-bottom:10px}',
    '.spworkbg{background:var(--volt)!important;color:#0c0e12!important}.sprestbg{background:var(--card2)!important;color:var(--text)!important}',
    '.spworkbg .spclock,.sprestbg .spclock,.spworkbg .spphase,.sprestbg .spphase{color:inherit}',
    '.sphint{color:var(--dim);font-size:12.5px;margin:-4px 2px 8px}',
    '.spchips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}.spchips button{height:38px;padding:0 12px;border-radius:12px;background:var(--card2);color:var(--dim);font-weight:700;font-size:13px}',
    '.spchips button.on{color:var(--text);box-shadow:inset 0 0 0 1.5px var(--volt)}',
    '.spgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}.spgrid.two{grid-template-columns:repeat(2,minmax(0,1fr))}',
    '.spgrid label{display:block;font-size:12px;color:var(--dim);font-weight:700}.spgrid input,.spgrid select{width:100%;margin:4px 0 0;height:44px;text-align:center;font-size:17px;background:var(--card2);border:0;border-radius:12px;color:var(--text)}',
    '.spbtns{display:grid;grid-template-columns:2fr 1fr 1fr;gap:8px;margin-bottom:10px}.spbtns.two{grid-template-columns:1fr 1fr}',
    '.spbtns button{height:50px;border-radius:15px;font-weight:800;font-size:15px;background:var(--card2);color:var(--text)}.spbtns button.go{background:var(--volt);color:#0c0e12}',
    '.spdone{display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:12px;background:var(--card2);margin-bottom:6px;font-size:14px}.spdone b{flex:1;min-width:0}.spdone .x{color:var(--dim);padding:4px 8px}'
  ].join('\n'); document.head.appendChild(s);
})();

function curEx() { return typeof window.curEx === 'function' ? window.curEx() : null; }
function isSprint(ex) {     // a sprint exercise, or any cardio machine switched to intervals (Treadmill → ⏱ Intervals)
  if (!ex) return false;
  if (window.GymCore && GymCore.isSprint && GymCore.isSprint(ex.name)) return true;
  return !!forcedKey && forcedKey === ((window.live && live.current) || 0) + ':' + ex.name;
}

function render(ex, idx) {
  var card = q('exCard'); if (!card || !isSprint(ex)) return;
  var panel = q('sprintPanel');
  if (!panel) { panel = document.createElement('div'); panel.id = 'sprintPanel'; panel.className = 'spwrap'; card.insertBefore(panel, q('logBtn')); }
  panel.style.display = '';
  if (window.Cardio) Cardio.hide();
  var key = idx + ':' + ex.name;
  if (P.key !== key) {
    resetTimer(); P.key = key;
    var spr = !!(window.GymCore && GymCore.isSprint && GymCore.isSprint(ex.name));
    panel.innerHTML = buildHtml(ex, spr); wire(panel, ex, idx, spr);
  }
  sync(ex, idx);
  if (P.tick) clearInterval(P.tick);
  P.tick = setInterval(function () { var x = curEx(); if (x && isSprint(x)) tick(x); }, 100);
  if (P.autostart) {                       // a preset tapped on the cardio panel: go straight into it
    var a = P.autostart; P.autostart = null;
    if (P.mode !== 'iv') { P.mode = 'iv'; draw(ex, idx); }
    startPreset(a[0], a[1]);
  }
}
function hide() {
  var p = q('sprintPanel'); if (p) p.style.display = 'none';
  if (P.tick) { clearInterval(P.tick); P.tick = null; }
  P.key = null;
}
function resetTimer() {
  P.phase = 'idle'; P.paused = false; P.remain = 0; P.phaseEnd = 0; P.round = 1; P.workDone = 0;
  P.distStart = 0; P.distElapsed = 0; P.repSec = ''; P.restEnd = 0; releaseLock();
}
function buildHtml(ex, spr) {
  return '<div class="spmode" id="spMode">' + MODES.map(function (m) {
      return '<button type="button" data-m="' + m + '">' + e(T('spr.mode.' + m)) + '</button>'; }).join('') + '</div>' +
    (spr ? '' : '<button type="button" class="sptimer" id="spTimer">' + e(T('spr.timer')) + '</button>') +
    '<div id="spBody"></div><div id="spDone"></div>';
}
function wire(panel, ex, idx, spr) {
  if (!spr && q('spTimer')) q('spTimer').onclick = function () {
    buzz(8); forcedKey = ''; resetTimer(); P.key = null;
    if (window.render) window.render();
  };
  q('spMode').onclick = function (ev) {
    var m = ev.target.getAttribute && ev.target.getAttribute('data-m'); if (!m) return;
    buzz(8); resetTimer(); P.mode = m; savePrefs(); draw(ex, idx);
  };
  draw(ex, idx);
}
function draw(ex, idx) {
  var b = q('spBody'); if (!b) return;
  Array.prototype.forEach.call(q('spMode').children, function (x) { x.classList.toggle('on', x.getAttribute('data-m') === P.mode); });
  if (P.mode === 'iv') {
    b.innerHTML = '<div id="spPanel">' +
      '<div class="spchips" id="spPresets">' + PRESETS.map(function (p) {
        return '<button type="button" data-on="' + p[0] + '" data-off="' + p[1] + '"' + (P.on === p[0] && P.off === p[1] ? ' class="on"' : '') + '>' + p[0] + '/' + p[1] + '</button>'; }).join('') + '</div>' +
      '<div class="spgrid"><label>' + e(T('spr.on')) + '<input id="spOn" class="num" type="number" inputmode="numeric" min="1" max="3600" value="' + P.on + '"></label>' +
      '<label>' + e(T('spr.off')) + '<input id="spOff" class="num" type="number" inputmode="numeric" min="0" max="3600" value="' + P.off + '"></label>' +
      '<label>' + e(T('spr.rounds')) + '<input id="spRounds" class="num" type="number" inputmode="numeric" min="0" max="100" value="' + (P.rounds || '') + '" placeholder="∞"></label></div>' +
      '<p class="sphint">' + e(T('spr.presetHint')) + '</p>' +
      '<div class="spclock" id="spClock">' + secLabel(P.on) + '</div><div class="spphase" id="spPhase">' + e(T('spr.ready')) + '</div>' +
      '<div class="spbtns" id="spBtns"></div></div>';
    q('spPresets').onclick = function (ev) {
      var t = ev.target; if (!t.getAttribute || !t.getAttribute('data-on')) return;
      startPreset(+t.getAttribute('data-on'), +t.getAttribute('data-off'));
    };
    ['spOn', 'spOff', 'spRounds'].forEach(function (id) {
      q(id).addEventListener('input', function () {
        if (P.phase !== 'idle') return;
        P.on = Math.max(1, Math.round(num(q('spOn').value, 30)));
        P.off = Math.max(0, Math.round(num(q('spOff').value, 15)));
        P.rounds = Math.max(0, Math.round(num(q('spRounds').value, 0)));
        Array.prototype.forEach.call(q('spPresets').children, function (x) { x.classList.toggle('on', +x.getAttribute('data-on') === P.on && +x.getAttribute('data-off') === P.off); });
        q('spClock').textContent = secLabel(P.on); savePrefs();
      });
    });
    drawIvBtns();
  } else if (P.mode === 'dl') {
    b.innerHTML = '<div class="spgrid"><label>' + e(T('spr.reps')) + '<input id="spReps" class="num" type="number" inputmode="numeric" min="1" max="60" value="' + P.reps + '"></label>' +
      '<label>' + e(T('spr.metres')) + '<input id="spM" class="num" type="number" inputmode="numeric" min="10" max="10000" value="' + P.m + '"></label>' +
      '<label>' + e(T('spr.restSec')) + '<input id="spRest" class="num" type="number" inputmode="numeric" min="0" max="600" value="' + P.rest + '"></label></div>' +
      '<div class="spclock" id="spClock">0.0</div><div class="spphase" id="spPhase">' + e(T('spr.ready')) + '</div>' +
      '<div class="spgrid two"><label>' + e(T('spr.repTime')) + '<input id="spRepTime" class="num" type="number" inputmode="decimal" step="0.1" min="0" placeholder="' + e(T('spr.auto')) + '"></label>' +
      '<label>&nbsp;<div id="spRepCount" style="text-align:center;padding-top:10px;font-weight:700"></div></label></div>' +
      '<div class="spbtns two" id="spBtns"></div>';
    ['spReps', 'spM', 'spRest'].forEach(function (id) { q(id).addEventListener('input', function () {
      P.reps = Math.max(1, Math.round(num(q('spReps').value, 6))); P.m = Math.max(10, Math.round(num(q('spM').value, 100))); P.rest = Math.max(0, Math.round(num(q('spRest').value, 60))); savePrefs(); }); });
    q('spRepTime').addEventListener('input', function () { P.repSec = q('spRepTime').value; });
    drawDlBtns();
  } else if (P.mode === 'tt') {
    b.innerHTML = '<div class="spgrid two"><label>' + e(T('spr.distance')) + '<input id="spM" class="num" type="number" inputmode="numeric" min="10" max="100000" value="' + P.m + '"></label>' +
      '<label>&nbsp;<div style="text-align:center;padding-top:10px;font-weight:700">m</div></label></div>' +
      '<div class="spclock" id="spClock">0.0</div><div class="spphase" id="spPhase">' + e(T('spr.ready')) + '</div>' +
      '<div class="spgrid two"><label>' + e(T('spr.time')) + '<input id="spRepTime" class="num" type="number" inputmode="decimal" step="0.1" min="0" placeholder="' + e(T('spr.auto')) + '"></label></div>' +
      '<div class="spbtns two" id="spBtns"></div>';
    q('spM').addEventListener('input', function () { P.m = Math.max(10, Math.round(num(q('spM').value, 100))); savePrefs(); });
    q('spRepTime').addEventListener('input', function () { P.repSec = q('spRepTime').value; });
    drawTtBtns();
  } else {
    b.innerHTML = '<div class="spclock" id="spClock">0:00</div><div class="spphase" id="spPhase">' + e(T('spr.ready')) + '</div>' +
      '<div class="spgrid two"><label>' + e(T('spr.distanceKm')) + '<input id="spKm" class="num" type="number" inputmode="decimal" step="0.01" min="0" placeholder="' + e(T('spr.optional')) + '"></label></div>' +
      '<div class="spbtns two" id="spBtns"></div>';
    q('spKm').addEventListener('input', function () { P.km = q('spKm').value; });
    drawFrBtns();
  }
  sync(ex, idx);
}
function btn(id, label, cls, fn) { var el = q(id); if (!el) return; el.textContent = label; el.className = cls || ''; el.onclick = fn; }

/* ---------- interval mode: work/rest on repeat until Stop (or the optional round cap). Every finished work
 * round is logged straight away as its own entry (rd 1), so nothing is lost if the app is closed mid-session. */
function drawIvBtns() {
  var box = q('spBtns'); if (!box) return;
  if (P.phase === 'idle' || P.phase === 'done') {
    box.innerHTML = '<button type="button" class="go" id="spStart">' + e(T('spr.start')) + '</button><span></span><span></span>';
    q('spStart').onclick = function () { startIv(); };
  } else {
    box.innerHTML = '<button type="button" class="go" id="spPause">' + e(P.paused ? T('crd.resume') : T('spr.pause')) + '</button><button type="button" id="spSkip">' + e(T('spr.skip')) + '</button><button type="button" id="spEnd">' + e(T('spr.stop')) + '</button>';
    q('spPause').onclick = function () {
      buzz(); if (P.paused) { P.phaseEnd = now() + P.remain; P.paused = false; }
      else { P.remain = Math.max(0, P.phaseEnd - now()); P.paused = true; }
      acquireLock(); drawIvBtns();
    };
    q('spSkip').onclick = function () { buzz(); completePhase(true); };
    q('spEnd').onclick = function () { buzz([12, 40, 12]); finishIv(); };
  }
}
function startPreset(on, off) {
  buzz(8);
  P.on = Math.max(1, Math.round(on)); P.off = Math.max(0, Math.round(off)); savePrefs();
  if (q('spOn')) q('spOn').value = P.on;
  if (q('spOff')) q('spOff').value = P.off;
  if (q('spPresets')) Array.prototype.forEach.call(q('spPresets').children, function (x) {
    x.classList.toggle('on', +x.getAttribute('data-on') === P.on && +x.getAttribute('data-off') === P.off); });
  if (P.phase === 'work' || P.phase === 'rest') logPartial();   // switching preset mid-session keeps what was done
  startIv(true);
}
function startIv(keep) {
  audio(); beep(660, 60);
  if (!keep) {
    P.on = Math.max(1, Math.round(num(q('spOn') && q('spOn').value, P.on)));
    P.off = Math.max(0, Math.round(num(q('spOff') && q('spOff').value, P.off)));
  }
  P.rounds = Math.max(0, Math.round(num(q('spRounds') && q('spRounds').value, 0)));
  P.round = 1; P.workDone = 0; P.phase = 'work'; P.phaseLen = P.on; P.phaseEnd = now() + P.on * 1000; P.paused = false;
  acquireLock(); drawIvBtns(); updatePanel(); updateClock();
}
function workSpent(t) {
  if (P.phase !== 'work') return 0;
  var ms = P.paused ? (P.phaseLen * 1000 - P.remain) : Math.min(P.phaseLen * 1000, Math.max(0, P.phaseLen * 1000 - (P.phaseEnd - t)));
  return Math.max(0, ms / 1000);
}
/* one work round -> one saved entry */
function logRound(sec) {
  var ex = curEx(); if (!ex) return;
  sec = Math.round(sec); if (sec < 1) return;
  var kcal = window.Cardio ? Cardio.kcal(ex.name, 'sprint', 0, sec) : 0;
  op({op: 'clog', ex: (window.live && live.current) || 0, sec: sec, km: 0, kmh: 0, kcal: kcal, mode: 'sprint', sk: 'iv',
    on: P.on, off: P.off, rounds: P.rounds, rd: 1}).catch(function () { toast(T('spr.notSaved')); });
}
function logPartial() { var sp = workSpent(now()); if (sp >= 1) logRound(sp); }
function completePhase(skipped) {
  var ex = curEx(); if (!ex) return;
  var t = now();
  if (P.phase === 'work') {
    logRound(skipped ? workSpent(t) : P.on);
    if (P.rounds > 0 && P.round >= P.rounds) { P.phase = 'done'; beep(1320, 300); buzz([30, 60, 30]); resetTimer(); drawIvBtns(); updatePanel(); updateClock(); return; }
    if (P.off > 0) { P.phase = 'rest'; P.phaseLen = P.off; P.phaseEnd = t + P.off * 1000; P.paused = false; beep(520, 160); buzz(30); drawIvBtns(); updatePanel(); return; }
    P.round++; P.phase = 'work'; P.phaseLen = P.on; P.phaseEnd = t + P.on * 1000; P.paused = false; beep(1040, 120); buzz(20);
  } else {
    P.round++; P.phase = 'work'; P.phaseLen = P.on; P.phaseEnd = t + P.on * 1000; P.paused = false;
    beep(1040, 130); buzz(20);
  }
  drawIvBtns(); updatePanel();
}
function finishIv() {
  if (P.phase === 'work') logPartial();        // stopping mid-work keeps the seconds already done
  resetTimer(); drawIvBtns(); updatePanel(); updateClock();
}

/* ---------- distance mode */
function repCount(ex) { return (ex.done || []).filter(function (d) { return d.sk === 'dl'; }).length; }
function drawDlBtns() {
  var box = q('spBtns'); if (!box) return;
  if (P.distStart) {
    box.innerHTML = '<button type="button" class="go" id="spStop">' + e(T('spr.stop')) + '</button><button type="button" id="spCancelRep">' + e(T('spr.cancel')) + '</button>';
    q('spStop').onclick = function () { buzz([12, 40, 12]); P.distElapsed = (now() - P.distStart) / 1000; P.distStart = 0; P.repSec = P.distElapsed.toFixed(1); startRest(); drawDlBtns(); sync(curEx(), (window.live && live.current) || 0); };
    q('spCancelRep').onclick = function () { buzz(); P.distStart = 0; P.distElapsed = 0; drawDlBtns(); sync(curEx(), (window.live && live.current) || 0); };
  } else {
    box.innerHTML = '<button type="button" class="go" id="spStart">' + e(T('spr.startRep')) + '</button><button type="button" id="spClearRest">' + e(T('spr.clearRest')) + '</button>';
    q('spStart').onclick = function () { audio(); beep(660, 60); P.distStart = now(); P.distElapsed = 0; P.repSec = ''; if (q('spRepTime')) q('spRepTime').value = ''; P.restEnd = 0; acquireLock(); drawDlBtns(); updateClock(); };
    q('spClearRest').onclick = function () { P.restEnd = 0; updateClock(); };
  }
}
function startRest(ex) {
  if (!P.rest) { P.restEnd = 0; return; }
  var n = P.reps, done = ex ? repCount(ex) : 0;
  if (done >= n) { P.restEnd = 0; return; }
  P.restEnd = now() + P.rest * 1000;
}
function logDistance(ex, idx) {
  var m = Math.max(10, Math.round(num(q('spM') && q('spM').value, P.m)));
  var typed = parseFloat(P.repSec);
  var sec = typed > 0 ? typed : (P.distStart ? (now() - P.distStart) / 1000 : P.distElapsed);
  if (!(sec > 0)) { toast(T('spr.needTime')); return; }
  sec = Math.round(sec * 10) / 10;
  var km = m / 1000, kmh = Math.round((m / sec) * 3.6 * 10) / 10;
  var kcal = window.Cardio ? Cardio.kcal(ex.name, 'sprint', Math.min(40, kmh), sec) : 0;
  buzz([12, 40, 12]);
  P.distStart = 0; P.distElapsed = 0; P.repSec = '';
  op({op: 'clog', ex: idx, sec: sec, km: km, kmh: kmh, kcal: kcal, mode: 'sprint', sk: P.mode, m: m})
    .then(function () { P.restEnd = P.rest ? now() + P.rest * 1000 : 0; if (q('spRepTime')) q('spRepTime').value = ''; if (q('spClock')) q('spClock').textContent = '0.0'; })
    .catch(function () { toast(T('spr.notSaved')); });
}

/* ---------- time trial */
function drawTtBtns() {
  var box = q('spBtns'); if (!box) return;
  if (P.distStart) {
    box.innerHTML = '<button type="button" class="go" id="spStop">' + e(T('spr.stop')) + '</button><button type="button" id="spCancelRep">' + e(T('spr.cancel')) + '</button>';
    q('spStop').onclick = function () { buzz([12, 40, 12]); P.distElapsed = (now() - P.distStart) / 1000; P.distStart = 0; P.repSec = P.distElapsed.toFixed(1); drawTtBtns(); sync(curEx(), (window.live && live.current) || 0); };
    q('spCancelRep').onclick = function () { buzz(); P.distStart = 0; P.distElapsed = 0; drawTtBtns(); sync(curEx(), (window.live && live.current) || 0); };
  } else {
    box.innerHTML = '<button type="button" class="go" id="spStart">' + e(T('spr.start')) + '</button><button type="button" id="spReset">' + e(T('crd.reset')) + '</button>';
    q('spStart').onclick = function () { audio(); beep(660, 60); P.distStart = now(); P.distElapsed = 0; P.repSec = ''; if (q('spRepTime')) q('spRepTime').value = ''; acquireLock(); drawTtBtns(); updateClock(); };
    q('spReset').onclick = function () { buzz(); P.distStart = 0; P.distElapsed = 0; P.repSec = ''; if (q('spRepTime')) q('spRepTime').value = ''; drawTtBtns(); updateClock(); };
  }
}
function logTrial(ex, idx) {
  var m = Math.max(10, Math.round(num(q('spM') && q('spM').value, P.m)));
  var typed = parseFloat(P.repSec), sec = typed > 0 ? typed : (P.distStart ? (now() - P.distStart) / 1000 : P.distElapsed);
  if (!(sec > 0)) { toast(T('spr.needTime')); return; }
  sec = Math.round(sec * 10) / 10;
  var km = m / 1000, kmh = Math.round((m / sec) * 3.6 * 10) / 10;
  var kcal = window.Cardio ? Cardio.kcal(ex.name, 'sprint', Math.min(40, kmh), sec) : 0;
  buzz([12, 40, 12]); releaseLock();
  P.distStart = 0; P.distElapsed = 0; P.repSec = '';
  op({op: 'clog', ex: idx, sec: sec, km: km, kmh: kmh, kcal: kcal, mode: 'sprint', sk: 'tt', m: m})
    .then(function () { if (q('spRepTime')) q('spRepTime').value = ''; if (q('spClock')) q('spClock').textContent = '0.0'; })
    .catch(function () { toast(T('spr.notSaved')); });
}

/* ---------- free mode */
function drawFrBtns() {
  var box = q('spBtns'); if (!box) return;
  if (P.distStart) {
    box.innerHTML = '<button type="button" class="go" id="spPause">' + e(T('spr.pause')) + '</button><button type="button" id="spReset">' + e(T('crd.reset')) + '</button>';
  } else {
    box.innerHTML = '<button type="button" class="go" id="spStart">' + e(P.distElapsed > 0 ? T('crd.resume') : T('spr.start')) + '</button><button type="button" id="spReset">' + e(T('crd.reset')) + '</button>';
  }
  var pause = q('spPause');
  if (pause) pause.onclick = function () { buzz(); P.distElapsed += (now() - P.distStart) / 1000; P.distStart = 0; drawFrBtns(); updateClock(); };
  q('spStart').onclick = function () { audio(); beep(660, 60); P.distStart = now(); acquireLock(); drawFrBtns(); updateClock(); };
  q('spReset').onclick = function () { buzz(); P.distStart = 0; P.distElapsed = 0; releaseLock(); drawFrBtns(); updateClock(); };
}
function logFree(ex, idx) {
  var sec = Math.round(P.distElapsed + (P.distStart ? (now() - P.distStart) / 1000 : 0));
  if (!(sec > 0)) { toast(T('spr.needTime')); return; }
  var km = Math.max(0, num(q('spKm') && q('spKm').value, 0));
  var kmh = km > 0 ? Math.round(km / (sec / 3600) * 10) / 10 : 0;
  var kcal = window.Cardio ? Cardio.kcal(ex.name, 'sprint', Math.min(40, kmh || 16), sec) : 0;
  buzz([12, 40, 12]); releaseLock();
  P.distStart = 0; P.distElapsed = 0;
  op({op: 'clog', ex: idx, sec: sec, km: km, kmh: kmh, kcal: kcal, mode: 'sprint', sk: 'fr'})
    .then(function () { if (q('spKm')) q('spKm').value = ''; }).catch(function () { toast(T('spr.notSaved')); });
}

/* ---------- ticking + sync */
function updateClock() {
  var c = q('spClock'), ph = q('spPhase'); if (!c) return;
  if (P.mode === 'iv') {
    if (P.phase === 'work' || P.phase === 'rest' || (P.paused && (P.phase === 'work' || P.phase === 'rest'))) {
      var rem = P.paused ? P.remain / 1000 : Math.max(0, (P.phaseEnd - now()) / 1000);
      c.textContent = secLabel(Math.ceil(rem)); c.className = 'spclock ' + (P.phase === 'work' ? 'ivclock-work' : 'ivclock-rest');   // not .rest: that is the full-screen rest overlay
      if (ph) ph.textContent = (P.rounds > 0 ? T('spr.roundOf', {n: P.round, total: P.rounds}) : T('spr.round', {n: P.round})) + ' · ' + T('spr.phase.' + P.phase);
    } else { c.className = 'spclock'; if (ph) ph.textContent = T('spr.ready'); }
  } else if (P.mode === 'dl' || P.mode === 'tt') {
    if (P.distStart) c.textContent = N((now() - P.distStart) / 1000, 1);
    else if (P.restEnd) c.textContent = secLabel(Math.ceil((P.restEnd - now()) / 1000));
    c.className = 'spclock' + (P.restEnd && !P.distStart && P.mode === 'dl' ? ' ivclock-rest' : '');
    if (ph) {
      if (P.restEnd && !P.distStart && P.mode === 'dl') ph.textContent = T('spr.resting');
      else if (P.mode === 'dl') ph.textContent = P.distStart ? T('spr.running') : T('spr.repOf', {n: Math.min(P.reps, repCount(curEx() || {}) + 1), total: P.reps});
      else ph.textContent = P.distStart ? T('spr.running') : T('spr.ready');
    }
    if (P.mode === 'dl') { var rc = q('spRepCount'); if (rc) rc.textContent = repCount(curEx() || {}) + ' / ' + P.reps + ' × ' + P.m + ' m'; }
  } else {
    var t = P.distElapsed + (P.distStart ? (now() - P.distStart) / 1000 : 0);
    c.textContent = Cardio ? Cardio.mmss(t) : secLabel(t);
    c.className = 'spclock' + (P.distStart ? ' ivclock-work' : '');
    if (ph) ph.textContent = P.distStart ? T('spr.running') : (t > 0 ? T('spr.paused') : T('spr.ready'));
  }
}
function updatePanel() {
  var w = q('spPanel'); if (!w) return;
  w.classList.toggle('spworkbg', P.phase === 'work' && !P.paused);
  w.classList.toggle('sprestbg', P.phase === 'rest' && !P.paused);
}
function tick(ex) {
  if (P.mode === 'iv') {
    if (P.phase === 'work' || P.phase === 'rest') {
      if (!P.paused) {
        var rem = (P.phaseEnd - now()) / 1000;
        var old = P._lastSec; P._lastSec = Math.ceil(rem);
        if (P._lastSec !== old) countdownBeep(P._lastSec);
        if (rem <= 0) { completePhase(false); }
      }
    }
  } else if (P.mode === 'dl' || P.mode === 'tt') {
    if (P.restEnd && now() >= P.restEnd) { P.restEnd = 0; beep(1040, 200); buzz([20, 60, 20]); releaseLock(); }
  }
  updateClock(); updatePanel();
}
function sync(ex, idx) {
  if (!ex) return;
  var lb = q('logBtn');
  if (lb) {
    lb.textContent = P.mode === 'iv' ? T('spr.stop') : P.mode === 'dl' ? T('spr.logRep') : P.mode === 'tt' ? T('spr.logTime') : T('spr.log');
  }
  updateClock(); updatePanel();
  var sets = (ex.done || []).filter(function (d) { return d.sk; }), rows = [];
  sets.forEach(function (d) {          // consecutive interval rounds of one protocol read as one line
    var last = rows[rows.length - 1];
    if (d.sk === 'iv' && last && last.sk === 'iv' && last.on === d.on && last.off === d.off) { last.rd += (d.rd || 0); last.sec += (d.sec || 0); }
    else rows.push(d.sk === 'iv' ? {sk: 'iv', on: d.on || 0, off: d.off || 0, rd: d.rd || 0, sec: d.sec || 0} : d);
  });
  var el = q('spDone'); if (!el) return;
  el.innerHTML = rows.length ? rows.map(function (d, i) {
    var txt;
    if (d.sk === 'iv') txt = d.on + '/' + d.off + ' · ' + T('spr.nRounds', {n: d.rd}) + ' · ' + (Cardio ? Cardio.mmss(d.sec) : d.sec + ' s');
    else if (d.sk === 'dl' || d.sk === 'tt') txt = (d.m || 0) + ' m · ' + N(d.sec, 1) + ' s' + (d.sk === 'dl' ? '' : ' · ' + T('spr.timeTrial')) + (d.kmh ? ' · ' + N(d.kmh, 1) + ' km/h' : '');
    else txt = (Cardio ? Cardio.mmss(d.sec) : d.sec + ' s') + (d.km ? ' · ' + d.km + ' km' : '');
    return '<div class="spdone"><b>' + e(txt) + '</b>' + (i === rows.length - 1 ? '<button type="button" class="x" data-cundo="1" aria-label="' + e(T('common.undo')) + '">↺</button>' : '') + '</div>';
  }).join('') : '';
  var u = el.querySelector('[data-cundo]');
  if (u) u.onclick = function () { buzz(); op({op: 'undo', ex: idx}); };
}
function logIfHandled() {
  var ex = curEx(); if (!isSprint(ex)) return false;
  var idx = (window.live && live.current) || 0;
  if (P.mode === 'iv') {
    if (P.phase === 'idle' || P.phase === 'done') { toast(T('spr.tapStart')); return true; }
    finishIv(); return true;
  }
  if (P.mode === 'dl') { logDistance(ex, idx); return true; }
  if (P.mode === 'tt') { logTrial(ex, idx); return true; }
  logFree(ex, idx); return true;
}
/* a rep timer must not keep running forever in the background: beep once when rest ends even if tick was throttled */
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') {
    if (P.tick) { var x = curEx(); if (x && isSprint(x)) tick(x); }
    acquireLock();
  }
});
window.Intervals = {render: render, hide: hide, logIfHandled: logIfHandled,
  isSprint: function (name) { return !!(window.GymCore && GymCore.isSprint && GymCore.isSprint(name)); },
  force: function (ex, idx, preset) { forcedKey = idx + ':' + (ex && ex.name); resetTimer(); P.key = null; if (preset) { P.mode = 'iv'; P.autostart = preset; } },
  PRESETS: PRESETS,
  isForced: function (ex, idx) { return forcedKey === idx + ':' + (ex && ex.name); },
  clearForce: function () { forcedKey = ''; }
};
})();
