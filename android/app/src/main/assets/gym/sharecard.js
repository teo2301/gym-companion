/* Workout share card: a picture of one workout for Instagram / Strava / WhatsApp. No weights, reps or other
 * numbers, just what was trained: session name, date + time, the exercises done, the muscles hit (red on the body
 * map) and one highlight line (new bests / beat last time). Works for the workout just finished and for any past one.
 *
 *   ShareCard.highlight(store, workout) -> Promise<{kind, text}>     (async: reads each exercise's history)
 *   ShareCard.draw(canvas, card, opts)  -> Promise                    (opts.shape 'story' 1080x1920 | 'post' 1080x1350)
 *   ShareCard.share(canvas, name) / ShareCard.save(canvas, name)
 * card = {title, start (ms), exercises: [names], muscles: {id: 1 primary | 0.5 secondary}, highlight: {text}}
 * ES5 on purpose (same as the rest of the app). */
(function (g) {
'use strict';

var CREDIT = 'Created by Matteo Riccio';    // the app's author, on every card (owner's choice)
var AUTHOR = CREDIT.replace(/^Created by /, '');   // the name alone, for the credit in other languages

function T(k, v) { return g.I18n ? g.I18n.t(k, v) : k; }
function isEn() { return !g.I18n || g.I18n.lang() === 'en'; }
function cap(t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }

function shortName(n) {
  var s = String(n || '').replace(/\s*\((Barbell|Dumbbell|Machine|Cable|Smith Machine|Bodyweight|Band|Kettlebell)\)\s*$/i, '');
  return g.I18n && g.I18n.exName ? g.I18n.exName(s) : s;
}
function joinNames(a) { return a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' & ' + a[a.length - 1]; }
function ymd(ms) { var d = new Date(ms); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

/* Working-set exercises of a workout ({exercises: [{name, sets}]}), in order, without cardio / warm-up-only ones. */
function doneExercises(w) {
  return (w.exercises || []).filter(function (e) {
    return (e.sets || e.done || []).some(function (x) { return x.type !== 'warmup' && x.type !== 'cardio' && (x.r > 0 || x.w > 0); });
  }).map(function (e) { return e.name; });
}

/* Sets per muscle, counted the way the app's "Today's muscles" map does: each working set counts 1 for the
   exercise's main muscles and 0.5 for its supporting ones. lookup(name) -> {primary:[], secondary:[]} */
function musclesOf(w, lookup) {
  var out = {};
  (w.exercises || []).forEach(function (e) {
    var n = (e.sets || e.done || []).filter(function (x) { return x.type !== 'warmup' && x.type !== 'cardio' && (x.r > 0 || x.w > 0); }).length;
    if (!n) return;
    var m = lookup(e.name) || {};
    (m.primary || []).forEach(function (k) { out[k] = (out[k] || 0) + n; });
    (m.secondary || []).forEach(function (k) { out[k] = (out[k] || 0) + n * 0.5; });
  });
  return out;
}

/* New all-time bests first, else "beat last time", else a plain line. Uses each exercise's history, so it works
   the same for the workout just finished and for one from weeks ago. */
function highlight(store, w) {
  var names = doneExercises(w).slice(0, 12), day = w.date_str || ymd(w.start || Date.now());
  if (!store || !store.history || !names.length) return Promise.resolve(fallback(w));
  return Promise.all(names.map(function (n) {
    return store.history(n).then(function (h) {
      var S = (h && h.sessions) || [], k = -1;
      for (var i = S.length - 1; i >= 0; i--) if (S[i].date === day) { k = i; break; }
      if (k < 0) return null;
      if (S[k].pr) return {name: n, kind: 'best'};
      if (k > 0 && S[k].e1rm > S[k - 1].e1rm) return {name: n, kind: 'up'};
      return null;
    }, function () { return null; });
  })).then(function (res) {
    var best = [], up = [];
    res.forEach(function (r) { if (r) (r.kind === 'best' ? best : up).push(shortName(r.name)); });
    function names(a) { var j = joinNames(a.slice(0, 3)); return a.length > 3 ? T('shc.more', {names: j}) : j; }
    if (best.length) return {kind: 'best', text: T('shc.best', {n: best.length, names: names(best)})};
    if (up.length) return {kind: 'up', text: T('shc.up', {names: names(up)})};
    return fallback(w);
  });
}
function fallback(w) { return {kind: 'done', text: T('shc.done')}; }

/* ------------------------------------------------------------------ drawing: "Aurora glass"
   Heat-coloured glow (red / orange / gold) behind a frosted glass card; Inter throughout. The body map grows or
   shrinks to fill the card, so any number of exercises fits without empty space. Story 1080x1920, Post 1080x1350. */
var INTER = 'GymCardInter, Inter, system-ui, -apple-system, Roboto, sans-serif';
var fontReady = null;
function loadFont() {          // bundled so every phone draws the same letters (fonts/inter-var.woff2, OFL)
  if (fontReady) return fontReady;
  fontReady = !g.FontFace ? Promise.resolve() : new FontFace('GymCardInter', 'url(fonts/inter-var.woff2)', {weight: '400 800'})
    .load().then(function (f) { document.fonts.add(f); }, function () {});
  return fontReady;
}
var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function pad(n) { return ('0' + n).slice(-2); }

function loadImg(src) {
  return new Promise(function (res) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { res(null); }; i.src = src; });
}
/* the app's body map, recoloured for the glass: translucent figure, heat colours on the muscles hit */
function bodyImage(muscles, colour) {
  if (!g.BodyMap) return Promise.resolve(null);
  var fills = {};
  Object.keys(muscles).forEach(function (m) { if (muscles[m] > 0) fills[m] = colour(muscles[m]); });
  var svg = g.BodyMap.svg(fills, {labels: false})
    .replace('<svg ', '<svg width="800" height="840" ')
    .replace(/(<svg[^>]*>)/, '$1<style>.mreg{stroke:rgba(10,8,14,0.6);stroke-width:1.2;stroke-linejoin:round}</style>')
    .split('#15181e').join('rgba(10,8,14,0.55)').split('#252a33').join('rgba(255,255,255,0.10)')
    .split('stroke="#0c0e12"').join('stroke="rgba(10,8,14,0.6)"');
  return loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fit(ctx, text, maxW, size, weight, min) {
  var s = size; do { ctx.font = weight + ' ' + s + 'px ' + INTER; s -= 2; } while (ctx.measureText(text).width > maxW && s > (min || 20));
}
function wrap(ctx, text, maxW) {
  var words = String(text).split(' '), lines = [], cur = '';
  words.forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur);
  return lines;
}
function glow(ctx, x, y, r, rgb, a) {
  var gr = ctx.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = gr; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}
/* highlight icon in a gold-to-red gradient: star = new best, arrow = beat last time, tick = done */
function drawIcon(ctx, kind, cx, cy, r) {
  var gr = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r); gr.addColorStop(0, '#ffcf3a'); gr.addColorStop(1, '#ff3b30');
  ctx.fillStyle = gr; ctx.strokeStyle = gr; ctx.lineWidth = r * 0.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'best') {
    for (var k = 0; k < 10; k++) { var a = -Math.PI / 2 + k * Math.PI / 5, q = k % 2 ? r * 0.43 : r; ctx.lineTo(cx + q * Math.cos(a), cy + q * Math.sin(a)); }
    ctx.closePath(); ctx.fill();
  } else if (kind === 'up') {
    ctx.moveTo(cx - r * 0.7, cy + r * 0.7); ctx.lineTo(cx + r * 0.7, cy - r * 0.7);
    ctx.moveTo(cx - r * 0.1, cy - r * 0.7); ctx.lineTo(cx + r * 0.7, cy - r * 0.7); ctx.lineTo(cx + r * 0.7, cy + r * 0.1); ctx.stroke();
  } else {
    ctx.moveTo(cx - r * 0.75, cy); ctx.lineTo(cx - r * 0.2, cy + r * 0.55); ctx.lineTo(cx + r * 0.8, cy - r * 0.55); ctx.stroke();
  }
}
/* exercise chips: returns the rows (each a list of {text, w}) for a given width */
function chipRows(ctx, names, maxW, font, padX, gap) {
  ctx.font = font; var rows = [[]], used = 0;
  names.forEach(function (n) {
    var w = ctx.measureText(n).width + 2 * padX;
    if (used && used + w > maxW) { rows.push([]); used = 0; }
    rows[rows.length - 1].push({text: n, w: w}); used += w + gap;
  });
  return rows;
}

function draw(canvas, card, opts) {
  opts = opts || {};
  var story = opts.shape !== 'post', W = 1080, H = story ? 1920 : 1350;
  canvas.width = W; canvas.height = H;
  var ctx = canvas.getContext('2d'), colour = card.colour || function () { return '#ff3b30'; };
  /* Phase Q: the scene chosen behind the character (Settings → Scene) also backs the picture.
   * card.bg can name one explicitly; 'none' keeps the plain aurora background. */
  var bg = card.bg === undefined ? (g.GymBg ? g.GymBg.current() : 'none') : card.bg;
  return Promise.all([bodyImage(card.muscles || {}, colour), loadFont(), document.fonts && document.fonts.ready,
    (g.GymBg && g.GymBg.paint && bg !== 'none' ? g.GymBg.paint(ctx, bg, W, H) : null)]).then(function (r) {
    var img = r[0], d = new Date(card.start || Date.now()), INK = '#ffffff', DIM = 'rgba(255,255,255,0.62)';
    var k = H / 1920;
    if (r[3]) {
      // the scene is drawn: dim it towards the top and bottom so the glass card, the header and the
      // footer letters stay legible on every scene, while the middle keeps the picture
      var sc = ctx.createLinearGradient(0, 0, 0, H);
      sc.addColorStop(0, 'rgba(8,7,11,.66)'); sc.addColorStop(.16, 'rgba(8,7,11,.30)');
      sc.addColorStop(.80, 'rgba(8,7,11,.34)'); sc.addColorStop(1, 'rgba(8,7,11,.70)');
      ctx.fillStyle = sc; ctx.fillRect(0, 0, W, H);
    } else {
      // aurora background
      ctx.fillStyle = '#08070b'; ctx.fillRect(0, 0, W, H);
      glow(ctx, 160, 420 * k, 820, '229,38,56', 0.75);
      glow(ctx, 980, 900 * k, 760, '255,122,26', 0.6);
      glow(ctx, 260, 1560 * k, 720, '255,200,40', 0.42);
      glow(ctx, 960, 1720 * k, 560, '160,40,120', 0.45);
    }
    // top line + footer outside the card
    var top = story ? 100 : 78, foot = story ? H - 90 : H - 52;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK; ctx.font = '700 ' + (story ? 30 : 28) + 'px ' + INTER; ctx.textAlign = 'left'; ctx.fillText('Sollevo', 76, top);
    ctx.fillStyle = DIM; ctx.font = '500 ' + (story ? 28 : 26) + 'px ' + INTER; ctx.textAlign = 'right';
    ctx.fillText(pad(d.getHours()) + ':' + pad(d.getMinutes()), W - 76, top);
    ctx.fillText(T('shc.credit', {name: AUTHOR}), W - 76, foot);
    ctx.textAlign = 'left'; ctx.fillText(T('shc.complete'), 76, foot);
    // glass card
    var x = 56, y = story ? 150 : 116, cw = W - 112, ch = (story ? H - 190 : H - 100) - y, P = x + 64, inner = cw - 128;
    rr(ctx, x, y, cw, ch, story ? 64 : 52); ctx.fillStyle = 'rgba(16,14,20,0.42)'; ctx.fill();
    var sh = ctx.createLinearGradient(0, y, 0, y + 400); sh.addColorStop(0, 'rgba(255,255,255,0.12)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sh; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2; ctx.stroke();
    // date + title
    ctx.fillStyle = DIM; ctx.font = '600 ' + (story ? 30 : 27) + 'px ' + INTER;
    ctx.fillText(isEn() ? DAYS[d.getDay()] + ' \u00b7 ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear()
      : cap(g.I18n.date(d, {weekday: 'long'})) + ' \u00b7 ' + g.I18n.date(d, {day: 'numeric', month: 'long', year: 'numeric'}), P, y + (story ? 104 : 84));
    var title = String(card.title || T('shc.workout')), tBase = y + (story ? 260 : 200);
    ctx.fillStyle = INK; fit(ctx, title, inner, story ? 170 : 128, '800', 64); ctx.fillText(title, P - 4, tBase);
    // bottom-up: highlight, then chips, then the body map takes whatever height is left
    var chipFont = '600 ' + (story ? 30 : 27) + 'px ' + INTER, chipH = story ? 60 : 54, rowGap = story ? 18 : 14;
    var rows = chipRows(ctx, (card.exercises || []).map(shortName), inner, chipFont, story ? 28 : 24, 14);
    var hl = card.highlight, hlFont = '700 ' + (story ? 36 : 32) + 'px ' + INTER, hlLines = [];
    if (hl) { ctx.font = hlFont; hlLines = wrap(ctx, hl.text, inner - 80).slice(0, 2); }
    var lineH = story ? 46 : 42, hlH = hl ? 40 + hlLines.length * lineH : 0;
    var cardBottom = y + ch - (story ? 64 : 50);
    var hlTop = cardBottom - hlH, chipsH = rows.length * chipH + (rows.length - 1) * rowGap;
    var chipsTop = hlTop - (hl ? (story ? 44 : 34) : 0) - chipsH;
    var mapTop = tBase + (story ? 40 : 30), mh = Math.min(chipsTop - (story ? 40 : 30) - mapTop, story ? 860 : 620), mw = mh * 800 / 840;
    if (img && mh > 120) ctx.drawImage(img, (W - mw) / 2, mapTop + (chipsTop - (story ? 40 : 30) - mapTop - mh) / 2, mw, mh);
    // chips
    ctx.font = chipFont;
    rows.forEach(function (row, ri) {
      var cx = P, cy = chipsTop + ri * (chipH + rowGap);
      row.forEach(function (c) {
        rr(ctx, cx, cy, c.w, chipH, chipH / 2); ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = INK; ctx.fillText(c.text, cx + (story ? 28 : 24), cy + chipH * 0.68); cx += c.w + 14;
      });
    });
    // highlight
    if (hl) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(P, hlTop - (story ? 22 : 16), inner, 1.5);
      var iy = hlTop + 20 + hlLines.length * lineH / 2;
      drawIcon(ctx, hl.kind, P + 26, iy - 6, story ? 26 : 23);
      ctx.fillStyle = INK; ctx.font = hlFont;
      hlLines.forEach(function (l, i) { ctx.fillText(l, P + 76, hlTop + 20 + (i + 1) * lineH - 10); });
    }
  });
}

/* ------------------------------------------------------------------ sharing */
function b64(canvas) { return canvas.toDataURL('image/png').split(',')[1]; }
function toBlob(canvas) { return new Promise(function (res) { canvas.toBlob(res, 'image/png'); }); }
function download(canvas, name) {
  var a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
}
/* Android app: native share menu. Browsers: Web Share with the file, else download. */
function share(canvas, name) {
  var B = g.GymBridge;
  if (B && typeof B.shareImage === 'function') return Promise.resolve(B.shareImage(b64(canvas), name));
  return toBlob(canvas).then(function (blob) {
    var file; try { file = new File([blob], name, {type: 'image/png'}); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.share && navigator.canShare({files: [file]}))
      return navigator.share({files: [file]}).then(function () { return true; }, function () { return false; });
    download(canvas, name); return true;
  });
}
function save(canvas, name) {
  var B = g.GymBridge;
  if (B && typeof B.saveImage === 'function') return Promise.resolve(B.saveImage(b64(canvas), name));
  download(canvas, name); return Promise.resolve(true);
}

g.ShareCard = {highlight: highlight, draw: draw, share: share, save: save, doneExercises: doneExercises, musclesOf: musclesOf, CREDIT: CREDIT};
})(window);
