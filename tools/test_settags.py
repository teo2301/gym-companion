#!/usr/bin/env python3
"""Python side of set tags (phase B): gym_api.py keeps the same six set_type values as the app.

    .overnight/venv/bin/python tools/test_settags.py      -> "SETTAGS PY TESTS OK" or failures

Covers the tag mapping (unknown -> normal, Hevy's "dropset" -> drop), the edit path
(_clean_sets -> _set_rows -> _workout_json) and the read path, then compares the work-set types of the
real-data copy, workout by workout, with the JS engine (gymcore.normalizeSession): 0 differences.
Pure functions only: nothing here writes a CSV or JSON file.
"""
import csv
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
OVERNIGHT = SRC.parent.parent                     # .overnight (gym_api.py lives here)
BASELINE = Path(os.environ.get("GYM_BASELINE") or (ROOT / ".features_baseline"))
CSV = BASELINE / "real_workout_data.csv"

sys.path.insert(0, str(Path.home() / "projects/dashboards/personal-dashboards"))
sys.path.insert(0, str(OVERNIGHT))                # .overnight/gym_api.py wins (phase B edits that mirror)

try:
    import flask  # noqa: F401
except ImportError:                                # the playwright venv has no flask: use the server's python
    if not os.environ.get("SETTAGS_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, SETTAGS_REEXEC="1")))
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


def sorted_map(m):
    return " ".join("%s=%s" % (k, m[k]) for k in sorted(m))


# ---------------------------------------------------------------- 1. the tag vocabulary
eq(list(gym_api.SET_TAGS), ["normal", "warmup", "failure", "restpause", "backoff", "drop"], "tags: six values")
eq(sorted(gym_api.SET_TAG), ["backoff", "drop", "failure", "restpause", "warmup"], "tags: five chips")

MAP = [
    (None, "normal"), ("", "normal"), ("normal", "normal"), ("NORMAL", "normal"), (" normal ", "normal"),
    ("warmup", "warmup"), ("Warm-up", "warmup"), ("warm_up", "warmup"),
    ("failure", "failure"), ("Failure", "failure"),
    ("restpause", "restpause"), ("rest-pause", "restpause"), ("rest pause", "restpause"),
    ("backoff", "backoff"), ("back-off", "backoff"), ("back off", "backoff"),
    ("drop", "drop"), ("dropset", "drop"), ("Drop Set", "drop"), ("dropset ", "drop"),
    ("cardio", "normal"), ("assisted", "normal"), ("0", "normal"), ("???", "normal"),
]
for value, want in MAP:
    eq(gym_api._set_tag(value), want, "tag mapping: %r -> %s" % (value, want))

# ---------------------------------------------------------------- 2. edit path keeps every tag
EDITED = [{"name": "Bench Press (Barbell)", "sets": [
    {"w": 60, "r": 12, "type": "warmup"},
    {"w": 100, "r": 5, "type": "normal"},
    {"w": 100, "r": 5, "type": "failure"},
    {"w": 90, "r": 5, "type": "backoff"},
    {"w": 80, "r": 8, "type": "restpause"},
    {"w": 70, "r": 10, "type": "drop"},
    {"w": 65, "r": 6, "type": "dropset"},      # Hevy's own name folds to drop
    {"w": 60, "r": 8, "type": "nonsense"},     # anything unknown becomes normal
]}]
TYPES = ["warmup", "normal", "failure", "backoff", "restpause", "drop", "drop", "normal"]

cleaned = gym_api._clean_sets(EDITED)
eq([t for _n, sets in cleaned for _w, _r, t, _c in sets], TYPES, "edit: _clean_sets keeps every tag")
rows = gym_api._set_rows("Tags", "7 Dec 2026, 18:00", "7 Dec 2026, 19:00", "", cleaned)
eq([r["set_type"] for r in rows], TYPES, "edit: _set_rows writes every tag")
back = gym_api._workout_json("edited", "companion", rows)
eq([x["type"] for x in back["exercises"][0]["sets"]], TYPES, "edit: _workout_json reads every tag back")
eq(back["total_sets"], len(TYPES), "edit: all eight sets kept")

# only warm-ups are excluded from the work-set maths
work = [x for x in back["exercises"][0]["sets"] if x["type"] != "warmup"]
eq(len(work), 7, "work sets: only the warm-up is excluded")

# a tag never changes the numbers: the same set tagged normal and tagged failure is identical
def one(tag):
    ed = [{"name": "Bench Press (Barbell)", "sets": [{"w": 80, "r": 5, "type": tag}]}]
    w = gym_api._workout_json("one", "companion", gym_api._set_rows("One", "7 Dec 2026, 18:00", "7 Dec 2026, 19:00", "", gym_api._clean_sets(ed)))
    return {k: w[k] for k in ("total_sets", "total_volume_kg", "duration_min", "date_str")}


for tag in ("failure", "restpause", "backoff", "drop"):
    eq(one(tag), one("normal"), "identical maths: a %s set counts like a normal one" % tag)

# ---------------------------------------------------------------- 3. real data, 0 differences vs JS
if not CSV.exists():
    ok(False, "missing " + str(CSV))
else:
    with open(CSV, newline="") as f:
        rows_in = [r for r in csv.DictReader(f) if (r.get("start_time") or "").strip()]
    groups = {}
    for r in rows_in:
        groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)
    workouts = [gym_api._workout_json("real|%s|%s" % (t, s), "hevy", rs) for (t, s), rs in groups.items()]

    # the app's shape: cardio rows are left out (they are never tagged sets)
    payload = []
    for w in workouts:
        exs = []
        for e in w["exercises"]:
            exs.append({"name": e["name"], "sets": [{"w": x["w"], "r": x["r"], "type": x["type"],
                                                    "km": x.get("km", 0), "sec": x.get("sec", 0)}
                                                   for x in e["sets"] if x["type"] != "cardio"]})
        payload.append({"start": w["start"], "title": w["title"], "duration_min": w["duration_min"], "exercises": exs})

    NODE = r"""
const fs = require('fs'), path = require('path');
const src = process.env.GYM_SRC;
const win = {};
new Function('window', fs.readFileSync(path.join(src, 'gymcore.js'), 'utf8'))(win);
const G = win.GymCore;
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
const sessions = G.normalizeSessions(data.map(w => ({start: w.start, end: w.start + (w.duration_min || 0) * 60000, title: w.title,
  exercises: w.exercises.map(e => ({name: e.name, done: e.sets.map(x => ({weight_kg: x.w, reps: x.r, set_type: x.type,
    distance_km: x.km, duration_seconds: x.sec}))}))})));
const out = {};
sessions.forEach(w => {
  const key = w.start + '|' + w.title;
  Object.keys(w.exercises).forEach(n => { out[key + '|' + n] = w.exercises[n].map(x => x.set_type); });
});
process.stdout.write(JSON.stringify(out));
"""

    def map_of(items):
        return {"%d|%s|%s" % (w["start"], w["title"], e["name"]): [x["type"] for x in e["sets"]]
                for w in items for e in w["exercises"]}

    def js_map_of(items):
        proc = subprocess.run(["node", "-e", NODE], input=json.dumps(items), capture_output=True, text=True,
                              env=dict(os.environ, GYM_SRC=str(SRC)))
        if proc.returncode != 0:
            tail = (proc.stderr or "").strip().splitlines()[-1:]
            ok(False, "node failed: " + (tail[0] if tail else "no output"))
            return None
        return json.loads(proc.stdout)

    def counts_of(m):
        out = {}
        for types in m.values():
            for t in types:
                out[t] = out.get(t, 0) + 1
        return out

    def compare(items, label):
        py, js = map_of(items), js_map_of(items)
        if js is None:
            return
        keys = sorted(set(py) | set(js))
        diffs = [k for k in keys if py.get(k) != js.get(k)]
        eq(len(diffs), 0, "%s: %d exercise lists, 0 type differences (first: %r)" % (label, len(keys), diffs[:3]))
        eq(sum(len(v) for v in py.values()), sum(len(v) for v in js.values()), label + ": same set count")
        eq(sorted_map(counts_of(py)), sorted_map(counts_of(js)), label + ": same tags, same counts")
        print("%s: %d workouts, %d sets -> JS and Python agree on every set type (%s)"
              % (label, len(items), sum(counts_of(py).values()), sorted_map(counts_of(py))))

    compare(payload, "real data")

    # now the same history with the new tags applied (every 50th work set cycles through them)
    NEW, n = ("failure", "restpause", "backoff", "drop"), 0
    tagged = []
    for w in payload:
        exs = []
        for e in w["exercises"]:
            sets = []
            for x in e["sets"]:
                s = dict(x)
                if n % 50 == 0 and s["r"] > 0:
                    s["type"] = NEW[(n // 50) % len(NEW)]
                n += 1
                sets.append(s)
            exs.append({"name": e["name"], "sets": sets})
        tagged.append(dict(w, exercises=exs))
    compare(tagged, "real data, tagged")

print("SETTAGS PY TESTS FAILED (%d)" % fails if fails else "SETTAGS PY TESTS OK")
sys.exit(1 if fails else 0)
