#!/usr/bin/env python3
"""Python side of the load context (phase V): gym_api._target matches GymCore.target for the
gap / back-to-back scaling, so the phone and the server plan the same lighter start."""
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
OVERNIGHT = SRC.parent.parent

sys.path.insert(0, str(Path.home() / "projects/dashboards/personal-dashboards"))
sys.path.insert(0, str(OVERNIGHT))

try:
    import flask  # noqa: F401
except ImportError:
    if not os.environ.get("LOADCHECK_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, LOADCHECK_REEXEC="1")))
    raise

import gym_api  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


CASES = [
    ("Bench Press (Barbell)", [{"w": 60, "r": 8}, {"w": 60, "r": 8}, {"w": 60, "r": 8}], 0.5, None),
    ("Bench Press (Barbell)", [{"w": 60, "r": 8}, {"w": 60, "r": 8}, {"w": 60, "r": 8}], 0.5, {"gapDays": 50}),
    ("Bench Press (Barbell)", [{"w": 60, "r": 8}, {"w": 60, "r": 8}, {"w": 60, "r": 8}], 0.5, {"gapDays": 1}),
    ("Bench Press (Barbell)", [{"w": 60, "r": 8}, {"w": 60, "r": 8}, {"w": 60, "r": 8}], 0.5, {"gapDays": 5}),
    ("Deadlift (Barbell)", [{"w": 100, "r": 3}, {"w": 100, "r": 3}, {"w": 100, "r": 3}], 0.5, {"gapDays": 70}),
    ("Lateral Raise (Dumbbell)", [{"w": 10, "r": 12}, {"w": 10, "r": 12}], 0.5, {"gapDays": 0}),
]
JS = r"""
const fs=require('fs'); const p=process.argv[1]; const w={};
new Function('window',fs.readFileSync(p,'utf8'))(w);
const cases=JSON.parse(process.argv[2]);
console.log(JSON.stringify(cases.map(c=>{const t=w.GymCore.target(c[0],c[1],c[2],c[3]||undefined);
  return {sets:t.map(s=>[s.w,s.r,s.sec]), why:t.why};})));
"""
js_out = subprocess.check_output(["node", "-e", JS, str(SRC / "gymcore.js"), json.dumps(CASES)], text=True)
js_res = json.loads(js_out)
for i, (name, sets, step, ctx) in enumerate(CASES):
    py_sets = [dict(s, weight_kg=s["w"], reps=s["r"], set_type="normal") for s in sets]
    out, why = gym_api._target(name, py_sets, step, ctx)
    got = {"sets": [[s["w"], s["r"], s.get("sec")] for s in out], "why": why}
    ok(got == js_res[i], "case %d %s %s: py %r != js %r" % (i, name, ctx, got, js_res[i]))

if fails:
    print(fails, "FAILED")
    sys.exit(1)
print("LOADCHECK PY TESTS OK")
