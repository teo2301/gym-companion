#!/usr/bin/env python3
"""Smarter swap (phase X): gym_api matches gymcore.js for the ranked swap list and the start of a never-done
swapped-in exercise, in kg and lb; plus sanity checks on the estimates.

    python3 tools/test_swap.py   -> "SWAP PY TESTS OK" or the failures
"""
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
    if not os.environ.get("SWAP_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, SWAP_REEXEC="1")))
    raise

import gym_api  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


def eq(got, want, msg):
    ok(got == want, msg + "\n     got  " + repr(got) + "\n     want " + repr(want))


LB = 0.45359237
presets = json.loads((SRC / "exercises.json").read_text())["exercises"]
names = [p["name"] for p in presets if p.get("primary")]
NAMES = names[::max(1, len(names) // 30)][:30] + ["Hack Squat (Machine)", "Plank", "Treadmill", "My Odd Lift"]
DONE = ["Squat (Barbell)", "Leg Press (Machine)", "Bench Press (Barbell)", "Lat Pulldown (Cable)", "Plank", "Bicep Curl (Dumbbell)"]
RECENT = {"Leg Press (Machine)": True, "Bicep Curl (Dumbbell)": True}
DONE_BEFORE = [{"w": 1, "r": 1}]       # "last" non-empty: the lift has been done, so its plan is real
FROM = [  # the replaced exercise as the live workout holds it
    {"name": "Squat (Barbell)", "done": [{"w": 100, "r": 5, "t": 1}], "target": [{"w": 100, "r": 5}] * 3, "last": DONE_BEFORE},
    {"name": "Bench Press (Barbell)", "done": [], "target": [{"w": 80, "r": 8}] * 3, "last": DONE_BEFORE},
    {"name": "Hack Squat (Machine)", "done": [], "target": [{"w": 120, "r": 10}] * 3, "last": DONE_BEFORE},
    {"name": "Lat Pulldown (Cable)", "done": [{"w": 60, "r": 10, "t": 1}, {"w": 65, "r": 8, "t": 2}], "target": [{"w": 60, "r": 10}] * 3, "last": DONE_BEFORE},
    {"name": "Bicep Curl (Dumbbell)", "done": [], "target": [{"w": 14, "r": 10}] * 3, "last": DONE_BEFORE},
    {"name": "Pull Up", "done": [], "target": [{"w": 0, "r": 8}] * 3, "last": DONE_BEFORE},
    # starting level only (never logged): its best at today's planned reps, not the 20 kg x 10 placeholder
    {"name": "Squat (Barbell)", "done": [], "target": [{"w": 20, "r": 10}] * 3, "last": [], "best": {"e1rm": 116.7, "w": 100, "r": 5}},
    # never done, no best: nothing to scale from, the plain start stays
    {"name": "Deadlift (Barbell)", "done": [], "target": [{"w": 20, "r": 10}] * 3, "last": [], "best": {"e1rm": 0}},
]
TO = ["Leg Press (Machine)", "Bulgarian Split Squat (Dumbbell)", "Leg Extension (Machine)", "Bench Press (Dumbbell)",
      "Chest Press (Machine)", "Push Up", "Seated Row (Cable)", "Hammer Curl (Dumbbell)", "Preacher Curl (Barbell)", "Plank"]
CASES = [(u, f, to) for u in ("kg", "lb") for f in FROM for to in TO]

JS = r"""
const fs=require('fs'); const w={};
new Function('window', fs.readFileSync(process.argv[1],'utf8'))(w);
const G=w.GymCore; G.setPresets(JSON.parse(fs.readFileSync(process.argv[2],'utf8')).exercises);
const a=JSON.parse(process.argv[3]);
const alt=a.names.map(n=>G.alternatives(n, a.done, [], {recent: a.recent}));
const st=a.cases.map(c=>{G.setUnit(c[0]); const info=G.newExercise(c[2]); info.warmup=[];   // as gym_api._new_ex_plain (no warm-ups on a plain new exercise)
  const o=G.swapStart(c[1], info, []); return {t:o.target, why:o.why, wu:o.warmup};});
console.log(JSON.stringify({alt, st}));
"""
res = json.loads(subprocess.check_output(["node", "-e", JS, str(SRC / "gymcore.js"), str(SRC / "exercises.json"),
                                          json.dumps({"names": NAMES, "done": DONE, "recent": RECENT, "cases": CASES})], text=True))

for i, n in enumerate(NAMES):
    eq(gym_api._alternatives(n, DONE, custom={}, recent=RECENT), res["alt"][i], "alternatives(%s)" % n)

for i, (u, f, to) in enumerate(CASES):
    tok = gym_api._set_unit(u)
    try:
        info = gym_api._new_ex_plain(to) if not gym_api.gm.is_cardio(to) else gym_api._new_ex(to)
        info["note"] = ""
        o = gym_api._swap_start(json.loads(json.dumps(f)), info, custom={})
    finally:
        gym_api._UNIT.reset(tok)
    got = {"t": o["target"], "why": o["why"], "wu": o["warmup"]}
    eq(got, res["st"][i], "swapStart %s %s -> %s" % (u, f["name"], to))

# sanity: the estimates are sensible and the ranking puts the same main muscle first
def start(f, d, t, to, last=DONE_BEFORE, best=None):
    return gym_api._swap_start({"name": f, "done": d, "target": t, "last": last, "best": best or {}},
                               gym_api._new_ex_plain(to), custom={})["target"][0]

sq = [{"w": 100, "r": 5}] * 3
eq(start("Squat (Barbell)", [], sq, "Leg Press (Machine)"), {"w": 81.0, "r": 5}, "squat 100x5 -> leg press")
eq(start("Squat (Barbell)", [], sq, "Bulgarian Split Squat (Dumbbell)"), {"w": 18.0, "r": 5}, "squat -> BSS, per dumbbell")
lx = start("Squat (Barbell)", [], sq, "Leg Extension (Machine)")["w"]
ok(20 <= lx <= 50, "squat 100 -> leg extension between 20 and 50 kg, got %s" % lx)
eq(start("Bench Press (Barbell)", [], [{"w": 80, "r": 8}] * 3, "Push Up")["w"], 0, "bodyweight swap: no added weight")
eq(start("Squat (Barbell)", [], [{"w": 20, "r": 10}] * 3, "Leg Press (Machine)", last=[], best={"e1rm": 116.7, "w": 100, "r": 5}),
   {"w": 71.0, "r": 10}, "starting level only: squat best 100x5 -> leg press at the planned 10 reps")
eq(start("Deadlift (Barbell)", [], [{"w": 20, "r": 10}] * 3, "Romanian Deadlift (Barbell)", last=[]),
   gym_api._new_ex_plain("Romanian Deadlift (Barbell)")["target"][0], "never done, no best: the plain start stays")
eq(start("Pull Up", [], [{"w": 0, "r": 8}] * 3, "Lat Pulldown (Cable)"), gym_api._new_ex_plain("Lat Pulldown (Cable)")["target"][0],
   "from a bodyweight lift there is nothing to scale: the plain start stays")
alt = gym_api._alternatives("Hack Squat (Machine)", DONE, custom={}, recent=RECENT)
ok(alt[:2] == ["Leg Press (Machine)", "Squat (Barbell)"], "hack squat: recent leg press, then squat first: %r" % alt[:4])
ok("Plank" not in alt and "Treadmill" not in alt, "no holds or cardio offered for a strength lift")
ok(all(gym_api.gm.is_cardio(n) for n in gym_api._alternatives("Treadmill", DONE, custom={})), "cardio only for cardio")

# the op: both engines put the estimate on a never-done swap target and remember what it replaced
PLAN_EX = [gym_api._new_ex_plain("Leg Press (Machine)")]
PLAN_EX[0]["note"] = ""
OPS = [{"op": "log", "ex": 0, "w": 100, "r": 5, "t": 2000}, {"op": "swap", "ex": 0, "name": "Leg Press (Machine)", "t": 2100},
       {"op": "swap", "ex": 1, "name": "Hack Squat (Machine)", "t": 2200}]
START = [{"name": "Squat (Barbell)", "done": [], "warm_done": [], "target": [{"w": 100, "r": 5}] * 3, "rest": 120}]
gym_api.build_plan = lambda: {"routines": [], "exercises": json.loads(json.dumps(PLAN_EX))}
gym_api._live["session"] = None
gym_api._apply({"op": "start", "id": "s", "routine": "Legs", "t": 1000, "exercises": json.loads(json.dumps(START))})
for o in OPS:
    gym_api._apply(json.loads(json.dumps(o)))
py = [[e["name"], e.get("swapped_from"), e["target"][0]] for e in gym_api._live["session"]["exercises"]]
JS2 = r"""
const fs=require('fs'); const w={};
new Function('window', fs.readFileSync(process.argv[1],'utf8'))(w);
const G=w.GymCore; G.setPresets(JSON.parse(fs.readFileSync(process.argv[2],'utf8')).exercises);
const a=JSON.parse(process.argv[3]); let st={version:0,session:null};
const ctx={plan:{routines:[],exercises:a.plan}, custom:[]};
st=G.applyOp(st,{op:'start',id:'s',routine:'Legs',t:1000,exercises:a.start},ctx);
a.ops.forEach(o=>{st=G.applyOp(st,o,ctx);});
console.log(JSON.stringify(st.session.exercises.map(e=>[e.name, e.swapped_from, e.target[0]])));
"""
js = json.loads(subprocess.check_output(["node", "-e", JS2, str(SRC / "gymcore.js"), str(SRC / "exercises.json"),
                                         json.dumps({"plan": PLAN_EX, "start": START, "ops": OPS})], text=True))
eq(py, js, "swap op: same exercises, estimate and swapped_from in both engines")
eq([x[:2] for x in py], [["Squat (Barbell)", None], ["Hack Squat (Machine)", "Squat (Barbell)"]],
   "a second swap replaces the first in place and still points at the original")

if fails:
    print(fails, "FAILED")
    sys.exit(1)
print("SWAP PY TESTS OK (%d lists, %d starts)" % (len(NAMES), len(CASES)))
