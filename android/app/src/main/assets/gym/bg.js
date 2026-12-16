/* Sollevo gym backgrounds (phase Q): a scene behind the character.
 *
 * Five scenes arrive with your lifter level (garage gym 5, park 10, beach 20, rooftop 30, arena 40)
 * and two come with achievements (Summit with the 12-week streak, Big stage with the Advanced tier).
 * "Plain" keeps the app as it was. The unlock rules live in achieve.js (Achieve.bgLocks), because
 * that is where the achievement ids are; this file only knows the art and what is chosen.
 *
 * The art is layered flat SVG in the app's own night palette, drawn in a 120x120 box so it crops
 * cleanly on the square level card (Home), the profile head band and the tall share picture. It is
 * theme-independent (like the character sprites), so it looks the same in every theme. Hand-made art
 * can replace any scene later: drop lifter/bg/<id>.webp in and set that scene's `img` field; nothing
 * else changes.
 *
 * Stored: `charBg` (a scene id; in gymstore.js KEYS, so it is in backups and restores).
 * The scene you are wearing always stays: only picking a locked one is refused.
 *
 * Pure:  GymBg.list(), GymBg.scene(id), GymBg.clean(id), GymBg.svg(id), GymBg.css(id),
 *        GymBg.lockText(lock), GymBg.choose(id, locks)
 * Draw:  GymBg.apply(el, id, opts), GymBg.home(), GymBg.head(el), GymBg.image(id), GymBg.paint(ctx, id, w, h)
 * Boot:  GymBg.load() once; GymBg.set(id) from the picker.
 */
(function (g) {
'use strict';

var KEY = 'charBg', NONE = 'none', BOX = 120;

/* ---------- tiny SVG builders (strings only, so this runs in node tests) ---------- */
function r(x, y, w, h, fill, extra) {
  return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + fill + '"' + (extra ? ' ' + extra : '') + '/>';
}
function c(cx, cy, rad, fill, extra) {
  return '<circle cx="' + cx + '" cy="' + cy + '" r="' + rad + '" fill="' + fill + '"' + (extra ? ' ' + extra : '') + '/>';
}
function p(d, fill, extra) {
  return '<path d="' + d + '" fill="' + fill + '"' + (extra ? ' ' + extra : '') + '/>';
}

/* ---------- the scenes (data + one small drawing function each) ---------- */
var SCENES = [
  {id: NONE, name: 'Plain', nk: 'bgs.plain', art: null},
  {id: 'garage', name: 'Garage gym', nk: 'bgs.garage', art: function () {
    return [
      r(0, 0, 120, 88, '#151920'),                       // back wall
      r(0, 86, 120, 4, '#0e1114'),                       // skirting
      r(0, 90, 120, 30, '#0d0f12'),                      // floor
      r(0, 90, 120, 2, '#20262e'),
      r(7, 12, 16, 18, '#1b2530'), r(14.4, 12, 1.4, 18, '#121820'), r(7, 20.3, 16, 1.4, '#121820'),   // window
      r(25, 22, 5, 70, '#252b33'), r(90, 22, 5, 70, '#252b33'),     // rack uprights
      r(25, 22, 70, 4, '#2d343d'),                                  // top crossbar
      r(27, 36, 1.8, 1.8, '#0c0e12'), r(27, 48, 1.8, 1.8, '#0c0e12'), r(27, 60, 1.8, 1.8, '#0c0e12'),
      r(91.4, 36, 1.8, 1.8, '#0c0e12'), r(91.4, 48, 1.8, 1.8, '#0c0e12'), r(91.4, 60, 1.8, 1.8, '#0c0e12'),
      r(20, 52, 80, 3.2, '#3b434e'),                                // barbell on the hooks
      r(20.5, 45, 3.6, 17, '#20252c'), r(96, 45, 3.6, 17, '#20252c'),
      r(25, 47, 3, 13, '#272d35'), r(92, 47, 3, 13, '#272d35'),
      r(46, 75, 28, 3, '#2b313a'),                                  // bench
      r(50, 78, 3, 12, '#20252c'), r(67, 78, 3, 12, '#20252c'),
      c(105, 79, 9, '#1c2128'), c(105, 79, 3, '#0e1114')            // a plate leaning on the wall
    ];
  }},
  {id: 'park', name: 'Park', nk: 'bgs.park', art: function () {
    return [
      r(0, 0, 120, 120, '#121a20'),                                 // sky
      c(89, 27, 8, '#cdb387'),                                      // low sun
      p('M0,60 L18,50 L34,58 L52,46 L70,57 L88,48 L104,58 L120,50 L120,78 L0,78 Z', '#16211c'),   // tree line
      r(0, 74, 120, 46, '#101a15'),                                 // grass
      p('M52,120 L58,76 L66,76 L74,120 Z', '#191d1e'),              // path
      r(30, 58, 4, 30, '#1a211c'), c(32, 54, 12, '#1b2a22'),        // left tree
      r(86, 56, 4, 32, '#1a211c'), c(88, 52, 11, '#1b2a22'),        // right tree
      r(50, 76, 26, 2, '#212930'),                                  // bench back
      r(50, 80, 26, 3, '#252d30'),                                  // seat
      r(53, 83, 2.5, 10, '#1e2426'), r(71, 83, 2.5, 10, '#1e2426')  // legs
    ];
  }},
  {id: 'beach', name: 'Beach', nk: 'bgs.beach', art: function () {
    return [
      r(0, 0, 120, 120, '#111b25'),                                 // sky
      c(62, 54, 10, '#d3b57e'),                                     // setting sun
      r(0, 60, 120, 26, '#12222c'),                                 // sea
      r(0, 64, 120, 1.6, '#1b3340'), r(0, 72, 120, 1.2, '#1b3340'), // waves
      r(0, 84, 120, 36, '#221e18'),                                 // sand
      r(0, 84, 120, 2, '#2b251d'),
      p('M19,88 L21,54 L25,54 L24,88 Z', '#1a1d1a'),                // palm trunk
      p('M23,54 C12,46 5,46 1,50 C10,47 18,49 23,54 Z', '#17241d'), // fronds
      p('M23,54 C34,43 45,44 50,49 C40,45 31,48 23,54 Z', '#17241d'),
      p('M23,54 C20,43 15,37 10,34 C17,41 21,47 23,54 Z', '#17241d'),
      p('M23,54 C25,44 27,36 26,30 C28,38 27,47 23,54 Z', '#17241d'),
      r(64, 92, 22, 8, '#2b2420'), r(64, 95, 22, 1.2, '#3a3129')    // towel
    ];
  }},
  {id: 'rooftop', name: 'Rooftop', nk: 'bgs.rooftop', art: function () {
    return [
      r(0, 0, 120, 120, '#0f1319'),                                 // sky
      c(18, 15, 0.9, '#2f3742'), c(34, 26, 0.8, '#2a313a'), c(52, 12, 0.9, '#2f3742'),
      c(72, 22, 0.8, '#2a313a'), c(104, 18, 0.9, '#2f3742'),
      r(4, 52, 16, 26, '#171c22'), r(24, 44, 14, 34, '#1a2028'), r(42, 58, 12, 20, '#151a20'),    // skyline
      r(58, 40, 16, 38, '#1a2028'), r(78, 50, 14, 28, '#171c22'), r(96, 46, 16, 32, '#1a2028'),
      r(0, 86, 120, 34, '#11151a'), r(0, 84, 120, 2.4, '#222932'),  // roof floor
      r(6, 68, 108, 2.2, '#2a3038'),                                // railing
      r(8, 68, 2.2, 16, '#2a3038'), r(36, 68, 2.2, 16, '#2a3038'), r(64, 68, 2.2, 16, '#2a3038'),
      r(92, 68, 2.2, 16, '#2a3038'), r(112, 68, 2.2, 16, '#2a3038'),
      r(86, 42, 22, 3, '#252c34'), r(88, 45, 18, 19, '#1d232a'),    // water tank
      r(90, 64, 2, 6, '#252c34'), r(102, 64, 2, 6, '#252c34')
    ];
  }},
  {id: 'arena', name: 'Arena', nk: 'bgs.arena', art: function () {
    return [
      r(0, 0, 120, 120, '#0c0f13'),                                 // hall
      p('M14,0 L30,0 L54,84 L42,84 Z', '#ffffff', 'opacity=".035"'),// two still spotlights
      p('M106,0 L90,0 L66,84 L78,84 Z', '#ffffff', 'opacity=".035"'),
      r(0, 46, 120, 8, '#181d24'), r(0, 56, 120, 8, '#1c222a'), r(0, 66, 120, 8, '#20262f'),   // stands
      r(0, 84, 120, 36, '#241d15'), r(0, 84, 120, 2, '#2f2618'),    // floor
      r(34, 80, 52, 7, '#232830'),                                  // platform
      r(38, 70, 44, 3, '#3b434e'),                                  // barbell
      r(40, 63, 4, 17, '#20252c'), r(76, 63, 4, 17, '#20252c'),
      r(46, 65, 3, 13, '#272d35'), r(71, 65, 3, 13, '#272d35')
    ];
  }},
  {id: 'summit', name: 'Summit', nk: 'bgs.summit', art: function () {
    return [
      r(0, 0, 120, 120, '#101821'),                                 // sky
      c(62, 44, 11, '#d3b57e'),                                     // sun
      p('M0,58 L22,40 L40,56 L58,34 L78,56 L96,44 L120,62 L120,120 L0,120 Z', '#182029'),
      p('M0,76 L26,58 L48,74 L70,56 L92,74 L120,60 L120,120 L0,120 Z', '#1d2831'),
      p('M0,96 L24,78 L52,96 L78,78 L104,98 L120,88 L120,120 L0,120 Z', '#232f38'),
      r(0, 106, 120, 14, '#0e1418'),                                // foreground
      r(58, 64, 1.6, 26, '#2b333c'),                                // flag pole
      p('M59.6,64 L70,67.5 L59.6,71 Z', '#c8a06a')                  // flag
    ];
  }},
  {id: 'stage', name: 'Big stage', nk: 'bgs.stage', art: function () {
    return [
      r(0, 0, 120, 120, '#0b0e12'),                                 // hall
      p('M0,0 L20,0 L16,120 L0,120 Z', '#221a1e'),                  // curtains
      p('M120,0 L100,0 L104,120 L120,120 Z', '#221a1e'),
      p('M20,0 L30,0 L26,120 L16,120 Z', '#1a1418'),
      p('M100,0 L90,0 L94,120 L104,120 Z', '#1a1418'),
      p('M34,0 L46,0 L60,94 L50,94 Z', '#ffffff', 'opacity=".04"'), // stage lights
      p('M86,0 L74,0 L60,94 L70,94 Z', '#ffffff', 'opacity=".04"'),
      r(0, 96, 120, 24, '#14171c'), r(0, 96, 120, 1.6, '#222932'),  // floor
      r(48, 86, 24, 2.6, '#3b434e'),                                // dumbbell
      r(46, 80, 4, 15, '#20252c'), r(70, 80, 4, 15, '#20252c')
    ];
  }}
];

function T(k, v) { return g.I18n ? g.I18n.t(k, v) : k; }
function sceneName(s) { return g.I18n && s.nk ? g.I18n.t(s.nk) : s.name; }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function find(id) { for (var i = 0; i < SCENES.length; i++) if (SCENES[i].id === id) return SCENES[i]; return null; }
var cur = NONE, cache = {};

function list() {
  return SCENES.map(function (s) { return {id: s.id, name: sceneName(s)}; });
}
function scene(id) { return find(id) || SCENES[0]; }
/** A usable scene id: anything unknown (or empty) is Plain. */
function clean(id) { var s = find(String(id == null ? '' : id).toLowerCase()); return s ? s.id : NONE; }

/** The layered scene as SVG markup; '' for Plain (no scene). */
function svg(id) {
  var s = find(clean(id));
  if (!s || !s.art) return '';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + BOX + ' ' + BOX +
    '" width="' + BOX + '" height="' + BOX + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
    s.art().join('') + '</svg>';
}
/** The picture itself: a hand-made file when one was cut, else the drawn SVG as a data URI. */
function src(id) {
  var s = find(clean(id));
  if (!s || !s.art) return '';
  return s.img || 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg(s.id));
}
/** A CSS background-image value for a scene, or 'none' for Plain. */
function css(id) {
  var u = src(id);
  return u ? "url('" + u + "')" : 'none';
}
/** What a lock means, in plain words. lock = {level: n} or {ach: id, title: '...'} */
function lockText(lock) {
  if (!lock) return '';
  if (lock.level != null) return T('bgs.lockLevel', {n: lock.level});
  return T('bgs.lockAch', {what: lock.title || T('bgs.anAch')});
}
/** The id that may be picked, or null when the scene is still locked. */
function choose(id, locks) {
  var v = clean(id);
  if (v === NONE) return v;
  return (locks && has(locks, v)) ? null : v;
}

/* ---------- painting ---------- */
function current() { return cur; }

function apply(el, id, opts) {
  if (!el || !el.style) return;
  var v = clean(id == null ? cur : id), s = find(v);
  if (!s || !s.art) {
    el.style.backgroundImage = '';
    el.style.backgroundSize = '';
    el.style.backgroundPosition = '';
    if (el.classList) el.classList.remove('bgscene');
    return;
  }
  el.style.backgroundImage = (opts && opts.scrim ? 'linear-gradient(rgba(10,12,15,.62),rgba(10,12,15,.84)),' : '') + css(v);
  el.style.backgroundSize = 'cover';
  el.style.backgroundPosition = (opts && opts.scrim) ? 'center 32%' : 'center bottom';
  if (el.classList) el.classList.add('bgscene');
}
/** The Home level-card character. */
function home() { if (g.document) apply(g.document.getElementById('lifterFig')); }
/** My profile head band (dimmed behind the name so the text stays readable). */
function head(el) { apply(el, cur, {scrim: true}); }

function repaint() {
  home();
  if (g.GymProfile && g.GymProfile.refreshBg) g.GymProfile.refreshBg();
}

/** One Image of a scene, cached, for the share card canvas (null for Plain or when it cannot load). */
function image(id) {
  var v = clean(id);
  if (v === NONE) return Promise.resolve(null);
  if (cache[v]) return cache[v];
  cache[v] = new Promise(function (res) {
    if (!g.Image || !g.document) { res(null); return; }
    var im = new g.Image();
    im.onload = function () { res(im); };
    im.onerror = function () { res(null); };
    im.src = src(v);
  });
  return cache[v];
}
/** Draw a scene as a full-bleed (cover) backdrop: the share card's own size, any aspect. */
function paint(ctx, id, w, h) {
  return image(id).then(function (im) {
    if (!im || !ctx) return false;
    var sw = im.naturalWidth || BOX, sh = im.naturalHeight || BOX;
    var k = Math.max(w / sw, h / sh), dw = sw * k, dh = sh * k;
    ctx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return true;
  });
}

/* ---------- stored choice ---------- */
function set(id, locks) {
  var v = choose(id, locks);
  if (v == null) return Promise.resolve(null);
  cur = v;
  if (!(g.Store && g.Store.set)) { repaint(); return Promise.resolve(cur); }
  return g.Store.set(KEY, cur === NONE ? '' : cur).then(function () { repaint(); return cur; },
    function () { return cur; });
}
function load() {
  if (!(g.Store && g.Store.get)) { repaint(); return Promise.resolve(cur); }
  return g.Store.get(KEY).then(function (v) { cur = clean(v); repaint(); return cur; },
    function () { return cur; });
}

g.GymBg = {KEY: KEY, NONE: NONE, SCENES: SCENES,
  list: list, scene: scene, clean: clean, svg: svg, css: css, src: src, lockText: lockText, choose: choose,
  current: current, apply: apply, home: home, head: head, image: image, paint: paint,
  set: set, load: load, repaint: repaint};
})(window);
