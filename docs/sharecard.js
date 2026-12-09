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
var RED = '#ff3b30';                         // highlight icon
/* the app's "Today's muscles" legend; card.colour(sets) comes from the page so both use the same scale */
var LEGEND = [['#ffe03a', 'Worked'], ['#ff8a1a', 'More worked'], ['#ff3b30', 'Very worked']];
var FONT = 'Inter, system-ui, -apple-system, Roboto, sans-serif';

function shortName(n) { return String(n || '').replace(/\s*\((Barbell|Dumbbell|Machine|Cable|Smith Machine|Bodyweight|Band|Kettlebell)\)\s*$/i, ''); }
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
    if (best.length) return {kind: 'best', text: (best.length === 1 ? 'New best on ' : 'New bests on ') + joinNames(best.slice(0, 3)) + (best.length > 3 ? ' & more' : '')};
    if (up.length) return {kind: 'up', text: 'Stronger than last time on ' + joinNames(up.slice(0, 3)) + (up.length > 3 ? ' & more' : '')};
    return fallback(w);
  });
}
function fallback(w) { return {kind: 'done', text: 'Another session in the bank'}; }

/* ------------------------------------------------------------------ drawing */
function themeVar(name, d) {
  var v = g.getComputedStyle ? (g.getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() : '';
  return /^#[0-9a-f]{6}$/i.test(v) ? v : d;
}
function loadImg(src) {
  return new Promise(function (res) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { res(null); }; i.src = src; });
}
function bodyImage(muscles, colour) {
  if (!g.BodyMap) return Promise.resolve(null);
  var fills = {};
  Object.keys(muscles).forEach(function (m) { if (muscles[m] > 0) fills[m] = colour(muscles[m]); });
  var svg = g.BodyMap.svg(fills, {labels: false})
    .replace('<svg ', '<svg width="800" height="840" ')
    .replace(/(<svg[^>]*>)/, '$1<style>.mreg{stroke:#0c0e12;stroke-width:1.2;stroke-linejoin:round}</style>');
  return loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fitText(ctx, text, maxW, size, weight) {
  var s = size;
  do { ctx.font = weight + ' ' + s + 'px ' + FONT; s -= 4; } while (ctx.measureText(text).width > maxW && s > 24);
}
function wrap(ctx, text, maxW) {
  var words = String(text).split(' '), lines = [], cur = '';
  words.forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur);
  return lines;
}
function whenText(ms) {
  var d = new Date(ms);
  return d.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'}) + '  \u00b7  ' +
    ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

/* highlight icon, drawn (not an emoji, so every phone shows the same): star = new best, arrow = up, tick = done */
function drawIcon(ctx, kind, cx, cy, fill, ink) {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ink; ctx.strokeStyle = ink; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'best') {
    for (var k = 0; k < 10; k++) {
      var a = -Math.PI / 2 + k * Math.PI / 5, rad = k % 2 ? 9 : 21;
      ctx.lineTo(cx + rad * Math.cos(a), cy + 1 + rad * Math.sin(a));
    }
    ctx.closePath(); ctx.fill();
  } else if (kind === 'up') {
    ctx.moveTo(cx - 13, cy + 13); ctx.lineTo(cx + 13, cy - 13); ctx.moveTo(cx - 3, cy - 13); ctx.lineTo(cx + 13, cy - 13); ctx.lineTo(cx + 13, cy + 3); ctx.stroke();
  } else {
    ctx.moveTo(cx - 14, cy + 1); ctx.lineTo(cx - 4, cy + 11); ctx.lineTo(cx + 15, cy - 10); ctx.stroke();
  }
}

function draw(canvas, card, opts) {
  opts = opts || {};
  var story = opts.shape !== 'post', W = 1080, H = story ? 1920 : 1350, P = 84;
  canvas.width = W; canvas.height = H;
  var ctx = canvas.getContext('2d');
  var BG = themeVar('--bg', '#0c0e12'), CARD = themeVar('--card', '#15181e'), ACC = themeVar('--volt', '#d7ff3e');
  var fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  return Promise.all([bodyImage(card.muscles || {}, card.colour || function () { return RED; }), loadImg('icon-192.png'), fontsReady]).then(function (r) {
    var body = r[0], icon = r[1];
    // background: theme colour with a soft red glow behind the figure
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W / 2, story ? 760 : 560, 40, W / 2, story ? 760 : 560, story ? 620 : 480);
    glow.addColorStop(0, 'rgba(255,59,48,0.16)'); glow.addColorStop(1, 'rgba(255,59,48,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    var y = story ? 150 : 96;
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillStyle = ACC; ctx.font = '700 30px ' + FONT;
    ctx.fillText('WORKOUT COMPLETE', P, y);
    y += story ? 118 : 100;
    ctx.fillStyle = '#ffffff'; fitText(ctx, String(card.title || 'Workout').toUpperCase(), W - 2 * P, story ? 132 : 112, '800');
    ctx.fillText(String(card.title || 'Workout').toUpperCase(), P, y);
    y += story ? 66 : 56;
    ctx.fillStyle = '#9aa1ad'; ctx.font = '500 34px ' + FONT;
    ctx.fillText(whenText(card.start || Date.now()), P, y);

    // body map: front + back, muscles hit in red
    var mapH = story ? 620 : 400, mapW = mapH * 800 / 840, my = y + (story ? 60 : 34);
    if (body) ctx.drawImage(body, (W - mapW) / 2, my, mapW, mapH);
    ctx.fillStyle = '#5d6470'; ctx.font = '700 22px ' + FONT; ctx.textAlign = 'center';
    ctx.fillText('FRONT', W / 2 - mapW / 4, my + mapH + 30); ctx.fillText('BACK', W / 2 + mapW / 4, my + mapH + 30);
    // legend, centred: dot + label for each step of the scale
    ctx.font = '600 24px ' + FONT; ctx.textAlign = 'left';
    var lw = 0; LEGEND.forEach(function (l) { lw += 34 + ctx.measureText(l[1]).width + 30; }); lw -= 30;
    var lx = (W - lw) / 2, ly = my + mapH + 76;
    LEGEND.forEach(function (l) {
      ctx.fillStyle = l[0]; ctx.beginPath(); ctx.arc(lx + 11, ly - 8, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#9aa1ad'; ctx.fillText(l[1], lx + 34, ly); lx += 34 + ctx.measureText(l[1]).width + 30;
    });
    y = my + mapH + (story ? 150 : 150);

    // exercises (two columns when there are many, or on the shorter post shape)
    var ex = (card.exercises || []).map(shortName), maxRows = story ? 6 : 3, cols = ex.length > maxRows ? 2 : 1;
    var shown = ex.slice(0, maxRows * cols), more = ex.length - shown.length;
    if (more > 0) { shown = shown.slice(0, shown.length - 1); more += 1; }
    var colW = (W - 2 * P - (cols - 1) * 30) / cols, rowH = 64;
    ctx.textAlign = 'left';
    shown.concat(more > 0 ? ['+ ' + more + ' more'] : []).forEach(function (n, i) {
      var c = cols === 2 ? i % 2 : 0, row = cols === 2 ? Math.floor(i / 2) : i;
      var x = P + c * (colW + 30), yy = y + row * rowH, extra = more > 0 && i === shown.length;
      if (!extra) {
        ctx.fillStyle = ACC; ctx.beginPath(); ctx.arc(x + 20, yy - 13, 20, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = BG; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(x + 11, yy - 13); ctx.lineTo(x + 18, yy - 6); ctx.lineTo(x + 30, yy - 20); ctx.stroke();
      }
      ctx.fillStyle = extra ? '#9aa1ad' : '#ffffff'; fitText(ctx, n, colW - 62, 38, '650');
      ctx.fillText(n, x + (extra ? 0 : 58), yy);
    });
    y += Math.ceil((shown.length + (more > 0 ? 1 : 0)) / cols) * rowH + (story ? 34 : 18);

    // highlight
    var hl = card.highlight && card.highlight.text;
    if (hl) {
      ctx.font = '650 36px ' + FONT;
      var lines = wrap(ctx, hl, W - 2 * P - 150).slice(0, 2), boxH = 70 + lines.length * 46;
      rr(ctx, P, y, W - 2 * P, boxH, 34); ctx.fillStyle = CARD; ctx.fill();
      drawIcon(ctx, card.highlight.kind, P + 64, y + boxH / 2, card.highlight.kind === 'done' ? ACC : RED, BG);
      ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff'; ctx.font = '650 36px ' + FONT;
      var top = y + boxH / 2 - (lines.length - 1) * 23 + 13;
      lines.forEach(function (l, i) { ctx.fillText(l, P + 124, top + i * 46); });
    }

    // footer: app bottom left, credit bottom right
    var fy = H - (story ? 96 : 64);
    if (icon) { ctx.save(); rr(ctx, P, fy - 46, 60, 60, 16); ctx.clip(); ctx.drawImage(icon, P, fy - 46, 60, 60); ctx.restore(); }
    ctx.fillStyle = '#ffffff'; ctx.font = '700 32px ' + FONT; ctx.textAlign = 'left';
    ctx.fillText('Gym Companion', P + (icon ? 78 : 0), fy - 4);
    ctx.fillStyle = '#9aa1ad'; ctx.font = '500 28px ' + FONT; ctx.textAlign = 'right';
    ctx.fillText(CREDIT, W - P, fy - 4);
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

g.ShareCard = {highlight: highlight, draw: draw, LEGEND: LEGEND, share: share, save: save, doneExercises: doneExercises, musclesOf: musclesOf, CREDIT: CREDIT};
})(window);
