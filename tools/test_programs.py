#!/usr/bin/env python3
"""Multi-week programs: GymCore.programTarget / programRuleAt (JS) vs gym_api.program_target / program_rule_at
(Python) over hundreds of generated cases, in kg and lb, including deload weeks, all rules, missing inputs,
the 1RM fallback, weeks beyond the program length and custom steps."""
import json
import math
import os
import random
import subprocess
import sys
from pathlib import Path

SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
OVERNIGHT = SRC.parent.parent

sys.path.insert(0, str(Path.home() / "projects/dashboards/personal-dashboards"))
sys.path.insert(0, str(OVERNIGHT))

try:
    import flask  # noqa: F401
except ImportError:
    if not os.environ.get("PROGRAMS_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, PROGRAMS_REEXEC="1")))
    raise

import gym_api  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


JS = r"""
const fs = require('fs');
const w = {};
new Function('window', fs.readFileSync(process.argv[1], 'utf8'))(w);
const G = w.GymCore, cases = JSON.parse(process.argv[2]);
const out = cases.map(c => {
  G.setUnit(c.unit);
  const opts = {e1rm: c.e1rm};
  if (c.step != null) opts.step = c.step;
  const t = G.programTarget(c.ex, c.week, c.program, opts);
  return {sets: t.map(s => [s.w, s.r]), rule: G.programRuleAt(c.ex, c.week, c.program)};
});
console.log(JSON.stringify(out));
"""

rng = random.Random(20261216)
NAMES = ["Squat (Barbell)", "Bench Press (Barbell)", "Deadlift (Barbell)", "Overhead Press (Dumbbell)",
         "Lat Pulldown (Cable)", "Lateral Raise (Dumbbell)", "Leg Press (Machine)", "Pull Up"]
CASES = []


def add_case(unit, ex, week, program, e1rm=0, step=None):
    CASES.append({"unit": unit, "ex": ex, "week": week, "program": program, "e1rm": e1rm, "step": step})


def mk_ex(rule, **kw):
    ex = {"name": kw.pop("name", "Squat (Barbell)"), "sets": kw.pop("sets", 3), "reps": kw.pop("reps", 5),
          "rule": rule, "start": kw.pop("start", 40), "inc": kw.pop("inc", 2.5)}
    ex.update(kw)
    return ex


# Fixed edge cases: start 0, inc 0, missing repsTop, pct without 1RM, deload weeks 4/8, week beyond program,
# half-even rounding (41.25 / 0.5, 68.75 -> 69), custom steps, sets 1 deload.
for unit in ("kg", "lb"):
    lin = mk_ex("linear", start=40, inc=2.5, sets=3, reps=5)
    add_case(unit, lin, 1, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, lin, 4, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, lin, 8, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, lin, 12, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("linear", start=0, inc=0, sets=1, reps=1), 5, {"weeks": 8, "deloadEvery": 3, "deloadPct": 40}, 0)
    add_case(unit, mk_ex("double", start=40, inc=2.5, sets=3, reps=8, repsTop=12), 1, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("double", start=40, inc=2.5, sets=3, reps=8, repsTop=12), 6, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("double", start=40, inc=2.5, sets=2, reps=8), 4, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("double", start=40, inc=2.5, sets=2, reps=8, repsTop=5), 3, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("pct", start=60, inc=0, sets=4, reps=5, pct=75, incPct=2.5), 2, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 100)
    add_case(unit, mk_ex("pct", start=60, inc=0, sets=4, reps=5, pct=75, incPct=2.5), 2, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0)
    add_case(unit, mk_ex("pct", start=60, inc=0, sets=4, reps=5, pct=75, incPct=2.5), 5, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 137.5)
    add_case(unit, mk_ex("pct", start=60, inc=0, sets=4, reps=5, pct=75, incPct=2.5), 4, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 100)
    add_case(unit, mk_ex("pct", start=50, inc=0, sets=1, reps=8, pct=80), 1, {"weeks": 8, "deloadEvery": 4, "deloadPct": 70}, 0)
    add_case(unit, mk_ex("pct", start=60, inc=0, sets=3, reps=5, pct=50, incPct=0), 1, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 137.5)
    add_case(unit, mk_ex("linear", start=41.25, inc=0, sets=1, reps=5), 1, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0, 0.5)
    add_case(unit, mk_ex("linear", start=41.25, inc=0, sets=1, reps=5), 1, {"weeks": 8, "deloadEvery": 0, "deloadPct": 60}, 0, 2.5)
    add_case(unit, mk_ex("pct", start=0, sets=2, reps=5, pct=50), 1, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 137.5, 0.25)
    add_case(unit, mk_ex("linear", start=40, inc=2.5, sets=1, reps=5), 4, {"weeks": 8, "deloadEvery": 4, "deloadPct": 40}, 0)
    add_case(unit, mk_ex("linear", start=40, inc=2.5, sets=2, reps=5), 4, {"weeks": 8, "deloadEvery": 4, "deloadPct": 80}, 0)
    add_case(unit, lin, -3, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)
    add_case(unit, lin, 0, {"weeks": 8, "deloadEvery": 4, "deloadPct": 60}, 0)

# Generated cases: each rule x weeks 1..12 x deloadEvery 0/3/4/8 x ranges x kg/lb.
for unit in ("kg", "lb"):
    for rule in ("linear", "double", "pct"):
        for i in range(60):
            name = NAMES[rng.randrange(len(NAMES))]
            sets = rng.randint(1, 8)
            reps = rng.randint(1, 15)
            start = rng.choice([0, 10, 20, 40, 60, 80, 100, 137.5, round(rng.uniform(0, 160), 1)])
            inc = rng.choice([0, 1.25, 2.5, 5, 7.5, round(rng.uniform(0, 10), 1)])
            ex = {"name": name, "sets": sets, "reps": reps, "rule": rule, "start": start, "inc": inc}
            if rule == "double":
                if rng.random() < 0.15:
                    pass  # repsTop missing
                else:
                    ex["repsTop"] = min(30, reps + rng.randint(0, 12))
            elif rule == "pct":
                ex["pct"] = round(rng.uniform(40, 100), 1)
                ex["incPct"] = rng.choice([0, 1, 2.5, 5, round(rng.uniform(0, 5), 1)])
                if rng.random() < 0.2:
                    del ex["incPct"]
            week = rng.randint(1, 12)
            program = {
                "weeks": rng.randint(4, 16),
                "deloadEvery": rng.choice([0, 3, 4, 8]),
                "deloadPct": rng.choice([40, 50, 60, 70, 80, round(rng.uniform(40, 80), 1)]),
            }
            e1rm = rng.choice([0, 50, 100, 137.5, round(rng.uniform(30, 220), 1)])
            step = None
            if rng.random() < 0.12:
                step = rng.choice([0.25, 0.5, 1, 2.5])
            add_case(unit, ex, week, program, e1rm, step)

res = json.loads(subprocess.check_output(
    ["node", "-e", JS, str(SRC / "gymcore.js"), json.dumps(CASES)], text=True))


def py_case(c):
    tok = gym_api._set_unit(c["unit"])
    try:
        sets = gym_api.program_target(c["ex"], c["week"], c["program"], e1rm=c["e1rm"], step=c["step"])
        return {"sets": [[s["w"], s["r"]] for s in sets], "rule": gym_api.program_rule_at(c["ex"], c["week"], c["program"])}
    finally:
        gym_api._UNIT.reset(tok)


for i, c in enumerate(CASES):
    got = py_case(c)
    if got != res[i]:
        ok(False, "case %d %s rule=%s week=%s deload=%s ex=%r prog=%r e1rm=%r step=%r: py %r != js %r" % (
            i, c["unit"], c["ex"].get("rule"), c["week"], c["program"].get("deloadEvery"), c["ex"], c["program"],
            c["e1rm"], c["step"], got, res[i]))

# spot checks independent of JS: deload weeks 4 and 8, percent fallback, no negative weight
def py_sets(ex, week, program, e1rm=0):
    tok = gym_api._set_unit("kg")
    try:
        return [[s["w"], s["r"]] for s in gym_api.program_target(ex, week, program, e1rm=e1rm)]
    finally:
        gym_api._UNIT.reset(tok)


lin = mk_ex("linear", start=40, inc=2.5, sets=3, reps=5)
ok(py_sets(lin, 4, {"deloadEvery": 4, "deloadPct": 60}) == [[28.5, 5], [28.5, 5]], "py deload week 4")
ok(py_sets(lin, 8, {"deloadEvery": 4, "deloadPct": 60}) == [[34.5, 5], [34.5, 5]], "py deload week 8")
ok(py_sets(mk_ex("pct", start=60, pct=75, incPct=2.5, reps=5, sets=2), 2, {"deloadEvery": 0}, e1rm=0) == [[60, 5], [60, 5]],
   "py pct no 1RM uses start")
ok(py_sets(mk_ex("linear", start=-10, inc=0, sets=2, reps=5), 1, {"deloadEvery": 0}) == [[0, 5], [0, 5]], "py never negative")
ok(gym_api.program_rule_at(lin, 4, {"deloadEvery": 4}) == "deload", "py rule deload")
ok(gym_api.program_rule_at(lin, 3, {"deloadEvery": 4}) == "linear", "py rule linear")
ok(gym_api.program_rule_at(lin, 4, {"deloadEvery": 0}) == "linear", "py rule no deload")

if fails:
    print(fails, "FAILED")
    sys.exit(1)
print("PROGRAMS PARITY OK (%d cases)" % len(CASES))
