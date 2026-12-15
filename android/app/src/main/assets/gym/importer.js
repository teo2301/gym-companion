/* Sollevo import (phase Z): workouts from another app's CSV export. Pure, no DOM: the screens live in
 * index.html (importFlow). One row = one set.
 *
 *   Importer.read(text)                   -> {format, headers, rows, needsUnit, unit, mapping}
 *   Importer.FIELDS                       -> the columns a generic CSV can be mapped to
 *   Importer.sessions(file, opts)         -> [{title, start, end, date_str, exercises: {name: [sets]}, srcNames}]
 *       opts = {unit: 'kg'|'lb', mapping (generic files), names: {source name: Sollevo name}}
 *   Importer.matchNames(names, known)     -> {source name: {to, score, guesses: [names]}}
 *   Importer.dedupe(list, existing)       -> {fresh: [...], dupes: n}
 *
 * Known exports, recognised by their header row: Hevy (and Sollevo's own CSV, the same format), Strong, FitNotes
 * and JEFIT (its multi-section backup: the exercise log section). Anything else is mapped column by column.
 * Weights end up in kg like everything Sollevo stores; Strong and JEFIT don't say their unit, so the person picks it.
 */
(function (global) {
'use strict';

var LB = 0.45359237;
var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function num(v) { var x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(x) ? x : 0; }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function r2(x) { return Math.round(x * 100) / 100; }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function ds(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function low(s) { return String(s == null ? '' : s).trim().toLowerCase(); }

/* ---------- CSV: quotes, "" escapes, CRLF, a BOM, comma / semicolon / tab ---------- */
function sniff(line) {
  var best = ',', n = 0;
  [',', ';', '\t'].forEach(function (d) {
    var c = 0, q = false;
    for (var i = 0; i < line.length; i++) { var ch = line[i]; if (ch === '"') q = !q; else if (!q && ch === d) c++; }
    if (c > n) { n = c; best = d; }
  });
  return best;
}
function parseCsv(text, delim) {
  text = String(text || '').replace(/^﻿/, '');
  delim = delim || sniff(text.split(/\r?\n/)[0] || '');
  var rows = [], row = [], cell = '', q = false, i, ch;
  for (i = 0; i < text.length; i++) {
    ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}
function objects(rows) {
  var h = (rows[0] || []).map(function (x) { return String(x).trim(); });
  return {headers: h, rows: rows.slice(1).map(function (r) {
    var o = {}; h.forEach(function (k, i) { o[k] = r[i] == null ? '' : String(r[i]).trim(); }); return o;
  })};
}

/* ---------- dates ---------- */
// "13 Dec 2026, 18:00" (Hevy), "2026-12-13 18:00:00" / "2026-12-13T18:00" / "2026-12-13" (Strong, FitNotes, JEFIT),
// "13/12/2026 18:00" or "12/13/2026" (dayFirst decides). A date with no time starts at 12:00, so time zones
// can never move it to another day. Returns local ms, or 0.
function parseDate(s, dayFirst) {
  s = String(s || '').trim();
  var m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    var mi = MONTHS.indexOf(m[2].toLowerCase());
    return mi < 0 ? 0 : new Date(+m[3], mi, +m[1], m[4] != null ? +m[4] : 12, m[5] != null ? +m[5] : 0).getTime();
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], m[4] != null ? +m[4] : 12, m[5] != null ? +m[5] : 0).getTime();
  m = /^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    var y = +m[3] < 100 ? 2000 + +m[3] : +m[3], d = dayFirst ? +m[1] : +m[2], mo = dayFirst ? +m[2] : +m[1];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return 0;
    return new Date(y, mo - 1, d, m[4] != null ? +m[4] : 12, m[5] != null ? +m[5] : 0).getTime();
  }
  return 0;
}
/* Slashed dates: day first unless a value proves otherwise (13/.. = day first, ../13 = month first);
 * with nothing to go on, US English means month first. */
function dayFirstFor(values, lang) {
  var df = null;
  values.forEach(function (v) {
    var m = /^(\d{1,2})[\/.](\d{1,2})[\/.]/.exec(String(v || '').trim());
    if (!m) return;
    if (+m[1] > 12) df = true; else if (+m[2] > 12 && df === null) df = false;
  });
  return df !== null ? df : !/^en-US$/i.test(lang || '');
}
// "1h 5m", "45m", "1:05:00", "3900" (seconds) -> minutes
function minutesOf(v) {
  var s = String(v || '').trim(), h = /(\d+)\s*h/i.exec(s), m = /(\d+)\s*m(?!s)/i.exec(s), t;
  if (h || m) return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
  if ((t = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s))) return t[3] != null ? +t[1] * 60 + +t[2] : +t[1];
  return num(s) > 0 ? Math.round(num(s) / 60) : 0;
}

/* ---------- formats ---------- */
function hasAll(h, keys) { var l = h.map(low); return keys.every(function (k) { return l.indexOf(k) >= 0; }); }
function col(h, names) {
  var l = h.map(low);
  for (var i = 0; i < names.length; i++) { var j = l.indexOf(names[i]); if (j >= 0) return h[j]; }
  return null;
}
/* The generic mapping: which column holds what. Every known format is described with the same shape. */
var FIELDS = ['date', 'title', 'exercise', 'weight', 'reps', 'unit', 'set', 'rpe', 'notes', 'seconds', 'km', 'end', 'duration'];
function guessMapping(h) {
  return {
    date: col(h, ['date', 'start_time', 'start time', 'day', 'mydate', 'datetime', 'workout date']),
    title: col(h, ['title', 'workout name', 'workout', 'routine', 'session']),
    exercise: col(h, ['exercise', 'exercise_title', 'exercise name', 'ename', 'name', 'movement', 'lift']),
    weight: col(h, ['weight', 'weight_kg', 'weight (kg)', 'weight (kgs)', 'weight_lbs', 'weight (lbs)', 'load', 'kg', 'lbs', 'lb']),
    reps: col(h, ['reps', 'repetitions', 'rep', 'reps done']),
    unit: col(h, ['unit', 'units', 'weight unit', 'weight_unit']),
    set: col(h, ['set', 'set_index', 'set order', 'set number', 'set #', 'set_type']),
    rpe: col(h, ['rpe']),
    notes: col(h, ['notes', 'exercise_notes', 'comment', 'comments']),
    seconds: col(h, ['seconds', 'duration_seconds', 'time (s)', 'duration (s)']),
    km: col(h, ['distance_km', 'distance (km)', 'km']),
    end: col(h, ['end_time', 'end time', 'end']),
    duration: col(h, ['duration', 'duration (min)', 'minutes'])
  };
}
function detect(h) {
  if (hasAll(h, ['title', 'start_time', 'exercise_title', 'set_index']) && (hasAll(h, ['weight_kg']) || hasAll(h, ['weight_lbs'])))
    return {format: 'hevy', unit: hasAll(h, ['weight_kg']) ? 'kg' : 'lb', needsUnit: false, mapping: {
      date: col(h, ['start_time']), title: col(h, ['title']), exercise: col(h, ['exercise_title']),
      weight: col(h, ['weight_kg', 'weight_lbs']), reps: col(h, ['reps']), set: col(h, ['set_index']), type: col(h, ['set_type']),
      rpe: col(h, ['rpe']), notes: col(h, ['exercise_notes']), seconds: col(h, ['duration_seconds']),
      km: col(h, ['distance_km', 'distance_miles']), end: col(h, ['end_time']), ss: col(h, ['superset_id'])}};
  if (hasAll(h, ['date', 'workout name', 'exercise name', 'set order', 'weight', 'reps']))
    return {format: 'strong', unit: null, needsUnit: true, mapping: {
      date: col(h, ['date']), title: col(h, ['workout name']), exercise: col(h, ['exercise name']), weight: col(h, ['weight']),
      reps: col(h, ['reps']), set: col(h, ['set order']), type: col(h, ['set order']), rpe: col(h, ['rpe']), notes: col(h, ['notes']),
      seconds: col(h, ['seconds']), km: col(h, ['distance']), duration: col(h, ['duration'])}};
  if (hasAll(h, ['date', 'exercise', 'category', 'reps']) && (col(h, ['weight unit']) || col(h, ['weight (kgs)', 'weight (lbs)']) || col(h, ['weight'])))
    return {format: 'fitnotes', unit: col(h, ['weight (lbs)']) ? 'lb' : col(h, ['weight (kgs)']) ? 'kg' : null,
      needsUnit: !col(h, ['weight unit']) && !col(h, ['weight (kgs)', 'weight (lbs)']), mapping: {
      date: col(h, ['date']), exercise: col(h, ['exercise']), weight: col(h, ['weight', 'weight (kgs)', 'weight (lbs)']),
      unit: col(h, ['weight unit']), reps: col(h, ['reps']), notes: col(h, ['comment']), km: null}};
  return null;
}
/* JEFIT's backup is several CSV tables, each after a "### name ###" line; the workouts are in the exercise log one,
 * where "logs" holds the sets as "60x10,65x8". */
function jefit(text) {
  var lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/), start = -1, end = lines.length, i;
  for (i = 0; i < lines.length; i++) {
    var t = lines[i].trim();
    if (/^#{2,}\s*.*\s*#{2,}$/.test(t)) {
      if (start >= 0) { end = i; break; }
      if (/exercise\s*_?logs?/i.test(t)) start = i + 1;
    }
  }
  if (start < 0) return null;
  var o = objects(parseCsv(lines.slice(start, end).join('\n')));
  if (!col(o.headers, ['logs']) || !col(o.headers, ['mydate', 'date']) || !col(o.headers, ['ename', 'exercise name', 'name'])) return null;
  var rows = [];
  o.rows.forEach(function (r) {
    String(r[col(o.headers, ['logs'])] || '').split(/[,;|]/).forEach(function (piece, k) {
      var m = /^\s*([\d.]+)\s*[x×]\s*(\d+)\s*$/i.exec(piece);
      if (m) rows.push({date: r[col(o.headers, ['mydate', 'date'])], exercise: r[col(o.headers, ['ename', 'exercise name', 'name'])],
        weight: m[1], reps: m[2], set: String(k + 1)});
    });
  });
  return {format: 'jefit', headers: ['date', 'exercise', 'weight', 'reps', 'set'], rows: rows, unit: null, needsUnit: true,
    mapping: {date: 'date', exercise: 'exercise', weight: 'weight', reps: 'reps', set: 'set'}};
}

function read(text) {
  var j = /^\s*﻿?\s*#{2,}/m.test(String(text || '').slice(0, 4000)) ? jefit(text) : null;
  if (j) return j;
  var o = objects(parseCsv(text));
  if (!o.headers.length || !o.rows.length) return {format: 'empty', headers: o.headers, rows: [], needsUnit: false, unit: null, mapping: {}};
  var d = detect(o.headers);
  if (d) return {format: d.format, headers: o.headers, rows: o.rows, needsUnit: d.needsUnit, unit: d.unit, mapping: d.mapping};
  var g = guessMapping(o.headers);
  return {format: 'generic', headers: o.headers, rows: o.rows, needsUnit: !g.unit, unit: null, mapping: g};
}

/* ---------- set type from whatever the source writes ---------- */
function setType(v) {
  var s = low(v);
  if (s === 'w' || /warm/.test(s)) return 'warmup';
  if (s === 'f' || /fail/.test(s)) return 'failure';
  if (s === 'd' || /drop/.test(s)) return 'drop';
  return 'normal';
}

/* ---------- rows -> sessions ---------- */
function sessions(file, opts) {
  opts = opts || {};
  var mp = opts.mapping || file.mapping || {}, names = opts.names || {}, fmt = file.format;
  var get = function (r, k) { return mp[k] ? String(r[mp[k]] == null ? '' : r[mp[k]]).trim() : ''; };
  var df = dayFirstFor(file.rows.slice(0, 400).map(function (r) { return get(r, 'date'); }), opts.lang);
  var by = {}, order = [], skipped = 0;
  file.rows.forEach(function (r) {
    var start = parseDate(get(r, 'date'), df), exRaw = get(r, 'exercise');
    if (!start || !exRaw) { skipped++; return; }
    var title = get(r, 'title') || 'Workout';
    var key = (fmt === 'hevy' || mp.title ? title + '|' : '') + (fmt === 'fitnotes' || fmt === 'jefit' || !/[ T]\d{1,2}:\d{2}|, \d{1,2}:\d{2}/.test(get(r, 'date'))
      ? ds(new Date(start)) : String(start));
    var s = by[key];
    if (!s) {
      s = by[key] = {title: title.slice(0, 60), start: start, end: 0, date_str: ds(new Date(start)), exercises: {}, notes: {}, srcNames: {}};
      order.push(key);
    }
    var endMs = parseDate(get(r, 'end'), df), mins = minutesOf(get(r, 'duration'));
    if (endMs > start) s.end = Math.max(s.end, endMs);
    else if (mins > 0) s.end = Math.max(s.end, start + mins * 60000);
    // unit: the file's, a unit column ("lbs", "kgs", "lb"), or the person's choice
    var unit = file.unit || opts.unit || 'kg', u = low(get(r, 'unit'));
    if (/lb/.test(u)) unit = 'lb'; else if (/kg/.test(u)) unit = 'kg';
    var w = num(get(r, 'weight')), reps = Math.round(num(get(r, 'reps'))), sec = Math.round(num(get(r, 'seconds'))), km = num(get(r, 'km'));
    if (fmt === 'hevy' && /miles/i.test(mp.km || '')) km = km * 1.609344;
    if (fmt === 'strong' && km > 0 && unit === 'lb') km = km * 1.609344;          // Strong writes miles for imperial users
    if (unit === 'lb') w = w * LB;
    w = Math.max(0, Math.min(1000, r2(w)));
    if (!(reps > 0) && !(sec > 0) && !(km > 0)) { skipped++; return; }
    var name = names[exRaw] || exRaw, sets = s.exercises[name] || (s.exercises[name] = []);
    s.srcNames[name] = exRaw;
    var rpe = num(get(r, 'rpe'));
    sets.push({weight_kg: reps > 0 ? w : 0, reps: Math.max(0, Math.min(1000, reps)), set_type: setType(mp.type ? r[mp.type] : get(r, 'set')),
      set_index: sets.length, distance_km: km > 0 ? r2(km) : 0, duration_seconds: sec > 0 ? Math.min(86400, sec) : 0,
      rpe: rpe >= 1 && rpe <= 10 ? rpe : null});
    var note = get(r, 'notes');
    if (note && !/^mode=/.test(note) && !s.notes[name]) s.notes[name] = note.replace(/\s+/g, ' ').slice(0, 300);
  });
  var out = order.map(function (k) {
    var s = by[k];
    if (!s.end || s.end < s.start) s.end = s.start;
    var o = {title: s.title, start: s.start, end: s.end, date_str: s.date_str, exercises: s.exercises, srcNames: s.srcNames};
    if (Object.keys(s.notes).length) o.exNotes = s.notes;
    return o;
  }).sort(function (a, b) { return a.start - b.start; });
  out.skipped = skipped;
  return out;
}

/* ---------- exercise names ---------- */
var SYN = {db: 'dumbbell', dumbbells: 'dumbbell', bb: 'barbell', kb: 'kettlebell', ohp: 'overhead press', rdl: 'romanian deadlift',
  military: 'overhead', biceps: 'bicep', tricep: 'triceps', pullup: 'pull up', pullups: 'pull up', chinup: 'chin up', chinups: 'chin up',
  pushup: 'push up', pushups: 'push up', situp: 'sit up', pulldown: 'pulldown', ez: 'ez', smith: 'smith', cable: 'cable',
  squats: 'squat', lunges: 'lunge', curls: 'curl', raises: 'raise', rows: 'row', presses: 'press', dips: 'dip', extensions: 'extension',
  flyes: 'fly', flies: 'fly', crunches: 'crunch', deadlifts: 'deadlift', shrugs: 'shrug'};
var DROP = {flat: 1, exercise: 1, the: 1, with: 1, on: 1, a: 1, and: 1, of: 1, conventional: 1, back: 0};
var EQUIP_T = {barbell: 1, dumbbell: 1, cable: 1, machine: 1, smith: 1, kettlebell: 1, ez: 1, bar: 1, bodyweight: 1, band: 1, trap: 1, plate: 1};
// plural -> singular, the same on both sides ("crossovers", "raises"); "press" and "abs" are left alone
function stem(w) { return w.length > 4 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w; }
function tokens(name) {
  var t = low(name).replace(/\b(pull|chin|push|sit)\s*-?\s*ups?\b/g, '$1 up').replace(/\bskull\s*-?\s*crushers?\b/g, 'skullcrusher')
    .replace(/[()\-–_,./]+/g, ' ').replace(/\bpull\s+down\b/g, 'pulldown').split(/\s+/), out = [];
  t.forEach(function (w) {
    if (!w) return;
    (SYN[w] || w).split(' ').forEach(function (x) { x = stem(x); if (!DROP[x] && out.indexOf(x) < 0) out.push(x); });
  });
  return out;
}
/* Shared words over all words. A source name that names no equipment ("Deadlift") is compared without the
 * library's equipment word, so "Deadlift (Barbell)" is a full match rather than half of one. */
function score(a, b) {
  var A = tokens(a), B = tokens(b), inter = 0;
  if (!A.some(function (x) { return EQUIP_T[x]; })) B = B.filter(function (x) { return !EQUIP_T[x]; });
  A.forEach(function (x) { if (B.indexOf(x) >= 0) inter++; });
  var uni = A.length + B.length - inter;
  return uni ? inter / uni : 0;
}
/* known = Sollevo names (presets + the person's own). Exact (any case) wins, then the closest by shared words.
 * An equipment word in one name but not the other costs a little, so "Bench Press" picks the barbell version. */
function matchNames(list, known) {
  var exact = {}, out = {};
  known.forEach(function (k) { exact[low(k)] = k; });
  list.forEach(function (n) {
    if (has(exact, low(n))) { out[n] = {to: exact[low(n)], score: 1, guesses: [exact[low(n)]]}; return; }
    var plain = !tokens(n).some(function (x) { return EQUIP_T[x]; });
    var ranked = known.map(function (k) {
      var s = score(n, k), m = /\((barbell|dumbbell|machine|cable)\)/i.exec(k);
      // no equipment named: ties go barbell, then dumbbell, machine, cable (the usual default of each lift)
      if (s > 0 && plain && m) s += {barbell: 0.04, dumbbell: 0.03, machine: 0.02, cable: 0.01}[m[1].toLowerCase()];
      return [s, k];
    }).filter(function (x) { return x[0] > 0; }).sort(function (a, b) { return b[0] - a[0] || (a[1] < b[1] ? -1 : 1); });
    // only a close match is taken without asking; anything else is a guess the person confirms
    out[n] = {to: ranked.length && ranked[0][0] >= 0.75 ? ranked[0][1] : null, score: ranked.length ? Math.min(1, ranked[0][0]) : 0,
      guesses: ranked.slice(0, 3).map(function (x) { return x[1]; })};
  });
  return out;
}

/* ---------- duplicates: the same start minute and title, or the same day with the same sets ---------- */
function setsKey(s) {
  var ex = s.exercises || {};
  return Object.keys(ex).sort().map(function (n) {
    return low(n) + ':' + (ex[n] || []).map(function (x) {
      return r2(num(has(x, 'weight_kg') ? x.weight_kg : x.w)) + 'x' + num(has(x, 'reps') ? x.reps : x.r);
    }).join(',');
  }).join(';');
}
function dedupe(list, existing) {
  var seen = {};
  (existing || []).forEach(function (s) {
    seen['t' + Math.floor(num(s.start) / 60000) + '|' + low(s.title)] = 1;
    seen['d' + s.date_str + '|' + setsKey(s)] = 1;
  });
  var fresh = [], dupes = 0;
  list.forEach(function (s) {
    var a = 't' + Math.floor(s.start / 60000) + '|' + low(s.title), b = 'd' + s.date_str + '|' + setsKey(s);
    if (seen[a] || seen[b]) { dupes++; return; }
    seen[a] = seen[b] = 1; fresh.push(s);
  });
  return {fresh: fresh, dupes: dupes};
}

global.Importer = {read: read, parseCsv: parseCsv, parseDate: parseDate, minutesOf: minutesOf, sessions: sessions,
  matchNames: matchNames, dedupe: dedupe, tokens: tokens, FIELDS: FIELDS, LB: LB};
})(window);
