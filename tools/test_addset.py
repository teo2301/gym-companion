#!/usr/bin/env python3
"""Extra sets (op add_set / drop_set): the Python engine rules and the JS/Python op-sequence parity run.

    .overnight/venv/bin/python tools/test_addset.py   -> "ADDSET PY TESTS OK" or the failures

gym_api._apply must match gymcore.applyOp exactly. Pure engine only: `_apply` runs on `_live["session"]`
with build_plan stubbed, starting from an explicit exercise list, never finish/discard (no CSV is written).
60 random sequences (log, undo, add_set, drop_set, del_set, edit, select, rest_skip; solo and superset exercises,
including a timed hold) go to both engines and the state, targets included, must match.
"""
import json
import os
import random
import subprocess
import sys
from pathlib import Path

SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
sys.path.insert(0, str(SRC.parent.parent))       # gym_api.py lives next to static/
try:
    import flask  # noqa: F401
except ImportError:                              # the playwright venv has no flask: use the server's python
    if not os.environ.get("ADDSET_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, ADDSET_REEXEC="1")))
    raise

import gym_api  # noqa: E402

gym_api.build_plan = lambda: {"routines": [], "exercises": []}
fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


def ex(name, sets, ss="", rest=90, timed=False):
    tg = [{"w": 0, "r": 0, "sec": 40} if timed else {"w": 60, "r": 8} for _ in range(sets)]
    return {"name": name, "ss": ss, "rest": rest, "done": [], "warm_done": [], "target": tg,
            "best": {"e1rm": 75.0, "max_w": 60, "reps": {"60": 8}}}


def run(exs, ops):
    gym_api._live["session"] = None
    gym_api._apply({"op": "start", "id": "t", "routine": "T", "t": 1000, "exercises": json.loads(json.dumps(exs))})
    for op in ops:
        gym_api._apply(json.loads(json.dumps(dict({"t": 2000}, **op))))
    return gym_api._live["session"]


def pick(s):
    return {"current": s["current"], "rest_until": s["rest_until"],
            "exercises": [{"target": [{k: float(v) for k, v in x.items()} for x in e.get("target") or []],
                           "done": [{"w": float(x["w"]), "r": x["r"], "sec": x.get("sec"), "pr": x.get("pr")} for x in e["done"]]}
                          for e in s["exercises"]]}


# ---------------------------------------------------------------- rules (same cases as test_addset.js)
log = lambda i, w, r, t: {"op": "log", "ex": i, "w": w, "r": r, "t": t}
s = run([ex("Bench", 3), ex("Row", 3)], [log(0, 60, 8, 2000), log(0, 62.5, 8, 3000), log(0, 62.5, 7, 4000),
                                          {"op": "add_set", "ex": 0, "t": 5000}])
ok(len(s["exercises"][0]["target"]) == 4 and s["current"] == 0, "add_set: 4 planned, back on it")
ok(s["exercises"][0]["target"][3] == {"w": 62.5, "r": 7}, "add_set copies the last set done: %r" % s["exercises"][0]["target"][3])
ok(s["rest_until"] == 4000 + 90000, "add_set keeps the rest")
ok(len(run([ex("Bench", 2)], [log(0, 60, 8, 2000)] * 3 + [{"op": "add_set", "ex": 0}])["exercises"][0]["target"]) == 4,
   "logged past the plan counts first")
ok("target" not in run([{"name": "Treadmill", "cardio": True, "done": []}], [{"op": "add_set", "ex": 0}])["exercises"][0],
   "cardio: nothing")
ok(len(run([ex("Bench", 3)], [{"op": "add_set", "ex": 0}] * 30)["exercises"][0]["target"]) == 20, "cap at 20")
ok(len(run([ex("Bench", 1)], [{"op": "drop_set", "ex": 0}])["exercises"][0]["target"]) == 1, "drop_set: never below one")
s = run([ex("Bench", 3), ex("Row", 3)], [log(0, 60, 8, 2000), log(0, 60, 8, 3000), {"op": "drop_set", "ex": 0}])
ok(len(s["exercises"][0]["target"]) == 2 and s["current"] == 1, "drop_set completing the exercise moves on")
best = {"e1rm": 110, "max_w": 100, "reps": {}}
three = [log(0, 100, 5, 2000), log(0, 102.5, 5, 3000), log(0, 102.5, 4, 4000)]
got = [d["pr"] for d in run([dict(ex("Squat", 3), best=best)], three + [{"op": "del_set", "ex": 0, "i": 1}])["exercises"][0]["done"]]
want = [d["pr"] for d in run([dict(ex("Squat", 3), best=best)], [three[0], three[2]])["exercises"][0]["done"]]
ok(got == want, "del_set: PR flags as if the set was never logged: %r vs %r" % (got, want))

# ---------------------------------------------------------------- parity with gymcore.applyOp
NODE = r"""
const fs = require('fs'), path = require('path');
const win = {};
new Function('window', fs.readFileSync(path.join(process.env.GYM_SRC, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const seqs = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(seqs.map(q => {
  let st = G.applyOp({version: 0, session: null}, {op: 'start', sid: 't', routine: 'T', t: 1000, exercises: q.exercises});
  q.ops.forEach(op => { st = G.applyOp(st, Object.assign({t: 2000}, op)); });
  const s = st.session;
  return {current: s.current, rest_until: s.rest_until, exercises: s.exercises.map(e => ({
    target: (e.target || []).map(x => { const o = {}; Object.keys(x).forEach(k => { o[k] = x[k]; }); return o; }),
    done: e.done.map(x => ({w: x.w, r: x.r, sec: x.sec === undefined ? null : x.sec, pr: x.pr == null ? null : x.pr}))}))};
})));
"""
rng = random.Random(20261215)
seqs = []
for q in range(60):
    n = 2 + rng.randrange(3)
    exs = [ex("E%d" % i, 1 + rng.randrange(3), ss="A" if i < 2 and q % 3 == 0 else "", rest=rng.choice([60, 90]),
              timed=(i == n - 1 and q % 4 == 0)) for i in range(n)]
    ops, t = [], 2000
    for _ in range(8 + rng.randrange(10)):
        t += 1000
        i, r = rng.randrange(n), rng.random()
        if r < 0.45:
            ops.append({"op": "log", "ex": i, "w": rng.choice([50, 60, 62.5]), "r": rng.randrange(5, 11), "t": t})
        elif r < 0.65:
            ops.append({"op": "add_set", "ex": i, "t": t})
        elif r < 0.74:
            ops.append({"op": "drop_set", "ex": i, "t": t})
        elif r < 0.80:
            ops.append({"op": "del_set", "ex": i, "i": rng.randrange(4), "t": t})
        elif r < 0.84:
            ops.append({"op": "edit", "ex": i, "i": rng.randrange(4), "w": rng.choice([55, 70, 100]), "r": rng.randrange(3, 12), "t": t})
        elif r < 0.90:
            ops.append({"op": "undo", "ex": i, "t": t})
        elif r < 0.95:
            ops.append({"op": "select", "ex": i, "t": t})
        else:
            ops.append({"op": "rest_skip", "t": t})
    seqs.append({"exercises": exs, "ops": ops})

proc = subprocess.run(["node", "-e", NODE], input=json.dumps(seqs), capture_output=True, text=True,
                      env=dict(os.environ, GYM_SRC=str(SRC)))
if proc.returncode != 0:
    ok(False, "node failed: " + proc.stderr.strip()[-300:])
else:
    js = json.loads(proc.stdout)
    diffs = 0
    for q, one in enumerate(seqs):
        mine, theirs = pick(run(one["exercises"], one["ops"])), js[q]
        for e in theirs["exercises"]:
            e["target"] = [{k: float(v) for k, v in x.items()} for x in e["target"]]
            e["done"] = [dict(x, w=float(x["w"])) for x in e["done"]]
        if mine != theirs:
            diffs += 1
            if diffs <= 2:
                print("  sequence %d differs: %s\n    py %s\n    js %s" % (q, json.dumps(one["ops"]), json.dumps(mine), json.dumps(theirs)))
    ok(diffs == 0, "parity: %d of 60 sequences differ" % diffs)
    print("parity: 60 sequences (log/undo/add_set/drop_set/del_set/edit/select/rest_skip, supersets, timed) -> %d differences" % diffs)

print("ADDSET PY TESTS FAILED (%d)" % fails if fails else "ADDSET PY TESTS OK")
sys.exit(1 if fails else 0)
