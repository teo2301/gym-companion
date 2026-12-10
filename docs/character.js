/* Gym Companion lifter avatar: illustrated male / female lifter, one sprite per level.
   Lifter.svg(score, opts) -> SVG markup. score = overall strength score (0..5). Level = tier + 1:
   Beginner 0-1 -> 1, Novice 1-2 -> 2, Intermediate 2-3 -> 3, Advanced 3-4 -> 4, Elite 4-5 -> 5;
   untrained (score < 0) shows level 1. Sprites live in lifter/{m,f}{1..5}.webp; each has a
   lifter/{m,f}{n}.skin.png mask so the six skin tones are recoloured on a canvas at runtime
   (the art is drawn in 'beige'; that tone is shown as-is, the others are cached as data URLs).
   The previous procedural cartoon is in character.js.bak_cartoon. */
(function () {
  'use strict';
  // Skin tones: [base, shade, highlight]. Only base is used for the recolour; the swatch shows it.
  var TONES = {
    porcelain: ['#f3d2bb', '#d6a689', '#fce6d7'],
    beige:     ['#e9b48a', '#c98d62', '#f6cfa9'],
    tan:       ['#d39a6a', '#ad7445', '#e7b88c'],
    olive:     ['#b47e52', '#8d5b33', '#cb9a6e'],
    brown:     ['#8d5a37', '#6b3f22', '#a8744d'],
    deep:      ['#5f3b23', '#432817', '#7c5135']
  };
  var TONE_ORDER = ['porcelain', 'beige', 'tan', 'olive', 'brown', 'deep'], REF = 'beige';
  var BASE = 'lifter/', BOX = 490;
  var SIZE = {m: [490, 467], f: [490, 490]};   // sprite canvas per body; feet sit on the box bottom
  // Hairstyles per body. The first entry is the sheet's own hair (files lifter/{b}{n}.webp);
  // others are lifter/{b}{n}-{id}.webp + .skin.png. Add entries here when new art is cut (avatar/HAIR_BRIEF.md).
  var HAIRS = {m: [{id: 'short', name: 'Short'}, {id: 'buzz', name: 'Buzz cut'}, {id: 'fade', name: 'Fade'}, {id: 'afro', name: 'Afro'}, {id: 'hightop', name: 'High-top'}, {id: 'twists', name: 'Twists'}, {id: 'locs', name: 'Locs'}, {id: 'cornrows', name: 'Cornrows'}, {id: 'curly', name: 'Curly top'}, {id: 'bald', name: 'Bald'}, {id: 'long', name: 'Man bun'}], f: [{id: 'ponytail', name: 'Ponytail'}, {id: 'afro', name: 'Afro'}, {id: 'puffs', name: 'Afro puffs'}, {id: 'braids', name: 'Box braids'}, {id: 'locs', name: 'Locs'}, {id: 'bun', name: 'Bun'}, {id: 'curly', name: 'Curly'}, {id: 'pixie', name: 'Pixie'}, {id: 'hijab', name: 'Sport hijab'}]};
  // Hair colour presets for the Settings row; any '#rrggbb' works (colour picker). null = the art's own colour.
  var HAIR_COLORS = [{id: 'black', name: 'Black', color: '#1d1b1c'}, {id: 'darkbrown', name: 'Dark brown', color: '#3e2a1e'},
    {id: 'brown', name: 'Brown', color: '#6e4528'}, {id: 'auburn', name: 'Auburn', color: '#8c3a1e'},
    {id: 'ginger', name: 'Ginger', color: '#c4652c'}, {id: 'blonde', name: 'Blonde', color: '#e2c078'},
    {id: 'platinum', name: 'Platinum', color: '#eee6d2'}, {id: 'grey', name: 'Grey', color: '#a8a8ae'}];
  var tone = REF, body = null, sexHint = null, hair = null, hairColor = null;
  var cache = {}, busy = {};

  function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function level(score) { return !(score >= 0) ? 1 : Math.min(5, Math.floor(score) + 1); }
  function bodyNow() { return body || (sexHint === 'female' ? 'f' : 'm'); }
  function hairNow(b) {
    var l = HAIRS[b];
    for (var i = 0; i < l.length; i++) if (l[i].id === hair) return hair;
    return l[0].id;
  }
  function stem(b, lv) { var h = hairNow(b); return b + lv + (h === HAIRS[b][0].id ? '' : '-' + h); }
  function key(b, lv, t) { return stem(b, lv) + '.' + t + (hairColor ? '.' + hairColor.slice(1) : ''); }
  function stock(t) { return t === REF && !hairColor; }
  function src(b, lv) { return BASE + stem(b, lv) + '.webp'; }

  function load(u) {
    return new Promise(function (ok, no) { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = no; i.src = u; });
  }
  /** Sprite of body b, level lv, recoloured to tone t, on a canvas of the sprite's own size. */
  function paint(b, lv, t) {
    var st = stem(b, lv);
    var hc = hairColor;
    return Promise.all([load(BASE + st + '.webp'), t === REF ? null : load(BASE + st + '.skin.png'),
      hc ? load(BASE + st + '.hair.png').catch(function () { return null; }) : null]).then(function (im) {
      var w = im[0].naturalWidth, h = im[0].naturalHeight, c = document.createElement('canvas');
      c.width = w; c.height = h;
      var x = c.getContext('2d', {willReadFrequently: true});
      function maskOf(img) { x.clearRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; }
      var m = im[1] ? maskOf(im[1]) : null, hm = im[2] ? maskOf(im[2]) : null;
      x.clearRect(0, 0, w, h); x.drawImage(im[0], 0, 0);
      if (!m && !hm) return c;
      var d = x.getImageData(0, 0, w, h), p = d.data;
      if (hm) recolourHair(p, hm, rgb(hc));
      if (!m) { x.putImageData(d, 0, 0); return c; }
      var to = rgb(TONES[t][0]), from = rgb(TONES[REF][0]);
      var k0 = to[0] / from[0], k1 = to[1] / from[1], k2 = to[2] / from[2];
      for (var i = 0; i < p.length; i += 4) {
        var a = m[i] / 255; if (!a) continue;
        p[i] += (Math.min(255, p[i] * k0) - p[i]) * a;
        p[i + 1] += (Math.min(255, p[i + 1] * k1) - p[i + 1]) * a;
        p[i + 2] += (Math.min(255, p[i + 2] * k2) - p[i + 2]) * a;
      }
      x.putImageData(d, 0, 0);
      return c;
    });
  }
  /** Hair: keep the art's light and shade, swap the colour. Each pixel's brightness relative to the hair's
      typical brightness scales the new colour; brighter-than-typical pixels (highlights) lift towards white. */
  function recolourHair(p, hm, to) {
    var hist = new Uint32Array(256), n = 0, i, L;
    for (i = 0; i < p.length; i += 4) if (hm[i] > 127) { hist[(p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0]++; n++; }
    if (!n) return;
    var ref = 0, acc = 0; while (ref < 255 && (acc += hist[ref]) < n / 2) ref++;
    ref = Math.max(ref, 8);
    for (i = 0; i < p.length; i += 4) {
      var a = hm[i] / 255; if (!a) continue;
      L = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000;
      for (var k = 0; k < 3; k++) {
        var v = L <= ref ? to[k] * L / ref : to[k] + (255 - to[k]) * Math.min(1, (L - ref) / (255 - ref));
        p[i + k] += (v - p[i + k]) * a;
      }
    }
  }
  /** Recolour one sprite to tone t (async, cached). Updates any <image> already on screen. */
  function tint(b, lv, t) {
    var k = key(b, lv, t);
    if (cache[k] || busy[k] || stock(t)) return;
    busy[k] = true;
    paint(b, lv, t).then(function (c) {
      var url = c.toDataURL('image/webp', 0.9);
      if (url.indexOf('data:image/webp') !== 0) url = c.toDataURL('image/png');
      cache[k] = url;
      Array.prototype.forEach.call(document.querySelectorAll('image[data-lk="' + k + '"]'), function (n) {
        n.setAttribute('href', url); n.setAttributeNS('http://www.w3.org/1999/xlink', 'href', url);
      });
    }).catch(function () {}).then(function () { delete busy[k]; });
  }
  /** The five level pictures of the current character (body, hair, tone) as small square images for the
      watch, which cannot load the sprites itself: {key, imgs: [base64 webp/png, level 1..5]}. */
  function watchImages(px) {
    var b = bodyNow(), wh = SIZE[b], out = {key: b + '|' + hairNow(b) + '|' + tone + '|' + (hairColor || ''), size: px, imgs: []};
    var lvs = [1, 2, 3, 4, 5];
    return Promise.all(lvs.map(function (lv) { return paint(b, lv, tone); })).then(function (cs) {
      cs.forEach(function (c) {
        var o = document.createElement('canvas'); o.width = o.height = px;
        var x = o.getContext('2d'), k = px / BOX;
        x.imageSmoothingQuality = 'high';
        x.drawImage(c, 0, (BOX - wh[1]) * k, wh[0] * k, wh[1] * k);
        var url = o.toDataURL('image/webp', 0.82);
        if (url.indexOf('data:image/webp') !== 0) url = o.toDataURL('image/png');
        out.imgs.push(url.slice(url.indexOf(',') + 1));
      });
      return out;
    });
  }
  function warm() { var b = bodyNow(); for (var lv = 1; lv <= 5; lv++) tint(b, lv, tone); }

  /** Choose the character's skin tone; unknown ids fall back to the default. Returns the id used. */
  function setTone(id) { tone = TONES[id] ? id : REF; warm(); return tone; }
  /** 'm' | 'f' picks the character; anything else means "follow the profile sex". Returns the body shown. */
  function setBody(id) { body = id === 'm' || id === 'f' ? id : null; warm(); return bodyNow(); }
  /** Profile sex ('female' | 'male' | null), used when no body was chosen explicitly. */
  function setSex(s) { sexHint = s; warm(); return bodyNow(); }
  /** Hairstyle id; one the current body has no art for falls back to that body's default. */
  function setHair(id) { hair = id || null; warm(); return hairNow(bodyNow()); }
  /** Hair colour '#rrggbb' (or a preset id); anything else = the art's own colour. Returns the colour used. */
  function setHairColor(c) {
    for (var i = 0; i < HAIR_COLORS.length; i++) if (HAIR_COLORS[i].id === c) c = HAIR_COLORS[i].color;
    hairColor = typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null;
    warm(); return hairColor;
  }

  function svg(score, opts) {
    opts = opts || {};
    var b = bodyNow(), lv = level(score), k = key(b, lv, tone), wh = SIZE[b];
    var url = stock(tone) ? src(b, lv) : (cache[k] || src(b, lv));
    if (!stock(tone) && !cache[k]) tint(b, lv, tone);
    var o = '<svg class="lifter lv' + lv + (opts.cls ? ' ' + opts.cls : '') + '" viewBox="0 0 ' + BOX + ' ' + BOX +
      '" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" role="img" aria-label="Lifter level ' + lv + '">';
    if (lv >= 4) {   // the sheet's level 4 (accent) and level 5 (gold) glows; style= so var() resolves
      var gc = lv >= 5 ? '#ffc23a' : 'var(--volt,#d7ff3e)', id = 'lfa' + lv;
      o += '<defs><radialGradient id="' + id + '" cx="50%" cy="50%" r="50%"><stop offset="0" style="stop-color:' + gc + ';stop-opacity:' + (lv >= 5 ? '.42' : '.28') + '"/>' +
        '<stop offset="1" style="stop-color:' + gc + ';stop-opacity:0"/></radialGradient></defs>' +
        '<circle class="aura" cx="245" cy="230" r="240" fill="url(#' + id + ')" style="transform-origin:245px 230px"/>';
    }
    o += '<image data-lk="' + k + '" href="' + url + '" xlink:href="' + url + '" x="0" y="' + (BOX - wh[1]) +
      '" width="' + wh[0] + '" height="' + wh[1] + '"/></svg>';
    return o;
  }

  window.Lifter = {svg: svg, setTone: setTone, tone: function () { return tone; },
    tones: function () { return TONE_ORDER.map(function (k) { return {id: k, color: TONES[k][0]}; }); },
    setBody: setBody, setSex: setSex, body: bodyNow, chosenBody: function () { return body; }, level: level,
    setHair: setHair, hair: function () { return hairNow(bodyNow()); },
    hairs: function () { return HAIRS[bodyNow()].slice(); }, watchImages: watchImages,
    setHairColor: setHairColor, hairColor: function () { return hairColor; }, hairColors: function () { return HAIR_COLORS.slice(); }};
})();
