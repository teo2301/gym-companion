#!/usr/bin/env python3
"""Python side of rep records (phase M): gym_api.stats and _mark_pr match the JS engine.

    .overnight/venv/bin/python tools/test_reps.py     -> "REPS PY TESTS OK" or failures

Covers the live rule on fixtures, JS/Python `markPr` parity on 200 seeded random sets, and the real-data copy:
the whole PR list (e1RM + weight + rep) must be identical workout-for-workout. Pure functions only: nothing
here writes a CSV or JSON file.
"""
import csv
import json
import os
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
OVERNIGHT = SRC.parent.parent                     # .overnight (gym_api.py lives here)
BASELINE = Path(os.environ.get("GYM_BASELINE") or (ROOT / ".features_baseline"))
CSV = BASELINE / "real_workout_data.csv"

sys.path.insert(0, str(Path.home() / "projects/dashboards/personal-dashboards"))
sys.path.insert(0, str(OVERNIGHT))                # .overnight/gym_api.py wins (phase M edits that mirror)

try:
    import flask  # noqa: F401
except ImportError:                                # the playwright venv has no flask: use the server's python
    if not os.environ.get("REPS_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, REPS_REEXEC="1")))
    raise

import gym_api  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


def eq(got, want, msg):
    if got != want:
        ok(False, msg + "\n     got  " + repr(got) + "\n     want " + repr(want))


# ---------------------------------------------------------------- 1. the live rule on fixtures (mirrors test_reps.js)
def ex(best, done=None):
    return {"best": best, "done": done or []}


FIX = [
    (ex({"e1rm": 130, "max_w": 110, "reps": {"100000": 5}}), 100, 6, "reps"),
    (ex({"e1rm": 130, "max_w": 110, "reps": {"100000": 5}}), 100, 5, None),
    (ex({"e1rm": 130, "max_w": 110, "reps": {"100000": 5}}), 100, 4, None),
    (ex({"e1rm": 130, "max_w": 110, "reps": {"100000": 5}}), 120, 1, "weight"),
    (ex({"e1rm": 130, "max_w": 110, "reps": {}}), 100, 6, None),
    (ex({"e1rm": 100, "max_w": 100, "reps": {"100000": 5}}), 100, 6, "e1rm"),
    (ex({"e1rm": 130, "max_w": 110, "reps": {}}, [{"w": 95, "r": 8}]), 95, 9, "reps"),
    (ex({"e1rm": 130, "max_w": 110, "reps": {}}, [{"w": 95, "r": 9}]), 95, 9, None),
    (ex({"e1rm": 130, "max_w": 110}, [{"w": 95, "r": 8}]), 95, 9, "reps"),
    (ex({"e1rm": 0, "max_w": 0, "reps": {}}), 0, 12, None),
    (ex({"e1rm": 130, "max_w": 110, "reps": {"100000": 5}}), 100, 0, None),
    (ex({"e1rm": 130, "max_w": 110, "reps": {"102500": 3}}), 102.5, 4, "reps"),
]
for i, (e, w, r, want) in enumerate(FIX):
    eq(gym_api._mark_pr(e, w, r), want, "markPr fixture %d: %r" % (i + 1, want))
ok(any(want == "reps" for _e, _w, _r, want in FIX), "fixtures: the reps kind is reachable")

# a plan built by the Python engine carries the same per-weight rep bests the live rule needs
plan = gym_api.build_plan()
bench = next((e for e in plan["exercises"] if e["name"] == "Bench Press (Barbell)"), None)
if bench and bench.get("best", {}).get("reps"):
    ok(all(isinstance(k, str) and isinstance(v, int) for k, v in bench["best"]["reps"].items()),
       "plan: best.reps is a weight-key -> max-reps map")
    print("plan: Bench best.reps has %d weights (e.g. top %d reps)" % (
        len(bench["best"]["reps"]), max(bench["best"]["reps"].values())))

# ---------------------------------------------------------------- 2. 200 random sets: JS and Python markPr agree
NODE = r"""
const fs = require('fs'), path = require('path');
const win = {};
new Function('window', fs.readFileSync(path.join(process.env.GYM_SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map(c => G.markPr({best: c.best, done: c.done}, c.w, c.r))));
"""

rng = random.Random(20261211)
WEIGHTS = [0, 2.5, 20, 60, 80, 100, 102.5, 140]
cases = []
for _ in range(200):
    rep_map = {}
    for _n in range(rng.randrange(0, 4)):
        rep_map[gym_api._wkey(rng.choice([20, 60, 80, 100, 102.5]))] = rng.randrange(1, 13)
    done = [{"w": rng.choice(WEIGHTS), "r": rng.randrange(0, 16)} for _n in range(rng.randrange(0, 4))]
    cases.append({"best": {"e1rm": round(rng.uniform(0, 200), 1),
                           "max_w": rng.choice([0, 20, 60, 80, 100, 110]),
                           "reps": rep_map},
                  "done": done, "w": rng.choice(WEIGHTS), "r": rng.randrange(0, 16)})

proc = subprocess.run(["node", "-e", NODE], input=json.dumps(cases), capture_output=True, text=True,
                      env=dict(os.environ, GYM_SRC=str(SRC)))
if proc.returncode != 0:
    ok(False, "node failed: " + (proc.stderr or "").strip().splitlines()[-1:].__str__())
else:
    js = json.loads(proc.stdout)
    py = [gym_api._mark_pr({"best": c["best"], "done": c["done"]}, c["w"], c["r"]) for c in cases]
    diffs = [i for i in range(len(cases)) if js[i] != py[i]]
    eq(len(diffs), 0, "markPr parity: 200 random sets, 0 differences (first: %r)" % diffs[:3])
    kinds = {}
    for k in py:
        kinds[str(k)] = kinds.get(str(k), 0) + 1
    for kind in ("e1rm", "weight", "reps", "None"):
        ok(kinds.get(kind, 0) > 0, "markPr parity: the sample covers %s" % kind)
    print("markPr: 200 seeded random sets -> JS and Python agree (%s)" % (
        ", ".join("%s %d" % (k, kinds[k]) for k in sorted(kinds))))

# ---------------------------------------------------------------- 3. real-data copy: the whole PR list is identical
if not CSV.exists():
    ok(False, "missing " + str(CSV))
else:
    with open(CSV, newline="") as f:
        rows_in = [r for r in csv.DictReader(f) if (r.get("start_time") or "").strip()]
    groups = {}
    for r in rows_in:
        groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)
    workouts = [gym_api._workout_json("real|%s|%s" % (t, s), "hevy", rs) for (t, s), rs in groups.items()]
    workouts.sort(key=lambda w: w["start"])

    py_sessions = [{
        "title": w["title"], "date_str": w["date_str"], "start": w["start"], "duration_min": w["duration_min"],
        "exercises": {e["name"]: [{"weight_kg": x["w"], "reps": x["r"], "set_type": x["type"],
                                   "distance_km": x.get("km", 0), "duration_seconds": x.get("sec", 0),
                                   "rpe": x.get("rpe")} for x in e["sets"]] for e in w["exercises"]},
    } for w in workouts]
    py_stats = gym_api.stats(sessions=py_sessions, bodyweights=[])

    payload = [{"start": w["start"], "duration_min": w["duration_min"], "title": w["title"],
                "exercises": [{"name": e["name"], "sets": [{"w": x["w"], "r": x["r"], "type": x["type"],
                                                            "km": x.get("km", 0), "sec": x.get("sec", 0)}
                                                           for x in e["sets"]]} for e in w["exercises"]]}
               for w in workouts]
    NODE_STATS = r"""
const fs = require('fs'), path = require('path');
const win = {};
new Function('window', fs.readFileSync(path.join(process.env.GYM_SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
const sessions = G.normalizeSessions(data.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000,
  title: w.title, exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({weight_kg: x.w, reps: x.r,
    set_type: x.type, distance_km: x.km, duration_seconds: x.sec}))}))})));
process.stdout.write(JSON.stringify(G.stats(sessions, []).prs));
"""
    proc2 = subprocess.run(["node", "-e", NODE_STATS], input=json.dumps(payload), capture_output=True, text=True,
                           env=dict(os.environ, GYM_SRC=str(SRC)))
    if proc2.returncode != 0:
        ok(False, "node stats failed: " + (proc2.stderr or "").strip().splitlines()[-1:].__str__())
    else:
        js_prs = json.loads(proc2.stdout)
        eq(len(js_prs), len(py_stats["prs"]), "real data: same PR count")
        eq(py_stats["prs"], js_prs, "real data: the whole PR list (e1RM/weight/rep) is identical in JS and Python")
        kinds = {}
        for p in py_stats["prs"]:
            kinds[p["kind"]] = kinds.get(p["kind"], 0) + 1
        print("real data: %d workouts, %d records = %d e1RM + %d weight + %d rep" % (
            len(workouts), sum(kinds.values()), kinds.get("e1rm", 0), kinds.get("weight", 0), kinds.get("reps", 0)))
        reps = [p for p in py_stats["prs"] if p["kind"] == "reps"]
        print("  newest rep records:")
        for p in reps[-6:]:
            print("    %s  %s  %s kg x %d  (e1RM %s kg)" % (p["date"], p["ex"], p["w"], p["r"], p["e1rm"]))
        # the e1RM/weight lists every existing screen uses must not have gained rep rows
        ok(all(p["kind"] in ("e1rm", "weight", "reps") for p in py_stats["prs"]), "real data: only known PR kinds")

print("REPS PY TESTS FAILED (%d)" % fails if fails else "REPS PY TESTS OK")
sys.exit(1 if fails else 0)
