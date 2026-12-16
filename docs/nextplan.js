/* Sollevo "Next time" (phase N): the coach's plan for each lift, on the workout-done screen.
 *
 * It only reads the engine's decision: GymCore.plannedNext() runs the same target() rule book that
 * plans a session (and feeds the wrap-up's "Ready to go up"), so nothing is recomputed here. One row
 * per exercise the workout logged: "+2.5 kg", "same weight, +1 rep", "drop to X kg" or "same again".
 *
 * Pure:    NextPlan.compute(live.exercises) -> {rows, count, done}   (no DOM, no Store)
 * Draw:    NextPlan.render(el, result)
 * Done screen: NextPlan.mount(el, live.exercises)
 *
 * Nothing is stored and nothing is shared: the plan is worked out again from the sets just logged.
 */
(function (global) {
'use strict';

function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }

var SHOW = 4;                     // long lists start short (same rule as the Progress clip)

/* The rows for one finished workout, in the order the exercises were done. Cardio and lifts with no
 * logged sets are left out: there is nothing to plan from, and the done screen stays calm. */
function compute(exs) {
  var list = Array.isArray(exs) ? exs : [], rows = [], i, ex, p;
  for (i = 0; i < list.length; i++) {
    ex = list[i];
    if (!ex || !ex.name || ex.cardio) continue;
    if (!global.GymCore || !global.GymCore.plannedNext) continue;
    p = global.GymCore.plannedNext(ex.name, ex.done, ex.step);
    if (!p) continue;
    rows.push(p);
  }
  return {rows: rows, count: rows.length, done: list.length};
}

function render(el, result) {
  if (!el) return;
  el.innerHTML = '';
  if (!result || !result.rows.length) { el.style.display = 'none'; return; }
  el.style.display = '';

  var card = document.createElement('div');
  card.className = 'np';

  var head = document.createElement('div');
  head.className = 'np-h';
  var b = document.createElement('b');
  b.textContent = T('np.title');
  var sm = document.createElement('small');
  sm.textContent = T('np.sub');
  head.appendChild(b); head.appendChild(sm);
  card.appendChild(head);

  var list = document.createElement('div');
  list.className = 'np-list';
  card.appendChild(list);

  function row(p) {
    var r = document.createElement('div');
    r.className = 'nprow';
    var n = document.createElement('span');
    n.className = 'npn';
    n.textContent = global.I18n ? global.I18n.exName(p.name) : p.name;   // stored English, shown in the language
    var v = document.createElement('span');
    v.className = 'npv';
    v.textContent = global.I18n ? global.I18n.tx(p.text, 'coach.') : p.text;   // engine text is English; shown translated
    r.appendChild(n); r.appendChild(v);
    return r;
  }
  result.rows.forEach(function (p) { list.appendChild(row(p)); });

  var rest = result.rows.length - SHOW;
  if (rest > 1) {                                     // one hidden row is not worth a button
    list.classList.add('npclip');
    var more = document.createElement('button');
    more.type = 'button';
    more.className = 'npmore';
    more.textContent = T('prog.showAll', {n: result.rows.length});
    more.setAttribute('aria-expanded', 'false');
    var open = false;
    more.onclick = function () {
      open = !open;
      list.classList.toggle('npopen', open);
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.textContent = open ? T('prog.showLess') : T('prog.showAll', {n: result.rows.length});
    };
    card.appendChild(more);
  }
  el.appendChild(card);
}

function mount(el, exs) {
  if (!el) return null;
  var res = compute(exs);
  render(el, res);
  return res;
}

global.NextPlan = {compute: compute, render: render, mount: mount, SHOW: SHOW};
})(window);
