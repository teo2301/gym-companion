#!/usr/bin/env python3
"""Weight units (kg | lb): gym_api matches GymCore in BOTH units for the coach target (weights + the
"add 5 lb" line), the warm-up ramp, the step and a never-done exercise's start weight."""
import json
import os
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
    if not os.environ.get("UNITS_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, UNITS_REEXEC="1")))
    raise

import gym_api  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


LB = 0.45359237


def lb(x):
    return round(x * LB, 2)


def sets(rows, rpe=None):
    return [{"w": w, "r": r, **({"rpe": rpe} if rpe is not None else {})} for w, r in rows]


# (name, last sets, ctx) - kg-native and lb-native histories, rated and unrated, ramps, gaps
BASE = [
    ("Bench Press (Barbell)", sets([(60, 8)] * 3), None),
    ("Bench Press (Barbell)", sets([(60, 8)] * 3, 6), None),
    ("Bench Press (Barbell)", sets([(60, 8)] * 3, 9), None),
    ("Bench Press (Barbell)", sets([(60, 5)] * 3, 10), None),
    ("Bench Press (Barbell)", sets([(60, 6)] * 3, 7), None),
    ("Squat (Barbell)", sets([(lb(225), 8)] * 3), None),
    ("Squat (Barbell)", sets([(lb(225), 8)] * 3, 5), None),
    ("Squat (Barbell)", sets([(lb(135), 12), (lb(185), 10), (lb(225), 8)]), None),
    ("Deadlift (Barbell)", sets([(lb(315), 3)] * 3), {"gapDays": 60}),
    ("Deadlift (Barbell)", sets([(140, 3)] * 3), {"gapDays": 1}),
    ("Lateral Raise (Dumbbell)", sets([(lb(20), 12)] * 3), None),
    ("Lateral Raise (Dumbbell)", sets([(9, 9)] * 3, 10), None),
    ("Shoulder Press (Machine)", sets([(lb(110), 10)] * 3), None),
]
CASES = [(u, n, s, c) for u in ("kg", "lb") for n, s, c in BASE]
WARM = [(u, n, w) for u in ("kg", "lb") for n, w in [
    ("Bench Press (Barbell)", 60), ("Squat (Barbell)", lb(225)), ("Deadlift (Barbell)", 180),
    ("Bench Press (Dumbbell)", 30), ("Leg Press (Machine)", 150), ("Squat (Barbell)", 38)]]

JS = r"""
const fs=require('fs'); const w={};
new Function('window',fs.readFileSync(process.argv[1],'utf8'))(w);
const G=w.GymCore, cases=JSON.parse(process.argv[2]), warm=JSON.parse(process.argv[3]);
const out={target:[], warm:[], step:[], start:[]};
cases.forEach(c=>{G.setUnit(c[0]); const t=G.target(c[1],c[2],G.step(c[1]),c[3]||undefined);
  out.target.push({sets:t.map(s=>[s.w,s.r]), why:t.why});});
warm.forEach(c=>{G.setUnit(c[0]); out.warm.push(G.warmup(c[1],[{w:c[2],r:5}]).map(s=>[s.w,s.r]));});
['kg','lb'].forEach(u=>{G.setUnit(u); out.step.push(G.step('Bench Press (Barbell)'));
  out.start.push(G.newExercise('Zercher Squat').target[0].w);});
console.log(JSON.stringify(out));
"""
res = json.loads(subprocess.check_output(
    ["node", "-e", JS, str(SRC / "gymcore.js"), json.dumps(CASES), json.dumps(WARM)], text=True))


def with_unit(u, fn):
    tok = gym_api._set_unit(u)
    try:
        return fn()
    finally:
        gym_api._UNIT.reset(tok)


for i, (u, name, rows, ctx) in enumerate(CASES):
    py_sets = [dict(s, weight_kg=s["w"], reps=s["r"], set_type="normal") for s in rows]
    out, why = with_unit(u, lambda: gym_api._target(name, py_sets, gym_api._step(name), ctx))
    got = {"sets": [[s["w"], s["r"]] for s in out], "why": why}
    ok(got == res["target"][i], "target %s %s %r: py %r != js %r" % (u, name, ctx, got, res["target"][i]))
    if u == "lb":
        ok(" kg" not in why, "lb coach line says kg: %r" % why)
for i, (u, name, top) in enumerate(WARM):
    got = [[s["w"], s["r"]] for s in with_unit(u, lambda: gym_api._warmup(name, [{"w": top, "r": 5}]))]
    ok(got == res["warm"][i], "warmup %s %s %s: py %r != js %r" % (u, name, top, got, res["warm"][i]))
for k, u in enumerate(("kg", "lb")):
    ok(abs(with_unit(u, lambda: gym_api._step("x")) - res["step"][k]) < 1e-12, "step %s" % u)
    ok(with_unit(u, gym_api._start_w) == res["start"][k], "start weight %s" % u)

# the lb coach lands on whole 2.5 lb steps (shown to 0.1 lb)
for i, (u, name, rows, ctx) in enumerate(CASES):
    if u != "lb":
        continue
    for w, r in res["target"][i]["sets"]:
        shown = round(w / LB, 1)
        if w and abs(shown / 2.5 - round(shown / 2.5)) > 1e-6 and not any(abs(w - x["w"]) < 1e-9 for x in rows):
            ok(False, "lb target %s (%s lb) is off the 2.5 lb grid for %s" % (w, shown, name))
for i, (u, name, top) in enumerate(WARM):
    if u == "lb":
        for w, r in res["warm"][i]:
            shown = round(w / LB, 1)
            ok(abs(shown / 5 - round(shown / 5)) < 1e-6, "lb warm-up %s lb off the 5 lb grid (%s)" % (shown, name))

if fails:
    print(fails, "FAILED")
    sys.exit(1)
print("UNITS PARITY OK (%d targets, %d warm-ups)" % (len(CASES), len(WARM)))
