"""Tests for social.py: runs a real server on a temp data dir and talks HTTP to it.

Usage: python3 server/test_social.py      (needs Pillow; prints PASS/FAIL lines, exits 1 on failure)
"""
import io
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
fails = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def call(base, method, path, body=None, token=None, raw=None, origin=None, ip=None):
    data, headers = None, {}
    if raw is not None:
        data, headers["Content-Type"] = raw, "image/jpeg"
    elif body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    if origin:
        headers["Origin"] = origin
    if ip:
        headers["X-Forwarded-For"] = ip
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            ct = r.headers.get("Content-Type", "")
            return r.status, (json.loads(r.read()) if "json" in ct else r.read()), r.headers
    except urllib.error.HTTPError as e:
        b = e.read()
        try:
            b = json.loads(b)
        except ValueError:
            pass
        return e.code, b, e.headers


def jpeg_with_gps(w=3000, h=2000):
    im = Image.new("RGB", (w, h), (200, 60, 60))
    exif = Image.Exif()
    exif[0x010F] = "SecretPhoneMaker"                 # Make
    exif[0x8825] = {1: "N", 2: (51.0, 30.0, 0.0), 3: "W", 4: (0.0, 7.0, 0.0)}   # GPS IFD
    out = io.BytesIO(); im.save(out, "JPEG", exif=exif); return out.getvalue()


def push_checks(base, data):
    """Web push for the PWA rest alert: /api/me/push stores subscriptions (only known push services),
    /api/me/rest schedules one notification at the end of a rest and cancels it."""
    ip = [0]
    def c(method, path, body=None, token=None):
        ip[0] += 1
        return call(base, method, path, body, token=token, ip="10.22.0.%d" % (ip[0] % 250 + 1))
    check(c("GET", "/api/me/push")[0] == 401, "push: needs a Friends login")
    s, r, _ = c("POST", "/api/register", {"name": "Push Tester"})
    T = r["token"]
    s, r, _ = c("GET", "/api/me/push", token=T)
    check(s == 200 and r["enabled"] is True and r["key"].startswith("BFakePublicKey") and r["subs"] == 0, "push: key and status for a signed-in user")
    good = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc123", "keys": {"p256dh": "B" + "A" * 86 + "==", "auth": "x" * 22 + "=="}}
    check(c("POST", "/api/me/push", {"subscription": {"endpoint": "http://fcm.googleapis.com/x", "keys": good["keys"]}}, token=T)[0] == 400, "push: http endpoint refused")
    check(c("POST", "/api/me/push", {"subscription": {"endpoint": "https://evil.example.com/x", "keys": good["keys"]}}, token=T)[0] == 400, "push: unknown push service refused")
    check(c("POST", "/api/me/push", {"subscription": {"endpoint": good["endpoint"], "keys": {"p256dh": "short", "auth": "short"}}}, token=T)[0] == 400, "push: tiny keys refused")
    s, r, _ = c("POST", "/api/me/push", {"subscription": good, "lang": "it"}, token=T)
    check(s == 200 and r["subs"] == 1, "push: subscription stored")
    good2 = {"endpoint": "https://web.push.apple.com/abc", "keys": {"p256dh": "C" * 87, "auth": "Y" * 22}}
    check(c("POST", "/api/me/push", {"subscription": good2}, token=T)[1]["subs"] == 2, "push: a second device is a second subscription")
    check(c("POST", "/api/me/push", {"subscription": good, "lang": "it"}, token=T)[1]["subs"] == 2, "push: the same endpoint updates in place")
    soon = int(time.time() * 1000) + 600000
    s, r, _ = c("POST", "/api/me/rest", {"until": soon, "next": "Panca piana · 80 kg × 5"}, token=T)
    check(s == 200 and r.get("scheduled") is True, "rest: scheduled for a future rest")
    k = sqlite3.connect(str(data / "social.db")); row = k.execute("SELECT until, next FROM rest_due").fetchone(); k.close()
    check(row == (soon, "Panca piana · 80 kg × 5"), "rest: due time and next text saved")
    check(c("POST", "/api/me/rest", {"until": soon - 1200000}, token=T)[1].get("scheduled") is False, "rest: too far ahead is not scheduled")
    k = sqlite3.connect(str(data / "social.db")); n = k.execute("SELECT COUNT(*) FROM rest_due").fetchone()[0]; k.close()
    check(n == 0, "rest: an out-of-range rest cancels the pending one")
    c("POST", "/api/me/rest", {"until": soon}, token=T)
    check(c("POST", "/api/me/rest", {"until": 0}, token=T)[1].get("scheduled") is False, "rest: until 0 cancels (skip/finish)")
    check(c("POST", "/api/me/rest", {"until": "soon"}, token=T)[0] == 400, "rest: non-numeric time refused")
    check(c("POST", "/api/me/rest", {"until": soon})[0] == 401, "rest: needs a login")
    s, r, _ = c("DELETE", "/api/me/push", {"endpoint": good["endpoint"]}, token=T)
    check(s == 200 and r["subs"] == 1, "push: unsubscribe one device")
    s, r, _ = c("DELETE", "/api/me/push", {"endpoint": good2["endpoint"]}, token=T)
    check(r["subs"] == 0 and c("POST", "/api/me/rest", {"until": soon}, token=T)[1].get("scheduled") is False, "rest: nothing scheduled without a subscription")
    check("Traceback" not in json.dumps(r), "push endpoints respond cleanly")


def push_unit(data):
    """In-process: the due-rest flush sends one notification in the subscription's language and drops subscriptions
    the push service rejected (404/410)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("gym_social_push_unit", str(HERE / "social.py"))
    soc = importlib.util.module_from_spec(spec); spec.loader.exec_module(soc)
    tmp = Path(tempfile.mkdtemp(prefix="gym-push-unit-"))
    soc.DATA = tmp; soc.MEDIA = tmp / "media"; soc.DB_PATH = tmp / "social.db"
    soc.init_db()
    con = soc.db()
    con.execute("INSERT INTO users (id, token_hash, name, code, created) VALUES ('u1','h','A','C1',1)")
    con.execute("INSERT INTO push_subs VALUES ('s1','u1','https://fcm.googleapis.com/fcm/send/a','p','a','it',1)")
    con.execute("INSERT INTO push_subs VALUES ('s2','u1','https://web.push.apple.com/b','p','a','en',2)")
    con.execute("INSERT INTO rest_due VALUES ('u1', 5000, 'Panca piana · 80 kg × 5', 1)")
    con.close()
    sent = []
    def fake(sub, payload):
        sent.append((sub["id"], payload))
        return (False, 410) if sub["id"] == "s2" else (True, None)
    soc.flush_due_rest(now=4999, sender=fake)
    check(sent == [], "flush: nothing before the rest is over")
    soc.flush_due_rest(now=5000, sender=fake)
    check(len(sent) == 2 and sent[0][1]["title"] == "Recupero finito" and sent[0][1]["body"] == "Panca piana · 80 kg × 5"
          and sent[0][1]["tag"] == "sollevo-rest", "flush: one notification per device, title in its language, next text as body")
    check(sent[1][1]["title"] == "Rest over", "flush: English subscription gets the English title")
    con = soc.db()
    check(con.execute("SELECT COUNT(*) FROM push_subs WHERE id='s2'").fetchone()[0] == 0
          and con.execute("SELECT COUNT(*) FROM push_subs WHERE id='s1'").fetchone()[0] == 1,
          "flush: 410 subscription dropped, good one kept")
    check(con.execute("SELECT COUNT(*) FROM rest_due").fetchone()[0] == 0, "flush: due rest removed (one shot)")
    con.close()
    check(soc.rest_push_payload("en", "")["body"] == "Time for your next set" and soc.rest_push_payload("it", "")["body"] == "È ora della prossima serie",
          "push text defaults")
    check(soc.clean_subscription({"subscription": {"endpoint": "https://updates.push.services.mozilla.com/wpush/v2/x",
          "keys": {"p256dh": "A" * 87, "auth": "B" * 22}}})["lang"] == "en", "subscription defaults to English")
    src = Path(os.environ.get("GYM_SRC", os.path.expanduser("~/projects/services/serverchat/static/gym"))) / "lang" / "it.json"
    if src.exists():
        it = json.loads(src.read_text("utf-8"))
        check(it.get("push.rest.title") == "Recupero finito" and it.get("push.rest.body") == "È ora della prossima serie",
              "push: server's Italian push title/default body equal the app's lang/it.json")
    import shutil; shutil.rmtree(tmp, ignore_errors=True)


def mail_lang(base):
    """Emails follow the app's language: `lang` in the request (it -> Italian, anything else -> English)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("gym_social_under_test", str(HERE / "social.py"))
    soc = importlib.util.module_from_spec(spec); spec.loader.exec_module(soc)
    subj, body = soc.mail_text("login", "123456", "it")
    check(subj == "Il tuo codice Sollevo" and "123456" in body and "10 minuti" in body, "mail: Italian sign-in code")
    subj, body = soc.mail_text("link", "654321", "it")
    check(subj == "Conferma la tua email Sollevo" and "654321" in body and "codice di conferma" in body, "mail: Italian confirm email")
    check(soc.mail_text("login", "1", "en")[0] == "Your Sollevo code" and soc.mail_text("login", "1", "fr")[0] == "Your Sollevo code"
          and soc.mail_text("login", "1", None)[0] == "Your Sollevo code", "mail: unknown or missing language -> English")
    # the Italian templates are the same strings the app's Gemini-checked lang files hold
    src = Path(os.environ.get("GYM_SRC", os.path.expanduser("~/projects/services/serverchat/static/gym")))
    itf = src / "lang" / "it.json"
    if itf.exists():
        it = json.loads(itf.read_text("utf-8"))
        check(it.get("mail.login.subject") == soc.MAIL["it"]["login_subject"] and it.get("mail.login.body") == soc.MAIL["it"]["login_body"]
              and it.get("mail.link.subject") == soc.MAIL["it"]["link_subject"] and it.get("mail.link.body") == soc.MAIL["it"]["link_body"],
              "mail: server's Italian templates equal the app's lang/it.json (mail.*)")
    s, r, _ = call(base, "POST", "/api/auth/start", {"email": "mail.it@example.test", "lang": "it"}, ip="10.21.0.1")
    check(s == 200 and r.get("dev_code"), "mail: /api/auth/start accepts lang")
    return r.get("dev_code")


def accounts(base):
    """Email sign-in, multi-device sessions, usernames, device links and the encrypted backup blob."""
    ip = [0]
    def c(method, path, body=None, token=None):
        ip[0] += 1
        return call(base, method, path, body, token=token, ip="10.20.0.%d" % (ip[0] % 250 + 1))

    em = "new.person@example.test"
    s, r, _ = c("POST", "/api/auth/start", {"email": em, "name": "New Person"})
    check(s == 200 and r.get("dev_code"), "email sign-in: start emails a code (debug echoes it)")
    code = r["dev_code"]
    check(c("POST", "/api/auth/verify", {"email": em, "code": "000000" if code != "000000" else "111111"})[0] == 400,
          "wrong email code rejected")
    s, r, _ = c("POST", "/api/auth/verify", {"email": em, "code": code})
    check(s == 200 and len(r["token"]) > 30 and r["me"]["email"] == em and r["me"]["email_verified"],
          "verify creates the account + session")
    check(r.get("created") is True, "verify reports a new account")
    T1, uid = r["token"], r["me"]["id"]
    check(c("GET", "/api/me", token=T1)[1]["me"]["id"] == uid, "email session token works")

    _, r2, _ = c("POST", "/api/auth/start", {"email": em})
    _, r3, _ = c("POST", "/api/auth/verify", {"email": em, "code": r2["dev_code"]})
    T2 = r3["token"]
    check(r3.get("created") is False, "verify on an existing email reports created=false")
    check(T2 != T1 and c("GET", "/api/me", token=T1)[0] == 200 and c("GET", "/api/me", token=T2)[0] == 200,
          "multi-device: both sessions stay valid")

    s, r, _ = c("POST", "/api/me/username", {"username": "new_person"}, token=T1)
    check(s == 200 and r["me"]["username"] == "new_person", "set username")
    check(c("POST", "/api/me/username", {"username": "bad name!"}, token=T1)[0] == 400, "invalid username rejected")
    check(c("POST", "/api/me/username", {"username": "x"}, token=T1)[0] == 400, "too-short username rejected")

    em2 = "friend.person@example.test"
    _, s2, _ = c("POST", "/api/auth/start", {"email": em2, "name": "Friend Person"})
    _, v2, _ = c("POST", "/api/auth/verify", {"email": em2, "code": s2["dev_code"]})
    F = v2["token"]
    s, r, _ = c("POST", "/api/friends", {"username": "NEW_PERSON"}, token=F)
    check(s == 200 and r["friend"]["id"] == uid, "add friend by username (case-insensitive)")
    check(c("POST", "/api/friends", {"username": "nobody_here"}, token=F)[0] == 404, "unknown username -> 404")
    check(c("POST", "/api/me/username", {"username": "new_person"}, token=F)[0] == 409, "usernames are unique")

    s, r, _ = c("POST", "/api/auth/device", token=T1)
    dev = r["code"]
    check(s == 200 and len(dev) == 9, "device code issued for the web")
    s, r, _ = c("POST", "/api/auth/device/redeem", {"code": dev})
    T3 = r["token"]
    check(bool(T3) and c("GET", "/api/me", token=T3)[1]["me"]["id"] == uid, "device code redeems to a session")
    check(c("POST", "/api/auth/device/redeem", {"code": dev})[0] == 400, "device code is single-use")
    check(c("POST", "/api/auth/logout", token=T3)[0] == 200 and c("GET", "/api/me", token=T3)[0] == 401,
          "logout kills only that session")
    check(c("GET", "/api/me", token=T1)[0] == 200, "other sessions survive a logout")

    blob = "v1." + ("A" * 200)
    check(c("PUT", "/api/me/backup", {"blob": blob}, token=T1)[0] == 200, "encrypted backup stored")
    check(c("GET", "/api/me/backup", token=T1)[1]["blob"] == blob, "backup returned byte-for-byte")
    check(c("GET", "/api/me", token=T1)[1]["me"]["hasBackup"] is True, "me reports hasBackup")
    check(isinstance(c("GET", "/api/me", token=T1)[1]["me"].get("backupUpdated"), int),
          "me reports when the backup was updated")
    check(c("DELETE", "/api/me/backup", token=T1)[0] == 200 and c("GET", "/api/me/backup", token=T1)[0] == 404,
          "backup deleted")

    _, anon, _ = c("POST", "/api/register", {"name": "Anon"})
    AT = anon["token"]
    em3 = "anon.link@example.test"
    _, lk, _ = c("POST", "/api/auth/link", {"email": em3}, token=AT)
    check(bool(lk.get("dev_code")), "link sends a confirmation code")
    check(c("POST", "/api/auth/link/verify", {"email": em3, "code": lk["dev_code"]}, token=AT)[0] == 200,
          "link confirms the email")
    _, st, _ = c("POST", "/api/auth/start", {"email": em3})
    _, vv, _ = c("POST", "/api/auth/verify", {"email": em3, "code": st["dev_code"]})
    check(vv["me"]["id"] == anon["me"]["id"], "email login returns the SAME original account (no data loss)")
    check(c("POST", "/api/auth/start", {"email": "not-an-email"})[0] == 400, "invalid email rejected")


def challenges(base):
    """Weekly challenges (phase C): weeks keyed from the snapshot's date strings, sharing off,
    no friends, an unknown week, and never a single day in the payload."""
    ip = [40]

    def c(method, path, body=None, token=None):
        ip[0] += 1
        return call(base, method, path, body, token=token, ip="10.40.0.%d" % (ip[0] % 250 + 1))

    def reg(name):
        _, r, _ = c("POST", "/api/register", {"name": name})
        return r["token"], r["me"]

    def prof(days, weeks=None, shared=True, lv=10):
        return {"lv": lv, "tier": "Intermediate", "score": 1.8, "xp": 0.2, "shared": shared, "days": days,
                "stats": {"workouts": len(days), "volume": 1000, "streak_weeks": 1, "avg_week": 2.0, "since": "2026-01-01"},
                "progress": {"prog": {"weeks": weeks or []}}}

    M, m = reg("Chal Me")
    F, f = reg("Chal Friend")
    S, s = reg("Chal Stranger")
    check(c("POST", "/api/friends", {"code": f["code"]}, token=M)[0] == 200, "challenges: I add my friend")

    me_days = [{"d": "2026-12-13", "t": "Sunday late", "m": 50, "v": 3000, "s": 12},   # Sunday 23:30 UK
               {"d": "2026-12-07", "t": "Push", "m": 40, "v": 2000, "s": 10},
               {"d": "2026-11-30", "t": "Pull", "m": 40, "v": 1000, "s": 8},
               {"d": "2026-12-14", "t": "Next week", "m": 40, "v": 1, "s": 99},
               {"d": "2026-10-25", "t": "BST Sunday", "m": 30, "v": 500, "s": 5},     # the clocks went back
               {"d": "2026-10-26", "t": "After BST", "m": 30, "v": 600, "s": 6}]
    me_weeks = [{"week": "2026-12-07", "lv": 25, "score": 2.0, "groups": {"push": 14, "pull": 12, "legs": 10, "core": 0}}]
    friend_days = [{"d": "2026-12-09", "t": "Legs", "m": 45, "v": 4000, "s": 20},
                   {"d": "2026-12-02", "t": "Legs", "m": 45, "v": 4000, "s": 20}]
    friend_weeks = [{"week": "2026-12-07", "lv": 5, "score": 1.0, "groups": {"push": 20, "pull": 20, "legs": 20, "core": 20}}]
    stranger_days = [{"d": "2026-12-08", "t": "Stranger session", "m": 60, "v": 9000, "s": 50}]
    check(c("PUT", "/api/me/profile", prof(me_days, me_weeks, lv=30), token=M)[0] == 200, "challenges: my snapshot saved")
    check(c("PUT", "/api/me/profile", prof(friend_days, friend_weeks, lv=12), token=F)[0] == 200, "challenges: my friend's snapshot saved")
    call(base, "PUT", "/api/me/profile", prof(stranger_days), token=S, ip="10.40.9.9")

    check(call(base, "GET", "/api/challenges", ip="10.40.1.1")[0] == 401, "challenges: sign in first")
    check(c("GET", "/api/challenges?week=yesterday", token=M)[0] == 400 and
          c("GET", "/api/challenges?week=2026-02-30", token=M)[0] == 400,
          "challenges: a week that isn't a date is refused")
    out = c("GET", "/api/challenges?week=2026-12-10", token=M)             # a Thursday inside the week
    check(out[0] == 200, "challenges: a normal week answers")
    j = out[1]
    check(j["week"] == "2026-12-07" and j["prev"] == "2026-11-30" and j["next"] == "2026-12-14",
          "challenges: any day of the week is keyed to its Monday")
    ids = [p["id"] for p in j["people"]]
    check(sorted(ids) == sorted([m["id"], f["id"]]), "challenges: me + my friends only (never a stranger)")
    by = {p["id"]: p for p in j["people"]}
    check(by[m["id"]]["mine"] and not by[f["id"]]["mine"] and by[m["id"]]["lv"] == 30,
          "challenges: my row is marked and levels come from the snapshots")
    check((by[m["id"]]["workouts"], by[m["id"]]["sets"]) == (2, 22),
          "challenges: Sunday 23:30 UK workout counted in the week it belongs to (Mon 7 Dec)")
    check((by[f["id"]]["workouts"], by[f["id"]]["sets"]) == (1, 20), "challenges: my friend's week")
    check(by[m["id"]]["streak"] and by[f["id"]]["streak"], "challenges: streak intact = trained this week and last")
    check(j["group"] == {"workouts": 3, "sets": 42, "volume": 9000}, "challenges: one shared group total")
    check(j["rank"]["workouts"] == [m["id"], f["id"]] and j["rank"]["sets"] == [m["id"], f["id"]],
          "challenges: workouts and sets ranked")
    check(j["rank"]["balance"] == [f["id"], m["id"]], "challenges: the lowest spread ranks first for balance")
    dump = json.dumps(j)
    check('"days"' not in dump and "2026-12-13" not in dump and "Sunday late" not in dump and "Stranger session" not in dump,
          "challenges: only per-week totals leave the server, never anyone's days")
    nxt = c("GET", "/api/challenges?week=2026-12-14", token=M)[1]
    nb = {p["id"]: p for p in nxt["people"]}
    check(nb[m["id"]]["workouts"] == 1 and nb[m["id"]]["sets"] == 99,
          "challenges: the Sunday session does not slide into the next week")
    bst1, bst2 = c("GET", "/api/challenges?week=2026-10-19", token=M)[1], c("GET", "/api/challenges?week=2026-10-26", token=M)[1]
    b1, b2 = {p["id"]: p for p in bst1["people"]}, {p["id"]: p for p in bst2["people"]}
    check((b1[m["id"]]["workouts"], b1[m["id"]]["sets"]) == (1, 5) and (b2[m["id"]]["workouts"], b2[m["id"]]["sets"]) == (1, 6),
          "challenges: the BST-change Sunday stays in its own week")
    check(c("PUT", "/api/me/profile", prof(friend_days, friend_weeks, shared=False, lv=12), token=F)[0] == 200,
          "challenges: my friend turns sharing off")
    off = c("GET", "/api/challenges?week=2026-12-07", token=M)[1]
    off_by = {p["id"]: p for p in off["people"]}
    check(off_by[f["id"]] == {"id": f["id"], "name": "Chal Friend", "avatar": None, "lv": 12, "mine": False, "shared": False},
          "challenges: sharing off -> name + level, no scores at all")
    check(f["id"] not in off["rank"]["workouts"] and off["group"] == {"workouts": 2, "sets": 22, "volume": 5000},
          "challenges: a private snapshot is neither ranked nor in the group total")
    solo = c("GET", "/api/challenges?week=2026-12-07", token=S)[1]
    check([p["id"] for p in solo["people"]] == [s["id"]] and solo["group"] == {"workouts": 1, "sets": 50, "volume": 9000},
          "challenges: with no friends you only see your own week")
    old = c("GET", "/api/challenges?week=2001-01-01", token=M)[1]
    check(old["group"] == {"workouts": 0, "sets": 0, "volume": 0} and
          old["rank"] == {"workouts": [], "sets": [], "streak": [], "balance": []},
          "challenges: a week with no history comes back empty, not as an error")
    import datetime
    today = datetime.date.today()
    wk = (today - datetime.timedelta(days=today.weekday())).isoformat()
    check(c("GET", "/api/challenges", token=M)[1]["week"] == wk, "challenges: no week argument means this week")


def main():
    data = Path(tempfile.mkdtemp(prefix="gym-social-test-"))
    port = free_port()
    import http.server, threading
    class Stub(http.server.BaseHTTPRequestHandler):
        def _r(self):
            n = int(self.headers.get("Content-Length") or 0); body = self.rfile.read(n).decode()
            out = json.dumps({"ok": True, "path": self.path, "method": self.command, "body": body}).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(out)
        do_GET = do_POST = _r
        def log_message(self, *a): pass
    stub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stub); threading.Thread(target=stub.serve_forever, daemon=True).start()
    env = dict(os.environ, DATA_DIR=str(data), PORT=str(port), AUTH_DEBUG="1",
               VAPID_PUBLIC_KEY="BFakePublicKeyForTests_0123456789abcdef", VAPID_PRIVATE_KEY="fake-private-key-for-tests",
               OWNER_UPSTREAM="http://127.0.0.1:%d" % stub.server_address[1])
    proc = subprocess.Popen([sys.executable, str(HERE / "social.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    base = "http://127.0.0.1:%d" % port
    try:
        for _ in range(50):
            try:
                if call(base, "GET", "/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        s, a, _ = call(base, "POST", "/api/register", {"name": "  Alice \u0000 "})
        check(s == 200 and a["me"]["name"] == "Alice" and len(a["token"]) > 30, "register A, name cleaned")
        A, a_me = a["token"], a["me"]
        _, b, _ = call(base, "POST", "/api/register", {"name": "Luca"}, ip="10.0.0.2"); B, b_me = b["token"], b["me"]
        _, c, _ = call(base, "POST", "/api/register", {"name": "Stranger"}, ip="10.0.0.3"); C = c["token"]; c_id = c["me"]["id"]
        check(call(base, "GET", "/api/me")[0] == 401, "no token -> 401")
        check(call(base, "GET", "/api/me", token="nope")[0] == 401, "bad token -> 401")
        check(call(base, "GET", "/gs/api/me", token=A)[1]["me"]["id"] == a_me["id"], "/gs prefix accepted")

        s, r, _ = call(base, "PUT", "/api/me/avatar", raw=jpeg_with_gps(), token=A)
        check(s == 200 and r["me"]["avatar"], "avatar upload")
        files = list((data / "media").glob("*.jpg"))
        im = Image.open(files[0])
        check(im.size == (256, 256) and not im.getexif(), "avatar is 256x256 with NO EXIF/GPS")
        check(b"SecretPhoneMaker" not in files[0].read_bytes(), "camera make removed from file bytes")
        s, _, _ = call(base, "PUT", "/api/me/avatar", raw=b"<?php evil ?>", token=A)
        check(s == 400, "non-image upload rejected")
        bomb = io.BytesIO(); Image.new("1", (12000, 12000)).save(bomb, "PNG")
        check(call(base, "PUT", "/api/me/avatar", raw=bomb.getvalue(), token=A)[0] == 400, "decompression bomb rejected")

        s, r, _ = call(base, "POST", "/api/friends", {"code": b_me["code"].lower().replace("-", " ")}, token=A)
        check(s == 200 and r["friend"]["name"] == "Luca", "add friend by code (case/spacing tolerant)")
        check([f["name"] for f in call(base, "GET", "/api/friends", token=B)[1]["friends"]] == ["Alice"], "friendship is mutual")
        check(call(base, "POST", "/api/friends", {"code": a_me["code"]}, token=A)[0] == 400, "can't add yourself")
        check(call(base, "POST", "/api/friends", {"code": "ZZZZ-ZZZZ"}, token=A)[0] == 404, "unknown code -> 404")

        wk = {"title": "Push", "date": "2026-11-27", "minutes": 55, "sets": 18, "volume": 6400, "lv": 26, "tier": "Intermediate",
              "lifts": [{"name": "Bench Press (Barbell)", "w": 80, "r": 8, "sets": 3}], "prs": ["Bench Press 80 kg x 8"], "evil": "<script>"}
        s, r, _ = call(base, "POST", "/api/posts", {"caption": "Leg day was rough\n\n\n\nbut good", "workout": wk}, token=A)
        check(s == 200 and "evil" not in r["post"]["workout"] and r["post"]["caption"] == "Leg day was rough\n\nbut good", "post created, workout whitelisted")
        pid = r["post"]["id"]
        s, r, _ = call(base, "PUT", "/api/posts/%s/photo" % pid, raw=jpeg_with_gps(), token=A)
        check(s == 200 and r["post"]["photo"], "progress photo attached")
        big = max((data / "media").glob("*.jpg"), key=lambda p: p.stat().st_mtime)
        pim = Image.open(big)
        check(max(pim.size) == 1600 and not pim.getexif(), "photo capped to 1600px, no EXIF/GPS")
        check(call(base, "PUT", "/api/posts/%s/photo" % pid, raw=jpeg_with_gps(), token=B)[0] == 403, "friend can't replace my photo")

        feedB = call(base, "GET", "/api/feed", token=B)[1]["posts"]
        check(len(feedB) == 1 and feedB[0]["author"]["name"] == "Alice" and feedB[0]["author"]["avatar"], "friend sees my post + avatar")
        check(call(base, "GET", "/api/feed", token=C)[1]["posts"] == [], "stranger's feed is empty")
        check(call(base, "GET", "/api/posts/%s/comments" % pid, token=C)[0] == 404, "stranger can't read comments")
        check(call(base, "POST", "/api/posts/%s/like" % pid, token=C)[0] == 404, "stranger can't like")

        photo = feedB[0]["photo"]
        s, img, h = call(base, "GET", photo)
        check(s == 200 and h["Content-Type"] == "image/jpeg" and img[:2] == b"\xff\xd8", "signed photo link works")
        check(call(base, "GET", photo.replace("&s=", "&s=0"))[0] == 403, "tampered signature -> 403")
        expired = photo.split("?")[0] + "?e=1000&s=" + photo.split("&s=")[1]
        check(call(base, "GET", expired)[0] == 403, "expired link -> 403")
        check(call(base, "GET", "/media/../social.db?e=9999999999&s=x")[0] in (403, 404), "path traversal refused")

        check(call(base, "POST", "/api/posts/%s/like" % pid, token=B)[1] == {"ok": True, "liked": True, "likes": 1}, "like")
        check(call(base, "POST", "/api/posts/%s/like" % pid, token=B)[1]["liked"] is False, "like toggles off")
        call(base, "POST", "/api/posts/%s/like" % pid, token=B)
        s, cm, _ = call(base, "POST", "/api/posts/%s/comments" % pid, {"text": "Beast 💪"}, token=B)
        check(s == 200 and cm["comment"]["text"] == "Beast 💪", "comment (emoji kept)")
        fa = call(base, "GET", "/api/feed", token=A)[1]["posts"][0]
        check(fa["likes"] == 1 and fa["comments"] == 1, "author sees like + comment counts")
        coms = call(base, "GET", "/api/posts/%s/comments" % pid, token=A)[1]["comments"]
        check(coms[0]["can_delete"] and not coms[0]["mine"], "post owner may delete others' comments on it")
        check(call(base, "DELETE", "/api/comments/%s" % cm["comment"]["id"], token=C)[0] == 404, "stranger can't delete comment")
        check(call(base, "DELETE", "/api/comments/%s" % cm["comment"]["id"], token=A)[0] == 200, "owner deletes comment")
        check(call(base, "DELETE", "/api/posts/%s" % pid, token=B)[0] == 403, "friend can't delete my post")

        prof = {"lv": 26, "tier": "Intermediate", "score": 2.6, "xp": 0.4, "muscles": [{"name": "Chest", "level": "Novice", "score": 1.2, "lift": "Bench"}],
                "stats": {"workouts": 5, "volume": 1234, "streak_weeks": 2, "avg_week": 2.5, "since": "2026-01-01"},
                "workouts": [{"title": "Push", "date": "2026-11-01", "minutes": 50, "sets": 12, "volume": 3000, "lifts": [{"name": "Bench", "w": 80, "r": 5, "sets": 3}]}]}
        check(call(base, "PUT", "/api/me/profile", prof, token=B)[0] == 200, "profile snapshot saved")
        s, r, _ = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)
        check(s == 200 and r["profile"]["lv"] == 26 and r["profile"]["workouts"][0]["title"] == "Push", "friend can view a profile")
        check("ex" not in r["profile"]["workouts"][0], "a card from an older app has no set detail")
        # every set of a recent workout (tap a friend's workout): kept, clamped, tags whitelisted, junk dropped
        det = [{"n": "Bench Press (Barbell)", "s": [{"w": 40, "r": 10, "t": "warmup"}, {"w": 80, "r": 8}, {"w": 9e9, "r": -3, "t": "<x>", "evil": 1}]},
               {"n": "Plank", "s": [{"w": 0, "r": 0, "sec": 60}]}, {"n": "Treadmill", "s": [{"t": "cardio", "sec": 900, "km": 2.5}]},
               {"n": "", "s": [{"w": 1, "r": 1}]}, {"n": "No sets", "s": []}, "junk"] + [{"n": "X%d" % i, "s": [{"w": 1, "r": 1}] * 40} for i in range(40)]
        call(base, "PUT", "/api/me/profile", dict(prof, workouts=[dict(prof["workouts"][0], ex=det)]), token=B)
        ex = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]["workouts"][0]["ex"]
        check(ex[0] == {"n": "Bench Press (Barbell)", "s": [{"w": 40, "r": 10, "t": "warmup"}, {"w": 80, "r": 8}, {"w": 1000, "r": 0}]}
              and ex[1] == {"n": "Plank", "s": [{"w": 0, "r": 0, "sec": 60}]}
              and ex[2] == {"n": "Treadmill", "s": [{"w": 0, "r": 0, "t": "cardio", "sec": 900, "km": 2.5}]}
              and all(x["n"] for x in ex) and len(ex) <= 30 and max(len(x["s"]) for x in ex) <= 30,
              "friend sees every set of a workout, whitelisted and capped")
        # quick reactions (Add more weight! / Add more reps! / applaud) on a friend's workout and its exercises
        K = "1797000000000"
        card = dict(prof["workouts"][0], k=K, ex=[{"n": "Bench Press (Barbell)", "s": [{"w": 80, "r": 8}]}])
        call(base, "PUT", "/api/me/profile", dict(prof, workouts=[card, dict(card, k="bad key!")]), token=B)
        ws = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]["workouts"]
        check(ws[0].get("k") == K and "k" not in ws[1], "workout key kept only when it is a timestamp")
        react = lambda tok, body, who=b_me["id"]: call(base, "POST", "/api/users/%s/react" % who, body, token=tok)
        s, r, _ = react(A, {"k": K, "ex": "Bench Press (Barbell)", "kind": "weight"})
        check(s == 200 and r["on"] and r["reactions"][0]["kind"] == "weight" and r["reactions"][0]["mine"], "friend reacts: add more weight on an exercise")
        check(react(A, {"k": K, "ex": "Bench Press (Barbell)", "kind": "weight"})[1]["on"] is False, "tapping again takes it back")
        react(A, {"k": K, "ex": "Bench Press (Barbell)", "kind": "weight"})
        check(react(A, {"k": K, "ex": "", "kind": "clap"})[1]["on"], "friend applauds the whole workout")
        check(react(A, {"k": K, "ex": "", "kind": "<script>"})[0] == 400, "unknown reaction refused")
        check(react(A, {"k": "123", "ex": "", "kind": "clap"})[0] == 404, "reaction on a workout not in the profile refused")
        check(react(A, {"k": K, "ex": "Squat", "kind": "reps"})[0] == 404, "reaction on an exercise not in that workout refused")
        check(react(B, {"k": K, "ex": "", "kind": "clap"})[0] == 400, "no reacting to your own workout")
        check(react(C, {"k": K, "ex": "", "kind": "clap"})[0] == 404, "stranger can't react")
        rs = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["reactions"]
        check(sorted((x["ex"], x["kind"]) for x in rs) == [("", "clap"), ("Bench Press (Barbell)", "weight")] and all(x["mine"] for x in rs),
              "profile carries the reactions on its workouts")
        mine = call(base, "GET", "/api/me/reactions", token=B)[1]["reactions"]
        check(len(mine) == 2 and all(x["name"] == "Alice" and x["k"] == K and not x["mine"] for x in mine), "the lifter sees who reacted to what")
        check(call(base, "GET", "/api/me/reactions", token=C)[1]["reactions"] == [], "no reactions for someone else")
        call(base, "PUT", "/api/me/profile", prof, token=B)
        # phase D/Q: achievements and the chosen scene survive the whitelist, scrubbed and clamped
        call(base, "PUT", "/api/me/profile", dict(prof, achievements={"count": 7, "top": ["first_workout", "level_10"]}, bg="rooftop"), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv.get("achievements") == {"count": 7, "top": ["first_workout", "level_10"]} and pv.get("bg") == "rooftop",
              "friend sees the achievement count/top and the scene")
        call(base, "PUT", "/api/me/profile", dict(prof, achievements={"count": 9999, "top": ["<script>", "a b", "ok_id", "nosuch"]}, bg="<svg>"), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv["achievements"]["count"] == 1000 and pv["achievements"]["top"] == ["ok_id"] and "bg" not in pv,
              "achievement ids are slug-checked, the count clamped and an unknown scene dropped")
        call(base, "PUT", "/api/me/profile", dict(prof, shared=False, achievements={"count": 7, "top": ["first_workout"]}, bg="rooftop"), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv.get("shared") is False and "achievements" not in pv and "bg" not in pv,
              "Share my stats off keeps achievements and the scene private")
        # phase 2: shared routines (their own switch): whitelisted, cleaned, kept even when Share my stats is off
        rlist = [{"name": "Push A", "exercises": ["Bench Press (Barbell)", {"name": "Lateral Raise (Dumbbell)", "ss": "a"}, {"name": "Bad", "ss": "AB"}, {"name": ""}, 5]},
                 {"name": "", "exercises": ["X"]}, {"name": "Empty", "exercises": []}, "junk",
                 {"name": "Big", "exercises": ["E%d" % i for i in range(30)], "secret": "x"}]
        call(base, "PUT", "/api/me/profile", dict(prof, routines=rlist, routineSecret="LEAK"), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv.get("routines") == [{"name": "Push A", "exercises": ["Bench Press (Barbell)", {"name": "Lateral Raise (Dumbbell)", "ss": "A"}, "Bad"]},
                                     {"name": "Big", "exercises": ["E%d" % i for i in range(20)]}],
              "routines whitelisted: cleaned exercises, one-letter superset, 20-item cap")
        check("LEAK" not in json.dumps(pv) and "routineSecret" not in json.dumps(pv) and "secret" not in json.dumps(pv.get("routines")),
              "routines: nothing outside the whitelist survives")
        call(base, "PUT", "/api/me/profile", dict(prof, shared=False, routines=[{"name": "Legs", "exercises": [{"name": "Squat (Barbell)", "ss": "a"}]}]), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv.get("shared") is False and pv.get("routines") == [{"name": "Legs", "exercises": [{"name": "Squat (Barbell)", "ss": "A"}]}],
              "Share my routines is independent: still shared with Share my stats off")
        call(base, "PUT", "/api/me/profile", prof, token=B)
        call(base, "PUT", "/api/me/profile", prof, token=B)
        check(call(base, "GET", "/api/users/%s" % b_me["id"], token=C)[0] == 404, "non-friend cannot view a profile")
        # older-app snapshot (no `days`): calendar falls back to its recent workouts
        call(base, "PUT", "/api/me/profile", {"lv": 5, "workouts": [{"title": "Full Body", "date": "2026-11-27", "minutes": 44, "sets": 12, "volume": 4105, "lifts": []}]}, token=B)
        pv0 = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv0.get("days") and pv0["days"][0]["d"] == "2026-11-27" and pv0["days"][0]["t"] == "Full Body", "old snapshot still shows its workouts on the calendar")
        call(base, "PUT", "/api/me/profile", {"lv": 9999, "workouts": [{"title": "x" * 500}]}, token=B)
        check(call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]["lv"] == 50, "profile values are clamped")
        check(call(base, "DELETE", "/api/me/profile", token=B)[0] == 200 and call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"] is None, "profile can be withdrawn")
        # v1.19: full stats snapshot (calendar + Progress), Share-my-stats off, per-photo public/private
        days = [{"d": "2026-%02d-%02d" % (1 + i % 11, 1 + i % 27), "t": "Push", "m": 50, "v": 3000, "s": 12, "token": "LEAK"} for i in range(3500)]
        full = dict(prof, days=days + [{"d": "not-a-date", "t": "x"}], week={"workouts": 2, "streak_weeks": 3, "best_week": 4, "avg_workouts_4w": 2.5,
                    "avg_workouts_12w": None, "avg_sets_4w": 40, "weeks": [{"week": "2026-11-23", "workouts": 2}]},
                    server="https://private.example/api", token="secret-token",
                    progress={"stats": {"workouts": [{"date": "2026-11-01", "title": "Push", "minutes": 50, "sets": 12, "reps": 100, "volume": 3000, "note": "private"}],
                                        "exercises": [{"name": "Bench", "sessions": 3, "best_e1rm": 100, "last_date": "2026-11-01"}],
                                        "prs": [{"date": "2026-11-01", "ex": "Bench", "kind": "e1rm", "w": 90, "r": 3, "e1rm": 99}]},
                              "prog": {"overall": {"lv": 26, "tier": "Intermediate", "score": 2.6},
                                       "weeks": [{"week": "2026-10-26", "lv": 25, "score": 2.5, "sets": {"chest": 12, "<script>": 3}, "groups": {"push": 12, "evil": 9}}],
                                       "muscles": {"chest": {"level": "Novice", "level_index": 1, "score": 1.2, "e1rm": 100, "lift": "Bench"}},
                                       "strongest": "chest", "weakest": "DROP TABLE"},
                              "bodyweight": [{"date": "2026-11-01", "kg": 80}]})
        s, r, _ = call(base, "PUT", "/api/me/profile", full, token=B)
        check(s == 200, "full stats snapshot saved")
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        dump = json.dumps(pv)
        check(len(pv["days"]) == 3000 and pv["days"][0] == {"d": "2026-01-01", "t": "Push", "m": 50, "v": 3000, "s": 12}, "calendar days capped at 3000, compact, only whitelisted keys")
        check("LEAK" not in dump and "secret-token" not in dump and "private.example" not in dump and "private" not in dump.replace('"shared"', ''), "nothing outside the whitelist (tokens, server link, notes) survives")
        check("bodyweight" not in pv["progress"] and "<script>" not in dump and "evil" not in dump and pv["progress"]["prog"]["weakest"] is None, "progress: no bodyweight, bad keys dropped")
        check(pv["progress"]["stats"]["exercises"][0]["best_e1rm"] == 100 and pv["progress"]["prog"]["weeks"][0]["groups"]["push"] == 12 and pv["week"]["avg_workouts_12w"] is None, "progress numbers kept for the friend's cards")
        check(call(base, "PUT", "/api/me/profile", {"x": "y" * (1100 * 1024)}, token=B)[0] == 413, "oversized snapshot refused")
        call(base, "PUT", "/api/me/profile", dict(full, shared=False), token=B)
        pv = call(base, "GET", "/api/users/%s" % b_me["id"], token=A)[1]["profile"]
        check(pv == {"lv": 26, "tier": "Intermediate", "score": 2.6, "xp": 0.4, "shared": False}, "Share my stats off: friends get name + level only")
        s, r, _ = call(base, "PUT", "/api/me/photos?kind=progress&date=2026-11-20&lv=12", token=A, raw=jpeg_with_gps())
        check(s == 200 and r["photo"]["kind"] == "progress" and r["photo"]["date"] == "2026-11-20", "make a progress photo public")
        ph1 = r["photo"]
        s, r, _ = call(base, "PUT", "/api/me/photos?kind=character&date=bad&lv=99", token=A, raw=jpeg_with_gps(400, 600))
        ph2 = r["photo"]
        check(s == 200 and ph2["kind"] == "character" and ph2["lv"] == 50 and len(ph2["date"]) == 10, "character photo public, date/level sanitised")
        img = call(base, "GET", ph1["url"].replace("/gs", "", 1))[1]
        im = Image.open(io.BytesIO(img))
        check(max(im.size) <= 1280 and not im.getexif() and b"SecretPhoneMaker" not in img, "public photo is resized and EXIF/GPS stripped")
        r = call(base, "GET", "/api/users/%s" % a_me["id"], token=B)[1]
        check([p["id"] for p in r["photos"]] == [ph2["id"], ph1["id"]] or len(r["photos"]) == 2, "friend sees the public photos")
        check(call(base, "GET", "/api/users/%s" % a_me["id"], token=C)[0] == 404, "non-friend can't see photos")
        check(call(base, "DELETE", "/api/me/photos/%s" % ph1["id"], token=B)[1].get("deleted") is False, "can't delete someone else's photo")
        check(call(base, "DELETE", "/api/me/photos/%s" % ph1["id"], token=A)[1].get("deleted") is True and
              [p["id"] for p in call(base, "GET", "/api/users/%s" % a_me["id"], token=B)[1]["photos"]] == [ph2["id"]], "back to private: deleted from the server")
        call(base, "PUT", "/api/me/photos?kind=progress&date=2026-11-21", token=A, raw=jpeg_with_gps(300, 300))
        s, r, _ = call(base, "POST", "/api/me/photos/keep", {"ids": [ph2["id"]]}, token=A)
        check(s == 200 and r["removed"] == 1 and [p["id"] for p in call(base, "GET", "/api/me/photos", token=A)[1]["photos"]] == [ph2["id"]], "keep-list drops public copies the phone no longer has")
        check(call(base, "PUT", "/api/owner/sessions", {"sessions": []}, token=B)[0] == 403, "non-owner cannot sync workouts")
        import sqlite3
        k = sqlite3.connect(str(data / "social.db")); k.execute("INSERT OR REPLACE INTO meta VALUES ('owner_id', ?)", (b_me["id"],)); k.commit(); k.close()
        check(call(base, "GET", "/api/me", token=B)[1].get("owner") is True and "owner" not in call(base, "GET", "/api/me", token=A)[1], "/api/me flags only the owner")
        check(call(base, "PUT", "/api/owner/sessions", {"sessions": [{"id": "x1", "start": 1, "exercises": {}}, "junk"]}, token=B)[1].get("count") == 1, "owner uploads sessions")
        check(call(base, "GET", "/api/owner/sessions", token=B)[1]["sessions"][0]["id"] == "x1" and call(base, "GET", "/api/owner/sessions", token=A)[0] == 403, "only the owner reads them back")
        call(base, "PUT", "/api/owner/sessions", {"sessions": [], "deleted": [1763000000000, "x", True, -5]}, token=B)
        check(json.loads((data / "owner_sessions.json").read_text())["deleted"] == [1763000000000], "owner sync carries deletions (start ms only)")
        s, r, _ = call(base, "GET", "/api/owner/srv/live?v=3&wait=0", token=B)
        check(s == 200 and r["path"] == "/api/gym/live?v=3&wait=0", "owner proxy forwards GET to the private server")
        s, r, _ = call(base, "POST", "/api/owner/srv/op", {"ops": [{"id": "1"}]}, token=B)
        check(s == 200 and r["method"] == "POST" and '"ops"' in r["body"], "owner proxy forwards POST bodies")
        check(call(base, "GET", "/api/owner/srv/plan", token=A)[0] == 403 and call(base, "GET", "/api/owner/srv/plan")[0] == 401, "proxy refuses non-owners and anonymous")
        check(call(base, "GET", "/api/owner/srv/restore", token=B)[0] == 404, "proxy only forwards whitelisted calls")
        s, r, _ = call(base, "POST", "/api/me/recovery", token=C); key = r["key"]
        check(s == 200 and len(key.replace("-", "")) == 20, "recovery key issued")
        s, r, _ = call(base, "POST", "/api/recover", {"key": key.lower()})
        check(s == 200 and call(base, "GET", "/api/me", token=r["token"])[0] == 200, "recovery key signs a new device in as the same account")
        check(call(base, "GET", "/api/me", token=C)[0] == 401, "the old login stops working after recovery")
        C = r["token"]
        check(call(base, "POST", "/api/recover", {"key": "AAAAA-AAAAA-AAAAA-AAAAA"})[0] == 404 and call(base, "POST", "/api/recover", {"key": ""})[0] == 404, "wrong recovery key refused")
        # --- admin.py (owner-only, run on the server): list + reissue a login
        adm = lambda *a: subprocess.run([sys.executable, str(HERE / "admin.py")] + list(a), env=env, capture_output=True, text=True, timeout=30)
        out = adm("list")
        hashes = [r[0] for r in sqlite3.connect(str(data / "social.db")).execute("SELECT token_hash FROM users")]
        check(out.returncode == 0 and "Alice" in out.stdout and a_me["id"] in out.stdout and not any(h in out.stdout for h in hashes),
              "admin list: users with id/name, no token hashes")
        alice_line = [l for l in out.stdout.splitlines() if a_me["id"] in l][0]
        check(alice_line.split()[-1] == "1", "admin list: friend count counts each friendship once")
        posts_before = len(call(base, "GET", "/api/feed", token=B)[1]["posts"])
        out = adm("reissue", "alice")
        link = [l for l in out.stdout.splitlines() if "#social-login=" in l]
        newA = link[0].split("#social-login=")[1] if link else ""
        check(out.returncode == 0 and link and link[0].startswith("https://teo2301.github.io/gym-companion/#social-login=") and len(newA) >= 40,
              "admin reissue by name prints a login link in the app's format")
        check(call(base, "GET", "/api/me", token=A)[0] == 401, "admin reissue: the old login dies")
        check(call(base, "GET", "/api/me", token=newA)[1]["me"]["id"] == a_me["id"] and
              [f["name"] for f in call(base, "GET", "/api/friends", token=newA)[1]["friends"]] == ["Luca"] and
              len(call(base, "GET", "/api/feed", token=B)[1]["posts"]) == posts_before >= 1, "admin reissue keeps friends + posts")
        A = newA
        out = adm("reissue", c_id)
        cnew = [l for l in out.stdout.splitlines() if "#social-login=" in l][0].split("#social-login=")[1]
        check(out.returncode == 0 and call(base, "GET", "/api/me", token=cnew)[1]["me"]["id"] == c_id, "admin reissue by id")
        s, r, _ = call(base, "POST", "/api/recover", {"key": key})
        check(s == 200, "admin reissue leaves the recovery key working")
        C = r["token"]
        check(adm("reissue", "Nobody Here").returncode == 1 and "no user" in adm("reissue", "Nobody Here").stderr, "admin reissue: unknown user errors")
        aud = sqlite3.connect(str(data / "social.db")).execute("SELECT action, user_id, user_name, by FROM admin_audit ORDER BY at").fetchall()
        check([(x[0], x[1]) for x in aud] == [("reissue", a_me["id"]), ("reissue", c_id)] and all(x[3] for x in aud), "admin reissues are audited (who, when)")
        check("token" not in " ".join(str(x) for x in aud).lower() and not any(len(str(v)) == 64 for x in aud for v in x), "audit log holds no secrets")
        old = b_me["code"]
        new = call(base, "POST", "/api/me/code", token=B)[1]["me"]["code"]
        check(new != old and call(base, "POST", "/api/friends", {"code": old}, token=C)[0] == 404, "reset code: old code dead")
        check(call(base, "DELETE", "/api/friends/%s" % a_me["id"], token=B)[0] == 200 and
              call(base, "GET", "/api/feed", token=B)[1]["posts"] == [], "unfriend: posts disappear both ways")
        check(call(base, "GET", "/api/me/reactions", token=B)[1]["reactions"] == [], "unfriend: their reactions go too")

        s, h1, hdr = call(base, "GET", "/api/me", token=A, origin="https://teo2301.github.io")
        check(hdr.get("Access-Control-Allow-Origin") == "https://teo2301.github.io", "CORS allows the web app")
        s, h2, hdr = call(base, "GET", "/api/me", token=A, origin="https://evil.example")
        check(hdr.get("Access-Control-Allow-Origin") is None, "CORS refuses other sites")

        before = len(list((data / "media").glob("*.jpg")))
        check(before >= 2 and call(base, "DELETE", "/api/me", token=A)[0] == 200, "delete account")
        check(len(list((data / "media").glob("*.jpg"))) == 0 and call(base, "GET", "/api/me", token=A)[0] == 401,
              "account delete removed every photo + the login")

        codes = [call(base, "POST", "/api/register", {"name": "x"}, ip="10.9.9.9")[0] for _ in range(7)]
        check(codes.count(429) >= 1, "register is rate limited per IP")
        codes = [call(base, "POST", "/api/register", {"name": "x"}, ip="203.0.113.%d, 10.8.8.8" % i)[0] for i in range(7)]
        check(codes.count(429) >= 1, "rate limit keys on the proxy-added IP, not a spoofed first X-Forwarded-For entry")
        host, port = base.split("//")[1].split("/")[0].split(":")
        with socket.create_connection((host, int(port)), timeout=5) as sk:
            sk.sendall(b"POST /api/register HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 10.7.7.7\r\nContent-Type: application/json\r\n"
                       b"Content-Length: -1\r\nConnection: close\r\n\r\n{}")
            sk.shutdown(socket.SHUT_WR)
            reply = sk.recv(200).decode(errors="replace")
        check(reply.startswith("HTTP/1.") and " 400 " in reply.split("\r\n")[0], "negative Content-Length -> 400 (no read past the size cap): " + reply.split("\r\n")[0])
        check(call(base, "POST", "/api/posts", {"caption": "x" * 20000}, token=B)[0] == 413, "oversized JSON -> 413")

        push_checks(base, data)
        push_unit(data)
        accounts(base)
        mail_lang(base)
        challenges(base)
    finally:
        proc.terminate()
        err = proc.communicate(timeout=5)[1].decode()
        check("mail not configured: Il tuo codice Sollevo" in err, "mail: an Italian request sends the Italian subject")
        if "Traceback" in err or "ERROR" in err:
            print(err[-2000:]); fails.append("server logged an error")
    print("SOCIAL TESTS OK" if not fails else "SOCIAL TESTS FAILED (%d)" % len(fails))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
