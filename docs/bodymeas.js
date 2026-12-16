/* Sollevo — body measurements (phase K).
 *
 * One entry a day, all fields optional, in cm: {date, waist, chest, arm, thigh, hips}. It is the
 * same pattern as the weigh-in log (bwLog), but it has its own key because the notes, charts and
 * range checks are different. Values are rounded to 0.1 cm and range-checked when read and when
 * saved, so a hand-edited or restored row can never reach the chart.
 *
 * Device-only on purpose: the Progress "Body" card reads it with Store.get('bodyLog') and the sheet
 * writes it with Store.set, which works in the on-device and in the owner-linked store (both keep
 * settings on this phone). It is deliberately NOT in buildSnapshot() (social.js), so measurements are
 * never shared, matching the server's rule that bodyweight is not accepted either.
 *
 * Loaded before progress.js. Uses the page helpers: openSheet, closeSheet, toast, toastOk, buzz, Store.
 *
 * window.BodyMeas = {FIELDS, clean, merge, series, latest, recomp, signed, sheet, load, save}
 */
(function (global) {
'use strict';
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }

/* cm ranges are generous: they only catch typos (8.4 instead of 84), never judge a body. */
var FIELDS = [
  {key: 'waist', label: 'Waist', lkey: 'bms.f.waist', min: 40, max: 200},
  {key: 'chest', label: 'Chest', lkey: 'bms.f.chest', min: 50, max: 200},
  {key: 'arm', label: 'Arm', lkey: 'bms.f.arm', min: 15, max: 80},
  {key: 'thigh', label: 'Thigh', lkey: 'bms.f.thigh', min: 30, max: 120},
  {key: 'hips', label: 'Hips', lkey: 'bms.f.hips', min: 50, max: 200}
];
/* the label shown to the user (FIELDS keeps the English one) */
function shown(f) { return global.I18n ? T(f.lkey) : f.label; }

function num(x) {
  if (x == null || x === '') return null;
  var v = parseFloat(String(x).replace(',', '.'));       // "84,5" is a comma decimal to half of Europe
  return isFinite(v) ? v : null;
}
function round1(v) { return Math.round(v * 10) / 10; }
function dateOk(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d == null ? '' : d)); }
function dstr(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function field(key) {
  for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i].key === key) return FIELDS[i];
  return null;
}

/* One stored row -> {date, <fields that are numbers inside their range>} or null when nothing usable is left. */
function cleanRow(row) {
  if (!row || !dateOk(row.date)) return null;
  var out = {date: String(row.date)}, any = false;
  FIELDS.forEach(function (f) {
    var v = num(row[f.key]);
    if (v == null || v < f.min || v > f.max) return;
    out[f.key] = round1(v); any = true;
  });
  return any ? out : null;
}

/* Whole log -> one cleaned row per day, oldest first. Two rows for the same day merge (the later one wins
 * for a field it carries), so a duplicated day can never split a chart point in two. */
function clean(list) {
  var by = {};
  (Array.isArray(list) ? list : []).forEach(function (r) {
    var c = cleanRow(r); if (!c) return;
    var e = by[c.date] || {date: c.date};
    FIELDS.forEach(function (f) { if (c[f.key] != null) e[f.key] = c[f.key]; });
    by[c.date] = e;
  });
  return Object.keys(by).sort().map(function (d) { return by[d]; });
}

/* Add (or update) one day. Only the fields passed in change, so logging the waist in the morning and the
 * arm in the evening keeps both. Returns the cleaned, sorted log. */
function merge(list, date, vals) {
  var rows = clean(list), row = {date: date};
  FIELDS.forEach(function (f) { if (vals && vals[f.key] != null) row[f.key] = vals[f.key]; });
  var c = cleanRow(row); if (!c) return rows;
  var hit = null;
  for (var i = 0; i < rows.length; i++) if (rows[i].date === c.date) hit = rows[i];
  if (!hit) { hit = {date: c.date}; rows.push(hit); }
  FIELDS.forEach(function (f) { if (c[f.key] != null) hit[f.key] = c[f.key]; });
  rows.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return rows;
}

/* [{date, v}] for one measurement, oldest first, only the days that carry it. */
function series(list, key) {
  var out = [];
  clean(list).forEach(function (r) { if (r[key] != null) out.push({date: r.date, v: r[key]}); });
  return out;
}
function latest(list, key) {
  var s = series(list, key);
  return s.length ? s[s.length - 1] : null;
}

/* "+1.5 kg" / "−2.0 cm" / "no change" (a real minus sign, so a loss reads as a loss). */
function signed(v, unit) {
  var a = round1(Math.abs(v));
  if (a === 0) return T('bms.noChange');
  var t = global.I18n ? global.I18n.num(a, {minimumFractionDigits: 1, maximumFractionDigits: 1}) : a.toFixed(1);
  return (v > 0 ? '+' : '\u2212') + t + (unit || '');
}

/* The recomp line: a smaller waist while the level held or rose. Needs two waist points in the period and
 * two level points to compare (levelPoints), because "held" is meaningless with one point. Wording is a
 * statement, not advice; a waist that grew gets no sentence here at all (the note already says the delta). */
function recomp(list, dlv, levelPoints) {
  var s = series(list, 'waist');
  if (s.length < 2 || !(levelPoints >= 2)) return '';
  var d = round1(s[s.length - 1].v - s[0].v);
  if (!(d < 0)) return '';
  var lv = Math.round(num(dlv) || 0);
  return lv > 0 ? T('bms.recompUp', {d: signed(d, ' cm'), lv: lv}) : T('bms.recompHeld', {d: signed(d, ' cm')});
}

/* ---------- store ---------- */
function load() {
  if (!global.Store || !global.Store.get) return Promise.resolve([]);
  return global.Store.get('bodyLog').then(function (v) { return clean(v); }, function () { return []; });
}
function save(list) {
  var rows = clean(list);
  if (!global.Store || !global.Store.set) return Promise.resolve(rows);
  return global.Store.set('bodyLog', rows).then(function () { return rows; });
}

/* ---------- the "Log measurements" sheet (one day: today) ---------- */
function esc(t) { return global.esc ? global.esc(t) : String(t == null ? '' : t); }

function sheet() {
  return load().then(function (list) {
    var today = dstr(new Date()), cur = null;
    list.forEach(function (r) { if (r.date === today) cur = r; });
    var html = '<h2 style="margin:0 0 4px;font-size:24px">' + TH('bms.title') + '</h2>' +
      '<p class="sub" style="margin-bottom:10px">' + TH('bms.sub') + '</p>' +
      FIELDS.map(function (f) {
        return '<label class="bmf" for="bm_' + f.key + '"><span>' + esc(shown(f)) + '</span>' +
          '<input class="txt num" id="bm_' + f.key + '" data-k="' + f.key + '" type="number" inputmode="decimal" step="0.1" ' +
          'min="' + f.min + '" max="' + f.max + '" aria-label="' + TH('bms.inCm', {label: shown(f)}) + '" placeholder="cm" value="' +
          (cur && cur[f.key] != null ? String(cur[f.key]) : '') + '"></label>';
      }).join('') +
      '<button class="log" id="bmSave">' + TH('bms.save') + '</button>';
    if (!global.openSheet) return;
    global.openSheet(html);
    var go = document.getElementById('bmSave');
    if (!go) return;
    go.onclick = function () {
      var vals = {}, any = false;
      for (var i = 0; i < FIELDS.length; i++) {
        var f = FIELDS[i], el = document.getElementById('bm_' + f.key);
        if (!el || String(el.value).trim() === '') continue;
        var v = num(el.value);
        if (v == null || v < f.min || v > f.max) {
          if (global.toast) global.toast(T('bms.range', {label: shown(f), min: String(f.min), max: String(f.max)}));
          return;
        }
        vals[f.key] = round1(v); any = true;
      }
      if (!any) { if (global.toast) global.toast(T('bms.enterOne')); return; }
      if (global.buzz) global.buzz(12);
      save(merge(list, today, vals)).then(function () {
        if (global.closeSheet) global.closeSheet();
        if (global.toastOk) global.toastOk(T('bms.saved'));
        if (global.Progress && global.Progress.refreshBody) global.Progress.refreshBody();
      }).catch(function () { if (global.toast) global.toast(T('bms.saveFail')); });
    };
  });
}

global.BodyMeas = {
  FIELDS: FIELDS,
  clean: clean, cleanRow: cleanRow, merge: merge, series: series, latest: latest,
  recomp: recomp, signed: signed,
  load: load, save: save, sheet: sheet,
  field: field
};
})(window);
