#!/usr/bin/env python3
"""Supersets (phase G): the Python engine rules and the JS/Python op-sequence parity run.

    .overnight/venv/bin/python tools/test_superset.py   -> "SUPERSET PY TESTS OK" or the failures

The rule is the same in gymcore.applyOp and gym_api._apply: after a set on exercise i in group g, the next
group member with a set left in this round becomes current with NO rest; after the last station the group's
rest (the longest rest of its members) starts and current goes to the first member with sets left; when the
whole group is done the old "next unfinished exercise" search runs. Solo exercises are untouched.
Pure functions only: `_apply` runs on `_live["session"]` with build_plan stubbed, and nothing writes a CSV
or JSON file (start with an explicit exercise list, no finish/discard). 40 random op sequences (mixed
groups/solo, log, undo, rest_skip, rest_add, select) are applied here and by node; the state must match.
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

sys.path.insert(0, str(OVERNIGHT))
try:
    import flask  # noqa: F401
except ImportError:                                # the playwright venv has no flask: use the server's python
    if not os.environ.get("SUPERSET_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, SUPERSET_REEXEC="1")))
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


# start must not read the real plan/CSV: these tests only exercise the engine
REAL_BUILD_PLAN = gym_api.build_plan
gym_api.build_plan = lambda: {"routines": [], "exercises": []}


def ex(name, ss, sets, rest):
    return {"name": name, "ss": ss, "done": [], "warm_done": [],
            "target": [{"w": 50, "r": 8} for _ in range(sets)], "rest": rest}


def seq_state(exs, ops, t0=1000):
    gym_api._live["session"] = None
    gym_api._apply({"op": "start", "id": "test", "routine": "Test", "t": t0, "exercises": json.loads(json.dumps(exs))})
    for op in ops:
        gym_api._apply(json.loads(json.dumps(op)))
    return gym_api._live["session"]


def pick(s):
    return {"current": s["current"], "rest_until": s["rest_until"], "rest_total": s["rest_total"],
            "exercises": [{"name": e["name"], "ss": e.get("ss", ""),
                           "done": [{"w": x["w"], "r": x["r"], "pr": x.get("pr")} for x in e["done"]]}
                          for e in s["exercises"]]}


def no_ss(po):
    for e in po["exercises"]:
        e.pop("ss", None)
    return po


def log(i, t):
    return {"op": "log", "ex": i, "w": 50, "r": 8, "t": t}


def at(s, current, rest, total, msg):
    eq([s["current"], s["rest_until"], s["rest_total"]], [current, rest, total], msg)


# ---------------------------------------------------------------- 1. solo is untouched
s = seq_state([ex("Solo", "", 2, 100)], [log(0, 2000), log(0, 3000)])
at(s, 0, 3000 + 100000, 100, "solo: a rest still starts after every set")
s = seq_state([ex("A", "", 1, 90), ex("B", "", 2, 90)], [log(0, 2000)])
at(s, 1, 2000 + 90000, 90, "solo: finishing a target moves to the next unfinished exercise")

# ---------------------------------------------------------------- 2. the superset rule
exs = [ex("A", "A", 2, 90), ex("B", "A", 2, 120), ex("C", "A", 2, 150)]
at(seq_state(exs, [log(0, 2000)]), 1, None, 0, "superset: A1 -> B with no rest")
at(seq_state(exs, [log(0, 2000), log(1, 3000)]), 2, None, 0, "superset: B1 -> C with no rest")
s3 = seq_state(exs, [log(0, 2000), log(1, 3000), log(2, 4000)])
at(s3, 0, 4000 + 150000, 150, "superset: the round is done -> the longest rest, back to A")
eq([len(e["done"]) for e in s3["exercises"]], [1, 1, 1], "superset: one set each in the round")
at(seq_state(exs, [log(0, 2000), log(1, 3000), log(2, 4000), log(0, 5000)]), 1, None, 0,
   "superset: the second round starts at A and hands off to B again")

# unequal set counts: after B's 2nd set A has nothing left, so B gets a rest before its 3rd
exs = [ex("A", "A", 2, 90), ex("B", "A", 3, 120)]
s = seq_state(exs, [log(0, 2000), log(1, 3000), log(0, 4000), log(1, 5000)])
at(s, 1, 5000 + 120000, 120, "unequal: back on B with the group rest")
eq([len(e["done"]) for e in s["exercises"]], [2, 2], "unequal: A done, B still going")
s = seq_state(exs, [log(0, 2000), log(1, 3000), log(0, 4000), log(1, 5000), log(1, 6000)])
at(s, 1, 6000 + 120000, 120, "unequal: the group is done, nothing else to move to")

# the whole group done -> the old next-unfinished search
s = seq_state([ex("A", "A", 1, 90), ex("B", "A", 1, 120), ex("Solo", "", 2, 90)], [log(0, 2000), log(1, 3000)])
at(s, 2, 3000 + 120000, 120, "group done: the group rest starts and the next exercise is chosen")

# a letter on one exercise is solo (a half-removed group)
solo = no_ss(pick(seq_state([ex("A", "", 2, 90), ex("B", "", 3, 90)], [log(0, 2000), log(0, 3000)])))
lone = no_ss(pick(seq_state([ex("A", "A", 2, 90), ex("B", "", 3, 90)], [log(0, 2000), log(0, 3000)])))
eq(lone, solo, "group of one: identical to the same exercise without a letter")

# undo / select
exs = [ex("A", "A", 2, 90), ex("B", "A", 2, 120)]
at(seq_state(exs, [log(0, 2000), {"op": "undo", "ex": 1, "t": 3000}]), 1, None, 0, "undo: clears the rest, keeps the station")
eq(len(seq_state(exs, [log(0, 2000), {"op": "undo", "ex": 1, "t": 3000}])["exercises"][1]["done"]), 0, "undo: the set is gone")
at(seq_state(exs, [{"op": "select", "ex": 1, "t": 2000}, log(1, 3000)]), 0, None, 0,
   "select: B was the first station of the round, so A is still due")

# ---------------------------------------------------------------- 3. ids + routine normalising
exs = [ex("A", "A", 1, 90), ex("B", "A", 1, 90), ex("Solo", "", 1, 90), ex("C", "B", 1, 90), ex("D", "B", 1, 90)]
eq(gym_api._superset_ids(exs), {"A": "0", "B": "1"}, "csv ids: group numbers in order of first appearance")
eq(gym_api._superset_ids([ex("A", "A", 1, 90), ex("Solo", "", 1, 90)]), {}, "csv ids: a lone letter writes no id")
eq(gym_api._routine_items(["Curl", {"name": "Bench", "ss": "a"}, {"name": "Row", "ss": "ZZ"}, None]),
   [{"name": "Curl", "ss": ""}, {"name": "Bench", "ss": "A"}, {"name": "Row", "ss": "Z"}], "routine: names and {name, ss}")
eq(gym_api._ss_map([{"name": "A", "ss": "a"}, {"name": "B"}, {"name": "", "ss": "C"}]), {"A": "A"}, "edit payload: {name: letter}")

# plan: the group letter reaches the routine (build_plan is stubbed, so use the item path only)
old = gym_api._jload
gym_api._jload = lambda path, default: ({"templates": {"Push": ["Curl", {"name": "Bench", "ss": "A"}, {"name": "Row", "ss": "A"}]},
                                          "hidden": []} if path == gym_api.ROUTINES_FILE else old(path, default))
plan = REAL_BUILD_PLAN()
gym_api._jload = old
eq([e.get("ss", "") for e in plan["routines"][0]["exercises"]], ["", "A", "A"], "plan: the group letter reaches the routine")

# ---------------------------------------------------------------- 4. edit path keeps the ids
new_sets = [("A", [(50.0, 8, "normal", None)]), ("B", [(40.0, 10, "normal", None)]), ("Solo", [(20.0, 5, "normal", None)])]
rows = gym_api._set_rows("T", "1 Jan 2026, 10:00", "1 Jan 2026, 11:00", "", new_sets, {"A": "A", "B": "A"})
eq([r["superset_id"] for r in rows], ["0", "0", ""], "edit: the group gets one id, the solo row none")
back = gym_api._workout_json("rt", "companion", rows)
eq([e.get("ss", "") for e in back["exercises"]], ["A", "A", ""], "edit: the importer reads the letter back")

# ---------------------------------------------------------------- 5. real data
NODE = r"""
const fs = require('fs'), path = require('path');
const win = {};
new Function('window', fs.readFileSync(path.join(process.env.GYM_SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
function pick(s) {
  return {current: s.current, rest_until: s.rest_until, rest_total: s.rest_total,
    exercises: s.exercises.map(e => ({name: e.name, ss: e.ss || '',
      done: e.done.map(x => ({w: x.w, r: x.r, pr: x.pr || null}))}))};
}
if (data.mode === 'ops') {
  const out = data.seqs.map(q => {
    let st = G.applyOp({version: 0, session: null}, {op: 'start', sid: 'test', routine: 'Test', t: 1000, exercises: q.exercises});
    q.ops.forEach(op => { st = G.applyOp(st, op); });
    return pick(st.session);
  });
  process.stdout.write(JSON.stringify({ops: out}));
} else {
  process.stdout.write(JSON.stringify({ops: []}));
}
"""


def node(payload):
    proc = subprocess.run(["node", "-e", NODE], input=json.dumps(payload), capture_output=True, text=True,
                          env=dict(os.environ, GYM_SRC=str(SRC)))
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-1:]
        ok(False, "node failed: " + (tail[0] if tail else "no output"))
        return None
    return json.loads(proc.stdout)


# 40 op sequences: the same JSON goes to both engines, the state must match exactly
rng = random.Random(20261211)
seqs = []
for q in range(40):
    n = 3 + rng.randrange(3)
    letters = [""] * n
    for letter in ("A", "B"):
        if rng.random() < 0.8:
            for i in rng.sample(range(n), rng.randrange(2, min(3, n) + 1)):
                letters[i] = letter
    if "" not in letters and len(set(letters)) == 1:      # keep a solo exercise in the mix
        letters[rng.randrange(n)] = ""
    exs = [ex("E%d" % i, letters[i], 1 + rng.randrange(4), rng.choice([60, 90, 120])) for i in range(n)]
    ops, t = [], 2000
    for _ in range(6 + rng.randrange(8)):
        t += 1000
        r, i = rng.random(), rng.randrange(n)
        if r < 0.62:
            ops.append(log(i, t))
        elif r < 0.78:
            ops.append({"op": "undo", "ex": i, "t": t})
        elif r < 0.90:
            ops.append({"op": "rest_skip", "t": t})
        else:
            ops.append({"op": "rest_add", "secs": 30, "t": t})
    seqs.append({"exercises": exs, "ops": ops})

js = node({"mode": "ops", "seqs": seqs})
if js is not None:
    diffs = 0
    for q, one in enumerate(seqs):
        mine = pick(seq_state(one["exercises"], one["ops"]))
        if mine != js["ops"][q]:
            diffs += 1
            if diffs <= 2:
                print("  sequence %d differs: %s\n    py %s\n    js %s"
                      % (q, json.dumps(one["ops"]), json.dumps(mine), json.dumps(js["ops"][q])))
    eq(diffs, 0, "parity: 40 random op sequences give identical state JSON in JS and Python")
    print("parity: 40 sequences (mixed groups/solo, log/undo/rest_skip/rest_add/select) -> 0 differences")

if not CSV.exists():
    ok(False, "missing " + str(CSV))
else:
    with open(CSV, newline="") as f:
        rows_in = [r for r in csv.DictReader(f) if (r.get("start_time") or "").strip()]
    groups = {}
    for r in rows_in:
        groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)
    workouts = [gym_api._workout_json("real|%s|%s" % (t, s), "hevy", rs) for (t, s), rs in groups.items()]
    marked = [w for w in workouts if any(e.get("ss") for e in w["exercises"])]
    eq(len(marked), 1, "real data: the one Hevy superset comes back as a group")
    if marked:
        eq([e["ss"] for e in marked[0]["exercises"] if e.get("ss")], ["A", "A"], "real data: both members share group A")
        eq([e["name"] for e in marked[0]["exercises"] if e.get("ss")],
           ["Butterfly (Pec Deck)", "Rear Delt Reverse Fly (Machine)"], "real data: the right two exercises")
        # the edit path writes the id back and reads it again
        sets = [(e["name"], [(x["w"], x["r"], x["type"], None) for x in e["sets"]]) for e in marked[0]["exercises"]]
        again = gym_api._set_rows(marked[0]["title"], "1 Jan 2026, 10:00", "1 Jan 2026, 11:00", "", sets,
                                  {e["name"]: e["ss"] for e in marked[0]["exercises"] if e.get("ss")})
        eq(sorted({r["superset_id"] for r in again if r["superset_id"]}), ["0"], "real data: the edit writes id 0")
        eq([e.get("ss", "") for e in gym_api._workout_json("rt", "companion", again)["exercises"]],
           [e.get("ss", "") for e in marked[0]["exercises"]], "real data: the letters survive a rewrite")
    print("real data: %d workouts, %d with a superset (ids only; no other column changes)"
          % (len(workouts), len(marked)))

print("SUPERSET PY TESTS FAILED (%d)" % fails if fails else "SUPERSET PY TESTS OK")
sys.exit(1 if fails else 0)
