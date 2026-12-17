/* Sollevo - storage + API facade. Public mode keeps everything on the phone
 * (IndexedDB 'gym-companion'), private mode delegates to the server API.
 * Plain ES5 + Promises, no dependencies.
 */
(function (global) {
'use strict';

var DB_NAME = 'gym-companion';
var KEYS = ['bodyweight', 'lastLv', 'lastBackupAt', 'onboarded', 'seedBests', 'routines', 'notes', 'custom', 'snapshot', 'skinTone', 'charBody', 'charHair', 'charHairColor', 'charTop', 'charTopColor', 'charBottom', 'charBottomColor', 'charBg', 'socialToken', 'socialMe', 'bwLog', 'bodyLog', 'userName', 'namePrompted', 'deletedWorkouts', 'sex', 'goal', 'height', 'favLift', 'shareBody', 'recoveryKey', 'seenAchievements', 'injuries', 'liftGoals', 'soloChallenges', 'workoutRatings', 'checkins', 'units', 'lang', 'imports', 'importMap', 'programs', 'programRun'];
var LS_KEYS = {
  bodyweight: 'gymBodyweight', lastLv: 'gymLv', lastBackupAt: 'gymLastBackupAt',
  onboarded: 'gymOnboarded', seedBests: 'gymSeedBests', routines: 'gymRoutines',
  notes: 'gymNotes', custom: 'gymCustom', snapshot: 'gymSnapshot', lastBackupNudge: 'gymBackupNudge',
  skinTone: 'gymSkinTone', charBody: 'gymCharBody', charHair: 'gymCharHair', charHairColor: 'gymCharHairColor', charBg: 'gymCharBg',
  charTop: 'gymCharTop', charTopColor: 'gymCharTopColor', charBottom: 'gymCharBottom', charBottomColor: 'gymCharBottomColor',
  socialToken: 'gymSocialToken', socialMe: 'gymSocialMe', bwLog: 'gymBwLog',
  userName: 'gymUserName', namePrompted: 'gymNamePrompted', deletedWorkouts: 'gymDeletedWorkouts',
  sex: 'gymSex', goal: 'gymGoal', cycle: 'gymCycle', height: 'gymHeight', favLift: 'gymFavLift', shareBody: 'gymShareBody',
  recoveryKey: 'gymRecoveryKey', injuries: 'gymInjuries', bodyLog: 'gymBodyLog', checkins: 'gymCheckins',
  liftGoals: 'gymLiftGoals', soloChallenges: 'gymSoloChallenges', workoutRatings: 'gymWorkoutRatings',
  restAlert: 'gymRestAlert', units: 'gymUnits', lang: 'gymLang', imports: 'gymImports', importMap: 'gymImportMap',
  programs: 'gymPrograms', programRun: 'gymProgramRun'
};
var UPPER = ['chest', 'front_delts', 'side_delts', 'rear_delts', 'triceps', 'biceps', 'lats', 'upper_back', 'traps', 'forearms', 'abs', 'obliques'];
var LOWER = ['quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'lower_back'];

var _db = null, _dbPromise = null, _noIdb = false, _mem = null;

function core() { return global.GymCore; }
/* Only for text shown on screen (toasts, the share prompt). Stored names, file names and backup fields stay English. */
function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function TH(k, v) { return global.I18n ? global.I18n.h(k, v) : k; }
function num(x, d) { var v = parseFloat(x); return isFinite(v) ? v : (d || 0); }
function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
function asArray(v) { return Array.isArray(v) ? v : []; }
/* Clothes (phase S): a restored top / bottom id and colour are checked here too, because a backup can
 * come from another device, an older build or a hand-edited file. Lifter owns the item lists; without
 * it (a bare store in a unit test) the values are kept as they are. An unknown id or a colour that is
 * not #rrggbb is dropped, so the character simply wears the gym kit / the item's own default. */
function wearPick(slot, id, colour) {
  var L = global.Lifter;
  if (!L || !L.tops) return {id: id || null, colour: colour || null};
  if (!id) return {id: null, colour: null};
  var list = slot === 'top' ? L.tops() : L.bottoms(), known = false, i;
  for (i = 0; i < list.length; i++) if (list[i].id === id) known = true;
  if (!known) return {id: null, colour: null};
  return {id: id, colour: typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : null};
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function lsGet(k) {
  try { var v = global.localStorage.getItem(k); return decode(v); } catch (e) { return null; }
}
function lsSet(k, v) { try { global.localStorage.setItem(k, encode(v)); } catch (e) {} }
function decode(v) {
  if (v == null) return null;
  try { return JSON.parse(v); } catch (e) {}
  return /^-?\d+(\.\d+)?$/.test(String(v)) ? parseFloat(v) : String(v);
}
function encode(v) { return typeof v === 'string' ? v : JSON.stringify(v == null ? null : v); }

/* ---------- tiny Promise IndexedDB wrapper ---------- */

function openDb() {
  if (_db) return Promise.resolve(_db);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise(function (resolve, reject) {
    if (!global.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
    var req;
    try { req = global.indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', {keyPath: 'id'});
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', {keyPath: 'k'});
    };
    req.onsuccess = function () { _db = req.result; resolve(_db); };
    req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
  });
  return _dbPromise.catch(function (e) { _dbPromise = null; throw e; });
}
function idb(storeName, mode, fn) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx, req;
      try {
        tx = db.transaction(storeName, mode);
        req = fn(tx.objectStore(storeName));
      } catch (e) { reject(e); return; }
      // Resolve on commit, not on request success, so a "saved" set really is on disk.
      tx.oncomplete = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB request failed')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB aborted')); };
    });
  });
}
// Fallback for WebViews with storage disabled: memory backed by localStorage.
function mem() {
  if (!_mem) {
    _mem = {kv: lsGet('gymLocalKV') || {}, sessions: asArray(lsGet('gymLocalSessions'))};
    if (!_mem.kv || typeof _mem.kv !== 'object') _mem.kv = {};
  }
  return _mem;
}
function memSave() { lsSet('gymLocalKV', mem().kv); lsSet('gymLocalSessions', mem().sessions); }
/* Safety mirror for the keys that matter mid-workout. If IndexedDB suddenly fails (iOS storage pressure, a
 * private tab, an interrupted upgrade), the memory fallback seeds itself from here instead of starting empty. */
var SAFE_KEYS = {live: 1, appliedOps: 1, routines: 1, notes: 1, custom: 1, programs: 1, programRun: 1};
function safeSet(k, v) {
  if (!SAFE_KEYS[k]) return;
  try { if (v == null) localStorage.removeItem('gymSafe_' + k); else localStorage.setItem('gymSafe_' + k, JSON.stringify(v)); } catch (e) {}
}
function safeGet(k) {
  if (!SAFE_KEYS[k]) return null;
  try { var s = localStorage.getItem('gymSafe_' + k); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
function seedMemFromSafety() {
  var m = mem(), keys = Object.keys(SAFE_KEYS);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (m.kv[k] == null) { var v = safeGet(k); if (v != null) m.kv[k] = v; }
  }
}
function kvGet(k) {
  if (_noIdb) return Promise.resolve(clone(mem().kv[k]));
  return idb('kv', 'readonly', function (s) { return s.get(k); }).then(function (row) {
    return row ? clone(row.v) : null;
  }).catch(function () { _noIdb = true; seedMemFromSafety(); return clone(mem().kv[k]); });
}
function kvSet(k, v) {
  safeSet(k, v);
  if (_noIdb) { mem().kv[k] = clone(v); memSave(); return Promise.resolve(v); }
  return idb('kv', 'readwrite', function (s) { return s.put({k: k, v: clone(v)}); })
    .then(function () { return v; })
    .catch(function () { _noIdb = true; seedMemFromSafety(); mem().kv[k] = clone(v); memSave(); return v; });
}
function sessionsAll() {
  if (_noIdb) return Promise.resolve(clone(mem().sessions));
  return idb('sessions', 'readonly', function (s) { return s.getAll(); })
    .then(function (rows) { return asArray(rows).map(clone); })
    .catch(function () { _noIdb = true; return clone(mem().sessions); });
}
function sessionPut(s) {
  if (_noIdb) {
    var old = mem().sessions.filter(function (x) { return x.id !== s.id; });
    old.push(clone(s)); mem().sessions = old; memSave(); return Promise.resolve(s);
  }
  return idb('sessions', 'readwrite', function (st) { return st.put(clone(s)); })
    .catch(function () { _noIdb = true; return sessionPut(s); });
}
function dateStrLocal(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function sessionDelete(id) {
  if (_noIdb) { mem().sessions = mem().sessions.filter(function (x) { return x.id !== id; }); memSave(); return Promise.resolve(); }
  return idb('sessions', 'readwrite', function (s) { return s.delete(id); });
}
function sessionsClear() {
  if (_noIdb) { mem().sessions = []; memSave(); return Promise.resolve(); }
  return idb('sessions', 'readwrite', function (s) { return s.clear(); })
    .catch(function () { _noIdb = true; return sessionsClear(); });
}

/* ---------- HTTP + file helpers ---------- */

function fetchJson(url, opts) {
  return fetch(url, opts).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
}
function postJson(url, obj) {
  return fetchJson(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(obj || {})});
}
function mimeFor(name) {
  return /\.json$/i.test(name) ? 'application/json' : /\.csv$/i.test(name) ? 'text/csv' : 'text/plain';
}
// iPhone/iPad: download links are unreliable (worst in Home Screen apps), so use the share sheet
// ("Save to Files"). iOS only opens it straight from a tap, and the data is prepared asynchronously,
// so show a one-button prompt whose tap opens the sheet.
function isIOS() {
  var ua = global.navigator ? navigator.userAgent : '';
  return /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
function shareFile(name, text) {
  var file;
  try { file = new File([text], name, {type: mimeFor(name)}); } catch (e) { return null; }
  if (!navigator.canShare || !navigator.share || !navigator.canShare({files: [file]})) return null;
  return new Promise(function (resolve) {
    var bg = document.createElement('div');
    bg.setAttribute('style', 'position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.6);display:flex;' +
      'align-items:flex-end;justify-content:center;padding:16px 16px calc(16px + env(safe-area-inset-bottom))');
    bg.innerHTML = '<div style="width:100%;max-width:420px;background:#181c23;border-radius:20px;padding:20px;' +
      'color:#eef0f3;font:16px/1.4 system-ui,-apple-system,sans-serif">' +
      '<b style="font-size:19px">' + TH('sto.share.ready') + '</b><p style="color:#8d94a0;margin:6px 0 16px">' +
      TH('sto.share.hint', {name: name.replace(/[<>&"]/g, '')}) + '</p>' +
      '<button data-a="go" style="width:100%;padding:14px;border:0;border-radius:14px;background:var(--volt);' +
      'color:#0c0e12;font:600 17px system-ui,-apple-system,sans-serif">' + TH('sto.share.save') + '</button>' +
      '<button data-a="x" style="width:100%;padding:12px;margin-top:6px;border:0;background:none;color:#8d94a0;' +
      'font:16px system-ui,-apple-system,sans-serif">' + TH('common.cancel') + '</button></div>';
    function done(v) { if (bg.parentNode) bg.parentNode.removeChild(bg); resolve(v); }
    bg.onclick = function (e) {
      var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a');
      if (e.target === bg || a === 'x') { done(false); return; }
      if (a !== 'go') return;
      navigator.share({files: [file], title: name})               // inside the tap, as iOS requires
        .then(function () { done(true); }, function () { done(false); });
    };
    document.body.appendChild(bg);
  });
}
function saveFile(name, text) {
  if (global.GymBridge && typeof global.GymBridge.saveFile === 'function')
    return Promise.resolve(global.GymBridge.saveFile(name, text));
  if (isIOS()) { var shared = shareFile(name, text); if (shared) return shared; }
  return new Promise(function (resolve, reject) {
    try {
      var blob = new Blob([text], {type: mimeFor(name) + ';charset=utf-8'});
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} a.parentNode.removeChild(a); }, 1500);
      resolve(true);
    } catch (e) { reject(e); }
  });
}
function pickFile() {
  return new Promise(function (resolve, reject) {
    if (global.GymBridge && typeof global.GymBridge.pickFile === 'function') {
      global.GymFilePicked = function (text) { resolve(String(text == null ? '' : text)); };
      try { global.GymBridge.pickFile('GymFilePicked'); }
      catch (e) {
        try { global.GymBridge.pickFile(); }
        catch (e2) { reject(e2); }
      }
      return;
    }
    var input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,.csv,text/plain'; input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = function () {
      var f = input.files && input.files[0];
      if (!f) { reject(new Error(T('sto.err.noFile'))); return; }
      var fr = new FileReader();
      fr.onload = function () {
        try { input.parentNode.removeChild(input); } catch (e) {}
        resolve(String(fr.result || ''));
      };
      fr.onerror = function () { reject(fr.error || new Error(T('sto.err.readFile'))); };
      fr.readAsText(f);
    };
    input.click();
  });
}

/* ---------- shared helpers ---------- */

function eValue(v) {
  if (typeof v === 'number') return v;
  if (Array.isArray(v)) return num(v[0]);
  if (v && typeof v === 'object') return num(has(v, 'e1rm') ? v.e1rm : v.est_1rm);
  return 0;
}
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function cleanCheckins(v) {
  var out = {};
  if (!v || typeof v !== 'object') return out;
  Object.keys(v).forEach(function (k) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v[k]) return;
    var row = {}, e = Math.round(Number(v[k].energy)), so = Math.round(Number(v[k].soreness));
    if (e >= 1 && e <= 5) row.energy = e;
    if (so >= 1 && so <= 5) row.soreness = so;
    if (row.energy || row.soreness) out[k] = row;
  });
  return out;
}
/* Multi-week programs (phase Prg): stored user programs and the current run. Use Programs.clean when the
 * module is loaded; a backup restored without it still keeps only program-shaped entries. */
function cleanPrograms(v) {
  var P = global.Programs, out = [];
  asArray(v).forEach(function (p) {
    if (P && typeof P.clean === 'function') {
      var c = P.clean(p);
      if (c) out.push(c);
    } else if (p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim()) {
      out.push(clone(p));
    }
  });
  return out;
}
function cleanProgramRun(r) {
  var P = global.Programs;
  if (P && typeof P.cleanRun === 'function') return P.cleanRun(r);
  if (!r || typeof r !== 'object' || !r.pid) return null;
  var out = {pid: String(r.pid).slice(0, 80), week: Math.max(1, Math.min(16, Math.floor(num(r.week, 1)))),
    day: Math.max(0, Math.min(6, Math.floor(num(r.day, 0))))};
  if (r.finished) out.finished = true;
  return out;
}
function cfgObject(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && v.templates && typeof v.templates === 'object')
    return {templates: clone(v.templates), hidden: asArray(v.hidden).slice()};
  if (Array.isArray(v)) {
    var out = {templates: {}, hidden: []};
    v.forEach(function (r) { if (r && r.name) out.templates[r.name] = asArray(r.exercises); });
    return out;
  }
  return {templates: (v && typeof v === 'object') ? clone(v) : {}, hidden: []};
}
function bestsFromMaxes(maxes) {
  var out = {}, today = new Date().toISOString().slice(0, 10), name, m;
  for (name in (maxes || {})) {
    if (!has(maxes, name)) continue;
    m = maxes[name] || {};
    out[name] = {e1rm: core().e1rm(m.w, m.r), w: num(m.w), r: num(m.r), date: today};
  }
  return out;
}
// Goal presets: movement patterns that are added to (never replace) a person's own routines.
var GOAL_ROUTINES = {
  muscle: ['Glutes & core', ['Hip Thrust (Barbell)', 'Bulgarian Split Squat (Dumbbell)', 'Cable Crunch', 'Pallof Press']],
  core: ['Core & mobility', ['Dead Bug', 'Side Plank', 'Pallof Press', 'Back Extension', 'Face Pull', 'Hip Abduction (Machine)']]
};
function goalTemplate(goal) {
  return has(GOAL_ROUTINES, goal) ? {name: GOAL_ROUTINES[goal][0], exercises: GOAL_ROUTINES[goal][1].slice()} : null;
}
function starterRoutines(maxes, existing, goal) {
  var cfg = cfgObject(existing);
  if (Object.keys(cfg.templates).length) return cfg;
  var names = Object.keys(maxes || {}), upper = [], lower = [], i, mm;
  for (i = 0; i < names.length; i++) {
    mm = core().musclesFor(names[i]).primary;
    if (mm.some(function (m) { return UPPER.indexOf(m) >= 0; })) upper.push(names[i]);
    if (mm.some(function (m) { return LOWER.indexOf(m) >= 0; })) lower.push(names[i]);
  }
  cfg.templates['Full Body'] = names.slice(0, 8);
  cfg.templates['Upper'] = upper.length ? upper : names.slice(0, 4);
  cfg.templates['Lower'] = lower.length ? lower : names.slice(0, 4);
  // Goal presets add movement patterns, never replace what the person already entered.
  var gt = goalTemplate(goal); if (gt) cfg.templates[gt.name] = gt.exercises;
  Object.keys(cfg.templates).forEach(function (k) { if (!cfg.templates[k].length) delete cfg.templates[k]; });
  return cfg;
}
function stateOut(liveState) {
  var s = liveState || {version: 0, session: null};
  var out = {version: num(s.version), session: s.session || null, server_time: Date.now()};
  if (out.session && !out.session.finished && core()) {
    try { out.summary = core().summary(out.session); } catch (e) {}
  }
  return out;
}

/* ---------- public (offline, on-phone) store ---------- */

// Preset exercise library for offline mode (the private server merges it in server-side). A missing
// file only means no presets; the app still works.
function loadPresets() {
  if (typeof fetch !== 'function') return Promise.resolve(0);
  return fetch('exercises.json').then(function (r) { return r.ok ? r.json() : {exercises: []}; })
    .then(function (d) { return core().setPresets(d && d.exercises); })
    .catch(function () { return 0; });
}
function refreshCache(c) {
  return Promise.all([kvGet('bodyweight'), kvGet('seedBests'), kvGet('routines'),
    kvGet('notes'), kvGet('custom'), kvGet('lastLv'), sessionsAll(), kvGet('sex'), kvGet('goal')]).then(function (v) {
    c.bodyweight = v[0] == null ? (v[7] === 'female' ? 65 : 75) : num(v[0], 75);
    c.seedBests = v[1] || {};
    c.routines = cfgObject(v[2]);
    c.notes = v[3] || {};
    c.custom = asArray(v[4]);
    c.lastLv = v[5] == null ? 0 : num(v[5]);
    c.sex = v[7] || null;
    c.goal = v[8] || null;
    c.sessions = asArray(v[6]).sort(function (a, b) {
      return num(a.started != null ? a.started : a.start) - num(b.started != null ? b.started : b.start);
    });
    return c;
  });
}
function planArgs(c) {
  return {sessions: c.sessions, routines: c.routines, notes: c.notes, custom: c.custom,
    bodyweight: c.bodyweight, seedBests: c.seedBests, sex: c.sex, goal: c.goal, now: Date.now()};
}
function ctxFor(c) {
  return {
    plan: function () { return core().buildPlan(planArgs(c)); },
    newExercise: function (n) { return core().newExercise(n, {notes: function () { return c.notes || {}; },
      custom: function () { return c.custom || []; }}); },
    notes: function () { return c.notes || {}; },
    custom: function () { return c.custom || []; },
    now: function () { return Date.now(); }
  };
}
function publicSettings() {
  return Promise.all(KEYS.map(function (k) { return kvGet(k); })).then(function (vals) {
    var out = {};
    KEYS.forEach(function (k, i) { out[k] = vals[i]; });
    return out;
  });
}

function makePublic(c) {
  var store = {mode: 'public', saveFile: saveFile, pickFile: pickFile};

  store.get = function (k) { return kvGet(k); };
  store.set = function (k, v) { return kvSet(k, v); };
  store.settings = function () { return publicSettings(); };

  store.plan = function () {
    return refreshCache(c).then(function () { return core().buildPlan(planArgs(c)); });
  };
  store.progress = function () {
    return refreshCache(c).then(function () {
      var opts = {sessions: c.sessions, seedBests: c.seedBests, bodyweight: c.bodyweight, custom: c.custom, sex: c.sex};
      return (window.GymCache && GymCache.progress) ? GymCache.progress(opts) : core().progress(opts);
    });
  };
  store.live = function () { return kvGet('live').then(stateOut); };
  /* Import (phase Z): workouts from another app, each tagged with the import's id so the whole import can be
   * undone in one go (for 30 days the Settings sheet offers it). Device only: never on the owner's server. */
  store.importWorkouts = function (list, label) {
    var id = 'imp-' + uid(), now = Date.now();
    var put = asArray(list).map(function (x) {
      var s = {id: uid(), title: String(x.title || 'Workout').slice(0, 60), start: num(x.start), end: num(x.end) || num(x.start),
        date_str: x.date_str, exercises: x.exercises, savedAt: now, addedAt: now, import_id: id};
      if (x.exNotes) s.exNotes = x.exNotes;
      return sessionPut(s);
    });
    return Promise.all(put).then(function () { return kvGet('imports'); }).then(function (l) {
      l = asArray(l).filter(function (x) { return x && now - num(x.at) < 400 * 864e5; });
      l.push({id: id, at: now, n: put.length, label: String(label || '').slice(0, 40)});
      return kvSet('imports', l);
    }).then(saved).then(function () { return {ok: true, id: id, n: put.length}; });
  };
  store.imports = function () {
    return kvGet('imports').then(function (l) {
      return asArray(l).filter(function (x) { return x && x.id && Date.now() - num(x.at) < 30 * 864e5; });
    });
  };
  store.undoImport = function (id) {
    return sessionsAll().then(function (all) {
      var gone = asArray(all).filter(function (s) { return s && s.import_id === id; });
      return Promise.all(gone.map(function (s) { return sessionDelete(s.id); })).then(function () {
        return kvGet('imports');
      }).then(function (l) {
        return kvSet('imports', asArray(l).filter(function (x) { return x && x.id !== id; }));
      }).then(saved).then(function () { return {ok: true, n: gone.length}; });
    });
  };
  /* Undo a discard: put the workout back exactly as it was, but only while no other workout has started
   * (never clobber a live one, the same rule as op 'start'). On-phone only: the server archives discards. */
  store.reopenLive = function (session) {
    return kvGet('live').then(function (cur) {
      cur = cur || {version: 0, session: null};
      if (!session || (cur.session && !cur.session.finished)) return {ok: false};
      var next = {version: num(cur.version) + 1, session: clone(session)};
      return kvSet('live', next).then(function () { return {ok: true, state: stateOut(next)}; });
    });
  };

  /* ---------- Progress screen */
  store.stats = function () {
    return Promise.all([refreshCache(c), kvGet('bwLog')]).then(function (v) {
      var log = asArray(v[1]);
      if (!log.length && c.bodyweight) log = [{date: dateStrLocal(new Date()), kg: c.bodyweight}];
      return (window.GymCache && GymCache.stats) ? GymCache.stats(c.sessions, log) : core().stats(c.sessions, log);
    });
  };
  store.canLogBodyweight = true;
  store.logBodyweight = function (kg) {
    kg = Math.round(num(kg) * 10) / 10;
    if (!(kg >= 25 && kg <= 300)) return Promise.reject(new Error(T('sto.err.bwRange')));
    var today = dateStrLocal(new Date());
    return kvGet('bwLog').then(function (log) {
      log = asArray(log).filter(function (x) { return x && x.date !== today; });
      log.push({date: today, kg: kg});
      log.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      return Promise.all([kvSet('bwLog', log), kvSet('bodyweight', kg)]);   // latest weigh-in also drives the strength levels
    }).then(function () { return refreshCache(c); }).then(function () { return {ok: true}; });
  };

  /* ---------- Wrap-up screen (week / month / year). Public only: the wrap needs every session on
   * this device, which the server build reads through gym_api.py instead (no changes there). */
  store.wrap = function (kind, offset) {
    return Promise.all([refreshCache(c), kvGet('bwLog'), kvGet('workoutRatings')]).then(function (v) {
      return core().wrap({kind: kind, offset: num(offset, 0), now: Date.now(), sessions: c.sessions,
        bodyweights: asArray(v[1]), custom: c.custom, sex: c.sex, bodyweight: c.bodyweight,
        seedBests: c.seedBests, ratings: v[2]});
    });
  };

  /* Raw sessions for the Focus card: the feature needs every set, not just the workout summaries. */
  store.sessions = function () {
    return refreshCache(c).then(function () { return c.sessions.slice(); });
  };

  /* ---------- past workouts: list, open, edit, delete (all on-device) */
  function ssByName(raw) {
    var out = {}, cx = core();
    if (Array.isArray(raw.exercises)) {
      raw.exercises.forEach(function (e) { if (e && e.name && cx.supersetLetter(e.ss)) out[e.name] = cx.supersetLetter(e.ss); });
    } else if (raw.supersets && typeof raw.supersets === 'object') {
      Object.keys(raw.supersets).forEach(function (n) { var l = cx.supersetLetter(raw.supersets[n]); if (l) out[n] = l; });
    }
    return out;
  }
  function workoutJson(raw) {
    var n = core().normalizeSession(raw), exs = [], vol = 0, sets = 0, tag = core().setTag, ssMap = ssByName(raw);
    Object.keys(n.exercises).forEach(function (name) {
      var ss = n.exercises[name].map(function (x) {
        sets++;
        if (x.mode || (x.reps <= 0 && (x.distance_km > 0 || (x.duration_seconds > 0 && core().isCardio(name)))))
          return {w: 0, r: 0, type: 'cardio', sec: x.duration_seconds || 0, km: x.distance_km || 0, kmh: x.kmh || 0, inc: x.inc || 0, kcal: x.kcal || 0, mode: x.mode || 'run'};
        if (x.reps <= 0 && x.duration_seconds > 0)     // timed hold (plank): seconds, never weight x reps
          return {w: 0, r: 0, type: tag(x.set_type), sec: x.duration_seconds};
        vol += x.weight_kg * x.reps; return {w: x.weight_kg, r: x.reps, type: tag(x.set_type)};   // set tags survive (phase B)
      });
      // warm-ups first, as they were done
      ss.sort(function (a, b) { return (a.type === 'warmup' ? 0 : 1) - (b.type === 'warmup' ? 0 : 1); });
      if (ss.length) {      // routine exercises that were never done aren't part of it
        var row = {name: name, sets: ss};
        if (ssMap[name]) row.ss = ssMap[name];      // phase G: superset letter for the bracket in the editor
        if (n.notes && n.notes[name]) row.note = n.notes[name];   // phase W: that day's note, editable
        exs.push(row);
      }
    });
    return {id: raw.id, source: 'device', editable: true, title: n.title, note: raw.note || '', date_str: n.date_str, start: n.start,
      duration_min: n.duration_min, total_sets: sets, total_volume_kg: Math.round(vol), exercises: exs};
  }
  store.workouts = function () {
    return sessionsAll().then(function (all) {
      return asArray(all).filter(function (s) { return s && s.id; }).map(function (s) {
        var w = workoutJson(s); delete w.exercises; return w;
      }).sort(function (a, b) { return b.start - a.start; });
    });
  };
  store.workout = function (id) {
    return sessionsAll().then(function (all) {
      var raw = asArray(all).filter(function (s) { return s && s.id === id; })[0];
      return raw ? workoutJson(raw) : Promise.reject(new Error(T('sto.err.notFound')));
    });
  };
  /* editor sets -> canonical session sets ({} if none survive) */
  function editSets(edit) {
    var ex = {};
    asArray(edit && edit.exercises).forEach(function (e) {
      var name = String((e && e.name) || '').trim().slice(0, 80); if (!name) return;
      var sets = asArray(e.sets).map(function (x, i) {
        if (x.type === 'cardio') {                    // keep cardio intervals (same bounds as the live op)
          var c = core().cardioEntry(x, 0);
          return {weight_kg: 0, reps: 0, set_type: 'normal', set_index: i, distance_km: c.km, duration_seconds: c.sec,
            kmh: c.kmh, inc: c.inc, kcal: c.kcal, mode: c.mode, keep: c.sec > 0 || c.km > 0};
        }
        if (core().isTimed(name) || (num(x.sec) > 0 && !(num(x.r) > 0))) {   // timed hold: seconds, no weight/reps
          var s = Math.round(num(x.sec));
          return {weight_kg: 0, reps: 0, set_type: core().setTag(x.type), set_index: i,
            duration_seconds: Math.max(1, Math.min(600, s)), keep: s > 0};
        }
        return {weight_kg: Math.max(0, Math.min(1000, num(x.w))), reps: Math.max(0, Math.min(1000, Math.round(num(x.r)))),
          set_type: core().setTag(x.type), set_index: i, keep: Math.round(num(x.r)) > 0};
      }).filter(function (x) { var k = x.keep; delete x.keep; return k; });
      if (sets.length) ex[name] = (ex[name] || []).concat(sets);
    });
    return ex;
  }
  /* {exercise: today's note} from an edit payload, only for exercises that kept a set (phase W) */
  function noteMap(edit, ex) {
    var out = {};
    asArray(edit && edit.exercises).forEach(function (e) {
      var n = String((e && e.name) || '').trim().slice(0, 80), t = core().cleanNote(e && e.note);
      if (n && t && ex[n]) out[n] = t;
    });
    return out;
  }
  function cleanNote(t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 300); }
  function minutesOf(v) { var m = Math.round(num(v, -1)); return m >= 0 && m <= 600 ? m : null; }
  function saved() { return refreshCache(c).then(function () { return store.snapshot(); }); }
  store.saveWorkout = function (id, edit) {
    return sessionsAll().then(function (all) {
      var raw = asArray(all).filter(function (s) { return s && s.id === id; })[0];
      if (!raw) return {ok: false, error: T('sto.err.notFound')};
      var n = core().normalizeSession(raw), ex = editSets(edit);
      if (!Object.keys(ex).length) return {ok: false, error: T('sto.err.needSet')};
      // canonical (Hevy-like) shape; same id and start, so history order and identity are kept
      var mins = edit && has(edit, 'minutes') ? minutesOf(edit.minutes) : null;
      var note = edit && has(edit, 'note') ? cleanNote(edit.note) : cleanNote(raw.note);
      var saved1 = {id: raw.id, title: String((edit && edit.title) || n.title).trim().slice(0, 60) || n.title,
        start: n.start, end: mins !== null ? n.start + mins * 60000 : n.end, date_str: n.date_str, exercises: ex,
        savedAt: raw.savedAt || Date.now(), editedAt: Date.now()};
      // phase G: the editor sends {name, ss}; keep the letters so the bracket survives an edit
      var sup = {}, cx = core();
      asArray(edit && edit.exercises).forEach(function (e) {
        var l = e && e.ss ? cx.supersetLetter(e.ss) : '';
        if (e && e.name && l) sup[String(e.name).trim()] = l;
      });
      if (Object.keys(sup).length) saved1.supersets = sup;
      else if (raw.supersets) saved1.supersets = clone(raw.supersets);
      var exn = noteMap(edit, ex);                     // phase W: the editor sends each exercise's note
      if (Object.keys(exn).length) saved1.exNotes = exn;
      if (note) saved1.note = note;
      if (raw.addedAt) saved1.addedAt = raw.addedAt;
      return sessionPut(saved1).then(saved).then(function () { return {ok: true, id: raw.id}; });
    });
  };
  /* A workout done on an earlier day (calendar "Add workout on <date>"). Never in the future. */
  store.addWorkout = function (o) {
    o = o || {};
    var d = /^\d{4}-\d{2}-\d{2}$/.test(String(o.date)) ? String(o.date) : '';
    if (!d) return Promise.resolve({ok: false, error: T('sto.err.date')});
    if (d > dateStrLocal(new Date())) return Promise.resolve({ok: false, error: T('sto.err.future')});
    var tm = /^(\d{1,2}):(\d{2})$/.exec(String(o.time || '18:00'));
    if (!tm || +tm[1] > 23 || +tm[2] > 59) return Promise.resolve({ok: false, error: T('sto.err.time')});
    var start = new Date(d + 'T00:00:00'); start.setHours(+tm[1], +tm[2], 0, 0);
    if (start.getTime() > Date.now()) return Promise.resolve({ok: false, error: T('sto.err.timeFuture')});
    var ex = editSets(o);
    if (!Object.keys(ex).length) return Promise.resolve({ok: false, error: T('sto.err.needExercise')});
    var mins = minutesOf(o.minutes) || 0, now = Date.now();
    var s = {id: uid(), title: String(o.title || '').trim().slice(0, 60) || 'Workout', start: start.getTime(),
      end: start.getTime() + mins * 60000, date_str: d, exercises: ex, savedAt: now, addedAt: now};
    var note = cleanNote(o.note); if (note) s.note = note;
    var exn = noteMap(o, ex); if (Object.keys(exn).length) s.exNotes = exn;   // phase W
    return sessionPut(s).then(saved).then(function () { return {ok: true, id: s.id}; });
  };
  store.deleteWorkout = function (id) {
    return Promise.all([sessionsAll(), kvGet('deletedWorkouts'), kvGet('workoutRatings')]).then(function (v) {
      var raw = asArray(v[0]).filter(function (s) { return s && s.id === id; })[0];
      var n = raw ? core().normalizeSession(raw) : null;
      // remember the start time so the owner's server copy can be removed too (owner sync); ids aren't kept there
      var gone = asArray(v[1]).filter(function (x) { return x > 0; });
      if (n && n.start && gone.indexOf(n.start) < 0) gone.push(n.start);
      var tasks = [sessionDelete(id), kvSet('deletedWorkouts', gone.slice(-1000))];
      // phase R: the rating belongs to the workout, so it goes with it
      var ratings = core().cleanRatings(v[2]);
      if (n && n.start && ratings[core().ratingKey(n.start)] != null)
        tasks.push(kvSet('workoutRatings', core().setRating(ratings, n.start, 0)));
      return Promise.all(tasks);
    }).then(saved).then(function () { return {ok: true}; });
  };
  store.history = function (name) {
    return refreshCache(c).then(function () {
      return core().history(name, {sessions: c.sessions, notes: c.notes, custom: c.custom});
    });
  };

  store.op = function (o) {
    var ops = o && o.ops ? o.ops : [o];
    return kvGet('appliedOps').then(function (applied) {
      applied = asArray(applied).slice();
      var result = null, chain = Promise.resolve();
      ops.forEach(function (raw) {
        chain = chain.then(function () {
          if (!raw || !raw.op) return;
          var id = raw.id || uid();
          if (applied.indexOf(id) >= 0) return;   // replay-safe, like the server
          applied.push(id);
          return kvGet('live').then(function (liveState) {
            var state = liveState || {version: 0, session: null};
            var next = core().applyOp(state, clone(raw), ctxFor(c));
            var version = num(state.version) + 1;
            var out = {version: version, session: next.session || null, server_time: Date.now()};
            if (out.session && !out.session.finished) {
              try { out.summary = core().summary(out.session); } catch (e) {}
            }
            return kvSet('live', {version: version, session: out.session}).then(function () {
              if (raw.op === 'finish' && out.session && out.session.finished) {
                var sess = clone(out.session);
                if (!sess.id) sess.id = uid();
                sess.savedAt = Date.now();
                return sessionPut(sess).then(function () { return store.snapshot(); });
              }
              if (raw.op === 'discard') return kvSet('live', {version: version, session: null});
            }).then(function () { result = out; });
          });
        });
      });
      return chain.then(function () {
        return kvSet('appliedOps', applied.slice(-500)).then(function () {
          return refreshCache(c).then(function () {
            return result || kvGet('live').then(stateOut);
          });
        });
      });
    });
  };

  store.note = function (name, text) {
    name = String(name || '').trim(); text = String(text || '').trim().slice(0, 300);
    if (!name) return Promise.resolve({ok: false});
    return kvGet('notes').then(function (notes) {
      notes = notes || {};
      if (text) notes[name] = text; else delete notes[name];
      return kvSet('notes', notes).then(function () {
        return kvGet('live').then(function (liveState) {
          if (!liveState || !liveState.session) return;
          liveState.session.exercises.forEach(function (e) { if (e.name === name) e.note = text; });
          liveState.version = num(liveState.version) + 1;
          return kvSet('live', liveState);
        });
      });
    }).then(function () { return refreshCache(c).then(function () { return {ok: true}; }); });
  };

  store.routine = function (payload) {
    payload = payload || {};
    var name = String(payload.name || '').trim().slice(0, 40);
    if (!name) return Promise.resolve({ok: false, error: T('sto.err.name')});
    return kvGet('routines').then(function (raw) {
      var cfg = cfgObject(raw), old = String(payload.old_name || '').trim();
      if (payload['delete']) {
        delete cfg.templates[name];
        if (cfg.hidden.indexOf(name) < 0) cfg.hidden.push(name);
      } else {
        var cx = core(), entries = asArray(payload.exercises).map(function (x) {
          var it = cx.routineItem(x), nm = String(it.name || '').trim().slice(0, 80);
          if (!nm) return null;
          return it.ss ? {name: nm, ss: it.ss} : nm;      // a plain name unless it is in a superset
        }).filter(Boolean).slice(0, 20);
        if (!entries.length) return {ok: false, error: T('sto.err.routineEmpty')};
        cfg.templates[name] = entries;
        var hi = cfg.hidden.indexOf(name);
        if (hi >= 0) cfg.hidden.splice(hi, 1);
        if (old && old !== name) {
          delete cfg.templates[old];
          if (cfg.hidden.indexOf(old) < 0) cfg.hidden.push(old);
        }
      }
      return kvSet('routines', cfg).then(function () { return {ok: true}; });
    }).then(function (out) {
      return refreshCache(c).then(function () { return out; });
    });
  };

  store.customExercise = function (payload) {
    var name = typeof payload === 'string' ? payload : ((payload && payload.name) || '');
    name = String(name).trim().slice(0, 80);
    if (!name) return Promise.resolve({ok: false, error: T('sto.err.name')});
    return kvGet('custom').then(function (custom) {
      custom = asArray(custom);
      var found = custom.filter(function (x) { return (typeof x === 'string' ? x : x && x.name) === name; })[0];
      if (!found) {
        found = (payload && typeof payload === 'object' && payload.name) ? clone(payload) : name;
        if (typeof found === 'object') found.name = name;
        custom.push(found);
      }
      return kvSet('custom', custom).then(function () {
        // A reference max is a rated lift: seed it so the level engine can use it.
        var ref = (found && typeof found === 'object' && found.ref_max) || null;
        if (!ref || num(ref.w) <= 0 || num(ref.r) <= 0) return null;
        var today = new Date().toISOString().slice(0, 10);
        return kvGet('seedBests').then(function (seed) {
          seed = seed || {};
          seed[name] = {e1rm: core().e1rm(ref.w, ref.r), w: num(ref.w), r: num(ref.r), date: today};
          return kvSet('seedBests', seed);
        });
      }).then(function () { return {ok: true, name: name}; });
    }).then(function (out) { return refreshCache(c).then(function () { return out; }); });
  };

  store.onboard = function (o) {
    o = o || {};
    var sex = o.sex === 'female' || o.sex === 'male' ? o.sex : null;
    var goal = ['strength', 'muscle', 'core', 'general'].indexOf(o.goal) >= 0 ? o.goal : null;
    var bw = num(o.bodyweight, 0);                       // optional: blank keeps the sex-based default
    var ht = num(o.height, 0); ht = ht >= 100 && ht <= 250 ? Math.round(ht) : null;   // optional, cm
    var fav = typeof o.favLift === 'string' && o.favLift && o.favLift.length <= 80 ? o.favLift : null;   // optional
    var seed = bestsFromMaxes(o.maxes);
    return refreshCache(c).then(function () {
      var cfg = starterRoutines(o.maxes, c.routines, goal);
      var writes = [kvSet('seedBests', seed), kvSet('onboarded', true), kvSet('routines', cfg), kvSet('sex', sex), kvSet('goal', goal)];
      if (bw > 0) writes.push(kvSet('bodyweight', bw));
      if (ht) writes.push(kvSet('height', ht));
      if (fav) writes.push(kvSet('favLift', fav));
      return Promise.all(writes)
        .then(function () { return refreshCache(c).then(function () { return {ok: true, seedBests: seed, routines: cfg}; }); });
    });
  };

  // Picking a goal later in Settings adds its routine if it is not there yet (never removes or edits anything).
  store.addGoalRoutine = function (goal) {
    var gt = goalTemplate(goal); if (!gt) return Promise.resolve({ok: true, added: false});
    return refreshCache(c).then(function () {
      var cfg = cfgObject(c.routines);
      if (cfg.templates[gt.name]) return {ok: true, added: false, name: gt.name};
      cfg.templates[gt.name] = gt.exercises;
      return kvSet('routines', cfg).then(function () { return refreshCache(c).then(function () { return {ok: true, added: true, name: gt.name}; }); });
    });
  };

  store.backupData = function (opts) {
    return Promise.all([kvGet('seedBests'), sessionsAll(), kvGet('routines'), kvGet('notes'),
      kvGet('custom'), kvGet('bodyweight'), kvGet('lastLv'), publicSettings(), kvGet('cycle'), kvGet('injuries'),
      kvGet('bodyLog'), kvGet('liftGoals'), kvGet('soloChallenges'), kvGet('workoutRatings'), kvGet('checkins'),
      kvGet('programs'), kvGet('programRun')]).then(function (v) {
      var settings = v[7] || {}; settings.snapshot = null;  // don't nest snapshots inside snapshots
      settings.injuries = null;                            // carried at the top level, below (phase H)
      settings.workoutRatings = null;                      // carried at the top level too (phase R)
      // Cycle data is sensitive: only an explicit opt-in puts it in an exported file.
      if (opts && opts.includeCycle) settings.cycle = v[8]; else delete settings.cycle;
      return {schemaVersion: 1, appVersion: global.GYM_APP_VERSION || 'gym-companion-1',
        exportedAt: new Date().toISOString(), seedBests: v[0] || {}, sessions: asArray(v[1]),
        routines: v[2] || {templates: {}, hidden: []}, notes: v[3] || {},
        customExercises: asArray(v[4]), bodyweight: v[5] == null ? 75 : v[5],
        lastLv: v[6] == null ? 0 : v[6], settings: settings, injuries: asArray(v[9]),
        bodyLog: asArray(v[10]),                          // measurements (phase K): restored, never shared
        liftGoals: asArray(v[11]),                        // lift goals (phase L): device-local, restored here
        soloChallenges: asArray(v[12]),                   // solo challenges (phase P): only the challenge itself
        workoutRatings: core().cleanRatings(v[13]),      // session ratings (phase R): device-local
        checkins: v[14] && typeof v[14] === 'object' ? v[14] : {},   // daily check-ins (phase V): device-local, restored
        programs: cleanPrograms(v[15]),                   // user programs (phase Prg): device-local, restored
        programRun: cleanProgramRun(v[16])};              // current program position (phase Prg)
    });
  };
  store.restore = function (data, strategy) {
    if (!data || data.schemaVersion !== 1) return Promise.resolve({ok: false, error: T('sto.err.unsupported')});
    strategy = strategy === 'replace' ? 'replace' : 'merge';
    var counts = {sessions: 0, sessionsAdded: 0, seedBests: 0, routines: 0, notes: 0, custom: 0, programs: 0};
    return Promise.all([sessionsAll(), kvGet('seedBests'), kvGet('routines'), kvGet('notes'),
      kvGet('custom'), kvGet('bodyweight'), kvGet('lastLv'), kvGet('socialToken'), kvGet('bwLog'),
      kvGet('seenAchievements'), kvGet('injuries'), kvGet('bodyLog'), kvGet('liftGoals'),
      kvGet('soloChallenges'), kvGet('workoutRatings'), kvGet('checkins'),
      kvGet('programs'), kvGet('programRun')]).then(function (v) {
      var existing = asArray(v[0]), incoming = asArray(data.sessions), next = {}, tasks = [];
      counts.sessions = incoming.length;
      var pick = function (key, fallback) {
        if (has(data, key)) return data[key];
        return data.settings && has(data.settings, key) ? data.settings[key] : fallback;
      };
      if (strategy === 'replace') {
        next.sessions = incoming.map(function (s) { var z = clone(s); if (!z.id) z.id = uid(); return z; });
        next.seedBests = clone(data.seedBests || {});
        next.routines = cfgObject(data.routines);
        next.notes = clone(data.notes || {});
        next.custom = asArray(data.customExercises || data.custom);
        next.bodyweight = pick('bodyweight', 75);
        next.lastLv = pick('lastLv', 0);
        next.skinTone = pick('skinTone', null);
        next.charBody = pick('charBody', null); next.charHair = pick('charHair', null); next.charHairColor = pick('charHairColor', null);
        // phase S: the clothes, checked against Lifter's item lists (ids / colours)
        var wt = wearPick('top', pick('charTop', null), pick('charTopColor', null));
        next.charTop = wt.id; next.charTopColor = wt.colour;
        var wb = wearPick('bottom', pick('charBottom', null), pick('charBottomColor', null));
        next.charBottom = wb.id; next.charBottomColor = wb.colour;
        next.charBg = pick('charBg', null);       // phase Q: the scene behind the character
        next.socialToken = pick('socialToken', null); next.socialMe = pick('socialMe', null);   // friends login
        next.bwLog = asArray(pick('bwLog', []));
        next.userName = pick('userName', null);
        next.deletedWorkouts = asArray(pick('deletedWorkouts', []));
        next.injuries = asArray(pick('injuries', []));       // phase H: sore / injured flags travel with a backup
        next.bodyLog = asArray(pick('bodyLog', []));         // phase K: measurements are device-local but restored
        next.liftGoals = asArray(pick('liftGoals', []));     // phase L: goals are device-local but restored
        next.soloChallenges = asArray(pick('soloChallenges', []));   // phase P: the challenge, never its progress
        next.workoutRatings = core().cleanRatings(pick('workoutRatings', {}));   // phase R: session ratings
        next.checkins = cleanCheckins(pick('checkins', {})); // phase V: daily check-ins
        next.programs = cleanPrograms(pick('programs', [])); // phase Prg: user programs restored
        next.programRun = cleanProgramRun(pick('programRun', null));   // phase Prg: run position
        // achievements are derived; only the ids already shown travel with a backup (phase D)
        var seenRep = pick('seenAchievements', null);
        if (seenRep) next.seenAchievements = asArray(seenRep);
        ['sex', 'goal', 'height', 'favLift', 'shareBody', 'units', 'lang'].forEach(function (k) { var pv = pick(k, null); if (pv != null) next[k] = pv; });   // an older backup never blanks these
        if (pick('cycle', null)) next.cycle = pick('cycle', null);
        counts.sessionsAdded = next.sessions.length;
        // Clear strictly before writing, so the restored sessions can never be wiped by the clear.
        tasks.push(sessionsClear().then(function () {
          return Promise.all(next.sessions.map(function (s) { return sessionPut(s); }));
        }));
        tasks.push(kvSet('live', {version: 0, session: null}));
      } else {
        var byId = {}, added = [];
        existing.forEach(function (s) { if (s.id) byId[s.id] = s; });
        incoming.forEach(function (s) {
          var z = clone(s); if (!z.id) z.id = uid();
          if (!byId[z.id]) { byId[z.id] = z; added.push(z); }
        });
        next.sessions = Object.keys(byId).map(function (id) { return byId[id]; });
        counts.sessionsAdded = added.length;
        next.seedBests = clone(v[1] || {});
        Object.keys(data.seedBests || {}).forEach(function (n) {
          if (!has(next.seedBests, n) || eValue(data.seedBests[n]) > eValue(next.seedBests[n]))
            next.seedBests[n] = clone(data.seedBests[n]);
        });
        var cfgA = cfgObject(v[2]), cfgB = cfgObject(data.routines);
        Object.keys(cfgB.templates).forEach(function (n) { cfgA.templates[n] = cfgB.templates[n]; });
        cfgB.hidden.forEach(function (n) { if (cfgA.hidden.indexOf(n) < 0) cfgA.hidden.push(n); });
        next.routines = cfgA;
        next.notes = clone(v[3] || {});
        Object.keys(data.notes || {}).forEach(function (n) { if (!next.notes[n]) next.notes[n] = data.notes[n]; });
        next.custom = asArray(v[4]).slice();
        asArray(data.customExercises || data.custom).forEach(function (c) {
          var n = typeof c === 'string' ? c : (c && c.name);
          if (n && !next.custom.some(function (x) { return (typeof x === 'string' ? x : x && x.name) === n; })) next.custom.push(c);
        });
        next.bodyweight = v[5] == null ? pick('bodyweight', 75) : v[5];
        next.lastLv = v[6] == null ? pick('lastLv', 0) : v[6];
        var tn = pick('skinTone', null); if (tn) next.skinTone = tn;
        var cb = pick('charBody', null); if (cb) next.charBody = cb;
        var ch = pick('charHair', null); if (ch) next.charHair = ch;
        var hcol = pick('charHairColor', null); if (hcol) next.charHairColor = hcol;
        // phase S: merge only sets clothes the backup names and the character can wear
        var wt = wearPick('top', pick('charTop', null), pick('charTopColor', null));
        if (wt.id) { next.charTop = wt.id; if (wt.colour) next.charTopColor = wt.colour; }
        var wb = wearPick('bottom', pick('charBottom', null), pick('charBottomColor', null));
        if (wb.id) { next.charBottom = wb.id; if (wb.colour) next.charBottomColor = wb.colour; }
        var cbg = pick('charBg', null); if (cbg) next.charBg = cbg;              // phase Q: this phone's scene wins
        var bwm = {}; asArray(v[8]).concat(asArray(pick('bwLog', []))).forEach(function (x) { if (x && x.date) bwm[x.date] = x; });
        next.bwLog = Object.keys(bwm).sort().map(function (d) { return bwm[d]; });   // merge weigh-ins by day
        var seenPrev = asArray(v[9]);
        asArray(pick('seenAchievements', [])).forEach(function (id) { if (seenPrev.indexOf(id) < 0) seenPrev.push(id); });
        if (seenPrev.length) next.seenAchievements = seenPrev;   // union: a merge never un-sees an achievement
        var injBy = {};                                  // merge: one flag per muscle, this phone's row wins
        asArray(v[10]).concat(asArray(pick('injuries', []))).forEach(function (x) {
          if (!x || !x.muscle || injBy[x.muscle]) return;
          injBy[x.muscle] = x;
        });
        next.injuries = Object.keys(injBy).map(function (m) { return injBy[m]; });
        var bmBy = {}, bmKeys = ['waist', 'chest', 'arm', 'thigh', 'hips'];   // phase K: one row per day
        asArray(v[11]).forEach(function (x) { if (x && x.date) bmBy[x.date] = x; });   // this phone's row wins
        asArray(pick('bodyLog', [])).forEach(function (x) {
          if (!x || !x.date) return;
          var row = bmBy[x.date] || {date: x.date};
          bmKeys.forEach(function (k) { if (row[k] == null && x[k] != null) row[k] = x[k]; });
          bmBy[x.date] = row;
        });
        if (Object.keys(bmBy).length) next.bodyLog = Object.keys(bmBy).sort().map(function (d) { return bmBy[d]; });
        var glBy = {};                                   // phase L: one goal per lift, the newest one wins
        asArray(v[12]).concat(asArray(pick('liftGoals', []))).forEach(function (x) {
          if (!x || !x.ex) return;
          var cur = glBy[x.ex];
          if (!cur || String(x.set || '') > String(cur.set || '')) glBy[x.ex] = x;
        });
        if (Object.keys(glBy).length) next.liftGoals = Object.keys(glBy).map(function (k) { return glBy[k]; });
        var scBy = {};                                   // phase P: union by id (a challenge is content, not a counter)
        asArray(v[13]).concat(asArray(pick('soloChallenges', []))).forEach(function (x) {
          if (x && x.id) scBy[x.id] = x;
        });
        if (Object.keys(scBy).length) next.soloChallenges = Object.keys(scBy).map(function (k) { return scBy[k]; });
        var rt = core().cleanRatings(v[14]);             // phase R: a rating is a choice, so this phone's wins
        var rtIn = core().cleanRatings(pick('workoutRatings', {}));
        Object.keys(rtIn).forEach(function (k) { if (rt[k] == null) rt[k] = rtIn[k]; });
        if (Object.keys(rt).length) next.workoutRatings = rt;
        var ck = cleanCheckins(pick('checkins', {}));      // phase V: merge days; this phone's check-in wins
        var prevCk = cleanCheckins(v[15]);
        Object.keys(prevCk).forEach(function (k) { if (!ck[k]) ck[k] = prevCk[k]; });
        if (Object.keys(ck).length) next.checkins = ck;
        var prgs = cleanPrograms(v[16]), prgSeen = {};     // phase Prg: merge user programs by id, this phone's win
        prgs.forEach(function (p) { if (p.id) prgSeen[p.id] = 1; });
        cleanPrograms(pick('programs', [])).forEach(function (p) {
          if (p.id && !prgSeen[p.id]) { prgs.push(p); prgSeen[p.id] = 1; }
        });
        next.programs = prgs;
        if (!cleanProgramRun(v[17])) {                     // keep a run on this phone; otherwise take the backup's
          var prIn = cleanProgramRun(pick('programRun', null));
          if (prIn) next.programRun = prIn;
        }
        var un = pick('userName', null);                 // merge: keep your name unless this phone has none
        if (un) tasks.push(kvGet('userName').then(function (cur) { if (!cur) return kvSet('userName', un); }));
        var cyc = pick('cycle', null);
        ['sex', 'goal', 'height', 'favLift', 'shareBody', 'units', 'lang'].forEach(function (k) {
          var pv = pick(k, null); if (pv != null) tasks.push(kvGet(k).then(function (cur) { if (cur == null) return kvSet(k, pv); }));
        });
        if (cyc) tasks.push(kvGet('cycle').then(function (cur) { if (!cur) return kvSet('cycle', cyc); }));
        if (!v[7] && pick('socialToken', null)) { next.socialToken = pick('socialToken', null); next.socialMe = pick('socialMe', null); }   // merge: keep yours unless the backup has one
        added.forEach(function (s) { tasks.push(sessionPut(s)); });
      }
      counts.seedBests = Object.keys(next.seedBests).length;
      counts.routines = Object.keys(next.routines.templates || {}).length;
      counts.notes = Object.keys(next.notes || {}).length;
      counts.custom = next.custom.length;
      counts.programs = asArray(next.programs).length;
      KEYS.forEach(function (key) { if (has(next, key)) tasks.push(kvSet(key, next[key])); });
      if (next.cycle) tasks.push(kvSet('cycle', next.cycle));   // opt-in only; never in KEYS/backups by default
      tasks.push(kvSet('onboarded', true));
      return Promise.all(tasks);
    }).then(function () {
      return refreshCache(c).then(function () { return {ok: true, counts: counts}; });
    });
  };
  store.snapshot = function () {
    // Keep a fresh local copy; this is not the same as an exported file backup.
    return store.backupData().then(function (data) { return kvSet('snapshot', data); });
  };
  return store;
}

/* ---------- private (server-backed) store ---------- */

/* opts (optional): {base, token, local} = the public app talking to the OWNER'S server through the friends API
 * (watch live link, dashboards' data). base ends with '/'; token authenticates; local = the on-device store,
 * which keeps the app's own settings (friends login, skin tone, photos). Without opts: the private build. */
function makePrivate(opts) {
  opts = opts || {};
  var base = opts.base || '../api/gym/', auth = opts.token ? {Authorization: 'Bearer ' + opts.token} : {};
  function hdr(h) { var o = {}, k; for (k in auth) o[k] = auth[k]; for (k in (h || {})) o[k] = h[k]; return o; }
  function rget(path) { return fetchJson(base + path, opts.token ? {headers: hdr()} : undefined); }
  function rpost(path, obj) { return fetchJson(base + path, {method: 'POST', headers: hdr({'Content-Type': 'application/json'}), body: JSON.stringify(obj || {})}); }
  var store = {mode: 'private', remote: !!opts.token, saveFile: saveFile, pickFile: pickFile};
  /* No store.wrap here on purpose: the wrap needs every session locally and the server build keeps them
   * server-side, so the home tile hides itself when Store.wrap is missing (see wrap.js). */
  store.get = function (k) { return opts.local ? opts.local.get(k) : Promise.resolve(lsGet(LS_KEYS[k] || ('gym' + k))); };
  store.set = function (k, v) { if (opts.local) return opts.local.set(k, v); lsSet(LS_KEYS[k] || ('gym' + k), v); return Promise.resolve(v); };
  store.settings = function () {
    if (opts.local) return opts.local.settings();
    var out = {};
    KEYS.forEach(function (k) { out[k] = lsGet(LS_KEYS[k]); });
    return Promise.resolve(out);
  };
  // the server words and rounds the coach in the unit this phone shows (gym_api ?unit=; ops carry it too)
  function unitNow() { var G = global.GymCore; return G && G.unit ? G.unit() : 'kg'; }
  store.plan = function () { return rget('plan?unit=' + unitNow()); };
  store.progress = function () { return rget('progress'); };
  store.live = function (v) {
    var wait = global.GYM_NO_POLL ? 0 : 25;
    return rget('live?v=' + encodeURIComponent(v == null ? -1 : v) + '&wait=' + wait);
  };
  store.op = function (o) {
    var body = o && o.ops ? o : {ops: [o]};
    body.ops = (body.ops || []).map(function (x) { return x && !x.unit ? Object.assign({}, x, {unit: unitNow()}) : x; });
    return rpost('op', body);
  };
  store.history = function (name) { return rget('history?name=' + encodeURIComponent(name || '')); };
  store.workouts = function () { return rget('workouts'); };
  store.stats = function () { return rget('stats'); };
  store.canLogBodyweight = false;          // private: bodyweight comes from the smart scale (Health Connect)
  store.workout = function (id) { return rget('workouts?id=' + encodeURIComponent(id)); };
  // read the JSON even on 4xx, so the server's reason (e.g. Hevy imports are read-only) reaches the user
  function postWorkout(body) {
    return fetch(base + 'workout', {method: 'POST', headers: hdr({'Content-Type': 'application/json'}), body: JSON.stringify(body)})
      .then(function (r) { return r.json().catch(function () { return {ok: false, error: 'HTTP ' + r.status}; }); });
  }
  store.saveWorkout = function (id, edit) {
    var b = {id: id, title: edit.title, exercises: edit.exercises};
    if (has(edit, 'minutes')) b.minutes = edit.minutes;
    if (has(edit, 'note')) b.note = edit.note;
    return postWorkout(b);
  };
  store.addWorkout = function (o) {
    return postWorkout({create: true, date: o.date, time: o.time, minutes: o.minutes, title: o.title, exercises: o.exercises, note: o.note});
  };
  // `start` (optional, phase R): the workout's start time, so its local session rating is dropped too
  store.deleteWorkout = function (id, start) {
    return postWorkout({id: id, delete: true}).then(function (out) {
      if (!out || !out.ok || start == null) return out;
      return store.get('workoutRatings').then(function (raw) {
        var k = core().ratingKey(start), next = core().setRating(raw, start, 0);
        if (!k || !core().ratingOf(raw, start)) return out;
        return store.set('workoutRatings', next).then(function () { return out; });
      }, function () { return out; });
    });
  };
  store.note = function (name, text) { return rpost('note', {name: name, text: text}); };
  store.routine = function (payload) { return rpost('routine', payload); };
  store.customExercise = function (payload) { return rpost('custom', payload); };
  store.onboard = function (o) {
    o = o || {};
    var seed = bestsFromMaxes(o.maxes);
    lsSet(LS_KEYS.bodyweight, num(o.bodyweight, 75) || 75);
    lsSet(LS_KEYS.seedBests, seed);
    lsSet(LS_KEYS.onboarded, true);
    return Promise.resolve({ok: true, seedBests: seed});
  };
  store.backupData = function () { return rget('backup'); };
  store.restore = function (data, strategy) {
    return rpost('restore', {data: data, strategy: strategy || 'merge'})
      .catch(function () { return {ok: false, error: T('sto.err.serverRestore')}; });
  };
  store.snapshot = function () { return Promise.resolve(null); };  // server already persists
  return store;
}

global.GymStore = {
  create: function (options) {
    options = options || {};
    var mode = options.mode || (global.GYM_PUBLIC ? 'public' : null) ||
      (typeof location !== 'undefined' && location.hash.indexOf('#public') === 0 ? 'public' : 'private');
    if (mode !== 'public' && mode !== 'private') mode = 'private';
    if (mode === 'private') return Promise.resolve(makePrivate());
    var c = {sessions: [], bodyweight: 75, seedBests: {}, routines: {templates: {}, hidden: []},
      notes: {}, custom: [], lastLv: 0};
    var store = makePublic(c);
    return Promise.all([refreshCache(c), loadPresets()]).then(function () {
      // Owner link: after the owner signs in once (social.js stores gymRemoteTok), use the owner's own server
      // for everything (live watch link, history, dashboards). If it can't be reached, stay on this device.
      var tok = options.remote === false ? null : lsGet('gymRemoteTok'), api = String(global.GYM_SOCIAL_API || '').replace(/\/+$/, '');
      if (!global.GYM_PUBLIC || !tok || !api || lsGet('gymRemoteOff')) return store;
      var rs = makePrivate({base: api + '/api/owner/srv/', token: tok, local: store});
      return Promise.race([rs.plan(), new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 7000); })])
        .then(function () { return rs; }, function () {
          // The owner's server is unreachable right now. Keep using this device, but mark it: the watch link
          // must not publish this empty local state (it would wipe a live workout on the watch) and watch
          // actions stay queued until the owner link is back.
          store.ownerFallback = true;
          return store;
        });
    });
  }
};
})(window);
