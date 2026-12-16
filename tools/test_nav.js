/* Sollevo — nav phase tests (dependency-free node).
 *
 * Checks the feature registry and the search rules the sheet uses: prefix before substring, title
 * before keywords, escaped + bolded matches, the six-result cap and an empty query matching nothing.
 * Run: GYM_SRC=... node tools/test_nav.js   →   NAV TESTS OK
 */
const fs = require('fs');
const path = require('path');

const SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');
const code = fs.readFileSync(path.join(SRC, 'nav.js'), 'utf8');
const win = {navigator: {languages: ['en-GB']}};   // the page loads the translations first (English here)
for (const f of ['i18n.js', 'lang.js']) new Function('window', 'I18n', fs.readFileSync(path.join(SRC, f), 'utf8'))(win, win.I18n);
new Function('window', code)(win);
const Nav = win.Nav;
if (!Nav) { console.error('nav.js did not expose window.Nav'); process.exit(1); }

let fails = 0;
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) fails++;
}
const ids = {};
Nav.REG.forEach(e => {
  check(!!e.id && !ids[e.id], 'unique id: ' + e.id);
  ids[e.id] = 1;
  check(typeof e.title === 'string' && e.title.length > 1, 'title: ' + e.id);
  check(Array.isArray(e.keywords) && e.keywords.length >= 1, 'keywords: ' + e.id);
  check(['home', 'progress', 'friends', 'me', 'start'].indexOf(e.tab) >= 0, 'tab: ' + e.id + ' → ' + e.tab);
  check(typeof e.open === 'function', 'open(): ' + e.id);
});
['progress', 'wrap', 'calendar', 'goals', 'bodyp', 'settings', 'theme', 'photos', 'achievements',
  'help', 'start', 'cardio', 'friends', 'challenges', 'trophy'].forEach(id => check(!!ids[id], 'registry has ' + id));

function top(q) { const h = Nav.match(Nav.REG, q, 6); return h.length ? h[0].entry.id : null; }
check(top('wrap') === 'wrap', 'prefix "wrap" → Wrap-up');
check(top('backup') === 'settings', '"backup" → Settings & backup (keyword)');
check(top('theme') === 'theme', '"theme" → Theme & colours');
check(top('dark') === 'theme', '"dark" → Theme (synonym)');
check(top('weight') === 'bodyp', '"weight" → Body measurements (weight/measurement synonym)');
check(top('friends') === 'friends', '"friends" → Friends (title beats keyword entries)');
check(top('goals') === 'goals', '"goals" → Lift goals');
check(top('zzzz') === null, 'a nonsense query matches no feature');
check(Nav.match(Nav.REG, '', 6).length === 0, 'an empty query matches nothing');
check(Nav.match(Nav.REG, 'e', 3).length === 3, 'the result cap is honoured');
const many = Nav.match(Nav.REG, 'e', 100);
check(many.length > 6 && many.length <= Nav.REG.length, 'a large max returns at most the registry');
const pre = Nav.match(Nav.REG, 'prog', 6);
check(pre.length && pre[0].entry.id === 'progress', 'prefix match ranks first');
const titleHit = Nav.match(Nav.REG, 'cal', 6).filter(h => h.entry.id === 'calendar')[0];
check(!!titleHit && titleHit.score >= 4, 'title substring scores as a title match');

check(Nav.hl('Wrap-up', 'rap') === 'W<b>rap</b>-up', 'hl bolds the matched letters');
check(Nav.hl('<b>x</b>', 'x') === '&lt;b&gt;<b>x</b>&lt;/b&gt;', 'hl escapes markup');
check(Nav.hl('nothing', 'zz') === 'nothing', 'hl leaves a miss untouched');
check(Nav.hl('It’s a test', 'TEST') === 'It’s a <b>test</b>', 'hl is case-insensitive');

/* The sheet shows recent then popular; every popular id must exist. */
Nav.popular.forEach(id => check(!!ids[id], 'popular entry exists: ' + id));

console.log('popular: ' + Nav.popular.map(id => Nav._byId(id).title).join(' · '));
console.log('registry: ' + Nav.REG.length + ' features across ' + Nav.TABS.join(', '));
if (fails) { console.error('NAV TESTS FAILED (' + fails + ')'); process.exit(1); }
console.log('NAV TESTS OK');
