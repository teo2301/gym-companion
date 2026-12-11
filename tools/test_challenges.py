#!/usr/bin/env python3
"""Server side of weekly challenges (phase C): the week key and the challenge maths in server/social.py.

    .overnight/venv/bin/python tools/test_challenges.py   -> "CHALLENGES PY TESTS OK" or the failures

Pure functions only (social._week_key, social.challenges_for): nothing here writes a CSV or JSON file
and no HTTP server is started (server/test_social.py covers the endpoint itself). Checks the week key
cases that bite (Sunday 23:30, the BST change, year boundaries), compares it with the app's JS week key
for EVERY date in the real-data copy, then runs challenges_for on that copy and prints what it returns.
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
sys.path.insert(0, str(OVERNIGHT))                # .overnight/gym_api.py (the Python mirror)
sys.path.insert(0, str(ROOT / "server"))
import social  # noqa: E402

try:
    import flask  # noqa: F401
except ImportError:                               # the playwright venv has no flask: use the server's python
    if not os.environ.get("CHALLENGES_REEXEC"):
        sys.exit(subprocess.call(["python3", __file__], env=dict(os.environ, CHALLENGES_REEXEC="1")))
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


# ---------------------------------------------------------------- 1. week keys from the date strings
KEYS = [
    ("2026-12-07", "2026-12-07"),     # Monday
    ("2026-12-10", "2026-12-07"),     # Thursday
    ("2026-12-13", "2026-12-07"),     # Sunday: a session at 23:30 is still in that week
    ("2026-12-14", "2026-12-14"),     # the next Monday starts a new week
    ("2026-10-19", "2026-10-19"),     # the week of the BST change
    ("2026-10-25", "2026-10-19"),     # Sunday the clocks went back: same week, not the next one
    ("2026-10-26", "2026-10-26"),
    ("2026-01-01", "2025-12-29"),     # New Year's Day 2026 belongs to the week from 29 Dec 2025
    ("2028-02-29", "2028-02-28"),     # leap day
]
for d, want in KEYS:
    eq(social._week_key(d), want, "week key of " + d)
eq(social._week_key("2026-02-30"), "", "an impossible date has no week key")
eq(social._week_key(""), "", "an empty date has no week key")
eq(social._week_key(None), "", "a missing date has no week key")
eq(social.challenges_for([], "2026-12-13", "x")["week"], "2026-12-07", "any day of the week maps to its Monday")

# ---------------------------------------------------------------- 2. the same key in the app's JS
DAYS_NODE = r"""
const fs = require('fs'), path = require('path');
const win = {};
new Function('window', fs.readFileSync(path.join(process.env.GYM_SRC, 'challenges.js'), 'utf8'))(win);
const dates = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(dates.map(d => win.Challenges.weekOf(d))));
"""


def js_week_keys(dates):
    proc = subprocess.run(["node", "-e", DAYS_NODE], input=json.dumps(dates), capture_output=True, text=True,
                          env=dict(os.environ, GYM_SRC=str(SRC)))
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-1:]
        ok(False, "node failed: " + (tail[0] if tail else "no output"))
        return None
    return json.loads(proc.stdout)


js = js_week_keys([d for d, _ in KEYS])
if js is not None:
    eq(js, [w for _, w in KEYS], "JS and Python agree on the fixture week keys")

# ---------------------------------------------------------------- 3. the maths, on a small fixture
ME = {"id": "aaa", "name": "Alex", "avatar": None}
ALICE = {"id": "bbb", "name": "Alice", "avatar": "/media/a.jpg"}
BOB = {"id": "ccc", "name": "Bob", "avatar": None}


def snap(lv, days, weeks=None, shared=True):
    return {"lv": lv, "tier": "Intermediate", "score": 2.5, "xp": 0.3, "shared": shared, "days": days,
            "progress": {"prog": {"weeks": weeks or []}}}


ME_P = snap(30, [{"d": "2026-12-13", "s": 12, "v": 3000},     # Sunday 23:30-ish, same week
                 {"d": "2026-12-07", "s": 10, "v": 2000},     # Monday, same week
                 {"d": "2026-11-30", "s": 8, "v": 1000},      # last week: keeps the streak intact
                 {"d": "2026-12-14", "s": 99, "v": 0}],       # next week: must not count
             weeks=[{"week": "2026-12-07", "groups": {"push": 14, "pull": 12, "legs": 10, "core": 0}}])
ALICE_P = snap(12, [{"d": "2026-12-09", "s": 20, "v": 4000}, {"d": "2026-12-02", "s": 20, "v": 4000}],
               weeks=[{"week": "2026-12-07", "groups": {"push": 20, "pull": 20, "legs": 20, "core": 20}}])
BOB_P = snap(6, [{"d": "2026-12-11", "s": 5, "v": 500}])      # trained this week only: no streak yet

out = social.challenges_for([(ME, ME_P), (ALICE, ALICE_P), (BOB, BOB_P)], "2026-12-10", "aaa")
eq(out["week"], "2026-12-07", "fixture: the asked week is normalised")
eq((out["prev"], out["next"]), ("2026-11-30", "2026-12-14"), "fixture: the neighbouring weeks are offered")
by = {p["id"]: p for p in out["people"]}
eq((by["aaa"]["workouts"], by["aaa"]["sets"]), (2, 22), "fixture: one week's workouts + work sets")
eq(by["aaa"]["streak"], True, "fixture: trained this week and last -> streak intact")
eq(by["ccc"]["streak"], False, "fixture: only this week -> no streak yet")
eq(by["bbb"]["balance"], 0, "fixture: an even push/pull/legs/core split has no spread")
eq(by["aaa"]["balance"], 14, "fixture: balance is the gap between the four group counts")
eq(by["ccc"]["balance"], None, "fixture: no group week -> no balance score")
eq(by["aaa"]["mine"], True, "fixture: my row is marked")
eq(out["group"], {"workouts": 4, "sets": 47, "volume": 9500}, "fixture: one shared group total")
eq(out["rank"]["workouts"], ["aaa", "bbb", "ccc"], "fixture: workouts ranked; a tie keeps the order stable")
eq(out["rank"]["sets"], ["aaa", "bbb", "ccc"], "fixture: sets ranked")
eq(out["rank"]["streak"], ["aaa", "bbb"], "fixture: only intact streaks are ranked")
eq(out["rank"]["balance"], ["bbb", "aaa"], "fixture: the lowest spread is the most balanced")
dump = json.dumps(out)
ok('"days"' not in dump and '"d":' not in dump, "fixture: no individual days in the payload")
ok("Push" not in dump and "2026-12-13" not in dump, "fixture: no workout dates or titles leak")

# sharing off: name + level only, and it never enters a ranking
priv = dict(ALICE_P, shared=False)
out2 = social.challenges_for([(ME, ME_P), (ALICE, priv)], "2026-12-07", "aaa")
a2 = [p for p in out2["people"] if p["id"] == "bbb"][0]
eq(sorted(a2), ["avatar", "id", "lv", "mine", "name", "shared"], "sharing off: name + level, no scores")
eq((a2["shared"], a2["lv"]), (False, 12), "sharing off: still says who they are and their level")
ok("bbb" not in out2["rank"]["workouts"] and "bbb" not in out2["rank"]["balance"], "sharing off: not ranked")
eq(out2["group"], {"workouts": 2, "sets": 22, "volume": 5000}, "sharing off: group total drops their numbers")

# no friends at all, and a week nobody trained in
solo = social.challenges_for([(ME, ME_P)], "2026-12-07", "aaa")
eq([p["id"] for p in solo["people"]], ["aaa"], "no friends: just me")
eq(solo["rank"], {"workouts": ["aaa"], "sets": ["aaa"], "streak": ["aaa"], "balance": ["aaa"]}, "no friends: my own scores")
empty = social.challenges_for([(ME, ME_P), (ALICE, ALICE_P)], "2001-01-01", "aaa")
eq((empty["group"], empty["rank"]), ({"workouts": 0, "sets": 0, "volume": 0},
                                     {"workouts": [], "sets": [], "streak": [], "balance": []}),
   "an unknown week comes back empty instead of failing")

# an older-app snapshot (no calendar yet) still scores from its recent workouts
old = {"lv": 20, "tier": "Novice", "score": 1.5, "xp": 0.1, "shared": True,
       "workouts": [{"title": "Push", "date": "2026-12-08", "minutes": 50, "sets": 14, "volume": 2800, "lifts": []}]}
o = social.challenges_for([(BOB, old)], "2026-12-07", "ccc")
eq((o["people"][0]["workouts"], o["people"][0]["sets"]), (1, 14), "old snapshot: workouts fall back to the recent cards")

# ---------------------------------------------------------------- 4. real data
if not CSV.exists():
    ok(False, "missing " + str(CSV))
else:
    with open(CSV, newline="") as f:
        rows_in = [r for r in csv.DictReader(f) if (r.get("start_time") or "").strip()]
    groups = {}
    for r in rows_in:
        groups.setdefault((r.get("title") or "", r["start_time"]), []).append(r)
    workouts = [gym_api._workout_json("real|%s|%s" % (t, s), "hevy", rs) for (t, s), rs in groups.items()]
    days = [{"d": w["date_str"], "s": w["total_sets"], "v": w["total_volume_kg"]} for w in workouts]

    # every date in the copy: the app and the server must agree on its Monday
    dates = sorted({d["d"] for d in days})
    js = js_week_keys(dates)
    if js is not None:
        diffs = [d for d, w in zip(dates, js) if social._week_key(d) != w]
        eq(diffs, [], "real data: %d dates, 0 JS/Python week-key differences" % len(dates))

    rep = snap(30, days)
    weeks = sorted({social._week_key(d["d"]) for d in days})
    for wk in weeks[-5:]:
        one = social.challenges_for([({"id": "me", "name": "Alex", "avatar": None}, rep)], wk, "me")
        p, g = one["people"][0], one["group"]
        print("  week %s: %d workout%s, %d sets, %d kg, streak %s, balance %s"
              % (wk, p["workouts"], "" if p["workouts"] == 1 else "s", p["sets"], g["volume"], p["streak"], p["balance"]))
        eq(one["group"]["workouts"], len([d for d in days if social._week_key(d["d"]) == wk]),
           "real data: the week's workout count matches the CSV")
    total = sum(social.challenges_for([({"id": "me", "name": "M", "avatar": None}, rep)], wk, "me")["group"]["workouts"]
                for wk in weeks)
    eq(total, len(days), "real data: every workout lands in exactly one week")
    ok('"days"' not in json.dumps(social.challenges_for([({"id": "me", "name": "M", "avatar": None}, rep)],
                                                       weeks[-1], "me")), "real data: the payload carries no days")
    print("real data: %d workouts in %d Monday weeks, latest %s" % (len(days), len(weeks), weeks[-1]))

print("CHALLENGES PY TESTS FAILED (%d)" % fails if fails else "CHALLENGES PY TESTS OK")
sys.exit(1 if fails else 0)
