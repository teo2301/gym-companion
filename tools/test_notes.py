#!/usr/bin/env python3
"""Exercise notes (phase W): gym_api matches gymcore.js for the "just today" note.

    python3 tools/test_notes.py   -> "NOTES PY TESTS OK" or the failures

Checks, in both engines: op 'snote' (cleaned to one line, 300 characters, never on cardio), the CSV row's
exercise_notes (strength and holds get the note, cardio rows keep their mode=... data), and the read side:
a CSV with notes -> gym_data.read_sessions -> exercise_history / build_plan last_note, plus the workout
editor's round trip (_set_rows with notes -> _workout_json). Nothing touches the real CSV: every path points
at a temp folder.
"""
import csv
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

SRC = Path(os.environ.get("GYM_SRC") or (Path.home() / "projects/services/serverchat/static/gym"))
OVERNIGHT = SRC.parent.parent
sys.path.insert(0, str(Path.home() / "projects/dashboards/personal-dashboards"))
sys.path.insert(0, str(OVERNIGHT))
try:
    import flask  # noqa: F401
except ImportError:                                # the playwright venv has no flask: use the server's python
    if not os.environ.get("NOTES_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, NOTES_REEXEC="1")))
    raise

import gym_api  # noqa: E402

gd = gym_api.gd
fails = 0


def ok(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL " + msg)


def eq(got, want, msg):
    ok(got == want, msg + "\n     got  " + repr(got) + "\n     want " + repr(want))


REAL_BUILD_PLAN = gym_api.build_plan
gym_api.build_plan = lambda: {"routines": [], "exercises": []}   # start must not read the real plan
LONG = "  Left   shoulder\nclicky " + "x" * 400
EXS = [{"name": "Bench Press (Barbell)", "done": [], "warm_done": [], "target": [{"w": 60, "r": 8}] * 2, "rest": 90},
       {"name": "Plank", "done": [], "warm_done": [], "target": [{"w": 0, "r": 0, "sec": 30}], "rest": 60},
       {"name": "Treadmill", "cardio": True, "done": [], "warm_done": [], "target": [], "rest": 0}]
OPS = [{"op": "log", "ex": 0, "w": 60, "r": 8, "t": 2000},
       {"op": "snote", "ex": 0, "text": LONG, "t": 2100},
       {"op": "log", "ex": 1, "w": 0, "r": 0, "sec": 40, "t": 2200},
       {"op": "snote", "ex": 1, "text": "felt it in the hips", "t": 2300},
       {"op": "snote", "ex": 2, "text": "never on cardio", "t": 2400},
       {"op": "snote", "ex": 0, "text": "  Left shoulder clicky  ", "t": 2500}]

# ---- the op, both engines
gym_api._live["session"] = None
gym_api._apply({"op": "start", "id": "t", "routine": "Push", "t": 1000, "exercises": json.loads(json.dumps(EXS))})
for o in OPS:
    gym_api._apply(json.loads(json.dumps(o)))
py = [e.get("session_note", "") for e in gym_api._live["session"]["exercises"]]

JS = r"""
const fs=require('fs'); const w={};
new Function('window', fs.readFileSync(process.argv[1],'utf8'))(w);
const G=w.GymCore, exs=JSON.parse(process.argv[2]), ops=JSON.parse(process.argv[3]);
let st={version:0,session:null};
st=G.applyOp(st,{op:'start',id:'t',routine:'Push',t:1000,exercises:exs},{plan:null});
ops.forEach(o=>{st=G.applyOp(st,o,{plan:null});});
const s=st.session; s.ended=3000;
const rows=G.csvRows(s).map(r=>[r.exercise_title,r.exercise_notes]);
console.log(JSON.stringify({notes:s.exercises.map(e=>e.session_note||''), rows:rows, clean:G.cleanNote(process.argv[4])}));
"""
js = json.loads(subprocess.check_output(["node", "-e", JS, str(SRC / "gymcore.js"), json.dumps(EXS), json.dumps(OPS), LONG], text=True))
eq(py, js["notes"], "snote: same notes in both engines")
eq(py, ["Left shoulder clicky", "felt it in the hips", ""], "snote: cleaned, last one wins, none on cardio")
eq(gym_api._clean_note(LONG), js["clean"], "cleanNote parity")
ok(len(gym_api._clean_note(LONG)) == 300 and "\n" not in gym_api._clean_note(LONG), "cleanNote: one line, 300 characters")

# ---- the CSV rows (Python writes through _write_csv: point every path at a temp folder)
tmp = Path(tempfile.mkdtemp(prefix="notes-test-"))
gd.COMPANION_FOLDER = tmp / "Companion"
gd.COMPANION_CSV = gd.COMPANION_FOLDER / "workout_data.csv"
gd.WORKOUT_CSV = tmp / "hevy.csv"
gym_api.INBOX = tmp / "inbox"
gym_api.CSV_LOCK = tmp / ".lock"
gym_api._rebuild_graphs = lambda: None
gym_api.subprocess = type("NoSub", (), {"Popen": staticmethod(lambda *a, **k: None), "DEVNULL": None})
s = gym_api._live["session"]
s["exercises"][2]["done"].append({"w": 0, "r": 0, "sec": 600, "km": 1.5, "kmh": 9, "kcal": 90, "mode": "run", "t": 2600})
s["ended"] = 3000
gym_api._write_csv(s)
rows = list(csv.DictReader(open(gd.COMPANION_CSV)))
got = [[r["exercise_title"], r["exercise_notes"]] for r in rows]
eq([g for g in got if g[0] != "Treadmill"], [g for g in js["rows"]], "CSV exercise_notes: strength + hold rows match gymcore.csvRows")
ok(all(r["exercise_notes"].startswith("mode=") for r in rows if r["exercise_title"] == "Treadmill"), "cardio rows keep mode=... data")

# ---- read side: history, plan, editor
sessions = gd.read_sessions()
eq(sessions[-1]["notes"], {"Bench Press (Barbell)": "Left shoulder clicky", "Plank": "felt it in the hips"},
   "read_sessions: notes per exercise, cardio data is not a note")
h = gym_api.exercise_history("Bench Press (Barbell)")
eq(h["sessions"][-1].get("note"), "Left shoulder clicky", "history: that day's note")
for f in ("NOTES_FILE", "ROUTINES_FILE", "CUSTOM_FILE"):
    setattr(gym_api, f, tmp / getattr(gym_api, f).name)
gym_api.build_plan = REAL_BUILD_PLAN
real = gym_api
plan = real.build_plan()
bench = next(e for e in plan["exercises"] if e["name"] == "Bench Press (Barbell)")
eq(bench.get("last_note"), "Left shoulder clicky", "plan: last_note for next time")
rows2 = real._set_rows("Push", "01 Dec 2026, 18:00", "01 Dec 2026, 19:00", "Sollevo",
                       [("Bench Press (Barbell)", [(60, 8, "normal", None)])], {}, real._note_map(
                           [{"name": "Bench Press (Barbell)", "note": " edited   note "}, {"name": "Squat", "note": "no sets, ignored"}]))
wj = real._workout_json("x", "companion", rows2)
eq(wj["exercises"][0].get("note"), "edited note", "editor round trip: _set_rows -> _workout_json keeps the note")

if fails:
    print(fails, "FAILED")
    sys.exit(1)
print("NOTES PY TESTS OK")
