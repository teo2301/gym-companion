/* Sollevo public web app: offline cache. (The private server build uses sw.js, which caches
 * nothing on purpose.) All data lives in IndexedDB, so the app shell is all that needs caching.
 * Strategy: serve from cache, refresh in the background; a new CACHE name drops old copies.
 * Bump CACHE whenever any shipped file changes (tools/build.sh does this from a content hash).
 */
var CACHE = 'gym-public-523c92a05c62';
var SHELL = ['./', 'index.html', 'config.js', 'i18n.js', 'lang.js', 'body.js', 'character.js', 'gymcore.js', 'importer.js', 'gymcache.js', 'gymstore.js',
  'backup.js', 'pwa.js', 'photo.js', 'social.js', 'shareRoutine.js', 'programs.js', 'challenges.js', 'charts.js', 'bodymeas.js', 'ratings.js', 'progress.js', 'photocmp.js', 'wrap.js', 'focus.js', 'injury.js', 'achieve.js', 'bg.js', 'cardio.js', 'intervals.js', 'watchlink.js', 'restalarm.js', 'push.js', 'nextplan.js', 'evaluate.js', 'goals.js', 'solo.js', 'trophy.js', 'story.js', 'sharecard.js', 'nav.js', 'fonts/inter-var.woff2', 'design.css', 'exercises.json',
  'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'revamp.css'].concat(
  ['m', 'f'].reduce(function (a, b) { for (var i = 1; i <= 5; i++) a.push('lifter/' + b + i + '.webp', 'lifter/' + b + i + '.skin.png'); return a; }, []))
  // Extra hairstyles: written by avatar/tools/cut.py --register (one line per style = 10 paths).
  .concat([
    'lifter/m1-buzz.webp', 'lifter/m1-buzz.skin.png', 'lifter/m2-buzz.webp', 'lifter/m2-buzz.skin.png', 'lifter/m3-buzz.webp', 'lifter/m3-buzz.skin.png', 'lifter/m4-buzz.webp', 'lifter/m4-buzz.skin.png', 'lifter/m5-buzz.webp', 'lifter/m5-buzz.skin.png',
    'lifter/m1-fade.webp', 'lifter/m1-fade.skin.png', 'lifter/m2-fade.webp', 'lifter/m2-fade.skin.png', 'lifter/m3-fade.webp', 'lifter/m3-fade.skin.png', 'lifter/m4-fade.webp', 'lifter/m4-fade.skin.png', 'lifter/m5-fade.webp', 'lifter/m5-fade.skin.png',
    'lifter/m1-afro.webp', 'lifter/m1-afro.skin.png', 'lifter/m2-afro.webp', 'lifter/m2-afro.skin.png', 'lifter/m3-afro.webp', 'lifter/m3-afro.skin.png', 'lifter/m4-afro.webp', 'lifter/m4-afro.skin.png', 'lifter/m5-afro.webp', 'lifter/m5-afro.skin.png',
    'lifter/m1-hightop.webp', 'lifter/m1-hightop.skin.png', 'lifter/m2-hightop.webp', 'lifter/m2-hightop.skin.png', 'lifter/m3-hightop.webp', 'lifter/m3-hightop.skin.png', 'lifter/m4-hightop.webp', 'lifter/m4-hightop.skin.png', 'lifter/m5-hightop.webp', 'lifter/m5-hightop.skin.png',
    'lifter/m1-twists.webp', 'lifter/m1-twists.skin.png', 'lifter/m2-twists.webp', 'lifter/m2-twists.skin.png', 'lifter/m3-twists.webp', 'lifter/m3-twists.skin.png', 'lifter/m4-twists.webp', 'lifter/m4-twists.skin.png', 'lifter/m5-twists.webp', 'lifter/m5-twists.skin.png',
    'lifter/m1-locs.webp', 'lifter/m1-locs.skin.png', 'lifter/m2-locs.webp', 'lifter/m2-locs.skin.png', 'lifter/m3-locs.webp', 'lifter/m3-locs.skin.png', 'lifter/m4-locs.webp', 'lifter/m4-locs.skin.png', 'lifter/m5-locs.webp', 'lifter/m5-locs.skin.png',
    'lifter/m1-cornrows.webp', 'lifter/m1-cornrows.skin.png', 'lifter/m2-cornrows.webp', 'lifter/m2-cornrows.skin.png', 'lifter/m3-cornrows.webp', 'lifter/m3-cornrows.skin.png', 'lifter/m4-cornrows.webp', 'lifter/m4-cornrows.skin.png', 'lifter/m5-cornrows.webp', 'lifter/m5-cornrows.skin.png',
    'lifter/m1-curly.webp', 'lifter/m1-curly.skin.png', 'lifter/m2-curly.webp', 'lifter/m2-curly.skin.png', 'lifter/m3-curly.webp', 'lifter/m3-curly.skin.png', 'lifter/m4-curly.webp', 'lifter/m4-curly.skin.png', 'lifter/m5-curly.webp', 'lifter/m5-curly.skin.png',
    'lifter/m1-bald.webp', 'lifter/m1-bald.skin.png', 'lifter/m2-bald.webp', 'lifter/m2-bald.skin.png', 'lifter/m3-bald.webp', 'lifter/m3-bald.skin.png', 'lifter/m4-bald.webp', 'lifter/m4-bald.skin.png', 'lifter/m5-bald.webp', 'lifter/m5-bald.skin.png',
    'lifter/m1-long.webp', 'lifter/m1-long.skin.png', 'lifter/m2-long.webp', 'lifter/m2-long.skin.png', 'lifter/m3-long.webp', 'lifter/m3-long.skin.png', 'lifter/m4-long.webp', 'lifter/m4-long.skin.png', 'lifter/m5-long.webp', 'lifter/m5-long.skin.png',
    'lifter/f1-afro.webp', 'lifter/f1-afro.skin.png', 'lifter/f2-afro.webp', 'lifter/f2-afro.skin.png', 'lifter/f3-afro.webp', 'lifter/f3-afro.skin.png', 'lifter/f4-afro.webp', 'lifter/f4-afro.skin.png', 'lifter/f5-afro.webp', 'lifter/f5-afro.skin.png',
    'lifter/f1-puffs.webp', 'lifter/f1-puffs.skin.png', 'lifter/f2-puffs.webp', 'lifter/f2-puffs.skin.png', 'lifter/f3-puffs.webp', 'lifter/f3-puffs.skin.png', 'lifter/f4-puffs.webp', 'lifter/f4-puffs.skin.png', 'lifter/f5-puffs.webp', 'lifter/f5-puffs.skin.png',
    'lifter/f1-braids.webp', 'lifter/f1-braids.skin.png', 'lifter/f2-braids.webp', 'lifter/f2-braids.skin.png', 'lifter/f3-braids.webp', 'lifter/f3-braids.skin.png', 'lifter/f4-braids.webp', 'lifter/f4-braids.skin.png', 'lifter/f5-braids.webp', 'lifter/f5-braids.skin.png',
    'lifter/f1-locs.webp', 'lifter/f1-locs.skin.png', 'lifter/f2-locs.webp', 'lifter/f2-locs.skin.png', 'lifter/f3-locs.webp', 'lifter/f3-locs.skin.png', 'lifter/f4-locs.webp', 'lifter/f4-locs.skin.png', 'lifter/f5-locs.webp', 'lifter/f5-locs.skin.png',
    'lifter/f1-bun.webp', 'lifter/f1-bun.skin.png', 'lifter/f2-bun.webp', 'lifter/f2-bun.skin.png', 'lifter/f3-bun.webp', 'lifter/f3-bun.skin.png', 'lifter/f4-bun.webp', 'lifter/f4-bun.skin.png', 'lifter/f5-bun.webp', 'lifter/f5-bun.skin.png',
    'lifter/f1-curly.webp', 'lifter/f1-curly.skin.png', 'lifter/f2-curly.webp', 'lifter/f2-curly.skin.png', 'lifter/f3-curly.webp', 'lifter/f3-curly.skin.png', 'lifter/f4-curly.webp', 'lifter/f4-curly.skin.png', 'lifter/f5-curly.webp', 'lifter/f5-curly.skin.png',
    'lifter/f1-pixie.webp', 'lifter/f1-pixie.skin.png', 'lifter/f2-pixie.webp', 'lifter/f2-pixie.skin.png', 'lifter/f3-pixie.webp', 'lifter/f3-pixie.skin.png', 'lifter/f4-pixie.webp', 'lifter/f4-pixie.skin.png', 'lifter/f5-pixie.webp', 'lifter/f5-pixie.skin.png',
    'lifter/f1-hijab.webp', 'lifter/f1-hijab.skin.png', 'lifter/f2-hijab.webp', 'lifter/f2-hijab.skin.png', 'lifter/f3-hijab.webp', 'lifter/f3-hijab.skin.png', 'lifter/f4-hijab.webp', 'lifter/f4-hijab.skin.png', 'lifter/f5-hijab.webp', 'lifter/f5-hijab.skin.png',
  ]);
// Hair colour masks: one next to every sprite (lifter/<stem>.hair.png).
SHELL = SHELL.concat(SHELL.filter(function (f) { return /^lifter\/.*\.webp$/.test(f); }).map(function (f) { return f.replace(/\.webp$/, '.hair.png'); }));
// Clothes layers (phase S) are deliberately not precached: they are few and small, so each one is
// fetched the first time it is worn and the fetch handler below keeps it from then on.

self.addEventListener('install', function (e) {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages sets max-age=600), so a new version
  // never gets stored as a mix of fresh and 10-minute-old files.
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(function (u) { return new Request(u, {cache: 'reload'}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      // gym-mp-* held the old on-device background-removal engine (removed in 1.7): drop it too.
      return (k.indexOf('gym-public-') === 0 && k !== CACHE) || k.indexOf('gym-mp-') === 0;
    })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  var dash = /\/dashboard\.(html|js)$/.test(url.pathname);   // updated independently of the app: never stale
  e.respondWith(caches.open(CACHE).then(function (c) {
    if (dash) {
      return fetch(req).then(function (res) {
        if (res && res.ok) c.put(req, res.clone());
        return res;
      }).catch(function () { return c.match(req, {ignoreSearch: true}); });
    }
    return c.match(req, {ignoreSearch: true}).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) c.put(req, res.clone());
        return res;
      }).catch(function () { return hit || c.match('index.html'); });
      return hit || net;
    });
  }));
});

/* Web Push for the browser rest alert (push.js + Friends server): the server sends "Rest over" when a rest ends
 * while the app is in the background; tapping the notification focuses an open app window or opens the app. */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { try { d = {body: e.data ? e.data.text() : ''}; } catch (y) {} }
  e.waitUntil(self.registration.showNotification(d.title || 'Sollevo', {
    body: d.body || '', tag: d.tag || 'sollevo-rest', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png',
    data: {url: d.url || './'}
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].focus) return list[i].focus();
    return self.clients.openWindow ? self.clients.openWindow(url) : null;
  }));
});
