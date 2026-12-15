// Translations: the ICU subset in i18n.js, the language choice, and every check in tools/i18n_tool.js
// (keys match across languages, placeholders match, lang.js is packed, no new hard-coded English).
//   GYM_SRC=/path/to/static/gym node tools/test_i18n.js
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
var tool = require('./i18n_tool.js');
var SRC = process.env.GYM_SRC || path.join(process.env.HOME, 'projects/services/serverchat/static/gym');

function fresh(langs, stored) {
  var store = {};
  if (stored) store.sollevoLang = stored;
  var sb = {console: {warn: function () {}}, Intl: Intl, navigator: {languages: langs || ['en-GB']},
    localStorage: {getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = String(v); }}};
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'i18n.js'), 'utf8'), sb);
  return {I18n: sb.I18n, store: store};
}

var x = fresh(['it-IT', 'en']), I = x.I18n;
assert.strictEqual(I.lang(), 'it', 'it-IT phone -> Italian');
assert.strictEqual(fresh(['de-DE', 'it-CH']).I18n.lang(), 'it', 'first supported language in the list');
assert.strictEqual(fresh(['de-DE']).I18n.lang(), 'en', 'unsupported -> English');
assert.strictEqual(fresh(['it-IT'], 'en').I18n.lang(), 'en', 'a saved choice beats the phone');
I.add('en', {
  hi: 'Hi {name}', sets: '{n, plural, =0 {No sets} one {# set} other {# sets}}', tag: 'Use <b>{x}</b>',
  only: 'English only', who: '{s, select, female {She lifted} other {They lifted}}', kg: '{w} kg',
  apos: "Today's muscles", quoted: "Type '{name}' literally", dbl: "It''s fine"
});
I.add('it', {
  hi: 'Ciao {name}', sets: '{n, plural, =0 {Nessuna serie} one {# serie} other {# serie}}', tag: 'Usa <b>{x}</b>',
  who: '{s, select, female {Ha sollevato} other {Hanno sollevato}}', apos: "L'esercizio di oggi", kg: '{w} kg'
});
assert.strictEqual(I.t('hi', {name: 'Luca'}), 'Ciao Luca');
assert.strictEqual(I.t('sets', {n: 0}), 'Nessuna serie');
assert.strictEqual(I.t('sets', {n: 1}), '1 serie');
assert.strictEqual(I.t('sets', {n: 12000}), '12.000 serie', 'Italian thousands separator in # (CLDR: none for 4 digits)');
assert.strictEqual(I.t('kg', {w: 2.5}), '2,5 kg', 'Italian decimal comma for number values');
assert.strictEqual(I.t('only'), 'English only', 'missing Italian -> English');
assert.strictEqual(I.t('nope'), 'nope', 'missing everywhere -> the key');
assert.strictEqual(I.t('apos'), "L'esercizio di oggi", 'a lone apostrophe is literal');
assert.strictEqual(I.h('tag', {x: '<img>'}), 'Usa <b>&lt;img&gt;</b>', 'h(): message HTML kept, values escaped');
assert.strictEqual(I.t('who', {s: 'female'}), 'Ha sollevato');
assert.strictEqual(I.t('who', {s: 'x'}), 'Hanno sollevato');
I.use('en');
assert.strictEqual(I.t('sets', {n: 1}), '1 set');
assert.strictEqual(I.t('sets', {n: 3}), '3 sets');
assert.strictEqual(I.t('quoted'), 'Type {name} literally', "'{…}' quotes braces");
assert.strictEqual(I.t('dbl'), "It's fine", "'' is one apostrophe");
assert.strictEqual(I.t('apos'), "Today's muscles");
assert.throws(function () { I.parse('{n, plural, one {x}}'); }, /other/, 'plural without other is an error');
assert.throws(function () { I.parse('{n, plural, one {x} other {y}'); }, /unterminated|bad/, 'unbalanced braces');
// setLang persists and 'auto' goes back to the phone
var y = fresh(['it-IT']);
y.I18n.setLang('en'); assert.strictEqual(y.I18n.lang(), 'en'); assert.strictEqual(y.store.sollevoLang, 'en');
y.I18n.setLang('auto'); assert.strictEqual(y.I18n.lang(), 'it');
y.I18n.setLang('xx'); assert.strictEqual(y.I18n.pref(), 'auto', 'unknown choice -> auto');
assert.strictEqual(I.list(['a', 'b', 'c']), 'a, b and c');

// the real files: every check the tool knows
var r = tool.check();
if (r.errors.length) { console.log(r.errors.join('\n')); process.exit(1); }
r.warnings.forEach(function (w) { console.log('warning: ' + w); });
// and the real Italian renders without placeholders left over
var z = fresh(['it-IT']);
vm.runInContext(fs.readFileSync(path.join(SRC, 'lang.js'), 'utf8'), vm.createContext(Object.assign({I18n: z.I18n})));
var it = z.I18n.dict('it');
assert.ok(Object.keys(it).length > 50, 'lang.js carries Italian');
assert.strictEqual(z.I18n.t('settings.weightRange', {min: '25 kg', max: '300 kg'}), 'Inserisci un peso tra 25 kg e 300 kg');
// the native-speaker review round trip, on a scratch copy of the language files
var os = require('os'), cp = require('child_process');
var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-review-'));
fs.mkdirSync(path.join(tmp, 'lang'));
fs.copyFileSync(path.join(SRC, 'i18n.js'), path.join(tmp, 'i18n.js'));
['en.json', 'it.json'].forEach(function (f) { fs.copyFileSync(path.join(SRC, 'lang', f), path.join(tmp, 'lang', f)); });
function runTool(args) { return cp.execFileSync(process.execPath, [path.join(__dirname, 'i18n_tool.js')].concat(args), {env: Object.assign({}, process.env, {GYM_SRC: tmp}), encoding: 'utf8'}); }
var enD = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/en.json'), 'utf8'));
var page = runTool(['review', 'it', path.join(tmp, 'r.html')]);
assert.ok(/review page/.test(page) && fs.readFileSync(path.join(tmp, 'r.html'), 'utf8').indexOf('work.logSet') > 0, 'review page lists the strings');
fs.writeFileSync(path.join(tmp, 'rev.json'), JSON.stringify({lang: 'it', strings: {
  'work.logSet': {text: 'Registra la serie', ok: true, en: enD['work.logSet']},
  'settings.weightRange': {text: 'Tra {min} e {massimo}', ok: true, en: enD['settings.weightRange']},
  'nav.me': {text: 'Io', ok: false, en: enD['nav.me']},
  'home.hi': {text: 'Ciao', ok: true, en: 'an older English text'}}}));
var res = runTool(['apply', 'it', path.join(tmp, 'rev.json')]);
var itD = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.json'), 'utf8'));
var rvD = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.reviewed.json'), 'utf8'));
assert.strictEqual(itD['work.logSet'], 'Registra la serie', 'a fix is taken in');
assert.strictEqual(itD['nav.me'], 'Io', 'an unticked fix is taken in too');
assert.ok(rvD['work.logSet'] && !rvD['nav.me'], '... but only ticked strings count as reviewed');
assert.ok(itD['settings.weightRange'].indexOf('{max}') >= 0 && /placeholder/.test(res), 'a fix that breaks a placeholder is refused');
assert.ok(!rvD['home.hi'] && /English changed/.test(res), 'a review of older English does not count');
assert.ok(fs.readFileSync(path.join(tmp, 'lang.js'), 'utf8').indexOf('Registra la serie') > 0, 'apply re-packs lang.js');
// the automated (AI) review, with a stand-in model: flags two strings, skips one, passes the rest
fs.writeFileSync(path.join(tmp, 'fake.js'), [
  'module.exports = async function (instr, items) {',
  '  if (instr.indexOf("Glossary") < 0 || instr.indexOf("placeholder") < 0) throw new Error("no instructions");',
  '  return items.filter(function (i) { return i.key !== "nav.search"; }).map(function (i) {',
  '    if (i.key === "home.yourBody" && i.tr !== "Il tuo fisico") return {key: i.key, verdict: "fix", problem: "too terse", suggestion: "Il tuo fisico"};',
  '    if (i.key === "settings.weightRange") return {key: i.key, verdict: "fix", problem: "odd", suggestion: "Tra {min} e {massimo}"};',
  '    return {key: i.key, verdict: "ok", problem: "", suggestion: ""};',
  '  });',
  '};'].join('\n'));
function gate() { try { runTool(['gate']); return 0; } catch (e) { return e.status; } }
assert.strictEqual(gate(), 1, 'gate fails before any check');
var aiEnv = {I18N_AI_FAKE: path.join(tmp, 'fake.js')};
function runAi(args) { return cp.execFileSync(process.execPath, [path.join(__dirname, 'i18n_tool.js'), 'ai-check'].concat(args),
  {env: Object.assign({}, process.env, {GYM_SRC: tmp}, aiEnv), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}); }
var out1 = runAi(['it']), aiD = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.aicheck.json'), 'utf8'));
assert.ok(/flagged home\.yourBody: too terse/.test(out1) && aiD['home.yourBody'].usable === true, 'a flag is reported with its fix');
assert.ok(aiD['settings.weightRange'].usable === false, 'a fix that breaks a placeholder is marked not usable');
assert.ok(!aiD['nav.search'] && /1 not checked yet/.test(out1), 'a string the model skipped stays to do');
assert.ok(!aiD['home.yourBody'] || aiD['home.yourBody'].tr === JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.json'), 'utf8'))['home.yourBody'], 'checks are tied to the exact text');
assert.strictEqual(gate(), 1, 'gate fails while strings are flagged');
var out2 = runAi(['it', '--fix']), itD2 = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.json'), 'utf8'));
aiD = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/it.aicheck.json'), 'utf8'));
assert.strictEqual(itD2['home.yourBody'], 'Il tuo fisico', '--fix applies a usable fix');
assert.strictEqual(aiD['home.yourBody'].verdict, 'ok', '... and re-checks it');
assert.ok(itD2['settings.weightRange'].indexOf('{max}') >= 0 && /flagged settings\.weightRange/.test(out2), 'an unusable fix is not applied');
assert.ok(fs.readFileSync(path.join(tmp, 'lang.js'), 'utf8').indexOf('Il tuo fisico') > 0, '--fix re-packs lang.js');
assert.ok(fs.readFileSync(path.join(tmp, 'r.html'), 'utf8') && runTool(['review', 'it', path.join(tmp, 'r2.html')]) &&
  JSON.parse(/var D=(\{.*?\}),KEY=/.exec(fs.readFileSync(path.join(tmp, 'r2.html'), 'utf8'))[1]).rows.map(function (r) { return r.k; }).join() ===
  'nav.search,settings.weightRange', 'the human review page lists only what the AI could not clear');
runTool(['mark-reviewed', 'it', 'settings.weightRange', 'nav.search']);
assert.strictEqual(gate(), 0, 'gate passes once every string is AI-checked ok or reviewed by a person');
var en2 = JSON.parse(fs.readFileSync(path.join(tmp, 'lang/en.json'), 'utf8')); en2['home.hi'] = 'Hello';
fs.writeFileSync(path.join(tmp, 'lang/en.json'), JSON.stringify(en2));
assert.strictEqual(gate(), 1, 'changing the English puts the string back on the list');
fs.rmSync(tmp, {recursive: true, force: true});

// the same review by hand: prompt -> paste into Gemini -> paste the reply back
var t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-paste-'));
fs.mkdirSync(path.join(t2, 'lang'));
fs.copyFileSync(path.join(SRC, 'i18n.js'), path.join(t2, 'i18n.js'));
['en.json', 'it.json'].forEach(function (f) { fs.copyFileSync(path.join(SRC, 'lang', f), path.join(t2, 'lang', f)); });
function run2(args) { return cp.execFileSync(process.execPath, [path.join(__dirname, 'i18n_tool.js')].concat(args),
  {env: Object.assign({}, process.env, {GYM_SRC: t2, I18N_OUT: t2}), encoding: 'utf8'}); }
var allKeys = Object.keys(JSON.parse(fs.readFileSync(path.join(t2, 'lang/it.json'), 'utf8')));
assert.ok(new RegExp(allKeys.length + ' strings').test(run2(['ai-prompt', 'it'])), 'the prompt holds every unchecked string');
var promptTxt = fs.readFileSync(path.join(t2, 'sollevo-ai-check-it.txt'), 'utf8');
assert.ok(/Glossary/.test(promptTxt) && /"ok": \[/.test(promptTxt) && promptTxt.indexOf('"home.yourBody"') > 0, 'prompt: rules, reply format, items');
var okKeys = allKeys.filter(function (k) { return ['home.yourBody', 'settings.weightRange', 'nav.search', 'home.hi'].indexOf(k) < 0; });
fs.writeFileSync(path.join(t2, 'sollevo-ai-check-it.reply.txt'), 'Ecco la revisione:\n```json\n' + JSON.stringify({ok: okKeys.concat('home.hi'), fix: [
  {key: 'home.yourBody', problem: 'too terse', suggestion: 'Il tuo fisico'},
  {key: 'settings.weightRange', problem: 'odd', suggestion: 'Tra {min} e {massimo}'}]}) + '\n```\nFammi sapere!');
var it2 = JSON.parse(fs.readFileSync(path.join(t2, 'lang/it.json'), 'utf8')); it2['home.hi'] = 'Ehi';   // edited after the prompt
fs.writeFileSync(path.join(t2, 'lang/it.json'), JSON.stringify(it2));
var imp = run2(['ai-import', 'it', '--fix']);
var it3 = JSON.parse(fs.readFileSync(path.join(t2, 'lang/it.json'), 'utf8')), ai3 = JSON.parse(fs.readFileSync(path.join(t2, 'lang/it.aicheck.json'), 'utf8'));
assert.strictEqual(it3['home.yourBody'], 'Il tuo fisico', 'import --fix applies a usable fix');
assert.ok(!ai3['home.yourBody'] && /run ai-prompt again/.test(imp), '... which goes into the next prompt for a check');
assert.ok(ai3['settings.weightRange'].verdict === 'fix' && it3['settings.weightRange'].indexOf('{max}') >= 0, 'an unusable fix stays flagged, not applied');
assert.ok(/no answer for nav\.search/.test(imp) && !ai3['nav.search'], 'an unanswered string stays to do');
assert.ok(/skipped home\.hi/.test(imp) && !ai3['home.hi'], 'an answer for text edited since the prompt is ignored');
assert.ok(ai3[okKeys[0]].verdict === 'ok' && ai3[okKeys[0]].model === 'pasted', 'ok answers recorded');
assert.ok(/^3 strings/.test(run2(['ai-prompt', 'it'])), 'the next prompt: the fix, the unanswered and the edited string');
fs.rmSync(t2, {recursive: true, force: true});
console.log('I18N TESTS OK');
